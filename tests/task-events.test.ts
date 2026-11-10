import { it, expect } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { applyTaskEvent, mergeTaskView } from "../src/web/api.js";
import type {
  Execution,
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
