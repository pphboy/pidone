import { it, expect } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  applyMonitorEvent,
  applyTaskEvent,
  mergeTaskView,
} from "../src/web/api.js";
import {
  resolveLogIdentity,
  taskLogPreview,
} from "../src/web/logs.js";
import type {
  Execution,
  Message,
  TaskEvent,
  TaskView,
} from "../src/shared/contracts.js";
import { Store } from "../src/server/store.js";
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
