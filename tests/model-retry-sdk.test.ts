import { expect, it, vi, type TestContext } from "vitest";
import { createServer, type ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as realDelay } from "node:timers/promises";
import { createAgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AgentFactory, tool } from "../src/server/agents.js";
import { z } from "zod";
import { loadSettings } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { Runtime } from "../src/server/runtime.js";
import { invoke } from "./fakes.js";
import { tempDir, testConfig, taskFixture } from "./helpers.js";
import { anthropicTextResponse, anthropicToolResponse } from "./model-http.js";
import { testModelConnection } from "../src/server/model-test.js";

const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
function response(api: string, text = "OK", delta: string | null = text) {
  if (api === "anthropic-messages") return anthropicTextResponse();
  if (api === "openai-completions") return `data: ${JSON.stringify({ id: "chat", object: "chat.completion.chunk", model: "fixture", choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
  const item = { id: "msg", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  return event("response.output_item.added", { type: "response.output_item.added", output_index: 0, item: { ...item, content: [] } }) +
    (delta === null ? "" : event("response.output_text.delta", {
      type: "response.output_text.delta", output_index: 0, content_index: 0, delta,
    })) +
    event("response.output_item.done", { type: "response.output_item.done", output_index: 0, item }) +
    event("response.completed", { type: "response.completed", response: { id: "resp", status: "completed", model: "fixture", output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } });
}

it.each([
  ["anthropic-messages", "main"],
  ["openai-completions", "taskLead"],
  ["openai-responses", "worker"],
] as const)("continues real %s SDK requests for %s beyond default retries", async (api, role) => {
  const bodies: string[] = [], paths: string[] = [], states: string[] = [], times: number[] = [];
  const server = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    bodies.push(body); paths.push(req.url!); times.push(Date.now());
    if (bodies.length <= 4) { res.writeHead(503, bodies.length === 1 ? { "retry-after": "2" } : {}); res.end("unavailable"); return; }
    res.writeHead(200, { "content-type": "text/event-stream" }); res.end(response(api));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw new Error("No address");
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("fixture", { api, baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "offline", models: [{ id: "fixture", name: "fixture", reasoning: false, input: ["text"], contextWindow: 32000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "fixture", model: "fixture" });
  const task = role === "main" ? undefined : store.insertTask(taskFixture(store));
  const session = task ? store.createSession("Task", task.id) : store.createSession("Main");
  let actor: Awaited<ReturnType<typeof factory.createActor>> | undefined;
  try {
    actor = await factory.createActor({ role, taskId: task?.id ?? null, sessionId: session.id, name: role, cwd: config.project, tools: [], onModelAvailability: state => states.push(state) });
    const run = actor.run("say OK");
    await expect.poll(() => states, { timeout: 5000 }).toEqual(["waiting"]);
    expect(actor.record.status).toBe("running");
    expect(await run).toBe("OK");
    expect(states, JSON.stringify({ states, bodies, paths })).toEqual(["waiting", "recovered"]);
    expect(bodies).toHaveLength(5);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(1900);
    expect(new Set(bodies).size).toBe(1);
    expect(new Set(paths).size).toBe(1);
    expect(paths[0]).toMatch(api === "anthropic-messages" ? /messages(?:\?|$)/ : api === "openai-completions" ? /chat\/completions$/ : /responses$/);
    if (task) {
      const activity = store.modelActivity.read(task.id).get(actor.record.id)!;
      expect(activity.attempts).toMatchObject([{ requests: 5, outcome: "stop", purpose: role === "taskLead" ? "foreground" : "unknown" }]);
      expect(activity.phases).toHaveLength(4);
      expect(activity.phases.every(p => p.kind === "http_503" && p.parentId === activity.attempts[0]?.id && p.outcome === "completed")).toBe(true);
      expect(activity.phases[0]?.elapsedMs).toBeGreaterThanOrEqual(1900);
    } else {
      expect(store.modelActivity.read("main").size).toBe(0);
    }
  } finally {
    actor?.dispose(); factory.modelSettingsStore.close(); store.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, 30_000);

it.each(["waiting", "inflight", "non503"] as const)("handles real SDK %s without continuing after cancellation or non-503", async (mode) => {
  let calls = 0;
  const states: string[] = [];
  const server = createServer(async (req, res) => {
    calls++; for await (const _chunk of req) { /* consume */ }
    if (mode === "waiting") { res.writeHead(503, { "retry-after": "60" }); res.end(); }
    else if (mode === "non503") { res.writeHead(400); res.end("503 in error text"); }
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No address");
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("fixture", { api: "anthropic-messages", baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "offline", models: [{ id: "fixture", name: "fixture", reasoning: false, input: ["text"], contextWindow: 32000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "fixture", model: "fixture" });
  const session = store.createSession("Main");
  let actor: Awaited<ReturnType<typeof factory.createActor>> | undefined;
  try {
    actor = await factory.createActor({ role: "main", taskId: null, sessionId: session.id, name: "main", cwd: config.project, tools: [], onModelAvailability: state => states.push(state) });
    const run = actor.run("say OK");
    if (mode === "non503") {
      await run.catch(() => {});
      expect(states).toEqual([]);
      // The SDK's existing finite auto-retry may match the error text; our
      // transport must not enter the persistent HTTP-503 loop.
      expect(calls).toBeGreaterThanOrEqual(1);
      expect(calls).toBeLessThanOrEqual(4);
    } else {
      await expect.poll(() => mode === "waiting" ? states.length : calls, { timeout: 5000 }).toBe(1);
      await actor.abort();
      await run.catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 150));
      expect(calls).toBe(1);
      expect(states).toEqual(mode === "waiting" ? ["waiting"] : []);
    }
  } finally {
    actor?.dispose(); factory.modelSettingsStore.close(); store.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, 25_000);

it("retries only the request after a completed tool, retaining one user message", async () => {
  const bodies: any[] = [], states: string[] = [];
  let executions = 0;
  const server = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    bodies.push(JSON.parse(body));
    if (bodies.length === 1) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end([
        event("message_start", { type: "message_start", message: { id: "tool-message", type: "message", role: "assistant", model: "fixture", content: [], usage: { input_tokens: 1, output_tokens: 0 } } }),
        event("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "call-1", name: "count_once", input: {} } }),
        event("content_block_stop", { type: "content_block_stop", index: 0 }),
        event("message_delta", { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 1 } }),
        event("message_stop", { type: "message_stop" }),
      ].join(""));
    } else if (bodies.length <= 3) { res.writeHead(503); res.end("unavailable"); }
    else { res.writeHead(200, { "content-type": "text/event-stream" }); res.end(anthropicTextResponse()); }
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No address");
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("fixture", { api: "anthropic-messages", baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "offline", models: [{ id: "fixture", name: "fixture", reasoning: false, input: ["text"], contextWindow: 32000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "fixture", model: "fixture" });
  const session = store.createSession("Main");
  let actor: Awaited<ReturnType<typeof factory.createActor>> | undefined;
  try {
    actor = await factory.createActor({ role: "main", taskId: null, sessionId: session.id, name: "main", cwd: config.project, tools: [tool("count_once", "Count executions", z.object({}), () => { executions++; return "done"; })], onModelAvailability: state => states.push(state) });
    expect(await actor.run("Use count_once then say OK")).toBe("OK");
    expect(executions).toBe(1);
    expect(states).toEqual(["waiting", "recovered"]);
    expect(bodies).toHaveLength(4);
    expect(bodies[1]).toEqual(bodies[2]); expect(bodies[2]).toEqual(bodies[3]);
    const messages = bodies[3].messages;
    expect(messages.filter((message: any) => message.role === "user" && JSON.stringify(message.content).includes("Use count_once then say OK"))).toHaveLength(1);
    expect(JSON.stringify(messages)).toContain("tool_result");
    expect(actor.sdk.sessionManager.getBranch().filter(entry => entry.type === "message" && entry.message.role === "user")).toHaveLength(1);
  } finally {
    actor?.dispose(); factory.modelSettingsStore.close(); store.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, 25_000);

it("tests a 503 connection once without the actor retry transport", async () => {
  let calls = 0;
  const server = createServer(async (req, res) => { calls++; for await (const _chunk of req) {} res.writeHead(503); res.end("unavailable"); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No address");
  try {
    await expect(testModelConnection({ id: "test", protocol: "anthropic", baseUrl: `http://127.0.0.1:${address.port}`, modelId: "fixture", apiKey: "offline" }, { timeoutMs: 3000 })).rejects.toMatchObject({ code: "MODEL_TEST_FAILED" });
    expect(calls).toBe(1);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

async function eventually(predicate: () => boolean) {
  for (let i = 0; i < 1000; i++) {
    if (predicate()) return;
    await realDelay(5);
  }
  expect(predicate()).toBe(true);
}

async function streamFixture(test: TestContext, api: "anthropic-messages" | "openai-responses" = "anthropic-messages") {
  const requests: { body: { messages: { role: string; content: unknown }[] }; response: ServerResponse }[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ body: JSON.parse(body), response: res });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No address");
  const root = await tempDir();
  const config = testConfig(root, root, 4310);
  const store = new Store(":memory:");
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("fixture", {
    api, baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "private-test-key",
    models: [{ id: "fixture", name: "fixture", reasoning: true, input: ["text"], contextWindow: 32000, maxTokens: 1000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  });
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "fixture", model: "fixture" });
  const task = store.insertTask(taskFixture(store));
  const session = store.createSession("Task", task.id);
  const actors: Awaited<ReturnType<typeof factory.createActor>>[] = [];
  let edits = 0;
  const makeActor = async (role: "worker" | "taskLead", goalUpdate = false, editDelayMs = 0) => {
    const actor = await factory.createActor({ role, goalUpdate, implementationWorker: role === "worker",
      taskId: task.id, sessionId: session.id, name: role, cwd: config.project,
      tools: [tool("count_once", "Count executions", z.object({ arg: z.string().optional() }), async () => {
        edits++;
        if (editDelayMs) await new Promise(resolve => setTimeout(resolve, editDelayMs));
        return "edited";
      })] });
    actor.sdk.settingsManager.applyOverrides({ retry: { enabled: true, maxRetries: 1, baseDelayMs: 10 },
      compaction: { enabled: false, keepRecentTokens: 40 } });
    actors.push(actor);
    return {
      run: (background = true, text = "private fixture prompt") => {
        const result = actor.run(text, "followUp", undefined, { started() {}, background });
        void result.catch(() => {});
        return result;
      },
      actor,
      activity: () => store.modelActivity.read(task.id).get(actor.record.id)!,
    };
  };
  test.onTestFinished(async () => {
    vi.useRealTimers();
    server.closeAllConnections();
    await Promise.allSettled(actors.map(actor => actor.abort()));
    for (const actor of actors) actor.dispose();
    await factory.modelTransport.close();
    factory.modelSettingsStore.close();
    store.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  return {
    makeActor, requests, get edits() { return edits; },
    async request(index: number) {
      await eventually(() => requests.length > index);
      return requests[index]!.response;
    },
    usage: () => store.monitorSnapshots(task.id),
    toolStarts: () => store.eventList(task.id).filter(row => row.data.toolName === "count_once" && row.data.phase === "start"),
    store, task, config, factory,
  };
}

const reply = (response: ServerResponse, text = anthropicTextResponse()) =>
  response.writeHead(200, { "content-type": "text/event-stream" }).end(text);
const contentDelta = (delta: unknown) => event("content_block_delta", { type: "content_block_delta", index: 0, delta });
function begin(response: ServerResponse, block: unknown, input = 0) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write(event("message_start", { type: "message_start", message: {
    id: "stream-fixture", type: "message", role: "assistant", model: "fixture", content: [], usage: { input_tokens: input, output_tokens: 0 },
  } }));
  response.write(event("content_block_start", { type: "content_block_start", index: 0, content_block: block }));
}
function end(response: ServerResponse, stop = "end_turn") {
  response.write(event("content_block_stop", { type: "content_block_stop", index: 0 }));
  response.write(event("message_delta", { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } }));
  response.end(event("message_stop", { type: "message_stop" }));
}
const brokenArguments = { type: "input_json_delta", partial_json: '{"arg":"private partial JSON' };
const toolBlock = { type: "tool_use", id: "partial", name: "count_once", input: {} };
const fakeClock = () => vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] });
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it("records a zero-usage disconnect and its confirmed SDK retry without recording payloads", async test => {
  const fixture = await streamFixture(test);
  const worker = await fixture.makeActor("worker");
  const result = worker.run();
  const first = await fixture.request(0);
  begin(first, toolBlock);
  first.write(contentDelta(brokenArguments));
  await eventually(() => worker.activity().attempts[0]?.firstProgressKind === "tool_start");
  first.destroy(new Error("private upstream error"));
  reply(await fixture.request(1));
  expect(await result).toBe("OK");
  const activity = worker.activity();
  expect(activity.attempts).toMatchObject([
    { purpose: "delegation", outcome: "disconnect", lastProgressKind: "tool_arguments", requests: 1, retryOf: null },
    { outcome: "stop", retryOf: activity.attempts[0]!.id },
  ]);
  expect(activity.phases).toMatchObject([{ kind: "sdk_retry", outcome: "completed", parentId: activity.attempts[0]!.id }]);
  expect(fixture.usage()[0]).toMatchObject({ input: 1, output: 1, sources: 1 });
  expect(JSON.stringify(activity)).not.toMatch(/private|count_once|fixture prompt/);
  expect(fixture.toolStarts()).toHaveLength(0);
});

it("ends a 611-second silent stream at 90 seconds and recovers after a completed edit", async test => {
  const fixture = await streamFixture(test);
  const worker = await fixture.makeActor("worker");
  fakeClock();
  const run = worker.run();
  reply(await fixture.request(0), anthropicToolResponse("count_once", {}));
  const stalled = await fixture.request(1);
  expect(fixture.edits).toBe(1);
  begin(stalled, toolBlock);
  stalled.write(contentDelta(brokenArguments));
  await eventually(() => worker.activity().attempts[1]?.firstProgressKind === "tool_start");
  setTimeout(() => stalled.destroy(), 611_000);
  await advance(89_000);
  stalled.write(": keepalive\n\n" + contentDelta({ type: "input_json_delta", partial_json: "" }));
  expect(worker.activity().attempts[1]?.state).toBe("active");
  await advance(1000);
  await eventually(() => worker.activity().attempts[1]?.outcome === "stalled");
  await eventually(() => stalled.destroyed);
  await eventually(() => worker.activity().phases.some(phase => phase.kind === "sdk_retry" && phase.state === "active"));
  await advance(20);
  reply(await fixture.request(2));
  expect(await run).toBe("OK");
  const { attempts } = worker.activity();
  expect(attempts[1]).toMatchObject({ outcome: "stalled", elapsedMs: 90_000, lastProgressKind: "tool_arguments" });
  expect(attempts[2]?.retryOf).toBe(attempts[1]?.id);
  expect(fixture.edits).toBe(1);
  expect(fixture.toolStarts()).toHaveLength(1);
  const messages = fixture.requests[2]!.body.messages;
  expect(messages.filter(message => JSON.stringify(message).includes("private fixture prompt"))).toHaveLength(1);
  expect(JSON.stringify(messages)).toContain("tool_result");
  expect(JSON.stringify(messages)).not.toContain("private partial JSON");
});

it.for(["worker", "taskLead"] as const)("rejects repaired tool JSON after a real %s disconnect before dispatch", async (role, test) => {
  const fixture = await streamFixture(test);
  const actor = await fixture.makeActor(role);
  const run = actor.run();
  reply(await fixture.request(0), anthropicToolResponse("count_once", {}));
  const lost = await fixture.request(1);
  begin(lost, toolBlock);
  lost.write(contentDelta(brokenArguments));
  lost.end();
  const retry = await fixture.request(2);
  begin(retry, { ...toolBlock, id: "retry" });
  retry.write(contentDelta({ type: "input_json_delta", partial_json: '{"arg":' }));
  retry.write(contentDelta({ type: "input_json_delta", partial_json: '"private unrecoverable' }));
  end(retry, "tool_use");
  // If the SDK executes its salvaged call it will ask for the next response.
  await eventually(() => fixture.requests.length > 3 || actor.actor.record.status !== "running");
  if (fixture.requests[3]) reply(fixture.requests[3].response);
  await expect(run).rejects.toMatchObject({ code: "MODEL_FAILED" });
  expect(fixture.edits).toBe(1);
  expect(fixture.toolStarts()).toHaveLength(1);
  expect(fixture.requests).toHaveLength(3);
  const { attempts } = actor.activity();
  expect(attempts).toMatchObject([
    { outcome: "tool_use" }, { outcome: "disconnect" }, { outcome: "invalid_arguments", retryOf: attempts[1]!.id },
  ]);
  expect(JSON.stringify(actor.actor.sdk.messages)).not.toContain("private unrecoverable");
});

function responsesCall(name: string, raw: string, delta?: string, completed = raw) {
  const item = { type: "function_call", id: "fc_1", call_id: "call_1", name, arguments: raw, status: "completed" };
  const emit = (type: string, data: object) => event(type, { type, output_index: 0, ...data });
  return emit("response.output_item.added", { item: { ...item, status: "in_progress", arguments: "" } }) +
    (delta === undefined ? "" : emit("response.function_call_arguments.delta", { delta }) +
      emit("response.function_call_arguments.done", { arguments: raw })) +
    emit("response.output_item.done", { item }) +
    emit("response.completed", { response: { id: "response", status: "completed", model: "fixture",
      output: [{ ...item, arguments: completed }], usage: { input_tokens: 1, output_tokens: 1 } } });
}

it.for(["final only", "overwritten", "different output"] as const)(
  "checks final Responses arguments after a disconnect (%s)", async (mode, test) => {
    const f = await streamFixture(test, "openai-responses");
    const worker = await f.makeActor("worker");
    const run = worker.run();
    reply(await f.request(0), responsesCall("count_once", "{}"));
    const lost = await f.request(1);
    expect(f.edits).toBe(1);
    reply(lost, event("response.created", { type: "response.created", response: { id: "lost" } }));
    const broken = '{"arg":"truncated';
    const valid = '{"arg":"complete"}';
    reply(await f.request(2), mode === "different output"
      ? responsesCall("count_once", valid, valid, '{"arg":"changed"}')
      : responsesCall("count_once", broken, mode === "overwritten" ? valid : undefined));
    await eventually(() => f.requests.length > 3 || worker.actor.record.status !== "running");
    if (f.requests[3]) reply(f.requests[3].response, response("openai-responses"));
    expect(f.edits).toBe(1);
    expect(f.toolStarts()).toHaveLength(1);
    await expect(run).rejects.toMatchObject({ code: "MODEL_FAILED" });
    const { attempts } = worker.activity();
    expect(attempts).toMatchObject([
      { outcome: "tool_use" }, { outcome: "disconnect" }, { outcome: "invalid_arguments", retryOf: attempts[1]!.id },
    ]);
    expect(JSON.stringify(worker.activity())).not.toContain("truncated");
  },
);

it("matches interleaved Responses tools by identity and keeps the SDK provider callback", async test => {
  const f = await streamFixture(test, "openai-responses");
  const lead = await f.makeActor("taskLead");
  const seen: unknown[] = [];
  lead.actor.sdk.agent.onProviderStreamEvent = data => { seen.push(data); };
  const run = lead.run();
  const first = { type: "function_call", name: "count_once", id: "fc_a", call_id: "call_a", arguments: '{"arg":"A"}' };
  const second = { ...first, id: "fc_b", call_id: "call_b", arguments: '{"arg":"B"}' };
  const emit = (type: string, output_index: number, data: object) => event(type, { type, output_index, ...data });
  reply(await f.request(0),
    emit("response.output_item.added", 3, { item: { ...first, arguments: "" } }) +
    emit("response.output_item.added", 5, { item: { ...second, arguments: "" } }) +
    emit("response.function_call_arguments.delta", 3, { delta: '{"arg":' }) +
    emit("response.function_call_arguments.done", 5, { arguments: second.arguments }) +
    emit("response.output_item.done", 5, { item: second }) +
    emit("response.output_item.done", 3, { item: first }) +
    event("response.completed", { type: "response.completed", response: {
      id: "interleaved", status: "completed", output: [first, second],
    } }));
  reply(await f.request(1), response("openai-responses"));
  expect(await run).toBe("OK");
  expect(f.edits).toBe(2);
  expect(seen).toContainEqual(expect.objectContaining({ type: "response.output_item.done", item: first }));
  expect(seen).toContainEqual(expect.objectContaining({ type: "response.output_item.done", item: second }));
});

async function dependentWorkers(test: TestContext) {
  const fixture = await streamFixture(test, "openai-responses");
  const { store, task, config, factory } = fixture;
  store.patchTask(task.id, { status: "running", worktree: config.project });
  const runtime = new Runtime(config, store, factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  const session = store.createSession(task.title, task.id);
  const lead = { name: "lead", role: "taskLead" as const, taskId: task.id, cwd: config.project,
    sessionId: session.id, tools: runtime["leadTools"](session.id, task.id) };
  const workItems = ["first", "next"].map(id => ({ id, name: id, assignment: id, thinkingLevel: "off",
    dependencies: id === "next" ? ["first"] : [], ownedPaths: [id], acceptanceCriteria: ["verify"], expectedArtifacts: [id] }));
  test.onTestFinished(() => runtime.close());
  await invoke(lead, "delegate_worker", { workItems });
  return { ...fixture, jobs: runtime.scope(task.id).workerJobs };
}

it.for(["correct", "text"] as const)("rejects a repaired Responses report before releasing a dependent (%s)", async (mode, test) => {
  const { store, task, request, requests, jobs } = await dependentWorkers(test);
  const name = "submit_work_item_result";
  const report = JSON.stringify({ status: "completed", summary: "repaired" });
  reply(await request(0), responsesCall(name, report.slice(0, -2), mode === "text" ? report : undefined));
  const second = await request(1);
  expect(store.workItemOutcomes(task.id, 1).map(item => item.status)).toEqual(["claimed", "queued"]);
  expect(store.eventList(task.id).some(e => e.kind === "error" && e.data.toolName === name)).toBe(true);
  if (mode === "correct") {
    reply(second, responsesCall(name, JSON.stringify({ status: "completed", summary: "verified" })));
    reply(await request(2), responsesCall(name, JSON.stringify({ status: "completed", summary: "downstream" })));
  } else {
    reply(second, response("openai-responses", report));
  }
  await jobs.drain();
  const outcomes = store.workItemOutcomes(task.id, 1);
  expect(outcomes.map(r => r.status)).toEqual(mode === "correct" ? ["completed", "completed"] : ["failed", "blocked"]);
  expect(outcomes[0]?.result).toBe(mode === "correct" ? "verified" : null);
  const settled = store.taskExportEvents(task.id).filter(e => e.data.workItemId === "first" && e.data.workItemStatus === "completed");
  expect(settled).toHaveLength(mode === "correct" ? 1 : 0);
  expect(requests).toHaveLength(mode === "correct" ? 3 : 2);
});

const repeatedFinal = "abcd".repeat(8192);
const variedFinal = Array.from({ length: 5400 }, (_, i) => "data" + i + "x").join("");

it.for(["absent", "replaced"] as const)("rejects repeated final Responses text with %s deltas", async (mode, test) => {
  const delta = mode === "absent" ? null : "already public";
  const f = await streamFixture(test, "openai-responses");
  const lead = await f.makeActor("taskLead");
  const run = lead.run();
  reply(await f.request(0), response("openai-responses", repeatedFinal, delta));
  await expect(run).rejects.toMatchObject({ code: "MODEL_FAILED", message: "Model stream repeated output" });
  expect(lead.activity().attempts).toMatchObject([{ outcome: "repeated" }]);
  const published = f.store.messages(lead.actor.record.sessionId).filter(m => m.role === "assistant");
  expect(published.map(m => m.content).join("")).toBe(delta ?? "");
  expect(JSON.stringify(f.store.taskExportEvents(f.task.id))).not.toContain("abcdabcd");
});

it.for(["write", "overwrite", "terminal", "report"] as const)(
  "blocks a repeated final Responses call and its dependent (%s)", async (mode, test) => {
    const f = await dependentWorkers(test);
    const tool = mode === "report" ? "submit_work_item_result" : "write";
    const args = mode === "report" ? { status: "completed", summary: repeatedFinal }
      : { path: "first", content: repeatedFinal };
    const original = JSON.stringify({ path: "first", content: "original" });
    const raw = JSON.stringify(args);
    reply(await f.request(0), mode === "terminal"
      ? responsesCall(tool, original, original, raw)
      : responsesCall(tool, raw, mode === "overwrite" ? original : undefined));
    await eventually(() => !f.jobs.size || f.requests.length > 1);
    expect(existsSync(join(f.config.project, "first"))).toBe(false);
    expect(f.requests).toHaveLength(1);
    expect(f.store.workItemOutcomes(f.task.id, 1)).toMatchObject([
      { status: "failed", result: null }, { status: "blocked", workerId: null },
    ]);
    const [activity] = f.store.modelActivity.read(f.task.id).values();
    expect(activity?.attempts).toMatchObject([{ outcome: "repeated" }]);
    expect(f.store.taskExportEvents(f.task.id).some(e => e.data.toolName === tool)).toBe(false);
  },
);

it.for(["text", "arguments"] as const)("interrupts repeated final Responses %s without waiting for response.completed", async (kind, test) => {
  const f = await streamFixture(test, "openai-responses");
  const worker = await f.makeActor("worker");
  const run = worker.run();
  const upstream = await f.request(0);
  const sse = kind === "text" ? response("openai-responses", repeatedFinal, null)
    : responsesCall("count_once", JSON.stringify({ arg: repeatedFinal }));
  upstream.writeHead(200, { "content-type": "text/event-stream" });
  upstream.write(sse.slice(0, sse.indexOf("event: response.completed")));
  await eventually(() => upstream.destroyed);
  await expect(run).rejects.toMatchObject({ code: "MODEL_FAILED" });
  expect(worker.activity().attempts).toMatchObject([{ outcome: "repeated" }]);
  expect(f.edits).toBe(0);
});

it("does not join a repeated prefix with a replacement or another Responses text block", async test => {
  const f = await streamFixture(test, "openai-responses");
  const worker = await f.makeActor("worker");
  const run = worker.run();
  const prefix = repeatedFinal.slice(0, 20_000);
  const blocks = [prefix, prefix + "suffix"].map((text, index) => ({
    id: "msg-" + index, type: "message", role: "assistant", status: "completed",
    content: [{ type: "output_text", text, annotations: [] }],
  }));
  const sse = blocks.map((item, output_index) => {
    const emit = (type: string, data: object) => event(type, { type, output_index, ...data });
    return emit("response.output_item.added", { item: { ...item, content: [] } }) +
      emit("response.output_text.delta", { content_index: 0, delta: prefix }) +
      emit("response.output_item.done", { item });
  }).join("");
  reply(await f.request(0), sse + event("response.completed", { type: "response.completed",
    response: { id: "response", status: "completed", model: "fixture", output: blocks } }));
  await run;
  expect(worker.activity().attempts).toMatchObject([{ outcome: "stop" }]);
});

it("accepts varied final Responses content and keeps the foreground outside repetition detection", async test => {
  const f = await streamFixture(test, "openai-responses");
  const lead = await f.makeActor("taskLead");
  const run = lead.run();
  reply(await f.request(0), responsesCall("count_once", JSON.stringify({ arg: variedFinal })));
  reply(await f.request(1), response("openai-responses", variedFinal, null));
  await expect(run).resolves.toBe(variedFinal);
  expect(f.edits).toBe(1);
  const foreground = lead.run(false);
  reply(await f.request(2), response("openai-responses", repeatedFinal, null));
  await expect(foreground).resolves.toBe(repeatedFinal);
});

it.for(["natural error", "normal end"] as const)("keeps a progressing stream through its %s", async (mode, test) => {
  const fixture = await streamFixture(test);
  const lead = await fixture.makeActor("taskLead");
  fakeClock();
  const run = lead.run();
  const streaming = await fixture.request(0);
  await advance(95_000);
  expect(lead.activity().attempts[0]?.responseHeadersAt).toBeNull();
  begin(streaming, { type: "thinking", thinking: "" });
  streaming.write(contentDelta({ type: "thinking_delta", thinking: "private reasoning" }));
  await eventually(() => lead.activity().attempts[0]?.firstProgressKind === "reasoning");
  const start = Date.now();
  const count = mode === "natural error" ? 20 : 5;
  for (let i = 0; i < count; i++) {
    await advance(30_000);
    streaming.write(contentDelta({ type: "thinking_delta", thinking: `more private reasoning ${i}` }));
    await eventually(() => Date.parse(lead.activity().attempts[0]?.lastProgressAt ?? "") === Date.now());
  }
  if (mode === "natural error") {
    await advance(11_000);
    streaming.destroy();
    await eventually(() => lead.activity().attempts[0]?.outcome === "disconnect");
    await eventually(() => lead.activity().phases.some(phase => phase.kind === "sdk_retry" && phase.state === "active"));
    await advance(20);
    reply(await fixture.request(1));
  } else {
    end(streaming);
  }
  await run;
  const activity = lead.activity();
  const attempt = activity.attempts[0]!;
  expect(attempt.outcome).toBe(mode === "natural error" ? "disconnect" : "stop");
  expect(Date.parse(attempt.endedAt!) - start).toBe(mode === "natural error" ? 611_000 : 150_000);
  expect(JSON.stringify(activity)).not.toContain("private");
});

it("resets at 89 seconds, while a parallel Worker can finish and cancellation wins on the new deadline", async test => {
  const fixture = await streamFixture(test);
  const stalled = await fixture.makeActor("worker");
  const other = await fixture.makeActor("worker");
  fakeClock();
  const run = stalled.run();
  const first = await fixture.request(0);
  begin(first, { type: "text", text: "" });
  first.write(contentDelta({ type: "text_delta", text: "still working" }));
  await eventually(() => stalled.activity().attempts[0]?.firstProgressKind === "text");
  await advance(89_000);
  first.write(contentDelta({ type: "text_delta", text: " renewed" }));
  await eventually(() => Date.parse(stalled.activity().attempts[0]?.lastProgressAt ?? "") === Date.now());
  const otherRun = other.run();
  reply(await fixture.request(1));
  await expect(otherRun).resolves.toBe("OK");
  // Install cancellation at the new deadline, ahead of the watchdog's rearm.
  setTimeout(() => { void stalled.actor.abort(); }, 90_000);
  await advance(89_999);
  expect(stalled.activity().attempts[0]?.state).toBe("active");
  await advance(1);
  await expect(run).rejects.toMatchObject({ name: "AbortError" });
  expect(stalled.activity().attempts[0]?.outcome).toBe("cancelled");
  expect(stalled.actor.record.status).toBe("paused");
  expect(fixture.requests).toHaveLength(2);
});

it("keeps a TaskLead foreground call and independent compaction outside the stall clock", async test => {
  const fixture = await streamFixture(test);
  const lead = await fixture.makeActor("taskLead");
  fakeClock();
  const background = lead.run(true, "prepare compaction material " + "distinct context ".repeat(500));
  reply(await fixture.request(0));
  await background;
  const foreground = lead.run(false, "recent turn " + "retained context ".repeat(50));
  const current = await fixture.request(1);
  begin(current, { type: "text", text: "" });
  current.write(contentDelta({ type: "text_delta", text: "foreground" }));
  await eventually(() => lead.activity().attempts[1]?.firstProgressKind === "text");
  await advance(95_000);
  end(current);
  expect(await foreground).toBe("foreground");

  const compact = lead.actor.sdk.compact();
  void compact.catch(() => {});
  const summarizing = await fixture.request(2);
  begin(summarizing, { type: "text", text: "" });
  summarizing.write(contentDelta({ type: "text_delta", text: "private compaction content" }));
  await eventually(() => lead.activity().attempts[2]?.firstProgressKind === "text");
  await advance(95_000);
  end(summarizing);
  await compact;
  const activity = lead.activity();
  expect(activity.attempts.map(a => a.purpose)).toEqual(["background", "foreground", "compaction"]);
  expect(activity.phases).toMatchObject([{ kind: "compaction", outcome: "completed", id: activity.attempts[2]?.parentId }]);
  expect(fixture.usage()[0]?.compactions).toBe(1);
  expect(JSON.stringify(activity)).not.toContain("private compaction content");
  await expect(lead.actor.sdk.compact()).rejects.toThrow();
  expect(lead.activity().phases.at(-1)?.outcome).toBe("failed");
  expect(fixture.usage()[0]?.compactions).toBe(1);
});

it.for(["text", "tool_arguments"] as const)("stops exact repetition in %s without publishing its discarded suffix", async (kind, test) => {
  const fixture = await streamFixture(test);
  const worker = await fixture.makeActor("worker");
  const run = worker.run();
  const first = await fixture.request(0);
  begin(first, kind === "text" ? { type: "text", text: "" } : toolBlock);
  if (kind === "text") await worker.actor.sdk.followUp("queued after this attempt");
  if (kind === "tool_arguments") first.write(contentDelta({ type: "input_json_delta", partial_json: '{"arg":"' }));
  const delta = (text: string) => kind === "text" ? { type: "text_delta", text } : { type: "input_json_delta", partial_json: text };
  const bytes = Buffer.from(contentDelta(delta("🙂".repeat(4096))));
  const split = bytes.indexOf(Buffer.from("🙂")) + 2;
  first.write(bytes.subarray(0, split));
  first.write(bytes.subarray(split));
  first.write(contentDelta(delta("🙂".repeat(4096) + "discarded suffix" + (kind === "text" ? "" : '"}'))));
  end(first, kind === "text" ? "end_turn" : "tool_use");

  await expect(run).rejects.toMatchObject({ code: "MODEL_FAILED", message: "Model stream repeated output" });
  expect(worker.actor.record.status).toBe("failed");
  expect(worker.actor.record.result).toBeNull();
  expect(worker.activity().attempts).toMatchObject([{ outcome: "repeated", retryOf: null }]);
  expect(fixture.edits).toBe(0);
  expect(fixture.toolStarts()).toHaveLength(0);
  expect(JSON.stringify(fixture.store.eventList(fixture.task.id))).not.toContain("discarded suffix");
  expect(JSON.stringify(worker.actor.sdk.messages)).not.toContain("discarded suffix");
  expect(fixture.requests).toHaveLength(1);
  expect(fixture.usage()[0]?.sources ?? 0).toBeLessThanOrEqual(1);
});

it("runs a long varied edit and keeps time spent inside the tool outside model generation", async test => {
  const fixture = await streamFixture(test);
  const worker = await fixture.makeActor("worker", false, 150_000);
  fakeClock();
  const run = worker.run();
  const first = await fixture.request(0);
  begin(first, toolBlock);
  const serialized = JSON.stringify({ arg: Array.from({ length: 5000 }, (_, i) => `row ${i}: distinct data\n`).join("") });
  for (let i = 0; i < serialized.length; i += 4000)
    first.write(contentDelta({ type: "input_json_delta", partial_json: serialized.slice(i, i + 4000) }));
  end(first, "tool_use");
  await eventually(() => fixture.edits === 1);
  await advance(120_000);
  expect(fixture.requests).toHaveLength(1);
  expect(worker.activity().attempts).toMatchObject([{ outcome: "tool_use" }]);
  await advance(30_000);
  reply(await fixture.request(1));
  await expect(run).resolves.toBe("OK");
  expect(fixture.edits).toBe(1);
});

it.for(["exhausted", "cancelled"] as const)("preserves a failed execution when stream recovery is %s", async (mode, test) => {
  const fixture = await streamFixture(test);
  const worker = await fixture.makeActor("worker");
  fakeClock();
  const run = worker.run();
  const first = await fixture.request(0);
  begin(first, toolBlock);
  first.write(contentDelta(brokenArguments));
  await eventually(() => worker.activity().attempts[0]?.firstProgressKind === "tool_start");
  await advance(90_000);
  await eventually(() => worker.activity().phases.some(phase => phase.kind === "sdk_retry" && phase.state === "active"));
  if (mode === "cancelled") {
    await worker.actor.abort();
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.activity().phases.at(-1)?.outcome).toBe("cancelled");
    await advance(180_000);
  } else {
    await advance(20);
    const second = await fixture.request(1);
    begin(second, toolBlock);
    second.write(contentDelta(brokenArguments));
    await eventually(() => worker.activity().attempts[1]?.firstProgressKind === "tool_start");
    await worker.actor.sdk.followUp("queued while the final retry is generating");
    await advance(90_000);
    await expect(run).rejects.toMatchObject({ code: "MODEL_FAILED", message: "Model stream stalled and recovery was exhausted" });
    expect(worker.actor.record.status).toBe("failed");
    expect(worker.activity().attempts.map(attempt => attempt.outcome)).toEqual(["stalled", "stalled"]);
  }
  expect(fixture.edits).toBe(0);
  expect(worker.actor.record.result).toBeNull();
  expect(fixture.requests).toHaveLength(mode === "cancelled" ? 1 : 2);
});

it("does not arm during a confirmed HTTP 503 wait or a goal update", async test => {
  const fixture = await streamFixture(test);
  const worker = await fixture.makeActor("worker");
  const lead = await fixture.makeActor("taskLead", true);
  fakeClock();
  const waiting = worker.run();
  (await fixture.request(0)).writeHead(503, { "retry-after": "600" }).end("wait");
  await eventually(() => worker.activity().phases[0]?.kind === "http_503");
  const update = lead.run();
  const current = await fixture.request(1);
  begin(current, { type: "text", text: "" });
  current.write(contentDelta({ type: "text_delta", text: "goal update" }));
  await eventually(() => lead.activity().attempts[0]?.firstProgressKind === "text");
  await advance(120_000);
  await worker.actor.abort();
  await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  expect(worker.activity().phases).toMatchObject([{ kind: "http_503", state: "ended", outcome: "cancelled", elapsedMs: 120_000 }]);
  expect(worker.activity().attempts).toMatchObject([{ outcome: "cancelled", responseHeadersAt: null }]);
  expect(fixture.requests).toHaveLength(2);
  end(current);
  await expect(update).resolves.toBe("goal update");
  expect(lead.activity().attempts).toMatchObject([{ purpose: "goal_update", outcome: "stop" }]);
});

it("switches from a scheduled TaskLead request when queued foreground input is actually consumed", async test => {
  const fixture = await streamFixture(test);
  const lead = await fixture.makeActor("taskLead");
  fakeClock();
  const background = lead.run();
  const first = await fixture.request(0);
  await expect(lead.run(false, "queued foreground")).resolves.toBe("");
  expect(lead.activity().attempts).toMatchObject([{ purpose: "background", state: "active" }]);
  reply(first);
  const second = await fixture.request(1);
  begin(second, { type: "text", text: "" });
  second.write(contentDelta({ type: "text_delta", text: "foreground reply" }));
  await eventually(() => lead.activity().attempts[1]?.firstProgressKind === "text");
  await advance(95_000);
  end(second);
  await expect(background).resolves.toBe("foreground reply");
  expect(lead.activity().attempts).toMatchObject([
    { purpose: "background", outcome: "stop" },
    { purpose: "foreground", outcome: "stop" },
  ]);
});
