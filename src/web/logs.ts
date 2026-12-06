import type { Message, TaskEvent, TaskView } from "../shared/contracts.js";
import { defineMessages, translate, type Locale } from "./i18n";
import { miscMessages } from "./i18n/misc.messages";

const availabilityMessages = defineMessages({ waiting: "模型接口暂不可用（503），等待自动重试", recovered: "模型接口已恢复，继续执行" }, {
  waiting: "Model API unavailable (503), waiting to retry automatically", recovered: "Model API recovered, continuing execution",
});
export function logSummary(event: TaskEvent, locale: Locale) {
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

export interface LogPreviewEntry {
  key: string;
  identity: LogIdentity;
  text: string;
  action: string;
  createdAt: string;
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

function visibleInPreview(event: TaskEvent) {
  if (event.data.hideFromLog) return false;
  const message = event.data.message as Message | undefined;
  if (message?.role === "user") return false;
  // Phase updates already appear as the card's task phase; execution records
  // are membership metadata, not execution actions.
  if (event.kind === "task" && event.data.task) return false;
  if (event.kind === "agent" && event.data.execution) return false;
  return true;
}

function previewText(event: TaskEvent, locale: Locale) {
  const output = event.data.output;
  if (output) {
    const preview = outputPreview(output);
    if (preview) return preview;
  }
  const message = event.data.message as Message | undefined;
  if (message?.content) return summaryPreview(message.content, 400);
  return summaryPreview(logSummary(event, locale), 400) || null;
}

// One entry per activity: streamed chunks update the current line, and the
// final event replaces the same line instead of replaying its output.
export function taskLogPreview(
  task: Pick<TaskView, "executions" | "events">,
  locale: Locale = "zh-CN",
): LogPreviewEntry[] {
  const entries = new Map<string, LogPreviewEntry>();
  for (const event of task.events) {
    if (!visibleInPreview(event)) continue;
    const text = previewText(event, locale);
    if (!text) continue;
    const key = event.data.activityId ?? `seq-${event.seq}`;
    // Move the updated activity to the end: the card follows the latest actual
    // event, including an end that arrives after newer actions.
    entries.delete(key);
    entries.set(key, {
      key,
      identity: resolveLogIdentity(task, event),
      text,
      action: summaryPreview(logSummary(event, locale)),
      createdAt: event.createdAt,
    });
  }
  return [...entries.values()];
}
