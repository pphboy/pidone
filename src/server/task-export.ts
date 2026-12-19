import { readFile, realpath } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { Zip, ZipPassThrough } from "fflate";
import type { Check, Message, Task, Todo } from "../shared/contracts.js";
import { isSemanticChangeName, proposalTaskId } from "../shared/task-identity.js";
import { attachmentPath } from "./attachments.js";
import { existingWithin, within } from "./engineering.js";
import type { Runtime } from "./runtime.js";
import { AppError, type Store } from "./store.js";
import { credentialFilter } from "./model-credentials.js";

// A shared Main conversation may launch many tasks in the same download.
function mainMessagesByTask(store: Store, tasks: Task[]) {
  const byTask = new Map(tasks.map(task => [task.id, task]));
  const result = new Map<string, Message[]>();
  for (const session of store.sessions().filter(s => s.target === "main")) {
    const messages = store.messages(session.id);
    const byId = new Map(messages.map(m => [m.id, m]));
    const answers = new Map(messages.filter(m => m.replyToQuestionId).map(m => [m.replyToQuestionId, m]));
    const selected = new Map<string, Set<Message>>();
    const confirmed = new Map(messages.filter(m => m.role === "user" && m.proposal && !m.proposal.taskId)
      .map(m => [m.proposal!.id, m.proposal!]));
    for (const m of messages) {
      const explicitOwner = m.taskId ?? m.proposal?.taskId;
      const approved = m.proposal && confirmed.get(m.proposal.id);
      const candidate = approved && byTask.get(proposalTaskId(approved));
      const task = explicitOwner ? byTask.get(explicitOwner) : candidate &&
        (!isSemanticChangeName(candidate.changeName) || approved?.review?.changeName === candidate.changeName) ? candidate :
        m.proposal && !isSemanticChangeName(m.proposal.review?.changeName ?? "") ? byTask.get(proposalTaskId(m.proposal)) : undefined;
      if (!task || (!explicitOwner && session.id !== task.originMainSessionId)) continue;
      const members = selected.get(task.id) ?? new Set<Message>();
      members.add(m);
      const question = m.replyToQuestionId ? byId.get(m.replyToQuestionId) : m;
      if (question?.question) {
        members.add(question);
        const answer = answers.get(question.id);
        if (answer) members.add(answer);
        const preview = byId.get(question.question.previewMessageId ?? "");
        if (preview?.preview) members.add(preview);
      }
      selected.set(task.id, members);
    }
    for (const [id, rows] of selected) {
      const combined = result.get(id) ?? [];
      for (const row of rows) combined.push(row);
      result.set(id, combined);
    }
  }
  return result;
}

type Entry = readonly [string, Buffer];

function publicExportValue(key: string, value: unknown) {
  if (key === "apiKey" || key === "sdkSessionFile") return undefined;
  if (key === "attachments" && Array.isArray(value)) {
    return value.map(file => typeof file?.name === "string"
      ? { ...file, name: attachmentExportName(file.name) }
      : file);
  }
  return value;
}

function safePart(part: string) {
  return !!part && part !== "." && part !== ".." && !/[\\/:\x00-\x1f]/.test(part);
}

function attachmentExportName(name: string) {
  return safePart(name) ? name : "attachment";
}

function reportPath(check: Check) {
  if (check.kind === "browser" && check.exitCode === 0 && safePart(check.id))
    return "reports/" + check.id + ".png";
}

function checkForExport(check: Check): Check {
  const screenshot = reportPath(check);
  if (!screenshot) return check;
  try {
    const result = JSON.parse(check.output);
    if (typeof result?.screenshot === "string")
      return { ...check, output: JSON.stringify({ ...result, screenshot }, publicExportValue) };
  } catch {
    // Older records can have plain-text output.
  }
  return check;
}

async function* taskEntries(
  runtime: Runtime, task: Task, mainMessages: Message[], filter: ReturnType<typeof credentialFilter>,
): AsyncGenerator<Entry> {
  function json(value: unknown) {
    return Buffer.from(JSON.stringify(value, (key, item) => {
      const field = publicExportValue(key, item);
      return typeof field === "string" ? filter.redact(field) : field;
    }, 2));
  }
  // Validate before yielding so optional materials can report their own failure.
  function entry(path: string, bytes: Buffer): Entry {
    const name = task.id + "/" + path;
    if (filter.contains(name) || filter.contains(bytes))
      throw new AppError(403, "PROTECTED_MATERIAL", "无法安全导出包含模型凭据的条目");
    return [name, bytes];
  }

  const { store, config } = runtime;
  const missing: string[] = [];
  const taskMessages = store.sessions().filter(s => s.taskId === task.id).flatMap(s => store.messages(s.id));
  const messages = mainMessages.concat(taskMessages).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const executions = store.executions(task.id);
  const checks = store.checks(task.id).map(checkForExport);
  const checksById = new Map(checks.map(check => [check.id, check]));
  const liveMessages = () => messages.filter(m => store.hasSession(m.sessionId));
  const readEvents = (visible: Message[]) => {
    const messageIds = new Set(visible.map(m => m.id));
    return store.taskExportEvents(task.id).filter(e => {
      const m = e.data.message as Message | undefined;
      const snapshot = e.data.task as Task | undefined;
      return (!m || messageIds.has(m.id)) && (!snapshot || snapshot.id === task.id);
    }).map(event => {
      const original = event.data.check as Check | undefined;
      const check = original && checksById.get(original.id);
      return check ? { ...event, data: { ...event.data, check } } : event;
    });
  };
  let checklist = { artifacts: task.artifacts, todos: [] as Todo[] };
  try {
    checklist = await runtime.engineering.readChecklist(task);
  } catch (error) {
    if (!(error instanceof AppError) && !(error as NodeJS.ErrnoException).code) throw error;
    missing.push("todos: checklist unavailable");
  }
  const artifactPaths = Object.fromEntries(Object.keys(checklist.artifacts).map(key => [key, [] as string[]]));
  const attachmentIds = new Set(task.attachmentIds);
  const filesWritten = new Set<string>();
  const recordMissing = (ref: string, error: unknown) => {
    const code = error instanceof AppError ? error.code : (error as NodeJS.ErrnoException)?.code;
    missing.push(ref.replace(/[\r\n]/g, " ") + ": " + (code ?? "unavailable"));
  };

  for (const [kind, paths] of Object.entries(checklist.artifacts)) {
    for (const path of paths) {
      try {
        if (!task.worktree || !task.changeRoot) throw new Error("missing root");
        const root = await existingWithin(task.worktree, task.changeRoot);
        const parts = relative(root, within(root, path)).split(sep);
        if (!parts.every(safePart)) throw new Error("invalid filename");
        const name = "artifacts/" + parts.join("/");
        if (filter.contains(name))
          throw new AppError(403, "PROTECTED_MATERIAL", "材料路径包含模型凭据");
        artifactPaths[kind]!.push(name);
        if (filesWritten.has(name)) continue;
        const file = await existingWithin(root, path);
        const material = entry(name, await readFile(file));
        filesWritten.add(name);
        yield material;
      } catch (error) { recordMissing("artifact/" + basename(path), error); }
    }
  }

  for (const e of readEvents(liveMessages())) {
    const snapshot = e.data.task as Task | undefined;
    for (const id of snapshot?.attachmentIds ?? []) attachmentIds.add(id);
  }
  for (const m of messages) {
    if (!store.hasSession(m.sessionId)) continue;
    for (const file of m.attachments) attachmentIds.add(file.id);
    for (const id of m.proposal?.attachmentIds ?? []) attachmentIds.add(id);
    if (m.preview) {
      try { yield entry("previews/" + m.id + ".json", json(store.visualPreview(m.sessionId, m.id))); }
      catch (error) { recordMissing(m.id, error); }
    }
  }

  // Data-directory materials are stored under fixed IDs. Reject redirected files,
  // including links into another task within the same data directory.
  async function dataFile(path: string) {
    const realRoot = await realpath(config.dataDir);
    if (await realpath(path) !== join(realRoot, relative(config.dataDir, path)))
      throw new AppError(400, "PATH_OUTSIDE_SCOPE", "材料路径已重定向");
    return readFile(path);
  }
  for (const id of attachmentIds) {
    try {
      const file = store.attachment(id);
      const name = filter.redact(attachmentExportName(file.name));
      yield entry("attachments/" + id + "/" + name, await dataFile(attachmentPath(config.dataDir, id)));
    } catch (error) { recordMissing(id, error); }
  }

  for (const ref of task.prototypes ?? []) {
    try {
      const files = runtime.prototypeFiles.read(ref);
      // Check the whole directory before publishing any of its files.
      yield* files.map(file => entry(ref.path + file.name, file.bytes));
    } catch (error) { recordMissing(ref.path, error); }
  }

  for (const check of checks) {
    if (check.kind !== "browser" || check.exitCode !== 0) continue;
    try {
      const path = reportPath(check);
      if (!path) throw new Error("invalid report ID");
      yield entry(path, await dataFile(join(config.dataDir, "reports", task.id, basename(path))));
    } catch (error) { recordMissing(check.id, error); }
  }
  // An export can be waiting on filesystem I/O when a source Main is deleted.
  // Serialize the current replay projection, never the earlier Main body copy.
  yield entry("task.json", json({ ...task, artifacts: artifactPaths, todos: checklist.todos,
    executions, events: readEvents(liveMessages()), checks }));
  yield entry("messages.json", json(liveMessages()));
  const monitor = await runtime.monitor(task.id);
  yield entry("monitor.json", json({ ...monitor, delivery: { ...monitor.delivery, checks } }));
  if (missing.length) yield entry("missing-files.txt", Buffer.from(filter.redact(missing.join("\n") + "\n")));
}

export function exportTasks(runtime: Runtime, taskIds: string[]) {
  const tasks = [...new Set(taskIds)].map(id => {
    const task = runtime.store.task(id);
    if (task.deletedAt) throw new AppError(409, "TASK_DELETED", "Task 已移入回收站");
    return task;
  });
  // Capture the committed keys before streaming. Each download owns its snapshot.
  const filter = credentialFilter(runtime.factory.modelSettingsStore.savedKeysForExport());
  async function* archive() {
    const chunks: Uint8Array[] = [];
    const zip = new Zip((err, data) => { if (err) throw err; chunks.push(data); });
    try {
      const mainMessages = mainMessagesByTask(runtime.store, tasks);
      for (const task of tasks) {
        for await (const [name, bytes] of taskEntries(runtime, task, mainMessages.get(task.id) ?? [], filter)) {
          const entry = new ZipPassThrough(name);
          zip.add(entry);
          entry.push(bytes, true);
          yield* chunks.splice(0);
        }
      }
      zip.end();
      yield* chunks;
    } finally { zip.terminate(); }
  }
  return Readable.from(archive(), { objectMode: false });
}
