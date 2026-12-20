import { z } from "zod";

export interface SkillUsageRecord {
  id: string;
  skillId: string;
  skillName: string;
  source: "prompt" | "read" | "delegation";
  memberId: string;
  memberName: string;
  role: "taskLead" | "worker";
  usedAt: string;
}
export interface TaskSkillUsage { collected: boolean; records: SkillUsageRecord[] }

import { attachmentLimits } from "./chat.js";
import {
  deliveryApprovalSchema,
  deliveryVerificationSchema,
  type Delivery,
  type DeliveryCheckPhase,
  type DeliveryPolicy,
  type DeliverySummary,
  type DeliveryVerification,
  type ReviewAttention,
} from "./delivery.js";
export * from "./delivery.js";
import type { PreviewSummary } from "./visual-preview.js";
import { prototypeReference, type PrototypeReference } from "./prototype.js";
import { tagListSchema } from "./tags.js";
import { executionTeamSchema } from "./execution-presets.js";
export { attachmentLimits, attachmentKind, imageMimeTypes } from "./chat.js";
export {
  normalizeTagList,
  normalizeTagName,
  tagIdentity,
  tagLimits,
  tagNameProblem,
  tagListSchema,
} from "./tags.js";
export const attachmentInputSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(255)
    .refine((name) => !/[\u0000-\u001f]/.test(name), "文件名包含无效字符"),
  mimeType: z.string().max(128).default(""),
  data: z.string().max(Math.ceil(attachmentLimits.imageBytes / 3) * 4),
});
export type AttachmentInput = z.infer<typeof attachmentInputSchema>;
export interface Attachment {
  id: string;
  messageId: string;
  sessionId: string;
  name: string;
  mimeType: string;
  size: number;
}
export const thinkingLevelSchema = z.enum([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type ThinkingLevel = z.infer<typeof thinkingLevelSchema>;
export interface MainSettings {
  thinkingLevel: ThinkingLevel;
  effectiveThinkingLevel: ThinkingLevel;
  availableThinkingLevels: ThinkingLevel[];
  model: string | null;
  reason: string | null;
}

export interface TaskLeadSettings extends Omit<MainSettings, "effectiveThinkingLevel"> {
  effectiveThinkingLevel: ThinkingLevel | null;
}

export const roleSchema = z.enum(["main", "taskLead", "worker"]);
export type Role = z.infer<typeof roleSchema>;
export const taskStatusSchema = z.enum([
  "queued",
  "running",
  "pending_review",
  "pausing",
  "paused",
  "failed",
  "completed",
]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;
export const messageTypeSchema = z.enum(["normal", "completion", "attention"]);
export type MessageType = z.infer<typeof messageTypeSchema>;
export const questionKindSchema = z.enum([
  "text",
  "single",
  "multi",
  "confirm",
  "action",
]);
export type QuestionKind = z.infer<typeof questionKindSchema>;
export const questionOptionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(200),
  description: z.string().trim().max(500).optional(),
  recommended: z.boolean().optional(),
});
export type QuestionOption = z.infer<typeof questionOptionSchema>;
export interface Question {
  purpose?: "task-scope";
  previewMessageId?: string;
  kind: QuestionKind;
  description?: string;
  options?: QuestionOption[];
}
const questionProblem = (value: {
  kind: QuestionKind;
  options?: QuestionOption[];
}) => {
  const options = value.options ?? [];
  if (new Set(options.map((option) => option.id)).size !== options.length)
    return "选项标识不能重复";
  if (value.kind === "text" && options.length)
    return "文字问题不能包含选项";
  if ((value.kind === "single" || value.kind === "multi") && !options.length)
    return "选择问题至少需要一个选项";
  if (value.kind === "confirm" && options.length !== 2)
    return "确认问题需要两个命名操作";
  if (value.kind === "action" && !options.length)
    return "操作问题至少需要一个操作";
  if (value.kind === "action" && options.length > 8)
    return "操作问题最多支持八个操作";
  return null;
};
export const questionInputSchema = z
  .object({
    question: z.string().trim().min(1).max(5000),
    kind: questionKindSchema,
    description: z.string().trim().max(2000).optional(),
    options: z.array(questionOptionSchema).max(20).optional(),
  })
  .superRefine((value, context) => {
    const problem = questionProblem(value);
    if (problem)
      context.addIssue({
        code: "custom",
        message: problem,
        path: ["options"],
      });
  });
export const mainQuestionInputSchema = questionInputSchema.safeExtend({
  previewMessageId: z.string().regex(/^msg-[a-f0-9]+$/).optional(),
});
export type QuestionInput = z.infer<typeof mainQuestionInputSchema>;
export const goalSchema = z.strictObject({
  title: z.string().min(1).max(120),
  goal: z.string().min(1).max(30_000),
  criteria: z.array(z.string().min(1).max(1000)).min(1).max(30),
  relatedTaskId: z.string().optional(),
  prototypes: z.array(prototypeReference).max(20).optional(),
  attachmentIds: z
    .array(z.string().regex(/^A-[a-f0-9]+$/))
    .max(50)
    .optional(),
  tags: tagListSchema.optional(),
  // Optional in the agent tool's JSON Schema; runtime parsing still supplies the Web default.
  verification: deliveryVerificationSchema.optional(),
});
// Persisted legacy goals and callers can omit verification.
export type Goal = z.input<typeof goalSchema>;
export interface ProposalReviewFile {
  path: string;
  digest: string;
  tracked?: boolean;
}

/** A file captured in the immutable proposal preview directory. */
export interface ProposalPreviewFile {
  path: string;
  /** Present only when the snapshot stores bytes that can be previewed. */
  digest?: string;
  tracked?: boolean;
  /** A compliant file that was listed but deliberately not captured. */
  unavailable?: "unsupported" | "too-large" | "unreadable";
}

/** Read-only publication metadata; install and TODO checks still use `files`. */
export interface ProposalPreview {
  version: string;
  files: ProposalPreviewFile[];
  trackedPath: string | null;
  limited?: boolean;
}

export interface ProposalReview {
  scopeId: string;
  changeName: string;
  files: ProposalReviewFile[];
  preview?: ProposalPreview;
}
export interface Proposal extends Goal {
  id: string;
  review?: ProposalReview;
  taskId?: string;
  baseRevision?: number;
  /** Identifies interrupted directory moves for recovery. The input is the attachment reference. */
  prototypeDigests?: Record<string, string>;
  /** A verified plan can be reused when this same goal card retries its attachment handoff. */
  retryPlanDigest?: string;
  attachments?: Attachment[];
}
export type TaskElapsed =
  | { state: "not-started"; revision: number }
  | {
      state: "recorded";
      /** Monotonic version of this task's timing facts; changes on each start and stop. */
      revision: number;
      /** Time before the current interval; fixed while `runningSince` is null. */
      accumulatedMs: number;
      /** UTC start of the current interval, or null when the timer is stopped. */
      runningSince: string | null;
    };
export interface Task {
  /** Null denotes an older task whose implementation start was not recorded. */
  implementationStarted: boolean | null;
  /** Missing means the task predates timing records; never inferred from other timestamps. */
  elapsed?: TaskElapsed;
  id: string;
  title: string;
  confirmedGoal: string;
  criteria: string[];
  attachmentIds: string[];
  prototypes?: PrototypeReference[];
  tags: string[];
  originMainSessionId: string;
  relatedTaskId: string | null;
  goalRevision: number;
  /** Omitted only by legacy readers/records; the legacy defaults are auto and Web. */
  deliveryPolicy?: DeliveryPolicy;
  verification?: DeliveryVerification;
  deliverySummary?: DeliverySummary | null;
  status: TaskStatus;
  phase: string;
  pauseReason: string | null;
  worktree: string | null;
  changeName: string;
  changeRoot: string | null;
  baseSha: string | null;
  baseBranch: string | null;
  commitSha: string | null;
  mergeSha: string | null;
  artifacts: Record<string, string[]>;
  result: Delivery | null;
  createdAt: string;
  updatedAt: string;
  /** Non-null while the task is in the project recycle bin. */
  deletedAt: string | null;
}
export interface ChatSession {
  id: string;
  name: string;
  target: "main" | "task";
  taskId: string | null;
  sdkSessionFile: string | null;
  /** Snapshot-only avatar identity for the corresponding visible Task session. */
  taskLead?: Pick<Execution, "id" | "name">;
  pendingProposal: Proposal | null;
  pendingQuestionId: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface SessionDeletionResult {
  deletedSessionId: string;
  nextMainSessionId: string;
}

export const compactionLabels = {
  compaction_start: "正在压缩上下文",
  compaction_done: "上下文已压缩",
  compaction_failed: "上下文压缩失败",
  compaction_limit: "压缩失败，摘要达到输出上限",
} as const;
export type CompactionActivity = keyof typeof compactionLabels;
export type ReplyActivityKind = CompactionActivity | "started" | "tool_start" | "tool_end" | "tool_error" | "text" | "completed" | "paused" | "failed" | "model_waiting" | "model_recovered";
// Only public categories may be saved on a reply. SDK errors can contain credentials.
export type ReplyFailureReason = "length" | "error" | "recovery_error";
export type ReplyTool = "read" | "write" | "command" | "search" | "other";
export interface ReplySegment {
  id: string;
  anchorUserMessageId: string;
  createdAt: string;
}
export interface ReplyActivity {
  segment?: ReplySegment;
  id: string;
  sessionId: string;
  thinkingLevel: ThinkingLevel | null;
  status: "running" | "completed" | "paused" | "failed";
  events: { kind: ReplyActivityKind; tool?: ReplyTool; reason?: ReplyFailureReason }[];
  message?: Message;
}
export interface Message {
  anchorUserMessageId?: string | null;
  replyActivity?: Omit<ReplyActivity, "message"> | null;
  preview?: PreviewSummary | null;
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system";
  type: MessageType;
  content: string;
  attachments: Attachment[];
  proposal: Proposal | null;
  question: Question | null;
  replyToQuestionId: string | null;
  delivery: Delivery | null;
  /** Version-specific Main attention, not a completion result or a decision credential. */
  reviewAttention?: ReviewAttention | null;
  taskId: string | null;
  createdAt: string;
}
export interface Execution {
  id: string;
  taskId: string | null;
  sessionId: string;
  role: Role;
  name: string;
  model: string;
  thinkingLevel: ThinkingLevel | null;
  status: "running" | "completed" | "paused" | "failed";
  assignment: string;
  result: string | null;
  createdAt: string;
  updatedAt: string;
}
export type EventKind =
  | "message"
  | "task"
  | "agent"
  | "tool"
  | "test"
  | "system"
  | "delivery"
  | "error";
// Optional metadata on existing Task events; seq remains the event identity.
// activityId ties start/output/end together. logOnly messages never alter Chat.
// A single assistant body over this length is flagged as unusually long. The
// server records the fact; readers only present it.
export const OVERSIZED_TEXT_LENGTH = 20_000;

export interface ActivityData {
  activityId?: string;
  phase?: "start" | "update" | "end" | "settled";
  toolName?: string;
  output?: string;
  streamed?: boolean;
  logOnly?: boolean;
  hideFromLog?: boolean;
  // Facts for one assistant body, written once when the SDK ends its message.
  messageSettled?: "narration" | "public";
  // Present on chunks that belong to the body currently being written; old
  // events do not have it, so readers never infer a live state for history.
  messageStreaming?: boolean;
  textLength?: number;
  oversized?: boolean;
  sessionName?: string;
  modelAvailability?: "waiting" | "recovered";
  compaction?: CompactionActivity;
}
export interface TaskEvent {
  seq: number;
  taskId: string | null;
  sessionId: string | null;
  actorId: string | null;
  role: Role | null;
  kind: EventKind;
  summary: string;
  model: string | null;
  data: Record<string, unknown> & ActivityData;
  createdAt: string;
}
export interface Check {
  id: string;
  taskId: string;
  name: string;
  kind: "test" | "browser" | "spec";
  command: string;
  codeSha: string;
  goalRevision: number;
  /** Missing for legacy checks; they cannot substitute for a new phase-specific result. */
  phase?: DeliveryCheckPhase;
  candidateId?: string;
  deliveryRevision?: number;
  instanceId?: string;
  exitCode: number;
  output: string;
  createdAt: string;
}
export interface Todo {
  id: string;
  text: string;
  done: boolean;
}
export interface TaskView extends Task {
  /** Sequence at the start of the async checklist/artifact read, not the tail of events. */
  checklistSeq?: number;
  todos: Todo[];
  executions: Execution[];
  events: TaskEvent[];
  checks: Check[];
}
export interface ActiveWorkersEvent {
  workers: { id: string; name: string }[];
  outputWorkerId?: string;
}

export type MessageCenterKind = "question" | "scope" | "proposal" | "goal" | "attention" | "completion";
export interface MessageCenterItem {
  id: string;
  sessionId: string;
  sessionName: string;
  createdAt: string;
  kind: MessageCenterKind;
  summary: string;
  pending: boolean;
  reviewAttention?: ReviewAttention | null;
}
export interface MessageCenterPage {
  pending: MessageCenterItem[];
  history: MessageCenterItem[];
  nextCursor: string | null;
}

export interface Snapshot {
  hasPendingMainActions: boolean;
  pendingMainActionIds: string[];
  project: string;
  sessions: ChatSession[];
  tasks: Task[];
  busySessionIds: string[];
  lastSeq: number;
}
// Per-execution token facts reported by the model. `input` excludes cache,
// `reasoning` is an optional subset of `output`, and `cost` is never exposed.
export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  inputTotal: number;
  total: number;
  /** Cache read divided by all input, as a percentage; null when input is zero. */
  hitRate: number | null;
  reasoning: number | null;
}
export interface MonitorContextUsage {
  /** Estimated occupied context, or null when a successful compaction invalidated it. */
  tokens: number | null;
  window: number;
  percent: number | null;
  sampledAt: string;
}
export type MonitorUsageState =
  | "not_started"
  | "waiting"
  | "unrecorded"
  | "recorded"
  | "partial";
export type ModelProgressKind = "text" | "reasoning" | "tool_start" | "tool_arguments" | "block_end";
export type ModelAttemptPurpose = "background" | "foreground" | "delegation" | "goal_update" | "compaction" | "summary" | "unknown";
export type ModelAttemptOutcome = "stop" | "tool_use" | "length" | "deferred" | "pending" | "disconnect" | "error" | "cancelled" | "stalled" | "repeated" | "invalid_arguments";
export interface ModelActivityInterval {
  id: number;
  startedAt: string;
  sampledAt: string;
  endedAt: string | null;
  elapsedMs: number;
  state: "active" | "ended" | "incomplete";
}
export interface MonitorModelAttempt extends ModelActivityInterval {
  purpose: ModelAttemptPurpose;
  parentId: number | null;
  retryOf: number | null;
  requests: number | null;
  responseHeadersAt: string | null;
  firstProgressAt: string | null;
  firstProgressKind: ModelProgressKind | null;
  lastProgressAt: string | null;
  lastProgressKind: ModelProgressKind | null;
  outcome: ModelAttemptOutcome | null;
}
export interface MonitorModelPhase extends ModelActivityInterval {
  kind: "compaction" | "http_503" | "sdk_retry";
  parentId: number | null;
  outcome: "completed" | "failed" | "cancelled" | null;
}
export interface MonitorModelActivity {
  collection: "recorded" | "unrecorded";
  attempts: MonitorModelAttempt[];
  phases: MonitorModelPhase[];
}
export interface MonitorExecution {
  id: string;
  taskId: string | null;
  sessionId: string;
  role: Role;
  name: string;
  model: string;
  thinkingLevel: ThinkingLevel | null;
  status: Execution["status"];
  usageStatus: "waiting" | "unrecorded" | "recorded";
  usage: TokenUsage | null;
  context: MonitorContextUsage | null;
  compactions: number | null;
  currentStep: string | null;
  /** Execution lifetime in milliseconds; frozen at the last real call end. */
  elapsedMs: number;
  finishedAt: string | null;
  incomplete: boolean;
  modelActivity?: MonitorModelActivity;
}
export interface MonitorCoverage {
  recorded: number;
  total: number;
  complete: boolean;
}
export interface MonitorDeliveryFile {
  path: string;
  /** `workspace` or `integration:<sha>`; never a raw SDK value. */
  source: string;
}
export interface MonitorDelivery {
  files: MonitorDeliveryFile[];
  filesComplete: boolean;
  filesNote: string | null;
  checks: Check[];
  currentSha: string | null;
  goalRevision: number;
  result: Delivery | null;
  status: TaskStatus;
}
export const executionStrategySchema = z.enum(["single", "multi"]);
export interface StrategyDecision {
  executionStrategy: z.infer<typeof executionStrategySchema>;
  strategyReason: string;
  goalRevision: number;
}

export interface TaskMonitorView {
  strategy?: StrategyDecision & { implementationWorkers: number };
  taskId: string;
  title: string;
  status: TaskStatus;
  sampledAt: string;
  state: MonitorUsageState;
  usage: TokenUsage | null;
  coverage: MonitorCoverage;
  executions: MonitorExecution[];
  delivery: MonitorDelivery;
}
// Version identities stay internal to layout; UI labels use task/outcome language.
export interface EvolutionUpdate {
  id: string;
  parentIds: string[];
  createdAt: string;
  project: boolean;
}
export interface EvolutionTask {
  taskId: string;
  baseId: string | null;
  tipId: string | null;
  integrationId: string | null;
  updateIds: string[];
  historyUnavailable: boolean;
  latestWorkerOutput?: { workerId: string; text: string; seq: number };
}
export interface EvolutionView {
  projectTipId: string | null;
  updates: EvolutionUpdate[];
  tasks: EvolutionTask[];
}
export interface TextDelta {
  segment?: ReplySegment;
  snapshot?: true;
  sessionId: string;
  actorId: string;
  text: string;
}
export const chatReferenceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("file"), start: z.number().int().nonnegative(), end: z.number().int().positive(), path: z.string().min(1).max(4096), workspace: z.string().min(1).max(4096) }),
  z.object({ kind: z.literal("skill"), start: z.number().int().nonnegative(), end: z.number().int().positive(), id: z.string().regex(/^S-[a-z0-9]+$/), name: z.string().min(1).max(64) }),
]);
export type ChatReference = z.infer<typeof chatReferenceSchema>;
export const messageInput = z
  .object({
    content: z.string().trim().max(50_000).default(""),
    attachments: z
      .array(attachmentInputSchema)
      .max(attachmentLimits.count, "每条消息最多添加 5 个附件")
      .default([]),
    references: z.array(chatReferenceSchema).max(100).optional(),
  })
  .refine(
    (value) => value.content.length > 0 || value.attachments.length > 0,
    "请输入文字或添加附件",
  );
export const sessionNameSchema = z.string().trim().refine((name) => {
  const length = Array.from(name).length;
  return length >= 1 && length <= 100;
}, "INVALID_SESSION_NAME");
export const renameSessionInput = z.object({ name: sessionNameSchema }).strict();
export const deleteSessionInput = z.object({ confirmed: z.literal(true) }).strict();
export const createSessionInput = z.object({
  name: z.string().max(100).optional(),
  taskId: z.string().optional(),
});
export const confirmInput = z.strictObject({
  proposalId: z.string().min(1),
  action: z.enum(["confirm", "reject"]).default("confirm"),
  // Keep omission observable so Runtime can reject explicit selection on goal changes.
  approval: deliveryApprovalSchema.optional(),
  team: executionTeamSchema.optional(),
}).refine(({ action, approval }) => action !== "reject" || approval === undefined, {
  path: ["approval"],
  message: "Approval is only accepted when confirming a new task",
}).refine(({ action, team }) => action !== "reject" || team === undefined, {
  path: ["team"],
  message: "Team is only accepted when confirming a new task",
});
export const answerInput = z.object({
  questionId: z.string().min(1).max(100),
  optionIds: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  text: z.string().trim().max(50_000).default(""),
});
export type AnswerInput = z.infer<typeof answerInput>;
export const goalChangeInput = goalSchema.extend({
  baseRevision: z.number().int().positive(),
});
export type BrowserStep = {
  action: "fill" | "click" | "check" | "uncheck" | "text" | "count" | "visible";
  selector: string;
  value?: string;
  count?: number;
};
