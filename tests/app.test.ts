import { it, expect } from "vitest";
import { createServer, request, type IncomingMessage } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { createInterface } from "node:readline";
import Database from "better-sqlite3";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { ModelSettingsStore } from "../src/server/model-settings.js";
import { Store, now } from "../src/server/store.js";
import type { TaskEvent } from "../src/shared/contracts.js";
import { tempDir, testConfig as serverConfig } from "./helpers.js";
import { previewHttpsProxy } from "../scripts/https-preview-proxy.js";

it("masks legacy and live execution results on the SSE wire before any model request", async () => {
  const root = await tempDir(), config = serverConfig(root, root, 4310), store = new Store(":memory:");
  const session = store.createSession("Replay fixture");
  const key = "offline-cold-replay-key";
  const record = { id: "M-cold", role: "main" as const, status: "completed" as const, sessionId: session.id,
    taskId: null, name: "Main", model: "test", assignment: "work", result: `before ${key} after`,
    thinkingLevel: null, createdAt: now(), updatedAt: now() };
  store.putExecution(record);
  const oldSeq = store.lastSeq;
  // Seed an existing settings file without registering its key in this process.
  const settings = new ModelSettingsStore(config.globalModelSettingsFile);
  settings.read(); settings.close();
  const saved = new Database(config.globalModelSettingsFile);
  saved.prepare("UPDATE settings SET value=? WHERE id=1").run(JSON.stringify({
    models: [{ id: "model", modelId: "test", protocol: "anthropic", baseUrl: "http://localhost", apiKey: key }],
    defaultModelId: "model", roles: { main: null, taskLead: null, worker: null },
  }));
  saved.close();
  const app = await buildServer(config, store, { logger: false });
  const address = await app.listen({ port: 0, host: "127.0.0.1" });
  const req = request(address + "/api/projects/P-000000000001/events?after=0", {
    headers: { host: `127.0.0.1:${config.port}` }, signal: AbortSignal.timeout(5000),
  });
  let stream: IncomingMessage | undefined;
  try {
    const response = once(req, "response");
    req.end();
    const [res] = await response;
    stream = res;
    expect(res.statusCode).toBe(200);
    const seqs: number[] = [];
    for await (const line of createInterface({ input: res })) {
      if (!line.startsWith("data: ")) continue;
      expect(line).not.toContain(key);
      const event = JSON.parse(line.slice(6)) as TaskEvent;
      if (event.kind !== "agent") continue;
      expect(event.data.execution).toEqual({ ...record, result: "before [REDACTED] after" });
      seqs.push(event.seq);
      if (seqs.length === 2) break;
      store.putExecution(record);
    }
    expect(seqs).toEqual([oldSeq, oldSeq + 1]);
  } finally { stream?.destroy(); req.destroy(); await app.close(); store.close(); }
});

it("serves actual empty state and rejects untrusted browser origins and invalid cursors", async () => {
  const root = await tempDir(),
    store = new Store(":memory:");
  const config = serverConfig(root, root, 4310);
  const app = await buildServer(config, store, { logger: false });
  const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
  expect((await app.inject({ url: "/api/health", headers })).statusCode).toBe(
    200,
  );
  expect(
    (await app.inject({ url: "/api/projects/P-000000000001/snapshot", headers })).json().tasks,
  ).toEqual([]);
  for (const origin of ["https://untrusted.example", "null"]) {
    const response = await app.inject({
      url: "/api/projects/P-000000000001/snapshot",
      headers: { ...headers, origin },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe("INVALID_ORIGIN");
  }
  expect(
    (
      await app.inject({
        url: "/api/health",
        headers: { host: "untrusted.example:4310" },
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (await app.inject({ url: "/api/projects/P-000000000001/events?after=invalid", headers }))
      .statusCode,
  ).toBe(400);
  await app.close();
  store.close();
});

it("preserves the sandbox origin at the HTTPS entry and scopes admission to prototype resources", async () => {
  const upstream = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ host: req.headers.host, origin: req.headers.origin }));
  }).listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const { port: upstreamPort } = upstream.address() as AddressInfo;
  const authority = "preview.test:4313";
  const proxy = createServer(previewHttpsProxy(authority, upstreamPort)).listen(0, "127.0.0.1");
  try {
    await once(proxy, "listening");
    const { port } = proxy.address() as AddressInfo;
    function get(path: string, origin: string, host = authority, method = "GET") {
      return new Promise<{ status: number; body: Record<string, string> }>((resolve, reject) => {
        const req = request({
          hostname: "127.0.0.1", port, path, method, headers: { host, origin },
        }, async (res) => {
          const chunks: Buffer[] = [];
          try {
            for await (const chunk of res) chunks.push(chunk);
            const data = Buffer.concat(chunks).toString("utf8");
            resolve({ status: res.statusCode!, body: data ? JSON.parse(data) : {} });
          } catch (error) {
            reject(error);
          }
        });
        req.once("error", reject);
        req.end();
      });
    }

    const base = "/api/projects/P-000000000001/prototypes/sessions/S-test/demo-v1/files/";
    const image = base + `assets/${encodeURIComponent("图 标.png")}?reload=1`;
    expect(await get(image, "null")).toEqual({
      status: 200,
      body: { host: `127.0.0.1:${upstreamPort}`, origin: "null" },
    });
    expect((await get(base + "app.js", "null", authority, "HEAD")).status).toBe(200);
    expect(await get("/api/health", `https://${authority}`)).toEqual({
      status: 200,
      body: { host: `127.0.0.1:${upstreamPort}`, origin: `http://127.0.0.1:${upstreamPort}` },
    });
    for (const response of [
      await get(image, "null", "untrusted.test"),
      await get(image, "https://untrusted.test"),
      await get(image, "null", authority, "POST"),
      await get(base + "index.html", "null"),
      await get("/api/health", "null"),
    ]) expect(response).toEqual({ status: 403, body: { code: "INVALID_ACCESS_SOURCE" } });
  } finally {
    await Promise.all([proxy, upstream].map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  }
});
