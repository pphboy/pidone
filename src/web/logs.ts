import type { Message, TaskEvent, TaskView } from "../shared/contracts.js";
import { defineMessages, translate, type Locale } from "./i18n";
import { presentRuntimeFact, compactionMessages } from "./i18n/runtime.messages";
import { miscMessages } from "./i18n/misc.messages";
import { workspaceMessages } from "./i18n/workspace.messages";

const availabilityMessages = defineMessages({ waiting: "模型接口暂不可用（503），等待自动重试", recovered: "模型接口已恢复，继续执行" }, {
  waiting: "Model API unavailable (503), waiting to retry automatically", recovered: "Model API recovered, continuing execution",
});
export function logSummary(event: TaskEvent, locale: Locale) {
  if (event.data.compaction) return translate(locale, compactionMessages, event.data.compaction);
  return event.data.modelAvailability ? translate(locale, availabilityMessages, event.data.modelAvailability) : event.summary;
}

export type LogIdentity =
  | { kind: "agent"; name: string; seed: string }
  | { kind: "runtime"; name: "Runtime" }
  | { kind: "unknown"; name: string }
  | { kind: "user"; name: "用户" };

export function logIdentityName(identity: LogIdentity, locale: Locale): string {
  if (identity.kind === "user") return translate(locale, miscMessages, "user");
  if (identity.kind === "unknown") {
    const suffix = identity.name.startsWith("未知执行者") ? identity.name.slice("未知执行者".length) : "";
    return translate(locale, miscMessages, "unknownActor") + suffix;
  }
  return identity.name;
}

export interface LogRecordNote {
  key: string;
  text: string;
  oversized: boolean;
  textLength: number;
  createdAt: string;
}

export type LogRecordForm = "step" | "message" | "narration";

export interface LogRecord {
  /** activityId when present, otherwise the event seq; stable while a body streams. */
  key: string;
  /** Latest visible event in this activity, used as a focus/virtual-list anchor. */
  seq: number;
  firstSeq: number;
  kind: TaskEvent["kind"];
  /** Latest visible event, keeping role/model/actorId/message details. */
  event: TaskEvent;
  identity: LogIdentity;
  createdAt: string;
  updatedAt: string;
  /** Step action, or the latest body summary. */
  summary: string;
  /** Step result from its end event; the action stays in `summary`. */
  status?: string;
  /** Concatenated body text; empty for steps. */
  text: string;
  /** Concatenated step output. */
  output?: string;
  message?: Message;
  error: boolean;
  form: LogRecordForm;
  settled?: "narration" | "public";
  /** An unfact body that is still the newest visible record of a running Task. */
  pending: boolean;
  oversized?: boolean;
  textLength?: number;
  /** A narration merged into the tool step it preceded. */
  note?: LogRecordNote;
}

export interface LogPreviewEntry {
  key: string;
  identity: LogIdentity;
  text: string;
  action: string;
  createdAt: string;
  form: LogRecordForm;
  settled?: "narration" | "public";
  pending: boolean;
}

const short = (id: string) => id.slice(0, 10);
const collapse = (value: string) => value.replace(/\s+/g, " ").trim();

// Same identity rules as the details log: an execution ID must resolve to the
// actual actor; never infer a member from role, model or neighbouring rows.
export function resolveLogIdentity(
  task: Pick<TaskView, "executions">,
  event: TaskEvent,
): LogIdentity {
  if (event.actorId) {
    const actor = task.executions.find(
      (execution) => execution.id === event.actorId,
    );
    if (actor) return { kind: "agent", name: actor.name, seed: actor.id };
    return { kind: "unknown", name: `未知执行者 · ${short(event.actorId)}` };
  }
  const message = event.data.message as Message | undefined;
  if (message?.role === "user") return { kind: "user", name: "用户" };
  if (message?.role === "assistant")
    return { kind: "unknown", name: "未知执行者" };
  return { kind: "runtime", name: "Runtime" };
}

export function summaryPreview(value: string, limit = 200) {
  const text = collapse(value);
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

// The card shows the newest public line, so take the tail of the output rather
// than the beginning of a long command result.
export function outputPreview(value: string, limit = 400) {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const text = collapse(lines.at(-1) ?? "");
  return text.length > limit ? text.slice(-limit) : text;
}

function isSettledFact(event: TaskEvent) {
  return (
    event.data.phase === "settled" &&
    (event.data.messageSettled === "narration" ||
      event.data.messageSettled === "public")
  );
}

function visibleInLog(
  task: Pick<TaskView, "executions">,
  event: TaskEvent,
  filter: string,
  team: boolean,
  preview: boolean,
) {
  if (event.data.hideFromLog) return false;
  const message = event.data.message as Message | undefined;
  // The card's single line is execution content. The details log keeps task,
  // membership and user records that were visible before this change.
  if (preview && message?.role === "user") return false;
  if (preview && event.kind === "task" && event.data.task) return false;
  if (preview && event.kind === "agent" && event.data.execution) return false;
  if (filter === "all") return true;
  if (team && filter === "runtime")
    return resolveLogIdentity(task, event).kind === "runtime";
  return event.actorId === filter;
}

function recordForm(event: TaskEvent): LogRecordForm {
  return event.kind === "message" ? "message" : "step";
}

function initialText(event: TaskEvent, locale: Locale) {
  const output = event.data.output;
  if (typeof output === "string" && output) return output;
  const message = event.data.message as Message | undefined;
  return message?.role === "system" ? presentRuntimeFact(locale, message.content) : message?.content ?? "";
}

type WorkingRecord = LogRecord & { hasStart: boolean };

function createRecord(
  task: Pick<TaskView, "executions">,
  event: TaskEvent,
  locale: Locale,
): WorkingRecord {
  const message = event.data.message as Message | undefined;
  const form = recordForm(event);
  return {
    key: event.data.activityId ?? `seq-${event.seq}`,
    seq: event.seq,
    firstSeq: event.seq,
    kind: event.kind,
    event,
    identity: resolveLogIdentity(task, event),
    createdAt: event.createdAt,
    updatedAt: event.createdAt,
    summary: logSummary(event, locale),
    status:
      form === "step" && event.data.phase === "end"
        ? logSummary(event, locale)
        : undefined,
    text: form === "message" ? initialText(event, locale) : "",
    output:
      form === "step" && typeof event.data.output === "string"
        ? event.data.output
        : undefined,
    message,
    error: event.kind === "error",
    form,
    pending: false,
    hasStart: event.data.phase === "start",
  };
}

function applyVisibleEvent(record: WorkingRecord, event: TaskEvent, locale: Locale) {
  const message = event.data.message as Message | undefined;
  record.seq = event.seq;
  record.kind = event.kind;
  record.event = event;
  record.updatedAt = event.createdAt;
  if (message) record.message = message;

  if (record.form === "step") {
    const summary = logSummary(event, locale);
    if (event.kind === "error") {
      // The failure stays visible as the step result while the action remains
      // the start description. Without its start the end is all we have.
      record.error = true;
      record.status = summary;
      if (!record.hasStart) record.summary = summary;
    } else if (event.data.phase === "start") {
      record.hasStart = true;
      record.summary = summary;
    } else if (event.data.phase === "end") {
      record.status = summary;
      if (!record.hasStart) record.summary = summary;
    } else if (!record.hasStart) {
      // The start event may have left the bounded window. Keep the newest
      // available description instead of showing only "output".
      record.summary = summary;
    }
    if (typeof event.data.output === "string") {
      if (!event.data.activityId) {
        record.output = event.data.output || undefined;
      } else if (event.data.phase === "end") {
        if (!event.data.streamed || record.output === undefined)
          record.output = event.data.output || undefined;
      } else if (event.data.phase === "update") {
        record.output = `${record.output ?? ""}${event.data.output}`;
      } else if (record.output === undefined) {
        record.output = event.data.output || undefined;
      }
    }
    return;
  }

  record.summary = logSummary(event, locale);
  if (typeof event.data.output === "string" && event.data.output)
    record.text += event.data.output;
  if (message?.content && !record.text) record.text = message.content;
}

function applySettledFact(record: WorkingRecord, event: TaskEvent) {
  if (record.form === "step") return;
  const settled = event.data.messageSettled;
  if (settled === "narration" || settled === "public") {
    record.settled = settled;
    record.form = settled === "narration" ? "narration" : "message";
  }
  if (typeof event.data.textLength === "number")
    record.textLength = event.data.textLength;
  if (typeof event.data.oversized === "boolean")
    record.oversized = event.data.oversized;
  record.updatedAt = event.createdAt;
}

function identityKey(identity: LogIdentity) {
  switch (identity.kind) {
    case "agent":
      return `agent:${identity.seed}`;
    case "unknown":
      return `unknown:${identity.name}`;
    case "runtime":
      return "runtime";
    case "user":
      return "user";
  }
}

function isToolStep(record: LogRecord) {
  return (
    record.form === "step" &&
    !!record.event.data.activityId &&
    (record.kind === "tool" ||
      record.kind === "error" ||
      !!record.event.data.toolName)
  );
}

// Merge the streamed body/tool activities and settle each body from the one
// hidden fact event written when the SDK ends its assistant message. Records
// keep their first visible time and actor, so growing text updates in place.
type LogTask = Pick<TaskView, "status" | "executions" | "events">;
type LogOptions = { filter?: string; team?: boolean; locale?: Locale; preview?: boolean };

export function buildLogRecords(task: LogTask, options?: LogOptions): LogRecord[] {
  return mergeLogRecords(task, options).map(({ hasStart: _hasStart, ...record }) => record);
}

function mergeLogRecords(task: LogTask, options: LogOptions = {}): WorkingRecord[] {
  const locale = options.locale ?? "zh-CN";
  const filter = options.filter ?? "all";
  const team = options.team ?? false;
  const preview = options.preview ?? false;
  const records: WorkingRecord[] = [];
  const byActivity = new Map<string, WorkingRecord>();

  for (const event of task.events) {
    if (isSettledFact(event)) {
      const activityId = event.data.activityId;
      const record = activityId ? byActivity.get(activityId) : undefined;
      // A fact without a visible body in this window has nothing to settle.
      if (record) applySettledFact(record, event);
      continue;
    }
    if (!visibleInLog(task, event, filter, team, preview)) continue;
    const activityId = event.data.activityId;
    const existing = activityId ? byActivity.get(activityId) : undefined;
    if (existing) {
      applyVisibleEvent(existing, event, locale);
      continue;
    }
    const record = createRecord(task, event, locale);
    records.push(record);
    if (activityId) byActivity.set(activityId, record);
  }

  // Find the nearest following tool step for every narration in one reverse
  // pass, then attach forward so several notes keep their arrival order.
  const nextByActor = new Map<string, WorkingRecord>();
  const nextByIdentity = new Map<string, WorkingRecord>();
  const targets = new Map<WorkingRecord, WorkingRecord>();
  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index]!;
    if (record.form === "narration") {
      const actorId = record.event.actorId;
      const target =
        (actorId ? nextByActor.get(actorId) : undefined) ??
        nextByIdentity.get(identityKey(record.identity));
      if (target) targets.set(record, target);
    } else if (isToolStep(record)) {
      if (record.event.actorId)
        nextByActor.set(record.event.actorId, record);
      nextByIdentity.set(identityKey(record.identity), record);
    }
  }

  const attached = new Set<WorkingRecord>();
  for (const record of records) {
    const target = targets.get(record);
    if (!target) continue;
    attached.add(record);
    const textLength = record.textLength ?? record.text.length;
    if (target.note) {
      target.note.text = `${target.note.text}\n\n${record.text}`;
      target.note.oversized ||= record.oversized === true;
      target.note.textLength += textLength;
    } else {
      target.note = {
        key: record.key,
        text: record.text,
        oversized: record.oversized === true,
        textLength,
        createdAt: record.createdAt,
      };
    }
  }

  const result = attached.size
    ? records.filter((record) => !attached.has(record))
    : records;
  const newest = result.at(-1);
  // The server marks chunks of the assistant body currently being written.
  // Without that fact, an old or settled body keeps its existing public label.
  if (
    newest?.form === "message" &&
    !newest.settled &&
    newest.event.data.messageStreaming === true &&
    task.status === "running"
  )
    newest.pending = true;
  return result;
}

function previewText(record: LogRecord) {
  if (record.form === "step") {
    const output = record.output ? outputPreview(record.output) : "";
    return output || summaryPreview(record.summary, 400);
  }
  return outputPreview(record.text, 400) || summaryPreview(record.summary, 400);
}

function previewAction(record: LogRecord, locale: Locale) {
  if (record.form === "step") return summaryPreview(record.summary);
  if (record.form === "narration")
    return translate(locale, workspaceMessages, "narration");
  if (record.pending)
    return translate(locale, workspaceMessages, "streaming");
  return translate(locale, workspaceMessages, "publicMessage");
}

function previewEntry(record: LogRecord, locale: Locale): LogPreviewEntry {
  return {
    key: record.key,
    identity: record.identity,
    text: previewText(record),
    action: previewAction(record, locale),
    createdAt: record.createdAt,
    form: record.form,
    settled: record.settled,
    pending: record.pending,
  };
}

// One entry per activity: streamed chunks update the current line, and the
// final fact replaces the same line instead of replaying its output.
export function taskLogPreview(task: LogTask, locale: Locale = "zh-CN"): LogPreviewEntry[] {
  return mergeLogRecords(task, { locale, preview: true })
    .sort((left, right) => left.seq - right.seq)
    .map((record) => previewEntry(record, locale));
}

export function latestTaskLogPreview(task: LogTask, locale: Locale = "zh-CN"): LogPreviewEntry | undefined {
  // The latest actual event may be an end for an older activity. Use the
  // same merged records, but only format the single line the card displays.
  let latest: LogRecord | undefined;
  for (const record of mergeLogRecords(task, { locale, preview: true })) {
    if (!latest || latest.seq <= record.seq) latest = record;
  }
  return latest && previewEntry(latest, locale);
}
