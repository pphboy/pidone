import { expect, it } from "vitest";
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { assertPair, buildIdentity, measure } from "../scripts/harness-comparison.js";
import { taskFixture, tempDir } from "./helpers.js";
import { Store } from "../src/server/store.js";
import { buildMonitorView } from "../src/server/monitor.js";
import { ModelActivityCollector } from "../src/server/model-activity.js";

it("pins comparable policy and input across independent builds, fixing runtime in roles mode", async () => {
  const old = { material: "tree", thinking: "low", model: "fixture", runtime: "old", harness: "original", policy: "locked" };
  const current = { ...old, runtime: "new", harness: "candidate" };
  expect(current.harness).not.toEqual(old.harness);
  expect(() => assertPair("end-to-end", old, current)).not.toThrow();
  expect(() => assertPair("roles", old, current)).toThrow("runtime");
  expect(() => assertPair("roles", { ...old, runtime: current.runtime }, current)).not.toThrow();
  for (const key of ["material", "thinking", "model", "policy"])
    expect(() => assertPair("end-to-end", old, { ...current, [key]: "changed" })).toThrow(key);
});

it("checks the compiled intervention and settlement policy against its source and the matching build", async () => {
  const root = await tempDir();
  const build = async () => {
    await promisify(execFile)(process.execPath, [resolve("node_modules/tsup/dist/cli-default.js"),
      "scripts/comparison-runtime.ts", "--format", "esm", "--target", "node24", "--out-dir", "dist/server"], { cwd: root });
    return { ...await buildIdentity(root), material: "tree", thinking: "low", model: "fixture" };
  };
  try {
    await mkdir(join(root, "scripts"));
    for (const file of ["package.json", "tsconfig.json", "scripts/comparison-runtime.ts"])
      await cp(file, join(root, file));
    await symlink(resolve("node_modules"), join(root, "node_modules"), "junction");
    for (const dir of ["server", "shared"]) await cp("src/" + dir, join(root, "src", dir), { recursive: true });
    await cp("src/harness", join(root, "dist/harness"), { recursive: true });
    const original = await build();
    const entry = join(root, "dist/server/comparison-runtime.js");
    const bundle = await readFile(entry, "utf8");
    await writeFile(entry, bundle.replace("streamIntervention = true", "streamIntervention = false"));
    await expect(buildIdentity(root)).rejects.toThrow("does not match");
    await writeFile(entry, bundle);

    for (const [file, from, to] of [
      ["agents", "streamIntervention = true", "streamIntervention = false"],
      ["model-stream", "90_000", "120_000"],
      ["runtime", "background: true", "background: false"],
      ["runtime", "background: options.background", "background: false"],
      ["runtime", "report: submission.result()", "report: undefined"],
      ["store", "worker.result !== null", "false"],
    ] as const) {
      const path = join(root, "src/server/" + file + ".ts");
      const source = await readFile(path, "utf8");
      expect(source).toContain(from);
      await writeFile(path, source.replace(from, to));
      if (file === "agents") await expect(buildIdentity(root)).rejects.toThrow("does not match");
      const changed = await build();
      expect(() => assertPair("end-to-end", original, changed)).toThrow("policy");
      await writeFile(path, source);
    }
    const scope = join(root, "src/server/scope-evidence.ts");
    await writeFile(scope, (await readFile(scope, "utf8")).replace("10_000", "9_999"));
    const projection = await build();
    expect(projection.runtime).not.toBe(original.runtime);
    expect(() => assertPair("end-to-end", original, projection)).not.toThrow();
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("keeps paused and overlapping time out of task totals and reports retry, failure and handoff separately", () => {
  let clock = 100;
  const store = new Store(":memory:", { wallNow: () => clock, monotonicNow: () => clock });
  try {
    const task = store.insertTask(taskFixture(store, { status: "queued" }));
    store.patchTask(task.id, { status: "running" });
    clock += 500;
    store.patchTask(task.id, { status: "paused" });
    clock += 5000;
    store.patchTask(task.id, { status: "running" });
    const sessionId = store.createSession("fixture", task.id).id;
    for (const id of ["a", "b", "c"]) {
      store.putExecution({ id, sessionId, name: id, taskId: task.id, role: "worker", status: "running",
        model: "fixture", thinkingLevel: "low", assignment: "private input", result: null,
        createdAt: task.createdAt, updatedAt: task.createdAt });
      const collector = new ModelActivityCollector(store.modelActivity, { taskId: task.id, executionId: id });
      if (id === "a") {
        collector.startAttempt("delegation", true).finish("disconnect");
        collector.scheduleRetry(false);
      }
      collector.startAttempt("delegation", true).finish("stop");
    }
    clock += 300;
    const ended = store.patchTask(task.id, { status: "paused" });
    const view = buildMonitorView(store, ended, { files: [], filesComplete: true, filesNote: null, checks: [],
      currentSha: null, goalRevision: 1, status: ended.status, result: null });
    const events = store.taskExportEvents(task.id);
    const stamp = (ms: number) => new Date(ms).toISOString();
    const starts = events.filter(e => e.role === "worker");
    for (const [i, ms] of [150, 180, 430].entries()) {
      const row = starts[i]!;
      row.createdAt = stamp(ms);
      events.push({ ...row, kind: "task", data: { workItemStatus: "completed" }, createdAt: stamp([400, 420, 500][i]!) });
    }
    const report = measure(ended, events, view, [{ id: "c", chars: 22, prerequisites: ["a", "b"] }]);
    expect(report).toMatchObject({ elapsedMs: 800, calls: 4, successful: 3, failed: 1, retries: 1, peak: 2,
      firstWorkerMs: 50, handoffs: [{ id: "c", gapMs: 10 }] });
    expect(JSON.stringify(report)).not.toContain("private input");
  } finally { store.close(); }
});
