import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import type { MemorySelection } from "../shared/memory.js";
import { AppError } from "./store.js";
import { memoryCreateSchema, memoryUpdateSchema, memorySearchSchema, type MemoryCreate, type MemoryEntry, type MemorySearch, type MemorySummary, type MemorySnapshot, type MemoryProposal } from "../shared/memory.js";
import type { Role } from "../shared/contracts.js";

const missing = () => new AppError(404, "MEMORY_NOT_FOUND", "记忆不存在");
const conflict = () => new AppError(409, "MEMORY_CONFLICT", "记忆已变更或提案不可用");

type Row = { id: string; role: MemoryEntry["role"]; scope: MemoryEntry["scope"]; type: MemoryEntry["type"]; title: string; content: string; version: number; createdAt: string; updatedAt: string };

// Only the reference block owns these delimiters, even when an entry contains markup.
function memoryJson(value: unknown) {
  return JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
}
const start = "<available_memory>\n";
const end = "</available_memory>";
const more = "More entries available via search_memory.\n";
function memoryLine(entry: MemorySummary | MemoryEntry) {
  const { id, role, type, scope, title, version } = entry;
  return memoryJson({ id, role, scope, type, title, version, ...("content" in entry ? { content: entry.content } : {}) }) + "\n";
}

export function renderMemory(selection: MemorySelection) {
  const { preferences, index, omitted } = selection;
  if (!preferences.length && !index.length && !omitted) return "";
  return start + preferences.map(memoryLine).join("") + index.map(memoryLine).join("") + (omitted ? more : "") + end;
}

/** Project and global stores have independent lifetimes; all coordination metadata is project-local. */
export class MemoryService {
  private project: Database.Database;
  private global: Database.Database;
  constructor(projectFile: string, globalFile: string) {
    if (projectFile === globalFile) throw new Error("Memory databases must be separate");
    for (const file of [projectFile, globalFile]) if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.project = new Database(projectFile);
    try { this.global = new Database(globalFile); }
    catch (error) { this.project.close(); throw error; }
    try {
      for (const db of [this.project, this.global]) {
        db.pragma("journal_mode = WAL");
        db.exec(`CREATE TABLE IF NOT EXISTS memory_entries (id TEXT PRIMARY KEY, role TEXT NOT NULL, scope TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, version INTEGER NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
          CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(id UNINDEXED, title, content);
          CREATE INDEX IF NOT EXISTS memory_role_order ON memory_entries(role, updatedAt DESC, id);
          CREATE TRIGGER IF NOT EXISTS memory_insert AFTER INSERT ON memory_entries BEGIN INSERT INTO memory_fts(id,title,content) VALUES(new.id,new.title,new.content); END;
          CREATE TRIGGER IF NOT EXISTS memory_update AFTER UPDATE ON memory_entries BEGIN DELETE FROM memory_fts WHERE id=old.id; INSERT INTO memory_fts(id,title,content) VALUES(new.id,new.title,new.content); END;
          CREATE TRIGGER IF NOT EXISTS memory_delete AFTER DELETE ON memory_entries BEGIN DELETE FROM memory_fts WHERE id=old.id; END;`);
      }
      this.project.exec(`CREATE TABLE IF NOT EXISTS memory_snapshots (id TEXT PRIMARY KEY, taskId TEXT NOT NULL, sessionId TEXT NOT NULL, callId TEXT NOT NULL, entry TEXT NOT NULL, readAt TEXT NOT NULL, UNIQUE(sessionId, callId));
        CREATE TABLE IF NOT EXISTS memory_proposals (id TEXT PRIMARY KEY, sessionId TEXT NOT NULL, operation TEXT NOT NULL, beforeEntry TEXT, afterEntry TEXT, expiresAt TEXT NOT NULL, status TEXT NOT NULL);`);
    } catch (error) {
      this.project.close();
      this.global.close();
      throw error;
    }
  }
  close() { this.project.close(); this.global.close(); }
  private db(scope: MemoryEntry["scope"]) { return scope === "project" ? this.project : this.global; }
  selectForRequest(role: Role): MemorySelection {
    const result: MemorySelection = { preferences: [], index: [], omitted: false };
    let full = "", index = start + more + end;
    for (const scope of ["project", "global"] as const) {
      // Iterate a single SQLite snapshot per scope, without the interactive search limit.
      const entries = this.db(scope).prepare<[Role, typeof scope], MemorySummary & { content: string | null }>(
        `SELECT id,role,scope,type,title,version,createdAt,updatedAt,
         CASE WHEN type='preference' THEN content END AS content
         FROM memory_entries WHERE role=? AND scope=? ORDER BY updatedAt DESC,id`,
      );
      for (const { content, ...summary } of entries.iterate(role, scope)) {
        if (summary.type === "preference" && content !== null) {
          const entry = { ...summary, type: summary.type, content };
          const line = memoryLine(entry);
          if (estimateTextTokens(full + line) <= 3000) {
            result.preferences.push(entry);
            full += line;
            continue;
          }
        }
        const line = memoryLine(summary);
        if (estimateTextTokens(index + line) <= 1000) {
          result.index.push(summary);
          index += line;
        } else result.omitted = true;
      }
    }
    return result;
  }
  get(id: string): MemoryEntry {
    for (const db of [this.project, this.global]) {
      const row = db.prepare("SELECT * FROM memory_entries WHERE id=?").get(id) as Row | undefined;
      if (row) return row;
    }
    throw missing();
  }
  hasSource(entry: MemoryEntry) {
    return !!this.db(entry.scope).prepare("SELECT 1 FROM memory_entries WHERE id=? AND role=? AND scope=?")
      .get(entry.id, entry.role, entry.scope);
  }
  search(input: MemorySearch): MemorySummary[] {
    const { role, scope, type, q } = memorySearchSchema.parse(input);
    const results: MemorySummary[] = [];
    for (const db of scope ? [this.db(scope)] : [this.project, this.global]) {
      // Quote FTS input as a literal phrase; instr is the short-word/substring fallback.
      const phrase = `"${q.replaceAll('"', '""')}"`;
      const rows = db.prepare(`SELECT id,role,scope,type,title,version,createdAt,updatedAt FROM memory_entries WHERE role=@role AND (@type IS NULL OR type=@type) AND (@q='' OR instr(lower(title),lower(@q))>0 OR instr(lower(content),lower(@q))>0 OR id IN (SELECT id FROM memory_fts WHERE memory_fts MATCH @phrase)) ORDER BY updatedAt DESC LIMIT 100`).all({ role, type: type ?? null, q, phrase }) as MemorySummary[];
      results.push(...rows);
    }
    return results.sort ( (a,b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 100);
  }
  create(input: MemoryCreate): MemoryEntry {
    const value = memoryCreateSchema.parse(input), now = new Date().toISOString();
    const entry: MemoryEntry = { ...value, id: `M-${randomUUID()}`, version: 1, createdAt: now, updatedAt: now };
    this.db(value.scope).prepare("INSERT INTO memory_entries (id,role,scope,type,title,content,version,createdAt,updatedAt) VALUES (@id,@role,@scope,@type,@title,@content,@version,@createdAt,@updatedAt)").run(entry);
    return entry;
  }
  update(id: string, input: unknown): MemoryEntry {
    const value = memoryUpdateSchema.parse(input), current = this.get(id);
    const result = this.db(current.scope).prepare("UPDATE memory_entries SET title=?,content=?,type=?,version=version+1,updatedAt=? WHERE id=? AND version=?").run(value.title, value.content, value.type, new Date().toISOString(), id, value.expectedVersion);
    if (!result.changes) throw conflict();
    return this.get(id);
  }
  delete(id: string, expectedVersion: number): void {
    const current = this.get(id);
    if (!this.db(current.scope).prepare("DELETE FROM memory_entries WHERE id=? AND version=?").run(id, expectedVersion).changes) throw conflict();
  }
  searchForRole(role: Role, input: MemorySearch): MemorySummary[] {
    if (role !== "main" && input.role !== role) throw new AppError(403, "MEMORY_FORBIDDEN", "不能读取其他角色的记忆");
    return this.search(input);
  }
  readForRole(role: Role, id: string): MemoryEntry {
    const entry = this.get(id);
    if (role !== "main" && entry.role !== role) throw new AppError(403, "MEMORY_FORBIDDEN", "不能读取其他角色的记忆");
    return entry;
  }
  recordRead(taskId: string, sessionId: string, callId: string, entry: MemoryEntry): void {
    this.project.prepare("INSERT OR IGNORE INTO memory_snapshots VALUES (?,?,?,?,?,?)").run(`MS-${randomUUID()}`, taskId, sessionId, callId, JSON.stringify(entry), new Date().toISOString());
  }
  snapshots(taskId: string): MemorySnapshot[] {
    const rows = this.project.prepare("SELECT * FROM memory_snapshots WHERE taskId=? ORDER BY readAt DESC").all(taskId) as Array<Omit<MemorySnapshot, "entry" | "available"> & { entry: string }>;
    return rows.map(row => { const entry = JSON.parse(row.entry) as MemoryEntry; return { ...row, entry, available: this.hasSource(entry) }; });
  }
  propose(sessionId: string, operation: MemoryProposal["operation"], before: MemoryEntry | null, after: MemoryCreate | null, expiresAt: string): MemoryProposal {
    if (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) throw conflict();
    expiresAt = new Date(expiresAt).toISOString();
    if (operation === "create") { if (before || !after) throw conflict(); after = memoryCreateSchema.parse(after); }
    else { if (!before || (operation === "update") !== !!after) throw conflict(); const current = this.get(before.id); if (current.version !== before.version || current.role !== before.role || current.scope !== before.scope || current.title !== before.title || current.content !== before.content || current.type !== before.type) throw conflict(); if (after) { after = memoryCreateSchema.parse(after); if (after.role !== before.role || after.scope !== before.scope) throw conflict(); } }
    const proposal: MemoryProposal = { id: `MP-${randomUUID()}`, sessionId, operation, before, after, expiresAt, status: "pending" };
    this.project.prepare("INSERT INTO memory_proposals VALUES (?,?,?,?,?,?,?)").run(proposal.id, sessionId, operation, before && JSON.stringify(before), after && JSON.stringify(after), expiresAt, "pending");
    return proposal;
  }
  discardSessionProposals(sessionId: string): void {
    this.project.prepare("DELETE FROM memory_proposals WHERE sessionId = ?").run(sessionId);
  }
  discardOrphanedProposals(sessionExists: (id: string) => boolean): void {
    const sessions = this.project.prepare("SELECT DISTINCT sessionId FROM memory_proposals").all() as { sessionId: string }[];
    for (const { sessionId } of sessions) if (!sessionExists(sessionId)) this.discardSessionProposals(sessionId);
  }
  pendingProposals(sessionId: string): MemoryProposal[] {
    const rows = this.project.prepare("SELECT id FROM memory_proposals WHERE sessionId=? AND status='pending' AND expiresAt>? ORDER BY rowid DESC").all(sessionId, new Date().toISOString()) as Array<{ id: string }>;
    return rows.map(row => this.proposal(row.id));
  }
  hasActionableProposal(sessionId: string): boolean {
    return this.pendingProposals(sessionId).some(proposal => {
      if (!proposal.before) return true;
      const current = this.db(proposal.before.scope).prepare("SELECT version FROM memory_entries WHERE id = ?")
        .get(proposal.before.id) as { version: number } | undefined;
      return current?.version === proposal.before.version;
    });
  }
  proposal(id: string): MemoryProposal {
    const row = this.project.prepare("SELECT * FROM memory_proposals WHERE id=?").get(id) as { id: string; sessionId: string; operation: MemoryProposal["operation"]; beforeEntry: string | null; afterEntry: string | null; expiresAt: string; status: MemoryProposal["status"] } | undefined;
    if (!row) throw conflict();
    return { id: row.id, sessionId: row.sessionId, operation: row.operation, before: row.beforeEntry && JSON.parse(row.beforeEntry), after: row.afterEntry && JSON.parse(row.afterEntry), expiresAt: row.expiresAt, status: row.status };
  }
  decide(id: string, sessionId: string, accept: boolean): MemoryEntry | null {
    const proposal = this.proposal(id);
    if (proposal.sessionId !== sessionId || proposal.status !== "pending" || Date.parse(proposal.expiresAt) <= Date.now()) throw conflict();
    const changed = this.project.prepare("UPDATE memory_proposals SET status=? WHERE id=? AND sessionId=? AND status='pending' AND expiresAt>?").run(accept ? "accepted" : "rejected", id, sessionId, new Date().toISOString());
    if (!changed.changes) throw conflict();
    if (!accept) return null;
    if (proposal.operation === "create") return this.create(proposal.after!);
    if (proposal.operation === "delete") { this.delete(proposal.before!.id, proposal.before!.version); return null; }
    const { title, content, type } = proposal.after!;
    return this.update(proposal.before!.id, { title, content, type, expectedVersion: proposal.before!.version });
  }
}
