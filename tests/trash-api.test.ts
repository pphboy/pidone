import { it, expect } from "vitest";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { loadSettings } from "../src/server/config.js";
import { controlledFactory } from "./fakes.js";
import { taskFixture, tempDir, testConfig as serverConfig } from "./helpers.js";
import { now } from "../src/server/store.js";

const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };

async function fixture() {
  const config = serverConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "Response");
  const runtime = new Runtime(config, store, controlled.factory);
  const app = await buildServer(config, store, {
    logger: false,
    snapshot: () => runtime.snapshot(),
  });
  registerRuntimeRoutes(app, runtime);
  const request = (
    method: "GET" | "POST",
    url: string,
    payload?: unknown,
    requestHeaders = headers,
  ) => app.inject({ method, url, payload: payload as never, headers: requestHeaders });
  return {
    store,
    runtime,
    controlled,
    request,
    close: async () => {
      await runtime.close();
      await app.close();
      store.close();
    },
  };
}

it("serves the project recycle bin and keeps by-ID detail access with real final results", async () => {
  const f = await fixture();
  try {
    const task = f.store.insertTask(taskFixture(f.store, { status: "paused" }));
    expect((await f.request("GET", "/api/projects/P-000000000001/tasks/trash")).json()).toEqual([]);
    const deleted = await f.request("POST", `/api/projects/P-000000000001/tasks/${task.id}/delete`);
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toMatchObject({
      id: task.id,
      status: "paused",
      deletedAt: expect.any(String),
    });
    const trash = await f.request("GET", "/api/projects/P-000000000001/tasks/trash");
    expect(trash.json()).toMatchObject([{ id: task.id, deletedAt: expect.any(String) }]);
    expect((await f.request("GET", "/api/projects/P-000000000001/snapshot")).json().tasks).toEqual([]);
    const view = await f.request("GET", `/api/projects/P-000000000001/tasks/${task.id}`);
    expect(view.statusCode).toBe(200);
    expect(view.json()).toMatchObject({ id: task.id, deletedAt: expect.any(String) });
    expect((await f.request("GET", `/api/projects/P-000000000001/tasks/${task.id}/monitor`)).statusCode).toBe(200);

    const restored = await f.request("POST", `/api/projects/P-000000000001/tasks/${task.id}/restore`);
    expect(restored.json()).toMatchObject({ id: task.id, status: "paused", deletedAt: null });
    expect(f.controlled.runs).toEqual([]);
    expect((await f.request("GET", "/api/projects/P-000000000001/tasks/trash")).json()).toEqual([]);
    expect((await f.request("GET", "/api/projects/P-000000000001/snapshot")).json().tasks).toMatchObject([{ id: task.id }]);
  } finally {
    await f.close();
  }
});

it("rejects untrusted sources and invalid or unconfirmed permanent deletion without removing records", async () => {
  const f = await fixture();
  try {
    const task = f.store.insertTask(taskFixture(f.store, { status: "paused" }));
    expect(
      (
        await f.request("POST", `/api/projects/P-000000000001/tasks/${task.id}/delete`, undefined, {
          ...headers,
          origin: "https://untrusted.example",
        })
      ).statusCode,
    ).toBe(403);
    expect((await f.request("POST", "/api/projects/P-000000000001/tasks/T-missing/delete")).statusCode).toBe(404);
    expect(
      (await f.request("POST", `/api/projects/P-000000000001/tasks/${task.id}/purge`, { confirmed: true })).statusCode,
    ).toBe(409);
    await f.request("POST", `/api/projects/P-000000000001/tasks/${task.id}/delete`);
    expect((await f.request("POST", `/api/projects/P-000000000001/tasks/${task.id}/purge`, {})).statusCode).toBe(400);
    expect((await f.request("POST", `/api/projects/P-000000000001/tasks/${task.id}/purge`, { confirmed: false })).statusCode).toBe(400);
    expect(() => f.store.task(task.id)).not.toThrow();
    const purged = await f.request("POST", `/api/projects/P-000000000001/tasks/${task.id}/purge`, { confirmed: true });
    expect(purged.statusCode).toBe(200);
    expect(purged.json()).toEqual({ taskId: task.id, purged: true });
    expect(() => f.store.task(task.id)).toThrow("找不到这个 Task");
    expect((await f.request("GET", `/api/projects/P-000000000001/tasks/${task.id}`)).statusCode).toBe(404);
    expect((await f.request("GET", "/api/projects/P-000000000001/tasks/trash")).json()).toEqual([]);
    expect((await f.request("POST", `/api/projects/P-000000000001/tasks/${task.id}/restore`)).statusCode).toBe(404);
  } finally {
    await f.close();
  }
});

it("keeps the existing pause response contract alongside the new operations", async () => {
  const f = await fixture();
  try {
    const running = f.store.insertTask(taskFixture(f.store, { status: "paused" }));
    const paused = await f.request("POST", `/api/projects/P-000000000001/tasks/${running.id}/pause`);
    expect(paused.statusCode).toBe(202);
    expect(paused.json()).toEqual({ accepted: true });
    const completed = f.store.insertTask(
      taskFixture(f.store, {
        status: "completed",
        phase: "已验证并交付",
        result: {
          summary: "Delivered",
          url: "http://127.0.0.1:9999",
          commitSha: "abc",
          mergeSha: "abc",
          checks: [],
          deliveredAt: now(),
          previewStatus: "running",
        },
      }),
    );
    const rejected = await f.request("POST", `/api/projects/P-000000000001/tasks/${completed.id}/pause`);
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json().code).toBe("TASK_COMPLETED");
  } finally {
    await f.close();
  }
});
