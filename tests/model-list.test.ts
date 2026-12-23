import { once } from "node:events";
import { readFile, rm, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { buildServer } from "../src/server/app.js";
import { serviceConfig, serviceModelSettingsFile } from "../src/server/config.js";
import { ProjectRegistry, prepareServiceRoot } from "../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../src/server/project-runtime.js";
import { Runtime } from "../src/server/runtime.js";
import { ServiceLogs } from "../src/server/logs.js";
import { modelListSchema, modelSaveSchema, modelTestSchema, type ModelSettings } from "../src/shared/model-settings.js";
import { waitFor } from "./fakes.js";
import { gitProject, tempDir } from "./helpers.js";

const url = "/api/models/list";
const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
const temporary = "list-temporary-fixture";
const firstKey = "list-first-saved-fixture";
const secondKey = "list-second-saved-fixture";
const raw = `upstream response fixture ${firstKey} ${secondKey} ${temporary}`;
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  const results = await Promise.allSettled(cleanups.splice(0).reverse().map(cleanup => cleanup()));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const result of results) if (result.status === "rejected") throw result.reason;
});

async function fixture(logRequests = false) {
  const root = await tempDir();
  const config = prepareServiceRoot(serviceConfig(4310, join(root, "app"), join(root, "pi")));
  const registry = new ProjectRegistry(config);
  const openRuntime = vi.fn((...args: ConstructorParameters<typeof Runtime>) => new Runtime(...args));
  const projects = new ProjectRuntimeManager(config, registry, openRuntime);
  const changed = vi.spyOn(projects, "broadcast");
  const logs = logRequests ? new ServiceLogs(config.root) : undefined;
  if (logs) {
    await logs.init();
    // Capture the real server log without echoing its contents to the test runner.
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    logs.install();
  }
  const app = await buildServer(config, projects, { logger: logRequests, onClose: async () => registry.close() });
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    try { await app.close(); }
    finally { await logs?.close(); await rm(root, { recursive: true, force: true }); }
  })();
  cleanups.push(close);
  const get = (path = "/api/model-settings") => app.inject({ url: path, headers });
  const post = (payload: object, path = url, override: Record<string, string> = {}) =>
    app.inject({ url: path, method: "POST", headers: { ...headers, ...override }, payload });
  const failureLog = vi.spyOn(app.log, "error");
  return { config, app, projects, get, post, openRuntime, changed, failureLog, logs, close };
}

async function upstream(extraKeys: Record<string, string> = {}) {
  const calls: Array<{
    method?: string; path?: string; bearer: string | boolean; key: string | boolean;
    version?: string | string[]; body: string; finished: boolean; closed: boolean;
  }> = [];
  // Record fixture labels and header presence, never values, in the HTTP evidence.
  const label = (header: string | string[] | undefined, prefix = "") => {
    if (header === undefined) return false;
    if (header === prefix + temporary) return "temporary";
    if (header === prefix + firstKey) return "first";
    if (header === prefix + secondKey) return "second";
    return Object.entries(extraKeys).find(([, value]) => header === prefix + value)?.[0] ?? "unexpected";
  };
  let send = (response: ServerResponse) => response.end(JSON.stringify({ data: [{ id: "Model/Full-ID" }] }));
  const server = createServer(async (request, response) => {
    const call = {
      method: request.method, path: request.url, bearer: label(request.headers.authorization, "Bearer "),
      key: label(request.headers["x-api-key"]), version: request.headers["anthropic-version"], body: "", finished: false, closed: false,
    };
    response.once("finish", () => { call.finished = true; });
    response.once("close", () => { call.closed = true; });
    try {
      for await (const chunk of request) call.body += chunk;
      calls.push(call);
      send(response);
    } catch { response.destroy(); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanups.push(async () => {
    const done = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await done;
  });
  return {
    calls, baseUrl,
    body(status: number, data: string) {
      send = response => response.writeHead(status, { "Content-Type": "application/json" }).end(data);
    },
    redirect(target: string) { send = response => response.writeHead(307, { location: target }).end(raw); },
    reset(afterHeaders = false) {
      send = response => {
        if (afterHeaders) {
          response.writeHead(200, { "Content-Type": "application/json", "Content-Length": "5000" });
          response.write('{"data":[' + raw, () => response.destroy());
        } else response.destroy();
        return response;
      };
    },
    hold(status?: number) {
      send = response => {
        if (status !== undefined) {
          response.writeHead(status, { "Content-Type": "application/json" });
          response.write('{"data":[');
        }
        return response;
      };
    },
  };
}

type Result = Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>["post"]>>;
function expectFailure(result: Result, status: number, code: string) {
  expect(result.statusCode).toBe(status);
  expect(result.headers["cache-control"]).toBe("no-store");
  expect(result.json()).toEqual({ code, message: expect.any(String) });
  for (const secret of [temporary, firstKey, secondKey, raw]) expect(result.body.includes(secret)).toBe(false);
}

it("keeps the schema strict and leaves test/save Model ID validation in place", () => {
  const minimal = { protocol: "openai", baseUrl: "https://example.test/vendor/v1/", apiKey: temporary };
  expect(modelListSchema.safeParse(minimal).success).toBe(true);
  expect(modelListSchema.safeParse({ ...minimal, id: "MC-fixture", apiKey: undefined }).success).toBe(true);
  for (const input of [
    { modelId: "manual" }, { contextWindow: null }, { expectedRevision: 0 }, { assignTo: "worker" },
    { protocol: "unknown" }, { baseUrl: "file:///tmp/key" }, { baseUrl: "https://login:pass@example.test" },
    { baseUrl: "https://example.test/#fragment" }, { baseUrl: "invalid" }, { apiKey: " " }, { id: "" },
  ]) expect(modelListSchema.safeParse({ ...minimal, ...input }).success).toBe(false);
  expect(modelTestSchema.safeParse(minimal).success).toBe(false);
  expect(modelSaveSchema.safeParse({ ...minimal, expectedRevision: 0 }).success).toBe(false);
});

it("queries each protocol once with a temporary Key without needing a project or model library", async () => {
  const [f, provider] = await Promise.all([fixture(), upstream()]);
  const dbPath = serviceModelSettingsFile(f.config);
  provider.body(200, JSON.stringify({ data: [
    { id: "Vendor/Tiny-1", metadata: raw }, { id: "Vendor/Tiny-1" }, { id: "vendor/tiny-1" },
    { id: "  " }, { id: 7 }, { id: `echo-${temporary}` }, { id: "Vendor/Another", key: temporary }, null,
  ], raw }));
  const request = { apiKey: temporary };
  for (const [protocol, baseUrl] of [
    ["openai", provider.baseUrl + "/Vendor/v1/?tenant=A%20B&order=2"],
    ["anthropic", provider.baseUrl + "/anthro%2Fprefix?tenant=one"],
    ["anthropic", provider.baseUrl + "/anthro%2Fprefix/v1///?tenant=two"],
  ]) {
    const result = await f.post({ ...request, protocol, baseUrl });
    expect(result.statusCode).toBe(200);
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.json()).toEqual({ modelIds: ["Vendor/Tiny-1", "vendor/tiny-1", "Vendor/Another"] });
  }
  expect(provider.calls.map(({ finished: _finished, closed: _closed, ...call }) => call)).toEqual([
    { method: "GET", path: "/Vendor/v1/models?tenant=A%20B&order=2", bearer: "temporary", key: false, version: undefined, body: "" },
    { method: "GET", path: "/anthro%2Fprefix/v1/models?tenant=one", bearer: false, key: "temporary", version: "2023-06-01", body: "" },
    { method: "GET", path: "/anthro%2Fprefix/v1/models?tenant=two", bearer: false, key: "temporary", version: "2023-06-01", body: "" },
  ]);
  await expect(readFile(dbPath)).rejects.toMatchObject({ code: "ENOENT" });
  await writeFile(dbPath, "unreadable model library fixture");
  expect((await f.post({ ...request, protocol: "openai", baseUrl: provider.baseUrl })).statusCode).toBe(200);
  expect(await readFile(dbPath, "utf8")).toBe("unreadable model library fixture");
  expect(provider.calls).toHaveLength(4);
  expect((await f.get("/api/projects")).json()).toEqual([]);
  expect(f.openRuntime).not.toHaveBeenCalled();
  expect(f.changed).not.toHaveBeenCalled();
  expect(f.failureLog).not.toHaveBeenCalled();
});

it("rejects untrusted scopes and missing/invalid inputs before contacting the provider", async () => {
  const [f, provider] = await Promise.all([fixture(), upstream()]);
  const draft = { protocol: "openai", baseUrl: provider.baseUrl };
  expectFailure(await f.post(draft), 400, "API_KEY_REQUIRED");
  expectFailure(await f.post({ ...draft, id: "MC-missing", apiKey: temporary }), 404, "MODEL_NOT_FOUND");
  for (const payload of [
    { ...draft, apiKey: temporary, [temporary]: raw }, { ...draft, apiKey: temporary, modelId: "not allowed" },
    { ...draft, apiKey: temporary, baseUrl: "https://wrong:pass@example.test" }, { ...draft, apiKey: temporary, protocol: "mock" },
  ]) expectFailure(await f.post(payload), 400, "INVALID_INPUT");
  expectFailure(await f.post({ ...draft, apiKey: temporary }, `${url}?elsewhere=1`), 400, "INVALID_INPUT");
  for (const [override, code] of [
    [{ host: "outside.test:4310" }, "INVALID_HOST"], [{ origin: "https://outside.test" }, "INVALID_ORIGIN"],
  ] as const) {
    const denied = await f.post({ ...draft, apiKey: temporary }, url, override);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe(code);
  }
  expect((await f.post({ ...draft, apiKey: temporary }, "/api/projects/P-000000000001/models/list")).statusCode).toBe(404);
  expect(provider.calls).toHaveLength(0);
  await expect(readFile(serviceModelSettingsFile(f.config))).rejects.toMatchObject({ code: "ENOENT" });
  expect(f.openRuntime).not.toHaveBeenCalled();
  expect(f.changed).not.toHaveBeenCalled();
  expect(f.failureLog).not.toHaveBeenCalled();
});

it("uses the named saved Key and neither changes configuration nor sends it to another list destination", async () => {
  const [f, provider, elsewhere] = await Promise.all([fixture(), upstream(), upstream()]);
  const baseUrl = provider.baseUrl + "/gateway/v1/" + "?tenant=B";
  const draft = { protocol: "openai", baseUrl };
  vi.stubEnv("list_alt2", secondKey);
  for (const [expectedRevision, apiKey] of [firstKey, "${list_alt2}"].entries()) {
    const result = await f.post({ ...draft, apiKey, modelId: "same-model", expectedRevision, assignTo: "worker" }, "/api/models");
    expect(result.statusCode).toBe(200);
  }
  const settings = (await f.get()).json<ModelSettings>();
  const dbPath = serviceModelSettingsFile(f.config), before = await readFile(dbPath);
  const edit = { ...draft, id: settings.models[1]!.id, baseUrl: baseUrl.replace("/v1/", "/v1") };
  expect((await f.post(edit)).json()).toEqual({ modelIds: ["Model/Full-ID"] });
  expect(provider.calls.map(call => call.bearer)).toEqual(["second"]);
  for (const patch of [
    { baseUrl: elsewhere.baseUrl + "/gateway/v1?tenant=B" },
    { baseUrl: provider.baseUrl + "/other/v1?tenant=B" },
    { baseUrl: provider.baseUrl + "/gateway/v1?tenant=C" },
    { baseUrl: provider.baseUrl.replace("http:", "https:") + "/gateway/v1?tenant=B" },
  ]) expectFailure(await f.post({ ...edit, ...patch }), 400, "MODEL_LIST_KEY_REQUIRED_FOR_ADDRESS");
  expect(provider.calls).toHaveLength(1);
  expect(elsewhere.calls).toHaveLength(0);
  // If both protocols produce an identical target reuse remains confined to
  // the saved destination. The authentication header follows the explicit form protocol.
  expect((await f.post({ ...edit, protocol: "anthropic" })).statusCode).toBe(200);
  expect(provider.calls.at(-1)).toMatchObject({ key: "second", bearer: false, path: "/gateway/v1/models?tenant=B" });

  elsewhere.body(200, JSON.stringify({ data: [
    { id: `Bearer ${temporary}` }, { id: `x-api-key: ${secondKey}` }, { id: "Another/Model" },
  ], diagnostic: raw }));
  expect((await f.post({ ...edit, apiKey: temporary, baseUrl: elsewhere.baseUrl })).json()).toEqual({ modelIds: ["Another/Model"] });
  expect(elsewhere.calls.map(call => call.bearer)).toEqual(["temporary"]);

  provider.redirect(elsewhere.baseUrl + "/redirected");
  expectFailure(await f.post(edit), 502, "MODEL_LIST_UNAVAILABLE");
  expectFailure(await f.post({ ...edit, protocol: "anthropic" }), 502, "MODEL_LIST_UNAVAILABLE");
  expect(provider.calls.map(call => [call.bearer, call.key])).toEqual([
    ["second", false], [false, "second"], ["second", false], [false, "second"],
  ]);
  expect(elsewhere.calls).toHaveLength(1);
  expect((await f.get()).json()).toEqual(settings);
  expect(await readFile(dbPath)).toEqual(before);
  expect(f.changed).toHaveBeenCalledTimes(2); // saves only
  expect(f.failureLog).not.toHaveBeenCalled();
});

it("keeps temporary and saved credentials, provider headers and diagnostics out of real service logs", async () => {
  const [f, provider] = await Promise.all([fixture(true), upstream()]);
  const draft = { protocol: "anthropic", baseUrl: provider.baseUrl };
  vi.stubEnv("LIST_SAVED_TEST", firstKey);
  vi.stubEnv("LIST_DRAFT_TEST", temporary);
  const saved = (await f.post({ ...draft, modelId: "fixture", apiKey: "${LIST_SAVED_TEST}", expectedRevision: 0 }, "/api/models")).json<ModelSettings>();
  provider.body(401, raw);
  expectFailure(await f.post({ ...draft, id: saved.defaultModelId!, apiKey: "${LIST_DRAFT_TEST}" }), 502, "MODEL_LIST_AUTH");
  provider.body(200, JSON.stringify({ data: [{ id: "Model/Full-ID" }] }));
  expect((await f.post({ ...draft, id: saved.defaultModelId! })).statusCode).toBe(200);
  expect(provider.calls.map(call => call.key)).toEqual(["temporary", "first"]);
  const captured = await f.logs!.tail();
  expect(captured.includes('"path":"/api/models/list","statusCode":502')).toBe(true);
  expect(captured.includes('"path":"/api/models/list","statusCode":200')).toBe(true);
  for (const secret of [firstKey, temporary, raw, "${LIST_SAVED_TEST}", "${LIST_DRAFT_TEST}", "x-api-key", "anthropic-version"])
    expect(captured.includes(secret)).toBe(false);
});

it.each(["openai", "anthropic"] as const)("resolves %s list drafts literally and isolates invalid references", async protocol => {
  const name = "_listGateway2", reference = "${_listGateway2}", actual = "!list literal-$LIST_CANNOT_EXPAND${LIST_CANNOT_EXPAND} $$";
  vi.stubEnv("LIST_CANNOT_EXPAND", "must-not-appear");
  vi.stubEnv(name, undefined);
  const [f, provider] = await Promise.all([fixture(), upstream({ literal: actual })]);
  const draft = { protocol, baseUrl: provider.baseUrl + "/gateway/v1" };
  const created = await f.post({ ...draft, modelId: "fixture", apiKey: reference, expectedRevision: 0 }, "/api/models");
  expect(created.statusCode).toBe(200);
  const edit = { ...draft, id: created.json<ModelSettings>().defaultModelId! };
  for (const value of [undefined, "", " \t "]) {
    vi.stubEnv(name, value);
    expectFailure(await f.post(edit), 400, "API_KEY_ENV_UNAVAILABLE");
  }
  for (const apiKey of ["${_listGateway", "$LOCAL_LIST", "pre${_listGateway2}", "!invalid fixture", "$(fixture)"]) {
    const result = await f.post({ ...edit, apiKey });
    expectFailure(result, 400, "API_KEY_INVALID_SYNTAX");
    expect(result.body).not.toContain(apiKey);
  }
  expect(provider.calls).toEqual([]);
  expect((await f.post({ ...edit, apiKey: temporary })).json()).toEqual({ modelIds: ["Model/Full-ID"] });
  vi.stubEnv(name, actual);
  provider.body(200, JSON.stringify({ data: [
    { id: reference }, { id: `Bearer ${actual}` }, { id: "Safe/Model" },
  ] }));
  expect((await f.post({ ...draft, apiKey: reference })).json()).toEqual({ modelIds: ["Safe/Model"] });
  expect((await f.post(edit)).json()).toEqual({ modelIds: ["Safe/Model"] });
  expect(provider.calls.map(call => [call.bearer, call.key])).toEqual(["temporary", "literal", "literal"].map(label =>
    protocol === "openai" ? [label, false] : [false, label]));
  expect((await f.get()).body).not.toContain(reference);
  expect(f.failureLog).not.toHaveBeenCalled();
});

it("rejects credentials in URL queries and invalid bodies without logging them", async () => {
  const [f, provider] = await Promise.all([fixture(true), upstream()]);
  const queryKey = "synthetic-query-credential";
  const bodyKey = "synthetic-invalid-body-credential";
  const draft = { protocol: "openai", baseUrl: provider.baseUrl, apiKey: bodyKey };
  const query = `?apiKey=${queryKey}`;
  const project = await gitProject();
  cleanups.push(() => rm(project, { recursive: true, force: true }));
  const { id } = await f.projects.add(project);
  await f.projects.start(id);
  for (const path of [url, `/api/projects/${id}/models/list`]) {
    const rejected = [
      await f.post(draft, path + query),
      await f.post({ ...draft, [bodyKey]: true }, path),
      await f.app.inject({ method: "POST", url: path + query,
        headers: { ...headers, "content-type": "application/json" }, payload: `{"apiKey": "${bodyKey}",` }),
    ];
    for (const result of rejected) {
      expectFailure(result, 400, "INVALID_INPUT");
      for (const secret of [queryKey, bodyKey]) expect(result.body.includes(secret)).toBe(false);
    }
    const unsupported = await f.app.inject({ method: "POST", url: path + query,
      headers: { ...headers, "content-type": "application/x-test-model-list" }, payload: bodyKey });
    expectFailure(unsupported, 415, "INVALID_INPUT");
    for (const secret of [queryKey, bodyKey]) expect(unsupported.body.includes(secret)).toBe(false);
    for (const [override, code] of [
      [{ host: "outside.test:4310" }, "INVALID_HOST"], [{ origin: "https://outside.test" }, "INVALID_ORIGIN"],
    ] as const) {
      const result = await f.post(draft, path + query, override);
      expectFailure(result, 403, code);
      for (const secret of [queryKey, bodyKey]) expect(result.body.includes(secret)).toBe(false);
    }
  }
  expect(provider.calls).toHaveLength(0);
  expect((await f.get("/api/health?diagnostic=fixture")).statusCode).toBe(200);
  const captured = await f.logs!.tail();
  expect(captured.includes(queryKey)).toBe(false);
  expect(captured.includes(bodyKey)).toBe(false);
  for (const path of [url, "/api/projects/:projectId/models/list"])
    expect(captured.includes(`"path":"${path}","statusCode":400`)).toBe(true);
  expect(captured.includes('"url":"/api/health?diagnostic=fixture"')).toBe(true);
});

it("also verifies the generated list target when the draft protocol changes", async () => {
  const [f, provider] = await Promise.all([fixture(), upstream()]);
  const input = { protocol: "openai", baseUrl: provider.baseUrl + "/gateway/?tenant=A" };
  const saved = (await f.post({ ...input, apiKey: firstKey, modelId: "fixture", expectedRevision: 0 }, "/api/models")).json<ModelSettings>();
  expectFailure(await f.post({ ...input, protocol: "anthropic", id: saved.defaultModelId! }), 400, "MODEL_LIST_KEY_REQUIRED_FOR_ADDRESS");
  // Conversely, producing the same list target is not enough if the saved
  // base address is different.
  const second = (await f.post({ ...input, protocol: "anthropic", apiKey: secondKey,
    modelId: "fixture", expectedRevision: 1 }, "/api/models")).json<ModelSettings>();
  expectFailure(await f.post({ protocol: "anthropic", baseUrl: provider.baseUrl + "/gateway/v1?tenant=A", id: second.models[1]!.id }),
    400, "MODEL_LIST_KEY_REQUIRED_FOR_ADDRESS");
  expect(provider.calls).toHaveLength(0);
});

it("classifies upstream responses without reading diagnostics or resending on failure", async () => {
  const [f, provider] = await Promise.all([fixture(), upstream()]);
  const draft = { protocol: "anthropic", baseUrl: provider.baseUrl, apiKey: temporary };
  provider.body(200, JSON.stringify({ data: [], raw }));
  expect((await f.post(draft)).json()).toEqual({ modelIds: [] });
  for (const [status, payload, code] of [
    [401, raw, "MODEL_LIST_AUTH"], [403, raw, "MODEL_LIST_AUTH"],
    [404, raw, "MODEL_LIST_UNAVAILABLE"], [421, raw, "MODEL_LIST_UNAVAILABLE"], [500, raw, "MODEL_LIST_UNAVAILABLE"],
    [200, raw, "MODEL_LIST_UNAVAILABLE"], [200, JSON.stringify({ models: [], raw }), "MODEL_LIST_UNAVAILABLE"],
    [200, JSON.stringify({ data: [null, { id: " " }, { id: temporary }, "id"] }), "MODEL_LIST_UNAVAILABLE"],
    [200, JSON.stringify({ data: [{ id: "x".repeat(4 * 1024 * 1024) }] }), "MODEL_LIST_UNAVAILABLE"],
  ] as const) {
    provider.body(status, payload);
    const count = provider.calls.length;
    expectFailure(await f.post(draft), 502, code);
    expect(provider.calls).toHaveLength(count + 1);
  }
  for (const afterHeaders of [false, true]) {
    provider.reset(afterHeaders);
    const count = provider.calls.length;
    expectFailure(await f.post(draft), 502, "MODEL_LIST_NETWORK");
    expect(provider.calls).toHaveLength(count + 1);
  }
  provider.hold(404);
  expectFailure(await f.post(draft), 502, "MODEL_LIST_UNAVAILABLE");
  await waitFor(() => provider.calls.at(-1)?.closed === true);
  expect(provider.calls.at(-1)?.finished).toBe(false);
  expect(f.changed).not.toHaveBeenCalled();
  expect(f.failureLog).not.toHaveBeenCalled();
});

it.each([undefined, 200])("bounds timeout for pending HTTP headers/body (%s) and releases the request", async status => {
  const [f, provider] = await Promise.all([fixture(), upstream()]);
  const timeout = AbortSignal.timeout;
  vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => timeout(ms === 30_000 ? 300 : ms));
  provider.hold(status);
  expectFailure(await f.post({ protocol: "openai", baseUrl: provider.baseUrl, apiKey: temporary }), 504, "MODEL_LIST_TIMEOUT");
  await waitFor(() => provider.calls[0]?.closed === true);
  expect(provider.calls).toHaveLength(1);
  expect(provider.calls[0]?.finished).toBe(false);
  expect(f.failureLog).not.toHaveBeenCalled();
});

it("releases a real disconnected client and cancels another pending list during service shutdown", async () => {
  const [f, provider] = await Promise.all([fixture(), upstream()]);
  const base = await f.app.listen({ port: 0, host: "127.0.0.1" });
  const draft = { protocol: "openai", baseUrl: provider.baseUrl, apiKey: temporary };
  const body = JSON.stringify(draft);
  const start = () => {
    const request = httpRequest(base + url, { method: "POST", headers: {
      ...headers, "content-type": "application/json", "content-length": Buffer.byteLength(body),
    }, signal: AbortSignal.timeout(5_000) });
    request.end(body);
    return request;
  };
  provider.hold(200);
  const disconnected = start();
  disconnected.on("error", () => {});
  try {
    await waitFor(() => provider.calls.length === 1);
    disconnected.destroy();
    await waitFor(() => provider.calls[0]?.closed === true);
    expect(provider.calls[0]?.finished).toBe(false);
  } finally { disconnected.destroy(); }

  provider.hold();
  const active = new Promise<{ status?: number; body: string }>((resolve, reject) => {
    const request = start();
    request.on("error", reject);
    request.on("response", async response => {
      try {
        let body = "";
        for await (const chunk of response) body += chunk;
        resolve({ status: response.statusCode, body });
      } catch (error) { reject(error); }
    });
  });
  await Promise.race([waitFor(() => provider.calls.length === 2), active.then(() => { throw Error("List finished before shutdown"); })]);
  const shutdown = f.close();
  const result = await active;
  expect(result.status).toBe(499);
  expect(JSON.parse(result.body)).toEqual({ code: "MODEL_LIST_CANCELLED", message: expect.any(String) });
  await Promise.all([shutdown, waitFor(() => provider.calls[1]?.closed === true)]);
  expect(provider.calls[1]?.finished).toBe(false);
  expect(provider.calls).toHaveLength(2);
  expect(f.openRuntime).not.toHaveBeenCalled();
  expect(f.changed).not.toHaveBeenCalled();
  expect(f.failureLog).not.toHaveBeenCalled();
});

it("queries and cancels through the project scope without work, settings writes or usage", async () => {
  const [f, provider] = await Promise.all([fixture(), upstream()]);
  const project = await gitProject();
  cleanups.push(() => rm(project, { recursive: true, force: true }));
  const { id } = await f.projects.add(project);
  const path = `/api/projects/${id}`;
  const draft = { protocol: "anthropic", baseUrl: provider.baseUrl, apiKey: temporary };
  expect((await f.post(draft, `${path}/models/list`)).json().code).toBe("PROJECT_NOT_RUNNING");
  expect(f.openRuntime).not.toHaveBeenCalled();
  const runtime = await f.projects.start(id);
  const transport = vi.spyOn(runtime.factory.modelTransport, "fetchFor");
  const counts = () => [runtime.store.eventList().length, runtime.store.sessions().length, runtime.store.listTasks().length, runtime.store.executions().length];
  const before = counts();
  const settings = (await f.get()).json();
  expect((await f.post(draft, `${path}/models/list`)).json()).toEqual({ modelIds: ["Model/Full-ID"] });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0]?.[0].baseUrl).toBe(draft.baseUrl);
  expect(counts()).toEqual(before);
  expect((await f.get(`${path}/model-usage`)).json()).toEqual({ total: null, models: [] });

  provider.hold(200);
  const pending = Promise.resolve(f.post(draft, `${path}/models/list`));
  await waitFor(() => provider.calls.length === 2);
  expect(counts()).toEqual(before);
  const stopped = Promise.resolve(f.post({ confirmed: true }, `${path}/stop`));
  const [result, stop] = await Promise.all([pending, stopped, waitFor(() => provider.calls[1]?.closed === true)]);
  expectFailure(result, 499, "MODEL_LIST_CANCELLED");
  expect(stop.statusCode).toBe(200);
  expect(provider.calls).toHaveLength(2);
  expect(provider.calls[1]?.finished).toBe(false);
  expect((await f.get()).json()).toEqual(settings);
  expect(f.changed).not.toHaveBeenCalled();
  expect(f.openRuntime).toHaveBeenCalledTimes(1);
  expect(f.failureLog).not.toHaveBeenCalled();
});
