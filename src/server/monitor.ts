import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Usage } from "@earendil-works/pi-ai";
import type {
  Execution,
  MonitorDelivery,
  MonitorDeliveryFile,
  MonitorExecution,
  MonitorUsageState,
  Task,
  TaskMonitorView,
  TokenUsage,
} from "../shared/contracts.js";
import type { CommandRunner } from "./engineering.js";
import { now, Store, type ExecutionMonitorSnapshot } from "./store.js";
import type { ServerConfig } from "./config.js";

export interface MonitorTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number | null;
  sources: number;
  compactions: number;
  latestEntryId: string | null;
}
export interface MonitorSession {
  getEntries(): SessionEntry[];
  getSessionId(): string;
  getContextUsage():
    | { tokens: number | null; contextWindow: number; percent: number | null }
    | undefined;
}
const emptyTotals = (): MonitorTotals => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  reasoning: null,
  sources: 0,
  compactions: 0,
  latestEntryId: null,
});
// Only these formal session records carry model-attributed usage. Content,
// summaries, nested tool descriptions and costs are intentionally ignored.
function sourceUsage(entry: SessionEntry): Usage | undefined {
  if (entry.type === "message") {
    if (entry.message.role === "assistant") return entry.message.usage;
    if (entry.message.role === "toolResult") return entry.message.usage;
    return undefined;
  }
  if (entry.type === "usage") return entry.usage;
  if (entry.type === "compaction") return entry.usage;
  if (entry.type === "branch_summary") return entry.usage;
  return undefined;
}
function reported(usage: Usage) {
  return (
    usage.input > 0 ||
    usage.output > 0 ||
    usage.cacheRead > 0 ||
    usage.cacheWrite > 0 ||
    usage.totalTokens > 0
  );
}
// Recompute an absolute checkpoint from entries appended after the collected
// baseline. Re-observing the same entry can never add it twice.
export function extractMonitorTotals(
  entries: SessionEntry[],
  baseline: ReadonlySet<string>,
): MonitorTotals {
  const totals = emptyTotals();
  let reasoningKnown = true;
  let reasoning = 0;
  const seen = new Set<string>();
  for (const entry of entries) {
    if (baseline.has(entry.id) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    totals.latestEntryId = entry.id;
    if (entry.type === "compaction") totals.compactions++;
    const usage = sourceUsage(entry);
    if (!usage || !reported(usage)) continue;
    totals.sources++;
    totals.input += usage.input;
    totals.output += usage.output;
    totals.cacheRead += usage.cacheRead;
    totals.cacheWrite += usage.cacheWrite;
    if (usage.reasoning === undefined) reasoningKnown = false;
    else reasoning += usage.reasoning;
  }
  totals.reasoning = reasoningKnown && totals.sources > 0 ? reasoning : null;
  return totals;
}

export class ExecutionMonitorCollector {
  private baseline: Set<string>;
  private baselineEntryId: string | null;
  private scheduled = false;
  private stopped = false;
  private finishedAt: string | null = null;
  private contextTokens: number | null = null;
  private contextWindow: number | null = null;
  private contextSampledAt: string | null = null;
  constructor(
    private store: Store,
    private execution: Execution,
    private session: MonitorSession,
  ) {
    const existing = session.getEntries();
    this.baseline = new Set(existing.map((entry) => entry.id));
    this.baselineEntryId = existing.at(-1)?.id ?? null;
    this.sample(this.contextSnapshot());
  }
  private contextSnapshot() {
    try {
      const usage = this.session.getContextUsage();
      if (!usage) return false;
      this.contextTokens = usage.tokens;
      this.contextWindow = usage.contextWindow;
      this.contextSampledAt = now();
      return true;
    } catch {
      return false;
    }
  }
  startRun() {
    if (this.stopped) return;
    this.finishedAt = null;
    this.sample(this.contextSnapshot());
  }
  // Coalesce notifications that arrive before the SDK appends its session
  // entries: the microtask reads the final entry list once.
  schedule() {
    if (this.stopped || this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.sample(this.contextSnapshot());
    });
  }
  finishRun() {
    if (this.stopped) return;
    this.finishedAt = now();
    this.sample(this.contextSnapshot());
  }
  stop() {
    this.stopped = true;
  }
  private sample(contextUpdated: boolean) {
    if (this.stopped) return;
    if (!contextUpdated) this.contextSnapshot();
    const previous = this.store.monitorSnapshot(this.execution.id);
    let totals: MonitorTotals;
    let incomplete = false;
    try {
      totals = extractMonitorTotals(this.session.getEntries(), this.baseline);
    } catch {
      incomplete = true;
      totals = previous
        ? {
            input: previous.input,
            output: previous.output,
            cacheRead: previous.cacheRead,
            cacheWrite: previous.cacheWrite,
            reasoning: previous.reasoning,
            sources: previous.sources,
            compactions: previous.compactions,
            latestEntryId: previous.latestEntryId,
          }
        : emptyTotals();
    }
    this.store.saveMonitorSnapshot({
      executionId: this.execution.id,
      taskId: this.execution.taskId!,
      sessionId: this.session.getSessionId(),
      baselineEntryId: this.baselineEntryId,
      latestEntryId: totals.latestEntryId,
      startedAt: this.execution.createdAt,
      sampledAt: now(),
      finishedAt: this.finishedAt,
      input: totals.input,
      output: totals.output,
      cacheRead: totals.cacheRead,
      cacheWrite: totals.cacheWrite,
      reasoning: totals.reasoning,
      sources: totals.sources,
      compactions: totals.compactions,
      contextTokens: this.contextTokens,
      contextWindow: this.contextWindow,
      contextSampledAt: this.contextSampledAt,
      incomplete,
    });
  }
}

function tokenUsage(snapshot: ExecutionMonitorSnapshot): TokenUsage | null {
  if (!snapshot.sources) return null;
  const inputTotal =
    snapshot.input + snapshot.cacheRead + snapshot.cacheWrite;
  return {
    input: snapshot.input,
    output: snapshot.output,
    cacheRead: snapshot.cacheRead,
    cacheWrite: snapshot.cacheWrite,
    inputTotal,
    total: inputTotal + snapshot.output,
    hitRate: inputTotal > 0 ? (snapshot.cacheRead / inputTotal) * 100 : null,
    reasoning: snapshot.reasoning,
  };
}
function sumUsage(rows: MonitorExecution[]): TokenUsage | null {
  const recorded = rows.filter(
    (row): row is MonitorExecution & { usage: TokenUsage } => !!row.usage,
  );
  if (!recorded.length) return null;
  const inputTotal = recorded.reduce(
    (value, row) => value + row.usage.inputTotal,
    0,
  );
  const cacheRead = recorded.reduce((value, row) => value + row.usage.cacheRead, 0);
  return {
    input: recorded.reduce((value, row) => value + row.usage.input, 0),
    output: recorded.reduce((value, row) => value + row.usage.output, 0),
    cacheRead,
    cacheWrite: recorded.reduce((value, row) => value + row.usage.cacheWrite, 0),
    inputTotal,
    total: recorded.reduce((value, row) => value + row.usage.total, 0),
    hitRate: inputTotal > 0 ? (cacheRead / inputTotal) * 100 : null,
    reasoning:
      rows.every((row) => row.usage?.reasoning != null) &&
      rows.every((row) => row.usage)
        ? recorded.reduce((value, row) => value + (row.usage.reasoning ?? 0), 0)
        : null,
  };
}

export function buildMonitorView(
  store: Store,
  task: Task,
  delivery: MonitorDelivery,
): TaskMonitorView {
  const { executions, snapshots, events, modelActivity } = store.monitorData(task.id);
  const snapshotByExecution = new Map(
    snapshots.map((snapshot) => [snapshot.executionId, snapshot]),
  );
  const rows: MonitorExecution[] = [];
  for (const execution of executions) {
    if (execution.role === "main") continue;
    const snapshot = snapshotByExecution.get(execution.id);
    const usage = snapshot ? tokenUsage(snapshot) : null;
    const end = snapshot?.finishedAt
      ? snapshot.finishedAt
      : execution.status === "running"
        ? null
        : execution.updatedAt;
    const step = events.findLast(
      (event) =>
        event.actorId === execution.id &&
        !event.data.hideFromLog &&
        (event.kind === "tool" ||
          event.kind === "message" ||
          event.kind === "test" ||
          event.kind === "error"),
    );
    rows.push({
      id: execution.id,
      taskId: execution.taskId,
      sessionId: execution.sessionId,
      role: execution.role,
      name: execution.name,
      model: execution.model,
      thinkingLevel: execution.thinkingLevel,
      status: execution.status,
      usageStatus: usage
        ? "recorded"
        : execution.status === "running"
          ? "waiting"
          : "unrecorded",
      usage,
      context:
        snapshot?.contextSampledAt && snapshot.contextWindow != null
          ? {
              tokens: snapshot.contextTokens,
              window: snapshot.contextWindow,
              percent:
                snapshot.contextTokens == null ||
                snapshot.contextWindow <= 0
                  ? null
                  : (snapshot.contextTokens / snapshot.contextWindow) * 100,
              sampledAt: snapshot.contextSampledAt,
            }
          : null,
      compactions: snapshot ? snapshot.compactions : null,
      currentStep: step?.summary ?? null,
      elapsedMs: Math.max(
        0,
        new Date(end ?? now()).getTime() -
          new Date(execution.createdAt).getTime(),
      ),
      finishedAt: end,
      incomplete: snapshot?.incomplete ?? false,
      modelActivity: modelActivity.get(execution.id) ?? { collection: "unrecorded", attempts: [], phases: [] },
    });
  }
  const recorded = rows.filter((row) => row.usage).length;
  const complete =
    rows.length > 0 &&
    recorded === rows.length &&
    rows.every((row) => !row.incomplete);
  let state: MonitorUsageState;
  if (!rows.length)
    state = task.status === "queued" ? "not_started" : "waiting";
  else if (!recorded)
    state = rows.some((row) => row.usageStatus === "waiting")
      ? "waiting"
      : "unrecorded";
  else state = complete ? "recorded" : "partial";
  return {
    taskId: task.id,
    title: task.title,
    status: task.status,
    sampledAt: now(),
    state,
    usage: sumUsage(rows),
    coverage: { recorded, total: rows.length, complete },
    executions: rows,
    delivery,
  };
}

// File projection only reads trusted boundaries: the task's base branch point
// before integration, and each integration merge's first-parent diff after it.
export async function deliveryEvidence(
  store: Store,
  runner: CommandRunner,
  config: ServerConfig,
  task: Task,
): Promise<MonitorDelivery> {
  const files: MonitorDeliveryFile[] = [];
  const notes: string[] = [];
  const seen = new Set<string>();
  const add = (path: string, source: string) => {
    if (!path || seen.has(path)) return;
    seen.add(path);
    files.push({ path, source });
  };
  const git = async (cwd: string, args: string[]) => {
    const result = await runner.exec(
      task.id,
      cwd,
      "git",
      ["--no-optional-locks", ...args],
      { silent: true },
    );
    if (result.exitCode)
      throw new Error(result.output || "Git 读取失败");
    return result.output;
  };
  const names = (output: string) =>
    output.split("\0").filter(Boolean);
  const statusNames = (output: string) => {
    const parts = output.split("\0");
    const result: string[] = [];
    for (let index = 0; index < parts.length; index++) {
      const entry = parts[index]!;
      if (!entry || entry.length < 4) continue;
      const code = entry.slice(0, 2);
      const path = entry.slice(3);
      if (code.includes("R") || code.includes("C")) {
        // `-z` reverses rename fields: new path first, then the old path.
        result.push(path);
        index++;
      } else result.push(path);
    }
    return result;
  };
  let complete = true;
  // Historical integration references still define the trusted boundary after
  // a goal change clears task.mergeSha; never fall back to baseSha then, since
  // the worktree may already contain another task's merged files.
  const integrations = store.taskIntegrationIds(task.id);
  const boundary = task.mergeSha ?? integrations.at(-1) ?? null;
  if (boundary) {
    if (!integrations.length) integrations.push(boundary);
    for (const sha of integrations) {
      try {
        const diff = await git(config.project, [
          "diff",
          "--name-only",
          "-z",
          `${sha}^1`,
          sha,
          "--",
        ]);
        for (const path of names(diff)) add(path, `integration:${sha}`);
      } catch {
        complete = false;
        notes.push(`无法确认整合 ${sha.slice(0, 10)} 的文件边界`);
      }
    }
    if (task.worktree) {
      try {
        const diff = await git(task.worktree, [
          "diff",
          "--name-only",
          "-z",
          boundary,
          "HEAD",
          "--",
        ]);
        for (const path of names(diff)) add(path, "workspace");
        const status = await git(task.worktree, [
          "status",
          "--porcelain=v1",
          "-z",
          "--untracked-files=all",
        ]);
        for (const path of statusNames(status)) add(path, "workspace");
      } catch {
        complete = false;
        notes.push("工作区不可用，整合后的新变更无法确认");
      }
    } else {
      complete = false;
      notes.push("工作区不可用，整合后的新变更无法确认");
    }
  } else if (!task.worktree || !task.baseSha) {
    complete = false;
    notes.push("工作区或任务起点不可用，无法确认文件变更");
  } else {
    try {
      const diff = await git(task.worktree, [
        "diff",
        "--name-only",
        "-z",
        task.baseSha,
        "--",
      ]);
      for (const path of names(diff)) add(path, "workspace");
      const status = await git(task.worktree, [
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=all",
      ]);
      for (const path of statusNames(status)) add(path, "workspace");
    } catch {
      complete = false;
      notes.push("无法读取任务工作区，文件清单不可提供");
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return {
    files,
    filesComplete: complete,
    filesNote: notes.length ? notes.join("；") : null,
    checks: store.checks(task.id),
    currentSha: task.commitSha ?? task.mergeSha,
    goalRevision: task.goalRevision,
    result: task.result,
    status: task.status,
  };
}
