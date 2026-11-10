import { describe, it, expect } from "vitest";
import { join } from "node:path";
import Database from "better-sqlite3";
import { Store, newId, now } from "../src/server/store.js";
import { taskFixture, tempDir } from "./helpers.js";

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
    const task = store.insertTask(taskFixture(store));
    expect(store.createSession("Task view", task.id).id).toBe(
      store.createSession("Another entry", task.id).id,
    );
    expect(() => store.insertTask(task)).toThrow();
    expect(store.listTasks()).toHaveLength(1);
    store.close();
  });
});
