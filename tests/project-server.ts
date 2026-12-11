import type { FastifyInstance } from "fastify";
import { basename } from "node:path";
import type { ServerConfig } from "../src/server/config.js";
import type { ServiceLogs } from "../src/server/logs.js";
import type { Snapshot } from "../src/shared/contracts.js";
import type { ProjectSummary } from "../src/shared/projects.js";
import { buildServer } from "../src/server/app.js";
import { Runtime } from "../src/server/runtime.js";
import { ModelSettingsStore } from "../src/server/model-settings.js";
import type { ProjectAccess, ProjectLease } from "../src/server/project-runtime.js";
import { AppError, type Store } from "../src/server/store.js";

export const fixtureProjectId = "P-000000000001";
export const fixtureApi = "/api/projects/" + fixtureProjectId;
export const fixturePage = "/projects/" + fixtureProjectId;
const attach = new WeakMap<FastifyInstance, (runtime: Runtime) => void>();
/** Existing controlled fixtures may seed an already constructed Runtime. The
 * adapter is never shipped and uses precisely the production scoped routes. */
export async function buildFixtureServer(config: ServerConfig, store: Store, options: {
  logger?: boolean; logs?: ServiceLogs;
  snapshot?: () => Snapshot;
  onClose?: () => Promise<void>;
  additionalProjects?: ProjectAccess;
} = {}) {
  const models = new ModelSettingsStore(config.globalModelSettingsFile);
  store.useSavedExecutionSecrets(() => models.registerSavedSecrets());
  let active: Runtime | undefined, owned = false;
  const runtime = () => {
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
      const callbacks = new Set<() => void>();
      let resolve!:()=>void;
      const entry = { stop:()=>{for(const cb of callbacks)cb()},done:new Promise<void>(r=>resolve=r) };
      requests.add(entry);
      return { runtime: runtime(), runtimeId: "fixture", release: ()=>{ requests.delete(entry);resolve(); }, onStop: cb=>callbacks.add(cb) };
    },
    broadcast: (kind, source) => other?.broadcast(kind,source),
    close: async () => {
      for(const request of requests) request.stop();
      await Promise.all([...requests].map(r=>r.done));
      await other?.close();
      if(owned) await active?.close();
    },
  };
  const app = await buildServer({root:config.appRoot ?? config.dataDir,piDir:config.piDir,port:config.port,host:config.host},access,options);
  attach.set(app, next => {
    if (active) throw new Error("Fixture runtime already initialized");
    active = next;
  });
  return app;
}
export function attachFixtureRuntime(app: FastifyInstance, runtime: Runtime) {
  const set = attach.get(app);
  if (!set) throw new Error("Not a fixture server");
  set(runtime);
}
