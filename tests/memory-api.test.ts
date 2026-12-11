import { expect, it, vi } from "vitest";
import { join } from "node:path";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { testConfig, tempDir } from "./helpers.js";

it("enforces CRUD and session-bound single-use proposal decisions over HTTP", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  config.globalMemoryFile = join(config.dataDir, "global-memory.sqlite");
  const store = new Store(join(config.dataDir, "test.sqlite"));
  const runtime = new Runtime(config, store);
  const app = await buildServer(config, store, { logger: false });
  registerRuntimeRoutes(app, runtime);
  const request = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) => app.inject({ method, url, payload: payload as never, headers: { host: "127.0.0.1:4310" } });
  const fields = { role: "worker" as const, scope: "project" as const, type: "fact" as const, title: "old", content: "body" };
  try {
    const created = await request("POST", "/api/projects/P-000000000001/memory", fields);
    expect(created.statusCode).toBe(201);
    const entry = created.json();
    expect((await request("GET", "/api/projects/P-000000000001/memory?role=worker&q=body")).json()).toHaveLength(1);
    expect((await request("PUT", `/api/projects/P-000000000001/memory/${entry.id}`, { ...fields, expectedVersion: 1 })).statusCode).toBe(400);
    const session = store.sessions().find(s => s.target === "main")!;
    const other = store.createSession("other");
    const after = { ...fields, title: "changed" };
    const proposal = runtime.memory.propose(session.id, "update", entry, after, new Date(Date.now() + 60000).toISOString());
    const url = (id: string, p = proposal.id) => `/api/projects/P-000000000001/sessions/${id}/memory-proposals/${p}/decision`;
    expect((await request("POST", url(other.id), { accept: true })).statusCode).toBe(409);
    expect((await request("POST", url(session.id), { accept: false })).statusCode).toBe(200);
    expect((await request("POST", url(session.id), { accept: true })).statusCode).toBe(409);
    const stale = runtime.memory.propose(session.id, "update", entry, after, new Date(Date.now() + 60000).toISOString());
    expect((await request("PUT", `/api/projects/P-000000000001/memory/${entry.id}`, { title: "human", content: "new", type: "fact", expectedVersion: 1 })).statusCode).toBe(200);
    expect((await request("POST", url(session.id, stale.id), { accept: true })).statusCode).toBe(409);
    expect((await request("GET", `/api/projects/P-000000000001/memory/${entry.id}`)).json().title).toBe("human");
    const current = runtime.memory.get(entry.id);
    const expired = runtime.memory.propose(session.id, "delete", current, null, new Date(Date.now() + 1000).toISOString());
    const future = Date.now() + 2000;
    vi.spyOn(Date, "now").mockReturnValue(future);
    expect((await request("POST", url(session.id, expired.id), { accept: true })).statusCode).toBe(409);
    vi.restoreAllMocks();
    expect((await request("DELETE", `/api/projects/P-000000000001/memory/${entry.id}`, { expectedVersion: 2 })).statusCode).toBe(204);
  } finally { vi.restoreAllMocks(); await runtime.close(); await app.close(); store.close(); }
});
