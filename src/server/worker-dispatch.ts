import { parseWorkItemResult, type WorkItemResult } from "./work-item-result.js";
import { addAbortListener } from "node:events";
import { lstatSync, realpathSync } from "node:fs";
import { lstat, opendir, realpath } from "node:fs/promises";
import { join, relative, resolve, sep, win32 } from "node:path";
import { z } from "zod";
import { thinkingLevelSchema, type Task } from "../shared/contracts.js";
import { within } from "./engineering.js";
import { AppError, errorText, newId, redactText, type Store } from "./store.js";

const MAX_WORKERS_PER_TASK = 3;
const MAX_OWNED_DIRECTORY_ENTRIES = 1_000;

const singleWorker = z.strictObject({
  name: z.string().min(1).max(80),
  assignment: z.string().min(1).max(30_000),
  thinkingLevel: thinkingLevelSchema.describe("根据本项分工选择思考档位"),
  skillIds: z.array(z.string().min(1)).optional().describe(
    "本项分工首轮需要的 Worker Skill ID，来自 read_scope.workerSkills",
  ),
});
const textList = z.array(z.string().trim().min(1));
const workItem = singleWorker.extend({
  id: z.string().trim().min(1),
  dependencies: textList.describe("本次提交中必须先成功的 WorkItem ID"),
  acceptanceCriteria: textList.min(1),
  ownedPaths: textList.describe("工作区相对文件或目录，范围不确定时传空数组以独占执行"),
  expectedArtifacts: textList.min(1),
});
const group = z.strictObject({ workItems: z.array(workItem).min(1) });
// Keep a top-level object schema for model providers. Validate the two exact
// forms before admission, including required fields on the legacy form.
export const delegationInput = singleWorker.partial().extend({ workItems: group.shape.workItems.optional() });
export const delegation = z.union([singleWorker, group]);
export type Delegation = z.infer<typeof delegation>;
export type WorkItem = z.infer<typeof workItem>;
type WorkerAssignment = z.infer<typeof singleWorker>;
type WriteRange = "inside" | "outside";
interface WriteReview {
  workItemId: string;
  workerId: string;
  goalRevision: number;
  path: string;
  range: WriteRange;
  waitingForThisItem: string[];
}

type WorkerResult = { workerId: string; result: string; report?: WorkItemResult };
type Outcome = {
  id: string;
  status: "completed" | "failed" | "blocked" | "cancelled";
  workerId?: string;
  result?: string;
  reason?: string;
  reportSource?: "tool" | "text";
};

interface Job {
  id: string;
  name: string;
  goalRevision: number;
  workerId?: string;
  status: "queued" | "starting" | "running";
  dependencies: string[];
  // A consumed category remains present with no pending path until the job settles.
  writes: Map<WriteRange, string | null>;
  controller: AbortController;
  done: Promise<Outcome>;
}

interface WorkerBlocker {
  status: Job["status"] | "admitting" | "cancelling";
  workItemId?: string;
  workerId?: string;
}

export class WorkersActive extends AppError {
  constructor(readonly blockedBy: WorkerBlocker[]) {
    super(409, "WORKERS_ACTIVE", "还有 Worker 分工未结束");
  }
}

interface Dispatch {
  task: Task & { worktree: string };
  args: Delegation;
  store: Store;
  taskSignal: AbortSignal;
  prepare(signal: AbortSignal): Promise<void>;
  checkCurrent(): void;
  execute(
    assignment: WorkerAssignment,
    signal: AbortSignal,
    started: (id: string) => void,
    work?: { item: WorkItem; prerequisites: Outcome[]; onWrite(path: string): void },
  ): Promise<WorkerResult>;
  onChange(continues?: boolean, outcome?: Outcome): void;
  onSettled?(assignment: WorkerAssignment): void;
}

function invalid(message: string): never {
  throw new AppError(400, "INVALID_WORK_ITEM", message);
}

function dependencyOrder(items: WorkItem[]) {
  const byId = new Map<string, WorkItem>();
  for (const item of items) {
    if (byId.has(item.id)) invalid(`WorkItem ID 重复：${item.id}`);
    byId.set(item.id, item);
  }
  const visiting = new Set<string>(), visited = new Set<string>(), order: WorkItem[] = [];
  function visit(item: WorkItem) {
    if (visited.has(item.id)) return;
    if (visiting.has(item.id)) invalid(`WorkItem 依赖成环：${[...visiting, item.id].join(" → ")}`);
    visiting.add(item.id);
    for (const id of item.dependencies) {
      const dependency = byId.get(id);
      if (!dependency) invalid(`${item.id} 缺少前置 WorkItem：${id}`);
      visit(dependency);
    }
    visiting.delete(item.id);
    visited.add(item.id);
    order.push(item);
  }
  for (const item of items) visit(item);
  return order;
}

// Verify only the declared directory trees, without following links.
async function hasOrdinaryContents(directories: string[], signal: AbortSignal) {
  let remaining = MAX_OWNED_DIRECTORY_ENTRIES;
  try {
    while (directories.length) {
      signal.throwIfAborted();
      const directory = directories.pop()!;
      for await (const entry of await opendir(directory)) {
        signal.throwIfAborted();
        if (--remaining < 0) return false;
        const path = join(directory, entry.name);
        const stat = await lstat(path);
        if (stat.isDirectory()) directories.push(path);
        else if (!stat.isFile() || stat.nlink > 1) return false;
      }
    }
  } catch {
    signal.throwIfAborted();
    return false;
  }
  return true;
}

// An empty footprint is exclusive. Links and patterns have an uncertain
// footprint, even if their current target is inside the shared worktree.
async function ownedPaths(root: string, paths: string[], recheckSignal?: AbortSignal) {
  const pathsWithinWorktree: string[] = [];
  const directories: string[] = [];
  let exclusive = false;
  for (const path of paths) {
    if (win32.isAbsolute(path) || /^[a-z]:/i.test(path) || path.includes("\0"))
      invalid(`需要工作区内的相对路径：${path}`);
    const parts = path.replaceAll("\\", "/").split("/").filter(p => p && p !== ".");
    if (parts.includes("..")) invalid(`路径不能包含上级目录：${path}`);
    const target = join(root, ...parts);
    let current = root;
    if (!parts.length || /[*?{}\[\]]/.test(path)) exclusive = true;
    // Backslashes are literal filename characters on POSIX. Windows also
    // accepts streams and aliases such as a trailing dot or an 8.3 name.
    if ((sep === "/" && path.includes("\\")) ||
        (sep === "\\" && parts.some(part => /[:~]|[ .]$/.test(part)))) exclusive = true;
    for (const part of parts) {
      current = join(current, part);
      try {
        const stat = await lstat(current);
        if (stat.isSymbolicLink()) {
          exclusive = true;
          within(root, await realpath(current));
        }
        if (stat.isFile() && stat.nlink > 1) exclusive = true;
        if (recheckSignal && current === target && stat.isDirectory()) directories.push(current);
      } catch (error) {
        if (error instanceof AppError) throw error;
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") exclusive = true;
        break;
      }
    }
    pathsWithinWorktree.push(relative(root, target));
  }
  if (exclusive || (recheckSignal && !await hasOrdinaryContents(directories, recheckSignal))) return [];
  return pathsWithinWorktree;
}

// Reservations conservatively treat case and Unicode variants as overlapping.
function reservationKey(path: string) {
  return path.normalize("NFC").toLowerCase();
}

function writeRange(root: string, owners: string[], path: string): WriteRange | undefined {
  const key = reservationKey(path);
  let range: WriteRange | undefined = "outside";
  for (const owner of owners) {
    if (path === owner || path.startsWith(owner + sep)) return "inside";
    const ownerKey = reservationKey(owner);
    if (key !== ownerKey && !key.startsWith(ownerKey + sep)) continue;

    // An equivalent reservation key says nothing about whether these names
    // resolve to the same file or directory on this filesystem.
    const ancestor = path.split(sep).slice(0, owner.split(sep).length).join(sep);
    try {
      const declared = lstatSync(join(root, owner), { bigint: true });
      const written = lstatSync(join(root, ancestor), { bigint: true });
      if (declared.isSymbolicLink() || written.isSymbolicLink() || !declared.ino || !written.ino) {
        range = undefined;
      } else if (declared.dev === written.dev && declared.ino === written.ino) {
        return "inside";
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") range = undefined;
    }
  }
  return range;
}

function overlap(left: string[], right: string[]) {
  return !left.length || !right.length || left.some(a => right.some(b =>
    a === b || a.startsWith(b + sep) || b.startsWith(a + sep)));
}

async function waitForDependencies(jobs: Promise<Outcome>[], signal: AbortSignal) {
  signal.throwIfAborted();
  if (!jobs.length) return [];
  let listener: ReturnType<typeof addAbortListener> | undefined;
  try {
    return await Promise.race([
      Promise.all(jobs),
      new Promise<never>((_, reject) => {
        listener = addAbortListener(signal, () => reject(signal.reason));
      }),
    ]);
  } finally {
    listener?.[Symbol.dispose]();
  }
}

export class WorkerPool {
  private active = new Set<string[]>();
  private waiting = new Set<() => void>();
  private admissions = new Set<Promise<unknown>>();
  private jobs = new Map<string, Job>();
  private worktreeOperation = false;

  get size() { return this.admissions.size + this.jobs.size; }

  private dependents(job: Job) {
    return Array.from(this.jobs.values()).filter(other => other.goalRevision === job.goalRevision &&
      other.status === "queued" && !other.controller.signal.aborted && other.dependencies.includes(job.id));
  }

  pendingWriteReviews(consume = false): WriteReview[] {
    const pending: WriteReview[] = [];
    for (const job of this.jobs.values()) {
      if (!job.workerId || job.controller.signal.aborted || !job.writes.size) continue;
      const waitingForThisItem = this.dependents(job).map(other => other.id);
      if (!waitingForThisItem.length) continue;
      for (const [range, path] of job.writes) {
        if (!path) continue;
        pending.push({ workItemId: job.id, goalRevision: job.goalRevision, workerId: job.workerId,
          path, range, waitingForThisItem });
        if (consume) job.writes.set(range, null);
      }
    }
    return pending;
  }

  acknowledgeReviews(reviews: WriteReview[]) {
    for (const review of reviews) {
      const job = this.jobs.get(review.workItemId);
      if (job?.workerId === review.workerId && job.goalRevision === review.goalRevision &&
          job.writes.get(review.range) === review.path) job.writes.set(review.range, null);
    }
  }

  private reviewWrite(job: Job, root: string, footprint: string[], path: string) {
    if (!footprint.length || this.jobs.get(job.id) !== job || job.status !== "running" ||
        job.controller.signal.aborted || job.writes.size === 2) return false;
    const target = resolve(root, path);
    const local = relative(root, target);
    if (!local || !this.dependents(job).length) return false;
    try {
      // Reject aliases and targets that disappeared between the tool result and this observation.
      if (relative(target, realpathSync.native(target)) !== "") return false;
      const stat = lstatSync(target);
      if (!stat.isFile() || stat.nlink !== 1) return false;
    } catch { return false; }
    const range = writeRange(root, footprint, local);
    if (!range || job.writes.has(range)) return false;
    job.writes.set(range, redactText(local.split(sep).join("/")));
    return true;
  }

  async drain() {
    await Promise.allSettled([...this.admissions, ...Array.from(this.jobs.values(), job => job.done)]);
  }

  requireAvailableWorktree() {
    if (this.worktreeOperation)
      throw new AppError(409, "WORKTREE_BUSY", "此 Task 的工作区正在执行正式检查或交付操作");
  }

  async exclusive<T>(action: () => Promise<T>) {
    this.requireAvailableWorktree();
    if (this.size) {
      const blockedBy: WorkerBlocker[] = Array.from(this.jobs.values(), job => ({
        workItemId: job.id, workerId: job.workerId,
        status: job.controller.signal.aborted ? "cancelling" : job.status,
      }));
      if (this.admissions.size) blockedBy.push({ status: "admitting" });
      throw new WorkersActive(blockedBy);
    }
    this.worktreeOperation = true;
    try { return await action(); }
    finally { this.worktreeOperation = false; }
  }

  private async run<T>(paths: string[], signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const cancel = () => {
        this.waiting.delete(admit);
        reject(signal.reason);
      };
      const admit = () => {
        if (this.active.size >= MAX_WORKERS_PER_TASK || [...this.active].some(other => overlap(other, paths))) return;
        this.waiting.delete(admit);
        signal.removeEventListener("abort", cancel);
        this.active.add(paths);
        resolve();
      };
      this.waiting.add(admit);
      signal.addEventListener("abort", cancel, { once: true });
      admit();
    });
    try {
      signal.throwIfAborted();
      return await run();
    } finally {
      this.active.delete(paths);
      for (const admit of this.waiting) admit();
    }
  }

  // A preceding writer can create a link while this item is waiting. Check
  // under the reservation and reacquire exclusively if the footprint widened.
  private async runOwned(root: string, item: WorkItem, footprint: string[],
    signal: AbortSignal, execute: (reservation: string[]) => Promise<WorkerResult>) {
    const result = await this.run(footprint.map(reservationKey), signal, async () => {
      const current = await ownedPaths(root, item.ownedPaths, footprint.length ? signal : undefined);
      if (footprint.length && !current.length) return undefined;
      return execute(footprint.length ? current : []);
    });
    if (result) return result;
    return this.run([], signal, async () => {
      await ownedPaths(root, item.ownedPaths);
      return execute([]);
    });
  }

  dispatch(options: Dispatch, inputSignal?: AbortSignal) {
    this.requireAvailableWorktree();
    const signal = inputSignal ? AbortSignal.any([options.taskSignal, inputSignal]) : options.taskSignal;
    const admission = this.admit(options, signal);
    this.admissions.add(admission);
    const release = () => {
      this.admissions.delete(admission);
      options.onChange();
    };
    void admission.then(release, release);
    return admission;
  }

  private async admit(options: Dispatch, signal: AbortSignal) {
    const { task, args, store } = options;
    signal.throwIfAborted();
    const assignments: { id: string; input: WorkerAssignment; item?: WorkItem }[] = "workItems" in args
      ? dependencyOrder(args.workItems).map(item => ({ id: item.id, input: item, item }))
      : [{ id: newId("WI"), input: args }];
    const root = "workItems" in args ? await realpath(task.worktree) : task.worktree;
    const paths = new Map(await Promise.all(assignments.map(async ({ id, item }) =>
      [id, item ? await ownedPaths(root, item.ownedPaths) : []] as const)));
    signal.throwIfAborted();
    await options.prepare(signal);
    signal.throwIfAborted();
    options.checkCurrent();

    const known = new Set(store.workItemOutcomes(task.id, task.goalRevision).map(item => item.id));
    for (const { id } of assignments) {
      if (known.has(id) || this.jobs.has(id)) throw new AppError(409, "WORK_ITEM_CLAIMED", `分工 ID 已受理：${id}`);
    }

    let remaining = assignments.length;
    const batch = new Map<string, Job>();
    for (const { id, input, item } of assignments) {
      const controller = new AbortController();
      const done = Promise.resolve().then(async () => {
        let outcome = await this.runJob(options, job, input, root, paths.get(id)!, batch, item);
        this.jobs.delete(id);
        --remaining;
        try {
          if (outcome.reportSource) {
            try {
              controller.signal.throwIfAborted();
              options.checkCurrent();
              this.record(store, task, job, outcome.status, outcome);
            } catch (error) {
              outcome = { id, workerId: job.workerId,
                status: controller.signal.aborted || options.taskSignal.aborted ? "cancelled" : "failed",
                reason: errorText(error).slice(0, 16_000) };
              this.record(store, task, job, outcome.status, outcome);
            }
          } else this.record(store, task, job, outcome.status, outcome);
        } finally {
          options.onSettled?.(input);
          options.onChange(remaining === 0 || controller.signal.aborted, outcome);
        }
        return outcome;
      });
      const job: Job = { id, name: input.name, goalRevision: task.goalRevision, status: "queued", controller, done,
        dependencies: item?.dependencies ?? [], writes: new Map() };
      batch.set(id, job);
      this.jobs.set(id, job);
      void done.catch(error => console.error("Worker settlement failed:", errorText(error)));
    }
    for (const job of batch.values()) this.record(store, task, job, "queued");
    return { accepted: true as const, assignmentIds: assignments.map(item => item.id), goalRevision: task.goalRevision };
  }

  private record(store: Store, task: Task, job: Job, status: string, outcome?: Outcome) {
    const event = {
      taskId: task.id, actorId: job.workerId, kind: "task" as const,
      summary: redactText(`WorkItem ${job.id} · ${status}`),
      data: {
        workItemId: job.id, workItemName: redactText(job.name), goalRevision: job.goalRevision,
        workItemStatus: status, reason: outcome?.reason, result: outcome?.result, reportSource: outcome?.reportSource,
      },
    };
    if (outcome?.reportSource) store.settleWorkItem(event, outcome.result ?? outcome.reason!);
    else store.event(event);
  }

  private async runJob(options: Dispatch, job: Job, assignment: WorkerAssignment, root: string,
    footprint: string[], batch: Map<string, Job>, item?: WorkItem): Promise<Outcome> {
    const signal = AbortSignal.any([options.taskSignal, job.controller.signal]);
    const { id } = job;
    try {
      const dependencies = await waitForDependencies(item?.dependencies.map(key => batch.get(key)!.done) ?? [], signal);
      options.checkCurrent();
      const failed = dependencies.filter(dep => dep.status !== "completed");
      if (failed.length) return { id, status: "blocked", reason: `前置项未成功：${failed.map(dep => dep.id).join(", ")}` };
      const execute = (reservation: string[]) => {
        signal.throwIfAborted();
        options.checkCurrent();
        job.status = "starting";
        this.record(options.store, options.task, job, "claimed");
        return options.execute(assignment, signal, workerId => {
          job.workerId = workerId;
          job.status = "running";
        }, item && { item, prerequisites: dependencies, onWrite: path => {
          if (!signal.aborted && this.reviewWrite(job, root, reservation, path)) options.onChange();
        } });
      };
      const result = item ? await this.runOwned(root, item, footprint, signal, execute)
        : await this.run([], signal, () => execute([]));
      signal.throwIfAborted();
      options.checkCurrent();
      if (!job.workerId || job.workerId !== result.workerId)
        throw new AppError(409, "INVALID_WORKER", "分工执行身份不匹配");
      const outcome = item ? result.report ?? parseWorkItemResult(result.result) : { status: "completed" as const, summary: result.result };
      const summary = redactText(outcome.summary).slice(0, 16_000);
      return { id, status: outcome.status, workerId: result.workerId,
        reportSource: !item ? undefined : result.report ? "tool" : "text",
        ...(outcome.status === "completed" ? { result: summary } : { reason: summary }) };
    } catch (error) {
      return { id, workerId: job.workerId, status: signal.aborted ? "cancelled" : "failed", reason: errorText(error).slice(0, 16_000) };
    }
  }

  outcomes(task: Task, store: Store) {
    return store.workItemOutcomes(task.id, task.goalRevision).map(item => {
      const job = this.jobs.get(item.id);
      if (job?.goalRevision === task.goalRevision) {
        return { ...item, workerId: job.workerId ?? item.workerId,
          status: job.controller.signal.aborted ? "cancelling" : job.status };
      }
      const status = ["claimed", "queued", "cancelling"].includes(item.status) ? "interrupted" : item.status;
      return { ...item, status };
    });
  }

  cancel(task: Task, store: Store, id: string, goalRevision: number) {
    if (task.goalRevision !== goalRevision)
      throw new AppError(409, "STALE_GOAL", "撤销请求的目标版本已变化");
    const job = this.jobs.get(id);
    if (!job || job.goalRevision !== goalRevision) {
      const settled = this.outcomes(task, store).find(item => item.id === id);
      if (!settled)
        throw new AppError(404, "WORK_ITEM_NOT_FOUND", "当前 Task 和目标版本找不到这个分工");
      return settled;
    }
    if (!job.controller.signal.aborted) {
      job.controller.abort(new DOMException("TaskLead 已请求撤销分工", "AbortError"));
      this.record(store, task, job, "cancelling");
    }
    return { id, status: "cancelling", goalRevision };
  }
}
