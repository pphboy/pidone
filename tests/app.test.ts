import { it, expect } from "vitest";
import { createServer, request } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { buildServer } from "../src/server/app.js";
import { Store } from "../src/server/store.js";
import { tempDir, testConfig as serverConfig } from "./helpers.js";
import { previewHttpsProxy } from "../scripts/https-preview-proxy.js";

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
    (await app.inject({ url: "/api/snapshot", headers })).json().tasks,
  ).toEqual([]);
  for (const origin of ["https://untrusted.example", "null"]) {
    const response = await app.inject({
      url: "/api/snapshot",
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
    (await app.inject({ url: "/api/events?after=invalid", headers }))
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

    const base = "/api/prototypes/sessions/S-test/demo-v1/files/";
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
