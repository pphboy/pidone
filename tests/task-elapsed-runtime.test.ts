import { it, expect, vi } from "vitest";
import { join } from "node:path";
import { Store, now, type TaskElapsedClock } from "../src/server/store.js";
import { Runtime } from "../src/server/runtime.js";
import { loadSettings } from "../src/server/config.js";
import type { Delivery, TaskElapsed } from "../src/shared/contracts.js";
import { controlledFactory, waitFor } from "./fakes.js";
import { taskFixture, tempDir, testConfig } from "./helpers.js";

function manualClock(start = Date.parse("2026-02-01T09:00:00.000Z")) {
  let wall = start;
  let mono = 0;
  return {
    clock: {
      wallNow: () => wall,
      monotonicNow: () => mono,
    } satisfies TaskElapsedClock,
    advance(ms: number) {
      wall += ms;
      mono += ms;
    },
    iso() {
      return new Date(wall).toISOString();
    },
  };
}

function recorded(elapsed: TaskElapsed | undefined) {
  if (elapsed?.state !== "recorded") throw new Error("Expected a recorded timer");
  return elapsed;
}

async function runtimeFixture(path: string) {
  const root = await tempDir();
  const config = testConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const time = manualClock();
  const store = new Store(path, time.clock);
  const controlled = controlledFactory(config, store, async () => "done");
  const runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(
    taskFixture(store, {
      status: "paused",
      worktree: root,
      changeRoot: null,
      elapsed: { state: "not-started", revision: 0 },
    }),
  );
  const prepares: string[] = [];
  vi.spyOn(runtime.engineering, "prepare").mockImplementation((task, signal) => {
    prepares.push(task.id);
    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      if (signal.aborted) return abort();
      signal.addEventListener("abort", abort, { once: true });
      // Preparation stays pending so no Worker or model request starts.
      void resolve;
    });
  });
  return { root, config, store, runtime, controlled, task, time, prepares };
}

it("times background preparation before Workers, stops at pausing and continues after queueing", async () => {
  const f = await runtimeFixture(":memory:");
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.store.task(f.task.id).status === "running");
    expect(f.prepares).toEqual([f.task.id]);
    expect(f.store.executions(f.task.id)).toHaveLength(0);
    const started = recorded(f.store.task(f.task.id).elapsed);
    expect(started).toMatchObject({
      state: "recorded",
      revision: 1,
      accumulatedMs: 0,
    });

    // Waiting inside a running task counts, but metadata cannot restart it.
    f.time.advance(4_000);
    f.store.setTaskTags(f.task.id, ["计时"]);
    f.store.patchTask(f.task.id, { phase: "TaskLead 正在组织交付" });
    expect(recorded(f.store.task(f.task.id).elapsed)).toEqual(started);

    // The clock stops synchronously when pause is requested, not after cleanup.
    const pausing = f.runtime.pause(f.task.id);
    f.time.advance(10_000);
    await pausing;
    const stopped = recorded(f.store.task(f.task.id).elapsed);
    expect(stopped).toEqual({
      state: "recorded",
      revision: 2,
      accumulatedMs: 4_000,
      runningSince: null,
    });

    // Paused cleanup, queued waiting and the resume request add nothing.
    f.time.advance(30_000);
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.store.task(f.task.id).status === "running");
    expect(f.prepares).toHaveLength(2);
    expect(recorded(f.store.task(f.task.id).elapsed)).toMatchObject({
      revision: 3,
      accumulatedMs: 4_000,
    });

    f.time.advance(2_500);
    const pausingAgain = f.runtime.pause(f.task.id);
    f.time.advance(5_000);
    await pausingAgain;
    expect(recorded(f.store.task(f.task.id).elapsed)).toEqual({
      state: "recorded",
      revision: 4,
      accumulatedMs: 6_500,
      runningSince: null,
    });
  } finally {
    await f.runtime.close();
    f.store.close();
  }
});

it("settles at normal shutdown and adds no downtime on the next startup", async () => {
  const path = join(await tempDir(), "runtime-elapsed.sqlite");
  const f = await runtimeFixture(path);
  await f.runtime.resume(f.task.id);
  await waitFor(() => f.store.task(f.task.id).status === "running");
  f.time.advance(4_000);

  const closing = f.runtime.close();
  f.time.advance(20_000);
  await closing;
  const settled = f.store.task(f.task.id);
  expect(settled.status).toBe("running");
  expect(settled.elapsed).toEqual({
    state: "recorded",
    revision: 2,
    accumulatedMs: 4_000,
    runningSince: null,
  });
  f.store.close();

  const restart = manualClock(Date.parse(f.time.iso()) + 3_600_000);
  const store = new Store(path, restart.clock);
  try {
    expect(store.task(f.task.id).elapsed).toEqual(settled.elapsed);
    store.markInterrupted();
    const interrupted = store.task(f.task.id);
    expect(interrupted.status).toBe("paused");
    expect(interrupted.elapsed).toEqual(settled.elapsed);

    // More downtime and a repeated startup pass still add nothing.
    restart.advance(3_600_000);
    store.markInterrupted();
    expect(store.task(f.task.id).elapsed).toEqual(settled.elapsed);

    // Only an explicit new run continues the total.
    store.patchTask(f.task.id, { status: "queued" });
    restart.advance(60_000);
    store.patchTask(f.task.id, { status: "running" });
    expect(recorded(store.task(f.task.id).elapsed)).toMatchObject({
      revision: 3,
      accumulatedMs: 4_000,
      runningSince: restart.iso(),
    });
    restart.advance(2_000);
    expect(store.patchTask(f.task.id, { status: "failed" }).elapsed).toEqual({
      state: "recorded",
      revision: 4,
      accumulatedMs: 6_000,
      runningSince: null,
    });
  } finally {
    store.close();
  }
});

it("reads detail timing after an async checklist crosses a lifecycle change", async () => {
  const f = await runtimeFixture(":memory:");
  try {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(f.runtime.engineering, "readChecklist").mockImplementation(async (task) => {
      await pending;
      return { artifacts: task.artifacts, todos: [] };
    });

    f.store.patchTask(f.task.id, { status: "running" });
    f.time.advance(3_000);
    const detail = f.runtime.view(f.task.id);
    f.time.advance(2_000);
    const pausing = f.store.patchTask(f.task.id, {
      status: "pausing",
      phase: "正在停止 Task 与 Workers",
    });
    release();
    const view = await detail;

    // The detail must not publish the running anchor read before the async gap.
    expect(view.elapsed).toEqual(pausing.elapsed);
    expect(
      view.events.findLast((event) => event.data.task)?.data.task,
    ).toMatchObject({ status: "pausing", elapsed: pausing.elapsed });
    expect(
      f.runtime.snapshot().tasks.find((task) => task.id === f.task.id)?.elapsed,
    ).toEqual(pausing.elapsed);
  } finally {
    await f.runtime.close();
    f.store.close();
  }
});

it("checkpoints on one low-frequency runtime interval without events or updatedAt churn", async () => {
  vi.useFakeTimers();
  const root = await tempDir();
  const config = testConfig(root, await tempDir(), 4310);
  const time = manualClock();
  const store = new Store(":memory:", time.clock);
  const runtime = new Runtime(config, store);
  try {
    const task = store.insertTask(
      taskFixture(store, { elapsed: { state: "not-started", revision: 0 } }),
    );
    const running = store.patchTask(task.id, { status: "running" });
    const updatedAt = store.task(task.id).updatedAt;
    const seq = store.lastSeq;

    time.advance(15_000);
    await vi.advanceTimersByTimeAsync(15_000);
    const checkpoint = recorded(store.task(task.id).elapsed);
    expect(checkpoint).toMatchObject({
      revision: 1,
      accumulatedMs: 15_000,
      runningSince: time.iso(),
    });
    expect(checkpoint.runningSince).not.toBe(recorded(running.elapsed).runningSince);
    expect(store.task(task.id).updatedAt).toBe(updatedAt);
    expect(store.lastSeq).toBe(seq);

    // A second tick replaces the checkpoint instead of adding the full segment again.
    time.advance(15_000);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(recorded(store.task(task.id).elapsed)).toMatchObject({
      revision: 1,
      accumulatedMs: 30_000,
      runningSince: time.iso(),
    });
    expect(store.lastSeq).toBe(seq);
  } finally {
    await runtime.close();
    store.close();
    vi.useRealTimers();
  }
});

it("counts one Task interval with parallel Workers and settles failure only once", async () => {
  const f = await runtimeFixture(":memory:");
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.store.task(f.task.id).status === "running");
    for (const name of ["A", "B"])
      f.store.putExecution({
        id: `W-${name}`,
        taskId: f.task.id,
        sessionId: f.task.originMainSessionId,
        role: "worker",
        name,
        model: "fixture",
        thinkingLevel: null,
        status: "running",
        assignment: "parallel",
        result: null,
        createdAt: now(),
        updatedAt: now(),
      });

    f.time.advance(7_000);
    expect(recorded(f.store.task(f.task.id).elapsed)).toMatchObject({
      revision: 1,
      accumulatedMs: 0,
    });
    f.time.advance(3_000);
    const failed = f.store.patchTask(f.task.id, {
      status: "failed",
      phase: "执行需要处理",
    });
    expect(failed.elapsed).toEqual({
      state: "recorded",
      revision: 2,
      accumulatedMs: 10_000,
      runningSince: null,
    });

    // Repeating the terminal update neither restarts the clock nor moves updatedAt.
    f.time.advance(5_000);
    const repeated = f.store.patchTask(f.task.id, {
      status: "failed",
      phase: "执行需要处理",
    });
    expect(repeated.elapsed).toEqual(failed.elapsed);
    expect(repeated.updatedAt).toBe(failed.updatedAt);
  } finally {
    await f.runtime.close();
    f.store.close();
  }
});

it("settles delivery once and keeps the frozen total", async () => {
  const f = await runtimeFixture(":memory:");
  const delivery: Delivery = {
    summary: "done",
    url: "http://127.0.0.1:4000",
    commitSha: "commit",
    mergeSha: "merge",
    checks: ["test"],
    deliveredAt: now(),
    previewStatus: "stopped",
  };
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.store.task(f.task.id).status === "running");
    f.time.advance(2_500);
    const completed = f.store.completeTask(f.task.id, delivery);
    expect(completed.elapsed).toEqual({
      state: "recorded",
      revision: 2,
      accumulatedMs: 2_500,
      runningSince: null,
    });

    f.time.advance(4_000);
    expect(f.store.completeTask(f.task.id, delivery).elapsed).toEqual(completed.elapsed);
    expect(f.store.task(f.task.id).elapsed).toEqual(completed.elapsed);
  } finally {
    await f.runtime.close();
    f.store.close();
  }
});
