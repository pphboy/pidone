import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { createAgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { ExternalSkillCache } from "../src/server/external-skill-cache.js";
import { ExternalSkillsDiscovery, externalRoots } from "../src/server/external-skills.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import type { MainSkillAction, MainSkillActionCard } from "../src/shared/main-skill-actions.js";
import { anthropicTextResponse, anthropicToolResponse } from "./model-http.js";
import { tempDir, testConfig, taskFixture } from "./helpers.js";
import { attachFixtureRuntime, buildFixtureServer, fixtureApi } from "./project-server.js";

interface Block { type: string; text?: string; content?: Block[] | string; }
const text = (content: Block[] | string) => typeof content === "string" ? content : content.map(part => part.text ?? "").join("\n");
interface ModelRequest {
  body: { messages: { role: string; content: Block[] | string }[]; tools?: { name: string }[]; system: Block[] };
  response: ServerResponse;
}
const finish = (r: ModelRequest, answer = "finished") => r.response.writeHead(200, { "content-type": "text/event-stream" }).end(anthropicTextResponse(answer));
const call = (r: ModelRequest, name: string, args: Record<string, unknown>) => r.response.writeHead(200, { "content-type": "text/event-stream" }).end(anthropicToolResponse(name, args));
const requestText = (r: ModelRequest) => r.body.messages.map(message => text(message.content)).join("\n");
const tail = (r: ModelRequest) => text(r.body.messages.at(-1)!.content);

async function fixture() {
  const root = await tempDir(), data = join(root, "data"), project = join(root, "project");
  await mkdir(project);
  const config = { ...testConfig(project, data, 4310), globalSkillCache: new ExternalSkillCache(
    new ExternalSkillsDiscovery("global", externalRoots({ scope: "global", home: join(root, "external-home"), env: {} })),
  ) };
  const requests: ModelRequest[] = [];
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw) as ModelRequest["body"];
    if (JSON.stringify(body.system).includes("Name the conversation")) {
      finish({ body, response }, "Fixture conversation");
      return;
    }
    requests.push({ body, response });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture port");
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("skill-fixture", { api: "anthropic-messages", baseUrl: `http://127.0.0.1:${address.port}`,
    apiKey: "offline", models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text", "image"],
      contextWindow: 32_000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  const store = new Store(join(data, "fixture.sqlite"));
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "skill-fixture", model: "fixture" });
  const runtime = new Runtime(config, store, factory);
  const app = await buildFixtureServer(config, store, { logger: false });
  attachFixtureRuntime(app, runtime);
  const sessionId = store.sessions()[0]!.id;
  const path = `${fixtureApi}/sessions/${sessionId}/skill-actions`;
  const host = `127.0.0.1:${config.port}`;
  const listThroughHttp = async () => {
    const response = await app.inject({ method: "GET", url: path, headers: { host } });
    expect(response.statusCode).toBe(200);
    return response.json<MainSkillActionCard[]>();
  };
  const req = async (index: number) => { await vi.waitFor(() => expect(requests.length).toBeGreaterThan(index)); return requests[index]!; };
  const list = () => runtime.listMainSkillActions(sessionId);
  const card = async (index: number) => { await vi.waitFor(() => expect(list().length).toBeGreaterThan(index)); return list()[index]!; };
  const idle = () => vi.waitFor(() => expect(runtime.snapshot().busySessionIds).not.toContain(sessionId));
  const send = async (input: string, attachments?: Parameters<Runtime["send"]>[2], references?: Parameters<Runtime["send"]>[3]) => {
    const result = await runtime.send(sessionId, input, attachments, references);
    if (!("message" in result)) throw new Error("Expected ordinary Main input");
    return result.message;
  };
  const choose = (id: string, action: MainSkillAction) => app.inject({ method: "POST", url: `${path}/${id}/decision`,
    headers: { host, origin: `http://${host}`, "sec-fetch-site": "same-origin" }, payload: { action },
  });
  const decide = async (id: string, action: MainSkillAction) => {
    const response = await choose(id, action);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<MainSkillActionCard>();
  };
  const propose = (req: ModelRequest, skillId: string, action: MainSkillAction, resume?: boolean) => call(req, "propose_skill_action", { skillId, action, ...(resume && { resume }) });
  const skill = async (name: string, marker: string, explicit = false) => {
    const created = await factory.resources.createSkill({ name, description: `${name} description` });
    const { version } = await factory.resources.readFile(created.id, "SKILL.md");
    const body = `---\nname: ${name}\ndescription: ${name} description\n${explicit ? "disable-model-invocation: true\n" : ""}---\n\n${marker}\n`;
    await factory.resources.saveFile(created.id, "SKILL.md", body, version);
    return { ...created, body };
  };
  const close = async () => {
    const stopping = runtime.close();
    server.closeAllConnections();
    await stopping;
    await app.close();
    store.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  };
  return { store, runtime, sessionId, factory, requests, req, list, listThroughHttp, card, idle, send, choose, decide, propose, skill, close };
}

let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => { f = await fixture(); });
afterEach(async () => { await f.close(); });

it("adds Main-only tools, queries actual explicit-only state, preserves native and ordinary $ input", async () => {
  const explicit = await f.skill("only-explicit", "EXPLICIT_SKILL_BODY", true);
  await f.factory.resources.setRoleSkill("main", explicit.id, true, explicit.selectionVersion);
  await f.send("check the Skill index");
  const first = await f.req(0);
  expect(first.body.tools?.map(tool => tool.name)).toEqual(expect.arrayContaining(["read", "edit", "write", "search_skills", "propose_skill_action"]));
  expect(first.body.tools?.some(tool => tool.name === "bash" || tool.name === "powershell")).toBe(true);
  expect(text(first.body.system)).not.toContain("only-explicit description");
  expect(requestText(first)).not.toContain("EXPLICIT_SKILL_BODY");
  call(first, "search_skills", { query: explicit.name });
  const searched = await f.req(1);
  expect(JSON.stringify(searched.body.messages)).toContain("explicit_only");
  expect(JSON.stringify(searched.body.messages)).toContain('\\"indexed\\":false');
  expect(JSON.stringify(searched.body.messages)).not.toContain("EXPLICIT_SKILL_BODY");
  finish(searched);
  await f.idle();
  expect(f.list()).toEqual([]);
  expect(await f.runtime.chatCandidates(f.sessionId, "skill", explicit.name)).toMatchObject([{ id: explicit.id }]);
  const label = `$${explicit.name}`;
  await f.send(label, [], [{ kind: "skill", id: explicit.id, name: explicit.name, start: 0, end: label.length }]);
  const referenced = await f.req(2);
  expect(requestText(referenced)).toContain(explicit.body);
  finish(referenced);
  await f.idle();
  expect(f.list()).toEqual([]);
  const task = f.store.insertTask(taskFixture(f.store));
  const lead = f.store.createSession("Test Task Lead", task.id);
  await f.runtime.send(lead.id, "task-side tool inventory");
  const taskRequest = await f.req(3);
  expect(taskRequest.body.tools?.map(tool => tool.name)).not.toContain("search_skills");
  expect(taskRequest.body.tools?.map(tool => tool.name)).not.toContain("propose_skill_action");
  expect(taskRequest.body.tools?.map(tool => tool.name)).toContain("read");
  finish(taskRequest);
  await vi.waitFor(() => expect(f.runtime.snapshot().busySessionIds).not.toContain(lead.id));
});

it("binds a proposal to the actual user input, blocks duplicate cards and distinguishes a structured answer", async () => {
  const skill = await f.skill("bind-guide", "BOUND_BODY");
  const first = await f.send("Identical input");
  const firstRequest = await f.req(0);
  const second = await f.send("Identical input");
  f.propose(firstRequest, skill.id, "enable_main");
  const firstCard = await f.card(0);
  expect(firstCard.requestId).toBe(first.id);
  const afterTool = await f.req(1);
  f.propose(afterTool, skill.id, "enable_main");
  const secondCard = await f.card(1);
  expect(secondCard.requestId).toBe(second.id);
  const duplicate = await f.req(2);
  f.propose(duplicate, skill.id, "enable_main");
  const error = await f.req(3);
  expect(JSON.stringify(error.body.messages)).toContain("此请求已提出 Skill 操作");
  call(error, "ask_user", { kind: "text", question: "What was the intended use?" });
  finish(await f.req(4));
  await f.idle();
  const questionId = f.store.session(f.sessionId).pendingQuestionId!;
  await f.runtime.answer(f.sessionId, { questionId, optionIds: [], text: "Confirm the settings" });
  f.propose(await f.req(5), skill.id, "enable_main");
  const answerError = await f.req(6);
  expect(JSON.stringify(answerError.body.messages)).toContain("请从本次实际接收的用户请求提出 Skill 操作");
  finish(answerError);
  await f.idle();
  expect(f.list()).toHaveLength(2);
  expect(await f.runtime.chatCandidates(f.sessionId, "skill", skill.name)).toEqual([]);
});

it("runs once with exact temporary material, preserves the original input and releases resources without changing $", async () => {
  const skill = await f.skill("temporary-guide", "TEMP_BODY_FRONT_AND_END");
  const original = await f.send("ORIGINAL_WORK inspect the repository", [{
    name: "original.txt", mimeType: "text/plain", data: Buffer.from("REQUEST_ATTACHMENT_BODY").toString("base64"),
  }]);
  f.propose(await f.req(0), skill.id, "use_once");
  const { id, target } = await f.card(0);
  expect(await f.listThroughHttp()).toMatchObject([{ id, target, requestId: original.id, status: "pending" }]);
  const pending = await f.req(1);
  expect(requestText(pending)).not.toContain(skill.body);
  finish(pending);
  await f.idle();
  const beforeCount = f.requests.length;
  expect(await f.decide(id, "use_once")).toMatchObject({ result: { steps: [{ step: "use_once", status: "succeeded" }] } });
  const resume = await f.req(beforeCount);
  expect(tail(resume)).toContain(`ID ${skill.id}`);
  expect(tail(resume)).toContain(target.directory);
  expect(tail(resume)).toContain(skill.body);
  expect(tail(resume)).toContain(original.content);
  expect(tail(resume)).toContain("original.txt");
  expect(text(resume.body.system)).not.toContain(target.directory);
  expect(f.store.messages(f.sessionId).filter(m => m.role === "user")).toHaveLength(1);
  expect(await f.runtime.chatCandidates(f.sessionId, "skill", skill.name)).toEqual([]);
  const label = `$${skill.name}`;
  await expect(f.send(label, [], [{ kind: "skill", id: skill.id, name: skill.name, start: 0, end: label.length }])).rejects.toMatchObject({ code: "INVALID_REFERENCE" });
  const file = await f.factory.resources.readFile(skill.id, "SKILL.md");
  await expect(f.factory.resources.saveFile(skill.id, "SKILL.md", skill.body, file.version)).rejects.toMatchObject({ code: "SKILL_IN_USE" });
  await f.send("FOLLOWING_WORK");
  expect(f.requests).toHaveLength(beforeCount + 1);
  call(resume, "search_skills", { query: skill.name, scope: "library" });
  const resumeTool = await f.req(beforeCount + 1);
  expect(requestText(resumeTool)).toContain(skill.body);
  expect(requestText(resumeTool)).not.toContain("FOLLOWING_WORK");
  finish(resumeTool, "done with temporary guide");
  const ordinary = await f.req(beforeCount + 2);
  expect(tail(ordinary)).toContain("FOLLOWING_WORK");
  expect(requestText(ordinary)).not.toContain(skill.body);
  expect(requestText(ordinary)).not.toContain("pidone-main-skill-continuation");
  finish(ordinary);
  await f.idle();
  expect(f.list()[0]?.continuation).toEqual({ status: "completed" });
  expect(f.store.messages(f.sessionId).find(m => m.content === "done with temporary guide")?.anchorUserMessageId).toBe(original.id);
  const transcript = await readFile(f.store.session(f.sessionId).sdkSessionFile!, "utf8");
  expect(transcript).not.toContain("TEMP_BODY_FRONT_AND_END");
  expect(await f.factory.resources.saveFile(skill.id, "SKILL.md", skill.body, file.version)).toHaveProperty("version");
});

it("saves without a model call, then honors existing accepted input before enabling-and-using a new snapshot", async () => {
  const saved = await f.skill("save-guide", "SAVE_ONLY_BODY");
  const enabled = await f.skill("next-guide", "NEXT_BODY");
  await f.send("ONLY_SAVE");
  f.propose(await f.req(0), saved.id, "enable_main");
  const saveCard = await f.card(0);
  finish(await f.req(1));
  await f.idle();
  const savedReply = await f.decide(saveCard.id, "enable_main");
  expect(savedReply.continuation).toBeUndefined();
  expect(await f.runtime.chatCandidates(f.sessionId, "skill", saved.name)).toMatchObject([{ id: saved.id }]);
  expect(f.requests).toHaveLength(2);
  expect(f.store.listTasks()).toHaveLength(0);
  const original = await f.send("ENABLE_AND_RESUME original analysis");
  f.propose(await f.req(2), enabled.id, "enable_main", true);
  const card = await f.card(1);
  const pending = await f.req(3);
  await f.send("QUEUED_SUPPLEMENT (not the request to resume)");
  const receipt = await f.decide(card.id, "enable_main");
  expect(receipt.continuation?.status).toBe("queued");
  expect(await f.runtime.chatCandidates(f.sessionId, "skill", enabled.name)).toEqual([]);
  expect(f.requests).toHaveLength(4);
  finish(pending);
  const queued = await f.req(4);
  expect(tail(queued)).toContain("QUEUED_SUPPLEMENT");
  expect(text(queued.body.system)).not.toContain(card.target.directory);
  finish(queued);
  const continued = await f.req(5);
  expect(tail(continued)).toContain(original.content);
  expect(tail(continued)).not.toContain("QUEUED_SUPPLEMENT");
  expect(tail(continued)).toContain(enabled.body);
  expect(text(continued.body.system)).toContain(card.target.directory);
  continued.response.writeHead(400, { "content-type": "application/json" }).end('{"error":{"type":"invalid_request_error","message":"fixture failure"}}');
  await f.idle();
  expect(f.list()[1]).toMatchObject({ result: { steps: [{ step: "enable_main", status: "succeeded" }] }, continuation: { status: "failed" } } satisfies Partial<MainSkillActionCard>);
  expect(f.requests).toHaveLength(6);
  expect(await f.runtime.chatCandidates(f.sessionId, "skill", enabled.name)).toMatchObject([{ id: enabled.id }]);
  expect(f.store.listTasks()).toHaveLength(0);
});

it("refuses to resume an expired source after saving without a second write", async () => {
  const skill = await f.skill("gone-guide", "GONE_BODY");
  await f.send("Enable this Skill and inspect the project");
  f.propose(await f.req(0), skill.id, "enable_main", true);
  const card = await f.card(0);
  const pending = await f.req(1);
  const saved = await f.decide(card.id, "enable_main");
  expect(saved.continuation?.status).toBe("queued");
  await rm(card.target.directory, { recursive: true });
  finish(pending);
  await f.idle();
  expect(f.list()[0]).toMatchObject({ result: { steps: [{ step: "enable_main", status: "succeeded" }] }, continuation: { status: "failed" } });
  expect(f.requests).toHaveLength(2);
  const repeated = await f.choose(card.id, "enable_main");
  expect(repeated.statusCode).toBe(409);
  expect(repeated.json()).toMatchObject({ code: "SKILL_ACTION_NOT_PENDING" });
});

it("stops temporary continuation, releases material and never replays", async () => {
  const skill = await f.skill("stop-guide", "STOP_BODY");
  await f.send("use the stop guide");
  f.propose(await f.req(0), skill.id, "use_once");
  const card = await f.card(0);
  finish(await f.req(1));
  await f.idle();
  await f.decide(card.id, "use_once");
  expect(tail(await f.req(2))).toContain(skill.body);
  await f.runtime.stopSession(f.sessionId);
  await f.idle();
  expect(f.list()[0]?.continuation).toEqual({ status: "failed", code: "SKILL_CONTINUATION_STOPPED" });
  const file = await f.factory.resources.readFile(skill.id, "SKILL.md");
  await f.factory.resources.saveFile(skill.id, "SKILL.md", skill.body, file.version);
  await f.send("other ordinary message after stop");
  const after = await f.req(3);
  expect(requestText(after)).not.toContain(skill.body);
  finish(after);
  await f.idle();

  await f.send("use the stop guide for another request");
  f.propose(await f.req(4), skill.id, "use_once");
  const queued = await f.card(1);
  const pending = await f.req(5);
  expect((await f.decide(queued.id, "use_once")).continuation?.status).toBe("queued");
  await f.runtime.stopSession(f.sessionId);
  await f.idle();
  expect(f.list()[1]?.continuation).toEqual({ status: "failed", code: "SKILL_CONTINUATION_STOPPED" });
  expect(f.requests).toHaveLength(6);
  expect(pending.response.destroyed).toBe(true);
});
