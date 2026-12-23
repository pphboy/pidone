import { expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Runtime } from "../src/server/runtime.js";
import { AgentFactory, executionModelReference } from "../src/server/agents.js";
import { createManagedModelRuntime } from "../src/server/model-runtime.js";
import { projectModelUsage } from "../src/server/model-usage.js";
import { loadSettings } from "../src/server/config.js";
import { exists } from "../src/server/engineering.js";
import { Store } from "../src/server/store.js";
import { managedExecutionModel } from "../src/server/model-settings.js";
import { resolveExecutionTeam } from "../src/server/execution-presets.js";
import type { ExecutionTeam } from "../src/shared/execution-presets.js";
import { attachFixtureRuntime, buildFixtureServer, fixtureApi } from "./project-server.js";
import { tempDir, testConfig, taskFixture, gitProject, reviewedProposalFixture } from "./helpers.js";
import { waitFor } from "./fakes.js";
import { anthropicInterruptedText, anthropicTextResponse, anthropicToolResponse } from "./model-http.js";

async function provider(hold = false, holdSecond = false, responseText: string | ((index: number) => string | 400 | 429) = "OK") {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let releaseSecond!: () => void;
  const second = new Promise<void>((resolve) => { releaseSecond = resolve; });
  const requests: { key: string | undefined; body: Record<string, unknown> }[] = [];
  const server = createServer(async (request, reply) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    requests.push({ key: request.headers["x-api-key"] as string | undefined, body: JSON.parse(Buffer.concat(chunks).toString()) });
    const index = requests.length - 1;
    if (hold && index === 0) await gate;
    if (holdSecond && index === 1) await second;
    if (reply.destroyed) return;
    const body = typeof responseText === "function" ? responseText(index) : anthropicTextResponse(responseText);
    if (typeof body === "number") { reply.writeHead(body).end(body === 429 ? "rate limit exceeded" : "fixture failure"); return; }
    reply.writeHead(200, { "Content-Type": "text/event-stream" }); reply.end(body);
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No HTTP provider");
  return { requests, release, releaseSecond, baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => { release(); releaseSecond(); server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); } };
}
async function workbench(globalFile?: string, project?: string) {
  const root = project ?? await tempDir(), config = testConfig(root, root, 4310);
  if (globalFile) config.globalModelSettingsFile = globalFile;
  await loadSettings(config);
  const store = new Store(":memory:"), runtime = new Runtime(config, store);
  return { config, store, runtime, close: async () => { await runtime.close(); store.close(); } };
}
const model = { protocol: "anthropic" as const, modelId: "fixture-a", apiKey: "runtime-original-test-key" };
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

it("preserves public Main text across Chat, completion events and stored results", async () => {
  const p = await provider(false, false, `before ${model.apiKey} after`), f = await workbench();
  try {
    f.runtime.factory.modelSettingsStore.save({ ...model, baseUrl: p.baseUrl, expectedRevision: 0 });
    const id = f.store.sessions()[0]!.id;
    const live: unknown[] = [];
    f.store.onEvent(event => {
      if (event.kind === "agent" && event.sessionId === id) live.push(event.data.execution);
    });
    await f.runtime.send(id, "Check the public completion");
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    const expected = `before ${model.apiKey} after`;
    expect(f.store.messages(id).at(-1)?.content).toBe(expected);
    expect(live.at(-1)).toMatchObject({ sessionId: id, status: "completed", result: expected });
    expect(f.store.raw.prepare("SELECT result FROM executions WHERE sessionId=?").get(id)).toEqual({ result: expected });
    const event = f.store.raw.prepare("SELECT data FROM events WHERE sessionId=? AND kind='agent' ORDER BY seq DESC LIMIT 1").get(id) as { data: string };
    expect(JSON.parse(event.data).execution.result).toBe(expected);
  } finally { await f.close(); await p.close(); }
});

async function configureModel(f: Awaited<ReturnType<typeof workbench>>, source: string, baseUrl: string,
  protocol: "anthropic" | "openai" = "anthropic") {
  if (source === "global") {
    f.runtime.factory.modelSettingsStore.save({ ...model, protocol, baseUrl, expectedRevision: 0 });
    return;
  }
  const models = await createManagedModelRuntime([{ ...model, protocol, id: "legacy", baseUrl }]);
  f.runtime.factory.models = async () => models;
  await mkdir(f.config.piDir, { recursive: true });
  await writeFile(join(f.config.piDir, "settings.json"),
    JSON.stringify({ defaultProvider: "pidone-legacy", defaultModel: model.modelId }));
}

it.each(["global", "legacy"])("protects %s credentials when session setup or an SDK prompt throws", async source => {
  const f = await workbench();
  const factory = f.runtime.factory;
  const input = { role: "main" as const, name: "Main", taskId: null, sessionId: f.store.sessions()[0]!.id, cwd: f.config.project, tools: [] };
  try {
    await configureModel(f, source, "http://127.0.0.1:9");
    const failure = new Error("provider failed with " + model.apiKey);
    const broken = new AgentFactory(f.config, f.store, async () => { throw failure; });
    try {
      const preparedModel = await factory.resolveModel("main");
      await expect(broken.createActor({ ...input, preparedModel })).rejects.toMatchObject({ message: "provider failed with [REDACTED]" });
    } finally { broken.modelSettingsStore.close(); }
    const actor = await factory.createActor(input);
    try {
      const nested = new Error("upstream refused request", { cause: { headers: { authorization: model.apiKey } } });
      const prompt = vi.spyOn(actor.sdk, "prompt");
      prompt.mockRejectedValueOnce(failure).mockRejectedValueOnce(nested);
      await expect(actor.run("hello")).rejects.toMatchObject({ message: "provider failed with [REDACTED]" });
      const failed = actor.run("again");
      await expect(failed).rejects.toMatchObject({ code: "MODEL_FAILED", message: nested.message });
      await expect(failed).rejects.not.toHaveProperty("cause");
      expect(JSON.stringify(f.store.eventList())).not.toContain(model.apiKey);
    } finally { actor.dispose(); }
  } finally { await f.close(); }
});

it.each([
  ["global", "anthropic"],
  ["legacy", "anthropic"],
  ["legacy", "openai"],
] as const)("protects %s %s HTTP 401 feedback in Chat and events", async (source, protocol) => {
  const f = await workbench();
  const server = createServer((request, reply) => {
    request.resume();
    reply.writeHead(401, { "content-type": "application/json" });
    reply.end(JSON.stringify({ error: { type: "authentication_error", message: "denied " + model.apiKey } }));
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("No HTTP provider");
    await configureModel(f, source, `http://127.0.0.1:${address.port}`, protocol);
    const id = f.store.sessions()[0]!.id;
    await f.runtime.send(id, "hello");
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    const messages = f.store.messages(id);
    expect(messages.find(m => m.role === "system")?.content).toContain("denied [REDACTED]");
    expect(JSON.stringify([messages, f.store.eventList()])).not.toContain(model.apiKey);
  } finally {
    await f.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it.each(["next prompt", "tool continuation"])("protects the actual legacy key on the %s even if it changes in flight", async mode => {
  const f = await workbench();
  const replacement = "runtime-replacement-test-key";
  const server = createServer(request => request.resume());
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("No HTTP provider");
    await configureModel(f, "legacy", `http://127.0.0.1:${address.port}`);
    const models = await f.runtime.factory.models();
    const id = f.store.sessions()[0]!.id;
    f.store.renameSession(id, "Credential test");
    const received = once(server, "request");
    await f.runtime.send(id, "first");
    const [first, ok] = await received;
    expect(first.headers["x-api-key"]).toBe(model.apiKey);
    const actor = f.runtime.mainLayer.agents.get(id)?.actor;
    expect(actor).toBeDefined();

    const next = once(server, "request");
    ok.writeHead(200, { "content-type": "text/event-stream" });
    if (mode === "next prompt") {
      ok.end(anthropicTextResponse("OK"));
      await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
      await models.setRuntimeApiKey("pidone-legacy", replacement);
      await f.runtime.send(id, "second");
    } else {
      await models.setRuntimeApiKey("pidone-legacy", replacement);
      ok.end(anthropicToolResponse("list_tasks", {}));
    }
    const [second, denied] = await next;
    expect(f.runtime.mainLayer.agents.get(id)?.actor).toBe(actor);
    expect(second.headers["x-api-key"]).toBe(replacement);
    await models.setRuntimeApiKey("pidone-legacy", "runtime-next-test-key");
    denied.writeHead(401, { "content-type": "application/json" });
    denied.end(JSON.stringify({ error: { type: "authentication_error", message: "denied " + replacement } }));
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    const messages = f.store.messages(id);
    expect(messages.find(m => m.role === "system")?.content).toContain("denied [REDACTED]");
    expect(JSON.stringify([messages, f.store.eventList()])).not.toContain(replacement);
  } finally {
    server.closeAllConnections();
    await f.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it("withholds SDK error details when the legacy credential is unavailable", async () => {
  const f = await workbench();
  try {
    await configureModel(f, "legacy", "http://127.0.0.1:9");
    const models = await f.runtime.factory.models();
    vi.spyOn(models, "getAuth").mockRejectedValue(new Error("unavailable " + model.apiKey));
    const id = f.store.sessions()[0]!.id;
    await f.runtime.send(id, "hello");
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    const messages = f.store.messages(id);
    expect(messages.find(m => m.role === "system")?.content).toContain("模型调用失败");
    expect(JSON.stringify([messages, f.store.eventList()])).not.toContain(model.apiKey);
  } finally { await f.close(); }
});

it.each([
  { autoCompact: true, recovery: "partial A", outcome: "completed" },
  { autoCompact: false, recovery: "partial A", outcome: "failed" },
  { autoCompact: true, recovery: "", outcome: "completed" },
  { autoCompact: true, recovery: 400, outcome: "completed" },
  { autoCompact: true, recovery: 400, outcome: "failed" },
  { autoCompact: false, recovery: 400, outcome: "completed" },
  { autoCompact: false, recovery: 400, outcome: "failed" },
] as const)("settles a truncated Main reply before its queued input ($autoCompact, $recovery, $outcome)", async ({ autoCompact, recovery, outcome }) => {
  const p = await provider(false, true, index => {
    if (index === 0) return anthropicToolResponse("read", {}, "max_tokens");
    if (index === 1) return recovery === 400 ? 400 : anthropicTextResponse(recovery, "max_tokens");
    return index === 2 && outcome === "completed" ? anthropicTextResponse("answer B") : 400;
  });
  const f = await workbench();
  try {
    const settings = f.runtime.factory.modelSettingsStore;
    settings.save({ ...model, baseUrl: p.baseUrl, expectedRevision: 0 });
    settings.assign({ expectedRevision: 1, context: { autoCompact } });
    const id = f.store.sessions()[0]!.id;
    f.store.renameSession(id, "Truncation recovery test");
    await f.runtime.send(id, "original-A");
    await waitFor(() => p.requests.length === 2);
    await f.runtime.send(id, "addition-B");
    await waitFor(() => f.runtime.mainLayer.agents.get(id)?.actor?.sdk.pendingMessageCount === 1);
    p.releaseSecond();
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    expect(p.requests).toHaveLength(3);
    expect(JSON.stringify(p.requests.map(r => r.body.messages)).match(/addition-B/g)).toHaveLength(1);
    const rows = f.store.messages(id);
    const users = rows.filter(row => row.role === "user");
    expect(users.map(row => row.content)).toEqual(["original-A", "addition-B"]);
    const replies = rows.filter(row => row.role === "assistant");
    expect(replies.map(row => [row.anchorUserMessageId, row.content, row.replyActivity?.status])).toEqual([
      [users[0]!.id, recovery === 400 ? "" : recovery, "failed"],
      [users[1]!.id, outcome === "completed" ? "answer B" : "", outcome],
    ]);
    const firstEvents = replies[0]?.replyActivity?.events;
    expect(firstEvents?.at(-1)).toEqual({ kind: "failed", reason: recovery === 400 ? "recovery_error" : "length" });
    expect(firstEvents?.filter(event => event.kind === "tool_error")).toHaveLength(1);
    expect(replies[1]?.replyActivity?.events.map(event => event.kind))
      .toEqual(outcome === "completed" ? ["started", "text", "completed"] : ["started", "failed"]);
    expect(replies[0]?.replyActivity?.id).not.toBe(replies[1]?.replyActivity?.id);
    expect(replies[1]?.replyActivity?.events.at(-1)?.reason).toBeUndefined();
  } finally { p.releaseSecond(); await f.close(); await p.close(); }
});

async function queueDuringFirstAttempt(f: Awaited<ReturnType<typeof workbench>>, p: Awaited<ReturnType<typeof provider>>) {
  f.runtime.factory.modelSettingsStore.save({ ...model, baseUrl: p.baseUrl, expectedRevision: 0 });
  const id = f.store.sessions()[0]!.id;
  f.store.renameSession(id, "Queued reply test");
  await f.runtime.send(id, "original-A");
  await waitFor(() => p.requests.length === 1);
  await f.runtime.send(id, "addition-B");
  await waitFor(() => f.runtime.mainLayer.agents.get(id)?.actor?.sdk.pendingMessageCount === 1);
  const sdk = f.runtime.mainLayer.agents.get(id)!.actor!.sdk;
  sdk.settingsManager.applyOverrides({ retry: { enabled: true, maxRetries: 1, baseDelayMs: 10 } });
  p.release();
  return id;
}

it.each(["tool", "retry", "truncated tool", "partial retry"] as const)("keeps an intermediate %s in the combined reply when a supplement is queued", async mode => {
  const read = anthropicToolResponse("read", { path: "probe.txt" });
  const attempts = {
    tool: [read],
    retry: [429],
    "truncated tool": [anthropicToolResponse("read", {}, "max_tokens"), read],
    "partial retry": [anthropicInterruptedText("partial A")],
  } as const;
  const responses = attempts[mode];
  const p = await provider(true, false, index => responses[index] ?? anthropicTextResponse("combined"));
  const f = await workbench();
  const terminals: string[] = [];
  f.store.onReplyActivity(event => {
    if (event.status !== "running") terminals.push(event.status);
  });
  try {
    const usesTool = mode === "tool" || mode === "truncated tool";
    if (usesTool) await writeFile(join(f.config.project, "probe.txt"), "tool evidence");
    const id = await queueDuringFirstAttempt(f, p);
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    expect(p.requests).toHaveLength(responses.length + 1);
    const body = JSON.stringify(p.requests.at(-1)!.body.messages);
    expect(body).toContain("original-A");
    expect(body.match(/addition-B/g)).toHaveLength(1);
    if (usesTool) expect(body).toContain("tool evidence");
    expect(terminals).toEqual(["completed"]);
    const rows = f.store.messages(id);
    const users = rows.filter(row => row.role === "user");
    const replies = rows.filter(row => row.role === "assistant");
    const combined = [users[1]!.id, "combined", "completed"];
    expect(replies.map(row => [row.anchorUserMessageId, row.content, row.replyActivity?.status])).toEqual(
      mode === "partial retry" ? [[users[0]!.id, "partial A", undefined], combined] : [combined],
    );
    const events = replies.at(-1)!.replyActivity!.events.map(event => event.kind);
    expect(events.filter(kind => kind === "started")).toHaveLength(1);
    if (usesTool) expect(events.filter(kind => kind === "tool_end")).toHaveLength(1);
    if (mode === "truncated tool") expect(events.filter(kind => kind === "tool_error")).toHaveLength(1);
  } finally { p.release(); await f.close(); await p.close(); }
});

it.each(["failed", "paused"] as const)("settles a partial retry under the queued input when %s", async status => {
  const p = await provider(true, true, index => index === 0 ? anthropicInterruptedText("partial A") : 400);
  const f = await workbench();
  try {
    const id = await queueDuringFirstAttempt(f, p);
    await waitFor(() => p.requests.length === 2);
    const users = f.store.messages(id).filter(row => row.role === "user");
    const active = f.store.currentReplyActivities().find(row => row.sessionId === id);
    expect(active?.segment?.anchorUserMessageId).toBe(users[1]!.id);
    if (status === "paused") await f.runtime.stopSession(id);
    p.releaseSecond();
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    expect(p.requests).toHaveLength(2);
    const replies = f.store.messages(id).filter(row => row.role === "assistant");
    expect(replies.map(row => [row.anchorUserMessageId, row.content, row.replyActivity?.status])).toEqual([
      [users[0]!.id, "partial A", undefined], [users[1]!.id, "", status],
    ]);
    expect(replies[1]?.replyActivity?.id).toBe(active!.id);
  } finally { p.release(); p.releaseSecond(); await f.close(); await p.close(); }
});

it("batches ready Main additions at SDK input boundaries", async () => {
  const p = await provider(true, true), f = await workbench();
  try {
    f.runtime.factory.modelSettingsStore.save({ ...model, baseUrl: p.baseUrl, expectedRevision: 0 });
    const id = f.store.sessions()[0]!.id;
    f.store.renameSession(id, "Input batching test");
    await f.runtime.send(id, "original-A");
    await waitFor(() => p.requests.length === 1, 15_000);
    await f.runtime.send(id, "addition-B", [{ name: "sample.png", mimeType: "image/png", data: png }]);
    await f.runtime.send(id, "addition-B", [{ name: "notes.txt", mimeType: "text/plain", data: Buffer.from("material C").toString("base64") }]);
    const queued = () => f.runtime.mainLayer.agents.get(id)?.actor?.sdk.pendingMessageCount;
    await waitFor(() => p.requests.length === 1 && queued() === 2, 15_000);
    p.release();
    await waitFor(() => p.requests.length === 2, 15_000);
    const body = JSON.stringify(p.requests[1]!.body.messages);
    expect(body).toContain("original-A");
    expect(body.match(/addition-B/g)).toHaveLength(2);
    expect(body.indexOf('"type":"image"')).toBeGreaterThan(body.indexOf("addition-B"));
    expect(body.indexOf('"type":"image"')).toBeLessThan(body.lastIndexOf("addition-B"));
    expect(body.indexOf("notes.txt")).toBeGreaterThan(body.lastIndexOf("addition-B"));
    await f.runtime.send(id, "late-D");
    await waitFor(() => queued() === 1);
    p.releaseSecond();
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id), 15_000);
    expect(p.requests).toHaveLength(3);
    expect(body).not.toContain("late-D");
    expect(JSON.stringify(p.requests[2]!.body.messages)).toContain("late-D");
    const rows = f.store.messages(id), users = rows.filter(row => row.role === "user");
    expect(rows.filter(row => row.role === "assistant").map(row => row.anchorUserMessageId))
      .toEqual([users[0]!.id, users[2]!.id, users[3]!.id]);
  } finally { p.release(); p.releaseSecond(); await f.close(); await p.close(); }
});

it("hands off accepted Main inputs in order when the Actor is still initializing", async () => {
  const p = await provider(), f = await workbench();
  let initialize!: () => void;
  const initializing = new Promise<void>(resolve => { initialize = resolve; });
  const create = f.runtime.factory.createActor.bind(f.runtime.factory);
  f.runtime.factory.createActor = async input => { await initializing; return create(input); };
  try {
    f.runtime.factory.modelSettingsStore.save({ ...model, baseUrl: p.baseUrl, expectedRevision: 0 });
    const id = f.store.sessions()[0]!.id;
    f.store.renameSession(id, "Initializing input handoff test");
    for (const text of ["init-A", "init-B", "init-C"]) await f.runtime.send(id, text);
    initialize();
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id), 15_000);
    const body = JSON.stringify(p.requests.at(-1)?.body.messages);
    for (const text of ["init-A", "init-B", "init-C"]) expect(body.split(text)).toHaveLength(2);
    expect(body.indexOf("init-B")).toBeGreaterThan(body.indexOf("init-A"));
    expect(body.indexOf("init-C")).toBeGreaterThan(body.indexOf("init-B"));
  } finally { initialize(); await f.close(); await p.close(); }
});

it.each(["finish", "stop"])("hands off exactly once when A reaches %s while an input extension is preparing B", async boundary => {
  const p = await provider(true), f = await workbench();
  const pkg = join(f.config.dataDir, "input-extension");
  const entered = join(pkg, "entered"), release = join(pkg, "release");
  try {
    await mkdir(pkg);
    await writeFile(join(pkg, "package.json"), JSON.stringify({ name: "input-test", pi: { extensions: ["input.ts"] } }));
    await writeFile(join(pkg, "input.ts"), `
      import { existsSync, writeFileSync } from "node:fs";
      export default pi => pi.on("input", async event => {
        if (event.text !== "slow-B") return;
        writeFileSync(${JSON.stringify(entered)}, "");
        while (!existsSync(${JSON.stringify(release)})) await new Promise(r => setTimeout(r, 5));
        return { action: "transform", text: "prepared-B" };
      });`);
    const settings = await loadSettings(f.config);
    settings.roles.main.packages = [pkg];
    await writeFile(f.config.settingsFile, JSON.stringify(settings));
    f.runtime.factory.modelSettingsStore.save({ ...model, baseUrl: p.baseUrl, expectedRevision: 0 });
    const id = f.store.sessions()[0]!.id;
    f.store.renameSession(id, "Input handoff test");
    await f.runtime.send(id, "slow-A");
    await waitFor(() => p.requests.length === 1);
    await f.runtime.send(id, "slow-B");
    await waitFor(() => existsSync(entered));
    if (boundary === "stop") {
      await f.runtime.send(id, "queued-C");
      await f.runtime.stopSession(id);
    }
    p.release();
    await waitFor(() => f.runtime.mainLayer.agents.get(id)?.actor?.sdk.isIdle === true);
    await writeFile(release, "");
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    if (boundary === "stop") {
      expect(p.requests).toHaveLength(1);
      await f.runtime.send(id, "next-D");
      await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    }
    expect(p.requests).toHaveLength(2);
    expect(JSON.stringify(p.requests[1]!.body.messages).match(/prepared-B|queued-C|next-D/g))
      .toEqual(boundary === "stop" ? ["prepared-B", "queued-C", "next-D"] : ["prepared-B"]);
    const rows = f.store.messages(id);
    const lastInput = boundary === "stop" ? "next-D" : "slow-B";
    expect(rows.at(-1)?.anchorUserMessageId).toBe(rows.find(row => row.content === lastInput)?.id);
  } finally { await writeFile(release, ""); p.release(); await f.close(); await p.close(); }
});

it("keeps stopped additions for the next ordinary Main input in acceptance order", async () => {
  const p = await provider(true), f = await workbench();
  try {
    f.runtime.factory.modelSettingsStore.save({ ...model, baseUrl: p.baseUrl, expectedRevision: 0 });
    const id = f.store.sessions()[0]!.id;
    await f.runtime.send(id, "stop-A");
    await waitFor(() => p.requests.length === 1);
    await f.runtime.send(id, "stop-B", [{ name: "held.png", mimeType: "image/png", data: png }]);
    await f.runtime.send(id, "stop-C");
    await waitFor(() => f.runtime.mainLayer.agents.get(id)?.actor?.sdk.pendingMessageCount === 2);
    await f.runtime.stopSession(id);
    p.release();
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    expect(p.requests).toHaveLength(1);
    // A background fact can run normally without consuming paused user inputs.
    f.runtime.proposal(id, { title: "proposal", goal: "goal", criteria: ["criterion"] });
    await f.runtime.confirm(id, f.store.session(id).pendingProposal!.id, "reject");
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    expect(JSON.stringify(p.requests[1]!.body.messages)).not.toMatch(/stop-[BC]/);
    await f.runtime.send(id, "stop-D");
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(id));
    const body = JSON.stringify(p.requests.at(-1)!.body.messages);
    expect(body.match(/stop-[BCD]/g)).toEqual(["stop-B", "stop-C", "stop-D"]);
    expect(body.indexOf('"type":"image"')).toBeGreaterThan(body.indexOf("stop-B"));
    expect(body.indexOf('"type":"image"')).toBeLessThan(body.indexOf("stop-C"));
    const rows = f.store.messages(id);
    expect(rows.at(-1)?.anchorUserMessageId).toBe(rows.find(row => row.content === "stop-D")?.id);
  } finally { p.release(); await f.close(); await p.close(); }
});

it("rejects missing configuration before persisting messages, files, or agents, and keeps history readable", async () => {
  const f = await workbench();
  try {
    const main = f.store.sessions()[0]!;
    await expect(f.runtime.send(main.id, "unsent", [{ name: "image.png", mimeType: "image/png", data: png }]))
      .rejects.toMatchObject({ code: "MODEL_CONFIGURATION_REQUIRED", message: expect.stringContaining("Main：") });
    expect(f.store.messages(main.id)).toEqual([]); expect(f.store.executions()).toEqual([]); expect(f.store.listTasks()).toEqual([]);
    expect(await exists(join(f.config.dataDir, "attachments"))).toBe(false);
    expect(f.runtime.snapshot().sessions).toHaveLength(1);
  } finally { await f.close(); }
});
it.each([
  ["taskLead", "TaskLead"],
  ["worker", "Worker"],
] as const)("identifies missing %s configuration and keeps the pending goal", async (role, label) => {
  const f = await workbench(undefined, await gitProject());
  try {
    const settings = await loadSettings(f.config);
    settings.roles.main = { ...settings.roles.main, provider: "pidone-legacy", model: "fixture-a" };
    settings.roles.taskLead = { ...settings.roles.taskLead, provider: "pidone-legacy", model: "fixture-a" };
    settings.roles.worker = { ...settings.roles.worker, provider: "pidone-legacy", model: "fixture-a" };
    settings.roles[role].model = "missing";
    await writeFile(f.config.settingsFile, JSON.stringify(settings));
    const registry = await createManagedModelRuntime([{ ...model, id: "legacy", baseUrl: "http://127.0.0.1:9" }]);
    f.runtime.factory.models = () => Promise.resolve(registry);
    const main = f.store.sessions()[0]!;
    await reviewedProposalFixture(f.runtime, main.id, { title: "Goal", goal: "Build it", criteria: ["Works"] });
    const pending = f.store.session(main.id).pendingProposal!;
    const messages = f.store.messages(main.id);
    await expect(f.runtime.confirm(main.id, pending.id)).rejects.toMatchObject({
      code: "MODEL_CONFIGURATION_REQUIRED",
      message: expect.stringContaining(`${label}：`),
    });
    expect(f.store.session(main.id).pendingProposal?.id).toBe(pending.id);
    expect(f.store.messages(main.id)).toEqual(messages); expect(f.store.listTasks()).toEqual([]);
  } finally { await f.close(); }
});
it("rejects a deleted preset model at handoff and accepts a replacement for the same proposal", async () => {
  const f = await workbench(undefined, await gitProject());
  const settings = f.runtime.factory.modelSettingsStore;
  const app = await buildFixtureServer(f.config, f.store, { logger: false });
  attachFixtureRuntime(app, f.runtime);
  vi.spyOn(f.runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
  try {
    settings.save({ ...model, baseUrl: "http://127.0.0.1:9", expectedRevision: 0 });
    settings.save({ ...model, baseUrl: "http://127.0.0.1:10", expectedRevision: 1 });
    const [replacement, removed] = settings.read().models;
    const oldRef = managedExecutionModel(removed!);
    const preset = settings.saveExecutionPreset({ name: "Old selection", models: { taskLead: oldRef, worker: oldRef } });
    settings.delete({ id: removed!.id, expectedRevision: 2 });
    const initial = await resolveExecutionTeam(f.runtime.factory);
    const stale = { taskLead: { ...initial.taskLead, model: preset.models.taskLead }, worker: { ...initial.worker, model: preset.models.worker } };
    const main = f.store.sessions()[0]!;
    const proposal = await reviewedProposalFixture(f.runtime, main.id, { title: "Goal", goal: "Build it", criteria: ["Works"] });
    const confirm = (team: ExecutionTeam) => app.inject({ method: "POST", url: `${fixtureApi}/sessions/${main.id}/confirm`, headers, payload: { proposalId: proposal.proposalId, team } });
    const failed = await confirm(stale);
    expect(failed.statusCode, failed.body).toBe(409);
    expect(failed.json()).toMatchObject({ code: "EXECUTION_SELECTION_INVALID", issues: expect.arrayContaining([
      expect.objectContaining({ role: "taskLead", kind: "model" }), expect.objectContaining({ role: "worker", kind: "model" }),
    ]) });
    expect(f.store.listTasks()).toEqual([]);
    expect(f.store.session(main.id).pendingProposal?.id).toBe(proposal.proposalId);
    const accepted = await confirm(initial);
    expect(accepted.statusCode, accepted.body).toBe(202);
    const team = f.store.taskExecutionTeam(accepted.json().id)!;
    expect(team.taskLead.model).toMatchObject({ source: "managed", connectionId: replacement!.id });
    expect(team.worker.model).toMatchObject({ source: "managed", connectionId: replacement!.id });
  } finally { await app.close(); await f.close(); }
});

it("pins running and queued messages to the original address/key and switches the next idle call without losing context", async () => {
  const a = await provider(true), b = await provider(), f = await workbench();
  const settings = f.runtime.factory.modelSettingsStore;
  try {
    const saved = settings.save({ ...model, baseUrl: a.baseUrl, expectedRevision: 0 });
    const main = f.store.sessions()[0]!;
    f.store.renameSession(main.id, "Connection pinning test");
    await f.runtime.send(main.id, "first request");
    await waitFor(() => a.requests.length === 1, 15_000);
    settings.save({ ...model, id: saved.defaultModelId!, baseUrl: b.baseUrl, apiKey: "runtime-updated-test-key", modelId: "fixture-b", expectedRevision: 1 });
    await f.runtime.send(main.id, "queued request", [{ name: "image.png", mimeType: "image/png", data: png }]);
    expect(b.requests).toEqual([]);
    a.release();
    await waitFor(() => a.requests.length === 2 && !f.runtime.snapshot().busySessionIds.includes(main.id), 15_000);
    expect(a.requests.map((request) => request.key)).toEqual([model.apiKey, model.apiKey]);
    expect(JSON.stringify(a.requests[1]!.body)).toContain('"type":"image"');
    const sessionFile = f.store.session(main.id).sdkSessionFile!;
    const firstExecution = f.store.executions().find((row) => row.role === "main")!;
    await f.runtime.send(main.id, "after idle");
    await waitFor(() => b.requests.length === 1 && !f.runtime.snapshot().busySessionIds.includes(main.id), 15_000);
    expect(b.requests[0]!.key).toBe("runtime-updated-test-key");
    expect(JSON.stringify(b.requests[0]!.body)).toContain("queued request");
    expect(f.store.session(main.id).sdkSessionFile).toBe(sessionFile);
    expect(f.store.executions().find((row) => row.id === firstExecution.id)?.model).toBe(firstExecution.model);
    expect(f.store.executions().filter((row) => row.role === "main")).toHaveLength(2);
    expect(f.store.listTasks()).toEqual([]);
    const transcript = await readFile(sessionFile, "utf8");
    expect(transcript).not.toContain(model.apiKey); expect(transcript).not.toContain("runtime-updated-test-key");
  } finally { a.release(); await f.close(); await a.close(); await b.close(); }
});
it("uses a cross-project update for the same idle TaskLead while preserving Task, Scope and conversation history", async () => {
  const a = await provider(), b = await provider(), one = await workbench();
  const two = await workbench(one.config.globalModelSettingsFile);
  try {
    one.runtime.factory.modelSettingsStore.save({ ...model, baseUrl: a.baseUrl, expectedRevision: 0 });
    const task = one.store.insertTask(taskFixture(one.store, { status: "paused" }));
    const session = one.store.createSession("Task", task.id), scope = one.runtime.scope(task.id);
    await one.runtime.send(session.id, "first Task question");
    await waitFor(() => a.requests.length === 1 && !one.runtime.snapshot().busySessionIds.includes(session.id), 15_000);
    const source = two.runtime.factory.modelSettingsStore.public();
    two.runtime.factory.modelSettingsStore.save({ ...model, id: source.defaultModelId!, baseUrl: b.baseUrl, modelId: "fixture-b", expectedRevision: source.revision });
    await one.runtime.send(session.id, "next Task question");
    await waitFor(() => b.requests.length === 1 && !one.runtime.snapshot().busySessionIds.includes(session.id), 15_000);
    expect(one.runtime.scope(task.id)).toBe(scope);
    expect(one.store.task(task.id).status).toBe("paused");
    expect(JSON.stringify(b.requests[0]!.body)).toContain("first Task question");
    expect(one.store.createSession("same Task", task.id).id).toBe(session.id);
  } finally { await one.close(); await two.close(); await a.close(); await b.close(); }
});
it("does not rebuild Main when only the Worker selection changes", async () => {
  const a = await provider(), f = await workbench();
  try {
    const settings = f.runtime.factory.modelSettingsStore;
    settings.save({ ...model, baseUrl: a.baseUrl, expectedRevision: 0 });
    const main = f.store.sessions()[0]!;
    f.store.renameSession(main.id, "Worker selection test");
    await f.runtime.send(main.id, "before Worker override");
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(main.id), 15_000);
    settings.save({ ...model, baseUrl: "http://127.0.0.1:9", modelId: "worker-only", expectedRevision: 1, assignTo: "worker" });
    await f.runtime.send(main.id, "after Worker override");
    await waitFor(() => a.requests.length === 2 && !f.runtime.snapshot().busySessionIds.includes(main.id), 15_000);
    expect(f.store.executions().filter((row) => row.role === "main")).toHaveLength(1);
  } finally { await f.close(); await a.close(); }
});

it("pins a context policy through queued work, then updates idle agents without losing history", async () => {
  const p = await provider(false, true), f = await workbench(), settings = f.runtime.factory.modelSettingsStore;
  const id = f.store.sessions()[0]!.id;
  const prepared = () => f.runtime.mainLayer.agents.get(id)!.prepared;
  const idle = (sessionId: string) => waitFor(() => !f.runtime.snapshot().busySessionIds.includes(sessionId), 15000);
  try {
    const saved = settings.save({ ...model, expectedRevision: 0, baseUrl: p.baseUrl });
    const task = f.store.insertTask(taskFixture(f.store, { status: "paused" }));
    const lead = f.store.createSession("Lead", task.id);
    await f.runtime.send(lead.id, "old policy");
    await idle(lead.id);
    const prior = f.runtime.scope(task.id).lead!;
    await f.runtime.send(id, "before change");
    await waitFor(() => p.requests.length === 2);
    const original = prepared();
    settings.assign({ expectedRevision: 1, context: { thresholdPercent: 90 } });
    await f.runtime.send(id, "queued input");
    await waitFor(() => f.runtime.mainLayer.agents.get(id)?.actor?.sdk.pendingMessageCount === 1);
    p.releaseSecond();
    await idle(id);
    expect(prepared()).toBe(original);
    expect(original.context?.thresholdPercent).toBe(80);
    expect(JSON.stringify(p.requests.at(-1)?.body)).toContain("queued input");
    await f.runtime.send(lead.id, "after policy change");
    await idle(lead.id);
    expect(f.runtime.scope(task.id).lead).not.toBe(prior);
    expect(f.runtime.scope(task.id).lead?.preparedModel?.context?.thresholdPercent).toBe(90);
    expect((await f.runtime.factory.resolveModel("worker")).context?.thresholdPercent).toBe(90);
    await f.runtime.send(id, "after change");
    await idle(id);
    expect(prepared()).not.toBe(original);
    expect(prepared().context?.thresholdPercent).toBe(90);
    const sessionFile = f.store.session(id).sdkSessionFile;
    settings.assign({ expectedRevision: 2, context: { defaultWindow: 512000 } });
    await f.runtime.send(id, "new default");
    await idle(id);
    expect(prepared().model.contextWindow).toBe(512000);
    settings.save({ ...model, expectedRevision: 3, id: saved.defaultModelId!, baseUrl: p.baseUrl, contextWindow: 128000 });
    await f.runtime.send(id, "smaller window");
    await idle(id);
    expect(prepared().model.contextWindow).toBe(128000);
    expect(f.store.session(id).sdkSessionFile).toBe(sessionFile);
    expect(JSON.stringify(p.requests.at(-1)?.body)).toContain("before change");
  } finally { p.releaseSecond(); await f.close(); await p.close(); }
});


it("keeps an in-flight call alive after deletion and refuses its stale binding", async () => {
  const p = await provider(true), f = await workbench();
  try {
    const library = f.runtime.factory.modelSettingsStore;
    const first = library.save({ ...model, baseUrl: p.baseUrl, expectedRevision: 0 });
    const selected = executionModelReference(await f.runtime.factory.resolveModel("main"));
    const session = f.store.sessions()[0]!.id;
    await f.runtime.send(session, "in flight");
    await waitFor(() => p.requests.length === 1);
    await f.runtime.send(session, "accepted continuation");
    await waitFor(() => f.runtime.mainLayer.agents.get(session)?.actor?.sdk.pendingMessageCount === 1);
    const replacement = library.save({ ...model, modelId: "replacement", apiKey: "replacement-test-key", baseUrl: p.baseUrl, expectedRevision: first.revision, assignTo: "default" });
    const history = f.store.messages(session), usage = projectModelUsage(f.store, null);
    library.delete({ id: first.defaultModelId!, expectedRevision: replacement.revision });
    expect(f.store.messages(session)).toEqual(history);
    expect(projectModelUsage(f.store, null)).toEqual(usage);
    await expect(f.runtime.factory.resolveModel("main", "main", undefined, selected)).rejects.toMatchObject({ code: "EXECUTION_MODEL_UNAVAILABLE" });
    expect(executionModelReference(await f.runtime.factory.resolveModel("main"))).not.toEqual(selected);
    p.release();
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(session));
    expect(f.store.messages(session).some(message => message.content.includes("OK"))).toBe(true);
    expect(p.requests[0]).toMatchObject({ key: model.apiKey, body: { model: model.modelId } });
    const continuation = p.requests.find(request => JSON.stringify(request.body).includes("accepted continuation"));
    expect(continuation).toMatchObject({ key: model.apiKey, body: { model: model.modelId } });
    const priorCount = p.requests.length;
    await f.runtime.send(session, "new idle request");
    await waitFor(() => p.requests.length > priorCount && !f.runtime.snapshot().busySessionIds.includes(session));
    expect(p.requests[priorCount]).toMatchObject({ key: "replacement-test-key", body: { model: "replacement" } });
  } finally { await f.close(); await p.close(); }
});
