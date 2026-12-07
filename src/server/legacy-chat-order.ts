import type Database from "better-sqlite3";
import type { FileEntry, SessionEntry } from "@earendil-works/pi-coding-agent";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Attachment } from "../shared/contracts.js";
import { attachmentPromptSeparator } from "../shared/chat.js";

// Walk the saved leaf's ancestry. SDK history is a tree and opening it
// through a writable SessionManager can migrate the source transcript.
function branch(file: string, directory: string): SessionEntry[] {
  try {
    const path = realpathSync(file);
    if (dirname(path) !== realpathSync(directory) || !statSync(path).isFile()) return [];
    const entries: FileEntry[] = readFileSync(path, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line));
    if (entries.shift()?.type !== "session") return [];
    const byId = new Map<string, SessionEntry>();
    for (const entry of entries) {
      if (entry.type === "session" || !entry.id || byId.has(entry.id) ||
          (entry.parentId !== null && !byId.has(entry.parentId))) return [];
      byId.set(entry.id, entry);
    }
    const result: SessionEntry[] = [];
    for (let entry = byId.get(entries.at(-1)?.id ?? ""); entry; entry = byId.get(entry.parentId ?? "")) result.push(entry);
    return result.reverse();
  } catch {
    return []; // Missing, incomplete or unreadable evidence.
  }
}

type Row = { id: string; role: string; content: string; eligible: number; attachmentOwner?: string };

function matchKey(row: Row) {
  return row.attachmentOwner ? "attachment\n" + row.attachmentOwner : row.role + "\n" + row.content;
}

// Only application IDs and matching local metadata are evidence. Never open
// a path supplied in the transcript, including paths from a moved data dir.
function attachmentOwner(prompt: string, sessionId: string, rows: Map<string, Row>, files: Map<string, Attachment[]>) {
  const marker = prompt.lastIndexOf(attachmentPromptSeparator);
  if (marker < 0) return;
  let prefix = prompt.slice(0, marker), json = prompt.slice(marker + attachmentPromptSeparator.length);
  if (prefix.startsWith("用户消息：\n") && json.includes("\n\n用户选择的参考资料：\n")) {
    prefix = prefix.slice("用户消息：\n".length);
    json = json.split("\n\n用户选择的参考资料：\n", 1)[0]!;
  }
  let refs: unknown;
  try { refs = JSON.parse(json); } catch { return; }
  if (!Array.isArray(refs) || !refs.length) return;
  const id = refs[0]?.messageId, row = rows.get(id), stored = files.get(id);
  if (!row?.eligible || row.role !== "user" || prefix !== (row.content || "请查看所附材料。") || !stored || stored.length !== refs.length) return;
  if (stored.every(file => refs.some(ref => ref?.sessionId === sessionId && ref.messageId === id &&
    ref.id === file.id && ref.name === file.name && ref.mimeType === file.mimeType && ref.size === file.size))) return row.id;
}

function uniqueMessages(rows: Row[]) {
  const result = new Map<string, string | null>();
  for (const row of rows) {
    const key = matchKey(row);
    result.set(key, result.has(key) || !row.eligible ? null : row.id);
  }
  return result;
}

export function recoverLegacyChatOrder(db: Database.Database, databasePath: string, attachmentsOnly: boolean) {
  const directory = resolve(dirname(databasePath), "sessions");
  const sessions = db.prepare(`SELECT id, sdkSessionFile FROM sessions WHERE target='main' AND sdkSessionFile IS NOT NULL
    AND sdkSessionFile IN (SELECT sdkSessionFile FROM sessions GROUP BY sdkSessionFile HAVING count(*)=1)`).all() as { id: string; sdkSessionFile: string }[];
  const history = db.prepare(`SELECT id, role, content, (type='normal' AND proposal IS NULL AND delivery IS NULL AND preview IS NULL
    AND question IS NULL AND replyToQuestionId IS NULL) AS eligible
    FROM messages WHERE sessionId=? ORDER BY rowid`);
  const attachmentRows = db.prepare("SELECT a.*, m.sessionId FROM attachments a JOIN messages m ON m.id=a.messageId WHERE m.sessionId=?");
  const update = db.prepare("UPDATE messages SET anchorUserMessageId=? WHERE sessionId=? AND id=? AND anchorUserMessageId IS NULL");
  for (const session of sessions) {
    const rows = history.all(session.id) as Row[];
    const byId = new Map(rows.map(row => [row.id, row]));
    const files = new Map<string, Attachment[]>();
    for (const file of attachmentRows.all(session.id) as Attachment[]) {
      const group = files.get(file.messageId) ?? [];
      group.push(file);
      files.set(file.messageId, group);
      byId.get(file.messageId)!.attachmentOwner = file.messageId;
    }
    if (attachmentsOnly && !files.size) continue;
    const application = uniqueMessages(rows);
    const transcript: Row[] = [];
    for (const entry of branch(session.sdkSessionFile, directory)) {
      if (entry.type === "custom_message" || entry.type === "branch_summary" || entry.type === "compaction") {
        transcript.push({ id: entry.id, role: "user", content: "", eligible: 0 });
      }
      if (entry.type !== "message") continue;
      const m = entry.message;
      if (m?.role !== "user" && m?.role !== "assistant") {
        if (m?.role !== "toolResult" && m?.role !== "system")
          transcript.push({ id: entry.id, role: "user", content: "", eligible: 0 });
        continue;
      }
      const content = typeof m.content === "string" ? m.content : Array.isArray(m.content)
        ? m.content.filter(part => part?.type === "text").map(part => part.text).join("\n") : "";
      const withImage = m.role === "user" && Array.isArray(m.content) && m.content.some(part => part?.type === "image");
      const owner = m.role === "user" ? attachmentOwner(content, session.id, byId, files) : undefined;
      const ambiguous = !!owner && !withImage && application.has("user\n" + content);
      transcript.push({ id: entry.id, role: m.role, content, attachmentOwner: owner,
        eligible: Number(!!content && !ambiguous && (!withImage || !!owner)) });
    }
    const sdk = uniqueMessages(transcript);
    let anchor: string | null | undefined;
    const position = new Map(rows.map((row, index) => [row.id, index]));
    for (const entry of transcript) {
      const key = matchKey(entry);
      const id = sdk.get(key) && application.get(key);
      if (entry.role === "user") anchor = id;
      else if (anchor && id && (!attachmentsOnly || files.has(anchor)) && position.get(anchor)! < position.get(id)!)
        update.run(anchor, session.id, id);
    }
  }
}
