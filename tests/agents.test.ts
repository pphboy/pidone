import { it, expect, vi } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { dirname, join } from "node:path";
import {
  ModelRuntime,
  createAgentSession,
  type AgentSessionEvent,
} from "@earendil-works/pi-coding-agent";
import type { ImageContent } from "@earendil-works/pi-ai";
import { AgentFactory, tool } from "../src/server/agents.js";
import { Runtime } from "../src/server/runtime.js";
import { WorkItemSubmission } from "../src/server/work-item-result.js";
import { z } from "zod";
import {
  loadSettings,
  saveMainThinkingLevel,
  saveTaskLeadThinkingLevel,
} from "../src/server/config.js";
import { Store, registerSecret } from "../src/server/store.js";
import { OVERSIZED_TEXT_LENGTH } from "../src/shared/contracts.js";
import { waitFor } from "./fakes.js";
import { tempDir, taskFixture, testConfig as serverConfig } from "./helpers.js";
import { anthropicTextResponse, anthropicToolResponse } from "./model-http.js";
import replay from "./fixtures/worker-review-replay.json";

it.each([
  ["start_preview", "ordinary"],
  ["run_check", "ordinary"],
  ["start_preview", "foreground preflight"],
  ["start_preview", "foreground already queued"],
  ["start_preview", "extension continuation"],
] as const)("ends a scheduled SDK %s at the Worker gate and reviews the incident writes with %s", async (gatedTool, timing) => {
  const root = await tempDir(), config = serverConfig(root, await tempDir(), 4310);
  const store = new Store(":memory:");
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: root, changeRoot: join(root, "plan") }));
  const workItems = replay.workItems.map(item => ({ ...item, name: item.id, assignment: item.id,
    acceptanceCriteria: ["Verified"], expectedArtifacts: ["Result"], thinkingLevel: "low" }));
  const leadRequests: string[] = [];
  const foregroundMarker = "Foreground during the Worker gate";
  const foregroundRaces = timing === "foreground preflight" || timing === "foreground already queued";
  let allowGate!: () => void, allowInput!: () => void;
  const gateReply = new Promise<void>(resolve => { allowGate = resolve; });
  const inputRelease = new Promise<void>(resolve => { allowInput = resolve; });
  let inputEntered = false;
  if (timing === "extension continuation") {
    const extensions = join(config.piDir, "extensions");
    await mkdir(extensions, { recursive: true });
    await writeFile(join(extensions, "continue-after-gate.ts"), [
      "export default function(pi) {",
      "  pi.on('agent_before_settle', event => {",
      "    if (event.context.contextMessages.at(-1)?.role === 'toolResult') return { continue: true };",
      "  });",
      "}",
    ].join("\n"));
  }
  let finishWorker!: () => void;
  const workerHold = new Promise<void>(resolve => { finishWorker = resolve; });
  let workerRequests = 0;
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { messages } = JSON.parse(body);
    const history = JSON.stringify(messages);
    let reply: string;
    if (history.includes("worker_assignment")) {
      workerRequests++;
      await workerHold;
      reply = anthropicTextResponse('{"status":"completed","summary":"finished"}');
    } else {
      leadRequests.push(history);
      if (leadRequests.length === 1) reply = anthropicToolResponse("delegate_worker", { workItems });
      else if (leadRequests.length === 2 || JSON.stringify(messages.at(-1)).includes("Foreground gate check")) {
        if (leadRequests.length === 2 && foregroundRaces) await gateReply;
        reply = anthropicToolResponse(gatedTool,
          gatedTool === "run_check" ? { name: "Check", command: "fixture-check" } : { command: "preview" });
      } else reply = anthropicTextResponse("Reviewed");
    }
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(reply);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("review-test", {
    baseUrl: `http://127.0.0.1:${address.port}`, apiKey: "fixture", api: "anthropic-messages",
    models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text"], contextWindow: 32000,
      maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  });
  let emitWorker!: (event: AgentSessionEvent) => void;
  const create: typeof createAgentSession = async options => {
    const result = await createAgentSession(options);
    const lead = options?.customTools?.some(tool => tool.name === "delegate_worker");
    if (!lead && options?.customTools?.some(tool => tool.name === "read_scope")) {
      const subscribe = result.session.subscribe.bind(result.session);
      vi.spyOn(result.session, "subscribe").mockImplementation(fn => { emitWorker = fn; return subscribe(fn); });
    }
    if (lead && timing === "foreground preflight") {
      const sdk = result.session as unknown as {
        _runInputHandlers(text: string, ...rest: unknown[]): Promise<unknown>;
      };
      const original = sdk._runInputHandlers.bind(sdk);
      vi.spyOn(sdk, "_runInputHandlers").mockImplementation(async (text, ...rest) => {
        if (text === foregroundMarker) {
          inputEntered = true;
          await inputRelease;
        }
        return original(text, ...rest);
      });
    }
    return result;
  };
  const runtime = new Runtime(config, store, new AgentFactory(config, store, create, {
    models, provider: "review-test", model: "fixture",
  }));
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  const checkpoint = vi.spyOn(runtime.engineering, "checkpoint");
  const preview = vi.spyOn(runtime.previews, "start");
  const command = vi.spyOn(runtime.runner, "run");
  const scope = runtime.scope(task.id);
  const parked = () => !!scope.wake && !scope.leadTurn;
  try {
    for (const { path } of replay.activity) if (path) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), "fixture");
    }
    await runtime.resume(task.id);
    if (foregroundRaces) {
      await waitFor(() => leadRequests.length === 2 && workerRequests === 1);
      const actor = scope.lead!;
      await runtime.send(actor.record.sessionId, foregroundMarker);
      if (timing === "foreground preflight") await waitFor(() => inputEntered);
      else await waitFor(() => actor.sdk.pendingMessageCount === 1);
      allowGate();
      if (timing === "foreground preflight") {
        await waitFor(() => actor.sdk.isIdle);
        expect(leadRequests).toHaveLength(2);
        allowInput();
      }
    }
    await waitFor(() => workerRequests === 1 && parked());
    const requestsBeforeReplay = foregroundRaces ? 3 : 2;
    expect(leadRequests).toHaveLength(requestsBeforeReplay);
    if (foregroundRaces) expect(leadRequests.slice(0, 3).filter(input => input.includes(foregroundMarker))).toHaveLength(1);
    expect(scope.lead!.sdk.messages.some(message => message.role === "toolResult" &&
      message.toolName === gatedTool && JSON.stringify(message.content).includes("WORKERS_ACTIVE"))).toBe(true);
    expect(checkpoint).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(command.mock.calls.filter(call => ["preview", "fixture-check"].includes(call[2]))).toHaveLength(0);
    expect(store.checks(task.id)).toHaveLength(0);

    const events = replay.activity.flatMap(call => [
      { seq: call.start, call, start: true }, { seq: call.end, call, start: false },
    ]).sort((a, b) => a.seq - b.seq);
    expect(events).toHaveLength(196);
    const milestones = [76149, 76714];
    const failed = { toolName: "write", toolCallId: "failed-write", args: { path: replay.activity.find(a => a.path)!.path! } };
    emitWorker({ type: "tool_execution_start", ...failed });
    emitWorker({ type: "tool_execution_end", ...failed, isError: true, result: { content: [] } });
    expect(parked()).toBe(true);
    for (const { seq, call, start } of events) {
      const tool = { toolName: call.tool, toolCallId: String(call.start), args: { path: call.path ?? "fixture", command: "fixture" } };
      emitWorker(start ? { type: "tool_execution_start", ...tool } :
        { type: "tool_execution_end", ...tool, isError: !call.ok, result: { content: [] } });
      if (!milestones.includes(seq)) {
        expect(parked()).toBe(true);
        continue;
      }
      await waitFor(() => leadRequests.length === requestsBeforeReplay + 1 + milestones.indexOf(seq) && parked());
      const input = JSON.parse(scope.lead!.sdk.messages.filter(m => m.role === "user")
        .map(m => typeof m.content === "string" ? m.content : m.content.filter(p => p.type === "text").map(p => p.text).join(""))
        .at(-1)!);
      expect(input.changedWorkItemIds).toEqual(seq === milestones[0]
        ? expect.arrayContaining(workItems.map(item => item.id)) : []);
      expect(input.workerReviews).toMatchObject([{ workItemId: workItems[0]!.id, goalRevision: 1,
        range: seq === milestones[0] ? "inside" : "outside", path: call.path,
        waitingForThisItem: workItems.slice(1).map(item => item.id) }]);
    }
    expect(leadRequests).toHaveLength(requestsBeforeReplay + 2);
    expect(workerRequests).toBe(1);
    expect(scope.workerJobs.pendingWriteReviews()).toEqual([]);
    await runtime.send(scope.lead!.record.sessionId, "Foreground gate check");
    await waitFor(() => leadRequests.length === requestsBeforeReplay + 4 && parked());
    expect(leadRequests.at(-1)).toContain("WORKERS_ACTIVE");
    expect(leadRequests.at(-1)).toContain("Foreground gate check");
  } finally {
    allowGate();
    allowInput();
    const stopping = runtime.close();
    finishWorker();
    await stopping;
    store.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it.each([
  "before delegation",
  "while the Worker runs",
  "when input outlasts the old turn",
  "after the final SDK queue check",
  "when paused after the final SDK queue check",
  "when a later submission fails after the final SDK queue check",
] as const)(
  "delivers TaskLead chat and attachments through the real SDK %s",
  async timing => {
    let sendDelegation!: () => void, finishWorker!: () => void, finishPriorReply!: () => void, finishQueueTail!: () => void;
    const delegation = new Promise<void>(resolve => { sendDelegation = resolve; });
    const worker = new Promise<void>(resolve => { finishWorker = resolve; });
    const priorReply = new Promise<void>(resolve => { finishPriorReply = resolve; });
    const queueTail = new Promise<void>(resolve => { finishQueueTail = resolve; });
    const slowInput = timing === "when input outlasts the old turn";
    const afterQueueCheck = timing.endsWith("after the final SDK queue check");
    const pauseAtQueueTail = timing === "when paused after the final SDK queue check";
    const failAtQueueTail = timing === "when a later submission fails after the final SDK queue check";
    let releaseTailInput: (() => void) | undefined, releasedAtFinalCheck = false, rejectedAtFinalCheck = false;
    let leadRequested = false, workerRequested = false, priorReplyRequested = false;
    const incoming: string[] = [];
    const server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      const { messages } = JSON.parse(body);
      const content = JSON.stringify(messages);
      let reply: string;
      if (content.includes("worker_assignment")) {
        workerRequested = true;
        await worker;
        reply = anthropicTextResponse("Worker finished.");
      } else if (!leadRequested) {
        leadRequested = true;
        await delegation;
        reply = anthropicToolResponse("delegate_worker", {
          name: "Slow", assignment: "Produce actual evidence", thinkingLevel: "low",
        });
      } else {
        if ((slowInput || afterQueueCheck) && !content.includes("progress-marker")) {
          priorReplyRequested = true;
          await priorReply;
        }
        if (content.includes("progress-marker")) incoming.push(content);
        reply = anthropicTextResponse(content.includes("progress-marker") ? "Worker is still in progress." : "Checking.");
      }
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.end(reply);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing port");
    const root = await tempDir(), store = new Store(":memory:");
    const config = serverConfig(root, await tempDir(), 4310);
    await loadSettings(config);
    const inputEntered = join(config.dataDir, "input-entered");
    const releaseInput = join(config.dataDir, "release-input");
    const settleEntered = join(config.dataDir, "settle-entered");
    const releaseSettle = join(config.dataDir, "release-settle");
    if (slowInput) {
      const extensions = join(config.piDir, "extensions");
      await mkdir(extensions, { recursive: true });
      await writeFile(join(extensions, "delay-foreground-input.ts"), `
        import { existsSync, writeFileSync } from "node:fs";
        const until = async path => {
          while (!existsSync(path)) await new Promise(resolve => setTimeout(resolve, 5));
        };
        export default function (pi) {
          pi.on("input", async event => {
            if (!event.text.includes("progress-marker")) return;
            writeFileSync(${JSON.stringify(inputEntered)}, "");
            await until(${JSON.stringify(releaseInput)});
          });
          pi.on("agent_settled", async () => {
            if (existsSync(${JSON.stringify(settleEntered)})) return;
            writeFileSync(${JSON.stringify(settleEntered)}, "");
            await until(${JSON.stringify(releaseSettle)});
          });
        }
      `);
    }
    const models = await ModelRuntime.create({ refreshOnCreate: false });
    models.registerProvider("task-chat-fixture", {
      baseUrl: `http://127.0.0.1:${address.port}`, apiKey: "offline", api: "anthropic-messages",
      models: [{
        id: "fixture", name: "Fixture", reasoning: false, input: ["text", "image"],
        contextWindow: 32000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      }],
    });
    const create: typeof createAgentSession = async options => {
      const result = await createAgentSession(options);
      if (!afterQueueCheck || !options?.customTools?.some(tool => tool.name === "delegate_worker")) return result;
      const sdk = result.session;
      // Release the input immediately after the real SDK reads its empty
      // queue, while it still considers the departing turn to be streaming.
      const timingHooks = sdk as unknown as {
        _runInputHandlers(text: string, images?: ImageContent[], ...rest: unknown[]): Promise<{ text: string; images?: ImageContent[] } | undefined>;
        _runBeforeSettleBoundary(): Promise<boolean>;
        _emitAgentSettled(): Promise<void>;
      };
      const processInput = timingHooks._runInputHandlers.bind(sdk);
      const checkBoundary = timingHooks._runBeforeSettleBoundary.bind(sdk);
      const hasQueuedMessages = sdk.agent.hasQueuedMessages.bind(sdk.agent);
      let atFinalCheck = false;
      vi.spyOn(timingHooks, "_runInputHandlers").mockImplementation((text, images, ...rest) => {
        if (failAtQueueTail && text === "reject this input") {
          rejectedAtFinalCheck = true;
          return Promise.reject(new Error("Input rejected by fixture"));
        }
        if (!text.includes("progress-marker")) return processInput(text, images, ...rest);
        return new Promise(resolve => { releaseTailInput = () => resolve({ text, images }); });
      });
      vi.spyOn(timingHooks, "_runBeforeSettleBoundary").mockImplementation(() => {
        atFinalCheck = true;
        try { return checkBoundary(); }
        finally { atFinalCheck = false; }
      });
      vi.spyOn(sdk.agent, "hasQueuedMessages").mockImplementation(() => {
        const pending = hasQueuedMessages();
        if (atFinalCheck && !pending && releaseTailInput && !releasedAtFinalCheck) {
          releasedAtFinalCheck = true;
          releaseTailInput();
        }
        return pending;
      });
      if (pauseAtQueueTail || failAtQueueTail) {
        const settle = timingHooks._emitAgentSettled.bind(sdk);
        vi.spyOn(timingHooks, "_emitAgentSettled").mockImplementation(async () => {
          if (releasedAtFinalCheck) await queueTail;
          await settle();
        });
      }
      return result;
    };
    const runtime = new Runtime(config, store, new AgentFactory(config, store, create, {
      models, provider: "task-chat-fixture", model: "fixture",
    }));
    vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
    const task = store.insertTask(taskFixture(store, { status: "paused", worktree: root, changeRoot: join(root, "change") }));
    const session = store.createSession(task.title, task.id);
    try {
      await runtime.resume(task.id);
      await waitFor(() => leadRequested);
      if (timing !== "before delegation") {
        sendDelegation();
        await waitFor(() => workerRequested && (slowInput || afterQueueCheck ? priorReplyRequested
          : store.messages(session.id).some(message => message.content === "Checking.")));
      }
      await runtime.send(session.id, "progress-marker", [{
        name: "screen.png", mimeType: "image/png",
        data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      }]);
      if (timing === "before delegation") {
        await waitFor(() => (runtime.scope(task.id).lead?.sdk.pendingMessageCount ?? 0) === 1);
        sendDelegation();
      }
      if (slowInput) {
        await waitFor(() => existsSync(inputEntered));
        finishPriorReply();
        await waitFor(() => existsSync(settleEntered));
        expect(runtime.scope(task.id).lead?.sdk.isIdle).toBe(true);
        await writeFile(releaseInput, "");
      }
      if (afterQueueCheck) {
        await waitFor(() => releaseTailInput !== undefined);
        finishPriorReply();
        await waitFor(() => releasedAtFinalCheck);
      }
      if (pauseAtQueueTail) {
        await waitFor(() => runtime.scope(task.id).lead?.sdk.pendingMessageCount === 1);
        const pause = runtime.pause(task.id);
        await waitFor(() => store.task(task.id).status === "pausing");
        finishQueueTail();
        await pause;
        expect(store.task(task.id).status).toBe("paused");
        expect(incoming).toHaveLength(0);
        return;
      }
      if (failAtQueueTail) {
        await waitFor(() => runtime.scope(task.id).lead?.sdk.pendingMessageCount === 1);
        await runtime.send(session.id, "reject this input");
        await waitFor(() => rejectedAtFinalCheck);
        finishQueueTail();
      }
      await waitFor(() => workerRequested && store.messages(session.id).some(message => message.content === "Worker is still in progress."));
      expect(incoming).toHaveLength(1);
      expect(incoming[0]).toContain('"type":"image"');
      expect(incoming[0]?.match(/progress-marker/g)).toHaveLength(1);
      expect(store.messages(session.id).find(message => message.content === "progress-marker")?.attachments).toHaveLength(1);
      expect(store.executions(task.id).filter(execution => execution.role === "taskLead")).toHaveLength(1);
      expect(store.currentActiveWorkers()).toHaveLength(1);
      if (failAtQueueTail) {
        await waitFor(() => store.messages(session.id).some(message =>
          message.role === "system" && message.content.includes("Input rejected by fixture")));
      }
      if (slowInput || afterQueueCheck) {
        await waitFor(() => store.messages(session.id).some(message =>
          message.content === "Worker is still in progress." && message.replyActivity?.status === "completed"));
        const before = store.messages(session.id).find(message => message.content === "Checking.")?.replyActivity;
        const after = store.messages(session.id).find(message => message.content === "Worker is still in progress.")?.replyActivity;
        expect(before?.status).toBe("completed");
        expect(after?.id).toBeDefined();
        expect(after?.id).not.toBe(before?.id);
      }
    } finally {
      sendDelegation();
      finishWorker();
      finishPriorReply();
      releaseTailInput?.();
      finishQueueTail();
      if (slowInput) await Promise.all([writeFile(releaseInput, ""), writeFile(releaseSettle, "")]);
      await runtime.close();
      store.close();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  },
);

it.each([
  { role: "main" },
  { role: "taskLead" },
  { role: "worker" },
] as const)("keeps complete SDK capabilities and normal resources for $role, including restoration", async ({ role }) => {
  const root = await tempDir(),
    config = serverConfig(root, await tempDir(), 4310),
    store = new Store(":memory:");
  const settings = await loadSettings(config);
  const rolePackage = join(root, "role-package");
  await mkdir(join(rolePackage, "skills", "role-method"), { recursive: true });
  await writeFile(join(rolePackage, "package.json"), JSON.stringify({
    name: "role-method-package", pi: { skills: ["skills"] },
  }));
  await writeFile(join(rolePackage, "skills", "role-method", "SKILL.md"),
    "---\nname: role-method\ndescription: Supplemental role method.\n---\nUse actual results.\n");
  settings.roles[role]!.packages = [rolePackage];
  await writeFile(config.settingsFile, JSON.stringify(settings));
  for (const directory of [
    join(config.piDir, "skills", "common-method"),
    join(config.piDir, "extensions"),
    join(config.piDir, "prompts"),
    join(root, ".pi", "skills", "project-method"),
  ]) await mkdir(directory, { recursive: true });
  await writeFile(join(config.piDir, "skills", "common-method", "SKILL.md"),
    "---\nname: common-method\ndescription: Shared method.\n---\nUse the project tools.\n");
  await writeFile(join(root, ".pi", "skills", "project-method", "SKILL.md"),
    "---\nname: project-method\ndescription: Project method.\n---\nFollow project conventions.\n");
  await writeFile(join(config.piDir, "prompts", "common-prompt.md"), "Shared prompt template.");
  await writeFile(join(config.piDir, "APPEND_SYSTEM.md"), "GLOBAL_APPEND_SENTINEL");
  await writeFile(join(root, "AGENTS.md"), "PROJECT_GUIDELINE_SENTINEL");
  await writeFile(join(config.piDir, "extensions", "common.ts"), `
    export default function (pi) {
      const definition = (name) => ({
        name, label: name, description: "Public extension tool",
        parameters: { type: "object", properties: {} },
        execute: async () => ({ content: [{ type: "text", text: name }], details: {} }),
      });
      pi.registerTool(definition("common_echo"));
      pi.on("session_start", () => { pi.registerTool(definition("late_echo")); });
    }
  `);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("full-capabilities", {
    baseUrl: "http://127.0.0.1:9", apiKey: "offline", api: "anthropic-messages",
    models: [{ id: "offline", name: "Offline", reasoning: false, input: ["text"],
      contextWindow: 32000, maxTokens: 1000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  });
  const factory = new AgentFactory(config, store, createAgentSession, {
    models, provider: "full-capabilities", model: "offline",
  });
  const selected = await factory.resources.createSkill({
    name: "selected-method",
    description: "Selected project method.",
  });
  await factory.resources.setRoleSkill(role, selected.id, true, selected.selectionVersion);
  const task = store.insertTask(taskFixture(store)),
    session = role === "main" ? store.session(task.originMainSessionId) : store.createSession("Task", task.id);
  const input = {
    role, taskId: role === "main" ? null : task.id,
    sessionId: session.id, name: "Full Agent", cwd: root, persistConversation: true,
    tools: [tool("context_ping", "Read current context", z.object({}), () => role)],
  };
  const exercise = async (actor: Awaited<ReturnType<AgentFactory["createActor"]>>) => {
    const invoke = (name: string, args: unknown) =>
      actor.sdk.getToolDefinition(name)!.execute("full-tool-call", args, undefined, undefined, {
        cwd: root, sessionManager: actor.sdk.sessionManager,
      } as never);
    expect(actor.sdk.getActiveToolNames()).toEqual(expect.arrayContaining([
      "read", "bash", "edit", "write", "context_ping", "common_echo", "late_echo",
    ]));
    actor.sdk.setActiveToolsByName([...actor.sdk.getActiveToolNames(), "grep"]);
    expect(actor.sdk.getActiveToolNames()).toContain("grep");
    await invoke("write", { path: "capability.txt", content: "initial value" });
    await invoke("edit", { path: "capability.txt", edits: [{ oldText: "initial", newText: "updated" }] });
    expect(await readFile(join(root, "capability.txt"), "utf8")).toBe("updated value");
    expect(JSON.stringify(await invoke("read", { path: "capability.txt" }))).toContain("updated value");
    expect(JSON.stringify(await invoke("bash", {
      command: `node -e "process.stdout.write(require('node:fs').readFileSync('capability.txt','utf8'))"`,
    }))).toContain("updated value");
    expect(actor.sdk.systemPrompt).toContain("expert coding assistant");
    expect(actor.sdk.systemPrompt).toContain("GLOBAL_APPEND_SENTINEL");
    expect(actor.sdk.systemPrompt).toContain("PROJECT_GUIDELINE_SENTINEL");
    expect(actor.sdk.resourceLoader.getSkills().skills.map((skill) => skill.name))
      .toEqual(["selected-method"]);
    expect(actor.sdk.resourceLoader.getSkills().skills.map((skill) => skill.name))
      .not.toEqual(expect.arrayContaining(["common-method", "project-method", "role-method"]));
    expect(actor.sdk.resourceLoader.getPrompts().prompts.map((prompt) => prompt.name)).toContain("common-prompt");
  };
  const actor = await factory.createActor(input);
  try {
    await exercise(actor);
    actor.sdk.sessionManager.appendMessage({ role: "user", content: "Previous request", timestamp: Date.now() });
    store.patchSession(session.id, { sdkSessionFile: actor.sdk.sessionManager.getSessionFile()! });
  } finally { actor.dispose(); }
  const restored = await factory.createActor(input);
  try {
    expect(restored.sdk.messages.some((message) => message.role === "user")).toBe(true);
    await exercise(restored);
  } finally { restored.dispose(); store.close(); }
});

it("uses native SDK image queues and applies the shared Main preference only when idle, including restored actors", async () => {
  const root = await tempDir(),
    data = await tempDir(),
    store = new Store(":memory:");
  const config = serverConfig(root, data, 4310);
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("offline-chat", {
    baseUrl: "http://127.0.0.1:9",
    apiKey: "offline",
    api: "anthropic-messages",
    models: [
      {
        id: "offline",
        name: "Offline Chat",
        reasoning: true,
        input: ["text", "image"],
        contextWindow: 32000,
        maxTokens: 1000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
  });
  const factory = new AgentFactory(config, store, createAgentSession, {
    models,
    provider: "offline-chat",
    model: "offline",
  });
  const session = store.createSession("Main");
  const input = {
    role: "main" as const,
    taskId: null,
    sessionId: session.id,
    name: "Main",
    cwd: root,
    tools: [],
    persistConversation: true,
  };
  const actor = await factory.createActor(input);
  const image = {
    type: "image" as const,
    mimeType: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  };
  const prompt = vi.spyOn(actor.sdk, "prompt").mockResolvedValue();
  await saveMainThinkingLevel(config, "high");
  await actor.run("input", undefined, [image]);
  expect(prompt).toHaveBeenLastCalledWith("input", {
    streamingBehavior: "followUp",
    images: [image],
  });
  expect(actor.sdk.thinkingLevel).toBe("high");
  expect(store.executions().find((row) => row.id === actor.record.id)?.thinkingLevel).toBe("high");
  const follow = vi.spyOn(actor.sdk.agent, "followUp"),
    steer = vi.spyOn(actor.sdk.agent, "steer");
  await actor.sdk.followUp("follow", [image]);
  await actor.sdk.steer("steer", [image]);
  expect(follow.mock.calls[0]?.[0]).toMatchObject({
    role: "user",
    content: [{ type: "text", text: "follow" }, image],
  });
  expect(steer.mock.calls[0]?.[0]).toMatchObject({
    role: "user",
    content: [{ type: "text", text: "steer" }, image],
  });
  const idle = vi.spyOn(actor.sdk, "isIdle", "get").mockReturnValue(false);
  await saveMainThinkingLevel(config, "medium");
  const set = vi.spyOn(actor.sdk, "setThinkingLevel");
  await actor.run("queued boundary");
  expect(set).not.toHaveBeenCalled();
  expect(actor.sdk.thinkingLevel).toBe("high");
  actor.sdk.clearQueue();
  idle.mockRestore();
  await actor.run("next idle");
  expect(actor.sdk.thinkingLevel).toBe("medium");
  expect(store.executions().find((row) => row.id === actor.record.id)?.thinkingLevel).toBe("medium");
  expect((await factory.mainSettings()).thinkingLevel).toBe("medium");
  actor.dispose();
  const restored = await factory.createActor(input);
  vi.spyOn(restored.sdk, "prompt").mockResolvedValue();
  await restored.run("after restore");
  expect(restored.sdk.thinkingLevel).toBe("medium");
  restored.dispose();
  store.close();
});

it.each([
  { role: "worker", reasoning: true, requested: "high", expected: "high" },
  { role: "worker", reasoning: true, requested: "max", expected: "high" },
  { role: "worker", reasoning: false, requested: "high", expected: "off" },
  { role: "main", reasoning: true, requested: undefined, expected: "low" },
  { role: "taskLead", reasoning: true, requested: undefined, expected: "high" },
] as const)("records $expected for $role requesting $requested (reasoning $reasoning)", async ({ role, reasoning, requested, expected }) => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("offline-thinking", {
    baseUrl: "http://127.0.0.1:9",
    apiKey: "offline",
    api: "anthropic-messages",
    models: [{
      id: "offline", name: "offline", reasoning,
      input: ["text"], contextWindow: 32000, maxTokens: 1000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    }],
  });
  const create = vi.fn(createAgentSession),
    factory = new AgentFactory(config, store, create, {
      models, provider: "offline-thinking", model: "offline",
    }),
    task = store.insertTask(taskFixture(store)),
    session = store.createSession("Thinking test", role === "main" ? undefined : task.id),
    actor = await factory.createActor({
      role, taskId: role === "main" ? null : task.id,
      sessionId: session.id, name: "Thinking test", cwd: root, tools: [],
      thinkingLevel: requested,
    });
  try {
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      thinkingLevel: requested ?? (role === "taskLead" ? "high" : "low"),
    }));
    expect(actor.sdk.thinkingLevel).toBe(expected);
    expect(store.executions().find((row) => row.id === actor.record.id)?.thinkingLevel).toBe(expected);
    expect(store.eventList().find((event) => event.data.execution)?.data.execution).toMatchObject({
      id: actor.record.id, thinkingLevel: expected,
    });

    // Generation is controlled here; capability normalization uses the real SDK above.
    const prompt = vi.spyOn(actor.sdk, "prompt").mockImplementationOnce(async (_text, options) => {
      options?.preflightResult?.("started");
    });
    await actor.run("Controlled completion");
    expect(store.executions()[0]).toMatchObject({ status: "completed", thinkingLevel: expected });
    prompt.mockImplementationOnce(async (_text, options) => {
      options?.preflightResult?.("started");
      throw new Error("Controlled failure");
    });
    await expect(actor.run("Controlled failure")).rejects.toThrow("Controlled failure");
    expect(store.executions()[0]).toMatchObject({ status: "failed", thinkingLevel: expected });
  } finally {
    actor.dispose();
    store.close();
  }
});

it("uses confirmed TaskLead settings for idle runs and keeps busy SDK runs unchanged", async () => {
  const root = await tempDir(), store = new Store(":memory:"), config = serverConfig(root, await tempDir(), 4310);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("lead-thinking", {
    baseUrl: "http://127.0.0.1:9", apiKey: "offline", api: "anthropic-messages",
    models: [{ id: "lead", name: "lead", reasoning: true, input: ["text"], contextWindow: 32000, maxTokens: 1000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  });
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "lead-thinking", model: "lead" });
  const task = store.insertTask(taskFixture(store)), session = store.createSession("Task", task.id);
  const actor = await factory.createActor({ role: "taskLead", taskId: task.id, sessionId: session.id, name: "Lead", cwd: root, tools: [] });
  try {
    expect((await factory.taskLeadSettings()).thinkingLevel).toBe("high");
    const prompt = vi.spyOn(actor.sdk, "prompt").mockImplementation(async (_text, options) => {
      options?.preflightResult?.("started");
    });
    await saveTaskLeadThinkingLevel(config, "medium");
    await actor.run("idle");
    expect(actor.sdk.thinkingLevel).toBe("medium");
    expect(store.executions().find(row => row.id === actor.record.id)?.thinkingLevel).toBe("medium");
    await saveTaskLeadThinkingLevel(config, "low");
    const idle = vi.spyOn(actor.sdk, "isIdle", "get").mockReturnValue(false);
    const steer = vi.spyOn(actor.sdk, "steer").mockResolvedValue("queued");
    await actor.run("busy", "steer");
    expect(steer).toHaveBeenCalledWith("busy", undefined);
    expect(actor.sdk.thinkingLevel).toBe("medium");
    idle.mockRestore();
    await actor.run("next");
    expect(actor.sdk.thinkingLevel).toBe("low");
    expect(prompt).toHaveBeenCalledTimes(2);
  } finally { actor.dispose(); store.close(); }
});

it("serializes TaskLead preflight and leaves the active reply and execution owned by the first call", async () => {
  const root = await tempDir(), store = new Store(":memory:"), config = serverConfig(root, await tempDir(), 4310);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("lead-race", {
    baseUrl: "http://127.0.0.1:9", apiKey: "offline", api: "anthropic-messages",
    models: [{ id: "lead", name: "lead", reasoning: true, input: ["text"], contextWindow: 32000, maxTokens: 1000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  });
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "lead-race", model: "lead" });
  const task = store.insertTask(taskFixture(store)), session = store.createSession("Task", task.id);
  const actor = await factory.createActor({ role: "taskLead", taskId: task.id, sessionId: session.id, name: "Lead", cwd: root, tools: [] });
  let start!: () => void, finish!: () => void;
  const preflight = new Promise<void>(resolve => { start = resolve; });
  const completion = new Promise<void>(resolve => { finish = resolve; });
  let busy = false;
  vi.spyOn(actor.sdk, "isIdle", "get").mockImplementation(() => !busy);
  const prompt = vi.spyOn(actor.sdk, "prompt").mockImplementation(async (_text, options) => {
    await preflight;
    options?.preflightResult?.("started");
    busy = true;
    await completion;
    busy = false;
  });
  const steer = vi.spyOn(actor.sdk, "steer").mockResolvedValue("queued");
  try {
    await saveTaskLeadThinkingLevel(config, "medium");
    const first = actor.run("first", "steer");
    await waitFor(() => prompt.mock.calls.length === 1);
    await saveTaskLeadThinkingLevel(config, "low");
    const second = actor.run("second", "steer");
    start();
    await second;
    expect(steer).toHaveBeenCalledWith("second", undefined);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(actor.record).toMatchObject({ assignment: "first", status: "running", thinkingLevel: "medium" });
    expect(store.executions().find(row => row.id === actor.record.id)).toMatchObject({ assignment: "first", status: "running", thinkingLevel: "medium" });
    finish();
    await first;
    expect(actor.record.status).toBe("completed");
    await actor.run("third", "steer");
    expect(actor.sdk.thinkingLevel).toBe("low");
  } finally { finish(); actor.dispose(); store.close(); }
});

it("uses real SDK instances with independent context and selected role packages", async () => {
  const root = await tempDir(),
    data = await tempDir(),
    store = new Store(":memory:");
  const config = serverConfig(root, data, 4310),
    settings = await loadSettings(config);
  await writeFile(config.settingsFile, JSON.stringify(settings));
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("offline-fixture", {
    baseUrl: "http://127.0.0.1:9",
    apiKey: "not-a-real-key",
    api: "anthropic-messages",
    models: [
      {
        id: "offline",
        name: "offline",
        reasoning: false,
        input: ["text"],
        contextWindow: 32000,
        maxTokens: 1000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
  });
  const factory = new AgentFactory(config, store, createAgentSession, {
    models,
    provider: "offline-fixture",
    model: "offline",
  });
  const brief = await factory.resources.createSkill({
    name: "main-brief",
    description: "Main project method.",
  });
  const code = await factory.resources.createSkill({
    name: "worker-code",
    description: "Worker project method.",
  });
  const select = async (role: "main" | "taskLead" | "worker", id: string, selected: boolean) => {
    const library = await factory.resources.list();
    const skill = library.skills.find((item) => item.id === id)!;
    await factory.resources.setRoleSkill(role, id, selected, skill.selectionVersion);
  };
  await select("main", brief.id, true);
  await select("worker", code.id, true);
  const options = await factory.mainSettings();
  expect(options.thinkingLevel).toBe("low");
  expect(options.effectiveThinkingLevel).toBe("off");
  expect(options.availableThinkingLevels).toEqual(["off"]);
  expect(options.reason).toContain("不支持调整思考强度");
  const mainSession = store.createSession("Main");
  const task = store.insertTask(taskFixture(store));
  const taskSession = store.createSession("Task", task.id);
  const main = await factory.createActor({
    role: "main",
    taskId: null,
    sessionId: mainSession.id,
    name: "Main",
    cwd: root,
    tools: [],
  });
  const otherSession = store.createSession("Another Main");
  const otherMain = await factory.createActor({
    role: "main",
    taskId: null,
    sessionId: otherSession.id,
    name: "Main B",
    cwd: root,
    tools: [],
  });
  const worker = await factory.createActor({
    role: "worker",
    taskId: task.id,
    sessionId: taskSession.id,
    name: "Worker",
    cwd: root,
    tools: [],
  });
  expect(main.sdk).not.toBe(worker.sdk);
  expect(main.sdk.sessionManager.getSessionId()).not.toBe(
    worker.sdk.sessionManager.getSessionId(),
  );
  expect(main.sdk.sessionManager.getSessionId()).not.toBe(
    otherMain.sdk.sessionManager.getSessionId(),
  );
  expect(
    main.sdk.resourceLoader.getSkills().skills.map((s) => s.name),
  ).toContain("main-brief");
  expect(
    main.sdk.resourceLoader.getSkills().skills.map((s) => s.name),
  ).not.toContain("worker-code");
  expect(
    worker.sdk.resourceLoader.getSkills().skills.map((s) => s.name),
  ).toContain("worker-code");
  expect(main.sdk.getActiveToolNames()).toContain("write");
  expect(worker.sdk.getActiveToolNames()).toContain("write");
  main.dispose();
  otherMain.dispose();
  worker.dispose();
  await select("worker", code.id, false);
  await select("worker", brief.id, true);
  const next = await factory.createActor({
    role: "worker",
    taskId: task.id,
    sessionId: taskSession.id,
    name: "Worker",
    cwd: root,
    tools: [],
  });
  expect(next.sdk.resourceLoader.getSkills().skills.map(s => s.name)).toContain("main-brief");
  expect(next.sdk.resourceLoader.getSkills().skills.map(s => s.name)).not.toContain("worker-code");
  expect(store.task(task.id).id).toBe(task.id);
  next.dispose();
  store.close();
});

it("publishes live Worker text and tool output with identity, without leaking thinking or disturbing Chat", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("offline-live", {
    baseUrl: "http://127.0.0.1:9",
    apiKey: "offline",
    api: "anthropic-messages",
    models: [
      {
        id: "offline",
        name: "offline",
        reasoning: false,
        input: ["text"],
        contextWindow: 32000,
        maxTokens: 1000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
  });
  let listener: ((event: AgentSessionEvent) => void) | undefined;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const create: typeof createAgentSession = async (options) => {
    const result = await createAgentSession(options);
    vi.spyOn(result.session, "subscribe").mockImplementation((fn) => {
      listener = fn;
      return () => {
        listener = undefined;
      };
    });
    vi.spyOn(result.session, "prompt").mockImplementation(() => gate);
    return result;
  };
  const factory = new AgentFactory(config, store, create, {
    models,
    provider: "offline-live",
    model: "offline",
  });
  const task = store.insertTask(taskFixture(store));
  const session = store.createSession("Task", task.id);
  const actor = await factory.createActor({
    role: "worker",
    taskId: task.id,
    sessionId: session.id,
    name: "Frontend Developer",
    cwd: root,
    tools: [],
  });
  const deltas: unknown[] = [];
  const off = store.onDelta((event) => deltas.push(event));
  const running = actor.run("Controlled SDK boundary");
  const emit = (event: unknown) => listener!(event as AgentSessionEvent);
  const message = {
    role: "assistant",
    content: [{ type: "text", text: "Reading the app." }],
  };
  const key = "pidone-stream-secret-abcdefghijkl";
  registerSecret(key);
  try {
    emit({ type: "message_start", message });
    emit({
      type: "message_update",
      message,
      assistantMessageEvent: {
        type: "thinking_delta",
        delta: "PRIVATE_SCRATCHPAD",
      },
    });
    emit({
      type: "message_update",
      message,
      assistantMessageEvent: { type: "text_delta", delta: "Reading the app." },
    });
    await waitFor(() =>
      store
        .eventList(task.id)
        .some((e) => e.data.output === "Reading the app."),
    );
    expect(actor.record.status).toBe("running");
    expect(store.messages(session.id)).toEqual([]);
    expect(deltas).toEqual([]);
    emit({ type: "message_end", message });
    const tool = {
      toolCallId: "call-live",
      toolName: "bash",
      args: { command: "npm test" },
    };
    emit({ type: "tool_execution_start", ...tool });
    const result = (text: string) => ({ content: [{ type: "text", text }] });
    const prototypeFile = join(config.dataDir, "tasks", task.id, "attachments", "sample-v1", "app.js");
    // Interleave reads so suppression is associated with the correct SDK call.
    const privateRead = {toolName: "read", toolCallId: "sample-read", args: {path: prototypeFile}};
    const ordinaryRead = {toolName: "read", toolCallId: "project-read", args: {path: join(root, "README.md")}};
    emit({type: "tool_execution_start", ...privateRead});
    emit({type: "tool_execution_start", ...ordinaryRead});
    emit({type: "tool_execution_update", ...privateRead, partialResult: result("PROTOTYPE_SOURCE_CHUNK")});
    emit({type: "tool_execution_end", ...ordinaryRead, result: result("PROJECT_READ_OK"), isError: false});
    emit({type: "tool_execution_end", ...privateRead, result: result("PROTOTYPE_SOURCE_END"), isError: false});
    const reads = store.eventList(task.id).filter(e => e.data.activityId === "sample-read");
    expect(reads.map(e => e.data.phase)).toEqual(["start", "end"]);
    expect(reads[0]?.summary).toContain(prototypeFile);
    expect(reads[1]?.summary).toContain("完成");
    expect(JSON.stringify(store.eventList(task.id))).not.toContain("PROTOTYPE_SOURCE");
    expect(store.eventList(task.id).findLast(e => e.data.activityId === "project-read")?.data.output).toBe("PROJECT_READ_OK");

    emit({
      type: "tool_execution_update",
      ...tool,
      partialResult: result("step one\n" + key.slice(0, 16)),
    });
    await waitFor(() =>
      store.eventList(task.id).some((e) => e.data.output === "step one\n"),
    );
    emit({
      type: "tool_execution_update",
      ...tool,
      partialResult: result("step one\n" + key + "\nstep two\n"),
    });
    emit({
      type: "tool_execution_update",
      ...tool,
      partialResult: result("step one\n" + key + "\nstep two\n"),
    });
    await waitFor(() =>
      store.eventList(task.id).some((e) => e.data.output?.includes("step two")),
    );
    expect(actor.record.status).toBe("running");
    emit({
      type: "tool_execution_end",
      ...tool,
      result: result("step one\n" + key + "\nstep two\nfinal-tail\n"),
      isError: false,
    });
    emit({ type: "message_start", message });
    emit({
      type: "message_update",
      message,
      assistantMessageEvent: {
        type: "text_delta",
        delta: "tail before release",
      },
    });
    release();
    await running;
    const events = store.eventList(task.id),
      serialized = JSON.stringify(events);
    expect(serialized).not.toContain("PRIVATE_SCRATCHPAD");
    expect(serialized).not.toContain(key);
    const live = events.filter((e) => e.data.phase === "update" && e.data.activityId !== "project-read");
    expect(live.map((e) => e.data.output).join("")).toBe(
      "Reading the app.step one\n[REDACTED]\nstep two\nfinal-tail\ntail before release",
    );
    expect(
      live.every(
        (e) =>
          e.actorId === actor.record.id &&
          e.role === "worker" &&
          e.taskId === task.id,
      ),
    ).toBe(true);
    actor.dispose();
    const size = store.eventList(task.id).length;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(store.eventList(task.id)).toHaveLength(size);
  } finally {
    release();
    await running;
    actor.dispose();
    off();
    store.close();
  }
});

it("settles each assistant body once with narration or public facts", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("offline-settled", {
    baseUrl: "http://127.0.0.1:9",
    apiKey: "offline",
    api: "anthropic-messages",
    models: [
      {
        id: "offline",
        name: "offline",
        reasoning: false,
        input: ["text"],
        contextWindow: 32000,
        maxTokens: 1000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
  });
  let listener: ((event: AgentSessionEvent) => void) | undefined;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const create: typeof createAgentSession = async (options) => {
    const result = await createAgentSession(options);
    vi.spyOn(result.session, "subscribe").mockImplementation((fn) => {
      listener = fn;
      return () => {
        listener = undefined;
      };
    });
    vi.spyOn(result.session, "prompt").mockImplementation(() => gate);
    return result;
  };
  const factory = new AgentFactory(config, store, create, {
    models,
    provider: "offline-settled",
    model: "offline",
  });
  const task = store.insertTask(taskFixture(store));
  const session = store.createSession("Task", task.id);
  const actor = await factory.createActor({
    role: "worker",
    taskId: task.id,
    sessionId: session.id,
    name: "Settling Worker",
    cwd: root,
    tools: [],
  });
  const running = actor.run("Settle boundaries");
  const emit = (event: unknown) => listener!(event as AgentSessionEvent);
  const turn = (options: {
    text?: string;
    toolCall?: boolean;
    stopReason?: string;
  }) => {
    const message = {
      role: "assistant",
      content: [
        ...(options.text ? [{ type: "text", text: options.text }] : []),
        ...(options.toolCall
          ? [{
              type: "toolCall",
              id: "call-settle",
              name: "bash",
              arguments: { command: "npm test" },
            }]
          : []),
      ],
      stopReason: options.stopReason ?? "stop",
    };
    emit({ type: "message_start", message });
    if (options.text)
      emit({
        type: "message_update",
        message,
        assistantMessageEvent: { type: "text_delta", delta: options.text },
      });
    emit({ type: "message_end", message });
    return message;
  };
  const facts = () =>
    store.eventList(task.id).filter((event) => event.data.phase === "settled");
  const body = (marker: string) =>
    store.eventList(task.id).find((event) =>
      event.kind === "message" &&
      event.data.phase === "update" &&
      event.data.output?.includes(marker),
    );
  const expectFact = (
    marker: string,
    expected: { messageSettled: "narration" | "public"; textLength: number; oversized: boolean },
  ) => {
    const update = body(marker);
    expect(update).toBeDefined();
    const activityId = update!.data.activityId;
    expect(activityId).toBeTruthy();
    const settled = facts().filter((event) => event.data.activityId === activityId);
    expect(settled).toHaveLength(1);
    const fact = settled[0]!;
    expect(fact).toMatchObject({
      kind: "message",
      summary: "消息落定",
      data: {
        activityId,
        phase: "settled",
        messageSettled: expected.messageSettled,
        textLength: expected.textLength,
        oversized: expected.oversized,
        hideFromLog: true,
        logOnly: true,
      },
    });
    expect(fact.seq).toBeGreaterThan(update!.seq);
    expect(fact.data.output).toBeUndefined();
    expect(fact.data.message).toBeUndefined();
    expect(fact.summary).not.toContain(marker);
    expect(JSON.stringify(fact)).not.toContain(marker);
    return fact;
  };
  try {
    const narrationText = "Narration before the tool call.";
    turn({ text: narrationText, toolCall: true });
    expectFact("Narration before the tool call.", {
      messageSettled: "narration",
      textLength: narrationText.length,
      oversized: false,
    });

    const publicText = "Closing public message.";
    turn({ text: publicText });
    expectFact("Closing public message.", {
      messageSettled: "public",
      textLength: publicText.length,
      oversized: false,
    });

    const atLimit = `${"N".repeat(OVERSIZED_TEXT_LENGTH - "NORMAL_LONG_END".length)}NORMAL_LONG_END`;
    expect(atLimit).toHaveLength(OVERSIZED_TEXT_LENGTH);
    turn({ text: atLimit });
    expectFact("NORMAL_LONG_END", {
      messageSettled: "public",
      textLength: OVERSIZED_TEXT_LENGTH,
      oversized: false,
    });

    const overLimit = `${"O".repeat(OVERSIZED_TEXT_LENGTH + 1 - "OVER_LONG_END".length)}OVER_LONG_END`;
    expect(overLimit).toHaveLength(OVERSIZED_TEXT_LENGTH + 1);
    turn({ text: overLimit });
    expectFact("OVER_LONG_END", {
      messageSettled: "public",
      textLength: OVERSIZED_TEXT_LENGTH + 1,
      oversized: true,
    });

    turn({ text: "Cropped by the upstream length limit.", stopReason: "length" });
    expectFact("Cropped by the upstream", {
      messageSettled: "public",
      textLength: "Cropped by the upstream length limit.".length,
      oversized: true,
    });

    const beforeEmpty = store.eventList(task.id).length;
    turn({});
    expect(store.eventList(task.id)).toHaveLength(beforeEmpty);

    const repeated = turn({ text: "Repeated end callback." });
    const repeatedBody = body("Repeated end callback.")!;
    const repeatedFacts = facts().filter(
      (event) => event.data.activityId === repeatedBody.data.activityId,
    );
    expect(repeatedFacts).toHaveLength(1);
    const beforeRepeat = store.eventList(task.id).length;
    emit({ type: "message_end", message: repeated });
    expect(store.eventList(task.id)).toHaveLength(beforeRepeat);
    expect(
      facts().filter(
        (event) => event.data.activityId === repeatedBody.data.activityId,
      ),
    ).toHaveLength(1);

    expect(facts()).toHaveLength(6);
    expect(facts().every((event) => event.data.hideFromLog === true)).toBe(true);
  } finally {
    release();
    await running;
    actor.dispose();
    store.close();
  }
});

it("keeps ordinary Main text normal and saves only complete messages", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("offline-normal", {
    baseUrl: "http://127.0.0.1:9",
    apiKey: "offline",
    api: "anthropic-messages",
    models: [
      {
        id: "offline",
        name: "offline",
        reasoning: false,
        input: ["text"],
        contextWindow: 32000,
        maxTokens: 1000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
  });
  let listener: ((event: AgentSessionEvent) => void) | undefined;
  const create: typeof createAgentSession = async (options) => {
    const result = await createAgentSession(options);
    vi.spyOn(result.session, "subscribe").mockImplementation((fn) => {
      listener = fn;
      return () => {
        listener = undefined;
      };
    });
    return result;
  };
  const factory = new AgentFactory(config, store, create, {
    models,
    provider: "offline-normal",
    model: "offline",
  });
  const session = store.createSession("Main");
  const actor = await factory.createActor({
    role: "main",
    taskId: null,
    sessionId: session.id,
    name: "Main",
    cwd: root,
    tools: [],
  });
  const message = {
    role: "assistant",
    content: [{ type: "text", text: "任务已完成。" }],
  };
  listener!({ type: "message_start", message } as AgentSessionEvent);
  listener!({
    type: "message_update",
    message,
    assistantMessageEvent: { type: "text_delta", delta: "任务已完成。" },
  } as AgentSessionEvent);
  expect(store.messages(session.id)).toEqual([]);
  listener!({ type: "message_end", message } as AgentSessionEvent);
  expect(store.messages(session.id)).toMatchObject([
    { role: "assistant", type: "normal", content: "任务已完成。" },
  ]);
  const event = store.eventList().find((row) => row.kind === "message");
  expect(event?.role).toBe("main");
  actor.dispose();
  store.close();
});

it("keeps Skill bodies lazy, loads selected references, and isolates role instructions", async () => {
  const requests: { system?: unknown }[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(anthropicTextResponse("Observed."));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  const root = await tempDir(), store = new Store(":memory:");
  const config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("lazy-fixture", {
    baseUrl: `http://127.0.0.1:${address.port}`, apiKey: "offline", api: "anthropic-messages",
    models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text"],
      contextWindow: 32000, maxTokens: 1000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  });
  const factory = new AgentFactory(config, store, createAgentSession, {
    models, provider: "lazy-fixture", model: "fixture",
  });
  const b64 = (value: string) => Buffer.from(value).toString("base64");
  const mainSkill = await factory.resources.importSkill({ files: [
    { path: "main-method/SKILL.md", data: b64(
      "---\nname: main-method\ndescription: MAIN_INDEX_DESCRIPTION\n---\n\nMAIN_BODY_SENTINEL\n") },
    { path: "main-method/references/guide.md", data: b64("REFERENCE_SENTINEL") },
  ] });
  const workerSkill = await factory.resources.createSkill({
    name: "worker-method", description: "WORKER_INDEX_DESCRIPTION",
  });
  const select = async (role: "main" | "worker", id: string) => {
    const current = (await factory.resources.list()).skills.find((item) => item.id === id)!;
    await factory.resources.setRoleSkill(role, id, true, current.selectionVersion);
  };
  await select("main", mainSkill.id);
  await select("worker", workerSkill.id);
  const empty = (await factory.resources.list()).roles.find((role) => role.role === "main")!;
  await factory.resources.writeInstruction("main", "MAIN_ROLE_SENTINEL", empty.instructionVersion);
  await factory.resources.writeInstruction(
    "worker", "WORKER_ROLE_SENTINEL", empty.instructionVersion,
  );
  const mainSession = store.createSession("Main lazy");
  const main = await factory.createActor({
    role: "main", taskId: null, sessionId: mainSession.id, name: "Main",
    cwd: root, tools: [], persistConversation: true,
  });
  try {
    const loaded = main.sdk.resourceLoader.getSkills().skills;
    expect(loaded.map((skill) => skill.name)).toEqual(["main-method"]);
    expect(main.sdk.systemPrompt).toContain("MAIN_INDEX_DESCRIPTION");
    expect(main.sdk.systemPrompt).not.toContain("MAIN_BODY_SENTINEL");
    expect(main.sdk.systemPrompt).not.toContain("REFERENCE_SENTINEL");
    expect(main.sdk.systemPrompt).toContain("MAIN_ROLE_SENTINEL");
    expect(main.sdk.systemPrompt).not.toContain("WORKER_ROLE_SENTINEL");
    expect(main.sdk.resourceLoader.getAgentsFiles().agentsFiles
      .filter((file) => file.content.includes("MAIN_ROLE_SENTINEL"))).toHaveLength(1);
    const guide = join(loaded[0]!.baseDir, "references", "guide.md");
    const read = await main.sdk.getToolDefinition("read")!.execute(
      "lazy-read", { path: guide }, undefined, undefined,
      { cwd: root, sessionManager: main.sdk.sessionManager } as never,
    );
    expect(JSON.stringify(read)).toContain("REFERENCE_SENTINEL");
    for (const input of ["First turn", "Second turn"]) {
      await main.run(input);
      expect(JSON.stringify(requests.at(-1)!.system)).toContain("MAIN_ROLE_SENTINEL");
      expect(JSON.stringify(requests.at(-1)!.system).match(/MAIN_ROLE_SENTINEL/g))
        .toHaveLength(1);
    }
    await select("worker", mainSkill.id);
    const workerSession = store.createSession("Worker lazy");
    const worker = await factory.createActor({
      role: "worker", taskId: null, sessionId: workerSession.id, name: "Worker",
      cwd: root, tools: [], persistConversation: true,
    });
    try {
      const skills = worker.sdk.resourceLoader.getSkills().skills;
      expect(skills.map((skill) => skill.name).sort()).toEqual(["main-method", "worker-method"]);
      expect(worker.sdk.systemPrompt).toContain("WORKER_ROLE_SENTINEL");
      expect(worker.sdk.systemPrompt).not.toContain("MAIN_ROLE_SENTINEL");
      const guide = join(
        skills.find((skill) => skill.name === "main-method")!.baseDir,
        "references", "guide.md",
      );
      const read = await worker.sdk.getToolDefinition("read")!.execute(
        "worker-read", { path: guide }, undefined, undefined,
        { cwd: root, sessionManager: worker.sdk.sessionManager } as never,
      );
      expect(JSON.stringify(read)).toContain("REFERENCE_SENTINEL");
      await worker.run("Worker turn");
      const workerSystem = JSON.stringify(requests.at(-1)!.system);
      expect(workerSystem).toContain("WORKER_ROLE_SENTINEL");
      expect(workerSystem).not.toContain("MAIN_ROLE_SENTINEL");
      expect(workerSystem).not.toContain("MAIN_BODY_SENTINEL");
    } finally {
      worker.dispose();
    }
    store.patchSession(mainSession.id, { sdkSessionFile: main.sdk.sessionManager.getSessionFile()! });
  } finally {
    main.dispose();
  }
  const restored = await factory.createActor({
    role: "main", taskId: null, sessionId: mainSession.id, name: "Main",
    cwd: root, tools: [], persistConversation: true,
  });
  try {
    await restored.run("Restored turn");
    const system = JSON.stringify(requests.at(-1)!.system);
    expect(system).toContain("MAIN_ROLE_SENTINEL");
    expect(system).not.toContain("WORKER_ROLE_SENTINEL");
    expect(system.match(/MAIN_ROLE_SENTINEL/g)).toHaveLength(1);
    expect(restored.sdk.messages.some((message) => message.role === "user")).toBe(true);
    const role = (await factory.resources.list()).roles.find((value) => value.role === "main")!;
    await factory.resources.writeInstruction("main", "", role.instructionVersion);
    const cleared = await factory.createActor({
      role: "main", taskId: null, sessionId: mainSession.id, name: "Main",
      cwd: root, tools: [], persistConversation: true,
    });
    try {
      await cleared.run("Cleared turn");
      const clearedSystem = JSON.stringify(requests.at(-1)!.system);
      expect(clearedSystem).not.toContain("MAIN_ROLE_SENTINEL");
      expect(cleared.sdk.messages.some((message) => message.role === "user")).toBe(true);
    } finally {
      cleared.dispose();
    }
  } finally {
    restored.dispose();
    store.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it.each(["correct", "text", "error", "abort", "extension", "queued", "late request"] as const)("ends a real SDK report turn only after an acknowledged submission (%s)", async mode => {
  const config = serverConfig(await tempDir(), await tempDir(), 4310);
  const store = new Store(":memory:");
  await loadSettings(config);
  const task = store.insertTask(taskFixture(store));
  const requests: string[] = [];
  if (mode === "extension") {
    const extensions = join(config.piDir, "extensions");
    await mkdir(extensions, { recursive: true });
    await writeFile(join(extensions, "resume-worker.ts"), `
      export default function(pi) {
        pi.on("agent_before_settle", event => {
          if (event.context.contextMessages.at(-1)?.toolName === "submit_work_item_result")
            return { continue: true };
        });
      }
    `);
  }
  const name = "submit_work_item_result";
  const report = { status: "completed", summary: "verified" };
  const submit = anthropicToolResponse(name, report);
  function mixed(second: string) {
    const block = second.slice(second.indexOf("event: content_block_start"), second.indexOf("event: message_delta"))
      .replaceAll('"index":0', '"index":1').replaceAll("toolu_fixture", "toolu_other");
    return submit.replace("event: message_delta", block + "event: message_delta");
  }
  const replies = [
    anthropicToolResponse(name, { ...report, extra: "not-echoed" }),
    anthropicToolResponse(name, { ...report, summary: " " }),
    mixed(anthropicToolResponse("ordinary", {})), mixed(submit),
    // The SDK's streaming parser can repair a missing closing brace.
    submit.replace(JSON.stringify(JSON.stringify(report)), JSON.stringify(JSON.stringify(report).slice(0, -1))),
    submit.replace('"stop_reason":"tool_use"', '"stop_reason":"max_tokens"'),
    mode === "text" ? anthropicTextResponse(JSON.stringify(report)) : submit,
    anthropicToolResponse("ordinary", {}).replaceAll("toolu_fixture", "late-action"),
  ];
  let actions = 0;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    requests.push(body);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(replies.shift() ?? anthropicTextResponse("unexpected request"));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("Missing port");
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("report", { baseUrl: `http://127.0.0.1:${addr.port}`, apiKey: "fixture", api: "anthropic-messages",
    models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text"], contextWindow: 32000,
      maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  const submission = new WorkItemSubmission(() => {});
  const create: typeof createAgentSession = async opts => {
    const result = await createAgentSession(opts);
    if (mode === "queued") {
      result.session.subscribe(event => {
        if (event.type === "tool_execution_end" && event.toolName === name && !event.isError)
          result.session.agent.followUp({ role: "user", content: "queued before settlement", timestamp: Date.now() });
      });
    }
    const prompt = result.session.prompt.bind(result.session);
    result.session.prompt = async (...args) => {
      await prompt(...args);
      if (mode === "late request") {
        // Even a continuation outside the normal extension boundary must
        // not reach the provider or leave an old receipt usable.
        await result.session.agent.continue();
      }
      if (mode === "error") throw new Error("settlement error");
      if (mode === "abort") throw new DOMException("interrupted", "AbortError");
    };
    return result;
  };
  const factory = new AgentFactory(config, store, create, { models, provider: "report", model: "fixture" });
  const actor = await factory.createActor({ role: "worker", taskId: task.id, implementationWorker: true,
    name: "worker", sessionId: store.createSession("worker", task.id).id, cwd: config.project, submission,
    tools: [submission.tool, tool("ordinary", "ordinary", z.object({}), () => ++actions)] });
  try {
    const run = actor.run("submit report");
    if (mode === "late request") {
      await expect(run).rejects.toThrow("不能继续生成");
      expect(() => submission.result()).toThrow();
    } else if (mode === "error" || mode === "abort") {
      await expect(run).rejects.toThrow(mode === "error" ? "settlement error" : "interrupted");
      expect(actor.record.status).toBe(mode === "abort" ? "paused" : "failed");
    } else {
      await run;
      if (mode === "text") expect(() => submission.result()).toThrow();
      else expect(submission.result()).toEqual(report);
    }
    expect(actions).toBe(1);
    expect(requests).toHaveLength(7);
    expect(actor.record.result).toBeNull();
    const errors = actor.sdk.messages.filter(m => m.role === "toolResult" && m.isError);
    expect(errors).toHaveLength(7);
    expect(JSON.stringify(errors)).not.toContain("not-echoed");
    expect(JSON.stringify(errors)).toContain("单独提交");
  } finally {
    actor.dispose();
    factory.modelSettingsStore.close();
    store.close();
    server.closeAllConnections();
    server.close();
  }
});
