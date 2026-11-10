import { describe, it, expect } from "vitest";
import { join } from "node:path";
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
    expect(restored.eventList(task.id).length).toBeGreaterThan(0);
    restored.close();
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
