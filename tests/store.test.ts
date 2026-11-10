import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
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
