import type { PreviewInput, PreviewSummary, VisualPreview, PreviewVariant } from "../shared/visual-preview.js";
import { prepareVisualPreview } from "./visual-preview.js";
import { FileMoves, type PrototypeFiles } from "./prototype-files.js";
import type { PrototypeReference } from "../shared/prototype.js";
import Database from "better-sqlite3";
import { ModelActivityStore } from "./model-activity-store.js";
import { recoverLegacyChatOrder } from "./legacy-chat-order.js";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { and, asc, desc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  ChatSession,
  SkillUsageRecord,
  Attachment,
  Check,
  Delivery,
  Execution,
  Message,
  MessageCenterItem,
  MessageCenterPage,
  Proposal,
  Question,
  Task,
  TaskElapsed,
  TaskEvent,
  TaskStatus,
  TextDelta,
  ThinkingLevel,
  ReplyActivity,
} from "../shared/contracts.js";

interface CenterRow {
  id: string; sessionId: string; createdAt: string; content: string; type: string;
  proposal: string | null; question: string | null;
}
function centerItem(row: CenterRow, sessionName: string, pending: boolean): MessageCenterItem {
  const proposal: Proposal | null = row.proposal ? JSON.parse(row.proposal) : null;
  const question: Question | null = row.question ? JSON.parse(row.question) : null;
  const kind = question ? (question.purpose === "task-scope" ? "scope" : "question")
    : proposal ? (proposal.taskId ? "goal" : "proposal")
    : row.type === "completion" ? "completion" : "attention";
  return { id: row.id, sessionId: row.sessionId, sessionName, createdAt: row.createdAt, kind,
    summary: (proposal?.title || row.content).replace(/\s+/g, " ").trim().slice(0, 240), pending };
}
function centerOrder(a: MessageCenterItem, b: MessageCenterItem) {
  return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}

export interface IntegrationRecord {
  goalRevision: number;
  verifiedSha: string;
  sourceSha: string;
  candidate: { targetSha: string; mergeSha: string; archiveName?: string };
}

type MessageExtra = Partial<Pick<Message,
  "proposal" | "question" | "replyToQuestionId" | "delivery" | "taskId" | "type" | "anchorUserMessageId" | "id"
>> & { attachments?: Omit<Attachment, "messageId" | "sessionId">[] };

const tasks = sqliteTable("tasks", {
  id: text().primaryKey(),
  title: text().notNull(),
  confirmedGoal: text().notNull(),
  criteria: text({ mode: "json" }).$type<string[]>().notNull(),
  prototypes: text({ mode: "json" }).$type<PrototypeReference[]>().notNull().default([]),
  attachmentIds: text({ mode: "json" }).$type<string[]>().notNull().default([]),
  tags: text({ mode: "json" }).$type<string[]>().notNull().default([]),
  originMainSessionId: text().notNull(),
  relatedTaskId: text(),
  implementationStarted: integer({ mode: "boolean" }),
  goalRevision: integer().notNull(),
  status: text({
    enum: ["queued", "running", "pausing", "paused", "failed", "completed"],
  }).notNull(),
  phase: text().notNull(),
  pauseReason: text(),
  worktree: text(),
  changeName: text().notNull(),
  changeRoot: text(),
  baseSha: text(),
  baseBranch: text(),
  commitSha: text(),
  mergeSha: text(),
  artifacts: text({ mode: "json" }).$type<Record<string, string[]>>().notNull(),
  result: text({ mode: "json" }).$type<Delivery>(),
  createdAt: text().notNull(),
  updatedAt: text().notNull(),
  deletedAt: text(),
  elapsed: text({ mode: "json" }).$type<TaskElapsed>(),
});
const sessions = sqliteTable("sessions", {
  id: text().primaryKey(),
  name: text().notNull(),
  target: text({ enum: ["main", "task"] }).notNull(),
  taskId: text(),
  sdkSessionFile: text(),
  pendingProposal: text({ mode: "json" }).$type<Proposal>(),
  pendingQuestionId: text(),
  createdAt: text().notNull(),
  updatedAt: text().notNull(),
});
const messages = sqliteTable("messages", {
  id: text().primaryKey(),
  sessionId: text().notNull(),
  role: text({ enum: ["user", "assistant", "system"] }).notNull(),
  type: text({ enum: ["normal", "completion", "attention"] })
    .notNull()
    .default("normal"),
  content: text().notNull(),
  proposal: text({ mode: "json" }).$type<Proposal>(),
  question: text({ mode: "json" }).$type<Question>(),
  preview: text({ mode: "json" }).$type<PreviewSummary>(),
  replyActivity: text({ mode: "json" }).$type<Omit<ReplyActivity, "message">>(),
  replyToQuestionId: text(),
  anchorUserMessageId: text(),
  delivery: text({ mode: "json" }).$type<Delivery>(),
  taskId: text(),
  createdAt: text().notNull(),
});
const visualPreviews = sqliteTable("visual_previews", {
  messageId: text().primaryKey().references(() => messages.id),
  variants: text({ mode: "json" }).$type<PreviewVariant[]>().notNull(),
});
const attachments = sqliteTable("attachments", {
  id: text().primaryKey(),
  messageId: text()
    .notNull()
    .references(() => messages.id),
  name: text().notNull(),
  mimeType: text().notNull(),
  size: integer().notNull(),
});
const executions = sqliteTable("executions", {
  id: text().primaryKey(),
  taskId: text(),
  sessionId: text().notNull(),
  role: text({ enum: ["main", "taskLead", "worker"] }).notNull(),
  name: text().notNull(),
  model: text().notNull(),
  thinkingLevel: text().$type<ThinkingLevel>(),
  status: text({
    enum: ["running", "completed", "paused", "failed"],
  }).notNull(),
  assignment: text().notNull(),
  result: text(),
  createdAt: text().notNull(),
  updatedAt: text().notNull(),
});
const events = sqliteTable("events", {
  seq: integer().primaryKey({ autoIncrement: true }),
  taskId: text(),
  sessionId: text(),
  actorId: text(),
  role: text({ enum: ["main", "taskLead", "worker"] }),
  kind: text({
    enum: [
      "message",
      "task",
      "agent",
      "tool",
      "test",
      "system",
      "delivery",
      "error",
    ],
  }).notNull(),
  summary: text().notNull(),
  model: text(),
  data: text({ mode: "json" }).$type<Record<string, unknown>>().notNull(),
  createdAt: text().notNull(),
});
// Absolute checkpoint of model-reported usage for one execution. Source ids
// stay internal and are never part of the public monitor query.
export interface ExecutionMonitorSnapshot {
  executionId: string;
  taskId: string;
  sessionId: string;
  baselineEntryId: string | null;
  latestEntryId: string | null;
  startedAt: string;
  sampledAt: string;
  finishedAt: string | null;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number | null;
  /** Number of unique valid usage records behind the counters. */
  sources: number;
  compactions: number;
  contextTokens: number | null;
  contextWindow: number | null;
  contextSampledAt: string | null;
  incomplete: boolean;
}
const checks = sqliteTable("checks", {
  id: text().primaryKey(),
  taskId: text().notNull(),
  name: text().notNull(),
  kind: text({ enum: ["test", "browser", "spec"] }).notNull(),
  command: text().notNull(),
  codeSha: text().notNull(),
  goalRevision: integer().notNull(),
  exitCode: integer().notNull(),
  output: text().notNull(),
  createdAt: text().notNull(),
});

export const now = () => new Date().toISOString();
/** Wall time anchors display only; accumulation uses the process-local monotonic clock. */
export interface TaskElapsedClock {
  wallNow(): number;
  monotonicNow(): number;
}
const defaultTaskElapsedClock: TaskElapsedClock = {
  wallNow: () => Date.now(),
  monotonicNow: () => performance.now(),
};
export const newId = (prefix: string) =>
  `${prefix}-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
type ResultRedactor = (text: string) => string;

function publicResult<T extends object>(row: T, redact: ResultRedactor): T {
  if (!("result" in row) || typeof row.result !== "string" || !row.result) return row;
  const result = redact(row.result);
  return result === row.result ? row : { ...row, result };
}

function publicAgentData(data: TaskEvent["data"], redact: ResultRedactor): TaskEvent["data"] {
  const shared = publicResult(data, redact); // Worker completion summaries use data.result.
  const execution = data.execution;
  if (!execution || typeof execution !== "object") return shared;
  const safe = publicResult(execution, redact);
  return safe === execution ? shared : { ...shared, execution: safe };
}

// Apply current publication rules to legacy event JSON without changing its cursor.
function publicStoredEvent(event: TaskEvent, redact: ResultRedactor): TaskEvent {
  if (event.kind === "agent") {
    const data = publicAgentData(event.data, redact);
    if (data !== event.data) event = { ...event, data };
  }
  const message = event.data.message;
  if (!message || typeof message !== "object") return event;
  const type = (message as { type?: unknown }).type;
  if (type === "normal" || type === "completion" || type === "attention")
    return event;
  return {
    ...event,
    data: { ...event.data, message: { ...message, type: "normal" } },
  };
}
type NewEvent = Partial<Omit<TaskEvent, "seq" | "createdAt">> &
  Pick<TaskEvent, "kind" | "summary">;
interface RawMonitorSnapshot {
  executionId: string;
  taskId: string;
  sessionId: string;
  baselineEntryId: string | null;
  latestEntryId: string | null;
  startedAt: string;
  sampledAt: string;
  finishedAt: string | null;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number | null;
  sources: number;
  compactions: number;
  contextTokens: number | null;
  contextWindow: number | null;
  contextSampledAt: string | null;
  incomplete: number;
}
function parseMonitorSnapshot(row: RawMonitorSnapshot): ExecutionMonitorSnapshot {
  return { ...row, incomplete: row.incomplete === 1 };
}
// Sampling time and source boundaries may advance without a business change.
function monitorFacts(value: ExecutionMonitorSnapshot) {
  return JSON.stringify([
    value.finishedAt,
    value.input,
    value.output,
    value.cacheRead,
    value.cacheWrite,
    value.reasoning,
    value.sources,
    value.compactions,
    value.contextTokens,
    value.contextWindow,
    value.incomplete,
  ]);
}

export class Store {
  readonly modelActivity: ModelActivityStore;
  private registerExecutionSecrets?: () => void;

  useSavedExecutionSecrets(register: () => void) {
    this.registerExecutionSecrets = register;
  }

  private executionRedactor(): ResultRedactor {
    if (this.registerExecutionSecrets) {
      try {
        this.registerExecutionSecrets();
        this.registerExecutionSecrets = undefined;
      } catch {
        // History stays readable if the saved model library is unavailable.
        // Withhold result text until its registered values can be checked.
        return () => redactionMarker;
      }
    }
    return redactPublishedText;
  }
  readonly raw: Database.Database;
  readonly db: ReturnType<typeof drizzle>;
  private listeners = new Set<(event: TaskEvent) => void>();
  private deltaListeners = new Set<(event: TextDelta) => void>();
  private replyActivityListeners = new Set<(event: ReplyActivity) => void>();
  private activeReplyActivities = new Map<string, ReplyActivity>();
  private activeChatText = new Map<string, TextDelta>();
  // Only a possible credential prefix stays private between SDK text chunks.
  private chatRedactionTails = new Map<string, string>();
  // Ephemeral execution identities, never restored from historical records.
  private activeWorkers = new Map<string, { id: string; name: string; taskId: string | null }>();
  // Only outputs verified while their Worker was live; never infer identity from old events.
  private latestWorkerOutputs = new Map<string, { taskId: string; workerId: string; text: string; seq: number }>();
  private activeWorkerListeners = new Set<(event: import("../shared/contracts.js").ActiveWorkersEvent) => void>();
  // Monotonic start of each in-process active interval. Absent for records
  // observed after a restart; those keep only their last confirmed value.
  private elapsedAnchors = new Map<string, number>();
  constructor(
    path: string,
    private readonly elapsedClock: TaskElapsedClock = defaultTaskElapsedClock,
  ) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.raw = new Database(path);
    try {
      this.raw.pragma("journal_mode = WAL");
      this.raw.pragma("foreign_keys = ON");
      this.raw.exec(`
        CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, confirmedGoal TEXT NOT NULL, criteria TEXT NOT NULL, attachmentIds TEXT NOT NULL DEFAULT '[]', tags TEXT NOT NULL DEFAULT '[]', originMainSessionId TEXT NOT NULL, relatedTaskId TEXT, goalRevision INTEGER NOT NULL, status TEXT NOT NULL, phase TEXT NOT NULL, pauseReason TEXT, worktree TEXT, changeName TEXT NOT NULL, changeRoot TEXT, baseSha TEXT, baseBranch TEXT, commitSha TEXT, mergeSha TEXT, artifacts TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT, implementationStarted INTEGER, elapsed TEXT);
        CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL, target TEXT NOT NULL, taskId TEXT, sdkSessionFile TEXT, pendingProposal TEXT, pendingQuestionId TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
        CREATE UNIQUE INDEX IF NOT EXISTS task_session ON sessions(taskId) WHERE target = 'task';
        CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, sessionId TEXT NOT NULL, role TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'normal', content TEXT NOT NULL, proposal TEXT, question TEXT, replyToQuestionId TEXT, delivery TEXT, taskId TEXT, createdAt TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS executions (id TEXT PRIMARY KEY, taskId TEXT, sessionId TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL, model TEXT NOT NULL, thinkingLevel TEXT, status TEXT NOT NULL, assignment TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, taskId TEXT, sessionId TEXT, actorId TEXT, role TEXT, kind TEXT NOT NULL, summary TEXT NOT NULL, model TEXT, data TEXT NOT NULL, createdAt TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS task_events ON events(taskId, seq);
        CREATE TABLE IF NOT EXISTS checks (id TEXT PRIMARY KEY, taskId TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, command TEXT NOT NULL, codeSha TEXT NOT NULL, goalRevision INTEGER NOT NULL, exitCode INTEGER NOT NULL, output TEXT NOT NULL, createdAt TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS execution_monitor_snapshots (executionId TEXT PRIMARY KEY, taskId TEXT NOT NULL, sessionId TEXT NOT NULL, baselineEntryId TEXT, latestEntryId TEXT, startedAt TEXT NOT NULL, sampledAt TEXT NOT NULL, finishedAt TEXT, input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cacheRead INTEGER NOT NULL DEFAULT 0, cacheWrite INTEGER NOT NULL DEFAULT 0, reasoning INTEGER, sources INTEGER NOT NULL DEFAULT 0, compactions INTEGER NOT NULL DEFAULT 0, contextTokens INTEGER, contextWindow INTEGER, contextSampledAt TEXT, incomplete INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS task_monitor_snapshots ON execution_monitor_snapshots(taskId);
        CREATE TABLE IF NOT EXISTS project_model_usage (sessionId TEXT NOT NULL, entryId TEXT NOT NULL, executionId TEXT NOT NULL, taskId TEXT, identity TEXT NOT NULL, provider TEXT NOT NULL, modelId TEXT NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL, cacheRead INTEGER NOT NULL, cacheWrite INTEGER NOT NULL, PRIMARY KEY(sessionId, entryId));
        CREATE INDEX IF NOT EXISTS project_usage_task ON project_model_usage(taskId);
        CREATE TABLE IF NOT EXISTS skill_usage_collection (taskId TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS skill_usage (id TEXT PRIMARY KEY, taskId TEXT NOT NULL, eventKey TEXT NOT NULL, skillId TEXT NOT NULL, skillName TEXT NOT NULL, source TEXT NOT NULL, memberId TEXT NOT NULL, memberName TEXT NOT NULL, role TEXT NOT NULL, usedAt TEXT NOT NULL, UNIQUE(taskId,eventKey,skillId));
        CREATE INDEX IF NOT EXISTS skill_usage_task ON skill_usage(taskId, usedAt);
      `);
      const messageColumns = this.raw
        .prepare("PRAGMA table_info(messages)")
        .all() as { name: string }[];
      if (!messageColumns.some((column) => column.name === "type"))
        this.raw.exec(
          "ALTER TABLE messages ADD COLUMN type TEXT NOT NULL DEFAULT 'normal'",
        );
      if (!messageColumns.some((column) => column.name === "question"))
        this.raw.exec("ALTER TABLE messages ADD COLUMN question TEXT");
      if (!messageColumns.some((column) => column.name === "replyToQuestionId"))
        this.raw.exec("ALTER TABLE messages ADD COLUMN replyToQuestionId TEXT");
      if (!messageColumns.some((column) => column.name === "preview"))
        this.raw.exec("ALTER TABLE messages ADD COLUMN preview TEXT");
      if (!messageColumns.some((column) => column.name === "replyActivity"))
        this.raw.exec("ALTER TABLE messages ADD COLUMN replyActivity TEXT");
      this.raw.exec(
        "CREATE TABLE IF NOT EXISTS visual_previews (messageId TEXT PRIMARY KEY REFERENCES messages(id), variants TEXT NOT NULL)",
      );
      const sessionColumns = this.raw.pragma("table_info(sessions)") as {
        name: string;
      }[];
      if (!sessionColumns.some((column) => column.name === "pendingQuestionId"))
        this.raw.exec("ALTER TABLE sessions ADD COLUMN pendingQuestionId TEXT");
      this.raw.exec(
        "CREATE UNIQUE INDEX IF NOT EXISTS message_answer ON messages(replyToQuestionId) WHERE replyToQuestionId IS NOT NULL",
      );
      this.raw.exec(
        "CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, messageId TEXT NOT NULL REFERENCES messages(id), name TEXT NOT NULL, mimeType TEXT NOT NULL, size INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS attachment_message ON attachments(messageId)",
      );
      const columns = this.raw.pragma("table_info(tasks)") as { name: string }[];
      if (!columns.some((column) => column.name === "prototypes"))
        this.raw.exec(
          "ALTER TABLE tasks ADD COLUMN prototypes TEXT NOT NULL DEFAULT '[]'",
        );
      if (!columns.some((column) => column.name === "attachmentIds"))
        this.raw.exec(
          "ALTER TABLE tasks ADD COLUMN attachmentIds TEXT NOT NULL DEFAULT '[]'",
        );
      if (!columns.some((column) => column.name === "tags"))
        this.raw.exec(
          "ALTER TABLE tasks ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'",
        );
      if (!columns.some((column) => column.name === "deletedAt"))
        this.raw.exec("ALTER TABLE tasks ADD COLUMN deletedAt TEXT");
      if (!columns.some(column => column.name === "implementationStarted"))
        this.raw.transaction(() => {
          this.raw.exec("ALTER TABLE tasks ADD COLUMN implementationStarted INTEGER");
          this.raw.exec("UPDATE tasks SET implementationStarted = 1 WHERE mergeSha IS NOT NULL");
        })();
      if (!columns.some((column) => column.name === "elapsed"))
        this.raw.exec("ALTER TABLE tasks ADD COLUMN elapsed TEXT");
      const executionColumns = this.raw.pragma("table_info(executions)") as {
        name: string;
      }[];
      if (!executionColumns.some((column) => column.name === "thinkingLevel"))
        this.raw.exec("ALTER TABLE executions ADD COLUMN thinkingLevel TEXT");
      if (!messageColumns.some(column => column.name === "anchorUserMessageId") || this.raw.pragma("user_version", { simple: true }) === 0) {
        this.raw.transaction(() => {
          const hasAnchor = (this.raw.pragma("table_info(messages)") as { name: string }[]).some(column => column.name === "anchorUserMessageId");
          const version = this.raw.pragma("user_version", { simple: true });
          if (hasAnchor && version !== 0) return;
          if (!hasAnchor) this.raw.exec("ALTER TABLE messages ADD COLUMN anchorUserMessageId TEXT");
          if (path !== ":memory:") recoverLegacyChatOrder(this.raw, path, hasAnchor);
          if (version === 0) this.raw.pragma("user_version = 1");
        }).immediate();
      }
      this.db = drizzle(this.raw);
      this.modelActivity = new ModelActivityStore(this.raw);
    } catch (error) {
      this.raw.close();
      throw error;
    }
  }
  close() {
    this.elapsedAnchors.clear();
    this.chatRedactionTails.clear();
    this.raw.close();
  }
  onEvent(fn: (event: TaskEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  onDelta(fn: (event: TextDelta) => void) {
    this.deltaListeners.add(fn);
    return () => this.deltaListeners.delete(fn);
  }
  delta(event: TextDelta, final = false) {
    const key = JSON.stringify([event.sessionId, event.actorId, event.segment?.id]);
    const { text, rest } = publicChunk((this.chatRedactionTails.get(key) ?? "") + event.text, final);
    if (rest) this.chatRedactionTails.set(key, rest);
    else this.chatRedactionTails.delete(key);
    if (!text) return;
    const delta = { ...event, text };
    if (delta.segment) {
      const previous = this.activeChatText.get(delta.sessionId);
      const snapshot = previous?.segment?.id === delta.segment.id ? previous.text + text : text;
      this.activeChatText.set(delta.sessionId, { ...delta, text: snapshot, snapshot: true });
    }
    for (const fn of this.deltaListeners) fn(delta);
  }
  currentChatText(sessionId: string) {
    return this.activeChatText.get(sessionId);
  }
  onReplyActivity(fn: (event: ReplyActivity) => void) {
    this.replyActivityListeners.add(fn);
    return () => this.replyActivityListeners.delete(fn);
  }
  currentReplyActivities() {
    return [...this.activeReplyActivities.values()];
  }
  replyActivity(event: ReplyActivity) {
    const live = this.activeChatText.get(event.sessionId);
    if (live && (live.segment?.id !== event.segment?.id || event.message || event.status !== "running"))
      this.activeChatText.delete(event.sessionId);
    if (event.status === "running") this.activeReplyActivities.set(event.id, event);
    else this.activeReplyActivities.delete(event.id);
    for (const fn of this.replyActivityListeners) fn(event);
  }
  attachReplyActivity(messageId: string, sessionId: string, activity: Omit<ReplyActivity, "message">) {
    this.db.update(messages).set({ replyActivity: activity })
      .where(and(eq(messages.id, messageId), eq(messages.sessionId, sessionId), eq(messages.role, "assistant"))).run();
    return this.messages(sessionId).find((message) => message.id === messageId);
  }
  currentActiveWorkers() {
    return [...this.activeWorkers.values()].map(({ id, name }) => ({ id, name }));
  }
  // Only live, public output from a known active implementation Worker belongs
  // on the evolution canvas. Never infer identity from a historical event.
  publicWorkerOutput(event: TaskEvent) {
    const worker = event.actorId && this.activeWorkers.get(event.actorId);
    if (!worker || !event.taskId || worker.taskId !== event.taskId || event.role !== "worker" ||
        event.data.hideFromLog || (event.kind !== "message" && event.kind !== "tool") ||
        !(event.data.phase === "update" || (event.kind === "tool" && event.data.phase === "end" && !event.data.streamed)) ||
        typeof event.data.output !== "string" || !event.data.output.trim()) return undefined;
    return { taskId: event.taskId, workerId: worker.id, text: event.data.output, seq: event.seq };
  }
  currentWorkerOutputs() {
    return new Map(this.latestWorkerOutputs);
  }
  onActiveWorkers(fn: (event: import("../shared/contracts.js").ActiveWorkersEvent) => void) {
    this.activeWorkerListeners.add(fn);
    return () => this.activeWorkerListeners.delete(fn);
  }
  private publishActiveWorkers(outputWorkerId?: string) {
    const event = { workers: this.currentActiveWorkers(), ...(outputWorkerId ? { outputWorkerId } : {}) };
    for (const fn of this.activeWorkerListeners) fn(event);
  }
  private publish(event: TaskEvent) {
    const output = this.publicWorkerOutput(event);
    if (output) {
      const text = output.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).at(-1);
      if (text) this.latestWorkerOutputs.set(output.taskId, { ...output, text: text.slice(0, 12_000) });
    }
    for (const fn of this.listeners) fn(event);
    if (event.actorId && this.activeWorkers.has(event.actorId) &&
        (event.kind === "message" || event.kind === "tool") &&
        (event.data.phase === "update" ||
          (event.kind === "tool" && event.data.phase === "end" && !event.data.streamed)) &&
        typeof event.data.output === "string" && event.data.output.trim())
      this.publishActiveWorkers(event.actorId);
    return event;
  }
  private insertEvent(input: NewEvent) {
    return this.db
      .insert(events)
      .values({
        taskId: null,
        sessionId: null,
        actorId: null,
        role: null,
        model: null,
        data: {},
        ...input,
        summary: input.summary.slice(0, 12_000),
        createdAt: now(),
      })
      .returning()
      .get();
  }
  event(input: NewEvent): TaskEvent {
    if (input.kind === "agent" && input.data)
      input = { ...input, data: publicAgentData(input.data, this.executionRedactor()) };
    return this.publish(this.insertEvent(input));
  }
  // Commit the public projection and the dependency decision together. No
  // listener may see a successful report if the terminal event rolls back.
  settleWorkItem(event: NewEvent, summary: string) {
    const pending = this.db.transaction(() => {
      const task = this.task(event.taskId!);
      if (task.status !== "running" || task.goalRevision !== event.data?.goalRevision)
        throw new AppError(409, "STALE_GOAL", "分工目标已失效");
      const worker = this.db.select().from(executions).where(eq(executions.id, event.actorId!)).get();
      if (!worker || worker.taskId !== task.id || worker.role !== "worker" || worker.status !== "completed" ||
          worker.result !== null)
        throw new AppError(409, "INACTIVE_WORK_ITEM", "分工执行未正常结束或已结算");
      this.db.update(executions).set({ result: summary }).where(eq(executions.id, worker.id)).run();
      const terminal = this.insertEvent(event);
      const shared = this.insertEvent({
        taskId: task.id, actorId: worker.id, role: "worker", model: worker.model, kind: "agent",
        summary: redactText(worker.name + " 已提交共享结果"),
        data: { result: summary, workItemStatus: event.data.workItemStatus, goalRevision: task.goalRevision },
      });
      return [terminal, shared];
    });
    // The outcome is committed. A subscriber error must not cause the pool
    // to publish a second, contradictory terminal state.
    for (const row of pending) {
      try { this.publish(row); }
      catch (error) { console.error("Worker notification failed:", errorText(error)); }
    }
  }
  eventList(taskId?: string, after = 0): TaskEvent[] {
    const rows = taskId
      ? this.db
        .select()
        .from(events)
        .where(eq(events.taskId, taskId))
        .orderBy(desc(events.seq))
        .limit(500)
        .all()
        .reverse()
      : this.db
        .select()
        .from(events)
        .where(gt(events.seq, after))
        .orderBy(asc(events.seq))
        .limit(1000)
        .all();
    const redact = this.executionRedactor();
    return rows.map(event => publicStoredEvent(event, redact));
  }
  latestWorkItemAdmission(taskId: string, goalRevision: number): number | null {
    const row = this.raw.prepare(`
      SELECT MAX(seq) AS seq FROM events
      WHERE taskId = ? AND kind = 'task'
        AND json_extract(data, '$.goalRevision') = ?
        AND json_extract(data, '$.workItemStatus') = 'queued'
        AND json_type(data, '$.workItemId') = 'text'
    `).get(taskId, goalRevision) as { seq: number | null };
    return row.seq;
  }
  changedWorkItems(taskId: string, goalRevision: number, after: number) {
    return this.raw.prepare(`
      SELECT DISTINCT json_extract(data, '$.workItemId') FROM events
      WHERE taskId = ? AND kind = 'task' AND seq > ?
        AND json_extract(data, '$.goalRevision') = ?
        AND json_type(data, '$.workItemId') = 'text'
    `).pluck().all(taskId, after, goalRevision) as string[];
  }
  workItemsByWorker(taskId: string) {
    const rows = this.raw.prepare(`
      SELECT actorId, json_extract(data, '$.workItemId') AS id,
        json_extract(data, '$.workItemStatus') AS status,
        json_extract(data, '$.goalRevision') AS goalRevision, createdAt
      FROM events WHERE taskId = ? AND actorId IS NOT NULL AND kind = 'task'
        AND json_type(data, '$.workItemId') = 'text'
        AND json_extract(data, '$.workItemStatus') IN ('completed', 'failed', 'blocked', 'cancelled')
      ORDER BY seq
    `).all(taskId) as {
      actorId: string; id: string; status: string; goalRevision: number | null; createdAt: string;
    }[];
    return new Map(rows.map(row => [row.actorId, row]));
  }
  workItemOutcomes(taskId: string, goalRevision: number) {
    return this.raw.prepare(`
      SELECT id, name, status, workerId, reason, result FROM (
        SELECT json_extract(data, '$.workItemId') AS id,
          json_extract(data, '$.workItemName') AS name,
          json_extract(data, '$.workItemStatus') AS status,
          actorId AS workerId,
          json_extract(data, '$.reason') AS reason,
          json_extract(data, '$.result') AS result,
          row_number() OVER (
            PARTITION BY json_extract(data, '$.workItemId') ORDER BY seq DESC
          ) AS newest
        FROM events
        WHERE taskId = ? AND kind = 'task' AND json_extract(data, '$.goalRevision') = ?
          AND json_type(data, '$.workItemId') = 'text' AND json_type(data, '$.workItemStatus') = 'text'
      )
      WHERE newest = 1
      ORDER BY id
    `).all(taskId, goalRevision) as {
      id: string; name: string | null; status: string; workerId: string | null; reason: string | null; result: string | null;
    }[];
  }
  taskExportEvents(taskId: string): TaskEvent[] {
    const redact = this.executionRedactor();
    return this.db.select().from(events).where(eq(events.taskId, taskId))
      .orderBy(asc(events.seq)).all().map(event => publicStoredEvent(event, redact));
  }

  get lastSeq() {
    return (
      this.db
        .select({ seq: events.seq })
        .from(events)
        .orderBy(desc(events.seq))
        .get()?.seq ?? 0
    );
  }
  // Normal collections, scheduling and statistics read only tasks outside the
  // recycle bin. `task(id)` stays the access path for details and Main.
  private publicTaskRow(row: typeof tasks.$inferSelect): Task {
    return { ...row, elapsed: row.elapsed ?? undefined };
  }
  listTasks(): Task[] {
    return this.db
      .select()
      .from(tasks)
      .where(isNull(tasks.deletedAt))
      .orderBy(desc(tasks.createdAt))
      .all()
      .map((row) => this.publicTaskRow(row));
  }
  listTrash(): Task[] {
    return this.db
      .select()
      .from(tasks)
      .where(isNotNull(tasks.deletedAt))
      .orderBy(desc(tasks.deletedAt))
      .all()
      .map((row) => this.publicTaskRow(row));
  }
  // Session selection follows task visibility: Main sessions always remain,
  // task sessions remain only while their task still exists outside the bin.
  visibleSessions(): ChatSession[] {
    const active = new Set(this.listTasks().map((task) => task.id));
    return this.sessions().filter(
      (session) => session.target === "main" || (!!session.taskId && active.has(session.taskId)),
    );
  }
  // Task snapshots retain earlier integration references after mergeSha changes.
  // Read that metadata directly, rather than relying on the bounded UI log window.
  taskIntegrationIds(taskId: string): string[] {
    const rows = this.raw.prepare(
      "SELECT json_extract(data, '$.task.mergeSha') AS id FROM events WHERE taskId = ? AND kind = 'task' AND json_type(data, '$.task.mergeSha') = 'text' GROUP BY id ORDER BY MIN(seq)",
    ).all(taskId) as { id: string }[];
    return rows.map(row => row.id);
  }
  latestIntegration(taskId: string, goalRevision: number): IntegrationRecord | undefined {
    const row = this.raw.prepare(
      "SELECT json_extract(data, '$.integration') AS record FROM events WHERE taskId = ? AND kind = 'system' AND json_extract(data, '$.integration.goalRevision') = ? ORDER BY seq DESC LIMIT 1",
    ).get(taskId, goalRevision) as { record: string } | undefined;
    return row ? JSON.parse(row.record) as IntegrationRecord : undefined;
  }
  task(id: string): Task {
    const row = this.db.select().from(tasks).where(eq(tasks.id, id)).get();
    if (!row) throw new AppError(404, "TASK_NOT_FOUND", "找不到这个 Task");
    return this.publicTaskRow(row);
  }
  private transitionElapsed(
    id: string,
    elapsed: TaskElapsed | undefined,
    from: TaskStatus,
    to: TaskStatus,
  ): TaskElapsed | undefined {
    if (from === to) return elapsed;
    if (to === "running") return this.startElapsed(id, elapsed);
    if (from === "running") return this.stopElapsed(id, elapsed, "settle");
    return elapsed;
  }
  private startElapsed(id: string, elapsed: TaskElapsed | undefined): TaskElapsed {
    // A stale active record can only come from a row written outside this process.
    const previous = this.stopElapsed(id, elapsed, "settle");
    const accumulatedMs = previous?.state === "recorded" ? previous.accumulatedMs : 0;
    const revision = previous?.revision ?? 0;
    this.elapsedAnchors.set(id, this.elapsedClock.monotonicNow());
    return {
      state: "recorded",
      revision: revision + 1,
      accumulatedMs,
      runningSince: new Date(this.elapsedClock.wallNow()).toISOString(),
    };
  }
  private stopElapsed(
    id: string,
    elapsed: TaskElapsed | undefined,
    mode: "settle" | "freeze",
    mono = this.elapsedClock.monotonicNow(),
  ): TaskElapsed | undefined {
    if (elapsed?.state !== "recorded" || elapsed.runningSince === null)
      return elapsed;
    const anchor = this.elapsedAnchors.get(id);
    // A restart has no in-process anchor, so only its confirmed value survives.
    const extra = mode === "settle" && anchor !== undefined
      ? Math.max(0, mono - anchor)
      : 0;
    this.elapsedAnchors.delete(id);
    return {
      state: "recorded",
      revision: elapsed.revision + 1,
      accumulatedMs: elapsed.accumulatedMs + extra,
      runningSince: null,
    };
  }
  private elapsedRows(): {
    id: string;
    elapsed: Extract<TaskElapsed, { state: "recorded" }>;
  }[] {
    const rows: {
      id: string;
      elapsed: Extract<TaskElapsed, { state: "recorded" }>;
    }[] = [];
    for (const id of [...this.elapsedAnchors.keys()]) {
      const row = this.db
        .select({ status: tasks.status, elapsed: tasks.elapsed })
        .from(tasks)
        .where(eq(tasks.id, id))
        .get();
      if (
        !row ||
        row.status !== "running" ||
        row.elapsed?.state !== "recorded" ||
        row.elapsed.runningSince === null
      ) {
        this.elapsedAnchors.delete(id);
        continue;
      }
      rows.push({ id, elapsed: row.elapsed });
    }
    return rows;
  }
  private writeElapsed(id: string, elapsed: TaskElapsed) {
    this.db.update(tasks).set({ elapsed }).where(eq(tasks.id, id)).run();
  }
  private stopActiveElapsed(mode: "settle" | "freeze") {
    const active = this.elapsedRows();
    if (!active.length) return;
    const mono = this.elapsedClock.monotonicNow();
    const updates = active.map(({ id, elapsed }) => ({
      id,
      elapsed: this.stopElapsed(id, elapsed, mode, mono)!,
    }));
    this.db.transaction(() => {
      for (const item of updates) this.writeElapsed(item.id, item.elapsed);
    });
  }
  /**
   * Persist active intervals without changing their revision, updatedAt or
   * public events. Base and anchor move together so the read projection stays
   * continuous. Safe to repeat.
   */
  checkpointElapsed() {
    const active = this.elapsedRows();
    if (!active.length) return;
    const mono = this.elapsedClock.monotonicNow();
    const runningSince = new Date(this.elapsedClock.wallNow()).toISOString();
    this.db.transaction(() => {
      for (const { id, elapsed } of active) {
        const anchor = this.elapsedAnchors.get(id);
        const accumulatedMs = elapsed.accumulatedMs +
          (anchor === undefined ? 0 : Math.max(0, mono - anchor));
        this.writeElapsed(id, {
          state: "recorded",
          revision: elapsed.revision,
          accumulatedMs,
          runningSince,
        });
      }
    });
    for (const { id } of active) this.elapsedAnchors.set(id, mono);
  }
  /** Settle every in-process interval at one stop boundary; safe to repeat. */
  settleElapsed() {
    this.stopActiveElapsed("settle");
  }
  /** Drop unconfirmed tails while keeping confirmed totals; safe to repeat. */
  freezeElapsed() {
    this.stopActiveElapsed("freeze");
  }
  skillUsage(taskId: string): import("../shared/contracts.js").TaskSkillUsage {
    this.task(taskId);
    const collected = !!this.raw.prepare("SELECT 1 FROM skill_usage_collection WHERE taskId=?").get(taskId);
    const records = this.raw.prepare("SELECT id,skillId,skillName,source,memberId,memberName,role,usedAt FROM skill_usage WHERE taskId=? ORDER BY usedAt DESC, rowid DESC").all(taskId) as import("../shared/contracts.js").SkillUsageRecord[];
    return { collected, records };
  }
  recordSkillUsage(taskId: string, eventKey: string, skill: { id: string; name: string }, source: SkillUsageRecord["source"], actor: Execution) {
    if (actor.taskId !== taskId || actor.role === "main") return;
    this.raw.transaction(() => {
      // Async read resolution may finish after permanent deletion.
      if (!this.raw.prepare("SELECT 1 FROM tasks WHERE id=?").get(taskId)) return;
      this.raw.prepare("INSERT OR IGNORE INTO skill_usage VALUES (?,?,?,?,?,?,?,?,?,?)").run(newId("SU"), taskId, eventKey, skill.id, skill.name, source, actor.id, actor.name, actor.role, now());
      this.raw.prepare("INSERT OR IGNORE INTO skill_usage_collection VALUES (?)").run(taskId);
    })();
  }
  private writeNewTask(task: Task) {
    this.db.insert(tasks).values(task).run();
    this.raw.prepare("INSERT INTO skill_usage_collection VALUES (?)").run(task.id);
    return this.insertEvent({
      taskId: task.id,
      kind: "task",
      summary: "目标已确认，Task 已创建",
      data: { task },
    });
  }
  insertTask(task: Task) {
    this.publish(this.db.transaction(() => this.writeNewTask(task)));
    return task;
  }
  insertConfirmedTask(task: Task, proposal: Proposal, beforeWrite?: () => void) {
    const events = this.db.transaction(() => {
      const session = this.session(task.originMainSessionId);
      if (session.target !== "main" || session.pendingProposal?.id !== proposal.id)
        throw new AppError(409, "PROPOSAL_CHANGED", "当前目标摘要已变化，请刷新后确认");
      beforeWrite?.();
      const confirmation = this.newMessage(session.id, "user", "创建任务", { proposal });
      const created = this.newMessage(session.id, "system",
        `已创建 ${task.id} · ${task.title}，TaskLead 将自动推进。`, { taskId: task.id });
      return [
        this.writeMessage(confirmation, session.name, {}, { pendingProposal: null }),
        this.writeNewTask(task),
        this.writeSession(task.title, task.id).event,
        this.writeMessage(created, session.name),
      ];
    }, { behavior: "immediate" });
    for (const event of events) this.publish(event);
    return task;
  }
  patchTask(id: string, patch: Partial<Omit<Task, "id" | "createdAt">>, beforeWrite?: () => void) {
    const previous = this.task(id);
    // Timing facts only move with lifecycle status; metadata cannot overwrite them.
    const fields = { ...patch };
    delete fields.elapsed;
    const elapsed = this.transitionElapsed(
      id,
      previous.elapsed,
      previous.status,
      fields.status ?? previous.status,
    );
    if (
      Object.entries(fields).every(
        ([key, value]) =>
          JSON.stringify(previous[key as keyof Task]) === JSON.stringify(value),
      ) &&
      JSON.stringify(previous.elapsed) === JSON.stringify(elapsed)
    )
      return previous;
    const task: Task = { ...previous, ...fields, elapsed, id, updatedAt: now() };
    let event: TaskEvent;
    this.db.transaction(() => {
      beforeWrite?.();
      this.db.update(tasks).set(task).where(eq(tasks.id, id)).run();
      event = this.insertEvent({
        taskId: id,
        kind: "task",
        summary: task.phase,
        data: { task },
      });
    });
    this.publish(event!);
    return task;
  }
  // Metadata-only write: preserve updatedAt and every execution-control field
  // so tag edits cannot satisfy or invalidate the resume authorization check.
  setTaskTags(id: string, tags: string[]) {
    const previous = this.task(id);
    if (JSON.stringify(previous.tags) === JSON.stringify(tags)) return previous;
    const task: Task = { ...previous, tags: [...tags] };
    let event: TaskEvent;
    this.db.transaction(() => {
      this.db.update(tasks).set({ tags: task.tags }).where(eq(tasks.id, id)).run();
      event = this.insertEvent({
        taskId: id,
        kind: "task",
        summary: "标签已更新",
        data: { task, hideFromLog: true },
      });
    });
    this.publish(event!);
    return this.task(id);
  }
  // Recycle membership is metadata: it keeps updatedAt, status and every
  // execution-control field so a restored task keeps its resume authorization.
  setTaskDeleted(id: string, deletedAt: string | null) {
    const previous = this.task(id);
    if (previous.deletedAt === deletedAt) return previous;
    const task: Task = { ...previous, deletedAt };
    let event: TaskEvent;
    this.db.transaction(() => {
      this.db
        .update(tasks)
        .set({ deletedAt })
        .where(eq(tasks.id, id))
        .run();
      event = this.insertEvent({
        taskId: id,
        kind: "task",
        summary: deletedAt ? "Task 已移入回收站" : "Task 已恢复",
        data: { task, hideFromLog: true },
      });
    });
    this.publish(event!);
    return this.task(id);
  }
  // Permanent deletion removes only the task management records. Sessions,
  // messages, attachments and project files stay readable and untouched.
  purgeTaskRecords(id: string): Task {
    const previous = this.task(id);
    let event: TaskEvent;
    this.db.transaction(() => {
      this.db.delete(events).where(eq(events.taskId, id)).run();
      this.latestWorkerOutputs.delete(id);
      this.db.delete(checks).where(eq(checks.taskId, id)).run();
      this.db.delete(executions).where(eq(executions.taskId, id)).run();
      this.raw
        .prepare("DELETE FROM execution_monitor_snapshots WHERE taskId = ?")
        .run(id);
      this.raw.prepare("DELETE FROM project_model_usage WHERE taskId = ?").run(id);
      this.raw.prepare("DELETE FROM skill_usage WHERE taskId = ?").run(id);
      this.raw.prepare("DELETE FROM skill_usage_collection WHERE taskId = ?").run(id);
      this.elapsedAnchors.delete(id);
      this.db.delete(tasks).where(eq(tasks.id, id)).run();
      event = this.insertEvent({
        taskId: id,
        kind: "task",
        summary: "Task 已永久删除",
        data: { purged: true, taskId: id },
      });
    });
    this.modelActivity.forget(id);
    this.publish(event!);
    return previous;
  }
  sessions(): ChatSession[] {
    return this.db
      .select()
      .from(sessions)
      .orderBy(asc(sessions.createdAt))
      .all();
  }
  session(id: string): ChatSession {
    const value = this.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, id))
      .get();
    if (!value) throw new AppError(404, "SESSION_NOT_FOUND", "找不到这个会话");
    return value;
  }
  createSession(name: string, taskId?: string): ChatSession {
    if (taskId) {
      const existing = this.db
        .select()
        .from(sessions)
        .where(eq(sessions.taskId, taskId))
        .get();
      if (existing) return existing;
      this.task(taskId);
    }
    const { session, event } = this.writeSession(name, taskId);
    this.publish(event);
    return session;
  }
  private writeSession(name: string, taskId?: string) {
    const stamp = now();
    const session: ChatSession = {
      id: newId("S"),
      name,
      target: taskId ? "task" : "main",
      taskId: taskId ?? null,
      sdkSessionFile: null,
      pendingProposal: null,
      pendingQuestionId: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
    this.db.insert(sessions).values(session).run();
    const event = this.insertEvent({
      sessionId: session.id,
      kind: "system",
      summary: "会话已创建",
    });
    return { session, event };
  }
  patchSession(
    id: string,
    patch: Partial<
      Pick<
        ChatSession,
        "name" | "sdkSessionFile" | "pendingProposal" | "pendingQuestionId"
      >
    >,
  ) {
    this.db
      .update(sessions)
      .set({ ...patch, updatedAt: now() })
      .where(eq(sessions.id, id))
      .run();
    return this.session(id);
  }
  confirmedGoalChange(sessionId: string, taskId: string, proposalId: string): Proposal | undefined {
    // A retry notice keeps the original approval in history but requires a fresh one.
    const decision = this.raw.prepare(`
      SELECT role, proposal FROM messages WHERE sessionId = ? AND role IN ('user', 'system')
        AND json_extract(proposal, '$.taskId') = ? AND json_extract(proposal, '$.id') = ?
      ORDER BY rowid DESC LIMIT 1
    `).get(sessionId, taskId, proposalId) as {role: string; proposal: string} | undefined;
    return decision?.role === "user" ? JSON.parse(decision.proposal) as Proposal : undefined;
  }
  restoreGoalCard(sessionId: string, card: Proposal, reason: string, retryPlanDigest?: string) {
    const event = this.db.transaction(() => {
      const session = this.session(sessionId);
      if (session.pendingProposal || !card.taskId) return;
      const task = this.task(card.taskId);
      if (task.goalRevision !== card.baseRevision || task.deletedAt || task.status === "completed") return;
      // A newer card can already have been confirmed or rejected, leaving an empty slot.
      const row = this.raw.prepare(`
        SELECT proposal FROM messages WHERE sessionId = ? AND role = 'assistant'
          AND proposal IS NOT NULL ORDER BY rowid DESC LIMIT 1
      `).get(sessionId) as {proposal: string} | undefined;
      const latest: Proposal | undefined = row && JSON.parse(row.proposal);
      if (latest?.id !== card.id) return;
      const pendingProposal = {...latest, retryPlanDigest};
      const notice = this.newMessage(sessionId, "system",
        `附件交接未完成：${reason}。请核对附件后在原目标卡重新确认。`,
        {proposal: pendingProposal, taskId: task.id});
      return this.writeMessage(notice, session.name, {}, {pendingProposal});
    }, {behavior: "immediate"});
    if (event) this.publish(event);
  }
  /** Derive actions from current session pointers and the original assistant cards. */
  pendingMainActions(): MessageCenterItem[] {
    const result: MessageCenterItem[] = [];
    const card = this.raw.prepare(`SELECT id, sessionId, createdAt, content, type, proposal, question FROM messages
      WHERE sessionId = ? AND role = 'assistant' AND id = ?`);
    const proposalCard = this.raw.prepare(`SELECT id, sessionId, createdAt, content, type, proposal, question FROM messages
      WHERE sessionId = ? AND role = 'assistant' AND json_extract(proposal, '$.id') = ? ORDER BY rowid DESC LIMIT 1`);
    for (const session of this.sessions().filter(s => s.target === "main")) {
      if (session.pendingQuestionId && !this.answerForQuestion(session.pendingQuestionId)) {
        const row = card.get(session.id, session.pendingQuestionId) as CenterRow | undefined;
        if (row?.question) result.push(centerItem(row, session.name, true));
      }
      const proposal = session.pendingProposal;
      if (!proposal) continue;
      if (proposal.taskId) {
        const task = this.db.select().from(tasks).where(eq(tasks.id, proposal.taskId)).get();
        if (!task || task.deletedAt || task.status === "completed" || task.goalRevision !== proposal.baseRevision) continue;
      } else if (proposal.review) {
        const scope = this.currentScopeQuestion(session.id);
        if (!scope?.confirmed || scope.id !== proposal.review.scopeId || this.reviewedChangeWasCreated(proposal.review.changeName)) continue;
      }
      const row = proposalCard.get(session.id, proposal.id) as CenterRow | undefined;
      if (row) result.push(centerItem(row, session.name, true));
    }
    return result.sort(centerOrder);
  }
  messageCenter(cursor?: string): MessageCenterPage {
    let boundary: [string, string] | undefined;
    if (cursor) {
      try {
        const decoded: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
        if (!Array.isArray(decoded) || decoded.length !== 2 || !decoded.every(v => typeof v === "string" && v.length > 0 && v.length <= 100)) throw new Error();
        boundary = decoded as [string, string];
      } catch { throw new AppError(400, "INVALID_CURSOR", "无效的消息游标"); }
    }
    const pending = this.pendingMainActions(), pendingIds = new Set(pending.map(item => item.id));
    // Exclude pending before applying the page bound, including very old cards.
    const exclusions = [...pendingIds];
    const where = exclusions.length ? `AND m.id NOT IN (${exclusions.map(() => "?").join(",")})` : "";
    const before = boundary ? "AND (m.createdAt < ? OR (m.createdAt = ? AND m.id < ?))" : "";
    const rows = this.raw.prepare(`SELECT m.id, m.sessionId, m.createdAt, m.content, m.type, m.proposal, m.question, s.name AS sessionName
      FROM messages m JOIN sessions s ON s.id = m.sessionId
      WHERE s.target = 'main' AND m.role = 'assistant' AND m.type IN ('attention', 'completion') ${where} ${before}
      ORDER BY m.createdAt DESC, m.id DESC LIMIT 31`).all(...exclusions, ...(boundary ? [boundary[0], boundary[0], boundary[1]] : [])) as (CenterRow & {sessionName: string})[];
    const history = rows.slice(0, 30).map(row => centerItem(row, row.sessionName, false));
    const last = history.at(-1);
    return { pending, history, nextCursor: rows.length > 30 && last ? Buffer.from(JSON.stringify([last.createdAt, last.id])).toString("base64url") : null };
  }
  messages(id: string): Message[] {
    this.session(id);
    const files = this.sessionAttachments(id);
    return this.db
      .select()
      .from(messages)
      .where(eq(messages.sessionId, id))
      .orderBy(asc(messages.createdAt), sql`rowid`)
      .all()
      .map((message) => ({
        ...message,
        attachments: files.filter((file) => file.messageId === message.id),
      }));
  }
  currentScopeQuestion(sessionId: string): { id: string; confirmed: boolean } | undefined {
    const row = this.raw.prepare(`
      SELECT id FROM messages WHERE sessionId = ? AND role = 'assistant'
        AND json_extract(question, '$.purpose') = 'task-scope'
      ORDER BY rowid DESC LIMIT 1
    `).get(sessionId) as { id: string } | undefined;
    if (!row) return;
    return { id: row.id, confirmed: this.answerForQuestion(row.id)?.content === "按此范围拟提案" };
  }
  reviewProposal(sessionId: string, id: string): Proposal | undefined {
    const row = this.raw.prepare(`
      SELECT proposal FROM messages WHERE sessionId = ? AND role = 'assistant'
        AND json_extract(proposal, '$.id') = ? ORDER BY rowid DESC LIMIT 1
    `).get(sessionId, id) as { proposal: string } | undefined;
    return row && JSON.parse(row.proposal) as Proposal;
  }
  publishProposal(sessionId: string, content: string, proposal: Proposal) {
    const session = this.session(sessionId);
    const message = this.newMessage(sessionId, "assistant", content, { proposal, type: "attention" });
    this.publish(this.db.transaction(() =>
      this.writeMessage(message, session.name, { role: "main" }, { pendingProposal: proposal })));
  }
  reviewedChangeWasCreated(changeName: string) {
    return !!this.raw.prepare(`
      SELECT 1 FROM messages WHERE role = 'user' AND json_extract(proposal, '$.review.changeName') = ? LIMIT 1
    `).get(changeName);
  }
  sessionAttachments(sessionId: string): Attachment[] {
    return this.db
      .select({
        id: attachments.id,
        messageId: attachments.messageId,
        sessionId: messages.sessionId,
        name: attachments.name,
        mimeType: attachments.mimeType,
        size: attachments.size,
      })
      .from(attachments)
      .innerJoin(messages, eq(attachments.messageId, messages.id))
      .where(eq(messages.sessionId, sessionId))
      .all();
  }
  attachment(id: string): Attachment {
    const file = this.db
      .select({
        id: attachments.id,
        messageId: attachments.messageId,
        sessionId: messages.sessionId,
        name: attachments.name,
        mimeType: attachments.mimeType,
        size: attachments.size,
      })
      .from(attachments)
      .innerJoin(messages, eq(attachments.messageId, messages.id))
      .where(eq(attachments.id, id))
      .get();
    if (!file) throw new AppError(404, "ATTACHMENT_NOT_FOUND", "找不到该附件");
    return file;
  }
  // Shared by ordinary messages and questions so a short transaction writes
  // the message, its attachment rows, the session stamp and one event together.
  private writeMessage(
    message: Message,
    sessionName: string,
    activity: Partial<Pick<TaskEvent, "actorId" | "role" | "model">> & {
      hideFromLog?: boolean;
    } = {},
    sessionPatch: Partial<ChatSession> = {},
  ) {
    if (message.anchorUserMessageId && (message.role !== "assistant" ||
        !this.raw.prepare("SELECT 1 FROM messages WHERE id=? AND sessionId=? AND role='user'")
          .get(message.anchorUserMessageId, message.sessionId)))
      throw new AppError(400, "INVALID_REPLY_ANCHOR", "回复与用户消息不属于同一会话");
    this.db.insert(messages).values(message).run();
    for (const file of message.attachments)
      this.db.insert(attachments).values(file).run();
    this.db
      .update(sessions)
      .set({ ...sessionPatch, updatedAt: message.createdAt })
      .where(eq(sessions.id, message.sessionId))
      .run();
    return this.insertEvent({
      actorId: activity.actorId,
      role: activity.role,
      model: activity.model,
      sessionId: message.sessionId,
      taskId: message.taskId,
      kind: "message",
      summary: message.content.slice(0, 180),
      data: {
        message,
        hideFromLog: activity.hideFromLog,
        sessionName,
      },
    });
  }
  private newMessage(
    sessionId: string,
    role: Message["role"],
    content: string,
    extra: MessageExtra,
  ): Message {
    const message: Message = {
      id: newId("msg"),
      sessionId,
      role,
      type: "normal",
      content,
      proposal: null,
      question: null,
      replyToQuestionId: null,
      delivery: null,
      taskId: null,
      ...extra,
      attachments: [],
      createdAt: now(),
    };
    message.attachments = (extra.attachments ?? []).map(
      ({ id, name, mimeType, size }) => ({
        id,
        name,
        mimeType,
        size,
        messageId: message.id,
        sessionId,
      }),
    );
    return message;
  }
  message(
    sessionId: string,
    role: Message["role"],
    content: string,
    extra: MessageExtra = {},
    activity: Partial<Pick<TaskEvent, "actorId" | "role" | "model">> & {
      hideFromLog?: boolean;
    } = {},
  ): Message {
    const session = this.session(sessionId);
    const message = this.newMessage(sessionId, role, content, extra);
    this.publish(this.db.transaction(() => this.writeMessage(message, session.name, activity)));
    return message;
  }
  private previewSummary(sessionId: string, messageId: string) {
    const row = this.db.select({ preview: messages.preview }).from(messages)
      .where(and(eq(messages.sessionId, sessionId), eq(messages.id, messageId), eq(messages.role, "assistant"))).get();
    if (!row?.preview)
      throw new AppError(404, "PREVIEW_NOT_FOUND", "该会话的预览不可用");
    return row.preview;
  }

  visualPreview(sessionId: string, messageId: string): VisualPreview {
    const row = this.db
      .select({ summary: messages.preview, variants: visualPreviews.variants })
      .from(visualPreviews)
      .innerJoin(messages, eq(messages.id, visualPreviews.messageId))
      .where(and(eq(messages.id, messageId), eq(messages.sessionId, sessionId)))
      .get();
    if (!row?.summary)
      throw new AppError(404, "PREVIEW_NOT_FOUND", "该会话的预览不可用");
    return { ...row.summary, variants: row.variants };
  }

  recoverPrototypeMoves(files: PrototypeFiles) {
    const candidates = this.raw
      .prepare(
        "SELECT sessionId, proposal FROM messages WHERE proposal IS NOT NULL AND json_type(proposal,'$.prototypeDigests')='object' ORDER BY rowid DESC",
      )
      .all() as { sessionId: string; proposal: string }[];
    for (const row of candidates) {
      const proposal = JSON.parse(row.proposal) as Proposal;
      const taskId = proposal.taskId ?? "T-" + proposal.id.slice(2);
      for (const [path, digest] of Object.entries(
        proposal.prototypeDigests ?? {},
      )) {
        const committed = !!proposal.prototypes?.some(
          (ref) =>
            ref.path === path.replace(/^sessions\/[^/]+/, "tasks/" + taskId),
        );
        try {
          files.recover(
            { type: "prototype", path, title: proposal.title },
            taskId,
            digest,
            committed,
          );
        } catch (error) {
          this.message(
            row.sessionId,
            "system",
            `原型交接需要核对：${path} · ${errorText(error)}`,
          );
        }
      }
    }
  }

  taskPrototype(path: string) {
    // Confirmed goal cards outlive removal of a task's management record.
    const result = this.raw
      .prepare(
        `
      SELECT item.value AS ref FROM tasks, json_each(tasks.prototypes) item
      WHERE json_extract(item.value,'$.path')=? UNION ALL
      SELECT item.value AS ref FROM messages, json_each(messages.proposal,'$.prototypes') item
      WHERE json_extract(item.value,'$.path')=? LIMIT 1
    `,
      )
      .get(path, path) as { ref: string } | undefined;
    return result && (JSON.parse(result.ref) as PrototypeReference);
  }

  sessionTaskPrototype(sessionId: string, path: string) {
    // A directory already handed to a task is reusable by the originating
    // conversation, even if its management record was later removed.
    const result = this.raw.prepare(`
      SELECT item.value AS ref FROM messages, json_each(messages.proposal,'$.prototypes') item
      WHERE messages.sessionId=? AND json_extract(item.value,'$.path')=? LIMIT 1
    `).get(sessionId, path) as {ref: string} | undefined;
    return result && (JSON.parse(result.ref) as PrototypeReference);
  }

  prototypeSources(sessionId: string) {
    const refs = new Map<string, PrototypeReference>();
    const frozen = new Set<string>();
    const reviewedDigests = new Map<string, string>();
    for (const row of this.db
      .select({ preview: messages.preview, proposal: messages.proposal })
      .from(messages)
      .where(eq(messages.sessionId, sessionId))
      .all()) {
      for (const variant of row.preview?.variants ?? []) {
        if (!variant.prototype) continue;
        refs.set(variant.prototype.path, variant.prototype);
        if (variant.reviewed) {
          frozen.add(variant.prototype.path);
          if (variant.digest) reviewedDigests.set(variant.prototype.path, variant.digest);
        }
      }
      for (const ref of row.proposal?.prototypes ?? []) {
        refs.set(ref.path, ref);
        frozen.add(ref.path);
        const digest = row.proposal?.prototypeDigests?.[ref.path];
        if (digest) reviewedDigests.set(ref.path, digest);
      }
    }
    return { refs, frozen, reviewedDigests };
  }

  // Called inside the same SQLite transaction that adopts the task materials.
  relocatePrototype(
    sessionId: string,
    before: string,
    after: PrototypeReference,
    sourceDigest: string,
    digest: string,
  ) {
    if (before === after.path) return;
    function relocatedGoal(proposal: Proposal | null) {
      if (!proposal?.prototypes?.some(ref => ref.path === before)) return;
      const reviewedDigest = proposal.prototypeDigests?.[before];
      const prototypeDigests = { ...proposal.prototypeDigests };
      // Renaming and adding the Task header may advance an intact reference,
      // but an older review of different contents must stay out of date.
      if (!proposal.review || reviewedDigest === sourceDigest) prototypeDigests[after.path] = digest;
      else if (reviewedDigest) prototypeDigests[after.path] = reviewedDigest;
      else delete prototypeDigests[after.path];
      return {
        ...proposal,
        prototypeDigests,
        prototypes: proposal.prototypes.map(ref => ref.path === before ? after : ref),
      };
    }
    const pending = relocatedGoal(this.session(sessionId).pendingProposal);
    if (pending) this.db.update(sessions).set({pendingProposal: pending}).where(eq(sessions.id,sessionId)).run();
    const rows = this.db
      .select({
        id: messages.id,
        preview: messages.preview,
        proposal: messages.proposal,
      })
      .from(messages)
      .where(eq(messages.sessionId, sessionId))
      .all();
    for (const row of rows) {
      if (row.preview?.variants.some((v) => v.prototype?.path === before)) {
        const doc = this.visualPreview(sessionId, row.id);
        const variants = doc.variants.map((v) =>
          v.prototype?.path === before ? { ...v, prototype: after, digest, reviewed: true } : v,
        );
        const summary = {
          ...row.preview,
          revision: doc.revision + 1,
          defaultVariantId: variants.find(v => v.prototype?.path === after.path)!.id,
          variants: variants.map(({ content, ...meta }) => meta),
        };
        this.db
          .update(messages)
          .set({ preview: summary })
          .where(eq(messages.id, row.id))
          .run();
        this.db
          .update(visualPreviews)
          .set({ variants })
          .where(eq(visualPreviews.messageId, row.id))
          .run();
      }
      const proposal = relocatedGoal(row.proposal);
      if (proposal) {
        this.db
          .update(messages)
          .set({ proposal })
          .where(eq(messages.id, row.id))
          .run();
      }
    }
  }

  async publishPreview(
    sessionId: string,
    input: PreviewInput,
    signal?: AbortSignal,
    directories?: PrototypeFiles,
  ) {
    if (this.session(sessionId).target !== "main")
      throw new AppError(403, "MAIN_ONLY", "仅 Main 会话可以发布讨论预览");
    const {
      title,
      variants: inputVariants,
      messageId,
      defaultVariantId,
    } = await prepareVisualPreview(input);
    signal?.throwIfAborted();
    if (
      hasRegisteredSecret(title) ||
      inputVariants.some(({ id, label, description, content, prototype }) =>
        [
          id,
          label,
          description ?? "",
          content,
          prototype?.title ?? "",
          prototype?.path ?? "",
        ].some(hasRegisteredSecret),
      )
    )
      throw new AppError(
        400,
        "PREVIEW_CONTAINS_SECRET",
        "预览包含已登记的凭据，请移除后重试",
      );
    const id = messageId ?? newId("msg");
    const moves = new FileMoves();
    const publish = () =>
      this.db.transaction(() => {
        const session = this.session(sessionId);
        const old = messageId ? this.visualPreview(sessionId, messageId) : null;
        const state = inputVariants.some((v) => v.prototype)
          ? this.prototypeSources(sessionId)
          : undefined;
        const variants: PreviewVariant[] = inputVariants.map((v) => {
          if (!v.prototype) return v;
          if (!directories || !state)
            throw new AppError(400, "INVALID_PROTOTYPE", "需要已准备的目录");
          if (v.prototype.path.startsWith("tasks/")) {
            const previous = old?.variants.find(
              (item) => item.prototype?.path === v.prototype!.path,
            );
            if (!previous?.prototype)
              throw new AppError(400, "INVALID_PROTOTYPE", "目录不属于此预览");
            return {
              ...previous,
              id: v.id,
              label: v.label,
              description: v.description,
            };
          }
          const digest = directories.publish(
            v.prototype,
            sessionId,
            state.frozen,
            moves,
          );
          const reviewed = state.reviewedDigests.get(v.prototype.path);
          if (reviewed && digest !== reviewed) throw new AppError(409, "PROTOTYPE_CHANGED", "已评审的原型内容已变化");
          return {
            ...v,
            digest,
            ...(input.review || state.frozen.has(v.prototype.path)
              ? { reviewed: true }
              : {}),
          };
        });
        const summary: PreviewSummary = {
          title,
          revision: (old?.revision ?? 0) + 1,
          defaultVariantId: defaultVariantId ?? variants[0]!.id,
          variants: variants.map(({ content: _body, ...meta }) => meta),
        };
        let event: TaskEvent;
        if (old) {
          const variantsChanged =
            JSON.stringify(old.variants) !== JSON.stringify(variants);
          if (
            old.title === title &&
            old.defaultVariantId === summary.defaultVariantId &&
            !variantsChanged
          )
            return {
              event: null,
              summary: { ...summary, revision: old.revision },
            };
          this.db
            .update(messages)
            .set({ content: title, preview: summary })
            .where(eq(messages.id, id))
            .run();
          if (variantsChanged && session.pendingQuestionId) {
            const pending = this.db
              .select({ question: messages.question })
              .from(messages)
              .where(eq(messages.id, session.pendingQuestionId))
              .get();
            if (pending?.question?.previewMessageId === id)
              this.db
                .update(sessions)
                .set({ pendingQuestionId: null })
                .where(eq(sessions.id, sessionId))
                .run();
          }
          event = this.insertEvent({
            sessionId,
            kind: "message",
            summary: "预览已更新",
            data: { previewUpdated: id },
          });
        } else {
          event = this.writeMessage(
            {
              id,
              sessionId,
              role: "assistant",
              type: "normal",
              content: title,
              preview: summary,
              proposal: null,
              question: null,
              replyToQuestionId: null,
              delivery: null,
              taskId: null,
              attachments: [],
              createdAt: now(),
            },
            session.name,
            { role: "main" },
          );
        }
        this.db
          .insert(visualPreviews)
          .values({ messageId: id, variants })
          .onConflictDoUpdate({
            target: visualPreviews.messageId,
            set: { variants },
          })
          .run();
        return { event, summary };
      });
    let result: ReturnType<typeof publish>;
    try {
      result = publish();
    } catch (error) {
      moves.rollback();
      throw error;
    }
    moves.finish();
    if (result.event) this.publish(result.event);
    return { messageId: id, ...result.summary };
  }

  // Publishing a question makes it the only submittable question in the
  // session; unanswered history stays readable but no longer accepts answers.
  askQuestion(
    sessionId: string,
    content: string,
    question: Question,
    extra: Pick<Message, "type" | "taskId">,
    activity: Partial<Pick<TaskEvent, "actorId" | "role" | "model">> = {},
  ): Message {
    const session = this.session(sessionId);
    const message: Message = {
      id: newId("msg"),
      sessionId,
      role: "assistant",
      type: extra.type,
      content,
      proposal: null,
      question,
      replyToQuestionId: null,
      delivery: null,
      taskId: extra.taskId,
      attachments: [],
      createdAt: now(),
    };
    let event: TaskEvent;
    this.db.transaction(() => {
      if (question.previewMessageId) {
        const preview = this.previewSummary(
          sessionId,
          question.previewMessageId,
        );
        const options = question.options ?? [];
        if (
          session.target !== "main" ||
          question.kind !== "single" ||
          options.length !== preview.variants.length ||
          !options.every((option) =>
            preview.variants.some(
              (v) => v.id === option.id && v.label === option.label,
            ),
          )
        )
          throw new AppError(
            400,
            "INVALID_PREVIEW_OPTIONS",
            "单选项必须与本预览的方案标识和名称一致",
          );
      }
      event = this.writeMessage(message, session.name, activity, {
        pendingQuestionId: message.id,
        ...(question.purpose === "task-scope" && !session.pendingProposal?.taskId ? { pendingProposal: null } : {}),
      });
    });
    this.publish(event!);
    return message;
  }
  answerForQuestion(questionId: string): Message | undefined {
    const row = this.db
      .select()
      .from(messages)
      .where(eq(messages.replyToQuestionId, questionId))
      .get();
    return row && { ...row, attachments: [] };
  }
  // Rechecks ownership and the current pointer inside the insert transaction,
  // so duplicate or expired submissions leave no partial user message.
  answerQuestion(
    sessionId: string,
    questionId: string,
    content: string,
    activity: Partial<Pick<TaskEvent, "actorId" | "role" | "model">> = {},
  ): Message {
    const session = this.session(sessionId);
    const question = this.db
      .select()
      .from(messages)
      .where(and(eq(messages.id, questionId), eq(messages.sessionId, sessionId)))
      .get();
    if (!question?.question || question.role !== "assistant")
      throw new AppError(404, "QUESTION_NOT_FOUND", "找不到这个会话中的问题");
    if (session.pendingQuestionId !== questionId)
      throw new AppError(
        409,
        "QUESTION_NOT_OPEN",
        this.answerForQuestion(questionId)
          ? "这个问题已经回答"
          : "问题已更新或失效，请读取当前问题",
      );
    const message: Message = {
      id: newId("msg"),
      sessionId,
      role: "user",
      type: "normal",
      content,
      proposal: null,
      question: null,
      replyToQuestionId: questionId,
      delivery: null,
      taskId: session.taskId,
      attachments: [],
      createdAt: now(),
    };
    let event: TaskEvent;
    try {
      this.db.transaction(() => {
        event = this.writeMessage(message, session.name, activity, {
          pendingQuestionId: null,
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE")
        throw new AppError(409, "QUESTION_ANSWERED", "这个问题已经回答");
      throw error;
    }
    this.publish(event!);
    return message;
  }
  executions(taskId?: string): Execution[] {
    const rows = taskId
      ? this.db
          .select()
          .from(executions)
          .where(eq(executions.taskId, taskId))
          .orderBy(asc(executions.createdAt))
          .all()
      : this.db.select().from(executions).all();
    const redact = this.executionRedactor();
    return rows.map(row => publicResult(row, redact));
  }
  putExecution(record: Execution, startsImplementation = false) {
    const value = publicResult(record, this.executionRedactor());
    const pending: TaskEvent[] = [];
    this.db.transaction(() => {
      this.db.insert(executions).values(value)
        .onConflictDoUpdate({ target: executions.id, set: value }).run();
      if (startsImplementation && value.taskId && value.role === "worker") {
        const changed = this.raw.prepare(
          "UPDATE tasks SET implementationStarted = 1, phase = ?, updatedAt = ? WHERE id = ? AND implementationStarted IS NOT 1",
        ).run("正在实施", now(), value.taskId);
        if (changed.changes) {
          const task = this.task(value.taskId);
          pending.push(this.insertEvent({ taskId: task.id, kind: "task", summary: task.phase, data: { task } }));
        }
      }
      pending.push(this.insertEvent({
        taskId: value.taskId, sessionId: value.sessionId, actorId: value.id,
        role: value.role, model: value.model, kind: "agent",
        summary: `${value.name} · ${value.status}`, data: { execution: value },
      }));
    });
    const active = this.activeWorkers.has(value.id);
    if (value.role === "worker" && startsImplementation && value.status === "running")
      this.activeWorkers.set(value.id, { id: value.id, name: value.name, taskId: value.taskId });
    else if (active && value.status !== "running")
      this.activeWorkers.delete(value.id);
    if (active !== this.activeWorkers.has(value.id)) this.publishActiveWorkers();
    for (const event of pending) this.publish(event);
  }
  check(value: Check) {
    this.db.insert(checks).values(value).run();
    this.event({
      taskId: value.taskId,
      kind: "test",
      summary: `${value.name} · ${value.exitCode === 0 ? "通过" : "失败"}`,
      data: { check: value },
    });
    return value;
  }
  checks(taskId: string): Check[] {
    return this.db
      .select()
      .from(checks)
      .where(eq(checks.taskId, taskId))
      .orderBy(asc(checks.createdAt))
      .all();
  }
  // Executions, snapshots and the bounded public log are read in one
  // transaction so a monitor query sees one consistent set of facts.
  monitorData(taskId: string) {
    return this.raw.transaction(() => ({
      executions: this.executions(taskId),
      snapshots: this.monitorSnapshots(taskId),
      modelActivity: this.modelActivity.read(taskId),
      events: this.eventList(taskId),
    }))();
  }
  monitorSnapshots(taskId: string): ExecutionMonitorSnapshot[] {
    const rows = this.raw
      .prepare(
        "SELECT * FROM execution_monitor_snapshots WHERE taskId = ? ORDER BY startedAt",
      )
      .all(taskId) as RawMonitorSnapshot[];
    return rows.map(parseMonitorSnapshot);
  }
  monitorSnapshot(executionId: string): ExecutionMonitorSnapshot | undefined {
    const row = this.raw
      .prepare("SELECT * FROM execution_monitor_snapshots WHERE executionId = ?")
      .get(executionId) as RawMonitorSnapshot | undefined;
    return row ? parseMonitorSnapshot(row) : undefined;
  }
  // The caller supplies an absolute checkpoint. Replacing the row therefore
  // never accumulates twice, and lifecycle timestamps stay on `executions`.
  saveMonitorSnapshot(value: ExecutionMonitorSnapshot) {
    const previous = this.monitorSnapshot(value.executionId);
    const changed =
      !previous || monitorFacts(previous) !== monitorFacts(value);
    this.raw
      .prepare(
        `INSERT INTO execution_monitor_snapshots (
          executionId, taskId, sessionId, baselineEntryId, latestEntryId,
          startedAt, sampledAt, finishedAt, input, output, cacheRead, cacheWrite,
          reasoning, sources, compactions, contextTokens, contextWindow,
          contextSampledAt, incomplete
        ) VALUES (
          @executionId, @taskId, @sessionId, @baselineEntryId, @latestEntryId,
          @startedAt, @sampledAt, @finishedAt, @input, @output, @cacheRead,
          @cacheWrite, @reasoning, @sources, @compactions, @contextTokens,
          @contextWindow, @contextSampledAt, @incomplete
        ) ON CONFLICT(executionId) DO UPDATE SET
          taskId = excluded.taskId, sessionId = excluded.sessionId,
          baselineEntryId = excluded.baselineEntryId,
          latestEntryId = excluded.latestEntryId,
          sampledAt = excluded.sampledAt, finishedAt = excluded.finishedAt,
          input = excluded.input, output = excluded.output,
          cacheRead = excluded.cacheRead, cacheWrite = excluded.cacheWrite,
          reasoning = excluded.reasoning, sources = excluded.sources,
          compactions = excluded.compactions,
          contextTokens = excluded.contextTokens,
          contextWindow = excluded.contextWindow,
          contextSampledAt = excluded.contextSampledAt,
          incomplete = excluded.incomplete`,
      )
      .run({
        ...value,
        incomplete: value.incomplete ? 1 : 0,
      });
    // A collection boundary with no reported usage is not a usage event.
    if (!changed || value.sources === 0) return value;
    this.publish(
      this.insertEvent({
        taskId: value.taskId,
        actorId: value.executionId,
        kind: "agent",
        summary: "执行用量已更新",
        data: {
          monitorChanged: true,
          hideFromLog: true,
          executionId: value.executionId,
        },
      }),
    );
    return value;
  }
  completeTask(id: string, result: Delivery) {
    const current = this.task(id);
    if (current.status === "completed") return current;
    const task: Task = {
      ...current,
      status: "completed",
      phase: "已验证并交付",
      result,
      elapsed: this.transitionElapsed(id, current.elapsed, current.status, "completed"),
      updatedAt: now(),
    };
    const message: Message = {
      id: newId("msg"),
      sessionId: task.originMainSessionId,
      role: "system",
      type: "normal",
      content: `${task.title} 已通过验证并启动成果。`,
      attachments: [],
      proposal: null,
      question: null,
      replyToQuestionId: null,
      delivery: result,
      taskId: id,
      createdAt: now(),
    };
    const pending: TaskEvent[] = [];
    const sessionName = this.session(task.originMainSessionId).name;
    this.db.transaction(() => {
      this.db.update(tasks).set(task).where(eq(tasks.id, id)).run();
      this.db.insert(messages).values(message).run();
      pending.push(
        this.insertEvent({
          taskId: id,
          kind: "task",
          summary: task.phase,
          data: { task },
        }),
      );
      pending.push(
        this.insertEvent({
          taskId: id,
          sessionId: message.sessionId,
          kind: "message",
          summary: message.content,
          data: { message, sessionName },
        }),
      );
    });
    for (const event of pending) this.publish(event);
    return task;
  }
  private interruptTask(task: Task, reason: string) {
    const interrupted: Task = {
      ...task,
      status: "paused",
      phase: "执行已中断",
      pauseReason: reason,
      elapsed: this.stopElapsed(task.id, task.elapsed, "freeze"),
      updatedAt: now(),
    };
    let event: TaskEvent;
    this.db.transaction(() => {
      this.db.update(tasks).set(interrupted).where(eq(tasks.id, task.id)).run();
      event = this.insertEvent({
        taskId: task.id,
        kind: "task",
        summary: interrupted.phase,
        data: { task: interrupted },
      });
    });
    this.publish(event!);
    return interrupted;
  }
  markInterrupted(reason = "Server 曾退出；请检查工作区后通过 Main 继续") {
    for (const task of this.listTasks())
      if (["running", "pausing", "queued"].includes(task.status))
        this.interruptTask(task, reason);
    for (const run of this.executions())
      if (run.status === "running")
        this.putExecution({ ...run, status: "paused", updatedAt: now() });
    for (const task of this.listTasks())
      if (task.result?.previewStatus === "running")
        this.patchTask(task.id, {
          result: { ...task.result, previewStatus: "stopped" },
        });
  }
}

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const redactionMarker = "[REDACTED]";
const secretsByFirstChar = new Map<string, string[]>();
export function registerSecret(value: string) {
  if (!value) return;
  const first = value[0]!;
  const candidates = secretsByFirstChar.get(first) ?? [];
  if (candidates.includes(value)) return;
  candidates.push(value);
  candidates.sort((a, b) => b.length - a.length);
  secretsByFirstChar.set(first, candidates);
}
export function hasRegisteredSecret(value: string | Buffer) {
  for (const candidates of secretsByFirstChar.values())
    if (candidates.some(secret => value.includes(secret))) return true;
  return false;
}
export function redactText(value: string) {
  return publicChunk(value, true).text;
}

// Old and new execution records share a read path. Preserve a mask already
// written by the publisher, while still checking keys that cross its boundary.
function redactPublishedText(value: string) {
  return publicChunk(value, true, true).text;
}
// Match left-to-right, longest first. If a longer key could continue in the
// next chunk, keep the raw suffix private until we know which key matched.
export function publicChunk(value: string, final: boolean, preserveMasks = false) {
  let text = "", start = 0, maskEnd = 0;
  if (!secretsByFirstChar.size) return { text: value, rest: "" };
  for (let offset = 0; offset < value.length; offset++) {
    if (preserveMasks && value.startsWith(redactionMarker, offset)) maskEnd = offset + redactionMarker.length;
    const candidates = secretsByFirstChar.get(value[offset]!);
    if (!candidates) continue;
    for (const secret of candidates) {
      if (!final && offset + secret.length > value.length && secret.startsWith(value.slice(offset)))
        return { text: text + value.slice(start, offset), rest: value.slice(offset) };
      if (!value.startsWith(secret, offset)) continue;
      if (offset + secret.length <= maskEnd) break;
      text += value.slice(start, offset) + redactionMarker;
      start = offset + secret.length;
      offset = start - 1;
      break;
    }
  }
  return { text: text + value.slice(start), rest: "" };
}
export const errorText = (error: unknown) =>
  redactText(error instanceof Error ? error.message : String(error));
