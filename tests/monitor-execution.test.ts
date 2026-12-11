import { expect, it } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  createAgentSession,
  ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { loadSettings } from "../src/server/config.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { Runtime } from "../src/server/runtime.js";
import { buildMonitorView } from "../src/server/monitor.js";
import { Store } from "../src/server/store.js";
import { taskFixture, tempDir, testConfig } from "./helpers.js";
import { waitFor } from "./fakes.js";
import type { TaskMonitorView } from "../src/shared/contracts.js";

type ProviderCall = { toolResult: boolean; usage: Record<string, number> };
function response(
  usage: Record<string, number>,
  body: "tool" | "text",
  text = "Done",
) {
  const event = (name: string, data: unknown) =>
    `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  return [
    event("message_start", {
      type: "message_start",
      message: {
        id: `message-${Math.random()}`,
        type: "message",
        role: "assistant",
        model: "fixture",
        content: [],
        stop_reason: null,
        usage: { output_tokens: 0, ...usage },
      },
    }),
    event("content_block_start", {
      type: "content_block_start",
      index: 0,
      content_block:
        body === "tool"
          ? {
              type: "tool_use",
              id: "call-1",
              name: "bash",
              input: {},
            }
          : { type: "text", text: "" },
    }),
    event("content_block_delta", {
      type: "content_block_delta",
      index: 0,
      delta:
        body === "tool"
          ? {
              type: "input_json_delta",
              partial_json: JSON.stringify({
                command: `node -e "console.log('tool-ok')"`,
              }),
            }
          : { type: "text_delta", text },
    }),
    event("content_block_stop", {
      type: "content_block_stop",
      index: 0,
    }),
    event("message_delta", {
      type: "message_delta",
      delta: {
        stop_reason: body === "tool" ? "tool_use" : "end_turn",
        stop_sequence: null,
      },
      usage: { output_tokens: body === "tool" ? 20 : 5 },
    }),
    event("message_stop", { type: "message_stop" }),
  ].join("");
}

async function fixture(options: { delaySecond?: number } = {}) {
  const calls: ProviderCall[] = [];
  let secondCall!: () => void;
  const secondArrived = new Promise<void>((resolve) => {
    secondCall = resolve;
  });
  const provider = createServer(async (request, reply) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const messages = JSON.parse(body).messages as {
      content: unknown;
    }[];
    const last = messages.at(-1)?.content;
    const toolResult = Array.isArray(last)
      ? last.some(
          (part: { type?: string }) => part.type === "tool_result",
        )
      : false;
    const usage: Record<string, number> = toolResult
      ? { input_tokens: 50, cache_read_input_tokens: 30, output_tokens: 0 }
      : {
          input_tokens: 100,
          cache_read_input_tokens: 200,
          cache_creation_input_tokens: 10,
          output_tokens: 0,
        };
    calls.push({ toolResult, usage });
    if (toolResult) {
      secondCall();
      if (options.delaySecond)
        await new Promise((resolve) => setTimeout(resolve, options.delaySecond));
    }
    if (reply.destroyed) return;
    reply.writeHead(200, { "Content-Type": "text/event-stream" });
    reply.end(response(usage, toolResult ? "text" : "tool"));
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const address = provider.address();
  if (!address || typeof address === "string")
    throw new Error("Missing provider address");
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("native-tools", {
    baseUrl: `http://127.0.0.1:${address.port}`,
    apiKey: "offline",
    api: "anthropic-messages",
    models: [
      {
        id: "fixture",
        name: "Monitor fixture",
        reasoning: false,
        input: ["text"],
        contextWindow: 32000,
        maxTokens: 1000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
  });
  const store = new Store(":memory:"),
    factory = new AgentFactory(config, store, createAgentSession, {
      models,
      provider: "native-tools",
      model: "fixture",
    }),
    runtime = new Runtime(config, store, factory),
    app = await buildServer(config, store, {
      logger: false,
      snapshot: () => runtime.snapshot(),
    });
  registerRuntimeRoutes(app, runtime);
  return {
    config,
    store,
    factory,
    runtime,
    app,
    calls,
    secondArrived,
    request: (path: string) =>
      app.inject({
        method: "GET",
        url: path,
        headers: { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" },
      }),
    close: async () => {
      await app.close();
      await runtime.close();
      const closed = once(provider, "close");
      provider.closeAllConnections();
      provider.close();
      await closed;
      store.close();
    },
  };
}

async function task(f: Awaited<ReturnType<typeof fixture>>, name = "Monitor") {
  const value = f.store.insertTask(
    taskFixture(f.store, { title: name, status: "running" }),
  );
  const session = f.store.createSession(value.title, value.id);
  return { task: value, session };
}
async function actor(
  f: Awaited<ReturnType<typeof fixture>>,
  taskId: string,
  sessionId: string,
) {
  return f.factory.createActor({
    role: "taskLead",
    taskId,
    sessionId,
    name: "TaskLead",
    cwd: f.config.project,
    tools: [],
    persistConversation: true,
  });
}

it("persists real SDK-reported usage, exposes it before the task completes, and reconciles tool-assisted calls", async () => {
  const f = await fixture({ delaySecond: 300 });
  try {
    const { task: value, session } = await task(f),
      lead = await actor(f, value.id, session.id);
    const running = lead.run("monitor fixture");
    await f.secondArrived;
    await waitFor(
      () => (f.store.monitorSnapshot(lead.record.id)?.sources ?? 0) >= 1,
      10_000,
    );
    const response = await f.request(`/api/projects/P-000000000001/tasks/${value.id}/monitor`);
    expect(response.statusCode).toBe(200);
    const mid = response.json() as TaskMonitorView;
    expect(mid.usage?.inputTotal).toBeGreaterThan(0);
    expect(mid.state).toBe("recorded");
    expect(mid.executions[0]?.id).toBe(lead.record.id);
    expect(f.store.task(value.id).status).toBe("running");
    await running;
    lead.dispose();
    expect(f.store.listTasks()).toHaveLength(1);
    expect(f.store.executions(value.id)).toHaveLength(1);
    const final = buildFinal(f, value.id);
    expect(final.usage).toMatchObject({
      input: 150,
      cacheRead: 230,
      cacheWrite: 10,
      output: 25,
      inputTotal: 390,
      total: 415,
    });
    expect(final.executions[0]?.usage?.reasoning).toBeNull();
    expect(final.executions[0]?.context).not.toBeNull();
    expect(f.calls).toHaveLength(2);
    expect(f.store.task(value.id)).toMatchObject({
      status: "running",
      phase: "等待执行",
    });
  } finally {
    await f.close();
  }
});

function buildFinal(f: Awaited<ReturnType<typeof fixture>>, taskId: string) {
  const task = f.store.task(taskId);
  const delivery = {
    files: [],
    filesComplete: true,
    filesNote: null,
    checks: [],
    currentSha: null,
    goalRevision: task.goalRevision,
    result: null,
    status: task.status,
  };
  return buildMonitorView(f.store, task, delivery);
}

it("keeps an old execution's checkpoint and only accumulates new usage after reopening the saved session", async () => {
  const f = await fixture();
  try {
    const { task: value, session } = await task(f, "Resume");
    const first = await actor(f, value.id, session.id);
    await first.run("first");
    first.dispose();
    const old = f.store.monitorSnapshot(first.record.id)!;
    const saved = f.store.session(session.id).sdkSessionFile;
    expect(saved).toBeTruthy();
    const before = f.store.eventList(value.id).length;

    const second = await actor(f, value.id, session.id);
    expect(second.record.id).not.toBe(first.record.id);
    await second.run("second");
    second.dispose();

    expect(f.store.monitorSnapshot(first.record.id)).toEqual(old);
    expect(f.store.monitorSnapshot(second.record.id)).toMatchObject({
      input: 150,
      cacheRead: 230,
      cacheWrite: 10,
      output: 25,
      sources: 2,
    });
    expect(f.store.eventList(value.id).length).toBeGreaterThan(before);
    const view = buildFinal(f, value.id);
    expect(view.executions).toHaveLength(2);
    expect(view.usage?.inputTotal).toBe(780);
    expect(view.usage?.total).toBe(830);
    expect(view.executions.map((row) => row.usage?.total)).toEqual([415, 415]);
  } finally {
    await f.close();
  }
});
