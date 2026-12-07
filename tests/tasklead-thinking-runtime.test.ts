import { it, expect, vi } from "vitest";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Runtime } from "../src/server/runtime.js";
import { createServer } from "node:http";
import { once } from "node:events";
import { ModelRuntime, createAgentSession } from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { loadSettings, saveTaskLeadThinkingLevel } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { taskFixture, tempDir, testConfig, fixtureProposalSchema } from "./helpers.js";

it("retains the active level for a real SDK follow-up and records the next idle level in reply history", async () => {
  const requests: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    requests.push(JSON.parse(Buffer.concat(chunks).toString()).reasoning_effort);
    if (requests.length === 1) await gate;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", model: "fixture", choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No listener");
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("lead-followup", { baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "fixture", api: "openai-completions", models: [{ id: "fixture", name: "fixture", api: "openai-completions", reasoning: true, input: ["text"], contextWindow: 200000, maxTokens: 32768, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "lead-followup", model: "fixture" });
  const task = store.insertTask(taskFixture(store)), session = store.createSession("Task", task.id);
  const actor = await factory.createActor({ role: "taskLead", taskId: task.id, sessionId: session.id, name: "Lead", cwd: root, tools: [] });
  try {
    await saveTaskLeadThinkingLevel(config, "high");
    const first = actor.run("first");
    await expect.poll(() => requests.length, { timeout: 10000 }).toBe(1);
    await saveTaskLeadThinkingLevel(config, "low");
    await actor.run("queued follow-up", "followUp");
    release();
    await first;
    expect(requests).toEqual(["high", "high"]);
    await actor.run("next idle");
    expect(requests).toEqual(["high", "high", "low"]);
    const activities = store.messages(session.id).filter(m => m.replyActivity).map(m => m.replyActivity!.thinkingLevel);
    expect(activities).toContain("high");
    expect(activities.at(-1)).toBe("low");
    await saveTaskLeadThinkingLevel(config, "medium");
    expect(store.messages(session.id).filter(m => m.replyActivity).map(m => m.replyActivity!.thinkingLevel)).toEqual(activities);
  } finally {
    release(); actor.dispose(); factory.modelSettingsStore.close(); store.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});


it("uses current preference in Runtime task execution, Task Chat and goal-update turns", async () => {
  const requests: { level: string; text: string }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push({ level: body.reasoning_effort, text: JSON.stringify(body.messages) });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const goalTurn = JSON.stringify(body.messages).includes("Goal marker") && !body.messages.some((m: { role: string }) => m.role === "tool");
    const choice = goalTurn
      ? { index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: "call_goal", type: "function", function: { name: "complete_plan_update", arguments: JSON.stringify({ summary: "updated" }) } }] }, finish_reason: "tool_calls" }
      : { index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" };
    res.end(`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", model: "fixture", choices: [choice] })}\n\ndata: [DONE]\n\n`);
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No listener");
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("runtime-path", { baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "fixture", api: "openai-completions", models: [{ id: "fixture", name: "fixture", api: "openai-completions", reasoning: true, input: ["text"], contextWindow: 200000, maxTokens: 32768, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "runtime-path", model: "fixture" });
  const runtime = new Runtime(config, store, factory);
  const changeRoot = join(root, "openspec", "changes", "fixture");
  await mkdir(changeRoot, { recursive: true });
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: root, changeName: "fixture", changeRoot }));
  const session = store.createSession(task.title, task.id);
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  try {
    await saveTaskLeadThinkingLevel(config, "low");
    await runtime.resume(task.id);
    await expect.poll(() => requests.length, { timeout: 10000 }).toBeGreaterThanOrEqual(1);
    expect(requests[0]).toMatchObject({ level: "low", text: expect.stringContaining("task_start") });
    await runtime.pause(task.id);
    await saveTaskLeadThinkingLevel(config, "medium");
    await runtime.send(session.id, "Chat marker");
    await expect.poll(() => requests.some(r => r.text.includes("Chat marker")), { timeout: 10000 }).toBe(true);
    expect(requests.find(r => r.text.includes("Chat marker"))?.level).toBe("medium");
    await expect.poll(() => store.messages(session.id).filter(m => m.replyActivity?.status === "completed").at(-1)?.replyActivity?.thinkingLevel, { timeout: 10000 }).toBe("medium");
    const chatReply = store.messages(session.id).filter(m => m.replyActivity?.status === "completed").at(-1)!;
    expect(chatReply.replyActivity?.thinkingLevel).toBe("medium");
    await saveTaskLeadThinkingLevel(config, "high");
    vi.spyOn(runtime.engineering, "planContent").mockResolvedValueOnce("old plan").mockResolvedValue("new plan");
    vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () => store.task(task.id));
    vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
    const updated = await runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "Revised", goal: "Goal marker", criteria: ["Works"] });
    expect(updated).toMatchObject({ goalRevision: 2, confirmedGoal: "Goal marker" });
    expect(requests.find(r => r.text.includes("Goal marker"))?.level).toBe("high");
    expect(store.messages(session.id).find(m => m.id === chatReply.id)?.replyActivity?.thinkingLevel).toBe("medium");
  } finally {
    await runtime.close(); factory.modelSettingsStore.close(); store.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
