import Database from "better-sqlite3";
import { once } from "node:events";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest, type ServerResponse } from "node:http";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { buildServer } from "../src/server/app.js";
import { serviceConfig } from "../src/server/config.js";
import { projectModelUsage, recordModelUsage, usageIdentity } from "../src/server/model-usage.js";
import { prepareServiceRoot, ProjectRegistry } from "../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../src/server/project-runtime.js";
import { Store } from "../src/server/store.js";
import { waitFor } from "./fakes.js";
import { gitProject, taskFixture, tempDir } from "./helpers.js";
import { anthropicTextResponse } from "./model-http.js";

const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
const activeKey = "fixture-main-current-key";
const attachment = { name: "attachment-private.txt", mimeType: "text/plain", data: Buffer.from("ATTACHMENT_PRIVATE_SENTINEL").toString("base64") };

type ModelCall = { path?: string; key: unknown; body: Record<string, unknown>; response: ServerResponse; closed: Promise<void> };
async function fixture() {
  const calls: ModelCall[] = [];
  const provider = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    calls.push({ path: request.url, key: request.headers["x-api-key"], body: JSON.parse(body), response,
      closed: once(response, "close").then(() => {}) });
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  onTestFinished(async () => {
    provider.closeAllConnections();
    await new Promise<void>((resolve, reject) => provider.close(error => error ? reject(error) : resolve()));
  });
  const address = provider.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture port");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const root = await tempDir();
  const config = prepareServiceRoot(serviceConfig(4310, join(root, "app"), join(root, "pi")));
  const registry = new ProjectRegistry(config);
  const projects = new ProjectRuntimeManager(config, registry);
  const app = await buildServer(config, projects, { logger: false, onClose: async () => registry.close() });
  const path = await gitProject();
  onTestFinished(async () => {
    await app.close();
    await Promise.all([root, path].map(directory => rm(directory, { recursive: true, force: true })));
  });
  const project = await projects.add(path);
  const runtime = await projects.start(project.id), store = runtime.store;
  const session = store.sessions()[0]!;
  const api = `/api/projects/${project.id}`;
  const url = (id = session.id, scope = api) => `${scope}/sessions/${id}/name/suggestion`;
  const post = (payload?: string | object, target = url(), requestHeaders = headers) =>
    app.inject({ method: "POST", url: target, headers: requestHeaders, payload });
  const settings = runtime.factory.modelSettingsStore;
  const save = (name: string, key: string, revision = 0, assignTo?: "main") => settings.save({
    protocol: "anthropic", modelId: name, apiKey: key, baseUrl: `${baseUrl}/${name}`, expectedRevision: revision, assignTo,
  });
  return { app, projects, runtime, store, session, api, url, post, settings, save, calls, baseUrl, config,
    async call(index: number) { await waitFor(() => calls.length > index); return calls[index]!; },
  };
}
function reply(call: ModelCall, text: string) {
  call.response.writeHead(200, { "content-type": "text/event-stream" }).end(anthropicTextResponse(text, "end_turn", { input: 7, output: 3 }));
}
function expectPrompt(call: ModelCall, model: string, key: string, text: string) {
  expect(call.key).toBe(key);
  expect(call.path).toBe(`/${model}/v1/messages?beta=true`);
  expect(call.body).toMatchObject({ model, max_tokens: 80,
    system: [{ type: "text", text: expect.stringContaining("Name the conversation") }],
    messages: [{ role: "user", content: [{ type: "text", text: `User:\n${text}` }] }],
  });
  expect(call.body.tools ?? []).toEqual([]);
}
function publicState(f: Awaited<ReturnType<typeof fixture>>, id = f.session.id) {
  return { snapshot: f.runtime.snapshot(), messages: f.store.messages(id), executions: f.store.executions(),
    replies: f.store.currentReplyActivities(), manual: f.store.sessionNameIsManual(id) };
}

it("suggests from the specified historical Main's first ordinary public message, using the current Main assignment and only recording usage", async () => {
  const f = await fixture();
  const { store, runtime } = f;
  f.save("library-default", "fixture-default-key");
  const chosen = store.createSession("Original name");
  store.message(f.session.id, "user", "WRONG_SESSION_SENTINEL");
  const question = runtime.reviewTaskScope(chosen.id, "STRUCTURED_QUESTION_SENTINEL");
  store.answerQuestion(chosen.id, question.questionId, "按此范围拟提案");
  const proposal = { id: "P-fixture", title: "STRUCTURED_PROPOSAL_SENTINEL", goal: "Review fixture goal", criteria: ["Review the scope"] };
  store.message(chosen.id, "user", "确认目标并执行", { proposal });
  const text = "$unknown\n \t$formerly-selected  Budget $500 ";
  const normalized = text.replace(/\s+/g, " ");
  const fill = "界".repeat(3999 - normalized.length);
  store.message(chosen.id, "user", `${text}${fill}😀unused`);
  store.message(chosen.id, "assistant", "PRIVATE_REPLY_SENTINEL");
  store.message(chosen.id, "user", "LATER_QUESTION_SENTINEL");
  store.renameSession(chosen.id, "Existing manually assigned name");
  const saved = f.save("current-main", activeKey, 1, "main");
  const model = saved.roles.main!;
  const before = publicState(f, chosen.id);
  const createActor = vi.spyOn(runtime.factory, "createActor");
  const fetchFor = vi.spyOn(runtime.factory.modelTransport, "fetchFor");
  const pending = f.post(undefined, f.url(chosen.id)).then(response => response);
  const request = await f.call(0);
  expectPrompt(request, "current-main", activeKey, `${normalized}${fill}`);
  expect(publicState(f, chosen.id)).toEqual(before);
  reply(request, " Budget discussion ");
  const result = await pending;
  expect(result.statusCode).toBe(200);
  expect(result.headers["cache-control"]).toBe("no-store");
  expect(result.json()).toEqual({ name: "Budget discussion" });
  expect(f.calls).toHaveLength(1);
  expect(createActor).not.toHaveBeenCalled();
  expect(fetchFor).toHaveBeenCalledOnce();
  expect(fetchFor).toHaveBeenCalledWith(expect.objectContaining({ id: model }), { singleRequest: true });
  expect(publicState(f, chosen.id)).toEqual(before);
  expect(store.raw.prepare("SELECT * FROM project_model_usage").all()).toEqual([{
    sessionId: chosen.id, entryId: expect.stringMatching(/^title-/), executionId: null, taskId: null,
    identity: usageIdentity({ provider: `pidone-${model}`, modelId: "current-main", api: "anthropic-messages", baseUrl: `${f.baseUrl}/current-main` }),
    provider: `pidone-${model}`, modelId: "current-main", input: 7, output: 3, cacheRead: 0, cacheWrite: 0,
  }]);
  const usage = await f.app.inject({ url: `${f.api}/model-usage`, headers });
  expect(usage.json()).toMatchObject({ total: 10, models: [{ modelId: "current-main", main: { total: 10 }, tasks: [] }] });
});

it("excludes an actual proposal rejection and expands neither a validated Skill nor an attachment from a previously sent message", async () => {
  const f = await fixture();
  f.save("original-main", "fixture-original-key");
  const { runtime, store, session } = f;
  const proposal = { id: "P-fixture", title: "PRIVATE_PROPOSAL_SENTINEL", goal: "Review fixture goal", criteria: ["Review the scope"] };
  store.publishProposal(session.id, proposal.goal, proposal);
  expect(await runtime.confirm(session.id, proposal.id, "reject")).toEqual({ rejected: true, accepted: true });
  reply(await f.call(0), "Earlier discussion reply");
  await waitFor(() => !runtime.snapshot().busySessionIds.includes(session.id));

  const resources = runtime.factory.resources;
  const skill = await resources.createSkill({ name: "naming-skill", description: "SKILL_PRIVATE_SENTINEL" });
  await resources.setRoleSkill("main", skill.id, true, skill.selectionVersion);
  const text = "$naming-skill\n\tBudget $500 for migration";
  const sent = await f.app.inject({ method: "POST", url: `${f.api}/sessions/${session.id}/messages`, headers,
    payload: { content: text, attachments: [attachment], references: [{ kind: "skill", id: skill.id, name: skill.name, start: 0, end: skill.name.length + 1 }] } });
  expect(sent.statusCode, sent.body).toBe(202);
  expect(sent.json().message).toMatchObject({ content: text, attachments: [{ name: attachment.name }] });
  expect(sent.json().message).not.toHaveProperty("leadingSkillEnd");
  const chat = await f.call(1);
  expect(JSON.stringify(chat.body)).toContain("SKILL_PRIVATE_SENTINEL");
  expect(JSON.stringify(chat.body)).toContain(attachment.name);
  const before = publicState(f);
  expect(before.snapshot.busySessionIds).toContain(session.id);
  expect(chat.key).toBe("fixture-original-key");
  f.save("current-main", activeKey, 1, "main");

  const pending = f.post({}).then(response => response);
  const suggestion = await f.call(2);
  expectPrompt(suggestion, "current-main", activeKey, "Budget $500 for migration");
  reply(suggestion, "Migration budget");
  expect((await pending).json()).toEqual({ name: "Migration budget" });
  expect(publicState(f)).toEqual(before);
  expect(chat.response.writableEnded).toBe(false);
  expect(f.calls).toHaveLength(3);
  reply(chat, "Current discussion reply");
  await waitFor(() => !runtime.snapshot().busySessionIds.includes(session.id));
});

it("rejects missing, inaccessible and invalid requests before resolving a model", async () => {
  const f = await fixture();
  const { store, runtime } = f;
  const otherPath = await gitProject();
  onTestFinished(() => rm(otherPath, { recursive: true, force: true }));
  const other = await f.projects.add(otherPath);
  const otherScope = `/api/projects/${other.id}`;
  expect((await f.post({}, f.url(f.session.id, otherScope))).json().code).toBe("PROJECT_NOT_RUNNING");
  const otherRuntime = await f.projects.start(other.id);
  const resolves = vi.spyOn(runtime.factory, "resolveModel");
  const otherResolves = vi.spyOn(otherRuntime.factory, "resolveModel");
  const task = store.insertTask(taskFixture(store, { status: "paused" }));
  const taskSession = store.createSession(task.title, task.id);
  store.message(taskSession.id, "user", "Not a Main question");
  const attachmentOnly = store.createSession("Attachments");
  store.message(attachmentOnly.id, "user", "   \n", { attachments: [{ id: "A-fixture", name: attachment.name, mimeType: attachment.mimeType, size: 3 }] });
  store.message(attachmentOnly.id, "user", "Do not use this later message");
  const before = publicState(f);
  const otherBefore = otherRuntime.snapshot();
  const reject = async (status: number, code: string, payload?: string | object, url?: string, requestHeaders?: typeof headers) => {
    const result = await f.post(payload, url, requestHeaders);
    expect(result.statusCode).toBe(status);
    expect(result.json()).toEqual({ code, message: expect.any(String) });
    expect(result.body).not.toContain("REQUEST_PRIVATE_SENTINEL");
  };
  const jsonHeaders = { ...headers, "content-type": "application/json" };
  for (const payload of [{ content: "REQUEST_PRIVATE_SENTINEL" }, { model: "other" }, { REQUEST_PRIVATE_SENTINEL: true }, "null", "[]", '{"REQUEST_PRIVATE_SENTINEL":']) {
    await reject(400, "INVALID_INPUT", payload, undefined, jsonHeaders);
  }
  await reject(400, "INVALID_INPUT", {}, `${f.url()}?model=REQUEST_PRIVATE_SENTINEL`);
  await reject(403, "INVALID_ORIGIN", {}, f.url(), { ...headers, origin: "https://other.test" });
  await reject(403, "INVALID_HOST", {}, f.url(), { ...headers, host: "other.test:4310" });
  await reject(409, "SESSION_NAME_NO_QUESTION", {});
  await reject(409, "SESSION_NAME_NO_QUESTION", {}, f.url(attachmentOnly.id));
  await reject(403, "MAIN_ONLY", {}, f.url(taskSession.id));
  await reject(404, "SESSION_NOT_FOUND", {}, f.url("S-missing"));
  await reject(404, "SESSION_NOT_FOUND", {}, f.url(f.session.id, otherScope));
  expect(publicState(f)).toEqual(before);
  expect(otherRuntime.snapshot()).toEqual(otherBefore);
  store.setTaskDeleted(task.id, "2024-01-01");
  await reject(404, "SESSION_NOT_FOUND", {}, f.url(taskSession.id));
  expect(resolves).not.toHaveBeenCalled();
  expect(otherResolves).not.toHaveBeenCalled();
  expect(f.calls).toEqual([]);
  expect(projectModelUsage(store, null).total).toBeNull();
});

it("bounds model selection as well as the short request and prevents a late selection from issuing a request", async () => {
  const f = await fixture();
  f.save("current-main", activeKey);
  const prepared = await f.runtime.factory.resolveModel("main");
  f.store.message(f.session.id, "user", "First public question");
  const before = publicState(f);
  let finishSelection!: (model: typeof prepared) => void;
  const selection = new Promise<typeof prepared>(resolve => { finishSelection = resolve; });
  const resolveModel = vi.spyOn(f.runtime.factory, "resolveModel").mockReturnValue(selection);
  const completeSimple = vi.spyOn(prepared.modelRuntime, "completeSimple");
  const deadline = new AbortController();
  const original = AbortSignal.timeout;
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => ms === 30_000 ? deadline.signal : original(ms));
  onTestFinished(() => { finishSelection(prepared); timeout.mockRestore(); });
  const pending = f.post({}).then(response => response);
  await waitFor(() => resolveModel.mock.calls.length === 1);
  deadline.abort(new DOMException("Fixture deadline", "TimeoutError"));
  const result = await pending;
  expect(result.statusCode).toBe(504);
  expect(result.json().code).toBe("SESSION_NAME_SUGGESTION_FAILED");
  finishSelection(prepared);
  await selection;
  expect(completeSimple).not.toHaveBeenCalled();
  expect(f.calls).toEqual([]);
  expect(publicState(f)).toEqual(before);
  expect(projectModelUsage(f.store, null).total).toBeNull();
});

it("uses Pi defaults and the SDK-owned credential when no managed model is assigned", async () => {
  const f = await fixture();
  const provider = "pi-name-fixture", model = "legacy-main", key = "sdk-configured-fixture-key";
  await mkdir(f.config.piDir, { recursive: true });
  await Promise.all([
    writeFile(join(f.config.piDir, "settings.json"), JSON.stringify({ defaultProvider: provider, defaultModel: model })),
    writeFile(join(f.config.piDir, "models.json"), JSON.stringify({ providers: { [provider]: {
      baseUrl: `${f.baseUrl}/${model}`, api: "anthropic-messages", models: [{ id: model, name: model, input: ["text"], reasoning: false, contextWindow: 32000, maxTokens: 1000 }],
    } } })),
    writeFile(join(f.config.piDir, "auth.json"), JSON.stringify({ [provider]: { type: "api_key", key } })),
  ]);
  f.store.message(f.session.id, "user", "Legacy model input");
  const pending = f.post({}).then(response => response);
  const call = await f.call(0);
  expectPrompt(call, model, key, "Legacy model input");
  reply(call, "Legacy model title");
  expect((await pending).json()).toEqual({ name: "Legacy model title" });
  expect(f.calls).toHaveLength(1);
});

it.each(["http", "invalid output", "redirect", "timeout", "credential echo"])("returns a safe failure after one request (%s)", async failure => {
  const f = await fixture();
  f.save("current-main", activeKey);
  f.store.message(f.session.id, "user", "First public question");
  const before = publicState(f);
  const deadline = new AbortController();
  if (failure === "timeout") {
    const original = AbortSignal.timeout;
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => ms === 30_000 ? deadline.signal : original(ms));
    onTestFinished(() => timeout.mockRestore());
  }
  const pending = f.post({}).then(response => response);
  const call = await f.call(0);
  if (failure === "timeout") {
    call.response.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders();
    deadline.abort(new DOMException("PRIVATE_DIAGNOSTIC_SENTINEL", "TimeoutError"));
  } else if (failure === "redirect") {
    call.response.writeHead(307, { location: `${f.baseUrl}/another-connection` }).end();
  } else if (failure === "http") {
    call.response.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: `PRIVATE_DIAGNOSTIC_SENTINEL ${activeKey}` } }));
  } else reply(call, failure === "invalid output" ? "one\ntwo" : activeKey);
  const result = await pending;
  await call.closed;
  expect(result.statusCode).toBe(failure === "timeout" ? 504 : 502);
  expect(result.json()).toEqual({ code: "SESSION_NAME_SUGGESTION_FAILED", message: expect.any(String) });
  expect(result.body).not.toContain("PRIVATE_DIAGNOSTIC_SENTINEL");
  expect(result.body).not.toContain(activeKey);
  expect(f.calls).toHaveLength(1);
  expect(publicState(f)).toEqual(before);
  expect(projectModelUsage(f.store, null).total).toBe(["invalid output", "credential echo"].includes(failure) ? 10 : null);
});

it("cancels on a disconnected HTTP client and while stopping the project, then reopens without writing a name", async () => {
  const f = await fixture();
  f.save("current-main", activeKey);
  f.store.message(f.session.id, "user", "First public question");
  const before = f.store.session(f.session.id);
  const base = await f.app.listen({ host: "127.0.0.1", port: 0 });
  const client = httpRequest(base + f.url(), { method: "POST", headers, signal: AbortSignal.timeout(5_000) });
  client.on("error", () => {});
  client.end();
  try {
    const call = await f.call(0);
    call.response.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders();
    client.destroy();
    await call.closed;
    expect(call.response.writableEnded).toBe(false);
  } finally { client.destroy(); }
  const pending = f.post({}).then(response => response);
  const call = await f.call(1);
  const stopped = f.app.inject({ method: "POST", url: `${f.api}/stop`, headers, payload: { confirmed: true } }).then(response => response);
  const result = await pending;
  expect(result.statusCode).toBe(499);
  expect(result.json().code).toBe("SESSION_NAME_SUGGESTION_FAILED");
  expect((await stopped).json().status).toBe("stopped");
  await call.closed;
  expect(call.response.writableEnded).toBe(false);
  expect(f.calls).toHaveLength(2);
  const reopened = await f.projects.start(f.runtime.config.projectId!);
  expect(reopened.store.session(f.session.id)).toEqual(before);
  expect(reopened.store.messages(f.session.id).map(message => message.content)).toEqual(["First public question"]);
  expect(projectModelUsage(reopened.store, null).total).toBeNull();
});

it("migrates a legacy usage table without losing data, indexes, or deduplication, and leaves legacy public text intact", async () => {
  const dir = await tempDir(), path = join(dir, "project.sqlite");
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const before = new Store(path);
  const session = before.createSession("Legacy session");
  const question = "$unknown Historical question";
  before.message(session.id, "user", question);
  const messages = before.messages(session.id);
  before.raw.exec("DROP INDEX message_first_user; ALTER TABLE messages DROP COLUMN leadingSkillEnd; ALTER TABLE messages DROP COLUMN isProposalRejection; DROP TABLE project_model_usage");
  before.close();
  const db = new Database(path);
  db.exec(`CREATE TABLE project_model_usage (sessionId TEXT NOT NULL, entryId TEXT NOT NULL, executionId TEXT NOT NULL,
    taskId TEXT, identity TEXT NOT NULL, provider TEXT NOT NULL, modelId TEXT NOT NULL, input INTEGER NOT NULL,
    output INTEGER NOT NULL, cacheRead INTEGER NOT NULL, cacheWrite INTEGER NOT NULL, PRIMARY KEY (sessionId, entryId));
    CREATE INDEX project_usage_task ON project_model_usage(taskId);`);
  const model = { provider: "legacy", modelId: "fixture", api: "anthropic-messages", baseUrl: "https://example.test" };
  const values = { input: 10, output: 2, cacheRead: 3, cacheWrite: 4 };
  db.prepare("INSERT INTO project_model_usage VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run("sdk", "entry", "old-exec", null, usageIdentity(model), model.provider, model.modelId, 10, 2, 3, 4);
  db.close();
  const migrated = new Store(path);
  try {
    expect(migrated.messages(session.id)).toEqual(messages);
    expect(migrated.firstMainQuestion(session.id)).toEqual({ content: question, leadingSkillEnd: 0 });
    expect(projectModelUsage(migrated, null)).toMatchObject({ total: 19, models: [{ main: { total: 19, cacheRead: 3, cacheWrite: 4 } }] });
    recordModelUsage(migrated, { ...model, ...values, sessionId: "sdk", entryId: "entry", executionId: "duplicate", taskId: null });
    recordModelUsage(migrated, { ...model, ...values, sessionId: session.id, entryId: "title-fixture", executionId: null, taskId: null });
  } finally { migrated.close(); }
  const reopened = new Store(path);
  try {
    expect(reopened.raw.prepare("SELECT sessionId, entryId, executionId FROM project_model_usage ORDER BY rowid").all()).toEqual([
      { sessionId: "sdk", entryId: "entry", executionId: "old-exec" }, { sessionId: session.id, entryId: "title-fixture", executionId: null },
    ]);
    expect(reopened.raw.pragma("index_info(project_usage_task)")).toMatchObject([{ name: "taskId" }]);
    expect(projectModelUsage(reopened, null).total).toBe(38);
  } finally { reopened.close(); }
});
