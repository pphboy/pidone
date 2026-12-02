import { readFile, realpath } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { Zip, ZipPassThrough } from "fflate";
import type { Check, Message, Task, Todo } from "../shared/contracts.js";
import { attachmentPath } from "./attachments.js";
import { existingWithin, within } from "./engineering.js";
import type { Runtime } from "./runtime.js";
import { AppError, hasRegisteredSecret, redactText, type Store } from "./store.js";

// A shared Main conversation may launch many tasks in the same download.
function mainMessagesByTask(store: Store, tasks: Task[]) {
  const byTask = new Map(tasks.map(task => [task.id, task]));
  const result = new Map<string, Message[]>();
  for (const session of store.sessions().filter(s => s.target === "main")) {
    const messages = store.messages(session.id);
    const byId = new Map(messages.map(m => [m.id, m]));
    const answers = new Map(messages.filter(m => m.replyToQuestionId).map(m => [m.replyToQuestionId, m]));
    const selected = new Map<string, Set<Message>>();
    for (const m of messages) {
      const explicitOwner = m.taskId ?? m.proposal?.taskId;
      const task = explicitOwner ? byTask.get(explicitOwner) :
        m.proposal && byTask.get("T-" + m.proposal.id.slice(2));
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

type Entry = readonly [string, Uint8Array];

function redactExportValue(key: string, value: unknown) {
  if (key === "apiKey" || key === "sdkSessionFile") return undefined;
  if (key === "attachments" && Array.isArray(value)) {
    return value.map(file => typeof file?.name === "string"
      ? { ...file, name: attachmentExportName(file.name) }
      : file);
  }
  return typeof value === "string" ? redactText(value) : value;
}

function json(value: unknown) {
  return Buffer.from(JSON.stringify(value, redactExportValue, 2));
}

async function readMaterial(path: string) {
  const bytes = await readFile(path);
  if (hasRegisteredSecret(bytes))
    throw new AppError(403, "PROTECTED_MATERIAL", "材料包含已登记的凭据");
  return bytes;
}

function safePart(part: string) {
  return !!part && part !== "." && part !== ".." && !/[\\/:\x00-\x1f]/.test(part);
}

function attachmentExportName(original: string) {
  const name = redactText(original);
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
      return { ...check, output: JSON.stringify({ ...result, screenshot }, redactExportValue) };
  } catch {
    // Older records can have plain-text output.
  }
  return check;
}

async function* taskEntries(runtime: Runtime, task: Task, mainMessages: Message[]): AsyncGenerator<Entry> {
  const { store, config } = runtime;
  const missing: string[] = [];
  const taskMessages = store.sessions().filter(s => s.taskId === task.id).flatMap(s => store.messages(s.id));
  const messages = mainMessages.concat(taskMessages).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const messageIds = new Set(messages.map(m => m.id));
  const executions = store.executions(task.id);
  const checks = store.checks(task.id).map(checkForExport);
  const checksById = new Map(checks.map(check => [check.id, check]));
  const events = store.taskExportEvents(task.id).filter(e => {
    const m = e.data.message as Message | undefined;
    const snapshot = e.data.task as Task | undefined;
    return (!m || messageIds.has(m.id)) && (!snapshot || snapshot.id === task.id);
  }).map(event => {
    const original = event.data.check as Check | undefined;
    const check = original && checksById.get(original.id);
    return check ? { ...event, data: { ...event.data, check } } : event;
  });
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
    missing.push(redactText(ref.replace(/[\r\n]/g, " ") + ": " + (code ?? "unavailable")));
  };

  for (const [kind, paths] of Object.entries(checklist.artifacts)) {
    for (const path of paths) {
      try {
        if (!task.worktree || !task.changeRoot) throw new Error("missing root");
        const root = await existingWithin(task.worktree, task.changeRoot);
        const parts = relative(root, within(root, path)).split(sep);
        if (!parts.every(safePart)) throw new Error("invalid filename");
        const name = "artifacts/" + parts.join("/");
        if (hasRegisteredSecret(name))
          throw new AppError(403, "PROTECTED_MATERIAL", "材料路径包含已登记的凭据");
        artifactPaths[kind]!.push(name);
        if (filesWritten.has(name)) continue;
        const file = await existingWithin(root, path);
        const bytes = await readMaterial(file);
        filesWritten.add(name);
        yield [name, bytes];
      } catch (error) { recordMissing("artifact/" + basename(path), error); }
    }
  }

  for (const e of events) {
    const snapshot = e.data.task as Task | undefined;
    for (const id of snapshot?.attachmentIds ?? []) attachmentIds.add(id);
  }
  for (const m of messages) {
    for (const file of m.attachments) attachmentIds.add(file.id);
    for (const id of m.proposal?.attachmentIds ?? []) attachmentIds.add(id);
    if (m.preview) {
      try { yield ["previews/" + m.id + ".json", json(store.visualPreview(m.sessionId, m.id))]; }
      catch (error) { recordMissing(m.id, error); }
    }
  }

  // Data-directory materials are stored under fixed IDs. Reject redirected files,
  // including links into another task within the same data directory.
  async function dataFile(path: string) {
    const realRoot = await realpath(config.dataDir);
    if (await realpath(path) !== join(realRoot, relative(config.dataDir, path)))
      throw new AppError(400, "PATH_OUTSIDE_SCOPE", "材料路径已重定向");
    return readMaterial(path);
  }
  for (const id of attachmentIds) {
    try {
      const file = store.attachment(id);
      const name = attachmentExportName(file.name);
      yield ["attachments/" + id + "/" + name, await dataFile(attachmentPath(config.dataDir, id))];
    } catch (error) { recordMissing(id, error); }
  }

  for (const ref of task.prototypes ?? []) {
    try {
      const files = runtime.prototypeFiles.read(ref);
      if (files.some(file => hasRegisteredSecret(task.id + "/" + ref.path + file.name) || hasRegisteredSecret(file.bytes)))
        throw new AppError(403, "PROTECTED_MATERIAL", "原型材料包含已登记的凭据");
      for (const file of files) yield [ref.path + file.name, file.bytes];
    } catch (error) { recordMissing(ref.path, error); }
  }

  for (const check of checks) {
    if (check.kind !== "browser" || check.exitCode !== 0) continue;
    try {
      const path = reportPath(check);
      if (!path) throw new Error("invalid report ID");
      yield [path, await dataFile(join(config.dataDir, "reports", task.id, basename(path)))];
    } catch (error) { recordMissing(check.id, error); }
  }
  yield ["task.json", json({ ...task, artifacts: artifactPaths, todos: checklist.todos,
    executions, events, checks })];
  yield ["messages.json", json(messages)];
  const monitor = await runtime.monitor(task.id);
  yield ["monitor.json", json({ ...monitor, delivery: { ...monitor.delivery, checks } })];
  if (missing.length) yield ["missing-files.txt", Buffer.from(missing.join("\n") + "\n")];
}

export function exportTasks(runtime: Runtime, taskIds: string[]) {
  const tasks = [...new Set(taskIds)].map(id => {
    const task = runtime.store.task(id);
    if (task.deletedAt) throw new AppError(409, "TASK_DELETED", "Task 已移入回收站");
    return task;
  });
  runtime.factory.modelSettingsStore.registerSavedSecrets();
  async function* archive() {
    const chunks: Uint8Array[] = [];
    const zip = new Zip((err, data) => { if (err) throw err; chunks.push(data); });
    try {
      const mainMessages = mainMessagesByTask(runtime.store, tasks);
      for (const task of tasks) {
        for await (const [path, bytes] of taskEntries(runtime, task, mainMessages.get(task.id) ?? [])) {
          const name = task.id + "/" + path;
          if (hasRegisteredSecret(name))
            throw new AppError(403, "PROTECTED_MATERIAL", "导出路径包含已登记的凭据");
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
