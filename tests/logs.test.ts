import { expect, it, vi } from "vitest";
import { readFile, readdir, symlink, mkdir, stat, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { ServiceLogs } from "../src/server/logs.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { Store } from "../src/server/store.js";
import { tempDir, testConfig } from "./helpers.js";
import { loadSettings } from "../src/server/config.js";
import { Runtime } from "../src/server/runtime.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { controlledFactory } from "./fakes.js";

async function collect(stream: AsyncIterable<Buffer>) {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}

it("rotates exact boundaries, retains five files, resumes and fixes a concurrent snapshot", async () => {
  const root = await tempDir();
  let logs = new ServiceLogs(root, 4);
  await logs.init();
  logs.append(Buffer.from("abcdefghijklmnopqrstuv"));
  const snapshot = await logs.snapshot();
  expect(snapshot.size).toBe(18);
  logs.append(Buffer.from("WXYZ1234"));
  expect(await collect(logs.stream(snapshot))).toBe("efghijklmnopqrstuv");
  expect(await logs.tail()).toBe("mnopqrstuvWXYZ1234");
  await logs.close();
  logs = new ServiceLogs(root, 4);
  await logs.init();
  logs.append(Buffer.from("56"));
  expect(await logs.tail()).toBe("mnopqrstuvWXYZ123456");
  expect((await readdir(join(root, "logs"))).length).toBe(5);
  for (const file of await readdir(join(root, "logs"))) expect((await readFile(join(root, "logs", file))).length).toBeLessThanOrEqual(4);
  await logs.close();
});

it("honors the production 10 MiB rotation boundary", async () => {
  const root = await tempDir(), logs = new ServiceLogs(root);
  await logs.init();
  for (let i = 0; i < 10; i++) { logs.append(Buffer.alloc(1024 * 1024, 65 + i)); await logs.tail(); }
  expect((await stat(join(root, "logs", "pidone.log"))).size).toBe(10 * 1024 * 1024);
  logs.append(Buffer.from("Z"));
  expect((await logs.tail()).endsWith("Z")).toBe(true);
  expect((await stat(join(root, "logs", "pidone.log.1"))).size).toBe(10 * 1024 * 1024);
  expect((await stat(join(root, "logs", "pidone.log"))).size).toBe(1);
  await logs.close();
});

it("limits tail across files and rejects symlink destinations and bounded queue overflow", async () => {
  const root = await tempDir();
  const logs = new ServiceLogs(root, 80_000);
  await logs.init();
  logs.append(Buffer.from("a".repeat(80_000) + "b".repeat(80_000)));
  expect(await logs.tail()).toBe("a".repeat(51_072) + "b".repeat(80_000));
  logs.append(Buffer.alloc(2 * 1024 * 1024 + 1));
  expect((await logs.tailWithStatus()).incomplete).toBe(true);
  await logs.close();
  const other = await tempDir();
  await mkdir(join(other, "logs"));
  await symlink(join(root, "logs", "pidone.log"), join(other, "logs", "pidone.log"));
  await expect(new ServiceLogs(other).init()).rejects.toThrow();
});

it("isolates project data and reports write failures instead of claiming completeness", async () => {
  const root = await tempDir(), other = await tempDir();
  const first = new ServiceLogs(root), second = new ServiceLogs(other);
  await first.init(); await second.init();
  first.append(Buffer.from("first project")); second.append(Buffer.from("second project"));
  expect(await first.tail()).toBe("first project");
  expect(await second.tail()).toBe("second project");
  await unlink(join(root, "logs", "pidone.log"));
  await symlink(join(other, "logs", "pidone.log"), join(root, "logs", "pidone.log"));
  first.append(Buffer.from("must not write"));
  await expect(first.tailWithStatus()).rejects.toThrow();
  expect(await second.tail()).toBe("second project");
  await first.close(); await second.close();
});

it("drops only an incomplete UTF-8 prefix across rotated files", async () => {
  const root = await tempDir(), logs = new ServiceLogs(root, 70_000);
  await logs.init();
  const content = "a".repeat(9_999) + "中" + "b".repeat(131_070);
  logs.append(Buffer.from(content));
  expect(await logs.tail()).toBe("b".repeat(131_070));
  await logs.close();
});

it("keeps requests responsive and exports saved bytes after a pending write overflows the queue", async () => {
  const root = await tempDir(), logs = new ServiceLogs(root), store = new Store(":memory:");
  await logs.init();
  logs.append(Buffer.from("saved"));
  expect(await logs.tail()).toBe("saved");
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const pending = new Promise<void>(resolve => { entered = resolve; });
  const original = (logs as any).safeOpen.bind(logs);
  const spy = vi.spyOn(logs as any, "safeOpen").mockImplementation(async (...args: any[]) => { entered(); await gate; return original(...args); });
  logs.append(Buffer.alloc(1024 * 1024));
  await pending;
  logs.append(Buffer.alloc(1024 * 1024));
  logs.append(Buffer.from("overflow"));
  const app = await buildServer(testConfig(root, root, 4310), store, { logger: false, logs });
  try {
    const response = await Promise.race([app.inject({ url: "/api/health", headers: { host: "127.0.0.1:4310" } }), new Promise<never>((_, reject) => setTimeout(() => reject(new Error("request blocked")), 1000))]);
    expect(response.statusCode).toBe(200);
    expect((logs as any).queued).toBeLessThanOrEqual(2 * 1024 * 1024);
    release(); spy.mockRestore();
    const exported = await app.inject({ url: "/api/logs/export", headers: { host: "127.0.0.1:4310" } });
    expect(exported.headers["x-log-capture-incomplete"]).toBe("1");
    expect(exported.body.startsWith("saved")).toBe(true);
    expect(exported.rawPayload.length).toBe(5 + 1024 * 1024);
  } finally { release(); spy.mockRestore(); await app.close(); store.close(); await logs.close(); }
});

it("captures stdout and stderr while preserving the original write calls", async () => {
  const root = await tempDir(), logs = new ServiceLogs(root);
  await logs.init();
  logs.install();
  try {
    process.stdout.write("mirror stdout\n");
    process.stderr.write("mirror stderr\n");
    expect(await logs.tail()).toContain("mirror stdout\nmirror stderr\n");
  } finally { await logs.close(); }
});

it("serves empty and nonempty snapshots with origin protection and no client paths", async () => {
  const root = await tempDir(), logs = new ServiceLogs(root, 4), store = new Store(":memory:");
  await logs.init();
  const app = await buildServer(testConfig(root, root, 4310), store, { logger: false, logs });
  const headers = { host: "127.0.0.1:4310" };
  expect((await app.inject({ url: "/api/logs/tail", headers })).body).toBe("");
  expect((await app.inject({ method: "HEAD", url: "/api/logs/export", headers })).statusCode).toBe(404);
  logs.append(Buffer.from("abcdefghijkl"));
  const res = await app.inject({ url: "/api/logs/export?path=/etc/passwd", headers });
  expect(res.body).toBe("abcdefghijkl");
  expect(res.headers["content-length"]).toBe("12");
  expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="pidone-\d{8}T\d{6}Z\.log"$/);
  expect((await app.inject({ method: "HEAD", url: "/api/logs/export", headers })).statusCode).toBe(200);
  expect((await app.inject({ url: "/api/logs/tail", headers: { ...headers, origin: "https://evil.test" } })).statusCode).toBe(403);
  expect((await app.inject({ url: "/api/logs/export", headers: { host: "evil.test" } })).statusCode).toBe(403);
  await app.close(); store.close(); await logs.close();
});

it("names log exports with the request's UTC second", async () => {
  const root = await tempDir(), logs = new ServiceLogs(root), store = new Store(":memory:");
  await logs.init();
  logs.append(Buffer.from("exported bytes"));
  const app = await buildServer(testConfig(root, root, 4310), store, { logger: false, logs });
  const headers = { host: "127.0.0.1:4310" };
  const disposition = (response: { headers: Record<string, unknown> }) => String(response.headers["content-disposition"]);
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-08-09T14:23:05Z") });
  try {
    const first = await app.inject({ url: "/api/logs/export", headers });
    expect(first.statusCode).toBe(200);
    expect(disposition(first)).toBe('attachment; filename="pidone-20260809T142305Z.log"');
    expect(first.body).toBe("exported bytes");
    expect(first.headers["content-length"]).toBe(String(Buffer.byteLength("exported bytes")));

    // HEAD only checks availability; the same-second GET keeps one suggested name.
    const head = await app.inject({ method: "HEAD", url: "/api/logs/export", headers });
    expect(head.statusCode).toBe(200);
    expect(head.headers["content-length"]).toBe(first.headers["content-length"]);
    expect(disposition(head)).toBe(disposition(first));
    const sameSecond = await app.inject({ url: "/api/logs/export", headers });
    expect(disposition(sameSecond)).toBe(disposition(first));
    expect(sameSecond.body).toBe(first.body);

    vi.setSystemTime(new Date("2026-08-09T14:23:06Z"));
    const later = await app.inject({ url: "/api/logs/export", headers });
    expect(later.statusCode).toBe(200);
    expect(disposition(later)).toBe('attachment; filename="pidone-20260809T142306Z.log"');
    expect(later.body).toBe(first.body);

    vi.setSystemTime(new Date("2026-08-09T14:23:04Z"));
    const earlier = await app.inject({ url: "/api/logs/export", headers });
    expect([disposition(later), disposition(first), disposition(earlier)].sort()).toEqual(
      [disposition(earlier), disposition(first), disposition(later)]);

    // Empty exports keep their 404 without a suggested name.
    await unlink(join(root, "logs", "pidone.log"));
    const empty = await app.inject({ url: "/api/logs/export", headers });
    expect(empty.statusCode).toBe(404);
    expect(empty.headers["content-disposition"]).toBeUndefined();
  } finally {
    vi.useRealTimers();
    await app.close(); store.close(); await logs.close();
  }
});

it("does not log a saved key during model save and failing connection", async () => {
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config);
  const logs = new ServiceLogs(root); await logs.init(); logs.install();
  const runtime = new Runtime(config, store, controlledFactory(config, store, async () => "unused").factory);
  const app = await buildServer(config, store, { logs }); registerRuntimeRoutes(app, runtime);
  const upstream = createServer(async (request, response) => {
    for await (const _ of request) { /* consume */ }
    response.writeHead(401, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: { type: "authentication_error", message: "denied private-log-test-key" } }));
  });
  upstream.listen(0, "127.0.0.1"); await once(upstream, "listening");
  const address = upstream.address(); if (!address || typeof address === "string") throw new Error("No address");
  const headers = { host: "127.0.0.1:4310" };
  const model = { protocol: "anthropic", baseUrl: `http://127.0.0.1:${address.port}`, modelId: "test", apiKey: "private-log-test-key" };
  try {
    const saved = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models", headers, payload: { ...model, expectedRevision: 0 } });
    expect(saved.statusCode).toBe(200);
    const result = await app.inject({ method: "POST", url: "/api/projects/P-000000000001/models/test", headers, payload: { id: saved.json().defaultModelId, protocol: model.protocol, baseUrl: model.baseUrl, modelId: model.modelId } });
    expect(result.statusCode).toBe(502);
    expect(result.body).not.toContain(model.apiKey);
    const captured = await logs.tail();
    expect(captured).toContain("/api/projects/P-000000000001/models");
    expect(captured).not.toContain(model.apiKey);
  } finally {
    upstream.closeAllConnections(); await new Promise<void>(resolve => upstream.close(() => resolve()));
    await app.close(); await runtime.close(); store.close(); await logs.close();
  }
});
