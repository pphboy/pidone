import type { FastifyInstance } from "fastify";
import { basename } from "node:path";
import type { ServerConfig } from "../src/server/config.js";
import type { ServiceLogs } from "../src/server/logs.js";
import type { Snapshot } from "../src/shared/contracts.js";
import type { ProjectSummary } from "../src/shared/projects.js";
import { buildServer } from "../src/server/app.js";
import { Runtime } from "../src/server/runtime.js";
import type { ProjectAccess, ProjectLease } from "../src/server/project-runtime.js";
import { AppError, type Store } from "../src/server/store.js";

export const fixtureProjectId = "P-000000000001";
export const fixtureApi = "/api/projects/" + fixtureProjectId;
export const fixturePage = "/projects/" + fixtureProjectId;
const attach = new WeakMap<FastifyInstance, (runtime: Runtime, owned: boolean) => void>();
/** Existing controlled fixtures may seed an already constructed Runtime. The
 * adapter is never shipped and uses precisely the production scoped routes. */
export async function buildFixtureServer(config: ServerConfig, store: Store, options: {
  logger?: boolean; logs?: ServiceLogs;
  snapshot?: () => Snapshot;
  onClose?: () => Promise<void>;
  additionalProjects?: ProjectAccess;
  closeRemainingConnections?: boolean;
} = {}) {
  let active: Runtime | undefined, owned = false, closing = false;
  const runtime = () => {
    if (closing) throw new AppError(409, "PROJECT_NOT_RUNNING", "Fixture Runtime is shutting down");
    if (!active) { active = new Runtime(config, store); owned = true; }
    return active;
  };
  const requests = new Set<{ stop: () => void; done: Promise<void> }>();
  const summary = (): ProjectSummary => ({
    id: fixtureProjectId, name: basename(config.project), path: config.project,
    status: "running", runtimeId: "fixture", activeTasks: store.listTasks().filter(task => task.status === "running").length,
    activeSessions: 0, active: false, preparation: [], error: null,
  });
  const missing = () => new AppError(404,"PROJECT_NOT_FOUND","项目不存在");
  const other = options.additionalProjects;
  const access: ProjectAccess = {
    list: async () => [summary(), ...(await other?.list() ?? [])],
    get: async id => id === fixtureProjectId ? summary() : other ? other.get(id) : Promise.reject(missing()),
    add: async path => other ? other.add(path) : Promise.reject(missing()),
    start: async id => id === fixtureProjectId ? runtime() : other ? other.start(id) : Promise.reject(missing()),
    stop: async (id, confirmed) => { if(id !== fixtureProjectId && other) await other.stop(id,confirmed); else throw missing(); },
    remove: id => { if(id !== fixtureProjectId && other) other.remove(id); else throw missing(); },
    acquire: (id, mutating): ProjectLease => {
      if (id !== fixtureProjectId) { if(other) return other.acquire(id,mutating); throw missing(); }
      const current = runtime();
      const callbacks = new Set<() => void>();
      let stopped = false;
      let resolve!: () => void;
      const entry = {
        stop: () => {
          stopped = true;
          for (const cancel of callbacks) cancel();
          callbacks.clear();
        },
        done: new Promise<void>(done => { resolve = done; }),
      };
      requests.add(entry);
      return { runtime: current, runtimeId: "fixture", release: () => { requests.delete(entry); resolve(); }, onStop: cancel => {
        if (stopped) cancel(); else callbacks.add(cancel);
        return () => { callbacks.delete(cancel); };
      } };
    },
    broadcast: (kind, source) => other?.broadcast(kind,source),
    close: async () => {
      closing = true;
      const pending = [...requests];
      const drained = Promise.all(pending.map(request => request.done)).then(() => {});
      // Match project shutdown: abort accepted work, cancel leases (including
      // SSE), and wait for both handlers and responses before disposing Runtime.
      try {
        const shutdown = owned && active ? active.close(drained) : drained;
        for (const request of pending) request.stop();
        await shutdown;
      } finally {
        try { await other?.close(); }
        finally {
          // Fastify's HTTP idle sweep can miss Chromium's speculative TCP
          // connections that never sent a request. Reap them after lease drain,
          // even on a shutdown error, before Fastify waits for sockets to close.
          if (options.closeRemainingConnections) app.server.closeAllConnections();
        }
      }
    },
  };
  const app = await buildServer({root:config.appRoot ?? config.dataDir,piDir:config.piDir,port:config.port,host:config.host},access,options);
  attach.set(app, (next, closeWithServer) => {
    if (active) throw new Error("Fixture runtime already initialized");
    active = next;
    owned = closeWithServer;
  });
  return app;
}
export function attachFixtureRuntime(app: FastifyInstance, runtime: Runtime, { closeWithServer = false } = {}) {
  const set = attach.get(app);
  if (!set) throw new Error("Not a fixture server");
  set(runtime, closeWithServer);
}
