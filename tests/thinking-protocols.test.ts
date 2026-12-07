import { it, expect } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ModelRuntime,
  createAgentSession,
} from "@earendil-works/pi-coding-agent";
import { ccProfile } from "../scripts/cc-profile.js";
import { AgentFactory } from "../src/server/agents.js";
import {
  loadSettings,
  saveMainThinkingLevel,
  saveTaskLeadThinkingLevel,
} from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { Runtime } from "../src/server/runtime.js";
import { createManagedModelRuntime, mainManagedModel, managedProviderId } from "../src/server/model-runtime.js";
import { tempDir, taskFixture, testConfig as serverConfig } from "./helpers.js";

it("declares the confirmed demo model as image- and reasoning-capable and exposes usable Main levels", async () => {
  const root = await tempDir(),
    config = serverConfig(root, root, 4310);
  await loadSettings(config);
  const path = join(root, "bashrc");
  await writeFile(
    path,
    "cc_opdsf() {\n ANTHROPIC_BASE_URL='http://127.0.0.1:9'\n ANTHROPIC_AUTH_TOKEN='profile-test-key'\n ANTHROPIC_MODEL='deepseek-v4.1-flash[1m]'\n}\n",
  );
  const profile = await ccProfile(path),
    store = new Store(":memory:");
  try {
    const model = profile.models.getModel(profile.provider, profile.model)!;
    expect(model.api).toBe("anthropic-messages");
    expect(model.input).toEqual(["text", "image"]);
    expect(model.reasoning).toBe(true);
    expect(model.contextWindow).toBe(1_000_000);
    const factory = new AgentFactory(
      config,
      store,
      createAgentSession,
      profile,
    );
    const settings = await factory.mainSettings();
    expect(settings.effectiveThinkingLevel).toBe("low");
    expect(settings.availableThinkingLevels).toEqual(
      expect.arrayContaining(["low", "medium", "high"]),
    );
    expect(settings.reason).toBeNull();
    expect(store.executions()).toHaveLength(0);
    expect(profile.redact("profile-test-key")).toBe("[REDACTED]");
  } finally {
    store.close();
  }
});

type Protocol =
  | "anthropic-messages"
  | "openai-completions"
  | "openai-responses";

it.each([
  ["https://opencode.ai/v2/console/go", "opencode-go"],
  ["https://opencode.ai/zen", "opencode"],
])(
  "uses the native session routing header for %s",
  async (baseUrl, provider) => {
    const root = await tempDir(),
      path = join(root, "bashrc");
    await writeFile(
      path,
      `cc_opdsf() {\n ANTHROPIC_BASE_URL='${baseUrl}'\n ANTHROPIC_AUTH_TOKEN='profile-test-key'\n ANTHROPIC_MODEL='reasoning-fixture'\n}\n`,
    );
    const profile = await ccProfile(path);
    expect(profile.provider).toBe(provider);
    const model = profile.models.getModel(profile.provider, profile.model)!;
    let sessionHeader: string | null = null;
    const result = await profile.models.completeSimple(
      model,
      {
        messages: [
          { role: "user", content: "Reply OK", timestamp: Date.now() },
        ],
      },
      {
        reasoning: "low",
        sessionId: "native-conversation-id",
        fetch: async (input, init) => {
          sessionHeader = new Request(input, init).headers.get(
            "x-opencode-session",
          );
          return new Response(response("anthropic-messages"), {
            headers: { "Content-Type": "text/event-stream" },
          });
        },
      },
    );
    expect(result.stopReason).toBe("stop");
    expect(sessionHeader).toBe("native-conversation-id");
  },
);

it("sends accepted chat images through the configured profile and real SDK HTTP request", async () => {
  const requests: {
    path: string;
    messages: { role: string; content: unknown[] }[];
  }[] = [];
  const server = createServer(async (request, reply) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const payload = JSON.parse(Buffer.concat(chunks).toString());
    requests.push({
      path: new URL(request.url!, "http://localhost").pathname,
      messages: payload.messages,
    });
    reply.writeHead(200, { "Content-Type": "text/event-stream" });
    reply.end(response("anthropic-messages"));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const root = await tempDir(),
    config = serverConfig(root, root, 4310),
    store = new Store(":memory:");
  let runtime: Runtime | undefined;
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Expected HTTP listener");
    await loadSettings(config);
    const path = join(root, "bashrc");
    await writeFile(
      path,
      `cc_opdsf() {\n ANTHROPIC_BASE_URL='http://127.0.0.1:${address.port}'\n ANTHROPIC_AUTH_TOKEN='profile-test-key'\n ANTHROPIC_MODEL='image-fixture'\n}\n`,
    );
    const profile = await ccProfile(path);
    runtime = new Runtime(
      config,
      store,
      new AgentFactory(config, store, createAgentSession, profile),
    );
    const session = store.sessions()[0]!,
      other = store.createSession("Other Main");
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const accepted = await runtime.send(session.id, "Inspect this image.", [
      { name: "reference.png", mimeType: "image/png", data: png },
    ]);
    expect(accepted).toMatchObject({ accepted: true });
    await expect
      .poll(
        () => store.messages(session.id).filter((row) => row.role === "assistant"),
        { timeout: 10_000 },
      )
      .toMatchObject([{ sessionId: session.id, content: "OK" }]);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.path).toMatch(/\/messages$/);
    expect(requests[0]?.messages).toContainEqual({
      role: "user",
      content: expect.arrayContaining([
        { type: "text", text: expect.stringContaining("Inspect this image.") },
        expect.objectContaining({
          type: "image",
          source: { type: "base64", media_type: "image/png", data: png },
        }),
      ]),
    });
    expect(store.messages(other.id)).toEqual([]);
  } finally {
    await runtime?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
  }
});

it.each(["openai", "anthropic"] as const)("exposes and persists all Main levels for managed %s connections", async (protocol) => {
  const root = await tempDir(), config = serverConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const factory = new AgentFactory(config, store), runtime = new Runtime(config, store, factory);
  try {
    factory.modelSettingsStore.save({ protocol, baseUrl: "http://127.0.0.1:9", apiKey: "fixture-key", modelId: "unknown-fixture", expectedRevision: 0 });
    const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
    for (const level of levels) {
      const settings = await runtime.setMainThinkingLevel(level);
      expect(settings.availableThinkingLevels).toEqual(levels);
      expect(settings.effectiveThinkingLevel).toBe(level);
      expect((await loadSettings(config)).roles.main.thinkingLevel).toBe(level);
    }
  } finally { await runtime.close(); factory.modelSettingsStore.close(); store.close(); }
});

it.each(["openai", "anthropic"] as const)("preserves managed %s high levels and surfaces rejection without fallback", async (protocol) => {
  const requests: { path: string; body: Record<string, any>; auth: string | undefined }[] = [];
  let reject = false;
  const api = protocol === "openai" ? "openai-completions" : "anthropic-messages";
  const server = createServer(async (request, reply) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    requests.push({ path: request.url!, body: JSON.parse(Buffer.concat(chunks).toString()), auth: request.headers.authorization ?? request.headers["x-api-key"] as string | undefined });
    if (reject) { reply.writeHead(400, { "Content-Type": "application/json" }); reply.end(JSON.stringify({ error: { type: "invalid_request_error", message: "unsupported effort fixture" } })); return; }
    reply.writeHead(200, { "Content-Type": "text/event-stream" }); reply.end(response(api));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No server");
  const connection = { id: "high-managed", protocol, baseUrl: `http://127.0.0.1:${address.port}${protocol === "openai" ? "/v1" : ""}`, apiKey: "fixture-key", modelId: "unknown-fixture" };
  try {
    const runtime = await createManagedModelRuntime([connection]);
    const model = mainManagedModel({ ...runtime.getModel(managedProviderId(connection), connection.modelId)!, maxTokens: 100_000, contextWindow: 200_000 });
    const context = { messages: [{ role: "user" as const, content: "OK", timestamp: Date.now() }] };
    for (const reasoning of ["high", "xhigh", "max"] as const) {
      const result = await runtime.completeSimple(model, context, { reasoning, maxRetries: 0 });
      expect(result.stopReason).toBe("stop");
    }
    expect(requests).toHaveLength(3);
    expect(requests.every(({ body, path, auth }) => body.model === connection.modelId && path.includes(protocol === "openai" ? "/chat/completions" : "/messages") && !!auth?.includes("fixture-key"))).toBe(true);
    if (protocol === "openai") expect(requests.map(({ body }) => body.reasoning_effort)).toEqual(["high", "xhigh", "max"]);
    else {
      expect(requests.map(({ body }) => body.thinking.type)).toEqual(["enabled", "enabled", "enabled"]);
      expect(requests.map(({ body }) => body.thinking.budget_tokens)).toEqual([16384, 32768, 65536]);
      expect(requests.every(({ body }) => body.output_config === undefined)).toBe(true);
      await runtime.completeSimple({ ...model, maxTokens: 20_000 }, context, { reasoning: "max", maxRetries: 0 });
      expect(requests.at(-1)!.body.thinking.budget_tokens).toBe(18_976);
      await runtime.completeSimple({ ...model, contextWindow: 15_000 }, context, { reasoning: "max", maxRetries: 0 });
      const capped = requests.at(-1)!.body;
      expect(capped.max_tokens).toBeLessThan(15_000 - 4096);
      expect(capped.thinking.budget_tokens).toBe(capped.max_tokens - 1024);
    }
    reject = true;
    const before = requests.length;
    const failed = await runtime.completeSimple(model, context, { reasoning: "max", maxRetries: 0 });
    expect(failed.stopReason).toBe("error");
    expect(failed.errorMessage).toContain("unsupported effort fixture");
    expect(requests).toHaveLength(before + 1);
    expect(requests.at(-1)!.body.model).toBe(connection.modelId);
  } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
});

it.each(["openai", "anthropic"] as const)("publishes managed %s upstream rejection through Runtime without fallback", async (protocol) => {
  const requests: { path: string; body: Record<string, any> }[] = [];
  const server = createServer(async (request, reply) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    requests.push({ path: request.url!, body: JSON.parse(Buffer.concat(chunks).toString()) });
    reply.writeHead(400, { "Content-Type": "application/json" });
    reply.end(JSON.stringify({ error: { type: "invalid_request_error", message: "unsupported effort fixture" } }));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No server");
  const root = await tempDir(), config = serverConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const factory = new AgentFactory(config, store), runtime = new Runtime(config, store, factory);
  try {
    factory.modelSettingsStore.save({ protocol, baseUrl: `http://127.0.0.1:${address.port}${protocol === "openai" ? "/v1" : ""}`, apiKey: "fixture-key", modelId: "reject-fixture", expectedRevision: 0 });
    await runtime.setMainThinkingLevel("max");
    const session = store.sessions()[0]!;
    expect(await runtime.send(session.id, "Test rejection", [])).toMatchObject({ accepted: true });
    await expect.poll(() => store.messages(session.id).filter((message) => message.role === "system").map((message) => message.content), { timeout: 10_000 }).toEqual([expect.stringContaining("unsupported effort fixture")]);
    expect(store.messages(session.id).find((message) => message.replyActivity?.status === "failed")).toBeDefined();
    expect(requests).toHaveLength(1);
    expect(requests[0]!.body.model).toBe("reject-fixture");
    expect(requests[0]!.path).toContain(protocol === "openai" ? "/chat/completions" : "/messages");
    if (protocol === "openai") expect(requests[0]!.body.reasoning_effort).toBe("max");
    else expect(requests[0]!.body.thinking.type).toBe("enabled");
  } finally {
    await runtime.close(); factory.modelSettingsStore.close(); store.close();
    server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("uses adaptive effort for managed Anthropic without changing request mode", async () => {
  const connection = { id: "adaptive-managed", protocol: "anthropic" as const, baseUrl: "http://127.0.0.1:9", apiKey: "fixture-key", modelId: "adaptive-fixture" };
  const runtime = await createManagedModelRuntime([connection]);
  const model = mainManagedModel({ ...runtime.getModel(managedProviderId(connection), connection.modelId)!, compat: { forceAdaptiveThinking: true } });
  const bodies: Record<string, any>[] = [];
  for (const reasoning of ["high", "xhigh", "max"] as const) {
    const result = await runtime.completeSimple(model, { messages: [{ role: "user", content: "OK", timestamp: Date.now() }] }, {
      reasoning, maxRetries: 0, fetch: async (input, init) => {
        bodies.push(await new Request(input, init).json() as Record<string, any>);
        return new Response(response("anthropic-messages"), { headers: { "Content-Type": "text/event-stream" } });
      },
    });
    expect(result.stopReason).toBe("stop");
  }
  expect(bodies.map((body) => body.thinking.type)).toEqual(["adaptive", "adaptive", "adaptive"]);
  expect(bodies.map((body) => body.output_config.effort)).toEqual(["high", "xhigh", "max"]);
});

interface Payload {
  thinking?: { type: string; budget_tokens?: number };
  reasoning_effort?: string;
  reasoning?: { effort: string };
}
const event = (type: string, data: unknown) =>
  `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
function response(api: Protocol) {
  if (api === "anthropic-messages")
    return [
      event("message_start", {
        type: "message_start",
        message: {
          id: "msg-fixture",
          type: "message",
          role: "assistant",
          model: "thinking-fixture",
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      }),
      event("content_block_start", {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      }),
      event("content_block_delta", {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "OK" },
      }),
      event("content_block_stop", { type: "content_block_stop", index: 0 }),
      event("message_delta", {
        type: "message_delta",
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: { output_tokens: 1 },
      }),
      event("message_stop", { type: "message_stop" }),
    ].join("");
  if (api === "openai-completions")
    return `data: ${JSON.stringify({ id: "chat-fixture", object: "chat.completion.chunk", model: "thinking-fixture", choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
  return (
    event("response.output_item.added", {
      type: "response.output_item.added",
      output_index: 0,
      item: {
        id: "message-fixture",
        type: "message",
        role: "assistant",
        content: [],
      },
    }) +
    event("response.output_text.delta", {
      type: "response.output_text.delta",
      output_index: 0,
      content_index: 0,
      delta: "OK",
    }) +
    event("response.output_item.done", {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        id: "message-fixture",
        type: "message",
        status: "completed",
        role: "assistant",
        content: [{ type: "output_text", text: "OK", annotations: [] }],
      },
    }) +
    event("response.completed", {
      type: "response.completed",
      response: {
        id: "response-fixture",
        status: "completed",
        model: "thinking-fixture",
        output: [
          {
            id: "message-fixture",
            type: "message",
            status: "completed",
            role: "assistant",
            content: [{ type: "output_text", text: "OK", annotations: [] }],
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      },
    })
  );
}

for (const api of [
  "anthropic-messages",
  "openai-completions",
  "openai-responses",
] as const) {
  it.each(["main", "taskLead"] as const)(`passes shared %s thinking levels through real ${api} HTTP requests`, async (role) => {
    const requests: { path: string; payload: Payload }[] = [];
    const server = createServer(async (request, reply) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      requests.push({
        path: new URL(request.url!, "http://localhost").pathname,
        payload: JSON.parse(Buffer.concat(chunks).toString()),
      });
      reply.writeHead(200, { "Content-Type": "text/event-stream" });
      reply.end(response(api));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Expected HTTP listener");
    const root = await tempDir(),
      config = serverConfig(root, root, 4310),
      store = new Store(":memory:");
    await loadSettings(config);
    const models = await ModelRuntime.create({ refreshOnCreate: false });
    const provider = `thinking-${api}`;
    models.registerProvider(provider, {
      baseUrl: `http://127.0.0.1:${address.port}${api === "anthropic-messages" ? "" : "/v1"}`,
      apiKey: "offline-protocol-key",
      api,
      models: [
        {
          id: "thinking-fixture",
          name: "Thinking Fixture",
          api,
          reasoning: true,
          thinkingLevelMap: { off: "none" },
          input: ["text"],
          contextWindow: 200_000,
          maxTokens: 32_768,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      ],
    });
    const factory = new AgentFactory(config, store, createAgentSession, {
      models,
      provider,
      model: "thinking-fixture",
    });
    const task = role === "taskLead" ? store.insertTask(taskFixture(store)) : null;
    const session = store.createSession("Protocol session", task?.id);
    const actor = await factory.createActor({
      role,
      taskId: task?.id ?? null,
      sessionId: session.id,
      name: "Main",
      cwd: root,
      tools: [],
    });
    try {
      for (const level of ["low", "high", "off"] as const) {
        await (role === "main" ? saveMainThinkingLevel(config, level) : saveTaskLeadThinkingLevel(config, level));
        expect(await actor.run("Reply only OK.")).toBe("OK");
        expect(actor.sdk.thinkingLevel).toBe(level);
      }
      expect(requests).toHaveLength(3);
      const [low, high, off] = requests.map((request) => request.payload);
      const suffix =
        api === "anthropic-messages"
          ? "/messages"
          : api === "openai-completions"
            ? "/chat/completions"
            : "/responses";
      expect(requests.every((request) => request.path.endsWith(suffix))).toBe(
        true,
      );
      if (api === "anthropic-messages") {
        expect(low?.thinking?.type).toBe("enabled");
        expect(high?.thinking?.type).toBe("enabled");
        expect(low?.thinking?.budget_tokens).toBeGreaterThan(0);
        expect(high?.thinking?.budget_tokens).toBeGreaterThan(
          low!.thinking!.budget_tokens!,
        );
        expect(off?.thinking?.type).toBe("disabled");
      } else if (api === "openai-completions") {
        expect([
          low?.reasoning_effort,
          high?.reasoning_effort,
          off?.reasoning_effort,
        ]).toEqual(["low", "high", "none"]);
      } else {
        expect([
          low?.reasoning?.effort,
          high?.reasoning?.effort,
          off?.reasoning?.effort,
        ]).toEqual(["low", "high", "none"]);
      }
      expect(
        store
          .messages(session.id)
          .filter((message) => message.role === "assistant")
          .map((message) => message.content),
      ).toEqual(["OK", "OK", "OK"]);
    } finally {
      actor.dispose();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    }
  });
}

it.each([
  ["https://opencode.ai/v2/console/go", "anthropic"],
  ["https://opencode.ai/zen", "openai"],
] as const)("keeps native session routing for managed connection %s", async (baseUrl, protocol) => {
  const connection = { id: "native-managed", protocol, baseUrl, apiKey: "managed-routing-key", modelId: "thinking-fixture" };
  const runtime = await createManagedModelRuntime([connection]);
  const model = runtime.getModel(managedProviderId(connection), connection.modelId)!;
  let header: string | null = null;
  const result = await runtime.completeSimple(model, {
    messages: [{ role: "user", content: "Reply OK", timestamp: Date.now() }],
  }, {
    reasoning: "low", sessionId: "actual-managed-session",
    fetch: async (input, init) => {
      header = new Request(input, init).headers.get("x-opencode-session");
      return new Response(response(protocol === "anthropic" ? "anthropic-messages" : "openai-completions"), {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  });
  expect(header).toBe("actual-managed-session");
  expect(result.stopReason).toBe("stop");
});

it.each(["anthropic", "openai"] as const)("sends managed %s images and Thinking through the real SDK HTTP adapter", async (protocol) => {
  const requests: { path: string; body: Record<string, any> }[] = [];
  const api = protocol === "anthropic" ? "anthropic-messages" : "openai-completions";
  const server = createServer(async (request, reply) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    requests.push({ path: request.url!, body: JSON.parse(Buffer.concat(chunks).toString()) });
    reply.writeHead(200, { "Content-Type": "text/event-stream" }); reply.end(response(api));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No server");
  const connection = { id: "managed-http", protocol, baseUrl: `http://127.0.0.1:${address.port}${protocol === "openai" ? "/v1" : ""}`, apiKey: "managed-http-key", modelId: "thinking-fixture" };
  try {
    const runtime = await createManagedModelRuntime([connection]);
    const model = runtime.getModel(managedProviderId(connection), connection.modelId)!;
    const result = await runtime.completeSimple(model, { messages: [{ role: "user", timestamp: Date.now(), content: [
      { type: "text", text: "Describe this image" }, { type: "image", mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" },
    ] }] }, { reasoning: "low", maxRetries: 0 });
    expect(result.stopReason).toBe("stop"); expect(requests).toHaveLength(1);
    const request = requests[0]!;
    expect(new URL(request.path, "http://localhost").pathname).toMatch(protocol === "anthropic" ? /\/messages$/ : /\/chat\/completions$/);
    const content = request.body.messages.find((message: any) => message.role === "user").content;
    expect(content.some((part: any) => part.type === (protocol === "anthropic" ? "image" : "image_url"))).toBe(true);
    if (protocol === "anthropic") expect(request.body.thinking.type).toBe("enabled");
    else expect(request.body.reasoning_effort).toBe("low");
  } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
});


it.each(["adaptive", "budget"] as const)("TaskLead sends managed Anthropic %s and does not retry a rejected effort", async (mode) => {
  const requests: { path: string; body: Record<string, any> }[] = [];
  let reject = false;
  const server = createServer(async (request, reply) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    requests.push({ path: request.url!, body: JSON.parse(Buffer.concat(chunks).toString()) });
    if (reject) { reply.writeHead(400, { "Content-Type": "application/json" }); reply.end(JSON.stringify({ error: { type: "invalid_request_error", message: "unsupported effort fixture" } })); return; }
    reply.writeHead(200, { "Content-Type": "text/event-stream" }); reply.end(response("anthropic-messages"));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No listener");
  const root = await tempDir(), config = serverConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const factory = new AgentFactory(config, store);
  factory.modelSettingsStore.save({ protocol: "anthropic", baseUrl: `http://127.0.0.1:${address.port}`, apiKey: "fixture", modelId: "lead-fixture", expectedRevision: 0 });
  const prepared = await factory.resolveModel("taskLead", "taskLead");
  prepared.model = { ...prepared.model, maxTokens: 20000, contextWindow: 200000, ...(mode === "adaptive" ? { compat: { ...prepared.model.compat, forceAdaptiveThinking: true } } : {}) };
  const task = store.insertTask(taskFixture(store)), session = store.createSession("Lead", task.id);
  const actor = await factory.createActor({ preparedModel: prepared, role: "taskLead", taskId: task.id, sessionId: session.id, name: "Lead", cwd: root, tools: [] });
  try {
    await saveTaskLeadThinkingLevel(config, "max");
    expect(await actor.run("Reply OK")).toBe("OK");
    expect(requests).toHaveLength(1);
    expect(requests[0]!.body.model).toBe("lead-fixture");
    if (mode === "adaptive") {
      expect(requests[0]!.body.thinking.type).toBe("adaptive");
      expect(requests[0]!.body.output_config.effort).toBe("max");
    } else {
      expect(requests[0]!.body.thinking).toMatchObject({ type: "enabled", budget_tokens: 18976 });
    }
    reject = true;
    await expect(actor.run("Rejected request")).rejects.toThrow("unsupported effort fixture");
    expect(requests).toHaveLength(2);
    expect(requests[1]!.path).toBe(requests[0]!.path);
    expect(requests[1]!.body.model).toBe("lead-fixture");
    expect(requests[1]!.body.thinking).toEqual(requests[0]!.body.thinking);
    if (mode === "adaptive") expect(requests[1]!.body.output_config.effort).toBe("max");
  } finally {
    actor.dispose(); factory.modelSettingsStore.close(); store.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
