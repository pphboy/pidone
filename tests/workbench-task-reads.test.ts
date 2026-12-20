import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { Check, Execution, Snapshot, TaskEvent, TaskView } from "../src/shared/contracts";
import { Store } from "../src/server/store";
import { applyTaskChange, connectProjectEvents, readTaskForNavigation, snapshotQueryOptions, taskQueryOptions } from "../src/web/api";
import { buildLogRecords, latestTaskLogPreview, taskLogPreview } from "../src/web/logs";
import { useUI } from "../src/web/state";
import { taskFixture } from "./helpers";

vi.mock(import("../src/web/project-context"), async original => ({ ...await original(), projectApiPath: (path: string) => path, refreshProjectStatus: vi.fn() }));

const stamp = "2026-01-01T00:00:00.000Z";
const todo = (text: string, done = false) => ({ id: "plan", text, done });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function check(id: string, taskId: string): Check {
  return { id, taskId, kind: "test", name: id, command: "fixture check", codeSha: "fixture", exitCode: 0, output: "", createdAt: stamp, goalRevision: 1 };
}
function event(taskId: string, seq: number, data: TaskEvent["data"], kind: TaskEvent["kind"] = "tool"): TaskEvent {
  return { seq, taskId, data, kind, sessionId: null, actorId: null, role: null, model: null, createdAt: stamp, summary: `event ${seq}` };
}
class Source extends EventTarget {
  static current: Source;
  readonly url: string;
  constructor(url: string) { super(); this.url = url; Source.current = this; }
  onopen = () => {};
  onerror = () => {};
  close = vi.fn();
  change(event: TaskEvent) {
    this.dispatchEvent(new MessageEvent("change", { data: JSON.stringify(event), lastEventId: String(event.seq) }));
  }
}

const disposers: (() => void)[] = [];
afterEach(() => {
  while (disposers.length) disposers.pop()!();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function fixture() {
  vi.useFakeTimers();
  const store = new Store(":memory:");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const makeTask = (): TaskView => ({ ...store.insertTask(taskFixture(store)), todos: [], checks: [], executions: [], events: [], checklistSeq: 0 });
  const task = makeTask(), other = makeTask();
  const session = store.createSession("Task chat", task.id);
  const execution: Execution = { id: "W-member", sessionId: session.id, taskId: task.id, role: "worker", name: "Early worker", status: "running", model: "fixture", thinkingLevel: null, assignment: "", result: null, createdAt: stamp, updatedAt: stamp };
  const snapshot: Snapshot = { project: "fixture", sessions: store.visibleSessions(), tasks: [task, other], lastSeq: 0, busySessionIds: [], hasPendingMainActions: false, pendingMainActionIds: [] };
  const calls: { path: string; signal?: AbortSignal | null }[] = [];
  const http = new Map<string, () => unknown | Promise<unknown>>([
    ["/api/snapshot", () => snapshot],
    [`/api/tasks/${task.id}`, () => task],
    [`/api/tasks/${other.id}`, () => other],
  ]);
  vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
    calls.push({ path, signal: options?.signal });
    const handler = http.get(path);
    if (!handler) throw new Error(`Unexpected ${path}`);
    return { status: 200, ok: true, json: async () => handler() };
  });
  vi.stubGlobal("EventSource", Source);
  disposers.push(() => { client.clear(); store.close(); });
  const watch = (id: string | null) => {
    const observer = new QueryObserver(client, taskQueryOptions(id));
    const notifications = vi.fn();
    disposers.push(observer.subscribe(notifications));
    return { observer, notifications, data: () => observer.getCurrentResult().data };
  };
  const watchSnapshot = () => {
    const observer = new QueryObserver(client, snapshotQueryOptions(client));
    disposers.push(observer.subscribe(() => {}));
    return () => observer.getCurrentResult().data;
  };
  const connect = (after = 0) => {
    disposers.push(connectProjectEvents(client, after, "fixture"));
    return Source.current;
  };
  return { task, other, execution, snapshot, client, calls, http, watch, watchSnapshot, connect };
}
const flush = () => vi.advanceTimersByTimeAsync(0);
const burstWindow = () => vi.advanceTimersByTimeAsync(140);

it("shares the active detail read, publishes output immediately and coalesces one overlapping batch into one necessary follow-up", async () => {
  const f = fixture();
  const path = `/api/tasks/${f.task.id}`;
  let server = { ...f.task, todos: [todo("Old plan")] };
  const delayed = deferred<TaskView>();
  f.http.set(path, () => server);
  f.watchSnapshot();
  const card = f.watch(f.task.id);
  const detail = f.watch(f.task.id);
  const other = f.watch(f.other.id);
  await flush();
  expect(f.calls.filter(row => row.path === path)).toHaveLength(1);
  f.calls.length = 0;

  const source = f.connect();
  source.change(event(f.task.id, 1, { phase: "start", activityId: "cmd", toolName: "bash" }));
  source.change(event(f.task.id, 2, { phase: "update", activityId: "cmd", output: "visible while tool is still active" }));
  expect(card.data()?.events.at(-1)?.data.output).toBe("visible while tool is still active");
  expect(JSON.stringify(buildLogRecords(detail.data()!))).toContain("visible while tool is still active");
  await burstWindow();
  expect(f.calls).toEqual([]);

  f.http.set(path, () => delayed.promise);
  source.change(event(f.task.id, 3, { phase: "end", activityId: "cmd" }));
  await burstWindow();
  expect(f.calls.map(row => row.path)).toEqual([path]);
  const result = check("check-result", f.task.id);
  const done = { ...f.execution, name: "Final worker", status: "completed" as const };
  source.change(event(f.task.id, 4, { execution: f.execution }, "agent"));
  // Six more ends, with an actual checklist change and a new check among them.
  const ends = Array.from({ length: 6 }, (_, i) => event(f.task.id, i + 5, { phase: "end", activityId: `tool-${i}` }));
  for (const end of ends) source.change(end);
  source.change(event(f.task.id, 11, { check: result }, "test"));
  source.change(event(f.task.id, 12, { execution: done }, "agent"));
  source.change(event(f.task.id, 4, { execution: f.execution }, "agent"));
  await burstWindow();
  expect(f.calls).toHaveLength(1);
  expect(f.calls[0]!.signal?.aborted).toBe(false);
  expect(detail.data()).toMatchObject({ executions: [done], checks: [result] });

  // Runtime.view reads the checklist first; the late response nevertheless
  // has the newest events, execution and checks from its synchronous tail.
  server = { ...server, todos: [todo("Final plan", true)], checklistSeq: 12, events: detail.data()!.events, executions: [done], checks: [result] };
  f.http.set(path, () => server);
  delayed.resolve({ ...server, todos: [todo("Old plan")], checklistSeq: 3 });
  await flush();
  await burstWindow();
  expect(f.calls.map(row => row.path)).toEqual([path, path]);
  expect(card.data()).toBe(detail.data());
  expect(detail.data()).toMatchObject({ todos: [todo("Final plan", true)], checks: [result], executions: [done] });
  expect(detail.data()!.events.map(row => row.seq)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  expect(other.data()).toEqual(f.other);
  await burstWindow();
  expect(f.calls).toHaveLength(2);
  source.change(ends.at(-1)!);
  await burstWindow();
  expect(f.calls).toHaveLength(2);
});

it("keeps surviving log rows after a bounded append, but accepts a changed payload for the same seq from a detail read", async () => {
  const f = fixture();
  const path = `/api/tasks/${f.task.id}`;
  const events = Array.from({ length: 500 }, (_, i) => event(f.task.id, i + 1, { output: `row ${i + 1}` }));
  f.http.set(path, () => ({ ...f.task, events }));
  const detail = f.watch(f.task.id);
  await flush();
  const before = detail.data()!;
  const appended = event(f.task.id, 501, { phase: "update", output: "live" });
  applyTaskChange(f.client, appended);
  const after = detail.data()!;
  expect(after.events).toHaveLength(500);
  expect(after.events[0]).toBe(before.events[1]);
  expect(after.events[498]).toBe(before.events[499]);
  expect(after.events.at(-1)).toBe(appended);
  expect(after.executions).toBe(before.executions);

  const corrected = { ...events[499]!, data: { output: "authoritative correction" } };
  f.http.set(path, () => ({ ...f.task, events: [...events.slice(1, -1), corrected, appended] }));
  await detail.observer.refetch();
  expect(detail.data()!.events[0]).toBe(after.events[0]);
  expect(detail.data()!.events[498]).toEqual(corrected);
  expect(detail.data()!.events.at(-1)).toBe(appended);
});

it("formats only the card's latest merged line from a full public log window", () => {
  const f = fixture();
  const id = f.task.id;
  const logs = Array.from({ length: 492 }, (_, i) => event(id, i + 1, { output: `history ${i}\nlast historical line\n` }));
  const forActor = (seq: number, data: TaskEvent["data"], kind?: TaskEvent["kind"]) => ({
    ...event(id, seq, data, kind), actorId: f.execution.id,
  });
  logs.push(
    forActor(493, { activityId: "note", phase: "update", output: "Thinking aloud", messageStreaming: true }, "message"),
    forActor(494, { activityId: "note", phase: "settled", messageSettled: "narration", hideFromLog: true }, "message"),
    forActor(495, { activityId: "tool", phase: "start", toolName: "bash" }),
    forActor(496, { activityId: "tool", phase: "update", output: "first line\r\nreal" }),
    forActor(497, { activityId: "another", phase: "update", output: "Another public body" }, "message"),
    forActor(498, { activityId: "tool", phase: "update", output: "  last line\n \n" }),
    forActor(499, { activityId: "tool", phase: "end", streamed: true, output: "Duplicate end output" }, "error"),
    event(id, 500, { output: "Non-public internal detail", hideFromLog: true }),
  );
  const task = { ...f.task, status: "running" as const, executions: [f.execution], events: logs };
  let splits = 0;
  const split = String.prototype.split;
  const spy = vi.spyOn(String.prototype, "split").mockImplementation(function (this: string, separator, limit) {
    if (String(this).includes("last historical line") || String(this).includes("real  last line")) splits++;
    return Reflect.apply(split, this, [separator, limit]);
  });
  let latest;
  try { latest = latestTaskLogPreview(task, "en"); } finally { spy.mockRestore(); }
  expect(splits).toBe(1);
  expect(latest).toMatchObject({ key: "tool", identity: { kind: "agent", name: f.execution.name }, text: "real last line", form: "step" });
  expect(latest).toEqual(taskLogPreview(task, "en").at(-1));
  expect(latestTaskLogPreview({ ...task, events: logs.slice(0, 493) }, "en")).toMatchObject({ key: "note", pending: true });
  expect(latestTaskLogPreview({ ...task, events: logs.slice(0, 494) }, "en")).toMatchObject({ key: "note", form: "narration", pending: false });
  expect(buildLogRecords(task).find(row => row.key === "tool")).toMatchObject({ error: true, note: { text: "Thinking aloud" } });
});

it("does not issue an unnecessary tail when the read started after all overlap facts", async () => {
  const f = fixture();
  const path = `/api/tasks/${f.task.id}`;
  const pending = deferred<TaskView>();
  f.http.set(path, () => pending.promise);
  const detail = f.watch(f.task.id);
  const end = event(f.task.id, 7, { phase: "end" });
  applyTaskChange(f.client, end);
  pending.resolve({ ...f.task, checklistSeq: 7, events: [end], todos: [todo("Already included", true)] });
  await flush();
  await burstWindow();
  expect(f.calls.map(row => row.path)).toEqual([path]);
  expect(detail.data()?.todos).toEqual([todo("Already included", true)]);
});

it("detaches hidden cards, reconnects without reading them, and calibrates only a visible consumer", async () => {
  const f = fixture();
  const path = `/api/tasks/${f.task.id}`;
  const hidden = f.watch(null);
  const second = f.watch(null);
  f.watchSnapshot();
  await flush();
  const source = f.connect();
  source.onopen();
  await flush();
  source.change(event(f.task.id, 10, { phase: "end" }));
  await burstWindow();
  expect(f.calls.every(row => row.path === "/api/snapshot")).toBe(true);
  expect(useUI.getState().eventsConnected).toBe(true);

  hidden.observer.setOptions(taskQueryOptions(f.task.id));
  await flush();
  expect(hidden.data()?.id).toBe(f.task.id);
  hidden.observer.setOptions(taskQueryOptions(null));
  hidden.notifications.mockClear();
  const detail = f.watch(f.task.id);
  await flush();
  f.calls.length = 0;
  const end = event(f.task.id, 11, { phase: "end", output: "latest detail" });
  f.http.set(path, () => ({ ...f.task, checklistSeq: 11, events: [end], todos: [todo("Restored")] }));
  source.change(end);
  await burstWindow();
  expect(f.calls.map(row => row.path)).toEqual([path]);
  expect(detail.data()?.todos).toEqual([todo("Restored")]);
  expect(hidden.notifications).not.toHaveBeenCalled();
  expect(second.data()).toBeUndefined();
  detail.observer.setOptions(taskQueryOptions(null));

  f.calls.length = 0;
  source.onerror();
  source.onopen();
  await flush();
  source.change(end); // native replay on reconnect
  await burstWindow();
  expect(f.calls.map(row => row.path)).toEqual(["/api/snapshot"]);
  hidden.observer.setOptions(taskQueryOptions(f.task.id));
  await flush();
  expect(f.calls.map(row => row.path)).toEqual(["/api/snapshot", path]);
  expect(hidden.data()?.events.at(-1)).toEqual(end);
});

it("keeps the first response, snapshot and reconnect from undoing newer lifecycle, membership and delivery facts", async () => {
  const f = fixture();
  const path = `/api/tasks/${f.task.id}`;
  const initial = deferred<TaskView>();
  const oldSnapshot = deferred<Snapshot>();
  f.http.set(path, () => initial.promise);
  f.http.set("/api/snapshot", () => oldSnapshot.promise);
  const detail = f.watch(f.task.id);
  const snapshot = f.watchSnapshot();
  const source = f.connect();
  const paused = { ...f.task, phase: "Stopped", status: "paused" as const, tags: ["new"],
    elapsed: { state: "recorded" as const, revision: 3, accumulatedMs: 3000, runningSince: null },
    deletedAt: stamp, deliverySummary: { phase: "pending_review" as const, revision: 2, submittedAt: stamp, summary: "New", evidenceCount: 1 } };
  const first = event(f.task.id, 20, { task: paused }, "task");
  source.change(first);
  const member = { ...f.execution, status: "completed" as const, name: "Finished" };
  source.change(event(f.task.id, 21, { execution: member }, "agent"));
  source.change(event(f.task.id, 19, { execution: f.execution }, "agent"));
  initial.resolve({ ...f.task, executions: [f.execution], checklistSeq: 10, events: [event(f.task.id, 10, {})] });
  oldSnapshot.resolve(f.snapshot);
  await flush();
  expect(detail.data()).toMatchObject({ status: "paused", tags: ["new"], deletedAt: stamp, elapsed: paused.elapsed, deliverySummary: paused.deliverySummary, executions: [member] });
  expect(snapshot()?.tasks.map(row => row.id)).toEqual([f.other.id]);

  const restored = { ...paused, status: "completed" as const, deletedAt: null, phase: "Delivered", deliverySummary: null };
  const restoredEvent = event(f.task.id, 22, { task: restored }, "task");
  const latest = { ...restored, executions: [member], checklistSeq: 22, events: [first, restoredEvent] };
  const stale = deferred<TaskView>();
  f.http.set(path, () => stale.promise);
  // Start the trailing read, then replace the connection while it is pending.
  await burstWindow();
  const doomedRead = f.calls.filter(row => row.path === path).at(-1)!;
  source.onerror();
  expect(useUI.getState().eventsConnected).toBe(false);
  f.http.set(path, () => latest);
  f.http.set("/api/snapshot", () => ({ ...f.snapshot, lastSeq: 22, tasks: [restored, f.other] }));
  source.onopen();
  source.change(restoredEvent);
  source.change(first);
  await flush();
  expect(doomedRead.signal?.aborted).toBe(true);
  stale.resolve({ ...paused, executions: [f.execution] });
  await flush();
  await burstWindow();
  expect(detail.data()).toMatchObject({ status: "completed", tags: ["new"], deletedAt: null, elapsed: paused.elapsed, deliverySummary: null, executions: [member] });
  expect(snapshot()?.tasks.map(row => row.id)).toEqual([f.task.id, f.other.id]);
  expect(useUI.getState().eventsConnected).toBe(true);
});

it("cancels superseded review navigation only when the shared task read has no visible observer", async () => {
  const f = fixture();
  const path = `/api/tasks/${f.task.id}`;
  const pending = deferred<TaskView>();
  f.http.set(path, () => pending.promise);
  const navigation = new AbortController();
  const inactive = readTaskForNavigation(f.client, f.task.id, navigation.signal).catch(error => error);
  navigation.abort();
  expect(await inactive).toMatchObject({ name: "AbortError" });
  expect(f.calls[0]?.signal?.aborted).toBe(true);

  const shared = new AbortController();
  const card = f.watch(f.task.id);
  const selected = readTaskForNavigation(f.client, f.task.id, shared.signal).catch(error => error);
  shared.abort();
  expect(f.calls.map(row => row.path)).toEqual([path, path]);
  expect(f.calls[1]?.signal?.aborted).toBe(false);
  pending.resolve(f.task);
  expect(await selected).toMatchObject({ name: "AbortError" });
  expect(card.data()).toEqual(f.task);
});

it("removes purged task and session from an older snapshot even if detail never finishes", async () => {
  const f = fixture();
  const path = `/api/tasks/${f.task.id}`;
  const pending = deferred<TaskView>();
  const staleSnapshot = deferred<Snapshot>();
  f.http.set(path, () => pending.promise);
  f.http.set("/api/snapshot", () => staleSnapshot.promise);
  const details = f.watch(f.task.id);
  const snapshot = f.watchSnapshot();
  const purged = event(f.task.id, 10, { purged: true }, "task");
  f.connect().change(purged);
  expect(f.calls.find(row => row.path === path)?.signal?.aborted).toBe(true);
  expect(f.client.getQueryData(["task", f.task.id])).toBeUndefined();
  pending.resolve(f.task);
  staleSnapshot.resolve(f.snapshot);
  await flush();
  expect(snapshot()?.tasks.map(row => row.id)).toEqual([f.other.id]);
  expect(snapshot()?.sessions.some(row => row.taskId === f.task.id)).toBe(false);
  expect(details.data()).toBeUndefined();
  f.http.set("/api/snapshot", () => ({ ...f.snapshot, tasks: [f.other], sessions: f.snapshot.sessions.filter(row => row.taskId !== f.task.id), lastSeq: 10 }));
  await burstWindow();
  expect(f.calls.filter(row => row.path === path)).toHaveLength(1);
});
