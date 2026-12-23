import { it, expect, onTestFinished, vi } from "vitest";
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import { once } from "node:events";
import { createAgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { loadSettings } from "../src/server/config.js";
import { usageIdentity } from "../src/server/model-usage.js";
import type { ChatReference } from "../src/shared/contracts.js";
import { tempDir, testConfig, taskFixture } from "./helpers.js";
import { waitFor } from "./fakes.js";
import { anthropicTextResponse, anthropicToolResponse } from "./model-http.js";

type Request = { body: Record<string, unknown>; headers: IncomingHttpHeaders; response: ServerResponse; closed: Promise<void> };
async function fixture(managed = false) {
  const requests: Request[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push({ body: JSON.parse(body), headers: request.headers, response, closed: once(response, "close").then(() => {}) });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing port");
  const root = await tempDir(), config = testConfig(root, await tempDir(), 4310), store = new Store(":memory:");
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  const baseUrl = `http://127.0.0.1:${address.port}`;
  models.registerProvider("naming-fixture", { api: "anthropic-messages", baseUrl,
    apiKey: "offline", models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text"],
      contextWindow: 32000, maxTokens: 1000, cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }] });
  const factory = new AgentFactory(config, store, createAgentSession, managed ? undefined : { models, provider: "naming-fixture", model: "fixture" });
  let runtime = new Runtime(config, store, factory);
  onTestFinished(async () => {
    server.closeAllConnections();
    await runtime.close();
    store.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  return { requests, get runtime() { return runtime; }, store, models, baseUrl, session: store.sessions()[0]!.id,
    async restart() {
      await runtime.close();
      runtime = new Runtime(config, store, new AgentFactory(config, store, createAgentSession, { models, provider: "naming-fixture", model: "fixture" }));
    },
    async request(index: number) { await waitFor(() => requests.length > index); return requests[index]!; },
    async idle(id: string) { await waitFor(() => !runtime.snapshot().busySessionIds.includes(id)); },
    usage: () => store.raw.prepare("SELECT * FROM project_model_usage WHERE entryId LIKE 'title-%'").all(),
  };
}
const attachment = { name: "secret.txt", mimeType: "text/plain", data: Buffer.from("ATTACHMENT_PRIVATE_SENTINEL").toString("base64") };
function reply(request: Request, text: string | string[]) {
  request.response.writeHead(200, { "content-type": "text/event-stream" }).end(anthropicTextResponse(text));
}
function flushHeaders(request: Request) {
  request.response.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders();
}
function rejectRequest(request: Request, status: number) {
  request.response.writeHead(status, { "content-type": "application/json" })
    .end('{"error":{"type":"invalid_request_error","message":"fixture rejection"}}');
}
function rejectStream(request: Request) {
  request.response.end('event: error\ndata: {"type":"error","error":{"type":"invalid_request_error","message":"fixture stream rejection"}}\n\n');
}
function expectFirstQuestion(request: Request, text: string) {
  expect(request.body).toMatchObject({ model: "fixture", max_tokens: 80,
    system: [{ text: expect.stringContaining("Name the conversation") }],
    messages: [{ role: "user", content: [{ type: "text", text: `User:\n${text}` }] }],
  });
  expect(request.body.tools ?? []).toEqual([]);
  expect(JSON.stringify(request.body)).not.toContain("SKILL_PRIVATE_SENTINEL");
  expect(JSON.stringify(request.body)).not.toContain("ATTACHMENT_PRIVATE_SENTINEL");
  expect(JSON.stringify(request.body)).not.toContain(attachment.name);
}

it("waits through 503 but names after flushed Main headers, before any assistant body; no repeat on tool steps or steering", async () => {
  const f = await fixture();
  await f.runtime.send(f.session, "首轮讨论数据库迁移");
  const first = await f.request(0);
  expect(f.requests).toHaveLength(1);
  rejectRequest(first, 503);
  await waitFor(() => f.store.currentReplyActivities().some(r => r.events.some(e => e.kind === "model_waiting")));
  expect(f.requests).toHaveLength(1);
  expect(f.usage()).toEqual([]);
  const retry = await f.request(1);
  expect(retry.body).toEqual(first.body);
  expect(f.requests).toHaveLength(2);
  await f.runtime.send(f.session, "补充输入：优先考虑回滚");
  flushHeaders(retry);
  const naming = await f.request(2);
  expectFirstQuestion(naming, "首轮讨论数据库迁移");
  reply(naming, "迁移与备份方案");
  await waitFor(() => f.store.session(f.session).name === "迁移与备份方案");
  expect(f.runtime.snapshot().busySessionIds).toContain(f.session);
  expect(retry.response.writableEnded).toBe(false);
  expect(f.store.messages(f.session).map(m => m.role)).toEqual(["user", "user"]);

  retry.response.end(anthropicToolResponse("bash", { command: "printf TOOL_PRIVATE_SENTINEL" }));
  const continuation = await f.request(3);
  expect(JSON.stringify(continuation.body)).toContain("TOOL_PRIVATE_SENTINEL");
  expect(JSON.stringify(continuation.body)).toContain("补充输入：优先考虑回滚");
  rejectRequest(continuation, 503);
  const continuationRetry = await f.request(4);
  expect(continuationRetry.body).toEqual(continuation.body);
  reply(continuationRetry, "先备份，再设计回滚。");
  await f.idle(f.session);
  expect(f.requests).toHaveLength(5);
  expect(f.usage()).toHaveLength(1);
  expect(f.store.session(f.session).name).toBe("迁移与备份方案");
}, 10_000);

it("does not hold Main streaming, final settlement, or a later stopped turn behind naming", async () => {
  const f = await fixture();
  await f.runtime.send(f.session, "请讨论迁移数据库的方案");
  const first = await f.request(0);
  flushHeaders(first);
  const naming = await f.request(1);
  const body = anthropicTextResponse(["先考虑备份。", "再验证迁移。"]);
  const final = body.indexOf("event: message_delta");
  first.response.write(body.slice(0, final));
  await waitFor(() => f.store.currentChatText(f.session)?.text.includes("先考虑备份。") === true);
  expect(f.store.session(f.session).name).toBe("请讨论迁移数据库的方案");
  first.response.end(body.slice(final));
  await f.idle(f.session);
  await f.runtime.send(f.session, "第二轮问题");
  await f.request(2);
  await f.runtime.stopSession(f.session);
  await f.idle(f.session);
  expect(naming.response.destroyed).toBe(false);
  reply(naming, "数据库迁移");
  await waitFor(() => f.store.session(f.session).name === "数据库迁移");
  expect(f.requests).toHaveLength(3);
  expect(f.usage()).toHaveLength(1);
  expect(f.store.messages(f.session).some(m => m.content === "数据库迁移")).toBe(false);
});

it("cancels idle Main title work and severs the real SDK history binding on deletion", async () => {
  const f = await fixture();
  const other = f.store.createSession("Other Main");
  await f.runtime.send(f.session, "Original conversation sentinel");
  const first = await f.request(0);
  flushHeaders(first);
  const naming = await f.request(1);
  first.response.end(anthropicTextResponse("Original answer sentinel"));
  await f.idle(f.session);
  expect(f.store.session(f.session).sdkSessionFile).toBeTruthy();
  expect(f.runtime.mainLayer.agents.has(f.session)).toBe(true);
  const candidate = f.runtime.suggestSessionName(f.session, new AbortController().signal).catch(error => error);
  const suggestion = await f.request(2);
  expect(f.runtime.deleteMainSession(f.session)).toEqual({ deletedSessionId: f.session, nextMainSessionId: other.id });
  await Promise.all([naming.closed, suggestion.closed]);
  expect(await candidate).toMatchObject({ code: "SESSION_NOT_FOUND" });
  expect(f.runtime.mainLayer.agents.has(f.session)).toBe(false);
  expect(f.store.setAutomaticSessionName(f.session, "Late title")).toBe(false);
  expect(f.store.executions().some(execution => execution.sessionId === f.session)).toBe(false);
  expect(JSON.stringify(f.store.eventList())).not.toContain("Original answer sentinel");
  await f.restart();
  await expect(f.runtime.send(f.session, "old ID")).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
  await f.runtime.send(other.id, "Another independent conversation");
  const next = await f.request(3);
  expect(JSON.stringify(next.body)).not.toContain("Original conversation sentinel");
  reply(next, "Independent answer");
  reply(await f.request(4), "Independent conversation");
  await f.idle(other.id);
});

it("names a first turn that ends on a question card without public assistant text", async () => {
  const f = await fixture();
  await f.runtime.send(f.session, "讨论数据迁移方式");
  const first = await f.request(0);
  flushHeaders(first);
  const naming = await f.request(1);
  first.response.end(anthropicToolResponse("ask_user", { kind: "text", question: "从哪种数据库迁出？" }));
  reply(await f.request(2), "");
  await f.idle(f.session);
  expect(f.store.session(f.session).pendingQuestionId).toBeTruthy();
  expect(f.store.messages(f.session).filter(m => m.role === "assistant" && m.content && !m.question)).toEqual([]);
  reply(naming, "数据迁移方式");
  await waitFor(() => f.store.session(f.session).name === "数据迁移方式");
  expect(f.requests).toHaveLength(3);
});

it.each(["", "x".repeat(101), "one\ntwo"])("keeps the temporary name after invalid output (%j)", async (invalid) => {
  const f = await fixture();
  await f.runtime.send(f.session, "首轮原始名称");
  reply(await f.request(0), "首轮公开回答");
  reply(await f.request(1), invalid);
  await waitFor(() => f.usage().length === 1);
  expect(f.store.session(f.session).name).toBe("首轮原始名称");
  await f.idle(f.session);
  await f.runtime.send(f.session, "后续问题");
  reply(await f.request(2), "后续回答");
  await f.idle(f.session);
  expect(f.requests).toHaveLength(3);
});

it.each(["http 503", "timeout"])("keeps the temporary title and does not retry after naming %s", async (scenario) => {
  const f = await fixture();
  let expire: AbortController | undefined;
  if (scenario === "timeout") {
    expire = new AbortController();
    const original = AbortSignal.timeout;
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => ms === 30_000 ? expire!.signal : original(ms));
    onTestFinished(() => spy.mockRestore());
  }
  await f.runtime.send(f.session, "首轮原始名称");
  reply(await f.request(0), "首轮公开回答");
  const naming = await f.request(1);
  if (expire) expire.abort(new DOMException("Fixture deadline reached", "TimeoutError"));
  else rejectRequest(naming, 503);
  await naming.closed;
  await waitFor(() => !f.runtime.hasActivity);
  expect(f.store.session(f.session).name).toBe("首轮原始名称");
  expect(f.usage()).toEqual([]);
  expect(f.requests).toHaveLength(2);
});

it.each(["failure", "stop"])("does not name or retry when the first run ends before successful headers (%s)", async (scenario) => {
  const f = await fixture();
  await f.runtime.send(f.session, "首轮原始名称");
  const first = await f.request(0);
  if (scenario === "stop") await f.runtime.stopSession(f.session);
  else rejectRequest(first, 400);
  await f.idle(f.session);
  expect(f.store.session(f.session).name).toBe("首轮原始名称");
  expect(f.requests).toHaveLength(1);
  await f.runtime.send(f.session, "后续问题");
  reply(await f.request(1), "后续回答");
  await f.idle(f.session);
  expect(f.requests).toHaveLength(2);
  expect(f.store.session(f.session).name).toBe("首轮原始名称");
});

it.each(["stop", "failure", "shutdown"])("cancels a real in-flight naming response on first-run %s", async (scenario) => {
  const f = await fixture();
  await f.runtime.send(f.session, "首轮原始名称");
  const first = await f.request(0);
  flushHeaders(first);
  const naming = await f.request(1);
  flushHeaders(naming);
  if (scenario === "stop") await f.runtime.stopSession(f.session);
  else if (scenario === "shutdown") await f.runtime.close();
  else rejectStream(first);
  // Report success only after the transport has actually closed the title response.
  await naming.closed;
  expect(naming.response.writableEnded).toBe(false);
  await waitFor(() => !f.runtime.hasActivity);
  expect(f.store.session(f.session).name).toBe("首轮原始名称");
  expect(f.requests).toHaveLength(2);
});

it("discards a late result even when the naming implementation ignores abort, but still counts its usage", async () => {
  const f = await fixture();
  const complete = f.models.completeSimple.bind(f.models);
  const completion = vi.spyOn(f.models, "completeSimple").mockImplementation((model, context, options) =>
    complete(model, context, { ...options, signal: undefined }));
  onTestFinished(() => completion.mockRestore());
  await f.runtime.send(f.session, "首轮原始名称");
  flushHeaders(await f.request(0));
  const naming = await f.request(1);
  await f.runtime.stopSession(f.session);
  reply(naming, "来迟的名称");
  await waitFor(() => !f.runtime.hasActivity);
  expect(f.usage()).toHaveLength(1);
  expect(f.store.session(f.session).name).toBe("首轮原始名称");
});

it.each(["stop", "failure"])("does not roll back a title already committed before first-run %s", async (scenario) => {
  const f = await fixture();
  await f.runtime.send(f.session, "首轮原始名称");
  const first = await f.request(0);
  flushHeaders(first);
  reply(await f.request(1), "已提交的主题");
  await waitFor(() => f.store.session(f.session).name === "已提交的主题");
  if (scenario === "stop") await f.runtime.stopSession(f.session);
  else rejectStream(first);
  await f.idle(f.session);
  expect(f.store.session(f.session).name).toBe("已提交的主题");
  expect(f.usage()).toHaveLength(1);
});

it.each(["before send", "before headers", "while naming"])("gives manual saves priority %s, even when they save the same title", async (when) => {
  const f = await fixture();
  const manual = "手动设置的完整名称".repeat(4);
  if (when === "before send") f.store.renameSession(f.session, manual);
  await f.runtime.send(f.session, "首条问题");
  const first = await f.request(0);
  if (when === "before headers") f.store.renameSession(f.session, f.store.session(f.session).name);
  reply(first, "公开回答");
  if (when === "while naming") {
    const naming = await f.request(1);
    f.store.renameSession(f.session, f.store.session(f.session).name);
    reply(naming, "未采用的名称");
    await waitFor(() => f.usage().length === 1);
  }
  await f.idle(f.session);
  expect(f.store.session(f.session).name).toBe(when === "before send" ? manual : "首条问题");
  expect(f.requests).toHaveLength(when === "while naming" ? 2 : 1);
});

it("does not retain naming eligibility when the first actor cannot start", async () => {
  const f = await fixture();
  const createActor = vi.spyOn(f.runtime.factory, "createActor").mockRejectedValueOnce(new Error("fixture startup failure"));
  onTestFinished(() => createActor.mockRestore());
  await f.runtime.send(f.session, "首轮原始名称");
  await f.idle(f.session);
  expect(f.requests).toHaveLength(0);
  await f.runtime.send(f.session, "第二条问题");
  reply(await f.request(0), "公开回答");
  await f.idle(f.session);
  expect(f.requests).toHaveLength(1);
  expect(f.store.session(f.session).name).toBe("首轮原始名称");
});

it("pins naming and usage to the first run's original managed connection", async () => {
  const f = await fixture(true);
  let otherRequests = 0;
  const other = createServer((_request, response) => { otherRequests++; response.writeHead(500).end(); });
  other.listen(0, "127.0.0.1");
  await once(other, "listening");
  onTestFinished(async () => { other.closeAllConnections(); await new Promise<void>(resolve => other.close(() => resolve())); });
  const address = other.address();
  if (!address || typeof address === "string") throw Error("Missing port");
  const settings = f.runtime.factory.modelSettingsStore;
  const ref = "${titleGateway2}", originalKey = "!original title-$UNEXPANDED_TITLE_KEY";
  vi.stubEnv("titleGateway2", originalKey);
  vi.stubEnv("UNEXPANDED_TITLE_KEY", "would-be-replacement");
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const model = { protocol: "anthropic" as const, modelId: "fixture", apiKey: ref };
  const saved = settings.save({ ...model, baseUrl: f.baseUrl, expectedRevision: 0 });
  const original = await f.runtime.factory.resolveModel("main");
  await f.runtime.send(f.session, "讨论数据库迁移");
  const first = await f.request(0);
  vi.stubEnv("titleGateway2", undefined);
  settings.save({ ...model, id: saved.defaultModelId!, baseUrl: `http://127.0.0.1:${address.port}`, apiKey: "replacement-key", expectedRevision: 1 });
  flushHeaders(first);
  const naming = await f.request(1);
  expectFirstQuestion(naming, "讨论数据库迁移");
  expect(first.headers["x-api-key"]).toBe(originalKey);
  expect(naming.headers["x-api-key"]).toBe(originalKey);
  reply(naming, "数据库迁移");
  await waitFor(() => f.store.session(f.session).name === "数据库迁移");
  first.response.end(anthropicTextResponse("先备份再迁移。"));
  await f.idle(f.session);
  const execution = f.store.executions().find(item => item.sessionId === f.session)!;
  expect(f.usage()).toMatchObject([{
    executionId: execution.id, taskId: null, input: 1, output: 1,
    identity: usageIdentity({ ...original.model, modelId: original.model.id }),
  }]);
  expect(otherRequests).toBe(0);
});

it("previews names with the current reference, reports missing values, and suppresses credential echo in either naming path", async () => {
  const f = await fixture(true);
  const name = "suggestGateway2", initial = "!initial title-$TITLE_LITERAL_TEST", current = "!current title-${TITLE_LITERAL_TEST}";
  vi.stubEnv("TITLE_LITERAL_TEST", "would-be-replacement");
  vi.stubEnv(name, initial);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  f.runtime.factory.modelSettingsStore.save({ protocol: "anthropic", baseUrl: f.baseUrl, modelId: "fixture",
    apiKey: "${suggestGateway2}", expectedRevision: 0 });
  await f.runtime.send(f.session, "Temporary user topic");
  const first = await f.request(0);
  flushHeaders(first);
  const auto = await f.request(1);
  expect(auto.headers["x-api-key"]).toBe(initial);
  reply(auto, `Reflected ${initial}`);
  first.response.end(anthropicTextResponse("normal reply"));
  await f.idle(f.session);
  await waitFor(() => f.usage().length === 1);
  expect(f.store.session(f.session).name).toBe("Temporary user topic");

  vi.stubEnv(name, " \t ");
  const suggest = () => f.runtime.suggestSessionName(f.session, new AbortController().signal);
  await expect(suggest()).rejects.toMatchObject({ code: "API_KEY_ENV_UNAVAILABLE", message: expect.stringContaining("启动 PiDone") });
  expect(f.requests).toHaveLength(2);
  vi.stubEnv(name, current);
  const denied = expect(suggest()).rejects.toMatchObject({ code: "SESSION_NAME_SUGGESTION_FAILED" });
  const reflected = await f.request(2);
  expect(reflected.headers["x-api-key"]).toBe(current);
  reply(reflected, `Reflected ${current}`);
  await denied;
  const result = suggest();
  const naming = await f.request(3);
  expectFirstQuestion(naming, "Temporary user topic");
  expect(naming.headers["x-api-key"]).toBe(current);
  reply(naming, "Safe preview name");
  await expect(result).resolves.toEqual({ name: "Safe preview name" });
  expect(f.store.session(f.session).name).toBe("Temporary user topic");
  for (const key of [initial, current]) expect(JSON.stringify(f.store.eventList())).not.toContain(key);
});

async function selectSkill(f: Awaited<ReturnType<typeof fixture>>, name: string) {
  const resources = f.runtime.factory.resources;
  const skill = await resources.createSkill({ name, description: `${name}-SKILL_PRIVATE_SENTINEL` });
  await resources.setRoleSkill("main", skill.id, true, skill.selectionVersion);
  return (start: number): ChatReference => ({ kind: "skill", start, end: start + name.length + 1, id: skill.id, name });
}

it("removes only validated leading Skill ranges, keeps Main input, and caps the title and request without splitting Unicode", async () => {
  const f = await fixture();
  const alpha = await selectSkill(f, "naming-alpha");
  const beta = await selectSkill(f, "naming-beta");
  const leading = "  $naming-alpha\n \t$naming-beta   ";
  const intro = "$not-confirmed\n\t报价 $500 询问資料遷移😀";
  const right = " 后缀 $naming-alpha ";
  const normalized = `${intro.replace(/\s+/g, " ")}${right}`;
  const fill = "界".repeat(3999 - normalized.length);
  const text = `${leading}${intro}${right}${fill}😀tail`;
  const references = [alpha(text.lastIndexOf("$naming-alpha")), beta(leading.indexOf("$naming-beta")), alpha(2)];
  await f.runtime.send(f.session, text, [attachment], references);
  expect(f.store.messages(f.session).find(message => message.role === "user")?.content).toBe(text);
  expect(references).toEqual([alpha(text.lastIndexOf("$naming-alpha")), beta(leading.indexOf("$naming-beta")), alpha(2)]);
  expect(f.store.session(f.session).name).toBe(Array.from(normalized).slice(0, 28).join(""));
  const first = await f.request(0);
  const main = JSON.stringify(first.body.messages);
  expect(main).toContain(JSON.stringify(text).slice(1, -1));
  expect(main).toContain("naming-alpha-SKILL_PRIVATE_SENTINEL");
  expect(main).toContain("naming-beta-SKILL_PRIVATE_SENTINEL");
  expect(main).toContain(attachment.name);
  reply(first, "先备份数据库。");
  const naming = await f.request(1);
  expectFirstQuestion(naming, `${normalized}${fill}`);
  reply(naming, "数据库迁移报价");
  await waitFor(() => f.store.session(f.session).name === "数据库迁移报价");
});

it.each([true, false])("does not summarize a Skill-only first message (has attachment: %s)", async (withAttachment) => {
  const f = await fixture();
  const ref = await selectSkill(f, "naming-alpha");
  const original = "自定义但未标记手动的初始标题仍保持不变".repeat(2);
  f.store.patchSession(f.session, { name: original });
  const name = "😀".repeat(29) + ".txt";
  await f.runtime.send(f.session, "$naming-alpha  \n ", withAttachment ? [{ ...attachment, name }] : [], [ref(0)]);
  const expected = withAttachment ? "😀".repeat(28) : original;
  expect(f.store.session(f.session).name).toBe(expected);
  reply(await f.request(0), "公开回答");
  await f.idle(f.session);
  await f.restart();
  expect(f.store.session(f.session).name).toBe(expected);
  await f.runtime.send(f.session, "后续真正的问题");
  reply(await f.request(1), "公开回答");
  await f.idle(f.session);
  expect(f.requests).toHaveLength(2);
  expect(f.usage()).toEqual([]);
});

it("does not offer a suggestion when the saved first public input is only a validated Skill", async () => {
  const f = await fixture();
  const ref = await selectSkill(f, "naming-alpha");
  await f.runtime.send(f.session, "$naming-alpha", [], [ref(0)]);
  reply(await f.request(0), "公开回答");
  await f.idle(f.session);
  await f.restart();
  await expect(f.runtime.suggestSessionName(f.session, new AbortController().signal)).rejects.toMatchObject({
    code: "SESSION_NAME_NO_QUESTION", status: 409,
  });
  expect(f.requests).toHaveLength(1);
  expect(f.usage()).toEqual([]);
});

it("retains an unconfirmed leading Skill-like token even before a confirmed reference", async () => {
  const f = await fixture();
  const ref = await selectSkill(f, "naming-alpha");
  const prefix = "$unknown   ";
  await f.runtime.send(f.session, `${prefix}$naming-alpha\n报价 $500`, [], [ref(prefix.length)]);
  const title = "$unknown $naming-alpha 报价 $500";
  expect(f.store.session(f.session).name).toBe(Array.from(title).slice(0, 28).join(""));
  reply(await f.request(0), "公开回答");
  const naming = await f.request(1);
  expectFirstQuestion(naming, title);
  reply(naming, "报价主题");
  await waitFor(() => f.store.session(f.session).name === "报价主题");
});

it("does not name a Task conversation", async () => {
  const f = await fixture();
  // Leave the Task paused so this exercises a first chat turn, not background scheduling.
  const task = f.store.insertTask(taskFixture(f.store, { status: "paused", phase: "已暂停", worktree: await tempDir() }));
  const session = f.store.createSession(task.title, task.id);
  await f.runtime.send(session.id, "Task 首条问题");
  reply(await f.request(0), "Task 公开回答");
  await f.idle(session.id);
  expect(f.store.messages(session.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ role: "assistant", content: "Task 公开回答" }),
  ]));
  expect(f.store.task(task.id).status).toBe("paused");
  expect(f.requests).toHaveLength(1);
  expect(f.store.session(session.id).name).toBe(task.title);
});

it.each(["public history", "system continuation"])("does not auto-name after %s", async (scenario) => {
  const f = await fixture();
  const original = f.store.session(f.session).name;
  let index = 0;
  if (scenario === "public history") {
    f.store.message(f.session, "user", "历史问题");
    f.store.message(f.session, "assistant", "历史回答");
  } else {
    // Exercise the same internal entry point used for system-originated follow-ups.
    (f.runtime as unknown as { tellMain(id: string, text: string): void }).tellMain(f.session, "系统续接消息");
    reply(await f.request(index++), "续接回答");
    await f.idle(f.session);
    expect(f.store.session(f.session).sdkSessionFile).toBeTruthy();
    expect(f.store.messages(f.session).some(m => m.role === "user")).toBe(false);
  }
  await f.runtime.send(f.session, "后续问题");
  reply(await f.request(index++), "后续回答");
  await f.idle(f.session);
  expect(f.requests).toHaveLength(index);
  expect(f.store.session(f.session).name).toBe(original);
});
