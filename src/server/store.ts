import { sessionNameSchema, type StrategyDecision } from "../shared/contracts.js";
import { proposalTaskId } from "../shared/task-identity.js";
import { executionTeamSchema, type ExecutionTeam } from "../shared/execution-presets.js";
import type { PreviewInput, PreviewSummary, VisualPreview, PreviewVariant } from "../shared/visual-preview.js";
import { prepareVisualPreview } from "./visual-preview.js";
import { FileMoves, type PrototypeFiles } from "./prototype-files.js";
import type { PrototypeReference } from "../shared/prototype.js";
import Database from "better-sqlite3";
import { MemoryHistory } from "./memory-history.js";
import { MainSkillActionStore } from "./main-skill-action-store.js";
import { ModelActivityStore } from "./model-activity-store.js";
import { initializeModelUsage } from "./model-usage.js";
import { recoverLegacyChatOrder } from "./legacy-chat-order.js";
import { DeliveryStore, appendEvidence, deliveryConflict, deliveryGitIdentity, requiredDeliveryChecks, sameEvidenceScope, type DeliveryEvidenceBatch,
  type DeliveryObservation, type DeliveryRecord, type DeliveryReviewDecision, type DeliverySubmission, type VerificationRecord } from "./delivery-store.js";
import { defaultDeliveryPolicy, deliveryPolicySchema, deliveryVerificationSchema, type DeliveryList,
  type DeliveryPolicy, type DeliveryVerification, type DeliveryVersion, type ReviewAttention } from "../shared/delivery.js";
import type { LegacyAppliedDelivery, PreparedDelivery } from "./engineering.js";
import type { DeliveryEvidenceCheck, DeliveryEvidenceScope, DeliveryEvidenceTarget, FrozenEvidenceSource, RegisteredDeliveryMaterial } from "./delivery-evidence.js";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { and, asc, desc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  ChatSession,
  SessionDeletionResult,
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
  proposal: string | null; question: string | null; reviewAttention?: string | null;
}
function centerItem(row: CenterRow, sessionName: string, pending: boolean): MessageCenterItem {
  const proposal: Proposal | null = row.proposal ? JSON.parse(row.proposal) : null;
  const question: Question | null = row.question ? JSON.parse(row.question) : null;
  const kind = question ? (question.purpose === "task-scope" ? "scope" : "question")
    : proposal ? (proposal.taskId ? "goal" : "proposal")
    : row.type === "completion" ? "completion" : "attention";
  const reviewAttention: ReviewAttention | undefined = row.reviewAttention ? JSON.parse(row.reviewAttention) : undefined;
  return { id: row.id, sessionId: row.sessionId, sessionName, createdAt: row.createdAt, kind,
    summary: (reviewAttention ? `${reviewAttention.taskTitle} · ${reviewAttention.summary}` : proposal?.title || row.content)
      .replace(/\s+/g, " ").trim().slice(0, 240), pending, ...(reviewAttention && { reviewAttention }) };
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
// Kept out of the public Message shape (and therefore out of history and SSE).
type MessageInputMetadata = { leadingSkillEnd: number } | { isProposalRejection: true };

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
  deliveryPolicy: text({ mode: "json" }).$type<DeliveryPolicy>(),
  verification: text().$type<DeliveryVerification>(),
  status: text({
    enum: ["queued", "running", "pending_review", "pausing", "paused", "failed", "completed"],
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
  reviewAttention: text({ mode: "json" }).$type<ReviewAttention>(),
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
  cacheHitRate?: number | null;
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
  phase: text().$type<Check["phase"]>(),
  candidateId: text(),
  deliveryRevision: integer(),
  instanceId: text(),
  browserReport: text({ mode: "json" }).$type<DeliveryEvidenceCheck["browserReport"]>(),
  outputTruncated: integer({ mode: "boolean" }),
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

// Normalize older event JSON without changing its cursor or stored text.
function publicStoredEvent(event: TaskEvent): TaskEvent {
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
    value.cacheHitRate ?? null,
    value.incomplete,
  ]);
}

export class Store {
  readonly mainSkillActions: MainSkillActionStore;
  readonly memoryHistory: MemoryHistory;
  readonly modelActivity: ModelActivityStore;
  readonly raw: Database.Database;
  readonly db: ReturnType<typeof drizzle>;
  private readonly deliveries: DeliveryStore;
  private listeners = new Set<(event: TaskEvent) => void>();
  private deltaListeners = new Set<(event: TextDelta) => void>();
  private replyActivityListeners = new Set<(event: ReplyActivity) => void>();
  private activeReplyActivities = new Map<string, ReplyActivity>();
  private activeChatText = new Map<string, TextDelta>();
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
      this.memoryHistory = new MemoryHistory(this.raw);
      this.raw.exec(`
        CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, confirmedGoal TEXT NOT NULL, criteria TEXT NOT NULL, attachmentIds TEXT NOT NULL DEFAULT '[]', tags TEXT NOT NULL DEFAULT '[]', originMainSessionId TEXT NOT NULL, relatedTaskId TEXT, goalRevision INTEGER NOT NULL, status TEXT NOT NULL, phase TEXT NOT NULL, pauseReason TEXT, worktree TEXT, changeName TEXT NOT NULL, changeRoot TEXT, baseSha TEXT, baseBranch TEXT, commitSha TEXT, mergeSha TEXT, artifacts TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT, implementationStarted INTEGER, elapsed TEXT);
        CREATE TABLE IF NOT EXISTS task_execution_teams (taskId TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE, team TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL, target TEXT NOT NULL, taskId TEXT, sdkSessionFile TEXT, pendingProposal TEXT, pendingQuestionId TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
        CREATE UNIQUE INDEX IF NOT EXISTS task_session ON sessions(taskId) WHERE target = 'task';
        CREATE TABLE IF NOT EXISTS consumed_reviewed_changes (name TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS accepted_task_prototypes (path TEXT PRIMARY KEY, reference TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, sessionId TEXT NOT NULL, role TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'normal', content TEXT NOT NULL, proposal TEXT, question TEXT, replyToQuestionId TEXT, delivery TEXT, taskId TEXT, createdAt TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS executions (id TEXT PRIMARY KEY, taskId TEXT, sessionId TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL, model TEXT NOT NULL, thinkingLevel TEXT, status TEXT NOT NULL, assignment TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS worker_assignments (taskId TEXT NOT NULL, goalRevision INTEGER NOT NULL, workItemId TEXT NOT NULL, executionId TEXT UNIQUE, name TEXT NOT NULL, objective TEXT NOT NULL, assignment TEXT NOT NULL, ownedPaths TEXT NOT NULL, dependencies TEXT NOT NULL, acceptanceCriteria TEXT NOT NULL, expectedArtifacts TEXT NOT NULL, PRIMARY KEY(taskId, goalRevision, workItemId));
        CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, taskId TEXT, sessionId TEXT, actorId TEXT, role TEXT, kind TEXT NOT NULL, summary TEXT NOT NULL, model TEXT, data TEXT NOT NULL, createdAt TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS task_events ON events(taskId, seq);
        CREATE TABLE IF NOT EXISTS checks (id TEXT PRIMARY KEY, taskId TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, command TEXT NOT NULL, codeSha TEXT NOT NULL, goalRevision INTEGER NOT NULL, exitCode INTEGER NOT NULL, output TEXT NOT NULL, createdAt TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS execution_monitor_snapshots (executionId TEXT PRIMARY KEY, taskId TEXT NOT NULL, sessionId TEXT NOT NULL, baselineEntryId TEXT, latestEntryId TEXT, startedAt TEXT NOT NULL, sampledAt TEXT NOT NULL, finishedAt TEXT, input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cacheRead INTEGER NOT NULL DEFAULT 0, cacheWrite INTEGER NOT NULL DEFAULT 0, reasoning INTEGER, sources INTEGER NOT NULL DEFAULT 0, compactions INTEGER NOT NULL DEFAULT 0, contextTokens INTEGER, contextWindow INTEGER, contextSampledAt TEXT, incomplete INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS task_monitor_snapshots ON execution_monitor_snapshots(taskId);
        CREATE TABLE IF NOT EXISTS skill_usage_collection (taskId TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS skill_usage (id TEXT PRIMARY KEY, taskId TEXT NOT NULL, eventKey TEXT NOT NULL, skillId TEXT NOT NULL, skillName TEXT NOT NULL, source TEXT NOT NULL, memberId TEXT NOT NULL, memberName TEXT NOT NULL, role TEXT NOT NULL, usedAt TEXT NOT NULL, UNIQUE(taskId,eventKey,skillId));
        CREATE INDEX IF NOT EXISTS skill_usage_task ON skill_usage(taskId, usedAt);
      `);
      this.mainSkillActions = new MainSkillActionStore(this.raw);
      initializeModelUsage(this.raw);
      const monitorColumns = this.raw.pragma("table_info(execution_monitor_snapshots)") as { name: string }[];
      if (!monitorColumns.some(column => column.name === "cacheHitRate"))
        this.raw.exec("ALTER TABLE execution_monitor_snapshots ADD COLUMN cacheHitRate REAL");
      this.raw.exec("CREATE TABLE IF NOT EXISTS worker_activity_projection (executionId TEXT PRIMARY KEY, taskId TEXT NOT NULL, current TEXT, lastActivityAt TEXT)");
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
      if (!sessionColumns.some((column) => column.name === "nameIsManual"))
        this.raw.exec("ALTER TABLE sessions ADD COLUMN nameIsManual INTEGER NOT NULL DEFAULT 0");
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
      this.deliveries = new DeliveryStore(this.raw);
      // No backfill: past public rows do not carry confirmed Skill offsets or
      // an explicit rejection marker. Never infer either from message text.
      if (!messageColumns.some(column => column.name === "leadingSkillEnd"))
        this.raw.exec("ALTER TABLE messages ADD COLUMN leadingSkillEnd INTEGER");
      if (!messageColumns.some(column => column.name === "isProposalRejection"))
        this.raw.exec("ALTER TABLE messages ADD COLUMN isProposalRejection INTEGER NOT NULL DEFAULT 0");
      this.raw.exec(`CREATE INDEX IF NOT EXISTS message_first_user ON messages(sessionId, createdAt) WHERE role = 'user'`);
      this.db = drizzle(this.raw);
      this.modelActivity = new ModelActivityStore(this.raw);
    } catch (error) {
      this.raw.close();
      throw error;
    }
  }
  close() {
    this.elapsedAnchors.clear();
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
  delta(event: TextDelta) {
    const { text } = event;
    if (!text || !this.hasSession(event.sessionId)) return;
    if (event.segment) {
      const previous = this.activeChatText.get(event.sessionId);
      const snapshot = previous?.segment?.id === event.segment.id ? previous.text + text : text;
      this.activeChatText.set(event.sessionId, { ...event, text: snapshot, snapshot: true });
    }
    for (const fn of this.deltaListeners) fn(event);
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
    if (!this.hasSession(event.sessionId)) return;
    const live = this.activeChatText.get(event.sessionId);
    if (live && (live.segment?.id !== event.segment?.id || event.message || event.status !== "running"))
      this.activeChatText.delete(event.sessionId);
    if (event.status === "running") this.activeReplyActivities.set(event.id, event);
    else this.activeReplyActivities.delete(event.id);
    for (const fn of this.replyActivityListeners) fn(event);
  }
  attachReplyActivity(messageId: string, sessionId: string, activity: Omit<ReplyActivity, "message">) {
    this.session(sessionId);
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
    if (input.sessionId) this.session(input.sessionId);
    const message = input.data?.message as Partial<Message> | undefined;
    const nestedSessionId = message?.sessionId ?? (input.data?.execution as Partial<Execution> | undefined)?.sessionId;
    if (nestedSessionId && nestedSessionId !== input.sessionId) this.session(nestedSessionId);
    if (message?.id && !message.sessionId && !input.sessionId && !this.raw.prepare(
      "SELECT 1 FROM messages JOIN sessions ON sessions.id = messages.sessionId WHERE messages.id = ?",
    ).get(message.id)) throw new AppError(404, "SESSION_NOT_FOUND", "找不到这个会话");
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
        summary: worker.name + " 已提交共享结果",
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
    return rows.map(publicStoredEvent);
  }
  strategy(taskId: string, revision: number): StrategyDecision | undefined {
    return this.raw.prepare(`
      SELECT json_extract(data, '$.executionStrategy') AS executionStrategy,
        json_extract(data, '$.strategyReason') AS strategyReason, json_extract(data, '$.goalRevision') AS goalRevision
      FROM events WHERE taskId=? AND kind='task' AND role='taskLead'
        AND json_extract(data, '$.goalRevision')=? AND json_type(data, '$.executionStrategy')='text'
      ORDER BY seq LIMIT 1`).get(taskId, revision) as StrategyDecision | undefined;
  }
  implementationWorkerCount(taskId: string, revision: number) {
    return this.raw.prepare(`SELECT COUNT(DISTINCT actorId) FROM events
      WHERE taskId=? AND kind='agent' AND role='worker' AND json_extract(data, '$.implementationWorker')=1
        AND json_extract(data, '$.goalRevision')=?`).pluck().get(taskId, revision) as number;
  }
  recordStrategy(taskId: string, lead: Execution, decision: StrategyDecision) {
    return this.taskWrite(taskId, pending => {
      const task = this.task(taskId);
      if (task.deletedAt || task.status !== "running" || task.goalRevision !== decision.goalRevision ||
          lead.taskId !== taskId || lead.role !== "taskLead" || lead.status !== "running")
        throw new AppError(409, "STALE_GOAL", "执行策略不属于当前运行目标");
      const current = this.strategy(taskId, task.goalRevision);
      if (current) {
        if (current.executionStrategy === decision.executionStrategy && current.strategyReason === decision.strategyReason) return;
        throw new AppError(409, "STRATEGY_CONFLICT", "当前目标已选择执行策略，不能重复修改");
      }
      if (this.latestWorkItemAdmission(taskId, task.goalRevision) !== null)
        throw new AppError(409, "STRATEGY_CONFLICT", "当前目标已有分工，不能补写策略");
      pending.push(this.insertEvent({
        taskId, sessionId: lead.sessionId, actorId: lead.id, role: lead.role, model: lead.model,
        kind: "task", summary: decision.executionStrategy.toUpperCase() + " · " + decision.strategyReason,
        data: { ...decision },
      }));
    });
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
  saveWorkerAssignments(items: import('../shared/worker-observability.js').PublicWorkerAssignment[]) {
    const insert = this.raw.prepare(`INSERT INTO worker_assignments
      (taskId, goalRevision, workItemId, name, objective, assignment, ownedPaths, dependencies, acceptanceCriteria, expectedArtifacts)
      VALUES (@taskId, @goalRevision, @workItemId, @name, @objective, @assignment, @ownedPaths, @dependencies, @acceptanceCriteria, @expectedArtifacts)`);
    this.raw.transaction(() => { for (const item of items) insert.run({ ...item,
      ownedPaths: JSON.stringify(item.ownedPaths), dependencies: JSON.stringify(item.dependencies),
      acceptanceCriteria: JSON.stringify(item.acceptanceCriteria), expectedArtifacts: JSON.stringify(item.expectedArtifacts) }); })();
  }
  // Registration and its queue order must survive together. Install the live
  // jobs before publishing so a synchronous subscriber can cancel any of them.
  admitWorkerAssignments(items: import('../shared/worker-observability.js').PublicWorkerAssignment[], registered: () => void) {
    const pending = this.db.transaction(() => {
      this.saveWorkerAssignments(items);
      return items.map(({ taskId, goalRevision, workItemId, name }) => this.insertEvent({
        taskId, kind: "task", summary: `WorkItem ${workItemId} · queued`,
        data: { goalRevision, workItemId, workItemName: name, workItemStatus: "queued" },
      }));
    });
    registered();
    for (const row of pending) {
      try { this.publish(row); }
      catch (error) { console.error("Worker notification failed:", errorText(error)); }
    }
  }
  // Legacy text assignments never have acceptance criteria or artifacts.
  workerAssignmentKinds(taskId: string, goalRevision: number) {
    const rows = this.raw.prepare(`SELECT workItemId,
      json_array_length(acceptanceCriteria) > 0 AND json_array_length(expectedArtifacts) > 0 AS structured
      FROM worker_assignments WHERE taskId = ? AND goalRevision = ?`).all(taskId, goalRevision) as
      { workItemId: string; structured: number }[];
    return new Map(rows.map(row => [row.workItemId, !!row.structured]));
  }
  bindWorkerAssignment(taskId: string, goalRevision: number, workItemId: string, executionId: string) {
    this.raw.prepare('UPDATE worker_assignments SET executionId = ? WHERE taskId = ? AND goalRevision = ? AND workItemId = ?')
      .run(executionId, taskId, goalRevision, workItemId);
  }
  workerAssignment(taskId: string, executionId: string): import('../shared/worker-observability.js').PublicWorkerAssignment | null {
    const row = this.raw.prepare('SELECT taskId, goalRevision, workItemId, name, objective, assignment, ownedPaths, dependencies, acceptanceCriteria, expectedArtifacts FROM worker_assignments WHERE taskId = ? AND executionId = ?').get(taskId, executionId) as Record<string, any> | undefined;
    if (!row) return null;
    return { ...row, ownedPaths: JSON.parse(row.ownedPaths), dependencies: JSON.parse(row.dependencies), acceptanceCriteria: JSON.parse(row.acceptanceCriteria), expectedArtifacts: JSON.parse(row.expectedArtifacts) } as import('../shared/worker-observability.js').PublicWorkerAssignment;
  }
  teamExecutions(taskId: string) {
    return this.db.select({
      id: executions.id, taskId: executions.taskId, sessionId: executions.sessionId,
      role: executions.role, name: executions.name, model: executions.model,
      thinkingLevel: executions.thinkingLevel, status: executions.status,
      createdAt: executions.createdAt, updatedAt: executions.updatedAt,
    }).from(executions).where(eq(executions.taskId, taskId)).orderBy(asc(executions.createdAt)).all();
  }
  workerAssignmentSummaries(taskId: string) {
    return this.raw.prepare('SELECT goalRevision, workItemId, executionId, name, objective, dependencies FROM worker_assignments WHERE taskId = ?').all(taskId) as { goalRevision: number; workItemId: string; executionId: string | null; name: string; objective: string; dependencies: string }[];
  }
  workerSettlement(taskId: string, executionId: string): import('../shared/worker-observability.js').WorkerSettlement | null {
    const row = this.raw.prepare(`SELECT json_extract(data, '$.workItemStatus') AS status, createdAt AS at,
      json_extract(data, '$.result') AS result, json_extract(data, '$.reason') AS reason
      FROM events WHERE taskId = ? AND actorId = ? AND kind = 'task'
      AND json_extract(data, '$.workItemStatus') IN ('completed', 'failed', 'blocked', 'cancelled') ORDER BY seq DESC LIMIT 1`).get(taskId, executionId) as import('../shared/worker-observability.js').WorkerSettlement | undefined;
    return row ?? null;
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
    return this.db.select().from(events).where(eq(events.taskId, taskId))
      .orderBy(asc(events.seq)).all().map(publicStoredEvent);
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
  private publicTaskRow(row: typeof tasks.$inferSelect, summary = this.deliveries.summary(row.id)): Task {
    return { ...row, elapsed: row.elapsed ?? undefined,
      deliveryPolicy: row.deliveryPolicy ?? defaultDeliveryPolicy, verification: row.verification ?? "web",
      deliverySummary: summary };
  }
  listTasks(): Task[] {
    const summaries = this.deliveries.summaries();
    return this.db
      .select()
      .from(tasks)
      .where(isNull(tasks.deletedAt))
      .orderBy(desc(tasks.createdAt))
      .all()
      .map((row) => this.publicTaskRow(row, summaries.get(row.id) ?? null));
  }
  listTrash(): Task[] {
    const summaries = this.deliveries.summaries();
    return this.db
      .select()
      .from(tasks)
      .where(isNotNull(tasks.deletedAt))
      .orderBy(desc(tasks.deletedAt))
      .all()
      .map((row) => this.publicTaskRow(row, summaries.get(row.id) ?? null));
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
    return [...new Set([...rows.map(row => row.id), ...this.deliveries.appliedShas(taskId)])];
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
  /** Capture before awaiting Git, a check, or evidence I/O; supply it at the write boundary. */
  deliveryControlRevision(taskId: string): number {
    const row = this.raw.prepare("SELECT deliveryControlRevision FROM tasks WHERE id = ?").get(taskId) as
      { deliveryControlRevision: number } | undefined;
    if (!row) throw new AppError(404, "TASK_NOT_FOUND", "找不到这个 Task");
    return row.deliveryControlRevision;
  }
  private advanceDeliveryControl(taskId: string) {
    this.raw.prepare("UPDATE tasks SET deliveryControlRevision = deliveryControlRevision + 1 WHERE id = ?").run(taskId);
  }
  private requireDeliveryTask(taskId: string, controlRevision: number, ...allowed: TaskStatus[]) {
    const task = this.task(taskId);
    if (task.deletedAt || !allowed.includes(task.status) || this.deliveryControlRevision(taskId) !== controlRevision)
      throw deliveryConflict("任务已停止、恢复或发生变更，请重新读取");
    return task;
  }
  /** Internal records contain repository/worktree identity. Never serialize them to clients or agents. */
  currentVerification(taskId: string) {
    return this.deliveries.read(taskId);
  }
  verificationRecord(taskId: string, revision: number) {
    return this.deliveries.read(taskId, revision);
  }
  currentDelivery(taskId: string) {
    const record = this.currentVerification(taskId);
    return record?.prepared ? record : undefined;
  }
  deliveryRecord(taskId: string, revision: number) {
    const record = this.verificationRecord(taskId, revision);
    return record?.prepared ? record : undefined;
  }
  /** SQL NULL (not merely an auto policy in the public projection) identifies
   * the pre-versioning Task format. New approvals can never enter recovery. */
  legacyDeliveryMetadata(taskId: string) {
    if (this.hasVersionedDelivery(taskId)) return;
    const task = this.task(taskId);
    if (task.status === "completed" || task.deletedAt || task.result) return;
    const integration = this.latestIntegration(taskId, task.goalRevision);
    if (task.mergeSha || integration) return { task, integration };
  }
  recordLegacyApplication(legacy: LegacyAppliedDelivery, controlRevision: number) {
    return this.taskWrite(legacy.taskId, pending => {
      const task = this.requireDeliveryTask(legacy.taskId, controlRevision, "running");
      const metadata = this.legacyDeliveryMetadata(task.id);
      if (!metadata || legacy.goalRevision !== task.goalRevision || legacy.sourceWorktree !== task.worktree ||
          legacy.baseBranch !== task.baseBranch || (metadata.integration?.candidate.mergeSha ?? task.mergeSha) !== legacy.mergeSha ||
          JSON.stringify(metadata.integration) !== JSON.stringify(legacy.integration))
        throw deliveryConflict("旧整合的任务、目标或来源记录已变化");
      const version: DeliveryVersion = {
        taskId: task.id, goalRevision: task.goalRevision, revision: 1, candidateSha: legacy.mergeSha, legacyRecovery: true,
        verification: task.verification ?? "web", summary: task.title,
        usage: "查看正式复验的命令、浏览器行为与成果证据。",
        limitations: ["本版仅对已在 Git 历史中的旧整合复验；未补造旧候选、合并决定或合并时间。"], unverified: [],
        evidence: [], evidenceCount: 0, submittedAt: now(), phase: "syncing",
        decision: null, application: { status: "applied", mergeSha: legacy.mergeSha, appliedAt: null },
        synchronization: null, blockedReason: null, invalidation: null, attentionMessageId: null, completedAt: null,
      };
      const record = this.deliveries.insertLegacy(legacy, newId("DV"), version);
      this.updateTask(task, { mergeSha: legacy.mergeSha, phase: "已合并，等待同步" }, pending);
      return record;
    });
  }
  /** Private locators for cleanup; captured before purge deletes the management records. */
  deliveryPreparedCandidates(taskId: string) {
    return this.deliveries.preparedRecords(taskId);
  }
  deliveryList(taskId: string): DeliveryList {
    this.task(taskId);
    return this.deliveries.publicList(taskId);
  }
  deliveryVersion(taskId: string, revision: number): DeliveryVersion {
    this.task(taskId);
    const version = this.deliveries.read(taskId, revision)?.version;
    if (!version) throw new AppError(404, "DELIVERY_NOT_FOUND", "找不到这个交付版本");
    return version;
  }
  private requireCurrentVerification(task: Task, revision: number) {
    const record = this.deliveries.read(task.id, revision);
    const identity = record && deliveryGitIdentity(record);
    if (!record?.current || !identity || identity.goalRevision !== task.goalRevision ||
        identity.sourceWorktree !== task.worktree || identity.baseBranch !== task.baseBranch)
      throw deliveryConflict("不是当前任务的有效交付版本，请重新读取");
    return record;
  }
  private requireCurrentDelivery(task: Task, revision: number): DeliveryRecord {
    const record = this.requireCurrentVerification(task, revision);
    if (!record.prepared) throw deliveryConflict("旧版已合入成果只能同步和正式复验");
    return record;
  }
  private requirePublishedDelivery(task: Task, revision: number) {
    const record = this.requireCurrentDelivery(task, revision);
    if (!record.version) throw deliveryConflict("候选尚未提交交付");
    return { record, version: record.version };
  }
  private retireDelivery(record: VerificationRecord, reason: string) {
    const version = record.version;
    return this.deliveries.update(record, version && (version.application?.status === "applied" ? version : {
      ...version, phase: "invalidated", invalidation: { reason, at: now() },
    }), { release: true });
  }
  savePreparedDelivery(prepared: PreparedDelivery, controlRevision: number) {
    return this.taskWrite(prepared.taskId, pending => {
      const task = this.requireDeliveryTask(prepared.taskId, controlRevision, "running");
      if (prepared.integration.goalRevision !== task.goalRevision || prepared.sourceWorktree !== task.worktree || prepared.baseBranch !== task.baseBranch)
        throw deliveryConflict("准备完成时任务目标、来源或目标分支已发生变化");
      const old = this.deliveries.read(task.id);
      if (old?.legacy) throw deliveryConflict("旧版已合入成果只能同步和正式复验");
      if (old?.prepared.locator === prepared.locator) {
        if (JSON.stringify(old.prepared) !== JSON.stringify(prepared)) throw deliveryConflict("候选工作区引用的身份已变化");
        return old;
      }
      if (old) {
        if (old.version && !old.version.synchronization)
          throw deliveryConflict("须先处理当前已提交版本，才能保存新候选");
        this.retireDelivery(old, "已准备新的候选");
      }
      const candidate = this.deliveries.insert(prepared, newId("DC"));
      this.updateTask(task, { phase: "候选已准备，等待验证" }, pending);
      return candidate;
    });
  }
  private evidenceTarget(record: VerificationRecord, phase: "candidate" | "integrated"): DeliveryEvidenceTarget {
    if (phase === "candidate" && record.legacy) throw deliveryConflict("旧版复验没有候选检查阶段");
    const { taskId, goalRevision, mergeSha } = deliveryGitIdentity(record);
    return { taskId, goalRevision, codeSha: mergeSha, phase, candidateId: record.candidateId, deliveryRevision: record.revision };
  }
  private latestDeliveryChecks(record: VerificationRecord, phase: "candidate" | "integrated") {
    const scope = this.evidenceTarget(record, phase);
    const predicate = and(eq(checks.taskId, scope.taskId), eq(checks.goalRevision, scope.goalRevision),
      eq(checks.codeSha, scope.codeSha), eq(checks.phase, phase), eq(checks.candidateId, scope.candidateId),
      eq(checks.deliveryRevision, scope.deliveryRevision));
    const latest = (kind: Check["kind"]) => this.db.select({ id: checks.id, exitCode: checks.exitCode })
      .from(checks).where(and(predicate, eq(checks.kind, kind))).orderBy(desc(checks.createdAt), sql`rowid DESC`).get();
    return { test: latest("test"), browser: latest("browser"), spec: latest("spec") };
  }
  /** Capture with a version before rechecking asynchronous Git, bytes, or preview facts. */
  deliveryObservation(taskId: string, revision: number, phase: "candidate" | "integrated" = "candidate"): DeliveryObservation {
    const record = this.requireCurrentVerification(this.task(taskId), revision);
    return { evidenceCount: record.version?.evidenceCount ?? 0, checkIds: Object.values(this.latestDeliveryChecks(record, phase)).map(check => check?.id ?? null) };
  }
  private requirePassedDeliveryChecks(task: Task, record: VerificationRecord, phase: "candidate" | "integrated", observation?: DeliveryObservation) {
    const latest = this.latestDeliveryChecks(record, phase);
    if (observation && (observation.evidenceCount !== (record.version?.evidenceCount ?? 0) ||
      JSON.stringify(observation.checkIds) !== JSON.stringify(Object.values(latest).map(check => check?.id ?? null))))
      throw deliveryConflict("证据或正式检查在核对期间改变，请刷新后重试");
    if (!requiredDeliveryChecks(task.verification ?? "web").every(kind => latest[kind]?.exitCode === 0))
      throw deliveryConflict("当前版本缺少本阶段最新通过的正式检查", "DELIVERY_NOT_READY");
    return latest;
  }
  private requireEvidenceScope(scope: DeliveryEvidenceScope, controlRevision: number) {
    const task = this.requireDeliveryTask(scope.taskId, controlRevision,
      ...(scope.phase === "candidate" ? ["running", "pending_review"] as const : ["running"] as const));
    if (scope.goalRevision !== task.goalRevision) throw deliveryConflict("检查或材料不属于当前目标");
    if (scope.phase === "source") {
      if (scope.candidateId !== null || scope.deliveryRevision !== null)
        throw deliveryConflict("来源检查或材料不能绑定候选");
      if (this.currentVerification(task.id)?.legacy) throw deliveryConflict("旧版已合入成果只接受正式复验");
      return;
    }
    const record = this.requireCurrentVerification(task, scope.deliveryRevision!);
    if (record.candidateId !== scope.candidateId || deliveryGitIdentity(record).mergeSha !== scope.codeSha ||
        (scope.phase === "candidate" && (record.version?.application != null || record.applicationIntent?.state === "pending")) ||
        (scope.phase === "integrated" && (!record.version?.synchronization || record.version.application?.status !== "applied")))
      throw deliveryConflict("检查或材料不属于当前候选及阶段");
  }
  registerDeliveryMaterial(material: RegisteredDeliveryMaterial, controlRevision: number) {
    return this.taskWrite(material.scope.taskId, () => {
      this.requireEvidenceScope(material.scope, controlRevision);
      return this.deliveries.register(material);
    });
  }
  deliveryMaterial(scope: DeliveryEvidenceScope, id: string) {
    return this.deliveries.material(scope, id);
  }
  private evidenceReferenceExists(source: FrozenEvidenceSource) {
    if (!("scope" in source)) {
      const version = this.deliveries.read(source.taskId, source.deliveryRevision)?.version;
      return !!version?.evidence.some(item => item.id === source.evidenceId && "material" in item);
    }
    if ("materialRef" in source) return !!this.deliveryMaterial(source.scope, source.materialRef);
    const check = this.deliveryCheck(source.scope.taskId, source.checkRef);
    return !!check?.phase && sameEvidenceScope(source.scope, {
      taskId: check.taskId, goalRevision: check.goalRevision, codeSha: check.codeSha, ...(
        check.phase === "source" ? { phase: "source", candidateId: null, deliveryRevision: null } :
          { phase: check.phase, candidateId: check.candidateId!, deliveryRevision: check.deliveryRevision! }),
    }) && (source.instanceId === undefined || source.instanceId === check.instanceId);
  }
  /** Runtime verifies reachability, Git and frozen bytes before entering this transaction. */
  submitDelivery(taskId: string, revision: number, controlRevision: number, input: DeliverySubmission, observation?: DeliveryObservation) {
    return this.taskWrite(taskId, pending => {
      const task = this.requireDeliveryTask(taskId, controlRevision, "running");
      const record = this.requireCurrentDelivery(task, revision);
      if (record.version) throw deliveryConflict("此版本已提交，请重新读取");
      const summary = input.summary.trim(), usage = input.usage.trim();
      if (!summary || summary.length > 5000 || !usage || usage.length > 2000 ||
          [input.limitations, input.unverified].some(items => items.length > 20 || items.some(s => !s.trim() || s.length > 2000)))
        throw deliveryConflict("交付摘要、用法或限制不符合要求", "DELIVERY_SUBMISSION_INVALID");
      const { evidence, provenance } = appendEvidence(record, input, this.evidenceTarget(record, "candidate"), source => this.evidenceReferenceExists(source));
      this.requirePassedDeliveryChecks(task, record, "candidate", observation);
      const submittedAt = now();
      const human = task.deliveryPolicy?.approval === "human";
      const message = human ? this.newMessage(task.originMainSessionId, "assistant", `${task.title} · ${summary}`, {
        taskId, type: "attention",
      }) : null;
      if (message) {
        const session = this.session(task.originMainSessionId);
        if (session.target !== "main") throw deliveryConflict("交付提醒必须属于任务发起 Main");
        message.reviewAttention = { taskId, taskTitle: task.title, revision, summary, evidenceCount: evidence.length,
          keyEvidence: evidence.slice(0, 3).map(({ id, kind, title }) => ({ id, kind, title })) };
        pending.push(this.writeMessage(message, session.name, { role: "main" }));
      }
      const version: DeliveryVersion = {
        taskId, goalRevision: task.goalRevision, revision, candidateSha: record.prepared.integration.candidate.mergeSha,
        verification: task.verification ?? "web", summary, usage, limitations: input.limitations, unverified: input.unverified,
        evidence, evidenceCount: evidence.length, submittedAt, phase: human ? "pending_review" : "authorized",
        decision: human ? null : { kind: "approved", source: "policy", decidedAt: submittedAt },
        application: null, synchronization: null, blockedReason: null, invalidation: null,
        attentionMessageId: message?.id ?? null, completedAt: null,
      };
      this.deliveries.update(record, version, { provenance });
      this.updateTask(task, { status: human ? "pending_review" : "running", pauseReason: null,
        phase: human ? "等待验收" : "交付已提交，等待整合" }, pending);
      return version;
    });
  }
  appendDeliveryEvidence(taskId: string, revision: number, controlRevision: number, input: DeliveryEvidenceBatch,
    phase: "candidate" | "integrated" = "candidate") {
    return this.taskWrite(taskId, pending => {
      const task = this.requireDeliveryTask(taskId, controlRevision, phase === "candidate" ? "pending_review" : "running");
      const record = this.requireCurrentVerification(task, revision);
      const version = record.version;
      if (!version) throw deliveryConflict("交付版本尚未提交");
      if (phase === "candidate" && (version.phase !== "pending_review" || version.decision))
        throw deliveryConflict("此版本不在待审，不能追加候选证据");
      const scope = this.evidenceTarget(record, phase);
      this.requireEvidenceScope(scope, controlRevision);
      const { evidence, provenance } = appendEvidence(record, input, scope, source => this.evidenceReferenceExists(source));
      const next = { ...version, evidence, evidenceCount: evidence.length };
      this.deliveries.update(record, next, { provenance });
      this.updateTask(task, {}, pending);
      return next;
    });
  }
  /** Stops an in-flight review invocation without changing the version or its reminder. */
  cancelDeliveryReviewRequest(taskId: string, revision: number, controlRevision: number) {
    return this.taskWrite(taskId, () => {
      const task = this.requireDeliveryTask(taskId, controlRevision, "pending_review");
      const { version } = this.requirePublishedDelivery(task, revision);
      if (version.phase !== "pending_review" || version.decision) throw deliveryConflict("该版本不再待审");
      this.advanceDeliveryControl(taskId);
      return this.deliveryControlRevision(taskId);
    });
  }
  /** Runtime authenticates workbench decisions and consumes the actual chat request before calling this method. */
  decideDelivery(taskId: string, revision: number, controlRevision: number, input: DeliveryReviewDecision, observation?: DeliveryObservation) {
    return this.taskWrite(taskId, pending => {
      const task = this.requireDeliveryTask(taskId, controlRevision, "pending_review");
      const { record, version } = this.requirePublishedDelivery(task, revision);
      if (task.deliveryPolicy?.approval !== "human" || version.phase !== "pending_review" || version.decision || version.invalidation)
        throw deliveryConflict("交付版本已处理或无法决定");
      const decidedAt = now();
      let next: DeliveryVersion;
      if (input.decision === "approve" && input.source === "workbench") {
        this.requirePassedDeliveryChecks(task, record, "candidate", observation);
        next = { ...version, phase: "authorized", decision: { kind: "approved", source: "workbench", decidedAt } };
      } else if (input.decision === "request_changes" && (input.source === "workbench" || input.source === "task_chat")) {
        const feedback = input.feedback.trim();
        if (!feedback || feedback.length > 50_000) throw deliveryConflict("请提供有效的修改意见");
        next = { ...version, phase: "changes_requested", decision: { kind: "changes_requested", source: input.source, decidedAt, feedback } };
      } else throw deliveryConflict("人工批准只接受工作台明确决定");
      this.deliveries.update(record, next, { release: next.phase === "changes_requested" });
      this.updateTask(task, { status: "running", pauseReason: null,
        phase: next.phase === "authorized" ? "验收通过，等待整合" : "已收到修改意见，继续实施" }, pending);
      return next;
    });
  }
  invalidateDelivery(taskId: string, revision: number, controlRevision: number, reason: string) {
    return this.taskWrite(taskId, pending => {
      const task = this.requireDeliveryTask(taskId, controlRevision, "running", "pending_review", "paused");
      // A mismatch in source or branch ownership can itself be the reason for invalidation.
      const record = this.deliveries.read(taskId, revision);
      if (!record?.prepared || !record.current || record.prepared.integration.goalRevision !== task.goalRevision || !reason.trim())
        throw deliveryConflict("交付版本已处理或没有失效原因");
      if (record.applicationIntent?.state === "pending" || record.version?.application?.status === "applied")
        throw deliveryConflict("必须先核对应用事实，已应用版本不能作废", "DELIVERY_APPLICATION_UNKNOWN");
      const next = this.retireDelivery(record, reason);
      this.advanceDeliveryControl(taskId);
      this.updateTask(task, task.status === "running" ? { phase: "候选已失效，需重新准备" } : {
        status: "paused", pauseReason: reason, phase: "候选已失效，等待继续",
      }, pending);
      return next.version;
    });
  }
  /** A paused review may only return to the same review, never authorize application. */
  resumeDeliveryReview(taskId: string, revision: number, controlRevision: number) {
    return this.taskWrite(taskId, pending => {
      const task = this.requireDeliveryTask(taskId, controlRevision, "paused");
      const { version } = this.requirePublishedDelivery(task, revision);
      if (version.phase !== "pending_review" || version.decision || version.invalidation)
        throw deliveryConflict("没有可恢复的待审版本");
      return this.updateTask(task, { status: "pending_review", phase: "等待验收", pauseReason: null }, pending);
    });
  }
  private requireAuthorizedDelivery(task: Task, revision: number) {
    const result = this.requirePublishedDelivery(task, revision);
    const { version } = result;
    if (version.invalidation || version.completedAt || version.decision?.kind !== "approved" ||
        version.decision.source !== (task.deliveryPolicy?.approval === "human" ? "workbench" : "policy"))
      throw deliveryConflict("当前候选没有有效的合并授权", "DELIVERY_NOT_AUTHORIZED");
    return result;
  }
  private requireAppliedVerification(task: Task, revision: number) {
    const record = this.requireCurrentVerification(task, revision);
    if (!record.legacy) return this.requireAuthorizedDelivery(task, revision);
    const { version } = record;
    if (!version.legacyRecovery || version.decision || version.invalidation || version.completedAt ||
        version.application?.status !== "applied" || version.application.mergeSha !== record.legacy.mergeSha || task.mergeSha !== record.legacy.mergeSha)
      throw deliveryConflict("旧版正式复验缺少已核实的合入事实");
    return { record, version };
  }
  beginDeliveryApplication(taskId: string, revision: number, controlRevision: number, observation?: DeliveryObservation) {
    return this.taskWrite(taskId, pending => {
      const task = this.requireDeliveryTask(taskId, controlRevision, "running");
      const { record, version } = this.requireAuthorizedDelivery(task, revision);
      if (record.applicationIntent?.state === "pending" || version.application)
        throw deliveryConflict("已有应用尝试，请先核对目标分支", "DELIVERY_APPLICATION_UNKNOWN");
      this.requirePassedDeliveryChecks(task, record, "candidate", observation);
      const intent = { id: newId("DA"), startedAt: now(), controlRevision, state: "pending" as const };
      this.deliveries.update(record, { ...version, phase: "applying", blockedReason: null }, { intent });
      this.updateTask(task, { phase: "正在整合获授权候选" }, pending);
      return intent;
    });
  }
  /** Synchronous guard for the Git write boundary. A blocked or ambiguous attempt cannot write again. */
  requireDeliveryApplication(taskId: string, revision: number, controlRevision: number, intentId: string) {
    const task = this.requireDeliveryTask(taskId, controlRevision, "running");
    const { record, version } = this.requireAuthorizedDelivery(task, revision);
    if (record.applicationIntent?.id !== intentId || record.applicationIntent.state !== "pending" ||
        record.applicationIntent.controlRevision !== controlRevision || version.phase !== "applying" || version.application)
      throw deliveryConflict("应用意图不再可执行，请核对真实应用状态");
    this.requirePassedDeliveryChecks(task, record, "candidate");
    return record.prepared;
  }
  /** Record Git observations, including after re-opening an interrupted attempt. No writing is authorized by this call. */
  recordDeliveryApplied(taskId: string, revision: number, controlRevision: number, intentId: string, mergeSha: string) {
    return this.taskWrite(taskId, pending => {
      const task = this.requireDeliveryTask(taskId, controlRevision, "running");
      const { record, version } = this.requireAuthorizedDelivery(task, revision);
      const intent = record.applicationIntent;
      if (!intent || intent.id !== intentId || intent.state === "not_applied" || version.candidateSha !== mergeSha)
        throw deliveryConflict("实际应用版本与持久授权的候选不匹配");
      if (intent.state === "applied" && version.application?.status === "applied") return version;
      const stamp = now();
      const next: DeliveryVersion = { ...version, phase: "syncing", blockedReason: null,
        application: { status: "applied", mergeSha, appliedAt: stamp } };
      this.deliveries.update(record, next, { intent: { ...intent, state: "applied", resolvedAt: stamp } });
      this.updateTask(task, { mergeSha, phase: "已合并，等待同步" }, pending);
      return next;
    });
  }
  recordDeliveryNotApplied(taskId: string, revision: number, controlRevision: number, intentId: string) {
    return this.taskWrite(taskId, pending => {
      const task = this.requireDeliveryTask(taskId, controlRevision, "running");
      const { record, version } = this.requireAuthorizedDelivery(task, revision);
      const intent = record.applicationIntent;
      if (!intent || intent.id !== intentId || intent.state !== "pending" || version.application?.status === "applied")
        throw deliveryConflict("应用意图已处理或该候选已经应用");
      const next: DeliveryVersion = { ...version, phase: "authorized", application: null, blockedReason: null };
      this.deliveries.update(record, next, { intent: { ...intent, state: "not_applied", resolvedAt: now() } });
      this.updateTask(task, { phase: "已核实未合并，等待整合" }, pending);
      return next;
    });
  }
  recordDeliveryBlocked(taskId: string, revision: number, controlRevision: number, reason: string, applicationUnknown = false) {
    return this.taskWrite(taskId, pending => {
      const task = this.requireDeliveryTask(taskId, controlRevision, "running");
      const { record, version } = this.requireAppliedVerification(task, revision);
      if (!reason.trim() || applicationUnknown && (record.applicationIntent?.state !== "pending" || version.application?.status === "applied"))
        throw deliveryConflict("此交付版本不能记录为应用未确认");
      const next: DeliveryVersion = { ...version, phase: "blocked", blockedReason: reason,
        application: applicationUnknown ? { status: "unknown", reason } : version.application };
      this.deliveries.update(record, next);
      this.updateTask(task, { phase: version.application?.status === "applied" ? "已合并，交付受阻" : "整合受阻" }, pending);
      return next;
    });
  }
  recordDeliverySynchronized(taskId: string, revision: number, controlRevision: number, mergeSha: string,
    paths: Partial<Pick<Task, "artifacts" | "changeRoot">> = {}) {
    return this.taskWrite(taskId, pending => {
      const task = this.requireDeliveryTask(taskId, controlRevision, "running");
      const { record, version } = this.requireAppliedVerification(task, revision);
      if (version.application?.status !== "applied" || version.application.mergeSha !== mergeSha || task.mergeSha !== mergeSha)
        throw deliveryConflict("必须先确认实际应用，才能记录工作区同步");
      if (version.synchronization) return version;
      const next: DeliveryVersion = { ...version, phase: "verifying", blockedReason: null, synchronization: { syncedAt: now() } };
      this.deliveries.update(record, next);
      this.updateTask(task, { artifacts: paths.artifacts ?? task.artifacts, changeRoot: paths.changeRoot ?? task.changeRoot,
        commitSha: mergeSha, phase: "已合并并同步，等待正式复验" }, pending);
      return next;
    });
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
    const { deliverySummary: _summary, ...fields } = task;
    if (fields.status === "pending_review") throw deliveryConflict("待审核必须来自交付提交");
    this.db.insert(tasks).values({ ...fields,
      deliveryPolicy: fields.deliveryPolicy && deliveryPolicySchema.parse(fields.deliveryPolicy),
      verification: fields.verification && deliveryVerificationSchema.parse(fields.verification),
    }).run();
    this.raw.prepare("INSERT INTO skill_usage_collection VALUES (?)").run(task.id);
    return this.insertEvent({
      taskId: task.id,
      kind: "task",
      summary: "目标已确认，Task 已创建",
      data: { task: this.task(task.id) },
    });
  }
  insertTask(task: Task) {
    this.publish(this.db.transaction(() => this.writeNewTask(task)));
    return task;
  }
  taskExecutionTeam(taskId: string): ExecutionTeam | undefined {
    const row = this.raw.prepare("SELECT team FROM task_execution_teams WHERE taskId = ?").get(taskId) as { team: string } | undefined;
    if (!row) return undefined; // Older tasks still use the project's role defaults.
    try {
      return executionTeamSchema.parse(JSON.parse(row.team));
    } catch {
      throw new AppError(500, "TASK_EXECUTION_TEAM_CORRUPT", `${taskId}：已保存的 TaskLead / Worker 执行方案无法读取`);
    }
  }
  insertConfirmedTask(task: Task, proposal: Proposal, beforeWrite?: () => void, team?: ExecutionTeam) {
    const events = this.db.transaction(() => {
      const session = this.session(task.originMainSessionId);
      if (session.target !== "main" || session.pendingProposal?.id !== proposal.id)
        throw new AppError(409, "PROPOSAL_CHANGED", "当前目标摘要已变化，请刷新后确认");
      if (this.reviewedChangeWasCreated(task.changeName) || this.raw.prepare("SELECT 1 FROM tasks WHERE changeName = ? OR id = ? LIMIT 1").get(task.changeName, task.id))
        throw new AppError(409, "PROPOSAL_ALREADY_CREATED", "这个 change 或任务身份已被使用");
      beforeWrite?.();
      const confirmation = this.newMessage(session.id, "user", "创建任务", { proposal });
      const created = this.newMessage(session.id, "system",
        `已创建 ${task.id} · ${task.title}，TaskLead 将自动推进。`, { taskId: task.id });
      const confirmed = this.writeMessage(confirmation, session.name, {}, { pendingProposal: null });
      const inserted = this.writeNewTask({ ...task, deliveryPolicy: deliveryPolicySchema.parse(task.deliveryPolicy),
        verification: deliveryVerificationSchema.parse(task.verification) });
      if (team !== undefined)
        this.raw.prepare("INSERT INTO task_execution_teams (taskId, team) VALUES (?, ?)")
          .run(task.id, JSON.stringify(executionTeamSchema.parse(team)));
      return [confirmed, inserted, this.writeSession(task.title, task.id).event, this.writeMessage(created, session.name)];
    }, { behavior: "immediate" });
    for (const event of events) this.publish(event);
    return this.task(task.id);
  }
  private taskWrite<T>(taskId: string, operation: (pending: TaskEvent[]) => T): T {
    const anchor = this.elapsedAnchors.get(taskId);
    const pending: TaskEvent[] = [];
    let result: T;
    try {
      result = this.raw.transaction(() => operation(pending)).immediate();
    } catch (error) {
      if (anchor === undefined) this.elapsedAnchors.delete(taskId);
      else this.elapsedAnchors.set(taskId, anchor);
      throw error;
    }
    for (const event of pending) this.publish(event);
    return result;
  }
  private updateTask(previous: Task, fields: Partial<Task>, pending: TaskEvent[]) {
    const status = fields.status ?? previous.status;
    const elapsed = this.transitionElapsed(previous.id, previous.elapsed, previous.status, status);
    // The control generation changes at lifecycle/goal boundaries, not on evidence or cosmetic writes.
    if (status !== previous.status || fields.goalRevision !== undefined && fields.goalRevision !== previous.goalRevision)
      this.advanceDeliveryControl(previous.id);
    this.db.update(tasks).set({ ...fields, status, elapsed, updatedAt: now() }).where(eq(tasks.id, previous.id)).run();
    const snapshot = this.task(previous.id);
    pending.push(this.insertEvent({ taskId: snapshot.id, kind: "task", summary: snapshot.phase, data: { task: snapshot } }));
    return snapshot;
  }
  patchTask(id: string, patch: Partial<Omit<Task, "id" | "createdAt">>, beforeWrite?: () => void) {
    return this.taskWrite(id, pending => {
      const previous = this.task(id);
      const { elapsed: _elapsed, deliverySummary: _summary, deliveryPolicy, ...fields } = patch;
      if (deliveryPolicy && deliveryPolicy.approval !== previous.deliveryPolicy?.approval)
        throw deliveryConflict("交付策略在创建时固定", "DELIVERY_POLICY_NOT_ALLOWED");
      if (fields.deletedAt !== undefined && fields.deletedAt !== previous.deletedAt)
        throw deliveryConflict("回收或恢复请使用专用入口");
      if (previous.status === "pending_review" && fields.status === "failed")
        throw deliveryConflict("待审任务的执行回调不能标记任务失败");
      if (fields.status === "pending_review" && previous.status !== "pending_review")
        throw deliveryConflict("待审核必须来自交付提交或恢复");
      const nextGoal = fields.goalRevision ?? previous.goalRevision;
      if (fields.verification !== undefined && fields.verification !== previous.verification && nextGoal <= previous.goalRevision)
        throw deliveryConflict("验证约束必须随确认的目标修订更新");
      const record = this.deliveries.read(id);
      if (record?.version?.phase === "pending_review" && nextGoal === previous.goalRevision &&
          (fields.status === "running" || fields.status === "queued" || fields.status === "completed"))
        throw deliveryConflict("待审版本须经审核决定、失效处理或明确恢复");
      if (previous.status === "completed" && fields.status && fields.status !== "completed")
        throw deliveryConflict("已完成的任务不能重新进入执行");
      if (previous.status !== "completed" && (fields.status === "completed" || fields.result != null) &&
          (fields.result?.deliveryRevision !== undefined || this.hasVersionedDelivery(id)))
        throw deliveryConflict("完成状态须经正式完成入口");
      if (nextGoal === previous.goalRevision && fields.mergeSha != null && fields.mergeSha !== previous.mergeSha &&
          this.hasVersionedDelivery(id) && fields.mergeSha !== (record?.version?.application?.status === "applied" ? record.version.application.mergeSha : undefined))
        throw deliveryConflict("合并结果只能作为已核实的应用事实记录");
      if (Object.entries(fields).every(([key, value]) => JSON.stringify(previous[key as keyof Task]) === JSON.stringify(value)))
        return previous;
      beforeWrite?.();
      const identityChanged = nextGoal !== previous.goalRevision ||
        (fields.worktree !== undefined && fields.worktree !== previous.worktree) ||
        (fields.baseBranch !== undefined && fields.baseBranch !== previous.baseBranch);
      if (record && identityChanged) {
        if (record.applicationIntent?.state === "pending")
          throw deliveryConflict("应用结果尚未确认，请先核对目标分支", "DELIVERY_APPLICATION_UNKNOWN");
        const reason = nextGoal !== previous.goalRevision ? "已确认目标修订变更" : "工作区或目标分支身份已变更";
        if (previous.status === "pending_review" && (fields.status ?? previous.status) === "pending_review") {
          fields.status = "paused";
          fields.phase ??= "候选已失效，等待继续";
          fields.pauseReason ??= reason;
        }
        this.retireDelivery(record, reason);
        if (nextGoal === previous.goalRevision) this.advanceDeliveryControl(id);
      }
      return this.updateTask(previous, fields, pending);
    });
  }
  // Metadata-only write: preserve updatedAt and every execution-control field
  // so tag edits cannot satisfy or invalidate the resume authorization check.
  setTaskTags(id: string, tags: string[]) {
    return this.taskWrite(id, pending => {
      const previous = this.task(id);
      if (JSON.stringify(previous.tags) === JSON.stringify(tags)) return previous;
      const task = { ...previous, tags: [...tags] };
      this.db.update(tasks).set({ tags: task.tags }).where(eq(tasks.id, id)).run();
      pending.push(this.insertEvent({ taskId: id, kind: "task", summary: "标签已更新", data: { task, hideFromLog: true } }));
      return task;
    });
  }
  // Recycle membership is metadata: it keeps updatedAt, status and every
  // execution-control field so a restored task keeps its resume authorization.
  setTaskDeleted(id: string, deletedAt: string | null) {
    return this.taskWrite(id, pending => {
      const previous = this.task(id);
      if (previous.deletedAt === deletedAt) return previous;
      const task: Task = { ...previous, deletedAt };
      this.advanceDeliveryControl(id);
      this.db.update(tasks).set({ deletedAt }).where(eq(tasks.id, id)).run();
      pending.push(this.insertEvent({ taskId: id, kind: "task",
        summary: deletedAt ? "Task 已移入回收站" : "Task 已恢复", data: { task, hideFromLog: true } }));
      return task;
    });
  }
  // Permanent deletion removes only the task management records. Sessions,
  // messages, attachments and project files stay readable and untouched.
  purgeTaskRecords(id: string): Task {
    const previous = this.task(id);
    let event: TaskEvent;
    this.db.transaction(() => {
      this.db.delete(events).where(eq(events.taskId, id)).run();
      this.raw.prepare("DELETE FROM worker_activity_projection WHERE taskId = ?").run(id);
      this.raw.prepare("DELETE FROM worker_assignments WHERE taskId = ?").run(id);
      this.latestWorkerOutputs.delete(id);
      this.db.delete(checks).where(eq(checks.taskId, id)).run();
      this.db.delete(executions).where(eq(executions.taskId, id)).run();
      this.raw
        .prepare("DELETE FROM execution_monitor_snapshots WHERE taskId = ?")
        .run(id);
      this.raw.prepare("DELETE FROM project_model_usage WHERE taskId = ?").run(id);
      this.raw.prepare("DELETE FROM skill_usage WHERE taskId = ?").run(id);
      this.raw.prepare("DELETE FROM skill_usage_collection WHERE taskId = ?").run(id);
      this.memoryHistory.purge(id);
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
      .orderBy(asc(sessions.createdAt), sql`rowid`)
      .all();
  }
  hasSession(id: string): boolean {
    return !!this.raw.prepare("SELECT 1 FROM sessions WHERE id = ?").get(id);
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
  deleteMainSession(id: string, checkActivity: () => void, afterCommit: () => void): SessionDeletionResult {
    const { result, event } = this.raw.transaction(() => {
      const session = this.session(id);
      if (session.target !== "main")
        throw new AppError(409, "SESSION_DELETE_NOT_MAIN", "只能删除 Main 会话");
      const main = this.sessions().filter(session => session.target === "main")
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      if (main.length <= 1)
        throw new AppError(409, "SESSION_DELETE_LAST_MAIN", "必须保留至少一个 Main 会话");
      checkActivity();
      if (this.raw.prepare("SELECT 1 FROM executions WHERE sessionId = ? AND role = 'main' AND status = 'running'").get(id))
        throw new AppError(409, "SESSION_DELETE_BUSY", "会话正在处理输入或回复");
      // Only the current ordinary question can be left unanswered on deletion.
      const questionId = this.discardableMainQuestionId(session);
      if (this.pendingMainActions().some(item => item.sessionId === id && item.id !== questionId))
        throw new AppError(409, "SESSION_DELETE_PENDING_ACTION", "请先处理此会话的待确认事项或问题");
      // A recoverable task in the bin still needs its original Main; only
      // completion or permanent task removal ends the notification dependency.
      if (this.raw.prepare("SELECT 1 FROM tasks WHERE originMainSessionId = ? AND status <> 'completed'").get(id))
        throw new AppError(409, "SESSION_DELETE_TASK_DEPENDENCY", "仍有未完成的 Task 依赖此会话接收通知");
      const index = main.findIndex(session => session.id === id);
      const result = { deletedSessionId: id, nextMainSessionId: (main[index + 1] ?? main[index - 1])!.id };

      // These accepted references used to have a second life in confirmed
      // cards, including after Task purge. Keep the facts, not the cards.
      this.raw.prepare(`INSERT OR IGNORE INTO consumed_reviewed_changes (name)
        SELECT json_extract(proposal, '$.review.changeName') FROM messages WHERE sessionId = ?
          AND role = 'user' AND json_type(proposal, '$.review.changeName') = 'text'`).run(id);
      this.raw.prepare(`INSERT OR IGNORE INTO accepted_task_prototypes (path, reference)
        SELECT json_extract(ref.value, '$.path'), ref.value FROM messages, json_each(proposal, '$.prototypes') ref
        WHERE sessionId = ? AND role = 'user' AND json_extract(ref.value, '$.path') LIKE 'tasks/%'`).run(id);

      this.removeSessionReplay(id);
      this.raw.prepare("DELETE FROM visual_previews WHERE messageId IN (SELECT id FROM messages WHERE sessionId = ?)").run(id);
      const removeAttachment = this.raw.prepare("DELETE FROM attachments WHERE id = ?");
      for (const file of this.sessionAttachments(id)) {
        if (!this.isSharedTaskAttachment(file.id, id)) removeAttachment.run(file.id);
      }
      this.raw.prepare("DELETE FROM messages WHERE sessionId = ? AND id NOT IN (SELECT messageId FROM attachments)").run(id);
      // Only attachment foreign keys need the original message ID. No
      // restorable text, activity, proposal, answer, or preview is left there.
      this.raw.prepare(`UPDATE messages SET role = 'system', type = 'normal', content = '', createdAt = '',
        proposal = NULL, question = NULL, replyToQuestionId = NULL, anchorUserMessageId = NULL, preview = NULL,
        delivery = NULL, reviewAttention = NULL, replyActivity = NULL, taskId = NULL, leadingSkillEnd = NULL,
        isProposalRejection = 0 WHERE sessionId = ?`).run(id);
      this.raw.prepare("DELETE FROM memory_history WHERE sessionId = ? AND taskId IS NULL").run(id);
      this.raw.prepare("DELETE FROM executions WHERE sessionId = ? AND role = 'main' AND taskId IS NULL").run(id);
      this.db.delete(sessions).where(eq(sessions.id, id)).run();
      const event = this.insertEvent({ kind: "system", summary: "Main 会话已删除", data: { sessionDeleted: result } });
      return { result, event };
    }).immediate();
    this.activeChatText.delete(id);
    for (const [key, activity] of this.activeReplyActivities) {
      if (activity.sessionId === id) this.activeReplyActivities.delete(key);
    }
    afterCommit();
    try { this.publish(event); }
    catch (error) { console.error("Main deletion notification failed:", errorText(error)); }
    return result;
  }
  private discardableMainQuestionId(session: ChatSession): string | null {
    if (!session.pendingQuestionId) return null;
    const row = this.raw.prepare(`SELECT question FROM messages
      WHERE sessionId = ? AND id = ? AND role = 'assistant' AND question IS NOT NULL
        AND proposal IS NULL AND reviewAttention IS NULL`)
      .get(session.id, session.pendingQuestionId) as { question: string } | undefined;
    const question: Question | null = row ? JSON.parse(row.question) : null;
    return question && question.purpose === undefined &&
      (question.kind === "text" || question.kind === "single" || question.kind === "multi")
      ? session.pendingQuestionId : null;
  }
  private removeSessionReplay(id: string) {
    // Both the session column and the serialized message were used to associate
    // changes with a conversation. Match both, including old copies with only
    // the message ID. Keep only independent Task facts in any mixed event.
    const rows = this.raw.prepare(`SELECT seq, taskId, sessionId, kind, data FROM events WHERE sessionId = @id
      OR json_extract(data, '$.message.sessionId') = @id
      OR json_extract(data, '$.message.id') IN (SELECT id FROM messages WHERE sessionId = @id)
      OR json_extract(data, '$.execution.sessionId') = @id`).all({ id }) as
      (Pick<TaskEvent, "seq" | "taskId" | "sessionId" | "kind"> & { data: string })[];
    const remove = this.raw.prepare("DELETE FROM events WHERE seq = ?");
    const retain = this.raw.prepare("UPDATE events SET sessionId = ?, summary = ?, data = ? WHERE seq = ?");
    for (const row of rows) {
      const { task, check, integration, result, deliveryRevision, hideFromLog } = JSON.parse(row.data) as TaskEvent["data"];
      const facts = row.taskId && {
        task, check, integration, ...(row.kind === "delivery" && { result, deliveryRevision }),
      };
      if (!facts || !Object.values(facts).some(value => value !== undefined)) remove.run(row.seq);
      else retain.run(row.sessionId === id ? null : row.sessionId, "Task 记录已更新", JSON.stringify({ ...facts, hideFromLog }), row.seq);
    }
  }
  firstMainQuestion(sessionId: string) {
    const session = this.session(sessionId);
    if (session.target !== "main") {
      if (!this.visibleSessions().some(item => item.id === sessionId))
        throw new AppError(404, "SESSION_NOT_FOUND", "找不到这个会话");
      throw new AppError(403, "MAIN_ONLY", "仅 Main 会话可以生成名称候选");
    }
    // Keep the public history ordering, including the insertion-order tie breaker.
    // Do not skip an attachment-only or whitespace-only first ordinary message.
    return this.raw.prepare(`SELECT content, COALESCE(leadingSkillEnd, 0) AS leadingSkillEnd
      FROM messages WHERE sessionId = ? AND role = 'user' AND type = 'normal'
        AND proposal IS NULL AND question IS NULL AND replyToQuestionId IS NULL
        AND preview IS NULL AND delivery IS NULL AND reviewAttention IS NULL AND isProposalRejection = 0
      ORDER BY createdAt, rowid LIMIT 1`).get(sessionId) as { content: string; leadingSkillEnd: number } | undefined;
  }
  sessionNameIsManual(sessionId: string): boolean {
    this.session(sessionId);
    const row = this.raw.prepare("SELECT nameIsManual FROM sessions WHERE id = ?").get(sessionId) as { nameIsManual: number };
    return row.nameIsManual === 1;
  }
  setAutomaticSessionName(sessionId: string, name: string): boolean {
    const parsed = sessionNameSchema.parse(name);
    const event = this.db.transaction(() => {
      const result = this.raw.prepare("UPDATE sessions SET name = ? WHERE id = ? AND target = 'main' AND nameIsManual = 0").run(parsed, sessionId);
      return result.changes ? this.insertEvent({ sessionId, kind: "system", summary: "会话名称已更新" }) : undefined;
    });
    if (event) this.publish(event);
    return !!event;
  }
  renameSession(sessionId: string, name: string): ChatSession {
    const parsed = sessionNameSchema.parse(name);
    const { session, event } = this.db.transaction(() => {
      if (!this.visibleSessions().some((item) => item.id === sessionId))
        throw new AppError(404, "SESSION_NOT_FOUND", "找不到这个会话");
      this.raw.prepare("UPDATE sessions SET name = ?, nameIsManual = 1 WHERE id = ?").run(parsed, sessionId);
      return { session: this.session(sessionId), event: this.insertEvent({ sessionId, kind: "system", summary: "会话名称已更新" }) };
    });
    this.publish(event);
    return session;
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
      } else {
        if (!proposal.review) continue;
        const scope = this.currentScopeQuestion(session.id);
        if (!scope?.confirmed || scope.id !== proposal.review.scopeId || this.reviewedChangeWasCreated(proposal.review.changeName)) continue;
      }
      const row = proposalCard.get(session.id, proposal.id) as CenterRow | undefined;
      if (row) result.push(centerItem(row, session.name, true));
    }
    const reviews = this.raw.prepare(`SELECT m.id, m.sessionId, m.createdAt, m.content, m.type, m.proposal, m.question,
        json_set(m.reviewAttention, '$.evidenceCount', json_extract(d.version, '$.evidenceCount')) AS reviewAttention,
        s.name AS sessionName
      FROM task_deliveries d JOIN tasks t ON t.id = d.taskId
      JOIN messages m ON m.id = json_extract(d.version, '$.attentionMessageId') AND m.sessionId = t.originMainSessionId
      JOIN sessions s ON s.id = m.sessionId AND s.target = 'main'
      WHERE d.isCurrent = 1 AND t.deletedAt IS NULL AND t.status = 'pending_review'
        AND json_extract(d.version, '$.phase') = 'pending_review' AND json_extract(d.version, '$.goalRevision') = t.goalRevision`)
      .all() as (CenterRow & { sessionName: string })[];
    result.push(...reviews.map(row => centerItem(row, row.sessionName, true)));
    return [...new Map(result.map(item => [item.id, item])).values()].sort(centerOrder);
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
    const rows = this.raw.prepare(`SELECT m.id, m.sessionId, m.createdAt, m.content, m.type, m.proposal, m.question, m.reviewAttention, s.name AS sessionName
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
        reviewAttention: message.reviewAttention ?? undefined,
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
      SELECT 1 FROM messages WHERE role = 'user' AND json_extract(proposal, '$.review.changeName') = ?
      UNION ALL SELECT 1 FROM tasks WHERE changeName = ?
      UNION ALL SELECT 1 FROM consumed_reviewed_changes WHERE name = ? LIMIT 1
    `).get(changeName, changeName, changeName);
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
    if (!file || (!this.hasSession(file.sessionId) && !this.isSharedTaskAttachment(id)))
      throw new AppError(404, "ATTACHMENT_NOT_FOUND", "找不到该附件");
    return file;
  }
  sessionAttachment(sessionId: string, id: string): Attachment {
    const file = this.attachment(id);
    if (file.sessionId !== sessionId)
      throw new AppError(404, "ATTACHMENT_NOT_FOUND", "找不到该会话的附件");
    return file;
  }
  private isSharedTaskAttachment(id: string, removedSessionId?: string): boolean {
    // Persisted tasks and their goal revisions, including in the bin, are
    // independent of the originating conversation.
    if (this.raw.prepare(`SELECT 1 FROM tasks, json_each(tasks.attachmentIds) ref WHERE ref.value = @id
      UNION ALL SELECT 1 FROM events JOIN tasks ON tasks.id = events.taskId,
        json_each(events.data, '$.task.attachmentIds') ref
      WHERE json_extract(events.data, '$.task.id') = tasks.id AND ref.value = @id LIMIT 1`).get({ id })) return true;
    // A currently actionable card in another Main may have legally inherited
    // the material when published. Its stale/rejected predecessors grant no access.
    return this.pendingMainActions().some(item => item.sessionId !== removedSessionId &&
      (item.kind === "proposal" || item.kind === "goal") &&
      (this.raw.prepare("SELECT 1 FROM messages, json_each(proposal, '$.attachmentIds') WHERE messages.id = ? AND value = ?")
        .get(item.id, id) !== undefined));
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
    inputMetadata?: MessageInputMetadata,
  ) {
    this.session(message.sessionId);
    if (message.anchorUserMessageId && (message.role !== "assistant" ||
        !this.raw.prepare("SELECT 1 FROM messages WHERE id=? AND sessionId=? AND role='user'")
          .get(message.anchorUserMessageId, message.sessionId)))
      throw new AppError(400, "INVALID_REPLY_ANCHOR", "回复与用户消息不属于同一会话");
    this.db.insert(messages).values(message).run();
    if (inputMetadata && "leadingSkillEnd" in inputMetadata)
      this.raw.prepare("UPDATE messages SET leadingSkillEnd = ? WHERE id = ?").run(inputMetadata.leadingSkillEnd, message.id);
    else if (inputMetadata)
      this.raw.prepare("UPDATE messages SET isProposalRejection = 1 WHERE id = ?").run(message.id);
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
    inputMetadata?: MessageInputMetadata,
  ): Message {
    const session = this.session(sessionId);
    const message = this.newMessage(sessionId, role, content, extra);
    this.publish(this.db.transaction(() => this.writeMessage(message, session.name, activity, {}, inputMetadata)));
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
    this.session(sessionId);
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
      const taskId = proposalTaskId(proposal);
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
      WHERE json_extract(item.value,'$.path')=? UNION ALL
      SELECT reference FROM accepted_task_prototypes WHERE path = ? LIMIT 1
    `,
      )
      .get(path, path, path) as { ref: string } | undefined;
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
    return taskId
      ? this.db
          .select()
          .from(executions)
          .where(eq(executions.taskId, taskId))
          .orderBy(asc(executions.createdAt))
          .all()
      : this.db.select().from(executions).all();
  }
  private markImplementation(taskId: string, pending: TaskEvent[]) {
    const changed = this.raw.prepare(
      "UPDATE tasks SET implementationStarted = 1, phase = ?, updatedAt = ? WHERE id = ? AND implementationStarted IS NOT 1 AND status = 'running' AND deletedAt IS NULL",
    ).run("正在实施", now(), taskId);
    if (changed.changes) {
      const task = this.task(taskId);
      pending.push(this.insertEvent({ taskId, kind: "task", summary: task.phase, data: { task } }));
    }
  }
  strategyAction(taskId: string, revision: number) {
    return this.raw.prepare(`SELECT json_extract(data, '$.strategyAction') AS action,
      json_extract(data, '$.sameResponse') AS paired FROM events
      WHERE taskId=? AND kind='task' AND role='taskLead' AND json_extract(data, '$.goalRevision')=?
      AND json_type(data, '$.strategyAction')='text' ORDER BY seq LIMIT 1`).get(taskId, revision) as
      { action: string; paired: number } | undefined;
  }
  beginStrategyAction(taskId: string, lead: Execution, decision: StrategyDecision, action: string, paired: boolean) {
    this.taskWrite(taskId, pending => {
      const task = this.task(taskId);
      if (task.deletedAt || task.status !== "running" || task.goalRevision !== decision.goalRevision ||
          lead.taskId !== taskId || lead.role !== "taskLead" || lead.status !== "running" ||
          this.strategy(taskId, task.goalRevision)?.executionStrategy !== decision.executionStrategy)
        throw new AppError(409, "STALE_GOAL", "实施动作不属于当前运行目标");
      if (this.strategyAction(taskId, task.goalRevision)) return;
      pending.push(this.insertEvent({ taskId, sessionId: lead.sessionId, actorId: lead.id, role: lead.role, kind: "task",
        summary: action, data: { goalRevision: task.goalRevision, strategyAction: action, sameResponse: paired, hideFromLog: true } }));
      if (decision.executionStrategy === "single") this.markImplementation(taskId, pending);
    });
  }
  putExecution(value: Execution, startsImplementation = false) {
    if (value.role === "main") this.session(value.sessionId);
    const pending: TaskEvent[] = [];
    this.db.transaction(() => {
      this.db.insert(executions).values(value)
        .onConflictDoUpdate({ target: executions.id, set: value }).run();
      if (startsImplementation && value.taskId && value.role === "worker") {
        this.markImplementation(value.taskId, pending);
      }
      pending.push(this.insertEvent({
        taskId: value.taskId, sessionId: value.sessionId, actorId: value.id,
        role: value.role, model: value.model, kind: "agent",
        summary: `${value.name} · ${value.status}`, data: { execution: value,
          ...(startsImplementation && value.role === "worker" && value.taskId && value.status === "running"
            ? { implementationWorker: true, goalRevision: this.task(value.taskId).goalRevision } : {}) },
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
  check(value: DeliveryEvidenceCheck, controlRevision?: number) {
    return this.taskWrite(value.taskId, pending => {
      if (value.phase) {
        if (value.phase === "source" && (value.candidateId !== undefined || value.deliveryRevision !== undefined))
          throw deliveryConflict("来源检查不能绑定候选");
        const scope: DeliveryEvidenceScope = value.phase === "source"
          ? { ...value, phase: "source", candidateId: null, deliveryRevision: null }
          : { ...value, phase: value.phase, candidateId: value.candidateId!, deliveryRevision: value.deliveryRevision! };
        this.requireEvidenceScope(scope, controlRevision ?? this.deliveryControlRevision(value.taskId));
      }
      const saved = value.phase ? { ...value, createdAt: now() } : value;
      this.db.insert(checks).values(saved).run();
      const { browserReport: _browserReport, outputTruncated: _outputTruncated, ...check } = saved;
      pending.push(this.insertEvent({ taskId: saved.taskId, kind: "test",
        summary: `${saved.name} · ${saved.exitCode === 0 ? "通过" : "失败"}`, data: { check } }));
      return saved;
    });
  }
  private publicCheck(row: typeof checks.$inferSelect): Check {
    const { browserReport: _browserReport, outputTruncated: _outputTruncated, phase, candidateId, deliveryRevision, instanceId, ...check } = row;
    return { ...check, phase: phase ?? undefined, candidateId: candidateId ?? undefined,
      deliveryRevision: deliveryRevision ?? undefined, instanceId: instanceId ?? undefined };
  }
  checks(taskId: string): Check[] {
    return this.db.select().from(checks).where(eq(checks.taskId, taskId))
      .orderBy(asc(checks.createdAt), sql`rowid`).all().map(row => this.publicCheck(row));
  }
  deliveryCheck(taskId: string, id: string): DeliveryEvidenceCheck | undefined {
    const row = this.db.select().from(checks).where(and(eq(checks.taskId, taskId), eq(checks.id, id))).get();
    return row && { ...this.publicCheck(row), browserReport: row.browserReport ?? undefined, outputTruncated: row.outputTruncated ?? undefined };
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
  saveWorkerActivity(taskId: string, executionId: string, activity: import("../shared/worker-observability.js").WorkerActivity) {
    const changed = this.raw.prepare(`INSERT INTO worker_activity_projection (taskId, executionId, current, lastActivityAt)
      VALUES (?, ?, ?, ?) ON CONFLICT(executionId) DO UPDATE SET current=excluded.current, lastActivityAt=excluded.lastActivityAt
      WHERE current IS NOT excluded.current OR lastActivityAt IS NOT excluded.lastActivityAt`)
      .run(taskId, executionId, activity.current ? JSON.stringify(activity.current) : null, activity.lastActivityAt);
    if (changed.changes) this.event({ taskId, actorId: executionId, kind: "agent", summary: "执行活动已更新",
      data: { teamChanged: true, hideFromLog: true, executionId } });
  }
  workerActivity(executionId: string): import("../shared/worker-observability.js").WorkerActivity | null {
    const row = this.raw.prepare(`SELECT p.current, p.lastActivityAt, e.status FROM worker_activity_projection p
      JOIN executions e ON e.id = p.executionId WHERE p.executionId = ?`)
      .get(executionId) as { current: string | null; lastActivityAt: string | null; status: string } | undefined;
    return row ? { current: row.status === "running" && row.current ? JSON.parse(row.current) : null, lastActivityAt: row.lastActivityAt } : null;
  }
  workerActivities(taskId: string) {
    const rows = this.raw.prepare(`SELECT executionId, current, lastActivityAt FROM worker_activity_projection WHERE taskId = ?`)
      .all(taskId) as { executionId: string; current: string | null; lastActivityAt: string | null }[];
    return new Map(rows.map(row => [row.executionId, {
      current: row.current ? JSON.parse(row.current) : null, lastActivityAt: row.lastActivityAt,
    }] as [string, import("../shared/worker-observability.js").WorkerActivity]));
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
          contextSampledAt, cacheHitRate, incomplete
        ) VALUES (
          @executionId, @taskId, @sessionId, @baselineEntryId, @latestEntryId,
          @startedAt, @sampledAt, @finishedAt, @input, @output, @cacheRead,
          @cacheWrite, @reasoning, @sources, @compactions, @contextTokens,
          @contextWindow, @contextSampledAt, @cacheHitRate, @incomplete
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
          cacheHitRate = excluded.cacheHitRate,
          incomplete = excluded.incomplete`,
      )
      .run({
        ...value,
        cacheHitRate: value.cacheHitRate ?? null,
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
  private hasVersionedDelivery(id: string) {
    return !!this.raw.prepare("SELECT 1 FROM tasks WHERE id = ? AND deliveryPolicy IS NOT NULL").get(id) || this.deliveries.hasAny(id);
  }
  completeTask(id: string, result: Delivery, controlRevision?: number, observation?: DeliveryObservation) {
    return this.taskWrite(id, pending => {
      const current = this.task(id);
      if (current.status === "completed") return current;
      if (current.deletedAt) throw deliveryConflict("回收站内的 Task 不能完成");
      const revision = result.deliveryRevision;
      if (revision !== undefined) {
        const task = this.requireDeliveryTask(id, controlRevision!, "running");
        const { record, version } = this.requireAppliedVerification(task, revision);
        if ((version.legacyRecovery && !version.evidence.some(item => item.phase === "integrated")) ||
            version.application?.status !== "applied" || !version.synchronization ||
            version.candidateSha !== result.mergeSha || task.mergeSha !== result.mergeSha ||
            result.commitSha !== task.commitSha || result.commitSha !== result.mergeSha ||
            result.kind !== (version.verification === "web" ? "web" : "materials") ||
            (result.kind === "web" && result.previewStatus !== "running"))
          throw deliveryConflict("尚未实际应用、同步并核验当前版本", "DELIVERY_NOT_READY");
        const latest = this.requirePassedDeliveryChecks(task, record, "integrated", observation);
        const relevant = this.checks(id).filter(check => check.goalRevision === task.goalRevision && check.codeSha === version.candidateSha &&
          check.phase === "integrated" && check.deliveryRevision === revision && check.candidateId === record.candidateId);
        if (!requiredDeliveryChecks(version.verification).every(kind => result.checks.includes(latest[kind]!.id)) ||
            !result.checks.every(id => relevant.some(check => check.id === id && check.exitCode === 0)))
          throw deliveryConflict("缺少本版合并后的最新通过检查", "DELIVERY_NOT_READY");
        this.deliveries.update(record, { ...version, phase: "completed", blockedReason: null, completedAt: now() });
      } else if (this.hasVersionedDelivery(id)) {
        // Only tasks written by the legacy implementation can use the old result shape.
        throw deliveryConflict("必须通过当前版本的正式交付流程完成", "DELIVERY_NOT_READY");
      }
      const task = this.updateTask(current, { status: "completed", phase: "已验证并交付", result }, pending);
      const message = this.newMessage(task.originMainSessionId, "system", result.kind === "materials"
        ? `${task.title} 已通过验证并交付成果材料。` : `${task.title} 已通过验证并启动成果。`, { taskId: id, delivery: result });
      pending.push(this.writeMessage(message, this.session(task.originMainSessionId).name));
      if (revision !== undefined) pending.push(this.insertEvent({ taskId: id, sessionId: message.sessionId,
        kind: "delivery", summary: task.phase, data: { result, deliveryRevision: revision } }));
      return task;
    });
  }
  private interruptTask(task: Task, reason: string) {
    return this.taskWrite(task.id, pending => {
      const current = this.task(task.id);
      if (current.deletedAt || !["running", "pausing", "queued"].includes(current.status)) return current;
      const elapsed = this.stopElapsed(task.id, current.elapsed, "freeze");
      return this.updateTask({ ...current, elapsed }, { status: "paused", phase: "执行已中断", pauseReason: reason }, pending);
    });
  }
  markInterrupted(reason = "Server 曾退出；请检查工作区后通过 Main 继续") {
    const interruptedReviews = new Set(this.executions().flatMap(run =>
      run.taskId && run.status === "running" ? [run.taskId] : []));
    for (const task of this.listTasks()) {
      if (["running", "pausing", "queued"].includes(task.status)) this.interruptTask(task, reason);
      else if (task.status === "pending_review" && interruptedReviews.has(task.id)) this.advanceDeliveryControl(task.id);
    }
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
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
