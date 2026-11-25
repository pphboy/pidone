import { describe, it, expect } from "vitest";
import type {
  ChatSession,
  Message,
  TaskEvent,
} from "../src/shared/contracts";
import {
  MessageAlerts,
  alertSummary,
  alertTitle,
  messageTypeLabel,
} from "../src/web/alerts";

let sequence = 0;
function message(patch: Partial<Message> = {}): Message {
  sequence++;
  return {
    id: `msg-${sequence}`,
    sessionId: "S-main",
    role: "assistant",
    type: "normal",
    content: "Public content",
    attachments: [],
    proposal: null,
    question: null,
    replyToQuestionId: null,
    delivery: null,
    taskId: null,
    createdAt: "2026-11-10T00:00:00.000Z",
    ...patch,
  };
}
function event(
  value: Message,
  patch: Partial<TaskEvent> = {},
): TaskEvent {
  return {
    seq: 11,
    taskId: null,
    sessionId: value.sessionId,
    actorId: "M-1",
    role: "main",
    kind: "message",
    summary: value.content.slice(0, 180),
    model: "fixture/model",
    data: { message: value },
    createdAt: "2026-11-10T00:00:00.000Z",
    ...patch,
  };
}
function session(patch: Partial<ChatSession> = {}): ChatSession {
  return {
    id: "S-main",
    name: "Main A",
    target: "main",
    taskId: null,
    sdkSessionFile: null,
    pendingProposal: null,
    pendingQuestionId: null,
    createdAt: "2026-11-10T00:00:00.000Z",
    updatedAt: "2026-11-10T00:00:00.000Z",
    ...patch,
  };
}

describe("Main message alerts", () => {
  it("alerts for complete trusted Main completion and attention messages only", () => {
    const delivered: string[] = [];
    const alerts = new MessageAlerts((target) => delivered.push(target.message.id), 10);
    alerts.setEnabled(true);
    const main = session();
    const normal = message({ type: "normal" });
    const completion = message({ type: "completion" });
    const attention = message({ type: "attention" });
    alerts.handle(event(normal, { seq: 11 }), main);
    alerts.handle(event(completion, { seq: 12 }), main);
    alerts.handle(event(attention, { seq: 13 }), main);
    expect(delivered).toEqual([completion.id, attention.id]);
    alerts.handle(
      event(message({ type: "attention" }), { seq: 14, role: "taskLead" }),
      main,
    );
    alerts.handle(
      event(message({ type: "attention" }), { seq: 15, role: null }),
      main,
    );
    alerts.handle(
      event(message({ type: "attention", role: "system" }), { seq: 16 }),
      main,
    );
    alerts.handle(
      event(message({ type: "attention", sessionId: "S-task" }), {
        seq: 17,
        sessionId: "S-task",
        taskId: "T-1",
      }),
      session({ id: "S-task", target: "task", taskId: "T-1" }),
    );
    alerts.handle(
      { ...event(message({ type: "attention" }), { seq: 18 }), kind: "delivery" },
      main,
    );
    alerts.handle(event(message({ type: "attention" }), { seq: 19, data: { logOnly: true } }), main);
    alerts.handle(
      event(message({ type: "attention" }), {
        seq: 20,
        sessionId: "S-other",
      }),
      main,
    );
    expect(delivered).toEqual([completion.id, attention.id]);
  });

  it("deduplicates replays and never backfills history or messages received while off", () => {
    const delivered: string[] = [];
    const alerts = new MessageAlerts((target) => delivered.push(target.message.id), 10);
    const main = session();
    const attention = message({ type: "attention" });
    alerts.handle(event(attention, { seq: 10 }), main);
    alerts.setEnabled(false);
    alerts.handle(event(attention, { seq: 11 }), main);
    alerts.setEnabled(true);
    alerts.handle(event(attention, { seq: 11 }), main);
    expect(delivered).toEqual([]);
    alerts.handle(event(attention, { seq: 12 }), main);
    expect(delivered).toEqual([]);
    const next = message({ type: "attention" });
    alerts.handle(event(next, { seq: 13 }), main);
    alerts.handle(event(next, { seq: 13 }), main);
    expect(delivered).toEqual([next.id]);
  });

  it("requires a Main session and keeps the initial cursor fixed", () => {
    const delivered: string[] = [];
    const alerts = new MessageAlerts((target) => delivered.push(target.message.id));
    alerts.setInitialCursor(10);
    alerts.setInitialCursor(100);
    alerts.setEnabled(true);
    alerts.handle(event(message({ type: "attention" }), { seq: 9 }), session());
    alerts.handle(event(message({ type: "attention" }), { seq: 10 }), session());
    alerts.handle(event(message({ type: "attention" }), { seq: 11 }), undefined);
    alerts.handle(
      event(message({ type: "attention" }), { seq: 12 }),
      session({ target: "task" }),
    );
    expect(delivered).toEqual([]);
    alerts.handle(event(message({ type: "attention" }), { seq: 13 }), session());
    expect(delivered).toHaveLength(1);
  });

  it("uses the server-provided session name when the session is not cached", () => {
    const delivered: Array<{ name: string; id: string }> = [];
    const alerts = new MessageAlerts((target) =>
      delivered.push({ name: target.sessionName, id: target.message.id }),
    );
    alerts.setEnabled(true);
    const attention = message({ type: "attention" });
    alerts.handle(
      event(attention, {
        seq: 11,
        data: { message: attention, sessionName: "Main from event" },
      }),
      undefined,
    );
    const taskMessage = message({ type: "attention", sessionId: "S-task" });
    alerts.handle(
      event(taskMessage, {
        seq: 12,
        sessionId: "S-task",
        data: { message: taskMessage, sessionName: "Task from event" },
      }),
      session({ id: "S-task", target: "task", taskId: "T-1" }),
    );
    expect(delivered).toEqual([
      { name: "Main from event", id: attention.id },
    ]);
  });

  it("builds readable labels, titles and public summaries", () => {
    expect(messageTypeLabel("normal")).toBeNull();
    expect(messageTypeLabel("completion")).toBe("Completed");
    expect(messageTypeLabel("attention")).toBe("Needs attention");
    const completion = message({ type: "completion", content: "line one\n\nline two" });
    expect(alertTitle(completion, "Main A")).toBe("PiDone · Completed · Main A");
    expect(alertSummary(completion.content)).toBe("line one line two");
    expect(alertSummary("x".repeat(200))).toHaveLength(181);
  });
});
