import { it, expect } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  applyMonitorEvent,
  applyPurgeEvent,
  applyRecycleEvent,
  applyTaskEvent,
  mergeSnapshotElapsed,
  mergeTaskView,
} from "../src/web/api.js";
import {
  resolveLogIdentity,
  taskLogPreview,
} from "../src/web/logs.js";
import type {
  Execution,
  Message,
  Snapshot,
  Task,
  TaskElapsed,
  TaskEvent,
  TaskView,
} from "../src/shared/contracts.js";
import { Store } from "../src/server/store.js";
import { MessageAlerts } from "../src/web/alerts.js";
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
  const merged = mergeTaskView(undefined, stale);
  expect(merged.elapsed).toEqual(stoppedElapsed(2, 3_000));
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
    merged = mergeSnapshotElapsed(undefined, older);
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
