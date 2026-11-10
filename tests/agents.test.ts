import { it, expect, vi } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ModelRuntime,
  createAgentSession,
  type AgentSessionEvent,
} from "@earendil-works/pi-coding-agent";
import { AgentFactory, tool } from "../src/server/agents.js";
import { z } from "zod";
import {
  loadSettings,
  saveMainThinkingLevel,
} from "../src/server/config.js";
import { Store, registerSecret } from "../src/server/store.js";
import { waitFor } from "./fakes.js";
import { tempDir, taskFixture, testConfig as serverConfig } from "./helpers.js";

it.each([
  { role: "main", profile: undefined },
  { role: "taskLead", profile: undefined },
  { role: "worker", profile: undefined },
  { role: "worker", profile: "reviewer" },
] as const)("keeps complete SDK capabilities and normal resources for $role/$profile, including restoration", async ({ role, profile }) => {
  const root = await tempDir(),
    config = serverConfig(root, await tempDir(), 4310),
    store = new Store(":memory:");
  const settings = await loadSettings(config);
  settings.roles.reviewer = { ...settings.roles.worker, prompt: "Review assignment context" };
  const rolePackage = join(root, "role-package");
  await mkdir(join(rolePackage, "skills", "role-method"), { recursive: true });
  await writeFile(join(rolePackage, "package.json"), JSON.stringify({
    name: "role-method-package", pi: { skills: ["skills"] },
  }));
  await writeFile(join(rolePackage, "skills", "role-method", "SKILL.md"),
    "---\nname: role-method\ndescription: Supplemental role method.\n---\nUse actual results.\n");
  settings.roles[profile ?? role]!.packages = [rolePackage];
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
  const task = store.insertTask(taskFixture(store)),
    session = role === "main" ? store.session(task.originMainSessionId) : store.createSession("Task", task.id);
  const input = {
    role, profile, taskId: role === "main" ? null : task.id,
    sessionId: session.id, name: "Full Agent", cwd: root,
    prompt: "ROLE_CONTEXT_SENTINEL", persistConversation: true,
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
    expect(actor.sdk.systemPrompt).toContain("ROLE_CONTEXT_SENTINEL");
    expect(actor.sdk.systemPrompt).toContain("GLOBAL_APPEND_SENTINEL");
    expect(actor.sdk.systemPrompt).toContain("PROJECT_GUIDELINE_SENTINEL");
    expect(actor.sdk.resourceLoader.getSkills().skills.map((skill) => skill.name))
      .toEqual(expect.arrayContaining(["common-method", "project-method", "role-method"]));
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
    prompt: "Read materials",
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
  { role: "taskLead", reasoning: true, requested: undefined, expected: "low" },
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
      sessionId: session.id, name: "Thinking test", cwd: root,
      prompt: "Offline SDK capability test", tools: [],
      thinkingLevel: requested,
    });
  try {
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      thinkingLevel: requested ?? "low",
    }));
    expect(actor.sdk.thinkingLevel).toBe(expected);
    expect(store.executions().find((row) => row.id === actor.record.id)?.thinkingLevel).toBe(expected);
    expect(store.eventList().find((event) => event.data.execution)?.data.execution).toMatchObject({
      id: actor.record.id, thinkingLevel: expected,
    });

    // Generation is controlled here; capability normalization uses the real SDK above.
    const prompt = vi.spyOn(actor.sdk, "prompt").mockResolvedValueOnce(undefined);
    await actor.run("Controlled completion");
    expect(store.executions()[0]).toMatchObject({ status: "completed", thinkingLevel: expected });
    prompt.mockRejectedValueOnce(new Error("Controlled failure"));
    await expect(actor.run("Controlled failure")).rejects.toThrow("Controlled failure");
    expect(store.executions()[0]).toMatchObject({ status: "failed", thinkingLevel: expected });
  } finally {
    actor.dispose();
    store.close();
  }
});

it("uses real SDK instances with independent context and selected role packages", async () => {
  const root = await tempDir(),
    data = await tempDir(),
    store = new Store(":memory:");
  const config = serverConfig(root, data, 4310),
    settings = await loadSettings(config);
  for (const [name, role] of [
    ["main-brief", "main"],
    ["worker-code", "worker"],
  ] as const) {
    const pkg = join(root, name);
    await mkdir(join(pkg, "skills", name), { recursive: true });
    await writeFile(
      join(pkg, "package.json"),
      JSON.stringify({ name, pi: { skills: ["skills"], extensions: [] } }),
    );
    await writeFile(
      join(pkg, "skills", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: Test role selection.\n---\nRole-specific instructions.\n`,
    );
    settings.roles[role].packages = [pkg];
    settings.roles[role].prompt = `ONLY_${role}`;
  }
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
    prompt: "MAIN_CONTEXT",
    tools: [],
  });
  const otherSession = store.createSession("Another Main");
  const otherMain = await factory.createActor({
    role: "main",
    taskId: null,
    sessionId: otherSession.id,
    name: "Main B",
    cwd: root,
    prompt: "OTHER_MAIN_CONTEXT",
    tools: [],
  });
  const worker = await factory.createActor({
    role: "worker",
    taskId: task.id,
    sessionId: taskSession.id,
    name: "Worker",
    cwd: root,
    prompt: "WORKER_CONTEXT",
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
  settings.roles.worker.prompt = "UPDATED_CURRENT_ROLE";
  await writeFile(config.settingsFile, JSON.stringify(settings));
  const next = await factory.createActor({
    role: "worker",
    taskId: task.id,
    sessionId: taskSession.id,
    name: "Worker",
    cwd: root,
    prompt: "WORKER_CONTEXT",
    tools: [],
  });
  expect(next.sdk.systemPrompt).toContain("UPDATED_CURRENT_ROLE");
  expect(store.task(task.id).id).toBe(task.id);
  next.dispose();
  settings.roles.reviewer = {
    ...settings.roles.worker,
    prompt: "CUSTOM_REVIEW_PROFILE",
  };
  await writeFile(config.settingsFile, JSON.stringify(settings));
  const reviewer = await factory.createActor({
    role: "worker",
    profile: "reviewer",
    taskId: task.id,
    sessionId: taskSession.id,
    name: "Reviewer",
    cwd: root,
    prompt: "REVIEW_CONTEXT",
    tools: [],
  });
  expect(reviewer.sdk.systemPrompt).toContain("CUSTOM_REVIEW_PROFILE");
  expect(reviewer.sdk.getActiveToolNames()).toContain("write");
  reviewer.dispose();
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
    prompt: "Offline event test",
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
    const live = events.filter((e) => e.data.phase === "update");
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
    prompt: "Normal text stays normal",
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
