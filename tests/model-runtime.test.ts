import { expect, it } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { Runtime } from "../src/server/runtime.js";
import { AgentFactory } from "../src/server/agents.js";
import { createManagedModelRuntime } from "../src/server/model-runtime.js";
import { loadSettings } from "../src/server/config.js";
import { exists } from "../src/server/engineering.js";
import { Store } from "../src/server/store.js";
import { tempDir, testConfig, taskFixture, gitProject, reviewedProposalFixture } from "./helpers.js";
import { waitFor } from "./fakes.js";
import { anthropicTextResponse } from "./model-http.js";

async function provider(hold = false) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const requests: { key: string | undefined; body: Record<string, unknown> }[] = [];
  const server = createServer(async (request, reply) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    requests.push({ key: request.headers["x-api-key"] as string | undefined, body: JSON.parse(Buffer.concat(chunks).toString()) });
    if (hold && requests.length === 1) await gate;
    if (reply.destroyed) return;
    reply.writeHead(200, { "Content-Type": "text/event-stream" }); reply.end(anthropicTextResponse());
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw Error("No HTTP provider");
  return { requests, release, baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => { release(); server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); } };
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
it("pins running and queued messages to the original address/key and switches the next idle call without losing context", async () => {
  const a = await provider(true), b = await provider(), f = await workbench();
  const settings = f.runtime.factory.modelSettingsStore;
  try {
    const saved = settings.save({ ...model, baseUrl: a.baseUrl, expectedRevision: 0 });
    const main = f.store.sessions()[0]!;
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
    await f.runtime.send(main.id, "before Worker override");
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(main.id), 15_000);
    settings.save({ ...model, baseUrl: "http://127.0.0.1:9", modelId: "worker-only", expectedRevision: 1, assignTo: "worker" });
    await f.runtime.send(main.id, "after Worker override");
    await waitFor(() => a.requests.length === 2 && !f.runtime.snapshot().busySessionIds.includes(main.id), 15_000);
    expect(f.store.executions().filter((row) => row.role === "main")).toHaveLength(1);
  } finally { await f.close(); await a.close(); }
});
