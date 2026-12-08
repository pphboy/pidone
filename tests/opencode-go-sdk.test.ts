import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import net from "node:net";
import { createAgentSession } from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { loadSettings } from "../src/server/config.js";
import { createModelTransport, type ModelTransport } from "../src/server/model-transport.js";
import { testModelConnection } from "../src/server/model-test.js";
import type { StoredModel } from "../src/server/model-settings.js";
import { Store } from "../src/server/store.js";
import { tempDir, testConfig } from "./helpers.js";
import { anthropicTextResponse } from "./model-http.js";

/**
 * Controlled end-to-end transport checks. The OpenCode Go hostname is resolved
 * to loopback and either reached through a CONNECT proxy or directly when
 * NO_PROXY excludes it; no connection leaves the machine. The real SDK and a
 * real Agent exercise the production auth, session routing, body, and 503
 * wrapper while the AgentFactory's transport lookup is spied and forwarded to
 * this test transport.
 */

const PROXY_ENV = ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "no_proxy", "NO_PROXY"];
const HOST = "opencode.ai";
const MODEL_ID = "minimax-m3";
const API_KEY = "sk-go-proxy-acceptance-key";

type TransportOptions = NonNullable<Parameters<typeof createModelTransport>[0]>;
type Lookup = NonNullable<TransportOptions["lookup"]>;
type LookupOptions = { all?: boolean; family?: number | string };

interface LookupCall {
  hostname: string;
  all: boolean;
}

interface CapturedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

interface Upstream {
  server: Server;
  port: number;
  requests: CapturedRequest[];
}

interface ConnectProxy {
  server: Server;
  url: string;
  /** Every CONNECT target the proxy was asked to tunnel. */
  targets: string[];
  /** Requests for a host/port other than the single controlled upstream. */
  violations: string[];
  behavior: "tunnel" | "reject" | "drop";
}

const transports: ModelTransport[] = [];
const servers: Server[] = [];
const savedProxyEnv = new Map<string, string | undefined>();

beforeEach(() => {
  for (const key of PROXY_ENV) {
    savedProxyEnv.set(key, process.env[key]);
    delete process.env[key];
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const transport of transports.splice(0)) await transport.close();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const [key, value] of savedProxyEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedProxyEnv.clear();
});

function trackTransport(transport: ModelTransport) {
  transports.push(transport);
  return transport;
}

function trackServer<T extends Server>(server: T) {
  servers.push(server);
  return server;
}

function useProxy(url: string, noProxy?: string, lowercase = false) {
  process.env[lowercase ? "http_proxy" : "HTTP_PROXY"] = url;
  if (noProxy) process.env[lowercase ? "no_proxy" : "NO_PROXY"] = noProxy;
}

/** The managed connection path used by PiDone's stored Go route. */
function goConnection(port: number, modelId = MODEL_ID): StoredModel {
  return {
    id: "MC-go-proxy",
    protocol: "anthropic",
    baseUrl: `http://${HOST}:${port}/go`,
    modelId,
    apiKey: API_KEY,
  };
}

function loopbackLookup() {
  const calls: LookupCall[] = [];
  const lookup = ((hostname: string, options: LookupOptions, callback: (...args: unknown[]) => void) => {
    calls.push({ hostname, all: !!options?.all });
    if (hostname !== HOST) {
      callback(Object.assign(new Error(`unexpected lookup for ${hostname}`), { code: "ENOTFOUND" }));
      return;
    }
    if (options?.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
    else callback(null, "127.0.0.1", 4);
  }) as unknown as Lookup;
  return { calls, lookup };
}

async function startUpstream(
  respond: (request: CapturedRequest, index: number, response: ServerResponse) => void | Promise<void> = (_request, _index, response) => {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(anthropicTextResponse());
  },
): Promise<Upstream> {
  const requests: CapturedRequest[] = [];
  const server = trackServer(createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const captured = {
      method: request.method ?? "",
      url: request.url ?? "",
      headers: request.headers,
      body: Buffer.concat(chunks).toString("utf8"),
    };
    requests.push(captured);
    await respond(captured, requests.length - 1, response);
  }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No upstream address");
  return { server, port: address.port, requests };
}

function splitTarget(target: string) {
  const index = target.lastIndexOf(":");
  if (index < 0) return { host: target, port: Number.NaN };
  return { host: target.slice(0, index), port: Number(target.slice(index + 1)) };
}

/**
 * A loopback HTTP proxy that answers CONNECT itself and only dials the single
 * controlled upstream at 127.0.0.1. It cannot reach any other destination.
 */
async function startConnectProxy(upstreamPort: number, behavior: ConnectProxy["behavior"] = "tunnel"): Promise<ConnectProxy> {
  const targets: string[] = [];
  const violations: string[] = [];
  const proxy: ConnectProxy = {
    server: trackServer(createServer((_request, response) => {
      response.writeHead(405, { "Content-Length": "0" });
      response.end();
    })),
    url: "",
    targets,
    violations,
    behavior,
  };
  proxy.server.on("connect", (request, clientSocket, head) => {
    const target = request.url ?? "";
    targets.push(target);
    const { host, port } = splitTarget(target);
    if (proxy.behavior === "reject") {
      clientSocket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      return;
    }
    if (proxy.behavior === "drop") {
      clientSocket.destroy();
      return;
    }
    if (host !== HOST || port !== upstreamPort) {
      violations.push(target);
      clientSocket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = net.connect({ host: "127.0.0.1", port: upstreamPort }, () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.once("error", () => clientSocket.destroy());
    clientSocket.once("error", () => upstream.destroy());
  });
  proxy.server.listen(0, "127.0.0.1");
  await once(proxy.server, "listening");
  const address = proxy.server.address();
  if (!address || typeof address === "string") throw new Error("No proxy address");
  proxy.url = `http://127.0.0.1:${address.port}`;
  return proxy;
}

function requestBody(request: CapturedRequest) {
  return JSON.parse(request.body) as {
    model?: string;
    stream?: boolean;
    messages?: unknown;
    max_tokens?: number;
  };
}

describe("managed OpenCode Go connection through the SDK", () => {
  it("uses the configured CONNECT proxy for a real connection test with native auth and session headers", async () => {
    const upstream = await startUpstream();
    const proxy = await startConnectProxy(upstream.port);
    useProxy(proxy.url);
    const { calls: lookups, lookup } = loopbackLookup();
    const transport = trackTransport(createModelTransport({ lookup }));
    const connection = goConnection(upstream.port);
    const managedFetch = transport.fetchFor(connection);

    expect(managedFetch).toBeTypeOf("function");
    await expect(testModelConnection(connection, { fetch: managedFetch, timeoutMs: 10_000 }))
      .resolves.toMatchObject({ success: true });

    // The managed Go route went through CONNECT to this loopback upstream.
    expect(proxy.targets).toEqual([`${HOST}:${upstream.port}`]);
    expect(proxy.violations).toEqual([]);
    expect(upstream.requests).toHaveLength(1);
    expect(lookups).toEqual([]);

    const request = upstream.requests[0]!;
    expect(request.method).toBe("POST");
    expect(request.url).toMatch(/^\/go\/v1\/messages(?:\?|$)/);
    expect(request.headers["x-api-key"]).toBe(API_KEY);
    expect(request.headers["x-opencode-session"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(request.headers["content-type"]).toContain("application/json");
    const body = requestBody(request);
    expect(body.model).toBe(MODEL_ID);
    expect(body.stream).toBe(true);
    expect(JSON.stringify(body.messages)).toContain("Reply only OK.");
  }, 20_000);

  it("honors NO_PROXY with the same loopback lookup instead of dialing the proxy", async () => {
    const upstream = await startUpstream();
    const proxy = await startConnectProxy(upstream.port, "reject");
    useProxy(proxy.url, HOST, true);
    const { calls: lookups, lookup } = loopbackLookup();
    const transport = trackTransport(createModelTransport({ lookup }));
    const connection = goConnection(upstream.port);

    await expect(testModelConnection(connection, { fetch: transport.fetchFor(connection), timeoutMs: 10_000 }))
      .resolves.toMatchObject({ success: true });

    // The same lookup maps the Go hostname to loopback for the direct route.
    expect(lookups.some((call) => call.hostname === HOST)).toBe(true);
    expect(proxy.targets).toEqual([]);
    expect(proxy.violations).toEqual([]);
    expect(upstream.requests).toHaveLength(1);
    expect(upstream.requests[0]!.url).toMatch(/^\/go\/v1\/messages(?:\?|$)/);
  }, 20_000);

  it("does not fall back to a direct connection when the configured proxy fails", async () => {
    const upstream = await startUpstream();
    const proxy = await startConnectProxy(upstream.port, "reject");
    useProxy(proxy.url);
    const { calls: lookups, lookup } = loopbackLookup();
    const transport = trackTransport(createModelTransport({ lookup }));
    const connection = goConnection(upstream.port);

    // An explicit 502 from the proxy is a failed tunnel, not a reason to try the
    // target directly.
    await expect(testModelConnection(connection, { fetch: transport.fetchFor(connection), timeoutMs: 10_000 }))
      .rejects.toMatchObject({ status: 502 });
    expect(upstream.requests).toEqual([]);
    expect(lookups).toEqual([]);

    // A proxy that accepts CONNECT and then drops the socket surfaces as a
    // structured pre-response connection failure, still without a direct dial.
    proxy.behavior = "drop";
    await expect(testModelConnection(connection, { fetch: transport.fetchFor(connection), timeoutMs: 10_000 }))
      .rejects.toMatchObject({ code: "MODEL_TEST_CONNECT", status: 502 });
    expect(proxy.targets).toEqual([`${HOST}:${upstream.port}`, `${HOST}:${upstream.port}`]);
    expect(proxy.violations).toEqual([]);
    expect(upstream.requests).toEqual([]);
    expect(lookups).toEqual([]);
  }, 20_000);

  it("keeps the managed transport inside the real Agent 503 wrapper with auth, session, and body intact", async () => {
    const upstream = await startUpstream((_request, index, response) => {
      if (index === 0) {
        response.writeHead(503, { "Content-Type": "text/plain" });
        response.end("unavailable");
        return;
      }
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.end(anthropicTextResponse());
    });
    const proxy = await startConnectProxy(upstream.port);
    useProxy(proxy.url);
    const { calls: lookups, lookup } = loopbackLookup();
    const transport = trackTransport(createModelTransport({ lookup }));
    const connection = goConnection(upstream.port);

    const root = await tempDir();
    const config = testConfig(root, root, 4310);
    const store = new Store(":memory:");
    await loadSettings(config);
    const factory = new AgentFactory(config, store, createAgentSession);
    factory.modelSettingsStore.save({
      protocol: connection.protocol,
      baseUrl: connection.baseUrl,
      modelId: connection.modelId,
      apiKey: connection.apiKey,
      expectedRevision: 0,
    });
    const session = store.createSession("Main");
    const managedFetch = transport.fetchFor(connection)!;
    let transportRequests = 0;
    const forwardedFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      transportRequests++;
      return managedFetch(input, init);
    }) as typeof fetch;
    const fetchFor = vi.spyOn(factory.modelTransport, "fetchFor").mockReturnValue(forwardedFetch);
    const states: string[] = [];
    let actor: Awaited<ReturnType<typeof factory.createActor>> | undefined;

    try {
      actor = await factory.createActor({
        role: "main",
        taskId: null,
        sessionId: session.id,
        name: "main",
        cwd: config.project,
        tools: [],
        onModelAvailability: (state) => states.push(state),
      });
      expect(fetchFor).toHaveBeenCalledTimes(1);
      expect(fetchFor).toHaveBeenCalledWith(expect.objectContaining({
        protocol: connection.protocol,
        baseUrl: connection.baseUrl,
        modelId: connection.modelId,
        apiKey: connection.apiKey,
      }));

      expect(await actor.run("say OK")).toBe("OK");
      expect(states).toEqual(["waiting", "recovered"]);
      // One 503 attempt and one replay through the managed transport.
      expect(transportRequests).toBe(2);
      expect(upstream.requests).toHaveLength(2);
      expect(proxy.targets.length).toBeGreaterThanOrEqual(1);
      expect(new Set(proxy.targets)).toEqual(new Set([`${HOST}:${upstream.port}`]));
      expect(proxy.violations).toEqual([]);
      expect(lookups).toEqual([]);

      const sessionId = actor.sdk.sessionManager.getSessionId();
      const [first, second] = upstream.requests;
      expect(first!.url).toMatch(/^\/go\/v1\/messages(?:\?|$)/);
      expect(second!.url).toBe(first!.url);
      expect(first!.headers["x-api-key"]).toBe(API_KEY);
      expect(second!.headers["x-api-key"]).toBe(API_KEY);
      expect(first!.headers["x-opencode-session"]).toBe(sessionId);
      expect(second!.headers["x-opencode-session"]).toBe(sessionId);
      expect(first!.body).toBe(second!.body);
      const body = requestBody(second!);
      expect(body.model).toBe(MODEL_ID);
      expect(body.stream).toBe(true);
      expect(JSON.stringify(body.messages)).toContain("say OK");
    } finally {
      actor?.dispose();
      await factory.modelTransport.close();
      factory.modelSettingsStore.close();
      store.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
