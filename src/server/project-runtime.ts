import { mkdir, realpath, lstat, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { projectConfig, loadSettings, type ServerConfig, type ServiceConfig } from "./config.js";
import { ProjectRegistry, samePath, type ProjectRegistration } from "./project-registry.js";
import { inspectProjectDirectory } from "./project-directories.js";
import { Runtime } from "./runtime.js";
import { ModelSettingsStore } from "./model-settings.js";
import { AppError, Store, errorText, newId } from "./store.js";
import type { ProjectPreparation, ProjectRuntimeStatus, ProjectSummary } from "../shared/projects.js";

export interface ProjectLease {
  readonly runtime: Runtime;
  readonly runtimeId: string;
  release(): void;
  onStop(cancel: () => void): void;
}

interface RequestLease extends ProjectLease {
  readonly mutating: boolean;
  readonly done: Promise<void>;
  stop(): void;
}

interface ProjectSlot {
  record: ProjectRegistration;
  status: ProjectRuntimeStatus;
  preparation: ProjectPreparation[];
  error: string | null;
  errorCode?: string;
  checked: boolean;
  inspection?: Promise<void>;
  runtime?: Runtime;
  runtimeId?: string;
  startJob?: Promise<Runtime>;
  stopJob?: Promise<void>;
  requests: Set<RequestLease>;
}

async function prepareData(config: ServerConfig) {
  for (const directory of [dirname(config.dataDir), config.dataDir]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (!samePath(directory, await realpath(directory)) || !(await lstat(directory)).isDirectory())
      throw new AppError(409, "PROJECT_DATA_UNAVAILABLE", "项目运行数据目录不是独立的受管目录");
  }
  for (const name of ["pidone.sqlite", "memory.sqlite", "config.json", "sessions", "attachments", "tasks", "reports", "agent", "agent-resources"]) {
    const path = join(config.dataDir, name);
    const info = await lstat(path).catch(error => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    });
    if (info?.isSymbolicLink()) throw new AppError(409, "PROJECT_DATA_UNAVAILABLE", "项目运行数据包含不支持的目录或文件链接");
  }
}

/** A saved resource is authoritative; publishing its invalidation is secondary. */
export function notifyProjectResourceChange(runtime: Runtime, kind: "models" | "skills", summary: string) {
  try {
    runtime.store.event({
      kind: "system",
      summary,
      data: kind === "models" ? { modelSettings: true, mainSettings: true } : { agentResources: true },
    });
  } catch (error) {
    console.warn("PiDone: project resource notification failed", {
      projectId: runtime.config.projectId,
      kind,
      error: errorText(error),
    });
  }
}

/** Owns project lifetimes, not task scheduling. No active/current project variable. */
export class ProjectRuntimeManager {
  private readonly slots = new Map<string, ProjectSlot>();
  private closing = false;
  private closeJob?: Promise<void>;
  constructor(
    readonly config: ServiceConfig,
    readonly registry: ProjectRegistry,
    private readonly createRuntime: (config: ServerConfig, store: Store) => Runtime = (config, store) => new Runtime(config, store),
  ) {}

  private slot(record: ProjectRegistration) {
    let slot = this.slots.get(record.id);
    if (!slot) {
      slot = { record, status: "unloaded", preparation: [], error: null, checked: false, requests: new Set() };
      this.slots.set(record.id, slot);
    }
    return slot;
  }
  private ensureOpen() {
    if (this.closing) throw new AppError(503, "SERVICE_CLOSING", "PiDone 服务正在关闭");
  }
  private async inspect(record: ProjectRegistration) {
    const actual = await inspectProjectDirectory(this.config, record.root);
    if (!samePath(actual.root, record.root) || !samePath(actual.commonDir, record.commonDir))
      throw new AppError(409, "PROJECT_BINDING_CHANGED", "项目目录或 Git 元数据归属已变化");
    return actual.preparation;
  }
  async add(path: string) {
    this.ensureOpen();
    const actual = await inspectProjectDirectory(this.config, path);
    this.ensureOpen();
    const record = this.registry.register(actual);
    const slot = this.slot(record);
    slot.checked = true;
    slot.preparation = actual.preparation;
    return this.summary(slot);
  }
  private active(slot: ProjectSlot) {
    return !!slot.runtime?.hasActivity || [...slot.requests].some(request => request.mutating);
  }
  private failure(slot: ProjectSlot, error: unknown) {
    slot.error = errorText(error);
    slot.errorCode = error instanceof AppError ? error.code : undefined;
  }
  private clearFailure(slot: ProjectSlot) {
    slot.error = null;
    slot.errorCode = undefined;
  }
  private summary(slot: ProjectSlot): ProjectSummary {
    const runtime = slot.status === "running" ? slot.runtime : undefined;
    return {
      id: slot.record.id, name: basename(slot.record.root), path: slot.record.root,
      status: slot.status, runtimeId: runtime ? slot.runtimeId! : null, preparation: slot.preparation, error: slot.error, errorCode: slot.errorCode,
      activeTasks: runtime ? runtime.store.listTasks().filter(task => task.status === "running" || task.status === "pausing").length : null,
      activeSessions: runtime ? runtime.snapshot().busySessionIds.length : null,
      active: slot.status === "running" && this.active(slot),
    };
  }
  private async describe(record: ProjectRegistration) {
    const slot = this.slot(record);
    if (slot.status === "running") {
      const available = await stat(record.root).then(item => item.isDirectory(), () => false);
      if (!available && slot.status === "running") this.failure(slot, new AppError(400,"DIRECTORY_UNAVAILABLE","登记的项目目录不可用"));
    }
    if (slot.status === "unloaded" || slot.status === "stopped" || (slot.status === "failed" && !slot.runtime)) {
      if (slot.checked && slot.status !== "failed") {
        const exists = await stat(record.root).then(item => item.isDirectory(), () => false);
        if (!exists && (slot.status === "unloaded" || slot.status === "stopped")) {
          this.failure(slot, new AppError(400,"DIRECTORY_UNAVAILABLE","登记的项目目录不可用"));
          slot.status = "failed";
          slot.checked = false;
        }
      }
      if (!slot.checked && !slot.inspection && slot.status === "unloaded") {
        slot.inspection = this.inspect(record).then(preparation => {
          if (slot.status === "unloaded") { slot.preparation = preparation; slot.checked = true; }
        }, error => {
          if (slot.status === "unloaded") { this.failure(slot,error); slot.status = "failed"; }
        }).finally(() => { slot.inspection = undefined; });
      }
      await slot.inspection;
    }
    return this.summary(slot);
  }
  list() { return Promise.all(this.registry.list().map(record => this.describe(record))); }
  get(id: string) { return this.describe(this.registry.get(id)); }

  start(id: string): Promise<Runtime> {
    this.ensureOpen();
    const slot = this.slot(this.registry.get(id));
    if (slot.status === "running") {
      const runtime = slot.runtime!;
      // Explicit reopen rechecks readiness and binding, without reconstructing
      // the live runtime or disturbing current execution.
      return this.inspect(slot.record).then(preparation => {
        if (slot.status !== "running" || slot.runtime !== runtime)
          throw new AppError(409, "PROJECT_TRANSITION", "项目运行状态已变化");
        slot.preparation = preparation;
        this.clearFailure(slot);
        return runtime;
      }, error => {
        if (slot.status === "running" && slot.runtime === runtime) this.failure(slot,error);
        throw error;
      });
    }
    if (slot.startJob) return slot.startJob;
    if (slot.status === "stopping" || slot.runtime)
      throw new AppError(409, "PROJECT_TRANSITION", "项目尚未确认停止，不能启动另一个 Runtime");
    slot.status = "starting";
    this.clearFailure(slot);
    slot.startJob = this.open(slot).finally(() => { slot.startJob = undefined; });
    return slot.startJob;
  }

  private async open(slot: ProjectSlot) {
    let store: Store | undefined;
    try {
      slot.preparation = await this.inspect(slot.record);
      slot.checked = true;
      const config = projectConfig(this.config, slot.record);
      await prepareData(config);
      await loadSettings(config);
      store = new Store(join(config.dataDir, "pidone.sqlite"));
      // Replay and interruption recovery may read historical results before any model call.
      const models = new ModelSettingsStore(config.globalModelSettingsFile);
      store.useSavedExecutionSecrets(() => models.registerSavedSecrets());
      store.markInterrupted();
      const runtime = this.createRuntime(config, store);
      slot.runtime = runtime;
      slot.runtimeId = newId("R");
      slot.status = "running";
      return runtime;
    } catch (error) {
      store?.close();
      slot.status = "failed";
      this.failure(slot,error);
      throw error;
    }
  }

  acquire(id: string, mutating: boolean): ProjectLease {
    this.ensureOpen();
    const slot = this.slot(this.registry.get(id));
    // A live runtime can have a known invalid repository binding. Keep its
    // lifecycle (including stop) independent of admission to new operations.
    if (slot.status !== "running" || !slot.runtime || slot.error !== null)
      throw new AppError(409, "PROJECT_NOT_RUNNING", slot.error ?? "项目 Runtime 当前未启动或不可用");
    let finish!: () => void;
    const done = new Promise<void>(resolve => { finish = resolve; });
    const cancellations = new Set<() => void>();
    let stopped = false;
    const lease: RequestLease = {
      runtime: slot.runtime, runtimeId: slot.runtimeId!, mutating, done,
      release: () => { slot.requests.delete(lease); finish(); },
      onStop: cancel => { if (stopped) cancel(); else cancellations.add(cancel); },
      stop: () => {
        stopped = true;
        for (const cancel of cancellations) cancel();
        cancellations.clear();
      },
    };
    slot.requests.add(lease);
    return lease;
  }

  stop(id: string, confirmed: boolean): Promise<void> {
    return this.stopSlot(this.slot(this.registry.get(id)), confirmed, "项目 Runtime 已停止；请检查工作区后通过 Main 继续");
  }
  private stopSlot(slot: ProjectSlot, confirmed: boolean, reason: string): Promise<void> {
    if (slot.stopJob) return slot.stopJob;
    if (slot.startJob) throw new AppError(409, "PROJECT_TRANSITION", "项目正在启动，请等待启动结果");
    if (!slot.runtime) {
      slot.status = "stopped";
      return Promise.resolve();
    }
    if (slot.status !== "running") throw new AppError(409, "PROJECT_TRANSITION", "项目停止尚未确认，请检查服务诊断");
    if (!confirmed && this.active(slot))
      throw new AppError(409, "PROJECT_STOP_CONFIRMATION_REQUIRED", "此项目仍有活动执行或受管理成果，停止前需要确认");
    slot.status = "stopping";
    const runtime = slot.runtime;
    const requests = [...slot.requests];
    const drained = Promise.all(requests.map(request => request.done)).then(() => {});
    slot.stopJob = (async () => {
      try {
        const closing = runtime.close(drained);
        for (const request of requests) request.stop();
        await closing;
        runtime.store.markInterrupted(reason);
        runtime.store.close();
        slot.runtime = undefined;
        slot.status = "stopped";
        this.clearFailure(slot);
      } catch (error) {
        slot.status = "failed";
        this.failure(slot,error);
        throw error;
      }
    })().finally(() => { slot.stopJob = undefined; });
    return slot.stopJob;
  }
  remove(id: string) {
    this.ensureOpen();
    const slot = this.slot(this.registry.get(id));
    if (slot.runtime || slot.startJob || slot.stopJob)
      throw new AppError(409, "PROJECT_TRANSITION", "请先确认停止该项目 Runtime");
    this.registry.remove(id);
    this.slots.delete(id);
  }

  broadcast(kind: "models" | "skills", source: Runtime) {
    for (const slot of this.slots.values()) {
      if (slot.status !== "running" || !slot.runtime || slot.runtime === source) continue;
      notifyProjectResourceChange(slot.runtime, kind, kind === "models" ? "全局模型配置已更新" : "全局 Skills 已更新");
    }
  }

  close() {
    if (this.closeJob) return this.closeJob;
    this.closing = true;
    return this.closeJob = (async () => {
      const results = await Promise.allSettled([...this.slots.values()].map(async slot => {
        await slot.startJob?.catch(() => {});
        if (slot.runtime || slot.stopJob) await this.stopSlot(slot, true, "Server 已停止；请检查工作区后通过 Main 继续");
      }));
      const failures = results.filter(result => result.status === "rejected");
      if (failures.length) throw new AggregateError(failures.map(result => result.reason), "部分项目未确认停止");
    })();
  }
}

export type ProjectAccess = Pick<ProjectRuntimeManager, "list" | "get" | "add" | "start" | "stop" | "remove" | "acquire" | "broadcast" | "close">;
