import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { join } from "node:path";
import {
  Store,
  newId,
  now,
  type ExecutionMonitorSnapshot,
} from "../src/server/store.js";
import { taskFixture, tempDir } from "./helpers.js";

function monitorFixture(
  taskId: string,
  executionId: string,
  patch: Partial<ExecutionMonitorSnapshot> = {},
): ExecutionMonitorSnapshot {
  const stamp = now();
  return {
    executionId,
    taskId,
    sessionId: "S-sdk",
    baselineEntryId: null,
    latestEntryId: "entry-1",
    startedAt: stamp,
    sampledAt: stamp,
    finishedAt: null,
    input: 100,
    output: 40,
    cacheRead: 900,
    cacheWrite: 10,
    reasoning: 5,
    sources: 2,
    compactions: 0,
    contextTokens: 1200,
    contextWindow: 32000,
    contextSampledAt: stamp,
    incomplete: false,
    ...patch,
  };
}

describe("execution monitor snapshots", () => {
  it("keeps old databases unknown without inventing rows", async () => {
    const path = join(await tempDir(), "legacy-monitor.sqlite"),
      legacy = new Database(path);
    legacy.exec(
      "CREATE TABLE executions (id TEXT PRIMARY KEY, taskId TEXT, sessionId TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL, assignment TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)",
    );
    legacy.close();
    const store = new Store(path);
    expect(store.monitorSnapshots("T-legacy")).toEqual([]);
    expect(store.monitorSnapshot("W-legacy")).toBeUndefined();
    store.close();
  });
  it("replaces absolute checkpoints without accumulating or touching lifecycle times", () => {
    const store = new Store(":memory:"),
      task = store.insertTask(taskFixture(store)),
      execution = {
        id: newId("W"),
        taskId: task.id,
        sessionId: task.originMainSessionId,
        role: "worker" as const,
        name: "Coder",
        model: "test/model",
        thinkingLevel: "high" as const,
        status: "completed" as const,
        assignment: "Code",
        result: "done",
        createdAt: now(),
        updatedAt: now(),
      };
    store.putExecution(execution);
    const lifecycle = store.executions(task.id)[0]!,
      events: { monitor: boolean; committed: boolean }[] = [];
    store.onEvent((event) => {
      if (event.data.monitorChanged)
        events.push({
          monitor: true,
          committed: !store.raw.inTransaction,
        });
    });
    const checkpoint = monitorFixture(task.id, execution.id);
    store.saveMonitorSnapshot(checkpoint);
    store.saveMonitorSnapshot({
      ...checkpoint,
      sampledAt: new Date(Date.now() + 1000).toISOString(),
    });
    expect(events).toEqual([{ monitor: true, committed: true }]);
    expect(store.monitorSnapshot(execution.id)).toMatchObject({
      input: 100,
      output: 40,
      cacheRead: 900,
      cacheWrite: 10,
    });
    store.saveMonitorSnapshot({
      ...checkpoint,
      sampledAt: new Date(Date.now() + 2000).toISOString(),
      output: 80,
    });
    expect(store.monitorSnapshot(execution.id)?.output).toBe(80);
    expect(store.monitorSnapshots(task.id)).toHaveLength(1);
    expect(store.executions(task.id)).toEqual([lifecycle]);
    store.close();
  });
  it("retains absolute values and source boundaries across a normal restart", async () => {
    const path = join(await tempDir(), "monitor.sqlite"),
      first = new Store(path),
      task = first.insertTask(taskFixture(first));
    first.saveMonitorSnapshot(monitorFixture(task.id, "W-kept", { output: 1234 }));
    first.close();
    const reopened = new Store(path);
    expect(reopened.monitorSnapshot("W-kept")).toMatchObject({
      taskId: task.id,
      output: 1234,
      reasoning: 5,
      sources: 2,
      contextTokens: 1200,
      incomplete: false,
    });
    expect(reopened.task(task.id).status).toBe("queued");
    reopened.close();
  });
});

describe("task tags", () => {
  it("adds the tags column once to an old database without classifying existing tasks", async () => {
    const path = join(await tempDir(), "legacy-tags.sqlite"),
      legacy = new Database(path);
    legacy.exec(`
      CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, confirmedGoal TEXT NOT NULL, criteria TEXT NOT NULL, attachmentIds TEXT NOT NULL DEFAULT '[]', originMainSessionId TEXT NOT NULL, relatedTaskId TEXT, goalRevision INTEGER NOT NULL, status TEXT NOT NULL, phase TEXT NOT NULL, pauseReason TEXT, worktree TEXT, changeName TEXT NOT NULL, changeRoot TEXT, baseSha TEXT, baseBranch TEXT, commitSha TEXT, mergeSha TEXT, artifacts TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    `);
    legacy.prepare(`
      INSERT INTO tasks (id, title, confirmedGoal, criteria, attachmentIds, originMainSessionId, relatedTaskId, goalRevision, status, phase, pauseReason, worktree, changeName, changeRoot, baseSha, baseBranch, commitSha, mergeSha, artifacts, result, createdAt, updatedAt)
      VALUES ('T-legacy', 'Old task', 'Old goal', '["Old criterion"]', '[]', 'S-legacy', NULL, 3, 'paused', '已暂停', '等待用户', NULL, 'old-change', NULL, NULL, NULL, NULL, NULL, '{}', NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `).run();
    legacy.close();

    const upgraded = new Store(path),
      columns = upgraded.raw
        .prepare("PRAGMA table_info(tasks)")
        .all() as { name: string }[],
      original = upgraded.task("T-legacy");
    expect(columns.filter((column) => column.name === "tags")).toHaveLength(1);
    expect(original).toMatchObject({
      title: "Old task",
      goalRevision: 3,
      status: "paused",
      tags: [],
    });
    upgraded.close();

    const reopened = new Store(path),
      again = reopened.raw
        .prepare("PRAGMA table_info(tasks)")
        .all() as { name: string }[];
    expect(again.filter((column) => column.name === "tags")).toHaveLength(1);
    expect(reopened.task("T-legacy").tags).toEqual([]);
    reopened.close();
  });

  it("persists tags across restart, skips unchanged writes and publishes hidden task facts after commit", async () => {
    const path = join(await tempDir(), "tags.sqlite"),
      store = new Store(path),
      task = store.insertTask(taskFixture(store, { status: "running" }));
    const published: { committed: boolean; hideFromLog: unknown; tags?: string[] }[] = [];
    store.onEvent((event) => {
      if (event.kind !== "task" || !event.data.task) return;
      published.push({
        committed: !store.raw.inTransaction,
        hideFromLog: event.data.hideFromLog,
        tags: (event.data.task as { tags?: string[] }).tags,
      });
    });
    const updated = store.setTaskTags(task.id, ["聊天", "UX"]);
    expect(updated).toMatchObject({
      id: task.id,
      status: "running",
      updatedAt: task.updatedAt,
      tags: ["聊天", "UX"],
    });
    expect(published).toEqual([
      { committed: true, hideFromLog: true, tags: ["聊天", "UX"] },
    ]);
    expect(store.setTaskTags(task.id, ["聊天", "UX"])).toMatchObject({
      updatedAt: task.updatedAt,
      tags: ["聊天", "UX"],
    });
    expect(published).toHaveLength(1);
    store.close();

    const reopened = new Store(path);
    expect(reopened.task(task.id)).toMatchObject({
      status: "running",
      updatedAt: task.updatedAt,
      tags: ["聊天", "UX"],
    });
    reopened.close();
  });
});

describe("durable task facts", () => {
  it("persists tasks and marks missing executions interrupted after restart", async () => {
    const path = join(await tempDir(), "state.sqlite");
    const store = new Store(path);
    const task = store.insertTask(taskFixture(store, { status: "running" }));
    store.putExecution({
      id: newId("W"),
      taskId: task.id,
      sessionId: task.originMainSessionId,
      role: "worker",
      name: "Coder",
      model: "test/model",
      thinkingLevel: "high",
      status: "running",
      assignment: "Code",
      result: null,
      createdAt: now(),
      updatedAt: now(),
    });
    store.close();
    const restored = new Store(path);
    restored.markInterrupted();
    expect(restored.task(task.id).status).toBe("paused");
    expect(restored.task(task.id).originMainSessionId).toBe(
      task.originMainSessionId,
    );
    expect(restored.executions(task.id)[0]?.status).toBe("paused");
    expect(restored.executions(task.id)[0]?.thinkingLevel).toBe("high");
    expect(
      restored.eventList(task.id).find((event) => event.data.execution)?.data
        .execution,
    ).toMatchObject({ thinkingLevel: "high" });
    expect(restored.eventList(task.id).length).toBeGreaterThan(0);
    restored.close();
  });
  it("adds the thinking column to existing executions without inventing historical levels", async () => {
    const path = join(await tempDir(), "legacy.sqlite"),
      legacy = new Database(path);
    legacy.exec(`
      CREATE TABLE executions (id TEXT PRIMARY KEY, taskId TEXT, sessionId TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL, assignment TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    `);
    legacy.prepare("INSERT INTO executions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      "W-legacy", "T-legacy", "S-legacy", "worker", "Original worker",
      "test/legacy", "completed", "Original assignment", "Original result", now(), now(),
    );
    legacy.close();

    const upgraded = new Store(path),
      original = upgraded.executions()[0]!;
    expect(original).toMatchObject({
      id: "W-legacy", name: "Original worker", result: "Original result",
      thinkingLevel: null,
    });
    upgraded.putExecution({ ...original, id: "W-new", thinkingLevel: "high" });
    upgraded.close();

    const reopened = new Store(path);
    expect(reopened.executions().map((execution) => [execution.id, execution.thinkingLevel])).toEqual([
      ["W-legacy", null], ["W-new", "high"],
    ]);
    reopened.close();
  });
  it("publishes changes after commit and keeps conversations separate", () => {
    const store = new Store(":memory:");
    const a = store.createSession("A"),
      b = store.createSession("B");
    const committed: boolean[] = [];
    store.onEvent(() => committed.push(!store.raw.inTransaction));
    store.message(a.id, "assistant", "Only A");
    expect(store.messages(a.id)).toHaveLength(1);
    expect(store.messages(b.id)).toHaveLength(0);
    expect(committed.every(Boolean)).toBe(true);
    expect(
      store.eventList().find((event) => event.kind === "message")?.data
        .sessionName,
    ).toBe("A");
    const task = store.insertTask(taskFixture(store));
    expect(store.createSession("Task view", task.id).id).toBe(
      store.createSession("Another entry", task.id).id,
    );
    expect(() => store.insertTask(task)).toThrow();
    expect(store.listTasks()).toHaveLength(1);
    store.close();
  });
  it("persists message types, upgrades old tables once and normalizes old events", async () => {
    const path = join(await tempDir(), "state.sqlite"),
      stamp = now(),
      legacy = new Database(path);
    legacy.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL, target TEXT NOT NULL, taskId TEXT, sdkSessionFile TEXT, pendingProposal TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
      CREATE TABLE messages (id TEXT PRIMARY KEY, sessionId TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, proposal TEXT, delivery TEXT, taskId TEXT, createdAt TEXT NOT NULL);
    `);
    legacy
      .prepare(
        "INSERT INTO sessions VALUES (?, ?, 'main', NULL, NULL, NULL, ?, ?)",
      )
      .run("S-legacy", "Legacy", stamp, stamp);
    legacy
      .prepare("INSERT INTO messages VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?)")
      .run("msg-legacy", "S-legacy", "assistant", "Existing reply", stamp);
    legacy.close();
    const store = new Store(path),
      columns = store.raw
        .prepare("PRAGMA table_info(messages)")
        .all() as { name: string }[];
    expect(columns.filter((column) => column.name === "type")).toHaveLength(1);
    expect(store.messages("S-legacy")[0]).toMatchObject({
      content: "Existing reply",
      type: "normal",
    });
    store.raw
      .prepare(
        "INSERT INTO events (taskId, sessionId, actorId, role, kind, summary, model, data, createdAt) VALUES (NULL, ?, NULL, NULL, 'message', 'old', NULL, ?, ?)",
      )
      .run(
        "S-legacy",
        JSON.stringify({
          message: {
            id: "msg-legacy",
            sessionId: "S-legacy",
            role: "assistant",
            content: "Existing reply",
            proposal: null,
            delivery: null,
            taskId: null,
            createdAt: stamp,
          },
        }),
        stamp,
      );
    expect(
      (store.eventList()[0]!.data.message as { type: string }).type,
    ).toBe("normal");
    const delivered: boolean[] = [];
    store.onEvent((event) => {
      if (event.kind === "message") delivered.push(!store.raw.inTransaction);
    });
    store.message("S-legacy", "assistant", "Important", { type: "attention" });
    expect(delivered).toEqual([true]);
    store.close();
    const restored = new Store(path);
    const reopened = restored.raw
      .prepare("PRAGMA table_info(messages)")
      .all() as { name: string }[];
    expect(reopened.filter((column) => column.name === "type")).toHaveLength(1);
    expect(
      restored.messages("S-legacy").map((message) => message.type),
    ).toEqual(["normal", "attention"]);
    restored.close();
  });
});
