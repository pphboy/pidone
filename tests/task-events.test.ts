import { it, expect } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  applyMonitorEvent,
  applyPurgeEvent,
  applyRecycleEvent,
  applyTaskEvent,
  deliveryRefreshTaskId,
  mergeSnapshotElapsed,
  mergeTaskView,
  refreshTaskDeliveries,
  taskDeliveriesKey,
} from "../src/web/api.js";
import {
  buildLogRecords,
  resolveLogIdentity,
  taskLogPreview,
} from "../src/web/logs.js";
import {
  OVERSIZED_TEXT_LENGTH,
  type ChatSession,
  type Execution,
  type Message,
  type Snapshot,
  type Task,
  type TaskElapsed,
  type TaskEvent,
  type TaskView,
} from "../src/shared/contracts.js";
import { Store } from "../src/server/store.js";
import { MessageAlerts } from "../src/web/alerts.js";
import { useUI } from "../src/web/state.js";
import { taskFixture } from "./helpers.js";

function view(store: Store): TaskView {
  return {
    ...store.insertTask(taskFixture(store)),
    todos: [],
    checks: [],
    executions: [],
    events: [],
  };
}
function member(taskId: string): Execution {
  return {
    id: "W-live",
    taskId,
    sessionId: "S-task",
    name: "Frontend Developer",
    role: "worker",
    model: "fixture/model",
    thinkingLevel: "high",
    status: "running",
    assignment: "Build",
    result: null,
    createdAt: "2026-11-10T00:00:00.000Z",
    updatedAt: "2026-11-10T00:00:00.000Z",
  };
}
function event(
  taskId: string,
  seq: number,
  data: TaskEvent["data"],
): TaskEvent {
  return {
    taskId,
    seq,
    sessionId: null,
    actorId: null,
    role: null,
    model: null,
    kind: data.execution ? "agent" : "tool",
    summary: "event",
    data,
    createdAt: "2026-11-10T00:00:00.000Z",
  };
}

it("keeps hidden numeric notifications out of logs and caches while refreshing only their monitor query", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    task = view(store),
    worker = member(task.id);
  query.setQueryData(["task", task.id], { ...task, executions: [worker] });
  const invalidated: unknown[] = [];
  const original = query.invalidateQueries.bind(query);
  query.invalidateQueries = ((filters?: unknown) => {
    invalidated.push(filters);
    return original(filters as never);
  }) as typeof query.invalidateQueries;
  const numeric = {
    ...event(task.id, 30, {
      monitorChanged: true,
      hideFromLog: true,
      executionId: worker.id,
    }),
    kind: "agent" as const,
    actorId: worker.id,
  };
  expect(applyMonitorEvent(query, numeric)).toBe("monitor-only");
  expect(invalidated).toEqual([{ queryKey: ["task-monitor", task.id] }]);
  expect(
    query.getQueryData<TaskView>(["task", task.id])?.events,
  ).toEqual([]);

  invalidated.length = 0;
  expect(
    applyMonitorEvent(
      query,
      logEvent(task.id, 31, "bash", { phase: "start" }),
    ),
  ).toBe("monitor");
  expect(invalidated).toEqual([{ queryKey: ["task-monitor", task.id] }]);

  invalidated.length = 0;
  expect(
    applyMonitorEvent(query, {
      ...logEvent(task.id, 32, "check", {}),
      kind: "test",
    }),
  ).toBe("monitor");
  expect(
    applyMonitorEvent(
      query,
      logEvent(task.id, 33, "progress", { phase: "update" }),
    ),
  ).toBe("none");
  expect(invalidated).toHaveLength(1);
  query.clear();
  store.close();
});

it("updates cached home card members without a detail query, retaining completed members and task isolation", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    a = view(store),
    b = view(store);
  query.setQueryData(["task", a.id], a);
  query.setQueryData(["task", b.id], b);
  const worker = member(a.id),
    created = event(a.id, 10, { execution: worker });
  applyTaskEvent(query, created);
  expect(query.getQueryData<TaskView>(["task", a.id])?.executions).toEqual([
    worker,
  ]);
  const completed = {
    ...worker,
    name: "Frontend Updated",
    status: "completed" as const,
  };
  applyTaskEvent(query, event(a.id, 11, { execution: completed }));
  applyTaskEvent(query, created);
  expect(query.getQueryData<TaskView>(["task", a.id])?.executions).toEqual([
    completed,
  ]);
  expect(
    query.getQueryData<TaskView>(["task", a.id])?.executions[0]?.thinkingLevel,
  ).toBe("high");
  expect(query.getQueryData<TaskView>(["task", b.id])).toEqual(b);
  applyTaskEvent(query, event("unknown-task", 20, {}));
  expect(query.getQueryData(["task", "unknown-task"])).toBeUndefined();
  query.clear();
  store.close();
});

it("preserves SSE logs and newer membership against an older in-flight response and bounds the window", () => {
  const store = new Store(":memory:"),
    original = view(store),
    worker = member(original.id);
  const oldResponse = {
    ...original,
    executions: [worker],
    events: [event(original.id, 1, { execution: worker })],
  };
  const updated = {
    ...worker,
    status: "paused" as const,
    name: "Current worker",
  };
  const current = {
    ...oldResponse,
    executions: [updated],
    events: [
      ...oldResponse.events,
      event(original.id, 2, { execution: updated }),
      event(original.id, 3, {
        phase: "update",
        output: "still running output",
      }),
    ],
  };
  const merged = mergeTaskView(current, oldResponse);
  expect(merged.executions).toEqual([updated]);
  expect(merged.executions[0]?.thinkingLevel).toBe("high");
  expect(merged.events.map((e) => e.seq)).toEqual([1, 2, 3]);
  const many = {
    ...merged,
    events: Array.from({ length: 600 }, (_, i) =>
      event(original.id, i + 4, { phase: "update", output: String(i) }),
    ),
  };
  const bounded = mergeTaskView(merged, many);
  expect(bounded.events).toHaveLength(500);
  expect(bounded.events.at(-1)?.seq).toBe(603);
  expect(bounded.executions).toEqual([updated]);
  store.close();
});

function taskEvent(task: TaskView, seq: number, patch: Record<string, unknown> = {}): TaskEvent {
  return {
    ...event(task.id, seq, { task: { ...task, ...patch } }),
    kind: "task",
    summary: "标签已更新",
  };
}

it("keeps newer tags against older responses, legacy replays and other tasks", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    a = view(store),
    b = view(store);
  a.tags = [];
  b.tags = [];
  query.setQueryData(["task", a.id], a);
  query.setQueryData(["task", b.id], b);
  const tagged = { ...a, tags: ["聊天", "修复"] };
  applyTaskEvent(query, taskEvent(tagged, 10));
  let current = query.getQueryData<TaskView>(["task", a.id])!;
  expect(current.tags).toEqual(["聊天", "修复"]);

  // A request that read the old tags before this event must not erase them.
  const stale = {
    ...a,
    tags: ["旧标签"],
    events: [event(a.id, 1, { output: "older read" })],
  };
  const merged = mergeTaskView(current, stale);
  expect(merged.tags).toEqual(["聊天", "修复"]);
  expect(merged.events.map((row) => row.seq)).toEqual([1, 10]);
  query.setQueryData(["task", a.id], merged);

  // Legacy task events omit the field entirely; actual new fields still apply.
  const { tags: _omitted, ...legacyTask } = { ...tagged, title: "Legacy update" };
  applyTaskEvent(query, {
    ...event(a.id, 11, { task: legacyTask }),
    kind: "task",
    summary: "历史任务事件",
  });
  current = query.getQueryData<TaskView>(["task", a.id])!;
  expect(current.tags).toEqual(["聊天", "修复"]);
  expect(current.title).toBe("Legacy update");

  // A legacy query response without the field also keeps the last known tags.
  const { tags: _missing, ...legacyResponse } = a;
  expect(mergeTaskView(current, legacyResponse as TaskView).tags).toEqual([
    "聊天",
    "修复",
  ]);

  // Even without a tag event inside the bounded log window, a response whose
  // last event is older than the cache cannot roll the known tags back.
  const currentWithoutTagEvent = {
    ...current,
    events: [event(a.id, 500, { phase: "update", output: "newer" })],
  };
  const olderWithoutTagEvent = {
    ...a,
    tags: ["旧标签"],
    events: [event(a.id, 499, { phase: "update", output: "older" })],
  };
  expect(
    mergeTaskView(currentWithoutTagEvent, olderWithoutTagEvent).tags,
  ).toEqual(["聊天", "修复"]);

  // A tag event for another task cannot change this task's labels.
  applyTaskEvent(query, taskEvent({ ...b, tags: ["其他"] }, 20));
  expect(query.getQueryData<TaskView>(["task", a.id])?.tags).toEqual([
    "聊天",
    "修复",
  ]);
  expect(query.getQueryData<TaskView>(["task", b.id])?.tags).toEqual(["其他"]);
  query.clear();
  store.close();
});

it("keeps the latest execution action, phase and reminders unchanged when only tags change", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    task = view(store),
    worker = member(task.id);
  task.tags = ["旧"];
  task.executions = [worker];
  task.events = [
    logEvent(
      task.id,
      1,
      "$ npm test",
      { activityId: "cmd-1", phase: "start" },
      worker.id,
    ),
  ];
  const preview = taskLogPreview(task);
  query.setQueryData(["task", task.id], task);
  const tagEvent = {
    ...taskEvent({ ...task, tags: ["新"] }, 2, { hideFromLog: true }),
  };
  applyTaskEvent(query, tagEvent);
  const current = query.getQueryData<TaskView>(["task", task.id])!;
  expect(current.tags).toEqual(["新"]);
  expect(current.phase).toBe(task.phase);
  expect(taskLogPreview(current)).toEqual(preview);
  expect(applyMonitorEvent(query, tagEvent)).toBe("none");
  const delivered: unknown[] = [];
  const alerts = new MessageAlerts((target) => delivered.push(target), 0);
  alerts.setEnabled(true);
  alerts.handle(tagEvent, undefined);
  expect(delivered).toEqual([]);
  query.clear();
  store.close();
});

it("reads legacy execution events without a level alongside explicit off records", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    task = view(store);
  query.setQueryData(["task", task.id], task);
  const { thinkingLevel: _unrecorded, ...legacy } = member(task.id);
  applyTaskEvent(query, event(task.id, 1, { execution: legacy }));
  const current = { ...member(task.id), id: "W-off", thinkingLevel: "off" as const };
  applyTaskEvent(query, event(task.id, 2, { execution: current }));
  const executions = query.getQueryData<TaskView>(["task", task.id])!.executions;
  expect(executions).toHaveLength(2);
  expect(executions.find((execution) => execution.id === legacy.id)?.thinkingLevel).toBeUndefined();
  expect(executions.find((execution) => execution.id === current.id)?.thinkingLevel).toBe("off");
  query.clear();
  store.close();
});

function logEvent(
  taskId: string,
  seq: number,
  summary: string,
  data: TaskEvent["data"],
  actorId: string | null = null,
): TaskEvent {
  return {
    taskId,
    seq,
    sessionId: null,
    actorId,
    role: actorId ? "worker" : null,
    model: actorId ? "fixture/model" : null,
    kind: "tool",
    summary,
    data,
    createdAt: `2026-11-10T00:00:${String(seq).padStart(2, "0")}.000Z`,
  };
}

function messageEvent(
  taskId: string,
  seq: number,
  activityId: string,
  output: string,
  actorId: string | null,
  streaming = false,
): TaskEvent {
  return {
    ...logEvent(taskId, seq, "公开消息", {
      activityId,
      phase: "update",
      output,
      logOnly: true,
      ...(streaming ? { messageStreaming: true } : {}),
    }, actorId),
    kind: "message",
  };
}

function settledEvent(
  taskId: string,
  seq: number,
  activityId: string,
  messageSettled: "narration" | "public",
  textLength: number,
  oversized: boolean,
  actorId: string | null,
): TaskEvent {
  return {
    ...logEvent(taskId, seq, "公开消息", {
      activityId,
      phase: "settled",
      hideFromLog: true,
      messageSettled,
      textLength,
      oversized,
    }, actorId),
    kind: "message",
  };
}

it("merges streamed body fragments into one record and settles it in place", () => {
  const store = new Store(":memory:"),
    task = view(store),
    worker = member(task.id);
  task.status = "running";
  task.executions = [worker];
  const first = messageEvent(task.id, 1, "msg-live", "First.", worker.id, true);
  task.events = [first];

  let records = buildLogRecords(task);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    key: "msg-live",
    firstSeq: 1,
    seq: 1,
    form: "message",
    pending: true,
    text: "First.",
    identity: { kind: "agent", name: "Frontend Developer", seed: worker.id },
  });
  expect(records[0]!.createdAt).toBe(first.createdAt);
  expect(taskLogPreview(task).at(-1)).toMatchObject({
    key: "msg-live",
    action: "输出中",
    form: "message",
    pending: true,
    createdAt: first.createdAt,
  });

  task.events.push(
    messageEvent(task.id, 2, "msg-live", " Second.", worker.id, true),
  );
  records = buildLogRecords(task);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    key: "msg-live",
    firstSeq: 1,
    seq: 2,
    text: "First. Second.",
    createdAt: first.createdAt,
    pending: true,
  });

  task.events.push(
    settledEvent(task.id, 3, "msg-live", "public", "First. Second.".length, false, worker.id),
  );
  records = buildLogRecords(task);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    key: "msg-live",
    firstSeq: 1,
    seq: 2,
    form: "message",
    settled: "public",
    pending: false,
    oversized: false,
    textLength: "First. Second.".length,
    createdAt: first.createdAt,
  });
  // The hidden fact updates the record without becoming the visible event.
  expect(records[0]!.event.seq).toBe(2);
  expect(taskLogPreview(task)).toEqual([
    expect.objectContaining({
      key: "msg-live",
      action: "公开消息",
      form: "message",
      settled: "public",
      pending: false,
      createdAt: first.createdAt,
    }),
  ]);
  store.close();
});

it("collapses a 198-fragment window into one record per body", () => {
  const store = new Store(":memory:"),
    task = view(store),
    worker = member(task.id);
  task.status = "running";
  task.executions = [worker];
  task.events = Array.from({ length: 198 }, (_, index) =>
    messageEvent(
      task.id,
      index + 1,
      `msg-${Math.floor(index / 22)}`,
      `fragment-${index} `,
      worker.id,
    ),
  );
  task.events.push(
    logEvent(task.id, 199, "$ summary", {
      activityId: "cmd-final",
      phase: "start",
    }, worker.id),
  );

  const records = buildLogRecords(task);
  // Nine bodies (22 fragments each) plus the following tool step.
  expect(records).toHaveLength(10);
  expect(records.slice(0, 9).map((record) => record.key)).toEqual(
    Array.from({ length: 9 }, (_, index) => `msg-${index}`),
  );
  expect(records[0]).toMatchObject({
    firstSeq: 1,
    seq: 22,
    form: "message",
    createdAt: task.events[0]!.createdAt,
  });
  expect(records[0]!.text).toContain("fragment-0 ");
  expect(records[0]!.text).toContain("fragment-21 ");
  expect(records[8]).toMatchObject({ firstSeq: 177, seq: 198 });
  expect(records[9]).toMatchObject({ key: "cmd-final", form: "step" });
  store.close();
});

it("attaches narration to the following same-actor tool and keeps closing text public", () => {
  const store = new Store(":memory:"),
    task = view(store),
    worker = member(task.id),
    other = { ...worker, id: "W-other", name: "Backend Developer" };
  task.status = "running";
  task.executions = [worker, other];
  const toolStart = logEvent(task.id, 6, "$ npm test", {
    activityId: "cmd-1",
    phase: "start",
    toolName: "bash",
  }, worker.id);
  task.events = [
    messageEvent(task.id, 1, "msg-a", "Check first.", worker.id),
    settledEvent(task.id, 2, "msg-a", "narration", "Check first.".length, false, worker.id),
    messageEvent(task.id, 3, "msg-b", "Then edit.", worker.id),
    settledEvent(task.id, 4, "msg-b", "narration", "Then edit.".length, false, worker.id),
    // A different actor's step is not the narration's destination.
    logEvent(task.id, 5, "$ other", {
      activityId: "cmd-other",
      phase: "start",
    }, other.id),
    toolStart,
    logEvent(task.id, 7, "命令输出", {
      activityId: "cmd-1",
      phase: "update",
      output: "line one\n",
    }, worker.id),
    logEvent(task.id, 8, "命令退出 0", {
      activityId: "cmd-1",
      phase: "end",
      streamed: true,
      output: "line one\nline two",
    }, worker.id),
    messageEvent(task.id, 9, "msg-close", "Done.", worker.id),
    settledEvent(task.id, 10, "msg-close", "public", "Done.".length, false, worker.id),
  ];

  const records = buildLogRecords(task);
  expect(records.map((record) => record.key)).toEqual([
    "cmd-other",
    "cmd-1",
    "msg-close",
  ]);
  const otherStep = records[0]!,
    step = records[1]!,
    closing = records[2]!;
  expect(otherStep.note).toBeUndefined();
  expect(step).toMatchObject({
    key: "cmd-1",
    firstSeq: 6,
    seq: 8,
    form: "step",
    summary: "$ npm test",
    status: "命令退出 0",
    output: "line one\n",
    error: false,
    createdAt: toolStart.createdAt,
  });
  expect(step.event.data.phase).toBe("end");
  expect(step.note).toEqual({
    key: "msg-a",
    text: "Check first.\n\nThen edit.",
    oversized: false,
    textLength: "Check first.".length + "Then edit.".length,
    createdAt: task.events[0]!.createdAt,
  });
  expect(closing).toMatchObject({
    key: "msg-close",
    form: "message",
    settled: "public",
    pending: false,
    text: "Done.",
  });
  expect(records.some((record) => record.key.startsWith("msg-a") || record.key === "msg-b")).toBe(false);
  // The command and its output remain readable on the step itself.
  expect(step.summary).not.toBe("公开消息");
  expect(step.output).toBe("line one\n");
  expect(taskLogPreview(task).at(-1)).toMatchObject({
    key: "msg-close",
    action: "公开消息",
    settled: "public",
  });
  store.close();
});

it("only attaches narration to a later tool by the same actor and otherwise keeps it independent", () => {
  const store = new Store(":memory:"),
    task = view(store),
    worker = member(task.id),
    other = { ...worker, id: "W-other", name: "Backend Developer" };
  task.status = "running";
  task.executions = [worker, other];
  const note = messageEvent(task.id, 1, "msg-note", "I will inspect.", worker.id);
  task.events = [
    note,
    settledEvent(task.id, 2, "msg-note", "narration", "I will inspect.".length, false, worker.id),
  ];

  let records = buildLogRecords(task);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    key: "msg-note",
    form: "narration",
    settled: "narration",
    pending: false,
    text: "I will inspect.",
  });
  expect(records[0]!.note).toBeUndefined();
  expect(taskLogPreview(task).at(-1)).toMatchObject({
    key: "msg-note",
    action: "说明",
    form: "narration",
  });
  expect(taskLogPreview(task).at(-1)?.action).not.toBe("公开消息");
  expect(taskLogPreview(task, "en").at(-1)?.action).toBe("Note");

  task.events.push(
    logEvent(task.id, 3, "$ other", { activityId: "cmd-other", phase: "start" }, other.id),
  );
  records = buildLogRecords(task);
  expect(records.map((record) => record.key)).toEqual(["msg-note", "cmd-other"]);
  expect(records[0]!.form).toBe("narration");
  expect(records[1]!.note).toBeUndefined();

  task.events.push(
    logEvent(task.id, 4, "$ target", { activityId: "cmd-target", phase: "start" }, worker.id),
  );
  records = buildLogRecords(task);
  expect(records.map((record) => record.key)).toEqual(["cmd-other", "cmd-target"]);
  expect(records[0]!.note).toBeUndefined();
  expect(records[1]!.note).toMatchObject({
    key: "msg-note",
    text: "I will inspect.",
    oversized: false,
    textLength: "I will inspect.".length,
    createdAt: note.createdAt,
  });
  store.close();
});

it("keeps legacy bodies public and presents only settled oversized facts", () => {
  const store = new Store(":memory:"),
    task = view(store),
    worker = member(task.id);
  task.status = "completed";
  task.executions = [worker];
  const huge = "x".repeat(OVERSIZED_TEXT_LENGTH);
  task.events = [
    messageEvent(task.id, 1, "msg-old", "Old ", worker.id),
    messageEvent(task.id, 2, "msg-old", "history.", worker.id),
    messageEvent(task.id, 3, "msg-huge", huge, worker.id),
  ];

  let records = buildLogRecords(task);
  expect(records.map((record) => record.key)).toEqual(["msg-old", "msg-huge"]);
  expect(records[0]).toMatchObject({
    form: "message",
    text: "Old history.",
    pending: false,
  });
  expect(records[0]!.oversized).toBeUndefined();
  expect(records[0]!.textLength).toBeUndefined();
  expect(records[0]!.settled).toBeUndefined();
  // Length alone is not a fact: only the server's settled event can flag it.
  expect(records[1]!.oversized).toBeUndefined();
  expect(taskLogPreview(task).map((entry) => entry.action)).toEqual([
    "公开消息",
    "公开消息",
  ]);
  // History has no streaming marker even if its Task is still running, so it
  // is not presented as a neutral body that is still being written.
  task.status = "running";
  expect(buildLogRecords(task).at(-1)).toMatchObject({
    key: "msg-huge",
    pending: false,
  });
  task.status = "completed";

  task.events.push(
    messageEvent(task.id, 4, "msg-at", "At threshold.", worker.id),
    settledEvent(task.id, 5, "msg-at", "public", OVERSIZED_TEXT_LENGTH, false, worker.id),
    messageEvent(task.id, 6, "msg-over", "Over threshold.", worker.id),
    settledEvent(task.id, 7, "msg-over", "public", OVERSIZED_TEXT_LENGTH + 1, true, worker.id),
  );
  records = buildLogRecords(task);
  expect(records.find((record) => record.key === "msg-at")).toMatchObject({
    settled: "public",
    oversized: false,
    textLength: OVERSIZED_TEXT_LENGTH,
  });
  expect(records.find((record) => record.key === "msg-over")).toMatchObject({
    settled: "public",
    oversized: true,
    textLength: OVERSIZED_TEXT_LENGTH + 1,
  });
  expect(taskLogPreview(task).find((entry) => entry.key === "msg-over")).toMatchObject({
    action: "公开消息",
    settled: "public",
  });
  store.close();
});

it("filters merged records like the team log and previews the same records for the card", () => {
  const store = new Store(":memory:"),
    task = view(store),
    worker = member(task.id),
    other = { ...worker, id: "W-other", name: "Backend Developer" };
  task.status = "running";
  task.executions = [worker, other];
  task.events = [
    { ...event(task.id, 1, {}), kind: "system", summary: "Runtime ready" },
    { ...event(task.id, 2, { task }), kind: "task", summary: "标签已更新" },
    { ...event(task.id, 3, { execution: worker }), kind: "agent", summary: "成员状态" },
    { ...event(task.id, 4, { message: { role: "user", content: "private" } as Message }), kind: "message", summary: "用户消息" },
    logEvent(task.id, 5, "private", {
      activityId: "hidden",
      phase: "update",
      output: "hidden output",
      hideFromLog: true,
    }, worker.id),
    messageEvent(task.id, 6, "msg-a", "A ", worker.id),
    messageEvent(task.id, 7, "msg-a", "text", worker.id),
    settledEvent(task.id, 8, "msg-a", "public", "A text".length, false, worker.id),
    logEvent(task.id, 9, "$ npm run a", { activityId: "cmd-a", phase: "start" }, worker.id),
    messageEvent(task.id, 10, "msg-b", "B text", other.id),
    logEvent(task.id, 11, "$ npm run b", { activityId: "cmd-b", phase: "start" }, other.id),
  ];

  // The details log keeps the task/membership/user records it showed before;
  // only the card preview hides them.
  const all = buildLogRecords(task);
  expect(all.map((record) => record.key)).toEqual([
    "seq-1",
    "seq-2",
    "seq-3",
    "seq-4",
    "msg-a",
    "cmd-a",
    "msg-b",
    "cmd-b",
  ]);
  expect(all.some((record) => record.key === "hidden")).toBe(false);
  expect(all.find((record) => record.key === "msg-a")).toMatchObject({
    text: "A text",
    firstSeq: 6,
    seq: 7,
    createdAt: task.events[5]!.createdAt,
  });
  expect(all.find((record) => record.key === "msg-a")).not.toMatchObject({ pending: true });

  expect(buildLogRecords(task, { filter: worker.id }).map((record) => record.key)).toEqual([
    "msg-a",
    "cmd-a",
  ]);
  expect(buildLogRecords(task, { filter: "runtime", team: true }).map((record) => record.key)).toEqual(["seq-1", "seq-2", "seq-3"]);
  expect(buildLogRecords(task, { filter: "runtime", team: false })).toEqual([]);

  const preview = taskLogPreview(task);
  // The card is one line of execution content: metadata, membership and user
  // records stay out, exactly as before the merge.
  expect(preview.map((entry) => entry.key)).toEqual([
    "seq-1",
    "msg-a",
    "cmd-a",
    "msg-b",
    "cmd-b",
  ]);
  const previewRecords = new Map(
    buildLogRecords(task, { preview: true }).map((record) => [record.key, record]),
  );
  expect(preview).toHaveLength(previewRecords.size);
  for (const entry of preview) {
    const record = previewRecords.get(entry.key)!;
    expect(record).toBeDefined();
    expect(entry).toMatchObject({
      key: record.key,
      identity: record.identity,
      createdAt: record.createdAt,
      form: record.form,
      settled: record.settled,
      pending: record.pending,
    });
  }
  expect(preview.find((entry) => entry.key === "msg-a")).toMatchObject({
    action: "公开消息",
    form: "message",
    settled: "public",
  });
  expect(preview.find((entry) => entry.key === "cmd-a")).toMatchObject({
    action: "$ npm run a",
    form: "step",
  });
  store.close();
});

it("keeps a step action while streaming output and uses the final output only before it streamed", () => {
  const store = new Store(":memory:"),
    task = view(store),
    worker = member(task.id);
  task.status = "completed";
  task.executions = [worker];
  task.events = [
    logEvent(task.id, 1, "$ build", { activityId: "cmd-ok", phase: "start" }, worker.id),
    logEvent(task.id, 2, "命令输出", {
      activityId: "cmd-ok",
      phase: "update",
      output: "one\n",
    }, worker.id),
    logEvent(task.id, 3, "命令退出 0", {
      activityId: "cmd-ok",
      phase: "end",
      streamed: true,
      output: "one\ntwo",
    }, worker.id),
    logEvent(task.id, 4, "$ check", { activityId: "cmd-fail", phase: "start" }, worker.id),
    {
      ...logEvent(task.id, 5, "命令退出 1", {
        activityId: "cmd-fail",
        phase: "end",
        streamed: false,
        output: "failure",
      }, worker.id),
      kind: "error",
    },
  ];

  const records = buildLogRecords(task);
  expect(records[0]).toMatchObject({
    key: "cmd-ok",
    summary: "$ build",
    status: "命令退出 0",
    output: "one\n",
    error: false,
    kind: "tool",
  });
  expect(records[0]!.event.data.phase).toBe("end");
  expect(records[1]).toMatchObject({
    key: "cmd-fail",
    summary: "$ check",
    status: "命令退出 1",
    output: "failure",
    error: true,
    kind: "error",
  });
  store.close();
});

it("keeps the end result as status when the step start left the window", () => {
  const store = new Store(":memory:"),
    task = view(store),
    worker = member(task.id);
  task.status = "completed";
  task.executions = [worker];
  // The bounded window can trim the start event; the newest available action
  // becomes the summary and the end result remains the status.
  task.events = [
    logEvent(task.id, 1, "命令输出", {
      activityId: "cmd-mid",
      phase: "update",
      output: "one\n",
    }, worker.id),
    logEvent(task.id, 2, "命令退出 0", {
      activityId: "cmd-mid",
      phase: "end",
      streamed: true,
      output: "one\ntwo",
    }, worker.id),
    logEvent(task.id, 3, "$ later", {
      activityId: "cmd-later",
      phase: "start",
    }, worker.id),
  ];
  let records = buildLogRecords(task);
  expect(records[0]).toMatchObject({
    key: "cmd-mid",
    firstSeq: 1,
    seq: 2,
    summary: "命令退出 0",
    status: "命令退出 0",
    output: "one\n",
  });
  expect(records[1]).toMatchObject({ key: "cmd-later", summary: "$ later" });
  expect(records[1]!.status).toBeUndefined();

  // An end-only activity still carries both its fallback summary and result.
  task.events = [
    logEvent(task.id, 4, "命令退出 1", {
      activityId: "cmd-orphan",
      phase: "end",
      streamed: false,
      output: "failure",
    }, worker.id),
  ];
  records = buildLogRecords(task);
  expect(records[0]).toMatchObject({
    key: "cmd-orphan",
    summary: "命令退出 1",
    status: "命令退出 1",
    output: "failure",
  });
  store.close();
});

it("derives one live preview per activity without replaying final output or leaking hidden and foreign events", () => {
  const store = new Store(":memory:"),
    task = view(store),
    other = view(store),
    worker = member(task.id);
  task.executions = [worker];
  task.events = [
    logEvent(task.id, 1, "$ node live.js", {
      activityId: "cmd-live",
      phase: "start",
    }, worker.id),
    logEvent(task.id, 2, "命令输出", {
      activityId: "cmd-live",
      phase: "update",
      output: "live-first\n",
    }, worker.id),
    logEvent(task.id, 3, "命令输出", {
      activityId: "cmd-live",
      phase: "update",
      output: "live-second\n",
    }, worker.id),
    logEvent(task.id, 4, "命令退出 0", {
      activityId: "cmd-live",
      phase: "end",
      streamed: true,
      output: "live-first\nlive-second",
    }, worker.id),
    logEvent(task.id, 5, "private", {
      activityId: "hidden",
      phase: "update",
      output: "不应出现在预览",
      hideFromLog: true,
    }, worker.id),
    logEvent(task.id, 6, "用户消息", {
      message: { role: "user", content: "普通聊天" } as Message,
    }),
  ];
  const entries = taskLogPreview(task);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    key: "cmd-live",
    text: "live-second",
    identity: { kind: "agent", name: "Frontend Developer", seed: worker.id },
  });
  expect(entries[0]!.text.match(/live-second/g)).toHaveLength(1);
  expect(taskLogPreview(other)).toEqual([]);

  task.events.push(
    logEvent(task.id, 7, "委派 Frontend Developer", {
      activityId: "delegate",
      phase: "start",
    }, worker.id),
  );
  expect(taskLogPreview(task).map((entry) => entry.key)).toEqual([
    "cmd-live",
    "delegate",
  ]);
  store.close();
});

it("resolves log identities from actual executions and keeps runtime or unknown actors explicit", () => {
  const store = new Store(":memory:"),
    task = view(store),
    worker = member(task.id);
  task.executions = [worker];
  expect(
    resolveLogIdentity(task, logEvent(task.id, 1, "动作", {}, worker.id)),
  ).toEqual({ kind: "agent", name: "Frontend Developer", seed: worker.id });
  expect(
    resolveLogIdentity(task, logEvent(task.id, 2, "Task 状态", {})),
  ).toEqual({ kind: "runtime", name: "Runtime" });
  expect(
    resolveLogIdentity(task, logEvent(task.id, 3, "历史", {}, "W-missing")),
  ).toEqual({ kind: "unknown", name: "未知执行者 · W-missing" });
  expect(
    resolveLogIdentity(
      task,
      logEvent(task.id, 4, "历史消息", {
        message: { role: "assistant" } as Message,
      }),
    ),
  ).toEqual({ kind: "unknown", name: "未知执行者" });
  expect(
    resolveLogIdentity(
      task,
      logEvent(task.id, 5, "聊天", {
        message: { role: "user" } as Message,
      }),
    ),
  ).toEqual({ kind: "user", name: "用户" });
  store.close();
});

const runningElapsed = (
  revision: number,
  accumulatedMs = 0,
  runningSince = "2026-11-10T00:00:00.000Z",
): TaskElapsed => ({
  state: "recorded",
  revision,
  accumulatedMs,
  runningSince,
});
const stoppedElapsed = (revision: number, accumulatedMs: number): TaskElapsed => ({
  state: "recorded",
  revision,
  accumulatedMs,
  runningSince: null,
});

it("keeps newer elapsed facts over older detail reads, replays and legacy events", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    task = view(store);
  task.elapsed = runningElapsed(3, 10_000);
  query.setQueryData(["task", task.id], task);
  const settled = stoppedElapsed(4, 65_000),
    resumed = runningElapsed(5, 65_000, "2026-11-10T00:02:00.000Z");

  applyTaskEvent(query, taskEvent({ ...task, elapsed: settled }, 10));
  let current = query.getQueryData<TaskView>(["task", task.id])!;
  expect(current.elapsed).toEqual(settled);

  // A detail read that started before the stop must not restore the anchor.
  const stale = { ...task, events: [event(task.id, 1, { output: "old read" })] };
  current = mergeTaskView(current, stale);
  expect(current.elapsed).toEqual(settled);
  expect(current.events.map((row) => row.seq)).toEqual([1, 10]);
  query.setQueryData(["task", task.id], current);

  // Legacy events omit elapsed, and a replayed running fact has an older revision.
  const { elapsed: _legacyOmitted, ...legacyTask } = { ...task, title: "Legacy update" };
  applyTaskEvent(query, {
    ...event(task.id, 11, { task: legacyTask }),
    kind: "task",
    summary: "历史任务事件",
  });
  current = query.getQueryData<TaskView>(["task", task.id])!;
  expect(current.title).toBe("Legacy update");
  applyTaskEvent(query, taskEvent({ ...task, elapsed: runningElapsed(3, 10_000) }, 12));
  current = query.getQueryData<TaskView>(["task", task.id])!;
  expect(current.elapsed).toEqual(settled);

  // A real resume starts the next interval from the settled total.
  applyTaskEvent(query, taskEvent({ ...task, elapsed: resumed }, 13));
  current = query.getQueryData<TaskView>(["task", task.id])!;
  expect(current.elapsed).toEqual(resumed);
  expect(
    mergeTaskView(current, {
      ...task,
      elapsed: stoppedElapsed(4, 65_000),
      events: [event(task.id, 9, {})],
    }).elapsed,
  ).toEqual(resumed);
  query.clear();
  store.close();
});

it("does not restore an obsolete review after a newer delivery decision", () => {
  const store = new Store(":memory:"), query = new QueryClient(), task = view(store);
  const review = { revision: 2, phase: "pending_review" as const, submittedAt: task.createdAt, summary: "Checked", evidenceCount: 3 };
  const waiting = { ...task, status: "pending_review" as const, deliverySummary: review };
  const approved = { ...waiting, status: "running" as const, phase: "Applying",
    deliverySummary: { ...review, phase: "authorized" as const } };
  query.setQueryData(["task", task.id], waiting);
  applyTaskEvent(query, taskEvent(approved, 7));
  applyTaskEvent(query, taskEvent(waiting, 6));
  const current = query.getQueryData<TaskView>(["task", task.id])!;
  expect(current).toMatchObject({ status: "running", deliverySummary: { revision: 2, phase: "authorized" } });
  expect(mergeTaskView(current, { ...waiting, events: [taskEvent(waiting, 6)] })).toMatchObject({
    status: "running", phase: "Applying", deliverySummary: { phase: "authorized" },
  });
  const snapshot = (row: Task, lastSeq: number, pendingMainActionIds: string[]): Snapshot => ({
    hasPendingMainActions: !!pendingMainActionIds.length,
    project: "fixture", sessions: [], busySessionIds: [], tasks: [row], lastSeq, pendingMainActionIds,
  });
  const newer = snapshot(approved, 7, []);
  expect(mergeSnapshotElapsed(newer, snapshot(waiting, 6, ["msg-review"]))).toEqual(newer);
  query.clear();
  store.close();
});

it("refreshes only the matching review list and version facts, including a stopped preview or settled conversation", async () => {
  const store = new Store(":memory:"), query = new QueryClient(), task = view(store);
  const taskId = task.id, sessionId = "S-lead";
  const sessions = [{ id: sessionId, target: "task", taskId } as ChatSession];
  const system = { ...taskEvent(task, 1), taskId: null, kind: "system" as const, sessionId, data: {} };
  expect(deliveryRefreshTaskId(system, sessions)).toBe(taskId);
  expect(deliveryRefreshTaskId({ ...system, sessionId: "S-main" }, sessions)).toBeUndefined();
  expect(deliveryRefreshTaskId({ ...system, taskId, data: { preview: { deliveryRevision: 2 } } })).toBe(taskId);
  expect(deliveryRefreshTaskId({ ...system, taskId, data: { teamChanged: true } }, sessions)).toBeUndefined();
  expect(deliveryRefreshTaskId({ ...system, taskId, data: { monitorChanged: true } }, sessions)).toBeUndefined();
  expect(deliveryRefreshTaskId(taskEvent({ ...task, deliverySummary: null }, 2))).toBe(taskId);
  const list = taskDeliveriesKey(taskId), detail = [...list, 2], foreign = [...taskDeliveriesKey("T-other"), 3];
  query.setQueryData(list, { currentRevision: 2 });
  query.setQueryData(detail, { current: true });
  query.setQueryData(foreign, { current: true });
  await refreshTaskDeliveries(query, taskId);
  expect(query.getQueryState(list)?.isInvalidated).toBe(true);
  expect(query.getQueryState(detail)?.isInvalidated).toBe(true);
  expect(query.getQueryState(foreign)?.isInvalidated).toBe(false);
  query.clear();
  store.close();
});

it("clears an exact review locator on ordinary task selection without changing the current chat", () => {
  const ui = useUI.getState();
  const original = { view: ui.view, split: ui.split, sessionId: ui.sessionId, selectedTask: ui.selectedTask, reviewEntry: ui.reviewEntry };
  try {
    const destination = { taskId: "T-exact", revision: 2 };
    ui.set({ selectedTask: destination.taskId, reviewEntry: destination });
    expect(useUI.getState()).toMatchObject({ reviewEntry: destination, sessionId: original.sessionId, view: original.view, split: original.split });
    ui.set({ selectedTask: destination.taskId });
    expect(useUI.getState().reviewEntry).toBeNull();
  } finally { ui.set(original); }
});

it("applies an elapsed event that arrived before the first detail response", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    task = view(store),
    other = view(store);
  // The first detail read is still in flight, so the event has no cache to update.
  applyTaskEvent(query, taskEvent({ ...task, elapsed: stoppedElapsed(2, 3_000) }, 5));
  expect(query.getQueryData(["task", task.id])).toBeUndefined();
  const stale = {
    ...task,
    elapsed: runningElapsed(1),
    events: [event(task.id, 4, { output: "late read" })],
  };
  const merged = mergeTaskView(undefined, stale, [], [], query);
  expect(merged.elapsed).toEqual(stoppedElapsed(2, 3_000));
  expect(mergeTaskView(undefined, stale, [], [], new QueryClient())).toBe(stale);
  expect(merged.events).toEqual(stale.events);
  // Another task's first read has no timing fact to inherit.
  expect(mergeTaskView(undefined, other)).toBe(other);
  query.clear();
  store.close();
});

it("keeps snapshot and detail task facts on the same elapsed revision", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    task = view(store),
    snapshot = (next: Task): Snapshot => ({
      hasPendingMainActions: false,
      pendingMainActionIds: [],
      project: "fixture",
      sessions: [],
      tasks: [next],
      busySessionIds: [],
      lastSeq: 1,
    });
  task.elapsed = runningElapsed(1, 2_000);
  query.setQueryData(["task", task.id], task);
  applyTaskEvent(query, taskEvent({ ...task, elapsed: stoppedElapsed(2, 7_000) }, 10));

  // A snapshot read taken before the stop cannot roll the detail fact back.
  const older = snapshot({ ...task, elapsed: runningElapsed(1, 2_000) }),
    merged = mergeSnapshotElapsed(undefined, older, query);
  expect(merged.tasks[0]?.elapsed).toEqual(stoppedElapsed(2, 7_000));
  expect(merged).not.toBe(older);
  expect(merged.tasks[0]).not.toBe(older.tasks[0]);

  // A newer server snapshot wins, then an older replay cannot undo it.
  const resumed = runningElapsed(3, 7_000, "2026-11-10T00:03:00.000Z"),
    advanced = mergeSnapshotElapsed(
      merged,
      snapshot({ ...task, elapsed: resumed }),
    );
  expect(advanced.tasks[0]?.elapsed).toEqual(resumed);
  const replayed = mergeSnapshotElapsed(
    advanced,
    snapshot({ ...task, elapsed: stoppedElapsed(2, 7_000) }),
  );
  expect(replayed.tasks[0]?.elapsed).toEqual(resumed);

  // A deep-equal snapshot response keeps the previous identity, so a checkpoint
  // that moved the base and anchor together does not re-render the board.
  expect(
    mergeSnapshotElapsed(
      advanced,
      snapshot({ ...task, elapsed: runningElapsed(3, 7_000, "2026-11-10T00:03:00.000Z") }),
    ),
  ).toBe(advanced);

  // A legacy response without the field keeps the last known timing fact.
  const { elapsed: _omitted, ...legacyTask } = task;
  expect(
    mergeSnapshotElapsed(replayed, snapshot(legacyTask)).tasks[0]?.elapsed,
  ).toEqual(resumed);

  // Untouched tasks keep the incoming snapshot identity.
  const fresh = snapshot(view(store));
  expect(mergeSnapshotElapsed(undefined, fresh)).toBe(fresh);
  query.clear();
  store.close();
});

it("applies elapsed task facts without starting another task request", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    task = view(store);
  task.elapsed = runningElapsed(1);
  query.setQueryData(["task", task.id], task);
  const invalidated: unknown[] = [];
  const original = query.invalidateQueries.bind(query);
  query.invalidateQueries = ((filters?: unknown) => {
    invalidated.push(filters);
    return original(filters as never);
  }) as typeof query.invalidateQueries;
  applyTaskEvent(query, taskEvent({ ...task, elapsed: stoppedElapsed(2, 1_000) }, 10));
  expect(invalidated).toEqual([]);
  query.clear();
  store.close();
});

it("keeps recycle membership against legacy events and older responses", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    task = view(store);
  task.deletedAt = null;
  query.setQueryData(["task", task.id], task);
  const deletedAt = "2026-11-13T00:00:00.000Z",
    deleted = { ...task, deletedAt };
  applyTaskEvent(query, taskEvent(deleted, 10));
  expect(query.getQueryData<TaskView>(["task", task.id])?.deletedAt).toBe(deletedAt);

  // A legacy task event omits the field; it must not clear a newer delete fact.
  const { deletedAt: _omitted, ...legacy } = { ...deleted, title: "Legacy update" };
  applyTaskEvent(query, {
    ...event(task.id, 11, { task: legacy }),
    kind: "task",
    summary: "历史任务事件",
  });
  expect(query.getQueryData<TaskView>(["task", task.id])?.deletedAt).toBe(deletedAt);
  expect(query.getQueryData<TaskView>(["task", task.id])?.title).toBe("Legacy update");

  // An in-flight response without the field cannot roll the fact back.
  const { deletedAt: _missing, ...taskWithoutField } = task,
    stale = {
      ...taskWithoutField,
      events: [event(task.id, 12, { output: "late read" })],
    } as unknown as TaskView;
  expect(
    mergeTaskView(query.getQueryData<TaskView>(["task", task.id]), stale).deletedAt,
  ).toBe(deletedAt);

  // An explicit restore fact wins and moves the task back to normal collections.
  applyTaskEvent(query, taskEvent({ ...task, deletedAt: null }, 13));
  expect(query.getQueryData<TaskView>(["task", task.id])?.deletedAt).toBeNull();
  query.clear();
  store.close();
});

it("removes recycled and purged tasks from cached collections without reviving detail caches", () => {
  const store = new Store(":memory:"),
    query = new QueryClient(),
    task = view(store),
    main = store.sessions()[0]!,
    taskSession = store.createSession("Task chat", task.id);
  query.setQueryData(["snapshot"], {
    project: "fixture",
    sessions: [main, taskSession],
    tasks: [task],
    busySessionIds: [],
    lastSeq: 1,
  });
  query.setQueryData(["task", task.id], task);
  query.setQueryData(["task-monitor", task.id], { taskId: task.id });
  const invalidated: unknown[] = [];
  const original = query.invalidateQueries.bind(query);
  query.invalidateQueries = ((filters?: unknown) => {
    invalidated.push(filters);
    return original(filters as never);
  }) as typeof query.invalidateQueries;

  applyRecycleEvent(query, taskEvent({ ...task, deletedAt: "2026-11-13T00:00:00.000Z" }, 20));
  const hidden = query.getQueryData<{
    tasks: TaskView[];
    sessions: { id: string; taskId: string | null }[];
  }>(["snapshot"])!;
  expect(hidden.tasks).toEqual([]);
  expect(hidden.sessions.some((session) => session.taskId === task.id)).toBe(false);
  expect(hidden.sessions.some((session) => session.id === main.id)).toBe(true);
  expect(invalidated).toContainEqual({ queryKey: ["trash"] });

  applyPurgeEvent(query, {
    ...event(task.id, 21, { purged: true, taskId: task.id }),
    kind: "task",
  });
  expect(query.getQueryData(["task", task.id])).toBeUndefined();
  expect(query.getQueryData(["task-monitor", task.id])).toBeUndefined();
  const purged = query.getQueryData<{ tasks: TaskView[] }>(["snapshot"])!;
  expect(purged.tasks).toEqual([]);
  expect(invalidated).toContainEqual({ queryKey: ["trash"] });
  query.clear();
  store.close();
});
