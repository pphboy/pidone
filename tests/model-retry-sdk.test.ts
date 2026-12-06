import { expect, it } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { createAgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AgentFactory, tool } from "../src/server/agents.js";
import { z } from "zod";
import { loadSettings } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { tempDir, testConfig, taskFixture } from "./helpers.js";
import { anthropicTextResponse } from "./model-http.js";
import { testModelConnection } from "../src/server/model-test.js";

const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
function response(api: string) {
  if (api === "anthropic-messages") return anthropicTextResponse();
  if (api === "openai-completions") return `data: ${JSON.stringify({ id: "chat", object: "chat.completion.chunk", model: "fixture", choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
  const item = { id: "msg", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "OK", annotations: [] }] };
  return event("response.output_item.added", { type: "response.output_item.added", output_index: 0, item: { ...item, content: [] } }) +
    event("response.output_text.delta", { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "OK" }) +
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
