import { expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { loadSettings, serviceConfig } from "../src/server/config.js";
import { buildServer as buildServiceServer } from "../src/server/app.js";
import { ProjectRegistry, prepareServiceRoot } from "../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../src/server/project-runtime.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { testModelConnection } from "../src/server/model-test.js";
import { projectModelUsage } from "../src/server/model-usage.js";
import { controlledFactory } from "./fakes.js";
import { tempDir, testConfig } from "./helpers.js";
import { anthropicTextResponse as success } from "./model-http.js";

const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
const input = { protocol: "anthropic" as const, baseUrl: "https://example.test", modelId: "test-model", apiKey: "secret-model-api-test-key" };
async function appFixture(sharedLibrary = false) {
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  if (sharedLibrary) config.globalModelSettingsFile = join(root, "model-settings.sqlite");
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
    expect((await app.inject({ url: "/api/projects/P-000000000001/model-settings", headers })).statusCode).toBe(200);
    for (const url of ["/api/projects/P-000000000001/models", "/api/projects/P-000000000001/model-settings", "/api/projects/P-000000000001/models/test"])
      expect((await app.inject({ method: "POST", url, headers: { ...headers, origin: "https://untrusted.example" }, payload: {} })).statusCode).toBe(403);
    expect((await app.inject({ url: "/api/projects/P-000000000001/model-settings?path=/tmp/other", headers })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models", headers, payload: { ...input, expectedRevision: 0, path: "/tmp/other" } })).statusCode).toBe(400);
    const created = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models", headers, payload: { ...input, expectedRevision: 0 } });
    expect(created.statusCode).toBe(200);
    expect(created.body).not.toContain(input.apiKey);
    const saved = created.json();
    expect(saved.models[0].hasApiKey).toBe(true);
    expect(store.eventList().at(-1)?.data.modelSettings).toBe(true);
    const update = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models", headers, payload: { id: saved.defaultModelId, expectedRevision: 1, protocol: "openai", baseUrl: "https://other.example.test/v1", modelId: "new-name" } });
    expect(update.statusCode).toBe(200);
    const stale = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/model-settings", headers, payload: { expectedRevision: 1, roles: { worker: saved.defaultModelId } } });
    expect(stale.statusCode).toBe(409);
    const invalid = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/model-settings", headers, payload: { expectedRevision: 2, roles: { worker: "absent" } } });
    expect(invalid.statusCode).toBe(400);
    expect(runtime.factory.modelSettingsStore.read().models[0]!.apiKey).toBe(input.apiKey);
    const read = await app.inject({ url: "/api/projects/P-000000000001/model-settings", headers });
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
    else { reply.writeHead(mode === "auth" ? 401 : 404, { "Content-Type": "application/json" }); reply.end(JSON.stringify({ error: { type: mode === "auth" ? "authentication_error" : "not_found_error", message: `denied ${input.apiKey} ${seenKeys.at(-1)}` } })); }
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No server");
  const draft = { ...input, contextWindow: 1_000_000, baseUrl: `http://127.0.0.1:${address.port}` };
  try {
    const previous = runtime.factory.modelSettingsStore.public();
    const before = { events: store.eventList().length, sessions: store.sessions().length, tasks: store.listTasks().length, executions: store.executions().length };
    let result = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models/test", headers, payload: draft });
    expect(result.statusCode).toBe(200); expect(result.json().success).toBe(true); expect(count).toBe(1);
    expect(runtime.factory.modelSettingsStore.public()).toEqual(previous);
    expect({ events: store.eventList().length, sessions: store.sessions().length, tasks: store.listTasks().length, executions: store.executions().length }).toEqual(before);
    expect(controlled.inputs).toEqual([]);
    expect(projectModelUsage(store, null)).toEqual({ total: null, models: [] });
    const saved = runtime.factory.modelSettingsStore.save({ ...draft, expectedRevision: 0 });
    result = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models/test", headers, payload: { id: saved.defaultModelId, protocol: draft.protocol, baseUrl: draft.baseUrl, modelId: draft.modelId } });
    expect(result.statusCode).toBe(200); expect(seenKeys.at(-1)).toBe(input.apiKey);
    for (const failing of ["auth", "model"] as const) {
      mode = failing; const calls = count;
      result = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models/test", headers, payload: draft });
      expect(result.statusCode).toBe(502); expect(result.json().code).toBe(failing === "auth" ? "MODEL_TEST_AUTH" : "MODEL_TEST_MODEL");
      expect(result.body).not.toContain(input.apiKey); expect(count).toBe(calls + 1);
    }
    expect(projectModelUsage(store, null)).toEqual({ total: null, models: [] });
    const replacement = "temporary-test-key";
    const edited = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models/test", headers,
      payload: { ...draft, id: saved.defaultModelId, apiKey: replacement } });
    expect(edited.json().code).toBe("MODEL_TEST_MODEL");
    expect(edited.body).not.toContain(replacement);
    expect(edited.body).not.toContain(input.apiKey);
    expect(runtime.factory.modelSettingsStore.public()).toEqual(saved);
    expect(JSON.stringify(store.eventList())).not.toContain(input.apiKey);
    expect(errors).not.toHaveBeenCalled();
    const invalid = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models/test", headers, payload: { ...draft, baseUrl: "invalid" } });
    expect(invalid.statusCode).toBe(400);
  } finally {
    server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); await app.close();
  }
});
it.each(["anthropic", "openai"] as const)("tests managed %s references through literal loopback headers", async protocol => {
  const { app, runtime, store } = await appFixture();
  const name = "gateway2", altName = "_testGateway3", key = "!fixture ${OTHER_TEST_KEY} $$ !", alt = "next-$OTHER_TEST_KEY";
  // Stub the would-be second reference to prove it is not expanded.
  vi.stubEnv("OTHER_TEST_KEY", "must-not-appear");
  vi.stubEnv(name, undefined);
  vi.stubEnv(altName, alt);
  const calls: { path?: string; auth?: string | string[]; key?: string | string[] }[] = [];
  let reject = false;
  const server = createServer(async (request, reply) => {
    for await (const _chunk of request) { /* drain request */ }
    calls.push({ path: request.url?.split("?", 1)[0], auth: request.headers.authorization, key: request.headers["x-api-key"] });
    if (reject) {
      reply.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({
        error: { type: "authentication_error", message: `denied ${key} ${alt}` },
      }));
    } else {
      const body = protocol === "anthropic" ? success() : `data: ${JSON.stringify({ id: "test", object: "chat.completion.chunk", model: "test-model",
        choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
      reply.writeHead(200, { "Content-Type": "text/event-stream" }).end(body);
    }
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No server");
  const ref = "${gateway2}", altRef = "${_testGateway3}";
  const draft = { ...input, protocol, baseUrl: `http://127.0.0.1:${address.port}/api`, apiKey: ref };
  const models = "/api/projects/P-000000000001/models";
  const post = (payload: object, path = `${models}/test`) => app.inject({ method: "POST", url: path, headers, payload });
  const auth = (value: string) => protocol === "anthropic" ? { key: value, auth: undefined } : { auth: `Bearer ${value}`, key: undefined };
  try {
    const created = await post({ ...draft, expectedRevision: 0 }, models);
    expect(created.statusCode).toBe(200);
    expect(created.body).not.toContain(ref);
    const edit = { ...draft, id: created.json().defaultModelId, apiKey: undefined };
    for (const value of [undefined, "", "  \t  "]) {
      vi.stubEnv(name, value);
      const denied = await post(edit);
      expect(denied.statusCode).toBe(400);
      expect(denied.json()).toEqual({ code: "API_KEY_ENV_UNAVAILABLE", message: expect.stringContaining("启动 PiDone") });
    }
    for (const apiKey of ["!invalid fixture", "$gateway2", "${gateway2:-fallback}", "prefix${gateway2}", "$(fixture)"]) {
      for (const path of [`${models}/test`, models]) {
        const result = await post({ ...edit, apiKey, ...(path === models ? { expectedRevision: 1 } : {}) }, path);
        expect(result.json().code).toBe("API_KEY_INVALID_SYNTAX");
        expect(result.body).not.toContain(apiKey);
      }
    }
    expect(calls).toEqual([]);
    // A replacement works even while the previous variable is unavailable.
    expect((await post({ ...edit, apiKey: altRef })).json().success).toBe(true);
    vi.stubEnv(name, key);
    expect((await post(edit)).json().success).toBe(true);
    expect((await post(draft)).json().success).toBe(true);
    reject = true;
    const denied = await post({ ...edit, apiKey: altRef });
    expect(denied.json().code).toBe("MODEL_TEST_AUTH");
    expect(denied.json().message).toContain("denied [REDACTED] [REDACTED]");
    for (const secret of [key, alt]) expect(denied.body).not.toContain(secret);
    expect(calls).toEqual([alt, key, key, alt].map(value => ({
      path: protocol === "anthropic" ? "/api/v1/messages" : "/api/chat/completions", ...auth(value),
    })));
    expect(runtime.factory.modelSettingsStore.read().models[0]!.apiKey).toBe(ref);
    expect(JSON.stringify(store.eventList())).not.toContain(key);
    expect(JSON.stringify(store.eventList())).not.toContain(alt);
  } finally {
    vi.unstubAllEnvs();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await app.close();
  }
});

it("classifies only structured pre-response transport failures as connection failures, without retrying", async () => {
  const connection = { ...input, id: "connect-classification" };
  const failureOf = async (pending: Promise<unknown>) => {
    try { await pending; }
    catch (error) { return error as { code: string; message: string }; }
    throw new Error("expected the connection test to fail");
  };
  const rejectWith = (error: unknown) => {
    const calls = vi.fn(async () => { throw error; });
    return { calls, fetch: calls as unknown as typeof fetch };
  };
  const structured = Object.assign(new Error(`fetch failed while using ${input.apiKey}`), { code: "UND_ERR_CONNECT_TIMEOUT" });
  const direct = rejectWith(structured);
  await expect(testModelConnection(connection, { fetch: direct.fetch })).rejects.toMatchObject({ code: "MODEL_TEST_CONNECT", status: 502 });
  expect(direct.calls).toHaveBeenCalledTimes(1);

  // Address-family auto-selection rejects with an AggregateError holding the
  // per-address failures; its nested code still proves no response arrived.
  const aggregate = new AggregateError([
    Object.assign(new Error("first address"), { code: "ECONNREFUSED" }),
    Object.assign(new Error("second address"), { code: "EHOSTUNREACH" }),
  ], `fetch failed ${input.apiKey}`);
  const nested = rejectWith(aggregate);
  await expect(testModelConnection(connection, { fetch: nested.fetch })).rejects.toMatchObject({ code: "MODEL_TEST_CONNECT", status: 502 });
  expect(nested.calls).toHaveBeenCalledTimes(1);

  // An HTTP response whose body repeats the same words is an upstream error,
  // not a connection failure, and it must not be retried.
  const http = vi.fn(async () => new Response(
    JSON.stringify({ error: { type: "overloaded_error", message: `HTTP 503 UND_ERR_CONNECT_TIMEOUT ETIMEDOUT ${input.apiKey}` } }),
    { status: 503, headers: { "content-type": "application/json" } },
  ));
  const httpFailure = await failureOf(testModelConnection(connection, { fetch: http as unknown as typeof fetch }));
  expect(httpFailure).toMatchObject({ code: "MODEL_TEST_FAILED" });
  expect(httpFailure.message).toContain("UND_ERR_CONNECT_TIMEOUT");
  expect(httpFailure.message).not.toContain(input.apiKey);
  expect(http).toHaveBeenCalledTimes(1);

  const auth = await failureOf(testModelConnection({ ...connection, apiKey: "a" }, {
    fetch: (async () => new Response(JSON.stringify({ error: { message: "authentication failed: a" } }),
      { status: 400, headers: { "content-type": "application/json" } })) as typeof fetch,
  }));
  expect(auth.code).toBe("MODEL_TEST_AUTH");
  expect(auth.message).toContain("[REDACTED]");

  // The same text arriving inside an accepted SSE stream stays a stream error.
  const sse = vi.fn(async () => new Response(
    `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: `stream UND_ERR_CONNECT_TIMEOUT ${input.apiKey}` } })}\n\n`,
    { status: 200, headers: { "content-type": "text/event-stream" } },
  ));
  const streamFailure = await failureOf(testModelConnection(connection, { fetch: sse as unknown as typeof fetch }));
  expect(streamFailure).toMatchObject({ code: "MODEL_TEST_FAILED" });
  expect(streamFailure.code).not.toBe("MODEL_TEST_CONNECT");
  expect(streamFailure.message).toContain("UND_ERR_CONNECT_TIMEOUT");
  expect(streamFailure.message).not.toContain(input.apiKey);
  expect(sse).toHaveBeenCalledTimes(1);

  // A structured pre-response failure never leaks the credential either.
  const connectFailure = await failureOf(testModelConnection(connection, { fetch: rejectWith(structured).fetch }));
  expect(connectFailure.code).toBe("MODEL_TEST_CONNECT");
  expect(connectFailure.message).not.toContain(input.apiKey);

  // The deadline and an explicit cancellation stay distinct from a connect
  // failure even when the aborted fetch carries a connection error code.
  const hangingFetch = ((_request: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { code: "UND_ERR_CONNECT_TIMEOUT" })), { once: true });
  })) as typeof fetch;
  await expect(testModelConnection(connection, { fetch: hangingFetch, timeoutMs: 50 })).rejects.toMatchObject({ code: "MODEL_TEST_TIMEOUT", status: 504 });
  const controller = new AbortController();
  const cancelled = testModelConnection(connection, { fetch: hangingFetch, signal: controller.signal });
  controller.abort();
  await expect(cancelled).rejects.toMatchObject({ code: "MODEL_TEST_CANCELLED", status: 499 });
});
it("passes the server-selected transport fetch to the Test route once and maps its failure", async () => {
  const { app, runtime, store } = await appFixture();
  let upstream = 0;
  const server = createServer((request, reply) => {
    upstream++;
    request.resume();
    reply.writeHead(200, { "Content-Type": "text/event-stream" });
    reply.end(success());
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No server");
  const draft = { ...input, contextWindow: 1_000_000, baseUrl: `http://127.0.0.1:${address.port}` };
  try {
    const previous = runtime.factory.modelSettingsStore.public();
    const before = { events: store.eventList().length, sessions: store.sessions().length, executions: store.executions().length };
    const transportCalls: { input: RequestInfo | URL; init?: RequestInit }[] = [];
    const transport = vi.spyOn(runtime.factory.modelTransport, "fetchFor").mockReturnValue((async (request: RequestInfo | URL, init?: RequestInit) => {
      transportCalls.push({ input: request, init });
      return new Response(success(), { headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch);
    let result = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models/test", headers, payload: draft });
    expect(result.statusCode).toBe(200); expect(result.json().success).toBe(true);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(expect.objectContaining({ protocol: draft.protocol, baseUrl: draft.baseUrl, modelId: draft.modelId, apiKey: draft.apiKey }));
    expect(transportCalls).toHaveLength(1);
    // The transport fetch is authoritative: the direct address is never dialed.
    expect(upstream).toBe(0);
    expect(runtime.factory.modelSettingsStore.public()).toEqual(previous);
    expect({ events: store.eventList().length, sessions: store.sessions().length, executions: store.executions().length }).toEqual(before);

    transport.mockReturnValue((async () => new Response(
      JSON.stringify({ error: { type: "overloaded_error", message: `undici UND_ERR_CONNECT_TIMEOUT ${input.apiKey}` } }),
      { status: 503, headers: { "content-type": "application/json" } },
    )) as typeof fetch);
    result = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models/test", headers, payload: draft });
    expect(result.statusCode).toBe(502); expect(result.json().code).toBe("MODEL_TEST_FAILED");
    expect(result.body).toContain("UND_ERR_CONNECT_TIMEOUT");
    expect(result.body).not.toContain(input.apiKey);

    transport.mockReturnValue((async () => { throw Object.assign(new Error(`fetch failed ${input.apiKey}`), { code: "UND_ERR_CONNECT_TIMEOUT" }); }) as typeof fetch);
    result = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models/test", headers, payload: draft });
    expect(result.statusCode).toBe(502); expect(result.json().code).toBe("MODEL_TEST_CONNECT");
    expect(result.body).not.toContain(input.apiKey);
    expect(upstream).toBe(0);
    expect(transport).toHaveBeenCalledTimes(3);
    expect(runtime.factory.modelSettingsStore.public()).toEqual(previous);
    expect({ events: store.eventList().length, sessions: store.sessions().length, executions: store.executions().length }).toEqual(before);
    transport.mockRestore();
  } finally {
    vi.restoreAllMocks();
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

it("keeps omitted windows, resets explicit null and never publishes a saved key", async () => {
  const { app } = await appFixture();
  const post = (payload: object) => app.inject({ method: "POST", url: "/api/projects/P-000000000001/models", headers, payload });
  try {
    const saved = (await post({ ...input, expectedRevision: 0, contextWindow: 350000 })).json();
    const edit = { ...input, id: saved.defaultModelId, apiKey: undefined };
    expect((await post({ ...edit, expectedRevision: 1 })).json().models[0]).toMatchObject({ effectiveWindow: 350000, windowSource: "override" });
    expect((await post({ ...edit, expectedRevision: 2, contextWindow: -1 })).statusCode).toBe(400);
    const reset = await post({ ...edit, expectedRevision: 2, contextWindow: null });
    expect(reset.json().models[0]).toMatchObject({ effectiveWindow: 256000, windowSource: "default", hasApiKey: true });
    expect(reset.body).not.toContain(input.apiKey);
  } finally { await app.close(); }
});


it("deletes through the home API with no running project", async () => {
  const root = await tempDir();
  const config = prepareServiceRoot(serviceConfig(4310, join(root, "app"), join(root, "pi")));
  const registry = new ProjectRegistry(config);
  const openRuntime = vi.fn((...args: ConstructorParameters<typeof Runtime>) => new Runtime(...args));
  const projects = new ProjectRuntimeManager(config, registry, openRuntime);
  const app = await buildServiceServer(config, projects, { logger: false, onClose: async () => registry.close() });
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, headers, payload });
  try {
    expect((await post("/api/models", { ...input, expectedRevision: 0 })).statusCode).toBe(200);
    const created = await post("/api/models", { ...input, baseUrl: "https://other.test", expectedRevision: 1 });
    expect(created.statusCode).toBe(200);
    const id = created.json().models[1].id;
    const deleted = await post("/api/models/delete", { id, expectedRevision: 2 });
    expect(deleted.statusCode, deleted.body).toBe(200);
    const read = await app.inject({ url: "/api/model-settings", headers });
    expect(read.statusCode).toBe(200);
    expect(read.json().revision).toBe(3);
    expect(read.json().models.map((item: { id: string }) => item.id)).not.toContain(id);
    expect((await app.inject({ url: "/api/projects", headers })).json()).toEqual([]);
    expect(openRuntime).not.toHaveBeenCalled();
  } finally { await app.close(); }
});

it("shares strict model deletion between home and project entry points", async () => {
  const { app } = await appFixture(true);
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, headers, payload });
  const home = "/api", project = "/api/projects/P-000000000001";
  try {
    let response = await post(`${home}/models`, { ...input, expectedRevision: 0 });
    expect(response.statusCode).toBe(200);
    response = await post(`${project}/models`, { ...input, baseUrl: "https://other.test", expectedRevision: 1 });
    expect(response.statusCode).toBe(200);
    let settings = response.json(), id = settings.models[1].id;
    for (const payload of [{ id, expectedRevision: 2, secretField: input.apiKey }, { id: "", expectedRevision: 2 }, { id, expectedRevision: -1 }]) {
      response = await post(`${home}/models/delete`, payload);
      expect(response.statusCode).toBe(400); expect(response.body).not.toContain(input.apiKey);
    }
    response = await post(`${home}/models/delete`, { id, expectedRevision: 2 });
    expect(response.statusCode).toBe(200); expect(response.body).not.toContain(input.apiKey);
    expect((await app.inject({ url: `${project}/model-settings`, headers })).json().models).toHaveLength(1);
    response = await post(`${home}/models`, { ...input, baseUrl: "https://third.test", expectedRevision: 3 });
    settings = response.json(); id = settings.models[1].id;
    response = await post(`${project}/models/delete`, { id, expectedRevision: 4 });
    expect(response.statusCode).toBe(200);
    expect((await app.inject({ url: `${home}/model-settings`, headers })).json().models).toHaveLength(1);
  } finally { await app.close(); }
});
