import { describe, it, expect } from "vitest";
import { AgentFactory } from "../src/server/agents.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { Runtime } from "../src/server/runtime.js";
import { Store, newId, now } from "../src/server/store.js";
import { taskFixture, tempDir, testConfig } from "./helpers.js";
import type { TaskMonitorView } from "../src/shared/contracts.js";

async function fixture() {
  const config = testConfig(await tempDir(), await tempDir(), 4310),
    store = new Store(":memory:"),
    factory = new AgentFactory(config, store),
    runtime = new Runtime(config, store, factory),
    app = await buildServer(config, store, {
      logger: false,
      snapshot: () => runtime.snapshot(),
    });
  registerRuntimeRoutes(app, runtime);
  const get = (path: string, headers: Record<string, string> = {}) =>
    app.inject({
      method: "GET",
      url: path,
      headers: {
        host: "127.0.0.1:4310",
        origin: "http://127.0.0.1:4310",
        ...headers,
      },
    });
  return {
    config,
    store,
    runtime,
    app,
    get,
    close: async () => {
      await app.close();
      await runtime.close();
      store.close();
    },
  };
}

describe("GET /api/projects/P-000000000001/tasks/:id/monitor", () => {
  it("returns an unrecorded state without inventing zero usage", async () => {
    const f = await fixture();
    try {
      const task = f.store.insertTask(taskFixture(f.store, { status: "paused" })),
        session = f.store.createSession(task.title, task.id);
      f.store.putExecution({
        id: newId("W"),
        taskId: task.id,
        sessionId: session.id,
        role: "worker",
        name: "Historical",
        model: "test/model",
        thinkingLevel: "low",
        status: "completed",
        assignment: "SECRET assignment body",
        result: "Public result",
        createdAt: now(),
        updatedAt: now(),
      });
      const response = await f.get(`/api/projects/P-000000000001/tasks/${task.id}/monitor`);
      expect(response.statusCode).toBe(200);
      const body = response.json() as TaskMonitorView;
      expect(body.state).toBe("unrecorded");
      expect(body.usage).toBeNull();
      expect(body.executions).toHaveLength(1);
      expect(body.executions[0]).toMatchObject({
        name: "Historical",
        usage: null,
        usageStatus: "unrecorded",
      });
      expect(JSON.stringify(body)).not.toContain("SECRET assignment body");
      expect(JSON.stringify(body)).not.toContain("baselineEntryId");
      expect(JSON.stringify(body)).not.toContain("latestEntryId");
    } finally {
      await f.close();
    }
  });

  it("is read-only for tasks, sessions, events and model configuration", async () => {
    const f = await fixture();
    try {
      const task = f.store.insertTask(taskFixture(f.store, { status: "running" })),
        session = f.store.createSession(task.title, task.id),
        execution = {
          id: newId("W"),
          taskId: task.id,
          sessionId: session.id,
          role: "worker" as const,
          name: "Coder",
          model: "test/model",
          thinkingLevel: "high" as const,
          status: "completed" as const,
          assignment: "Code",
          result: null,
          createdAt: now(),
          updatedAt: now(),
        };
      f.store.putExecution(execution);
      f.store.saveMonitorSnapshot({
        executionId: execution.id,
        taskId: task.id,
        sessionId: "S-sdk",
        baselineEntryId: "old-entry",
        latestEntryId: "new-entry",
        startedAt: execution.createdAt,
        sampledAt: now(),
        finishedAt: execution.updatedAt,
        input: 10,
        output: 5,
        cacheRead: 20,
        cacheWrite: 1,
        reasoning: null,
        sources: 1,
        compactions: 0,
        contextTokens: 100,
        contextWindow: 1000,
        contextSampledAt: now(),
        incomplete: false,
      });
      const tasks = f.store.listTasks().length,
        sessions = f.store.sessions().length,
        seq = f.store.lastSeq,
        checks = f.store.checks(task.id).length;
      const response = await f.get(`/api/projects/P-000000000001/tasks/${task.id}/monitor`);
      expect(response.statusCode).toBe(200);
      const body = response.json() as TaskMonitorView;
      expect(body.usage?.total).toBe(36);
      expect(body.state).toBe("recorded");
      expect(body.delivery.filesComplete).toBe(false);
      expect(body.delivery.filesNote).toContain("工作区");
      expect(f.store.listTasks()).toHaveLength(tasks);
      expect(f.store.sessions()).toHaveLength(sessions);
      expect(f.store.lastSeq).toBe(seq);
      expect(f.store.checks(task.id)).toHaveLength(checks);
    } finally {
      await f.close();
    }
  });

  it("reports missing targets and storage failures without returning fake statistics", async () => {
    const f = await fixture();
    try {
      const missing = await f.get("/api/projects/P-000000000001/tasks/T-missing/monitor");
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toMatchObject({ code: "TASK_NOT_FOUND" });
      expect((await f.get("/api/projects/P-000000000001/tasks/T-missing/monitor", {
        host: "example.com",
      })).statusCode).toBe(403);

      const task = f.store.insertTask(taskFixture(f.store));
      f.store.monitorData = () => {
        throw new Error("database unavailable");
      };
      const failed = await f.get(`/api/projects/P-000000000001/tasks/${task.id}/monitor`);
      expect(failed.statusCode).toBe(500);
      expect(failed.json()).toMatchObject({ code: "INTERNAL_ERROR" });
      expect(JSON.stringify(failed.json())).not.toContain("usage");
    } finally {
      await f.close();
    }
  });
});
