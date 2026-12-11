import { it, expect, vi } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { createAgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { loadSettings } from "../src/server/config.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { ProjectUsageCollector, projectModelUsage } from "../src/server/model-usage.js";
import { exists } from "../src/server/engineering.js";
import { tempDir, taskFixture, testConfig } from "./helpers.js";
import { waitFor } from "./fakes.js";
import type { Task } from "../src/shared/contracts.js";

// The local provider controls model output, while the SDK executes its real
// registered tools and Runtime uses its normal HTTP, event and cancel paths.
async function fixture() {
  let sequence = 0;
  const calls = new Map<string, string>();
  const prompts: string[] = [];
  let latestTask: Task | undefined;
  let entryChecks = 0;
  const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  const provider = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/delivered") {
      entryChecks++;
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end("<h1>Current controlled delivery</h1>");
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    const messages = JSON.parse(body).messages;
    const content = messages.at(-1).content;
    const result = Array.isArray(content) ? content.find((part: { type: string }) => part.type === "tool_result") : undefined;
    const text = typeof content === "string" ? content : content
      .filter((part: { type: string }) => part.type === "text").map((part: { text: string }) => part.text).join("\n");
    const previous = result ? calls.get(result.tool_use_id) : undefined;
    if (!result) prompts.push(text);
    if (previous === "get_task") {
      const value = typeof result.content === "string" ? result.content : result.content
        .filter((part: { type: string }) => part.type === "text").map((part: { text: string }) => part.text).join("\n");
      latestTask = JSON.parse(value).task;
    }
    const taskRef = text.match(/^fixture:latest:(T-[a-f0-9]+)/);
    const checkEntry = previous === "get_task" && latestTask?.result?.url;
    const memoryRef = text.match(/^fixture:memory:(M-[a-f0-9-]+)/);
    const toolName = !result && memoryRef ? "read_memory" : !result && taskRef ? "get_task" : checkEntry ? "bash" : result
      ? (previous === "write" ? "bash" : undefined) : text.includes("fixture:slow") ? "bash" : "write";
    const args = toolName === "read_memory" ? { id: memoryRef![1] } : toolName === "get_task" ? { taskId: taskRef![1] } : toolName === "write"
      ? { path: "ordinary.txt", content: "actual SDK file operation" }
      : { command: checkEntry
        ? `node --input-type=module -e "const response=await fetch('${latestTask!.result!.url}');console.log('ENTRY_STATUS='+response.status)"`
        : previous === "write"
        ? `node -e "console.log(require('node:fs').readFileSync('ordinary.txt','utf8'))"`
        : `node -e "setInterval(()=>require('node:fs').appendFileSync('heartbeat','x'),20)"` };
    const reply = latestTask
      ? `Current status: ${latestTask.status}; url: ${latestTask.result?.url ?? "none"}`
      : "Executed actual tools.";
    const id = `call-${++sequence}`;
    if (toolName) calls.set(id, toolName);
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end([
      event("message_start", { type: "message_start", message: {
        id: `message-${sequence}`, type: "message", role: "assistant", model: "fixture", content: [],
        stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 },
      } }),
      event("content_block_start", { type: "content_block_start", index: 0,
        content_block: toolName ? { type: "tool_use", id, name: toolName, input: {} } : { type: "text", text: "" } }),
      event("content_block_delta", { type: "content_block_delta", index: 0,
        delta: toolName ? { type: "input_json_delta", partial_json: JSON.stringify(args) } : { type: "text_delta", text: reply } }),
      event("content_block_stop", { type: "content_block_stop", index: 0 }),
      event("message_delta", { type: "message_delta", delta: { stop_reason: toolName ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }),
      event("message_stop", { type: "message_stop" }),
    ].join(""));
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const address = provider.address();
  if (!address || typeof address === "string") throw new Error("Missing provider address");
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("native-tools", {
    baseUrl: `http://127.0.0.1:${address.port}`, apiKey: "offline", api: "anthropic-messages",
    models: [{ id: "fixture", name: "Native tools fixture", reasoning: false, input: ["text"],
      contextWindow: 32000, maxTokens: 1000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  });
  const store = new Store(":memory:"),
    factory = new AgentFactory(config, store, createAgentSession, {
      models, provider: "native-tools", model: "fixture",
    }),
    runtime = new Runtime(config, store, factory);
  const app = await buildServer(config, store, { logger: false, snapshot: () => runtime.snapshot() });
  registerRuntimeRoutes(app, runtime);
  const request = (path: string, payload: unknown = {}) => app.inject({
    method: "POST", url: path, payload: payload as never,
    headers: { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" },
  });
  return { config, store, runtime, factory, request, prompts, providerUrl: `http://127.0.0.1:${address.port}`,
    entryUrl: `http://127.0.0.1:${address.port}/delivered`,
    entryChecks: () => entryChecks,
    close: async () => {
    await runtime.close();
    await app.close();
    const closed = once(provider, "close");
    provider.close();
    provider.closeAllConnections();
    await closed;
    store.close();
  } };
}

it("records only successful memory bodies accepted into a real Task SDK session", async () => {
  const f = await fixture();
  try {
    const task = f.store.insertTask(taskFixture(f.store));
    const session = f.store.createSession("Task", task.id);
    const entry = f.runtime.memory.create({ role: "taskLead", scope: "project", type: "fact", title: "context", content: "original body" });
    const tools = (f.runtime as unknown as { memoryTools(role: "taskLead"): import("@earendil-works/pi-coding-agent").ToolDefinition[] }).memoryTools("taskLead");
    const actor = await f.factory.createActor({ role: "taskLead", taskId: task.id, sessionId: session.id, name: "lead", cwd: f.config.project, tools });
    try {
      await actor.run(`fixture:memory:${entry.id}`);
      await waitFor(() => f.runtime.memory.snapshots(task.id).length === 1);
      f.runtime.memory.update(entry.id, { title: "edited", content: "new", type: "fact", expectedVersion: 1 });
      expect(f.runtime.memory.snapshots(task.id)[0]?.entry.content).toBe("original body");
      await actor.run("fixture:memory:M-missing");
      expect(f.runtime.memory.snapshots(task.id)).toHaveLength(1);
    } finally { actor.dispose(); }
  } finally { await f.close(); }
});

it("retains real Main file/command tools when the controlled provider explicitly calls them", async () => {
  const f = await fixture();
  try {
    const session = f.store.sessions()[0]!;
    expect((await f.request(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { content: "fixture:ordinary" })).statusCode).toBe(202);
    await waitFor(() => f.store.messages(session.id).some((message) => message.content === "Executed actual tools."), 15_000);
    expect(await readFile(join(f.config.project, "ordinary.txt"), "utf8")).toBe("actual SDK file operation");
    expect(f.store.eventList().some((event) => event.data.toolName === "bash" && event.data.output?.includes("actual SDK file operation"))).toBe(true);
    expect(f.store.listTasks()).toEqual([]);
    expect(f.store.session(session.id).pendingProposal).toBeNull();
  } finally { await f.close(); }
});

it("attributes usage after Runtime rebuilds Main for a changed model without recounting saved entries", async () => {
  const f = await fixture();
  try {
    const session = f.store.sessions()[0]!;
    await f.request(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { content: "fixture:ordinary:first" });
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(session.id), 15_000);
    const before = projectModelUsage(f.store, null);
    expect(before.total).toBe(6);
    f.factory.modelSettingsStore.save({ protocol: "anthropic", baseUrl: f.providerUrl, apiKey: "offline", modelId: "second", expectedRevision: 0 });
    await f.request(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { content: "fixture:ordinary:second" });
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(session.id), 15_000);
    const after = projectModelUsage(f.store, null);
    expect(after.total).toBe(12);
    expect(after.models.map(row => [row.modelId, row.usage.total]).sort()).toEqual([["fixture", 6], ["second", 6]]);
    expect(after.models.every(row => row.main?.total === 6 && row.tasks.length === 0)).toBe(true);
  } finally { await f.close(); }
});

it("keeps the Runtime responsive if project usage sampling fails", async () => {
  const f = await fixture();
  const sample = vi.spyOn(ProjectUsageCollector.prototype, "sample").mockImplementation(() => { throw new Error("sampling failed"); });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const session = f.store.sessions()[0]!;
    await f.request(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { content: "fixture:ordinary" });
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(session.id), 15_000);
    expect(f.store.messages(session.id).some(message => message.content === "Executed actual tools.")).toBe(true);
    expect(log).toHaveBeenCalled();
  } finally { await f.close(); sample.mockRestore(); log.mockRestore(); }
});

it.each([false, true])("cancels initialization without executing old work and accepts the next request (submitted while initializing: %s)", async (submitBeforeReady) => {
  const f = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const create = f.factory.createActor.bind(f.factory);
  f.factory.createActor = async (input) => { await gate; return create(input); };
  try {
    const session = f.store.sessions()[0]!;
    await f.request(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { content: "fixture:ordinary:cancelled" });
    expect(f.runtime.snapshot().busySessionIds).toContain(session.id);
    expect((await f.request(`/api/projects/P-000000000001/sessions/${session.id}/stop`)).statusCode).toBe(202);
    if (submitBeforeReady)
      await f.request(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { content: "fixture:ordinary:next" });
    release();
    if (!submitBeforeReady) {
      await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(session.id), 15_000);
      expect(await exists(join(f.config.project, "ordinary.txt"))).toBe(false);
      expect(f.prompts).toEqual([]);
      expect(f.store.messages(session.id).some((message) => message.role === "assistant")).toBe(false);
      await f.request(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { content: "fixture:ordinary:next" });
    }
    await waitFor(() => f.store.messages(session.id).some((message) => message.content === "Executed actual tools."), 15_000);
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(session.id));
    expect(f.prompts).toEqual(["fixture:ordinary:next"]);
    expect(await readFile(join(f.config.project, "ordinary.txt"), "utf8")).toBe("actual SDK file operation");
    expect(f.store.listTasks()).toEqual([]);
  } finally { release(); await f.close(); }
});

it("queries the current delivery and checks its entry from another Main with older context", async () => {
  const f = await fixture();
  try {
    const a = f.store.sessions()[0]!, b = f.store.createSession("Independent Main B");
    const task = f.store.insertTask(taskFixture(f.store, {
      status: "running", originMainSessionId: a.id, worktree: f.config.project,
    }));
    f.store.message(a.id, "assistant", "Private conversation A note");
    await f.request(`/api/projects/P-000000000001/sessions/${b.id}/messages`, { content: `fixture:latest:${task.id}` });
    await waitFor(() => f.store.messages(b.id).some((message) => message.content === "Current status: running; url: none"), 15_000);
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(b.id));
    f.store.completeTask(task.id, {
      summary: "Controlled fixture delivery", url: f.entryUrl, commitSha: "fixture", mergeSha: "fixture",
      checks: [], deliveredAt: new Date().toISOString(), previewStatus: "running",
    });
    await f.request(`/api/projects/P-000000000001/sessions/${b.id}/messages`, { content: `fixture:latest:${task.id}` });
    await waitFor(() => f.store.messages(b.id).some((message) => message.content === `Current status: completed; url: ${f.entryUrl}`), 15_000);
    expect(f.entryChecks()).toBe(1);
    expect(f.store.eventList().some((event) => event.sessionId === b.id && event.data.output?.includes("ENTRY_STATUS=200"))).toBe(true);
    expect(f.store.messages(b.id).some((message) => message.content.includes("Private conversation A note"))).toBe(false);
    expect(f.store.messages(b.id).some((message) => message.delivery !== null)).toBe(false);
    expect(f.store.listTasks()).toHaveLength(1);
  } finally { await f.close(); }
});

it.each(["main", "paused", "failed", "completed"] as const)("executes and stops a real SDK command in a %s conversation without changing Task history", async (state) => {
  const f = await fixture();
  try {
    const task = state === "main" ? undefined : f.store.insertTask(taskFixture(f.store, {
      status: state, worktree: state === "failed" ? null : f.config.project,
      goalRevision: 3, commitSha: "original-version", mergeSha: "original-version",
    }));
    const session = task ? f.store.createSession("Existing task", task.id) : f.store.sessions()[0]!;
    if (task) {
      await f.request(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { content: "fixture:ordinary" });
      await waitFor(() => f.store.messages(session.id).some((message) => message.content === "Executed actual tools."), 15_000);
      expect(await readFile(join(f.config.project, "ordinary.txt"), "utf8")).toBe("actual SDK file operation");
      await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(session.id));
    }
    expect((await f.request(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { content: "fixture:slow" })).statusCode).toBe(202);
    let heartbeat = "";
    await waitFor(() => f.store.eventList(task?.id).some((event) => event.data.toolName === "bash" && event.data.phase === "start"), 15_000);
    for (let i = 0; i < 200 && !(await exists(join(f.config.project, "heartbeat"))); i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await exists(join(f.config.project, "heartbeat"))).toBe(true);
    expect(f.runtime.snapshot().busySessionIds).toContain(session.id);
    expect((await f.request(`/api/projects/P-000000000001/sessions/${session.id}/stop`)).statusCode).toBe(202);
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(session.id), 15_000);
    heartbeat = await readFile(join(f.config.project, "heartbeat"), "utf8");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(await readFile(join(f.config.project, "heartbeat"), "utf8")).toBe(heartbeat);
    if (task) expect(f.store.task(task.id)).toMatchObject({ status: state, goalRevision: 3, commitSha: "original-version", mergeSha: "original-version" });
    expect(f.store.listTasks()).toHaveLength(task ? 1 : 0);
    expect(f.store.messages(session.id).filter((message) => message.content.includes("操作未完成"))
      .map((message) => message.content)).toEqual([]);
  } finally { await f.close(); }
});
