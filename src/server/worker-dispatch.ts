import { lstat, opendir, realpath } from "node:fs/promises";
import { join, relative, sep, win32 } from "node:path";
import { z } from "zod";
import { thinkingLevelSchema, type Task } from "../shared/contracts.js";
import { within } from "./engineering.js";
import { AppError, errorText, redactText, type Store } from "./store.js";

const MAX_WORKERS_PER_TASK = 3;
const MAX_OWNED_DIRECTORY_ENTRIES = 1_000;

const singleWorker = z.strictObject({
  name: z.string().min(1).max(80),
  assignment: z.string().min(1).max(30_000),
  thinkingLevel: thinkingLevelSchema.describe("根据本项分工选择思考档位"),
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
export type WorkItem = z.infer<typeof workItem>;

const workItemResultSchema = z.strictObject({
  status: z.enum(["completed", "failed", "blocked"]),
  summary: z.string().trim().min(1),
});
export const workItemResultJsonSchema = z.toJSONSchema(workItemResultSchema);

type WorkerResult = { workerId: string; result: string };
type Outcome = {
  id: string;
  status: "completed" | "failed" | "blocked" | "cancelled";
  workerId?: string;
  result?: string;
  reason?: string;
};

function parseWorkItemResult(reply: string) {
  let value: unknown;
  try { value = JSON.parse(reply); }
  catch { /* Non-JSON replies fail the same schema check. */ }
  const parsed = workItemResultSchema.safeParse(value);
  if (!parsed.success)
    throw new AppError(502, "INVALID_WORK_ITEM_RESULT", "Worker 未返回有效的 WorkItem 状态和摘要");
  return parsed.data;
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
  const keys: string[] = [];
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
    keys.push(relative(root, target).normalize("NFC").toLowerCase());
  }
  if (exclusive || (recheckSignal && !await hasOrdinaryContents(directories, recheckSignal))) return [];
  return keys;
}

function overlap(left: string[], right: string[]) {
  return !left.length || !right.length || left.some(a => right.some(b =>
    a === b || a.startsWith(b + sep) || b.startsWith(a + sep)));
}

export class WorkerPool {
  private active = new Set<string[]>();
  private waiting = new Set<() => void>();
  private reserved = new Set<string>();

  async run<T>(paths: string[], signal: AbortSignal, run: () => Promise<T>): Promise<T> {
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
    signal: AbortSignal, execute: () => Promise<WorkerResult>) {
    const result = await this.run(footprint, signal, async () => {
      const current = await ownedPaths(root, item.ownedPaths, footprint.length ? signal : undefined);
      if (footprint.length && !current.length) return undefined;
      return execute();
    });
    if (result) return result;
    return this.run([], signal, async () => {
      await ownedPaths(root, item.ownedPaths);
      return execute();
    });
  }

  async dispatch(
    task: Task, items: WorkItem[], store: Store, signal: AbortSignal,
    prepare: () => Promise<void>, checkCurrent: () => void,
    execute: (item: WorkItem, prerequisites: Outcome[], created: (id: string) => void) => Promise<WorkerResult>) {
    const order = dependencyOrder(items);
    const root = await realpath(task.worktree!);
    const paths = new Map(await Promise.all(items.map(async item =>
      [item.id, await ownedPaths(root, item.ownedPaths)] as const)));
    checkCurrent();
    await prepare();
    checkCurrent();
    const claimed = store.claimedWorkItems(task.id, task.goalRevision);
    for (const { id } of items) {
      if (claimed.has(id) || this.reserved.has(id))
        throw new AppError(409, "WORK_ITEM_CLAIMED", `WorkItem 已认领：${id}`);
    }
    for (const { id } of items) this.reserved.add(id);
    const jobs = new Map<string, Promise<Outcome>>();
    const record = (id: string, status: Outcome["status"] | "claimed", workerId?: string, reason?: string) =>
      store.event({ taskId: task.id, actorId: workerId, kind: "task", summary: `WorkItem ${id} · ${status}`,
        data: { workItemId: id, goalRevision: task.goalRevision, workItemStatus: status, reason } });
    const processItem = async (item: WorkItem): Promise<Outcome> => {
      let workerId: string | undefined;
      let outcome: Outcome;
      const dependencies = await Promise.all(item.dependencies.map(id => jobs.get(id)!));
      try {
        checkCurrent();
        const failed = dependencies.filter(dep => dep.status !== "completed");
        if (failed.length) {
          outcome = { id: item.id, status: "blocked", reason: `前置项未成功：${failed.map(d => d.id).join(", ")}` };
        } else {
          const result = await this.runOwned(root, item, paths.get(item.id)!, signal, () => {
            checkCurrent();
            record(item.id, "claimed");
            return execute(item, dependencies, id => { workerId = id; });
          });
          checkCurrent();
          const { status, summary } = parseWorkItemResult(result.result);
          const publicSummary = redactText(summary).slice(0, 16_000);
          outcome = {
            id: item.id, workerId: result.workerId, status,
            ...(status === "completed" ? { result: publicSummary } : { reason: publicSummary }),
          };
        }
      } catch (error) {
        outcome = { id: item.id, workerId, status: signal.aborted ? "cancelled" : "failed", reason: errorText(error) };
      }
      record(item.id, outcome.status, outcome.workerId, outcome.reason);
      return outcome;
    };
    try {
      for (const item of order) jobs.set(item.id, processItem(item));
      const settled = await Promise.allSettled(items.map(item => jobs.get(item.id)!));
      checkCurrent();
      return { results: settled.map(entry => {
        if (entry.status === "rejected") throw entry.reason;
        return entry.value;
      }) };
    } finally {
      for (const { id } of items) this.reserved.delete(id);
    }
  }
}
