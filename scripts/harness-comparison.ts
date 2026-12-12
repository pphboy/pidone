import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import ts from "typescript";
import type { Task, TaskEvent, TaskMonitorView } from "../src/shared/contracts.js";

async function digest(root: string, paths: string[]) {
  const hash = createHash("sha256");
  for (const path of paths.sort()) hash.update(path).update("\0").update(await readFile(join(root, path))).update("\0");
  return hash.digest("hex");
}

export async function runtimeDigest(root: string) {
  return createHash("sha256").update(await readFile(join(root, runtimeEntry))).digest("hex");
}

export const runtimeEntry = "dist/server/comparison-runtime.js";

// Cover lead scheduling, Worker admission and settlement while allowing the rest of
// Runtime and Store (including the evidence projection) to differ.
function methods(source: string, className: string, names: string[]) {
  const file = ts.createSourceFile("policy.ts", source, ts.ScriptTarget.Latest, true);
  const owner = file.statements.filter(ts.isClassDeclaration).find(node => node.name?.text === className);
  if (!owner) throw Error("Missing comparison class " + className);
  return names.map(name => {
    const method = owner.members.find(node => ts.isMethodDeclaration(node) && node.name.getText() === name);
    if (!method) throw Error("Missing comparison method " + className + "." + name);
    return method.getText();
  }).join("\n");
}

// Recover the exact compilation inputs from a clean build, not from files
// sitting next to a possibly stale or modified bundle.
async function verifiedPolicy(root: string) {
  const dir = await mkdtemp(join(tmpdir(), "pidone-comparison-"));
  try {
    const require = createRequire(resolve(root, "package.json"));
    const cli = join(dirname(require.resolve("tsup/package.json")), require("tsup/package.json").bin.tsup);
    await promisify(execFile)(process.execPath, [cli, "scripts/comparison-runtime.ts", "--format", "esm",
      "--target", "node24", "--out-dir", dir, "--sourcemap"], { cwd: root });
    const output = join(dir, "comparison-runtime.js");
    const compiled = (await readFile(output, "utf8")).replace(/\/\/# sourceMappingURL=comparison-runtime\.js\.map\s*$/, "");
    const runtime = await runtimeDigest(root);
    if (runtime !== createHash("sha256").update(compiled).digest("hex"))
      throw Error("Comparison runtime does not match its source. Rebuild " + root);
    const map: { sources: string[]; sourcesContent: string[] } = JSON.parse(await readFile(output + ".map", "utf8"));
    const inputs = new Map(map.sources.map((path, i) => [resolve(dir, path), map.sourcesContent[i]]));
    // The re-export-only entry has no generated statements in the source map.
    const policy = createHash("sha256").update(await readFile(join(root, "scripts/comparison-runtime.ts"))).update("\0");
    for (const name of ["agents", "model-transport", "model-retry", "model-stream", "model-repetition", "model-activity",
      "model-activity-store", "worker-dispatch", "work-item-result", "runtime", "store"]) {
      const source = inputs.get(resolve(root, "src/server", name + ".ts"));
      if (!source) throw Error("Missing compiled comparison input " + name);
      const content = name === "runtime" ? methods(source, "Runtime", ["runScheduledLead", "runLeadTurn", "delegate", "runWorker"])
        : name === "store" ? methods(source, "Store", ["settleWorkItem"]) : source;
      policy.update(name).update("\0").update(content).update("\0");
    }
    return { runtime, policy: policy.digest("hex") };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function harnessDigest(root: string) {
  const harness = join(root, "dist/harness");
  const entries = await readdir(harness, { recursive: true, withFileTypes: true });
  const files = entries.filter(e => e.isFile()).map(e => join(e.parentPath.slice(harness.length + 1), e.name));
  return digest(harness, files);
}

export async function buildIdentity(root: string) {
  return { ...await verifiedPolicy(root), harness: await harnessDigest(root) };
}

export type Identity = Awaited<ReturnType<typeof buildIdentity>> & {
  material: string; model: string; thinking: string;
};

export function assertPair(mode: "roles" | "end-to-end", first: Identity, second: Identity) {
  for (const key of ["material", "model", "thinking", "policy"] as const)
    if (first[key] !== second[key]) throw new Error("Unmatched " + key);
  if (mode === "roles" && first.runtime !== second.runtime) throw new Error("Unmatched role comparison runtime");
}

export interface PromptMeasure {
  id: string;
  chars: number;
  requestedLevel?: string;
  workItemId?: string;
  prerequisites?: string[];
}

export function measure(task: Task, events: TaskEvent[], monitor: TaskMonitorView, inputs: PromptMeasure[]) {
  const started = events.find(e => e.kind === "task" && (e.data.task as Task | undefined)?.status === "running");
  const origin = started && (started.data.task as Task).elapsed;
  const calls = monitor.executions.flatMap(e => e.modelActivity?.attempts ?? []);
  const successful = calls.filter(a => a.outcome === "stop" || a.outcome === "tool_use" || a.outcome === "length");
  const failed = calls.filter(a => a.outcome && ["stalled", "disconnect", "repeated", "invalid_arguments", "error"].includes(a.outcome));
  const elapsed = (items: typeof calls) => items.reduce((sum, a) => sum + a.elapsedMs, 0);
  const workers = monitor.executions.filter(e => e.role === "worker").map(worker => {
    const rows = events.filter(e => e.actorId === worker.id);
    const start = rows.find(e => e.kind === "agent" && (e.data.execution as { assignment?: string })?.assignment);
    const terminal = rows.find(e => e.kind === "task" && ["failed", "blocked", "completed", "cancelled"].includes(String(e.data.workItemStatus)));
    const receipt = rows.find(e => e.data.toolName === "submit_work_item_result" && e.kind === "tool" && e.data.phase === "end");
    return { id: worker.id, level: worker.thinkingLevel, execution: worker.status, start: start?.createdAt, startSeq: start?.seq,
      receipt: receipt?.seq, status: terminal?.data.workItemStatus, end: terminal?.createdAt, endSeq: terminal?.seq };
  });
  const starts = workers.flatMap(w => w.start ? [Date.parse(w.start)] : []);
  const peak = Math.max(0, ...starts.map(time => workers.filter(w => w.start && w.end &&
    Date.parse(w.start) <= time && time < Date.parse(w.end)).length));
  const handoffs = workers.flatMap(w => {
    const ids = inputs.find(input => input.id === w.id)?.prerequisites;
    if (!w.start || !ids?.length) return [];
    const ends = ids.map(id => workers.find(other => other.id === id && other.status === "completed")?.end);
    const gapMs = ends.every(Boolean) ? Date.parse(w.start) - Math.max(...ends.map(end => Date.parse(end!))) : null;
    return [{ id: w.id, prerequisites: ids, gapMs }];
  });
  const checks = monitor.delivery.checks.map(({ id, kind, exitCode, goalRevision, codeSha }) =>
    ({ id, kind, exitCode, goalRevision, codeSha }));
  return {
    taskId: task.id, status: task.status, goalRevision: task.goalRevision, baseSha: task.baseSha,
    elapsedMs: task.elapsed?.state === "recorded" ? task.elapsed.accumulatedMs : null, calls: calls.length, retries: calls.filter(a => a.retryOf != null).length,
    successful: successful.length, successMs: elapsed(successful), failed: failed.length, failureMs: elapsed(failed),
    cancelled: calls.filter(a => a.outcome === "cancelled").length, incomplete: calls.filter(a => a.state !== "ended").length,
    compactions: monitor.executions.map(e => e.compactions), coverage: monitor.coverage, tokens: monitor.usage,
    firstWorkerMs: starts.length && origin?.state === "recorded" && origin.runningSince
      ? Math.min(...starts) - Date.parse(origin.runningSince) : null,
    peak, handoffs, inputs, workers, checks, commitSha: task.commitSha, mergeSha: task.mergeSha, delivery: events.find(e => e.kind === "delivery")?.seq,
  };
}
