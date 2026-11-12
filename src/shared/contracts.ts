import { z } from "zod";

import { attachmentLimits } from "./chat.js";
import { tagListSchema } from "./tags.js";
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

export const roleSchema = z.enum(["main", "taskLead", "worker"]);
export type Role = z.infer<typeof roleSchema>;
export const taskStatusSchema = z.enum([
  "queued",
  "running",
  "pausing",
  "paused",
  "failed",
  "completed",
]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;
export const messageTypeSchema = z.enum(["normal", "completion", "attention"]);
export type MessageType = z.infer<typeof messageTypeSchema>;
export const goalSchema = z.object({
  title: z.string().min(1).max(120),
  goal: z.string().min(1).max(30_000),
  criteria: z.array(z.string().min(1).max(1000)).min(1).max(30),
  relatedTaskId: z.string().optional(),
  attachmentIds: z
    .array(z.string().regex(/^A-[a-f0-9]+$/))
    .max(50)
    .optional(),
  tags: tagListSchema.optional(),
});
export type Goal = z.infer<typeof goalSchema>;
export interface Proposal extends Goal {
  id: string;
  taskId?: string;
  baseRevision?: number;
  attachments?: Attachment[];
}
export interface Delivery {
  summary: string;
  url: string;
  commitSha: string;
  mergeSha: string;
  checks: string[];
  deliveredAt: string;
  previewStatus: "running" | "stopped";
}
export interface Task {
  id: string;
  title: string;
  confirmedGoal: string;
  criteria: string[];
  attachmentIds: string[];
  tags: string[];
  originMainSessionId: string;
  relatedTaskId: string | null;
  goalRevision: number;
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
}
export interface ChatSession {
  id: string;
  name: string;
  target: "main" | "task";
  taskId: string | null;
  sdkSessionFile: string | null;
  pendingProposal: Proposal | null;
  createdAt: string;
  updatedAt: string;
}
export interface Message {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system";
  type: MessageType;
  content: string;
  attachments: Attachment[];
  proposal: Proposal | null;
  delivery: Delivery | null;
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
export interface ActivityData {
  activityId?: string;
  phase?: "start" | "update" | "end";
  toolName?: string;
  output?: string;
  streamed?: boolean;
  logOnly?: boolean;
  hideFromLog?: boolean;
  sessionName?: string;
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
  todos: Todo[];
  executions: Execution[];
  events: TaskEvent[];
  checks: Check[];
}
export interface Snapshot {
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
export interface TaskMonitorView {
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
}
export interface EvolutionView {
  projectTipId: string | null;
  updates: EvolutionUpdate[];
  tasks: EvolutionTask[];
}
export interface TextDelta {
  sessionId: string;
  actorId: string;
  text: string;
}
export const messageInput = z
  .object({
    content: z.string().trim().max(50_000).default(""),
    attachments: z
      .array(attachmentInputSchema)
      .max(attachmentLimits.count, "每条消息最多添加 5 个附件")
      .default([]),
  })
  .refine(
    (value) => value.content.length > 0 || value.attachments.length > 0,
    "请输入文字或添加附件",
  );
export const createSessionInput = z.object({
  name: z.string().max(100).optional(),
  taskId: z.string().optional(),
});
export const confirmInput = z.object({ proposalId: z.string().min(1) });
export const goalChangeInput = goalSchema.extend({
  baseRevision: z.number().int().positive(),
});
export type BrowserStep = {
  action: "fill" | "click" | "check" | "uncheck" | "text" | "count" | "visible";
  selector: string;
  value?: string;
  count?: number;
};
