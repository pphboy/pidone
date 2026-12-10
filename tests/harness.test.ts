import { it, expect, vi } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentFactory, type Actor } from "../src/server/agents.js";
import { loadSettings } from "../src/server/config.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { ModelRuntime, createAgentSession } from "@earendil-works/pi-coding-agent";
import { taskFixture, tempDir, testConfig } from "./helpers.js";
import { waitFor } from "./fakes.js";
import type { Role } from "../src/shared/contracts.js";

type ModelBlock = { type: string; text?: string; tool_use_id?: string; content?: string | { text: string }[] };
type ModelRequest = { system: unknown; tools: { name: string }[]; messages: { content: ModelBlock[] }[] };
type ModelReply = string | { id: string; name: string; input: object };

async function fixture(respond: (request: ModelRequest) => ModelReply = () => "Observed.") {
  const requests: ModelRequest[] = [];
  const event = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const request: ModelRequest = JSON.parse(text);
    requests.push(request);
    const reply = respond(request);
    const content = typeof reply === "string"
      ? { type: "text", text: "" }
      : { type: "tool_use", id: reply.id, name: reply.name, input: {} };
    const delta = typeof reply === "string"
      ? { type: "text_delta", text: reply }
      : { type: "input_json_delta", partial_json: JSON.stringify(reply.input) };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end([
      event("message_start", { type: "message_start", message: { id: `m-${requests.length}`, type: "message", role: "assistant", model: "fixture", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } }),
      event("content_block_start", { type: "content_block_start", index: 0, content_block: content }),
      event("content_block_delta", { type: "content_block_delta", index: 0, delta }),
      event("content_block_stop", { type: "content_block_stop", index: 0 }),
      event("message_delta", { type: "message_delta", delta: { stop_reason: typeof reply === "string" ? "end_turn" : "tool_use", stop_sequence: null }, usage: { output_tokens: 1 } }),
      event("message_stop", { type: "message_stop" }),
    ].join(""));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  const settings = await loadSettings(config);
  if (process.env.PIDONE_TEST_HARNESS_ROOT) {
    for (const [role, directory] of [["main", "main"], ["taskLead", "task-lead"], ["worker", "worker"]] as const)
      settings.roles[role].harness = join(process.env.PIDONE_TEST_HARNESS_ROOT, directory);
    await writeFile(config.settingsFile, JSON.stringify(settings));
  }
  const store = new Store(":memory:");
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("harness-test", {
    baseUrl: `http://127.0.0.1:${address.port}`, apiKey: "offline", api: "anthropic-messages",
    models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text"], contextWindow: 32000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  });
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "harness-test", model: "fixture" });
  const actors: Actor[] = [];
  const create = async (role: Role, sessionId = store.createSession("Harness test").id) => {
    const actor = await factory.createActor({ role, taskId: null, sessionId, name: role, cwd: config.project, tools: [], persistConversation: true });
    actors.push(actor);
    return actor;
  };
  return { config, settings, store, factory, create, requests,
    save: () => writeFile(config.settingsFile, JSON.stringify(settings)),
    system: () => JSON.stringify(requests.at(-1)?.system),
    close: async () => {
      for (const actor of actors) { await actor.abort(); actor.dispose(); }
      store.close();
      const closed = once(server, "close");
      server.close(); server.closeAllConnections(); await closed;
    },
  };
}

async function packageAt(path: string, text: string) {
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "package.json"), JSON.stringify({ name: "test-harness", pi: { extensions: ["index.ts"] } }));
  await writeFile(join(path, "instructions.md"), text);
  await writeFile(join(path, "index.ts"), `
    import { readFileSync } from "node:fs";
    export default function(pi) {
      const text = readFileSync(new URL("./instructions.md", import.meta.url), "utf8");
      pi.on("before_agent_start", event => { event.systemPromptOptions.sections.pidone_harness = text; });
    }
  `);
}

it("loads each default Harness before its first real SDK model request without reducing tools", async () => {
  const f = await fixture();
  try {
    for (const [role, marker] of [
      ["main", "# PiDone Main Harness"],
      ["taskLead", "# PiDone TaskLead Harness"],
      ["worker", "# PiDone Worker Harness"],
    ] as const) {
      const actor = await f.create(role);
      await actor.run("Read the current request.");
      const system = f.system();
      expect(system).toContain(marker);
      expect(system.match(/# PiDone \w+ Harness/g)).toHaveLength(1);
      expect(system).toContain("expert coding assistant");
      if (role === "main") {
        expect(system).toContain("publish_preview");
        expect(system).toContain("piPreview?.setView");
        expect(system).toContain("prepare_prototype");
        expect(system).toContain("避免依赖原生表单的 submit 事件");
        expect(system).toContain("## 任务标签");
        expect(system).toContain("通常 2–3 个");
        expect(system).toContain("set_task_tags");
        const mainRoot = process.env.PIDONE_TEST_HARNESS_ROOT
          ? join(process.env.PIDONE_TEST_HARNESS_ROOT, "main")
          : fileURLToPath(new URL("../src/harness/main", import.meta.url));
        for (const name of ["openspec-explore", "openspec-propose"]) {
          const path = join(mainRoot, "skills", name, "SKILL.md");
          const skill = await readFile(path, "utf8");
          expect(skill).toContain(`name: ${name}`);
          expect(system).toContain(JSON.stringify(path).slice(1, -1));
          expect(system).not.toContain(JSON.stringify(skill.trim()).slice(1, -1));
        }
        expect(actor.resources?.skillDirs).toEqual([]);
      } else {
        expect(system).not.toContain("set_task_tags");
        expect(system).not.toContain("Main 的 OpenSpec 阶段资源");
      }
      if (role === "worker") {
        expect(system).toContain("先向 TaskLead 交回所需路径");
        expect(system).toContain("resultSchema");
        expect(system).toContain("提交完成结果并结束分工");
        expect(system).toContain("额外回归线索随摘要交给 TaskLead");
        expect(system).toContain("必需验证失败或证据被后续改动失效时");
        expect(system).not.toContain("ask_user");
      }
      else expect(system).toContain("ask_user");
      if (role === "taskLead") {
        expect(system).toContain("你在委派前亲自判断依赖和文件归属");
        expect(system).toContain("acceptanceCriteria 写清后继开工必需的行为和验证方式");
        expect(system).toContain("expectedArtifacts 写清要交回的产物与证据");
        expect(system).toContain("明确其余检查的负责人和执行时点");
        expect(system).toContain("workerReviews");
        expect(system).toContain("仍需等待时，指出后继真正缺少的证据");
        expect(system).toContain("按 cancel_work_item 的收尾规则改派");
        expect(system).toContain("ownedPaths");
        const path = process.env.PIDONE_TEST_HARNESS_ROOT
          ? join(process.env.PIDONE_TEST_HARNESS_ROOT, "task-lead/instructions.md")
          : new URL("../src/harness/task-lead/instructions.md", import.meta.url);
        const instructions = (await readFile(path, "utf8")).trim();
        expect(system).toContain(JSON.stringify(instructions).slice(1, -1));
      }
      expect(f.requests.at(-1)!.tools.map(tool => tool.name)).toEqual(expect.arrayContaining(["read", "write", "edit", "bash"]));
    }
  } finally { await f.close(); }
});

it.each([
  { label: "blocked", reply: '{"status":"blocked","summary":"Need a shared path"}', status: "blocked", reason: "Need a shared path" },
  { label: "failed", reply: '{"status":"failed","summary":"Example check failed"}', status: "failed", reason: "Example check failed" },
  { label: "plain text", reply: "I could not finish the assignment.", status: "failed", reason: "Worker 未返回有效的 WorkItem 状态和摘要" },
  { label: "empty summary", reply: '{"status":"completed","summary":" "}', status: "failed", reason: "Worker 未返回有效的 WorkItem 状态和摘要" },
  { label: "completed", reply: JSON.stringify({ status: "completed", summary: "A result ".repeat(2000) }), status: "completed" },
])("uses the WorkItem status from a $label SDK reply to schedule its dependent", async ({ reply, status, reason }) => {
  const toolId = "toolu_worker_dispatch";
  const workItems = ["A", "B", "C"].map(id => ({
    id, name: id, assignment: `Implement ${id}`, thinkingLevel: "off",
    dependencies: id === "C" ? ["A"] : [], ownedPaths: [`${id}.ts`],
    acceptanceCriteria: ["Record a check"], expectedArtifacts: [`${id}.ts`],
  }));
  let toolResult: ModelBlock | undefined;
  const workerIds: string[] = [];
  const f = await fixture(request => {
    const blocks = request.messages.flatMap(message => message.content);
    if (JSON.stringify(request.system).includes("# PiDone Worker Harness")) {
      const assignment = blocks.find(block => block.text?.startsWith('{"event":"worker_assignment"'));
      const id = assignment?.text ? JSON.parse(assignment.text).workItem?.id : undefined;
      workerIds.push(id);
      return id === "A" ? reply : JSON.stringify({ status: "completed", summary: `${id} result` });
    }
    toolResult = blocks.find(block => block.type === "tool_result" && block.tool_use_id === toolId);
    return toolResult ? "Reviewed the WorkItems." : { id: toolId, name: "delegate_worker", input: { workItems } };
  });
  const runtime = new Runtime(f.config, f.store, f.factory);
  const task = f.store.insertTask(taskFixture(f.store, { status: "running", worktree: f.config.project }));
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  try {
    const session = f.store.createSession(task.title, task.id);
    await runtime.send(session.id, "Delegate the fixture WorkItems");
    await waitFor(() => f.store.executions(task.id).some(e => e.role === "taskLead" && e.status === "completed"));
    const resultText = typeof toolResult?.content === "string" ? toolResult.content : toolResult?.content?.[0]?.text;
    expect(resultText).toBeDefined();
    expect(JSON.parse(resultText!)).toEqual({ accepted: true, assignmentIds: ["A", "B", "C"], goalRevision: task.goalRevision });
    await waitFor(() => runtime.scope(task.id).workerJobs.size === 0);
    const results = f.store.workItemOutcomes(task.id, task.goalRevision);
    expect(results).toMatchObject([
      { id: "A", status, ...(reason ? { reason } : {}) },
      { id: "B", status: "completed" },
      { id: "C", status: status === "completed" ? "completed" : "blocked" },
    ]);
    expect(workerIds.sort()).toEqual(status === "completed" ? ["A", "B", "C"] : ["A", "B"]);
    if (status === "completed") expect(results[0]?.result).toHaveLength(16_000);
    else expect(f.store.eventList(task.id).find(e =>
      e.data.workItemId === "A" && e.data.workItemStatus === status)?.data.reason).toBe(reason);
  } finally {
    await runtime.close();
    await f.close();
  }
});

it("creates independent Worker SDK histories for the same public conversation and workspace", async () => {
  const f = await fixture();
  const conversation = f.store.createSession("Shared conversation");
  try {
    const workers = await Promise.all(["A","B","C"].map(async name => {
      const actor = await f.factory.createActor({
        role: "worker", taskId: null, sessionId: conversation.id, name, cwd: f.config.project, tools: [],
      });
      return { actor, assignment: `private-assignment-${name}` };
    }));
    try {
      expect(new Set(workers.map(w => w.actor.sdk.sessionManager.getSessionId())).size).toBe(3);
      await Promise.all(workers.map(w => w.actor.run(w.assignment)));
      for (const { actor, assignment } of workers) {
        const inputs = actor.sdk.messages.filter(message => message.role === "user");
        expect(inputs).toHaveLength(1);
        expect(JSON.stringify(inputs)).toContain(assignment);
      }
      expect(f.store.session(conversation.id).sdkSessionFile).toBeNull();
    } finally {
      for (const { actor } of workers) actor.dispose();
    }
  } finally { await f.close(); }
});

it("selects a custom Harness relative to settings and uses updated package contents after session restore", async () => {
  const f = await fixture();
  try {
    const path = join(f.config.dataDir, "custom");
    await packageAt(path, "CUSTOM_HARNESS_ALPHA");
    f.settings.roles.main.harness = "./custom";
    await f.save();
    const actor = await f.create("main");
    for (const input of ["First request", "Second request"]) {
      await actor.run(input);
      expect(f.system().match(/CUSTOM_HARNESS_ALPHA/g)).toHaveLength(1);
      expect(f.system()).not.toContain("# PiDone Main Harness");
      expect(f.system()).not.toContain("Main 的 OpenSpec 阶段资源");
      expect(f.system()).not.toContain("通常 2–3 个");
    }
    const sessionId = actor.record.sessionId;
    expect(f.store.session(sessionId).sdkSessionFile).toBeTruthy();
    actor.dispose();
    await writeFile(join(path, "instructions.md"), "CUSTOM_HARNESS_BETA");
    const restored = await f.create("main", sessionId);
    await restored.run("Request after package update");
    expect(f.system()).toContain("CUSTOM_HARNESS_BETA");
    expect(f.system()).not.toContain("CUSTOM_HARNESS_ALPHA");
    expect(restored.record.sessionId).toBe(sessionId);
  } finally { await f.close(); }
});

it("rejects a missing entry or instruction resource before any model request", async () => {
  const f = await fixture();
  try {
    f.settings.roles.main.harness = "./missing";
    await f.save();
    await expect(f.create("main")).rejects.toThrow(/main Harness/);
    const path = join(f.config.dataDir, "broken");
    await packageAt(path, "Temporary");
    await writeFile(join(path, "index.ts"), `import { readFileSync } from "node:fs"; export default function() { readFileSync(new URL("./missing.md", import.meta.url), "utf8"); }`);
    f.settings.roles.main.harness = "./broken";
    await f.save();
    await expect(f.create("main")).rejects.toThrow(/main Harness.*broken/);
    expect(f.requests).toHaveLength(0);
  } finally { await f.close(); }
});

it("reports legacy inline instructions without rewriting the configuration, then accepts package migration", async () => {
  const f = await fixture();
  try {
    f.settings.roles.main.prompt = "Preserve my custom method";
    await f.save();
    const original = await readFile(f.config.settingsFile, "utf8");
    await expect(f.create("main")).rejects.toThrow(/roles.main.prompt/);
    expect(await readFile(f.config.settingsFile, "utf8")).toBe(original);
    expect(f.requests).toHaveLength(0);
    await packageAt(join(f.config.dataDir, "migrated"), f.settings.roles.main.prompt);
    f.settings.roles.main.harness = "./migrated";
    f.settings.roles.main.prompt = "";
    await f.save();
    const actor = await f.create("main");
    await actor.run("After migration");
    expect(f.system()).toContain("Preserve my custom method");
  } finally { await f.close(); }
});
