import { expect, it, vi } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import Database from "better-sqlite3";
import { AgentFactory, executionModelReference } from "../src/server/agents.js";
import { executionCandidates, resolveExecutionTeam } from "../src/server/execution-presets.js";
import { managedExecutionModel } from "../src/server/model-settings.js";
import { createManagedModelRuntime, managedProviderId } from "../src/server/model-runtime.js";
import { loadSettings } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { Runtime } from "../src/server/runtime.js";
import { waitFor } from "./fakes.js";
import { anthropicTextResponse, anthropicToolResponse } from "./model-http.js";
import { taskFixture, tempDir, testConfig } from "./helpers.js";

const main = { protocol: "anthropic" as const, baseUrl: "https://main.example.test", apiKey: "model-main-test-key", modelId: "shared-id" };
it("uses global inheritance for all roles and legacy custom role configuration without changing their methods", async () => {
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  const settings = await loadSettings(config);
  settings.roles.reviewer = { packages: [], skillPaths: [], provider: "old", model: "old-model" };
  await writeFile(config.settingsFile, JSON.stringify(settings));
  const original = await readFile(config.settingsFile, "utf8");
  const factory = new AgentFactory(config, store);
  const one = factory.modelSettingsStore.save({ ...main, expectedRevision: 0 });
  for (const role of ["main", "taskLead", "worker"] as const) {
    const result = await factory.resolveModel(role);
    expect(result.model.provider).toBe(`pidone-${one.defaultModelId}`);
    expect(result.model.input).toContain("image"); expect(result.model.reasoning).toBe(true);
  }
  const oldMain = await factory.resolveModel("main");
  const two = factory.modelSettingsStore.save({ ...main, protocol: "openai", baseUrl: "https://worker.example.test/v1", apiKey: "model-worker-test-key", expectedRevision: 1, assignTo: "worker" });
  const worker = await factory.resolveModel("reviewer", "worker"), lead = await factory.resolveModel("taskLead");
  expect(worker.model.provider).toBe(`pidone-${two.roles.worker}`);
  expect(worker.model.baseUrl).toBe("https://worker.example.test/v1");
  expect(worker.model.api).toBe("openai-completions");
  expect(worker.profile.model).toBe("old-model");
  expect(lead.model.provider).toBe(oldMain.model.provider);
  expect((await factory.resolveModel("main")).key).toBe(oldMain.key);
  expect(worker.modelRuntime).not.toBe(oldMain.modelRuntime);
  expect(oldMain.model.baseUrl).toBe(main.baseUrl);
  expect((await oldMain.modelRuntime.getAuth(oldMain.model))?.auth.apiKey).toBe(main.apiKey);
  factory.modelSettingsStore.assign({ expectedRevision: 2, roles: { worker: null } });
  expect((await factory.resolveModel("reviewer", "worker")).model.provider).toBe(oldMain.model.provider);
  expect(await readFile(config.settingsFile, "utf8")).toBe(original);
  factory.modelSettingsStore.close(); store.close();
});
it("requires an explicit legacy model and preserves existing supported auth and interface choices", async () => {
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config); await mkdir(config.piDir, { recursive: true });
  const models = await createManagedModelRuntime([{ ...main, id: "legacy" }]);
  const factory = new AgentFactory(config, store);
  factory.models = () => Promise.resolve(models);
  await expect(factory.resolveModel("main")).rejects.toMatchObject({ code: "MODEL_CONFIGURATION_REQUIRED" });
  await writeFile(join(config.piDir, "settings.json"), JSON.stringify({ defaultProvider: "pidone-legacy", defaultModel: main.modelId }));
  expect((await factory.resolveModel("main")).model.id).toBe(main.modelId);
  expect((await factory.modelSettings()).source).toBe("legacy");
  models.registerProvider("other-interface", { api: "google-generative-ai", baseUrl: "http://127.0.0.1:9", apiKey: "unsupported-test-key",
    models: [{ id: "other", name: "Other", reasoning: false, input: ["text"], contextWindow: 1000, maxTokens: 100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  await writeFile(join(config.piDir, "settings.json"), JSON.stringify({ defaultProvider: "other-interface", defaultModel: "other" }));
  await expect(factory.resolveModel("main")).rejects.toMatchObject({ code: "MODEL_INTERFACE_UNSUPPORTED" });
  factory.modelSettingsStore.close(); store.close();
});
it("keeps same-named models and credentials in separate SDK connections", async () => {
  const other = { ...main, id: "second", baseUrl: "https://other.example.test", apiKey: "second-managed-key" };
  const first = { ...main, id: "first" };
  const runtime = await createManagedModelRuntime([first, other]);
  const one = runtime.getModel(managedProviderId(first), main.modelId)!;
  const two = runtime.getModel(managedProviderId(other), main.modelId)!;
  expect(one.baseUrl).not.toBe(two.baseUrl);
  expect((await runtime.getAuth(one))?.auth.apiKey).toBe(first.apiKey);
  expect((await runtime.getAuth(two))?.auth.apiKey).toBe(other.apiKey);
});

it("resolves a non-default connection by identity, preserves active credentials, and does not switch on endpoint changes", async () => {
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const factory = new AgentFactory(config, store), settings = factory.modelSettingsStore;
  try {
    settings.save({ ...main, expectedRevision: 0 });
    const baseUrl = "https://second.example.test/v1?api_key=test-private-query";
    const second = { ...main, baseUrl, apiKey: "test-second-key" };
    settings.save({ ...second, expectedRevision: 1 });
    const item = settings.read().models[1]!;
    const ref = managedExecutionModel(item);
    const old = await factory.resolveModel("worker", "worker", undefined, ref);
    expect(old.model.provider).toBe(managedProviderId(item));
    expect(old.model.baseUrl).toBe(baseUrl);
    expect((await old.modelRuntime.getAuth(old.model))?.auth.apiKey).toBe(second.apiKey);
    const include = { ...second, id: item.id, apiKey: "test-replacement-key", expectedRevision: 2, contextWindow: 123_000 };
    settings.save(include);
    const next = await factory.resolveModel("worker", "worker", undefined, ref);
    expect(executionModelReference(next)).toEqual(ref);
    expect(JSON.stringify(ref)).not.toMatch(/example|test-second|api_key/);
    expect(next.key).not.toBe(old.key);
    expect(next.model.contextWindow).toBe(123_000);
    expect((await next.modelRuntime.getAuth(next.model))?.auth.apiKey).toBe(include.apiKey);
    expect((await old.modelRuntime.getAuth(old.model))?.auth.apiKey).toBe(second.apiKey);
    settings.save({ ...include, expectedRevision: 3, baseUrl: "https://second.example.test/another" });
    await expect(factory.resolveModel("worker", "worker", undefined, ref)).rejects.toMatchObject({ code: "EXECUTION_MODEL_UNAVAILABLE", message: expect.stringContaining("Worker：") });
    expect((await factory.resolveModel("worker")).model.provider).not.toBe(old.model.provider);
  } finally { settings.close(); store.close(); }
});

it("pins the reference through a held Main request and its accepted continuation, then uses the new idle value", async () => {
  const requests: { key: unknown; body: string; reply: ServerResponse }[] = [];
  const server = createServer(async (request, reply) => {
    let body = ""; for await (const part of request) body += part;
    requests.push({ key: request.headers["x-api-key"], body, reply });
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No server");
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  const runtime = new Runtime(config, store), session = store.sessions()[0]!.id;
  const name = "_mainGateway2", reference = "${_mainGateway2}", before = "!first-literal ${NEVER_EXPAND_TEST}", after = "rotated-env-key";
  vi.stubEnv(name, before);
  vi.stubEnv("NEVER_EXPAND_TEST", "would-be-replacement");
  const settings = runtime.factory.modelSettingsStore;
  const sendText = (reply: ServerResponse, text: string) =>
    reply.writeHead(200, { "content-type": "text/event-stream" }).end(anthropicTextResponse(text));
  try {
    await loadSettings(config);
    const saved = settings.save({ ...main, baseUrl: `http://127.0.0.1:${address.port}`, apiKey: reference, expectedRevision: 0 });
    store.renameSession(session, "Credential lifecycle fixture");
    await runtime.send(session, "first request");
    await waitFor(() => requests.length === 1);
    expect(requests[0]!.key).toBe(before);
    vi.stubEnv(name, undefined);
    await runtime.send(session, "queued supplement");
    await waitFor(() => runtime.mainLayer.agents.get(session)?.actor?.sdk.pendingMessageCount === 1);
    requests[0]!.reply.writeHead(200, { "content-type": "text/event-stream" }).end(anthropicToolResponse("list_tasks", {}));
    await waitFor(() => requests.length === 2);
    expect(requests[1]!.key).toBe(before);
    expect(requests[1]!.body).toContain("queued supplement");
    vi.stubEnv(name, after);
    runtime.mainLayer.agents.get(session)!.actor!.sdk.settingsManager.applyOverrides({ retry: { enabled: true, maxRetries: 1, baseDelayMs: 10 } });
    const disconnected = { type: "error", error: { type: "api_error", message: `connection lost; authorization: Bearer ${before}` } };
    requests[1]!.reply.writeHead(200, { "content-type": "text/event-stream" }).end(`event: error\ndata: ${JSON.stringify(disconnected)}\n\n`);
    await waitFor(() => requests.length === 3);
    expect(requests[2]!.key).toBe(before);
    requests[2]!.reply.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({
      error: { type: "authentication_error", message: `denied ${before}` },
    }));
    await waitFor(() => !runtime.snapshot().busySessionIds.includes(session));
    expect(store.messages(session).find(message => message.role === "system")?.content).toContain("denied [REDACTED]");
    const privateFile = store.session(session).sdkSessionFile!;
    expect(await readFile(privateFile, "utf8")).not.toContain(before);
    expect(JSON.stringify([store.messages(session), store.eventList()])).not.toContain(before);
    await runtime.send(session, "next idle request");
    await waitFor(() => requests.length === 4);
    expect(requests[3]!.key).toBe(after);
    expect(requests[3]!.body).toContain("queued supplement");
    // Preserve the actual answer, but not authentication values echoed in SDK diagnostics.
    const transformations = [{ type: "fixture", reason: `denied ${after}` }, { type: "fixture", reason: "safe diagnostic" }];
    requests[3]!.reply.writeHead(200, { "content-type": "text/event-stream" }).end(
      anthropicTextResponse("business text").replace('"content":[]', `"input_transformations":${JSON.stringify(transformations)},"content":[]`),
    );
    await waitFor(() => !runtime.snapshot().busySessionIds.includes(session));
    expect(store.messages(session).at(-1)?.content).toBe("business text");
    const diagnosticEntries = await readFile(privateFile, "utf8");
    expect(diagnosticEntries.includes("safe diagnostic")).toBe(true);
    expect(diagnosticEntries.includes(after)).toBe(false);
    expect(store.session(session).sdkSessionFile).toBe(privateFile);
    await runtime.send(session, "ordinary business continues");
    await waitFor(() => requests.length === 5);
    sendText(requests[4]!.reply, `business text ${after}`);
    await waitFor(() => !runtime.snapshot().busySessionIds.includes(session));
    expect(store.messages(session).at(-1)?.content).toBe(`business text ${after}`);
    expect(settings.read()).toMatchObject({ revision: saved.revision, models: [{ apiKey: reference }] });
    vi.stubEnv(name, " \t ");
    await expect(runtime.send(session, "unaccepted input")).rejects.toMatchObject({ code: "API_KEY_ENV_UNAVAILABLE", message: expect.stringContaining("Main：") });
    expect(requests).toHaveLength(5);
    expect(store.messages(session).some(message => message.content === "unaccepted input")).toBe(false);

    // An older database can contain SDK shorthand syntax. Keep it readable
    // and correctable, but never resolve it or fall back on the idle path.
    vi.stubEnv(name, after);
    const legacyDb = new Database(settings.path);
    try { legacyDb.prepare("UPDATE settings SET value=json_set(value, '$.models[0].apiKey', ?)").run("$_mainGateway2"); }
    finally { legacyDb.close(); }
    expect(settings.public().revision).toBe(saved.revision);
    await expect(runtime.send(session, "invalid stored input")).rejects.toMatchObject({ code: "API_KEY_INVALID_SYNTAX" });
    expect(requests).toHaveLength(5);
    expect(settings.save({ ...main, id: saved.defaultModelId!, baseUrl: `http://127.0.0.1:${address.port}`,
      apiKey: reference, expectedRevision: saved.revision })).toMatchObject({ revision: saved.revision + 1 });
  } finally {
    vi.unstubAllEnvs();
    server.closeAllConnections(); await runtime.close(); store.close(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, 15_000);

it("uses only selected TaskLead and Worker references, preserving role errors and real protocol headers", async () => {
  const requests: { path?: string; key: unknown; bearer: unknown }[] = [];
  const server = createServer(async (request, reply) => {
    for await (const _part of request) { /* drain request */ }
    const path = request.url?.split("?", 1)[0];
    requests.push({ path, key: request.headers["x-api-key"], bearer: request.headers.authorization });
    const body = path?.endsWith("/messages") ? anthropicTextResponse("OK") :
      `data: ${JSON.stringify({ id: "test", object: "chat.completion.chunk", model: "shared-id", choices: [
        { index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" },
      ] })}\n\ndata: [DONE]\n\n`;
    reply.writeHead(200, { "content-type": "text/event-stream" }).end(body);
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No server");
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  const runtime = new Runtime(config, store), factory = runtime.factory, settings = factory.modelSettingsStore;
  const task = store.insertTask(taskFixture(store, { status: "paused" }));
  const session = store.createSession("Task", task.id);
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const leadKey = "lead-${PIDONE_UNUSED_TEST}", workerKey = "!worker literal$PIDONE_UNUSED_TEST";
  vi.stubEnv("PIDONE_UNUSED_TEST", "would-be-replacement");
  vi.stubEnv("missingMain", undefined); vi.stubEnv("leadRef", leadKey); vi.stubEnv("workerRef", undefined);
  try {
    await loadSettings(config);
    const defaults = settings.save({ ...main, baseUrl, apiKey: "${missingMain}", expectedRevision: 0 });
    settings.save({ ...main, baseUrl, apiKey: "${leadRef}", expectedRevision: 1, assignTo: "taskLead" });
    settings.save({ ...main, baseUrl, protocol: "openai", apiKey: "${workerRef}", expectedRevision: 2, assignTo: "worker" });
    const workerRef = managedExecutionModel(settings.read().models[2]!);
    await expect(runtime.send(store.sessions().find(item => item.target === "main")!.id, "no request"))
      .rejects.toMatchObject({ code: "API_KEY_ENV_UNAVAILABLE" });
    await expect(factory.resolveModel("worker", "worker", undefined, workerRef)).rejects.toMatchObject({ code: "API_KEY_ENV_UNAVAILABLE", message: expect.stringContaining("Worker：") });
    expect(requests).toHaveLength(0);
    const catalog = await executionCandidates(factory);
    expect(catalog.issues).toContainEqual(expect.objectContaining({ role: "worker", code: "API_KEY_ENV_UNAVAILABLE", message: expect.stringContaining("启动 PiDone") }));
    expect(JSON.stringify(catalog)).not.toContain(leadKey);
    await runtime.send(session.id, "TaskLead real request");
    await waitFor(() => requests.length === 1 && !runtime.snapshot().busySessionIds.includes(session.id));
    expect(requests[0]).toEqual({ path: "/v1/messages", key: leadKey, bearer: undefined });
    vi.stubEnv("workerRef", workerKey); vi.stubEnv("leadRef", "");
    const worker = await factory.createActor({ role: "worker", taskId: task.id, sessionId: session.id,
      name: "Worker fixture", cwd: root, tools: [] });
    try { await expect(worker.run("Worker real request")).resolves.toBe("OK"); }
    finally { worker.dispose(); }
    expect(requests[1]).toEqual({ path: "/chat/completions", key: undefined, bearer: `Bearer ${workerKey}` });
    await expect(runtime.send(session.id, "lead no request")).rejects.toMatchObject({ code: "API_KEY_ENV_UNAVAILABLE", message: expect.stringContaining("TaskLead：") });
    expect(requests).toHaveLength(2);
    expect(settings.read().defaultModelId).toBe(defaults.defaultModelId);
    for (const key of [leadKey, workerKey]) expect(JSON.stringify(store.eventList())).not.toContain(key);
  } finally {
    vi.unstubAllEnvs();
    server.closeAllConnections(); await runtime.close(); store.close(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, 15_000);

it("keeps partial defaults correctable and confirms a legacy choice independently of current Pi or managed defaults", async () => {
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  const profiles = await loadSettings(config);
  await mkdir(config.piDir, { recursive: true });
  const factory = new AgentFactory(config, store), library = factory.modelSettingsStore;
  const piModel = { id: main.modelId, name: "Same name", reasoning: false, input: ["text"], contextWindow: 50_000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  const piConnection = { api: "anthropic-messages", baseUrl: "https://pi.example.test/original", apiKey: "PI_PRIVATE_KEY", headers: { Authorization: "PI_PRIVATE_AUTH_HEADER" }, models: [piModel] };
  const piCatalog = join(config.piDir, "models.json");
  await writeFile(piCatalog, JSON.stringify({ providers: { fixture: piConnection } }));
  await writeFile(join(config.piDir, "settings.json"), JSON.stringify({ defaultProvider: "fixture", defaultModel: main.modelId }));
  profiles.roles.worker = { ...profiles.roles.worker, model: "missing" };
  await writeFile(config.settingsFile, JSON.stringify(profiles));
  try {
    const catalog = await executionCandidates(factory);
    const ref = catalog.defaults.taskLead.model!;
    expect(ref).toMatchObject({ source: "legacy", provider: "fixture", modelId: main.modelId });
    expect(catalog.models).toEqual([expect.objectContaining({ ref })]);
    expect(catalog.defaults.worker.model).toBeNull();
    expect(catalog.issues).toEqual([expect.objectContaining({ role: "worker", code: "MODEL_CONFIGURATION_REQUIRED" })]);
    await expect(resolveExecutionTeam(factory)).rejects.toMatchObject({ code: "MODEL_CONFIGURATION_REQUIRED" });
    expect(JSON.stringify(catalog)).not.toMatch(/PI_PRIVATE|pi\.example/);
    const selected = { taskLead: { model: ref, skillIds: [] }, worker: { model: ref, skillIds: [] } };
    expect(await resolveExecutionTeam(factory, selected)).toEqual(selected);
    profiles.roles.worker = { ...profiles.roles.worker, model: main.modelId };
    await writeFile(config.settingsFile, JSON.stringify(profiles));
    expect(await resolveExecutionTeam(factory)).toEqual(selected);
    library.save({ ...main, expectedRevision: 0 });
    await writeFile(join(config.piDir, "settings.json"), "malformed JSON");
    expect(await resolveExecutionTeam(factory, selected)).toEqual(selected);
    const old = await factory.resolveModel("taskLead", "taskLead", undefined, ref);
    expect(old.model.baseUrl).toBe(piConnection.baseUrl);
    expect((await old.modelRuntime.getAuth(old.model))?.auth.apiKey).toBe(piConnection.apiKey);
    await writeFile(piCatalog, JSON.stringify({ providers: { fixture: { ...piConnection, apiKey: "PI_REPLACEMENT_TEST_KEY" } } }));
    const next = await factory.resolveModel("taskLead", "taskLead", undefined, ref);
    expect(next.key).not.toBe(old.key);
    expect((await next.modelRuntime.getAuth(next.model))?.auth.apiKey).toBe("PI_REPLACEMENT_TEST_KEY");
    expect((await old.modelRuntime.getAuth(old.model))?.auth.apiKey).toBe(piConnection.apiKey);
    await writeFile(piCatalog, JSON.stringify({ providers: { fixture: { ...piConnection, baseUrl: "https://pi.example.test/rebound" } } }));
    await expect(factory.resolveModel("taskLead", "taskLead", undefined, ref)).rejects.toMatchObject({ code: "EXECUTION_MODEL_UNAVAILABLE" });
  } finally { await factory.resources.close(); library.close(); store.close(); }
});

it("selects the same catalog, override or default window in the library and SDK", async () => {
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const factory = new AgentFactory(config, store), library = factory.modelSettingsStore;
  try {
    const first = library.save({ ...main, expectedRevision: 0, protocol: "openai", modelId: "gpt-4o" });
    library.save({ ...main, expectedRevision: 1, modelId: "claude-opus-4-6", assignTo: "taskLead" });
    library.save({ ...main, expectedRevision: 2, assignTo: "worker" });
    const saved = library.assign({ expectedRevision: 3, context: { defaultWindow: 512000 } });
    expect(saved.models.map(m => [m.windowSource, m.effectiveWindow])).toEqual([
      ["catalog", 128000], ["catalog", 1000000], ["default", 512000],
    ]);
    for (const [i, role] of (["main", "taskLead", "worker"] as const).entries()) {
      expect((await factory.resolveModel(role)).model.contextWindow).toBe(saved.models[i]!.effectiveWindow);
    }
    const update = { ...main, protocol: "openai" as const, modelId: "gpt-4o", id: first.defaultModelId! };
    library.save({ ...update, expectedRevision: 4, contextWindow: 350000 });
    expect((await factory.resolveModel("main")).model.contextWindow).toBe(350000);
    library.save({ ...update, expectedRevision: 5, contextWindow: null });
    expect((await factory.resolveModel("main")).model.contextWindow).toBe(128000);
  } finally { library.close(); store.close(); }
});
