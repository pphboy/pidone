import { expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { buildServer } from "../src/server/app.js";
import { loadSettings } from "../src/server/config.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { registerRuntimeRoutes } from "../src/server/routes.js";
import { testModelConnection } from "../src/server/model-test.js";
import { projectModelUsage } from "../src/server/model-usage.js";
import { controlledFactory } from "./fakes.js";
import { tempDir, testConfig } from "./helpers.js";
import { anthropicTextResponse as success } from "./model-http.js";

const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
const input = { protocol: "anthropic" as const, baseUrl: "https://example.test", modelId: "test-model", apiKey: "secret-model-api-test-key" };
async function appFixture() {
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "unused");
  const runtime = new Runtime(config, store, controlled.factory);
  const app = await buildServer(config, store, { logger: false, onClose: async () => { await runtime.close(); store.close(); } });
  registerRuntimeRoutes(app, runtime);
  return { app, runtime, store, controlled };
}
it("validates local model APIs, redacts reads, and rejects stale or invalid mutations", async () => {
  const { app, runtime, store } = await appFixture();
  try {
    expect((await app.inject({ url: "/api/model-settings", headers })).statusCode).toBe(200);
    for (const url of ["/api/models", "/api/model-settings", "/api/models/test"])
      expect((await app.inject({ method: "POST", url, headers: { ...headers, origin: "https://untrusted.example" }, payload: {} })).statusCode).toBe(403);
    expect((await app.inject({ url: "/api/model-settings?path=/tmp/other", headers })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/models", headers, payload: { ...input, expectedRevision: 0, path: "/tmp/other" } })).statusCode).toBe(400);
    const created = await app.inject({ method: "POST", url: "/api/models", headers, payload: { ...input, expectedRevision: 0 } });
    expect(created.statusCode).toBe(200);
    expect(created.body).not.toContain(input.apiKey);
    const saved = created.json();
    expect(saved.models[0].hasApiKey).toBe(true);
    expect(store.eventList().at(-1)?.data.modelSettings).toBe(true);
    const update = await app.inject({ method: "POST", url: "/api/models", headers, payload: { id: saved.defaultModelId, expectedRevision: 1, protocol: "openai", baseUrl: "https://other.example.test/v1", modelId: "new-name" } });
    expect(update.statusCode).toBe(200);
    const stale = await app.inject({ method: "POST", url: "/api/model-settings", headers, payload: { expectedRevision: 1, roles: { worker: saved.defaultModelId } } });
    expect(stale.statusCode).toBe(409);
    const invalid = await app.inject({ method: "POST", url: "/api/model-settings", headers, payload: { expectedRevision: 2, roles: { worker: "absent" } } });
    expect(invalid.statusCode).toBe(400);
    expect(runtime.factory.modelSettingsStore.read().models[0]!.apiKey).toBe(input.apiKey);
    const read = await app.inject({ url: "/api/model-settings", headers });
    expect(read.body).not.toContain(input.apiKey); expect(read.json().revision).toBe(2);
  } finally { await app.close(); }
});
it("tests a draft through real HTTP without changing settings or creating work, and redacts failures", async () => {
  const { app, runtime, store, controlled } = await appFixture();
  const errors = vi.spyOn(app.log, "error");
  let mode: "success" | "auth" | "model" = "success", count = 0;
  const seenKeys: (string | undefined)[] = [];
  const server = createServer(async (request, reply) => {
    for await (const _chunk of request) { /* consume request */ }
    count++; seenKeys.push(request.headers["x-api-key"] as string | undefined);
    if (mode === "success") { reply.writeHead(200, { "Content-Type": "text/event-stream" }); reply.end(success()); }
    else { reply.writeHead(mode === "auth" ? 401 : 404, { "Content-Type": "application/json" }); reply.end(JSON.stringify({ error: { type: mode === "auth" ? "authentication_error" : "not_found_error", message: `denied ${input.apiKey}` } })); }
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No server");
  const draft = { ...input, baseUrl: `http://127.0.0.1:${address.port}` };
  try {
    const previous = runtime.factory.modelSettingsStore.public();
    const before = { events: store.eventList().length, sessions: store.sessions().length, tasks: store.listTasks().length, executions: store.executions().length };
    let result = await app.inject({ method: "POST", url: "/api/models/test", headers, payload: draft });
    expect(result.statusCode).toBe(200); expect(result.json().success).toBe(true); expect(count).toBe(1);
    expect(runtime.factory.modelSettingsStore.public()).toEqual(previous);
    expect({ events: store.eventList().length, sessions: store.sessions().length, tasks: store.listTasks().length, executions: store.executions().length }).toEqual(before);
    expect(controlled.inputs).toEqual([]);
    expect(projectModelUsage(store, null)).toEqual({ total: null, models: [] });
    const saved = runtime.factory.modelSettingsStore.save({ ...draft, expectedRevision: 0 });
    result = await app.inject({ method: "POST", url: "/api/models/test", headers, payload: { id: saved.defaultModelId, protocol: draft.protocol, baseUrl: draft.baseUrl, modelId: draft.modelId } });
    expect(result.statusCode).toBe(200); expect(seenKeys.at(-1)).toBe(input.apiKey);
    for (const failing of ["auth", "model"] as const) {
      mode = failing; const calls = count;
      result = await app.inject({ method: "POST", url: "/api/models/test", headers, payload: draft });
      expect(result.statusCode).toBe(502); expect(result.json().code).toBe(failing === "auth" ? "MODEL_TEST_AUTH" : "MODEL_TEST_MODEL");
      expect(result.body).not.toContain(input.apiKey); expect(count).toBe(calls + 1);
    }
    expect(projectModelUsage(store, null)).toEqual({ total: null, models: [] });
    expect(runtime.factory.modelSettingsStore.public()).toEqual(saved);
    expect(JSON.stringify(store.eventList())).not.toContain(input.apiKey);
    expect(errors).not.toHaveBeenCalled();
    const invalid = await app.inject({ method: "POST", url: "/api/models/test", headers, payload: { ...draft, baseUrl: "invalid" } });
    expect(invalid.statusCode).toBe(400);
  } finally {
    server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); await app.close();
  }
});
it("bounds Test timeout, cancellation, and refused connections without retrying", async () => {
  let calls = 0;
  const server = createServer(async (request) => { calls++; for await (const _chunk of request) { /* keep response pending */ } });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No server");
  const connection = { ...input, id: "test-boundary", baseUrl: `http://127.0.0.1:${address.port}` };
  try {
    await expect(testModelConnection(connection, { timeoutMs: 100 })).rejects.toMatchObject({ code: "MODEL_TEST_TIMEOUT" });
    expect(calls).toBeLessThanOrEqual(1);
    const controller = new AbortController();
    const pending = testModelConnection(connection, { signal: controller.signal });
    const rejected = expect(pending).rejects.toMatchObject({ code: "MODEL_TEST_CANCELLED" });
    controller.abort(); await rejected;
    await expect(testModelConnection({ ...connection, baseUrl: "http://127.0.0.1:1" })).rejects.toMatchObject({ code: "MODEL_TEST_FAILED" });
  } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
});
