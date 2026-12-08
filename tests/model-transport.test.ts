import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import net from "node:net";
import { Client, getGlobalDispatcher, type Agent } from "undici";
import {
  createModelTransport,
  MANAGED_GO_AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS,
  type ModelTransport,
} from "../src/server/model-transport.js";
import type { StoredModel } from "../src/server/model-settings.js";

/**
 * Controlled transport tests. Every socket is dialed to a loopback server, so no
 * request leaves the machine. The factory replaces undici's connector, but it
 * applies the same two values production passes down
 * (`connect.autoSelectFamilyAttemptTimeout` and `connectTimeout`); that lets a
 * scripted address list reproduce the old short window and the fixed 2 s window.
 */
interface Route {
  family: 4 | 6;
  address: string;
  /** Time a reachable address needs before its socket is usable. */
  latencyMs: number;
  /** The address rejects the connection instead of accepting it. */
  refuse?: boolean;
}

interface Attempt {
  address: string;
  family: 4 | 6;
  windowMs: number;
  outcome: "accepted" | "timeout" | "refused" | "deadline";
}

interface Capture {
  windows: (number | undefined)[];
  connectTimeouts: (number | undefined)[];
  autoSelectFamily: (boolean | undefined)[];
  lookups: unknown[];
  attempts: Attempt[];
}

type TransportOptions = NonNullable<Parameters<typeof createModelTransport>[0]>;
type Lookup = NonNullable<TransportOptions["lookup"]>;

const PROXY_ENV = ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "no_proxy", "NO_PROXY"];

function goConnection(baseUrl: string): StoredModel {
  return { id: "MC-transport", protocol: "openai", baseUrl, modelId: "transport-model", apiKey: "transport-test-key" };
}

function connectTimeoutError(deadlineMs: number, attempts: Attempt[]) {
  const error = new Error(
    `Connect Timeout Error (attempted addresses: ${attempts.map((item) => item.address).join(", ")}, timeout: ${deadlineMs}ms)`,
  ) as NodeJS.ErrnoException;
  error.code = "UND_ERR_CONNECT_TIMEOUT";
  return error;
}

async function expectConnectTimeout(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    const cause = ((error as { cause?: NodeJS.ErrnoException }).cause ?? error) as NodeJS.ErrnoException;
    expect(cause.code).toBe("UND_ERR_CONNECT_TIMEOUT");
    return;
  }
  throw new Error("expected the connection to fail with a connect timeout");
}

/**
 * Behaves like undici's Agent/Pool, but routes every address attempt to the
 * local test server. A reachable address is held for its scripted latency before
 * the connector callback fires, so a window shorter than that latency abandons
 * it, exactly as the old 250 ms default abandoned a slow but usable route.
 */
function controlledFactory(serverPort: number, routes: Route[], capture: Capture): Agent.Options["factory"] {
  return (origin, options) => {
    const opts = options as {
      connect?: { autoSelectFamily?: boolean; autoSelectFamilyAttemptTimeout?: number; lookup?: unknown };
      connectTimeout?: number;
    };
    capture.windows.push(opts.connect?.autoSelectFamilyAttemptTimeout);
    capture.connectTimeouts.push(opts.connectTimeout);
    capture.autoSelectFamily.push(opts.connect?.autoSelectFamily);
    capture.lookups.push(opts.connect?.lookup);

    const windowMs = opts.connect?.autoSelectFamilyAttemptTimeout ?? 250;
    const deadlineMs = opts.connectTimeout ?? 10_000;

    return new Client(origin, {
      allowH2: false,
      connect(_params, callback) {
        let index = 0;
        let settled = false;
        let socket: net.Socket | undefined;
        let attemptTimer: NodeJS.Timeout | undefined;
        let holdTimer: NodeJS.Timeout | undefined;
        let deadlineTimer: NodeJS.Timeout | undefined;
        const attempted: Attempt[] = [];

        const clearTimers = () => {
          clearTimeout(attemptTimer);
          clearTimeout(holdTimer);
          clearTimeout(deadlineTimer);
        };
        const fail = (error: Error) => {
          if (settled) return;
          settled = true;
          clearTimers();
          socket?.destroy();
          callback(error, null);
        };
        const succeed = (connected: net.Socket) => {
          if (settled) return;
          settled = true;
          clearTimers();
          callback(null, connected);
        };
        const next = () => {
          if (settled) return;
          const route = routes[index++];
          if (!route) return fail(connectTimeoutError(deadlineMs, attempted));
          const attempt: Attempt = { address: route.address, family: route.family, windowMs, outcome: "timeout" };
          attempted.push(attempt);
          capture.attempts.push(attempt);

          if (route.refuse) {
            setTimeout(() => {
              if (settled) return;
              attempt.outcome = "refused";
              next();
            }, 0);
            return;
          }

          // As in Node's address selection, the final address is bounded by
          // the overall connect deadline, not by another fallback window.
          if (index < routes.length) attemptTimer = setTimeout(() => {
            clearTimeout(holdTimer);
            socket?.destroy();
            socket = undefined;
            next();
          }, windowMs);

          const connecting = net.connect({ host: "127.0.0.1", port: serverPort });
          socket = connecting;
          connecting.once("error", () => {
            clearTimeout(attemptTimer);
            if (settled) return;
            attempt.outcome = "refused";
            next();
          });
          connecting.once("connect", () => {
            holdTimer = setTimeout(() => {
              clearTimeout(attemptTimer);
              attempt.outcome = "accepted";
              succeed(connecting);
            }, route.latencyMs);
          });
        };

        deadlineTimer = setTimeout(() => {
          const last = attempted.at(-1);
          if (last) last.outcome = "deadline";
          fail(connectTimeoutError(deadlineMs, attempted));
        }, deadlineMs);

        next();
      },
    });
  };
}

async function startServer() {
  const requests: string[] = [];
  const server: Server = createServer((request, response) => {
    requests.push(request.url ?? "");
    request.resume();
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, port: (server.address() as net.AddressInfo).port, requests };
}

const transports: ModelTransport[] = [];
const servers: Server[] = [];
const savedProxyEnv = new Map<string, string | undefined>();

beforeEach(() => {
  // EnvHttpProxyAgent reads proxy variables in its constructor; keep the
  // controlled loopback route direct regardless of the developer's shell.
  for (const key of PROXY_ENV) {
    savedProxyEnv.set(key, process.env[key]);
    delete process.env[key];
  }
});

afterEach(async () => {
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

function track<T extends ModelTransport>(transport: T): T {
  transports.push(transport);
  return transport;
}

describe("managed OpenCode Go model transport", () => {
  it("keeps non-Go connections on their existing fetch and leaves process defaults alone", async () => {
    const { server, port } = await startServer();
    servers.push(server);
    const capture: Capture = { windows: [], connectTimeouts: [], autoSelectFamily: [], lookups: [], attempts: [] };
    // The lookup seam must reach undici untouched; the controlled connector does
    // not dial it because every attempt targets the loopback server.
    const lookup = ((_hostname: string, _options: unknown, callback: (...args: unknown[]) => void) =>
      callback(null, "127.0.0.1", 4)) as unknown as Lookup;
    const transport = track(
      createModelTransport({
        lookup,
        factory: controlledFactory(port, [{ family: 4, address: "127.0.0.1", latencyMs: 0 }], capture),
      }),
    );

    expect(transport.fetchFor(goConnection("https://opencode.ai/v1"))).toBeUndefined();
    expect(transport.fetchFor(goConnection("https://example.test/v1"))).toBeUndefined();
    expect(capture.windows).toEqual([]);

    const originalFetch = globalThis.fetch;
    const originalDispatcher = getGlobalDispatcher();
    const nodeDefaultWindow = net.getDefaultAutoSelectFamilyAttemptTimeout();
    const response = await transport.fetchFor(goConnection("https://opencode.ai/go/v1"))!(
      "https://opencode.ai/go/v1/models",
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });

    // Production hands undici the bounded window, the bounded overall deadline,
    // and the caller's lookup; other connections are left untouched.
    expect(capture.windows).toEqual([MANAGED_GO_AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS]);
    expect(MANAGED_GO_AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS).toBe(2_000);
    expect(capture.connectTimeouts).toEqual([10_000]);
    expect(capture.autoSelectFamily).toEqual([true]);
    expect(capture.lookups).toEqual([lookup]);
    // Customizing this transport does not change the process-wide defaults.
    expect(globalThis.fetch).toBe(originalFetch);
    expect(getGlobalDispatcher()).toBe(originalDispatcher);
    expect(net.getDefaultAutoSelectFamilyAttemptTimeout()).toBe(nodeDefaultWindow);
  });

  it("reproduces the short window abandoning a slow address and connects within the 2 s window", async () => {
    const { server, port, requests } = await startServer();
    servers.push(server);
    // Dual stack: the first address is usable but slow; the fallback refuses.
    const routes: Route[] = [
      { family: 4, address: "127.0.0.1", latencyMs: 900 },
      { family: 6, address: "::1", latencyMs: 0, refuse: true },
    ];

    const oldCapture: Capture = { windows: [], connectTimeouts: [], autoSelectFamily: [], lookups: [], attempts: [] };
    const oldTransport = track(createModelTransport({ attemptTimeoutMs: 250, factory: controlledFactory(port, routes, oldCapture) }));
    const oldStarted = Date.now();
    await expectConnectTimeout(
      oldTransport.fetchFor(goConnection("https://opencode.ai/go/v1"))!("https://opencode.ai/go/v1/models"),
    );
    const oldElapsed = Date.now() - oldStarted;

    expect(oldElapsed).toBeLessThan(800);
    expect(requests).toHaveLength(0);
    expect(oldCapture.windows).toEqual([250]);
    expect(oldCapture.attempts.map(({ address, outcome }) => ({ address, outcome }))).toEqual([
      { address: "127.0.0.1", outcome: "timeout" },
      { address: "::1", outcome: "refused" },
    ]);

    const fixedCapture: Capture = { windows: [], connectTimeouts: [], autoSelectFamily: [], lookups: [], attempts: [] };
    const fixedTransport = track(createModelTransport({ factory: controlledFactory(port, routes, fixedCapture) }));
    const fixedStarted = Date.now();
    const response = await fixedTransport.fetchFor(goConnection("https://opencode.ai/go/v1"))!(
      "https://opencode.ai/go/v1/models",
    );
    const fixedElapsed = Date.now() - fixedStarted;

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(fixedElapsed).toBeGreaterThanOrEqual(850);
    expect(fixedElapsed).toBeLessThan(2_000);
    expect(fixedCapture.windows).toEqual([MANAGED_GO_AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS]);
    // The slow IPv4 address is retained instead of being abandoned at 250 ms.
    expect(fixedCapture.attempts.map(({ address, outcome }) => ({ address, outcome }))).toEqual([
      { address: "127.0.0.1", outcome: "accepted" },
    ]);
    expect(requests).toHaveLength(1);
  });

  it("keeps the overall connect deadline bounded even when the attempt window is longer", async () => {
    const { server, port, requests } = await startServer();
    servers.push(server);
    const capture: Capture = { windows: [], connectTimeouts: [], autoSelectFamily: [], lookups: [], attempts: [] };
    const transport = track(
      createModelTransport({
        attemptTimeoutMs: 5_000,
        connectTimeoutMs: 150,
        factory: controlledFactory(port, [{ family: 4, address: "127.0.0.1", latencyMs: 5_000 }], capture),
      }),
    );

    const started = Date.now();
    await expectConnectTimeout(
      transport.fetchFor(goConnection("https://opencode.ai/go/v1"))!("https://opencode.ai/go/v1/models"),
    );
    const elapsed = Date.now() - started;

    expect(elapsed).toBeGreaterThanOrEqual(100);
    expect(elapsed).toBeLessThan(1_000);
    expect(capture.windows).toEqual([5_000]);
    expect(capture.connectTimeouts).toEqual([150]);
    expect(capture.attempts.at(-1)?.outcome).toBe("deadline");
    expect(requests).toHaveLength(0);
  });

  it("still lets a caller cancel a connect that is waiting on a slow address", async () => {
    const { server, port, requests } = await startServer();
    servers.push(server);
    const capture: Capture = { windows: [], connectTimeouts: [], autoSelectFamily: [], lookups: [], attempts: [] };
    const transport = track(
      createModelTransport({
        attemptTimeoutMs: 5_000,
        connectTimeoutMs: 300,
        factory: controlledFactory(port, [{ family: 4, address: "127.0.0.1", latencyMs: 5_000 }], capture),
      }),
    );
    const controller = new AbortController();
    const started = Date.now();
    const pending = transport.fetchFor(goConnection("https://opencode.ai/go/v1"))!(
      "https://opencode.ai/go/v1/models",
      { signal: controller.signal },
    );
    setTimeout(() => controller.abort(), 40);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(250);
    expect(capture.attempts.map(({ outcome }) => outcome)).not.toContain("accepted");
    expect(requests).toHaveLength(0);
    await expect(transport.close()).resolves.toBeUndefined();
    // Let the connector's deadline settle before the next test's loopback server.
    await new Promise((resolve) => setTimeout(resolve, 350));
  });
});
