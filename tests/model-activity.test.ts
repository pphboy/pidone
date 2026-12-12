import { expect, it, vi } from "vitest";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { ModelActivityCollector } from "../src/server/model-activity.js";
import { ModelRepetition } from "../src/server/model-repetition.js";
import { Store } from "../src/server/store.js";
import { Runtime } from "../src/server/runtime.js";
import { exportTasks } from "../src/server/task-export.js";
import type { Task } from "../src/shared/contracts.js";
import { controlledFactory } from "./fakes.js";
import { taskFixture, tempDir, testConfig } from "./helpers.js";

function execution(store: Store, task: Task, id: string, role: "worker" | "main" = "worker") {
  const session = store.createSession("Task", task.id);
  store.putExecution({ id, role, sessionId: session.id, taskId: task.id, model: "fixture",
    thinkingLevel: null, name: id, result: null, status: "running", assignment: "",
    createdAt: task.createdAt, updatedAt: task.updatedAt });
  return { taskId: task.id, executionId: id };
}

it("merges concurrent stages, preserves known intervals after reopening, and rejects late writes after purge", async () => {
  const path = join(await tempDir(), "monitor.sqlite");
  let store = new Store(path);
  try {
    const task = store.insertTask(taskFixture(store));
    const other = store.insertTask(taskFixture(store));
    const owner = execution(store, task, "worker-a");
    const worker = execution(store, task, "worker-b");
    const legacy = execution(store, task, "worker-old");
    const main = execution(store, task, "main", "main");
    store.modelActivity.register(main);
    store.modelActivity.register({ ...owner, taskId: other.id });
    expect(store.modelActivity.read(other.id).size).toBe(0);
    const first = new ModelActivityCollector(store.modelActivity, owner);
    const second = new ModelActivityCollector(store.modelActivity, worker);
    first.startCompaction();
    const compact = first.startAttempt("summary", false);
    const generating = second.startAttempt("delegation", true);
    generating.transport("request");
    generating.transport("wait_503");
    compact.progress("reasoning");
    const open = store.modelActivity.read(task.id);
    expect(open.has(legacy.executionId)).toBe(false);
    expect(open.has(main.executionId)).toBe(false);
    expect(open.get(owner.executionId)?.phases).toMatchObject([{ kind: "compaction", state: "active" }]);
    expect(open.get(worker.executionId)?.phases).toMatchObject([{ kind: "http_503", state: "active" }]);

    compact.finish("stop");
    compact.finish("error");
    first.finishCompaction("completed");
    const persisted = store.modelActivity.read(task.id).get(owner.executionId);
    const staleRow = store.raw.prepare("SELECT * FROM model_activity_intervals WHERE executionId=? AND id=2")
      .get(owner.executionId) as Parameters<typeof store.modelActivity.write>[1];
    store.modelActivity.write(owner, { ...staleRow, revision: staleRow.revision + 1, outcome: "error" });
    expect(store.modelActivity.read(task.id).get(owner.executionId)).toEqual(persisted);
    store.setTaskDeleted(task.id, new Date().toISOString());
    expect(store.modelActivity.read(task.id).get(owner.executionId)).toEqual(persisted);
    store.close();
    store = new Store(path);
    const after = store.modelActivity.read(task.id);
    expect(after.get(owner.executionId)).toEqual(persisted);
    expect(after.get(worker.executionId)?.attempts).toMatchObject([{ state: "incomplete", endedAt: null,
      elapsedMs: open.get(worker.executionId)?.attempts[0]?.elapsedMs }]);
    expect(after.get(worker.executionId)?.phases).toMatchObject([{ state: "incomplete", endedAt: null, elapsedMs: 0 }]);

    store.purgeTaskRecords(task.id);
    store.modelActivity.register(owner);
    store.modelActivity.write(owner, { ...staleRow, id: 3, revision: 1 });
    expect(store.modelActivity.read(task.id).size).toBe(0);
    expect(() => store.task(task.id)).toThrow();
    expect(store.task(other.id).id).toBe(other.id);
  } finally {
    store.close();
  }
});

it("coalesces 200,000 fragments across 1,000 attempts and measures the query and export", async () => {
  const root = await tempDir();
  const path = join(root, "monitor.sqlite");
  const store = new Store(path);
  const cfg = testConfig(root, root, 4310);
  const runtime = new Runtime(cfg, store, controlledFactory(cfg, store, async () => "").factory);
  const task = store.insertTask(taskFixture(store));
  const id = execution(store, task, "worker");
  store.raw.pragma("wal_checkpoint(TRUNCATE)");
  const initialBytes = (await stat(path)).size;
  const initialSeq = store.lastSeq;
  const write = vi.spyOn(store.modelActivity, "write");
  try {
    const model = new ModelActivityCollector(store.modelActivity, id);
    for (let i = 0; i < 1000; i++) {
      const attempt = model.startAttempt("delegation", true);
      attempt.transport("request");
      attempt.transport("response_headers");
      for (let fragment = 0; fragment < 200; fragment++) attempt.progress("tool_arguments");
      attempt.finish("stop");
    }
    expect(write.mock.calls.length).toBeGreaterThanOrEqual(5000);
    expect(write.mock.calls.length).toBeLessThan(5100);
    store.raw.pragma("wal_checkpoint(TRUNCATE)");
    const dbBytes = (await stat(path)).size;
    const queryStart = performance.now();
    const monitor = await runtime.monitor(task.id);
    const queryMs = performance.now() - queryStart;
    const exportStart = performance.now();
    const buffers: Buffer[] = [];
    const archive = exportTasks(runtime, [task.id]);
    for await (const chunk of archive) buffers.push(Buffer.from(chunk));
    const exportMs = performance.now() - exportStart;
    const files = unzipSync(Buffer.concat(buffers));
    const exported = JSON.parse(Buffer.from(files[task.id + "/monitor.json"]!).toString("utf8"));
    expect(monitor.executions[0]?.modelActivity?.attempts).toHaveLength(1000);
    expect(exported.executions[0]?.modelActivity).toEqual(monitor.executions[0]?.modelActivity);
    expect(exported.usage).toEqual(monitor.usage);
    expect(store.lastSeq).toBe(initialSeq);
    console.log(JSON.stringify({ modelActivityBenchmark: { attempts: 1000, fragments: 200000,
      writes: write.mock.calls.length, dbBytes, additionalBytes: dbBytes - initialBytes,
      queryMs: +queryMs.toFixed(2), exportMs: +exportMs.toFixed(2), zipBytes: Buffer.concat(buffers).length } }));
  } finally {
    await runtime.close();
    store.close();
  }
});

it("finds exact byte runs across split surrogate pairs and inside a larger chunk", () => {
  const matching = new ModelRepetition();
  const text = "🙂".repeat(8192);
  for (const char of text.slice(0, -1).split("")) expect(matching.append(char)).toBe(false);
  expect(matching.append(text.slice(-1))).toBe(true);

  const unit = Array.from({ length: 8192 }, (_, i) => String.fromCharCode(32 + ((i * i + 5 * i) % 95))).join("");
  const maximum = new ModelRepetition();
  expect(maximum.append("prefix " + unit.repeat(3) + unit.slice(0, -1))).toBe(false);
  expect(maximum.append(unit.slice(-1) + "suffix")).toBe(true);

  const near = new ModelRepetition();
  const tooLong = "x" + "y".repeat(8192);
  expect(new ModelRepetition().append(tooLong.slice(0, 8192).repeat(4))).toBe(true);
  expect(near.append(tooLong.repeat(4))).toBe(false);
  const variations = new ModelRepetition();
  for (let i = 0; i < 4000; i++)
    expect(variations.append(JSON.stringify({ row: i, label: "record" }) + "\n")).toBe(false);
});
