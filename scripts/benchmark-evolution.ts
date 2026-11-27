// Controlled real-Git benchmark. No existing project data is touched.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { exec } from "../tests/helpers.js";
import { taskFixture, testConfig } from "../tests/helpers.js";
import { Store } from "../src/server/store.js";
import { CommandRunner } from "../src/server/engineering.js";
import { readEvolution } from "../src/server/evolution.js";
import { Runtime } from "../src/server/runtime.js";
import { buildServer } from "../src/server/app.js";
import { registerRuntimeRoutes } from "../src/server/routes.js";
import { loadSettings } from "../src/server/config.js";
import { chromium } from "playwright";

const count = Number(process.argv[2] ?? 30), repeats = Number(process.argv[3] ?? 5);
if (!Number.isInteger(count) || count < 1 || !Number.isInteger(repeats) || repeats < 1) throw new Error("Usage: tsx scripts/benchmark-evolution.ts [tasks>=1] [repeats>=1]");
const root = await mkdtemp(join(tmpdir(), "pidone-evolution-bench-"));
const project = join(root, "project"), store = new Store(":memory:"), runner = new CommandRunner(store);
const git = async (cwd: string, ...args: string[]) => (await exec("git", ["-c", "user.name=Benchmark", "-c", "user.email=benchmark@localhost", "-c", "commit.gpgsign=false", ...args], { cwd })).stdout.trim();
try {
  await exec("git", ["init", "-q", "--initial-branch=main", project]);
  await writeFile(join(project, "initial"), "initial");
  await git(project, "add", "."); await git(project, "commit", "-qm", "initial");
  const base = await git(project, "rev-parse", "HEAD");
  // 30-task case: 16 parallel integrated tasks (14 with two commits), 14 empty;
  // plus one project commit = 48 distinct returned nodes.
  for (let i = 0; i < count; i++) {
    const task = store.insertTask(taskFixture(store, { title: `Benchmark task ${i + 1}`, status: "running", baseSha: base, baseBranch: "main", createdAt: new Date(1_700_000_000_000 + i).toISOString() }));
    const worktree = join(root, `worktree-${i}`);
    await git(project, "worktree", "add", "-q", "-b", `bench-${i}`, worktree, base);
    const commits = i < Math.ceil(count * 16 / 30) ? (i < Math.ceil(count * 14 / 30) ? 2 : 1) : 0;
    for (let n = 0; n < commits; n++) {
      const filename = `task-${i}`;
      await writeFile(join(worktree, filename), `${n}`);
      await git(worktree, "add", filename); await git(worktree, "commit", "-qm", `task ${i} update ${n}`);
    }
    let mergeSha: string | null = null;
    if (commits) {
      await git(project, "merge", "--no-ff", "-qm", `integrate ${i}`, `bench-${i}`);
      mergeSha = await git(project, "rev-parse", "HEAD");
      await git(worktree, "merge", "--ff-only", "-q", mergeSha);
    }
    store.patchTask(task.id, { worktree, mergeSha, commitSha: mergeSha, implementationStarted: commits > 0 });
  }
  await writeFile(join(project, "project-update"), "project");
  await git(project, "add", "."); await git(project, "commit", "-qm", "project update");
  const original = runner.exec.bind(runner);
  const samples = [];
  for (let i = 0; i < repeats; i++) {
    const distribution: Record<string, number> = {};
    let gitMs = 0;
    runner.exec = async (...args: Parameters<typeof runner.exec>) => {
      const words = args[3] as string[];
      const key = words[0] === "--no-optional-locks" ? words[1]! : words[0]!;
      distribution[key] = (distribution[key] ?? 0) + 1;
      const start = performance.now();
      try { return await original(...args); } finally { gitMs += performance.now() - start; }
    };
    const start = performance.now();
    const view = await readEvolution(testConfig(project, root, 4310), store, runner);
    samples.push({ totalMs: +(performance.now() - start).toFixed(2), gitMs: +gitMs.toFixed(2), calls: Object.values(distribution).reduce((a, b) => a + b, 0), distribution, nodes: view.updates.length, tasks: view.tasks.length, unavailable: view.tasks.filter(row => row.historyUnavailable).length });
  }
  const browserSamples = [], refreshSamples = [];
  if (process.argv.includes("--browser")) {
    const port = Number(process.env.PIDONE_BENCH_PORT ?? 4499);
    const config = testConfig(project, root, port);
    await loadSettings(config);
    const runtime = new Runtime(config, store), app = await buildServer(config, store, { logger: false });
    registerRuntimeRoutes(app, runtime);
    app.post("/__bench/notify", async () => {
      const task = store.listTasks()[0]!;
      store.event({ taskId: task.id, kind: "delivery", summary: "benchmark refresh", data: {} });
      return { ok: true };
    });
    await app.listen({ host: "127.0.0.1", port });
    const browser = await chromium.launch({ headless: true });
    try {
      for (let i = 0; i < repeats; i++) {
        const initialTip = await git(project, "rev-parse", "HEAD");
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: "zh-CN" });
        await page.goto(`http://127.0.0.1:${port}`);
        const button = page.getByRole("button", { name: "任务演进", exact: true });
        await button.waitFor();
        await page.evaluate(({ expected, tip }) => {
          performance.clearResourceTimings();
          document.querySelectorAll("button").forEach(button => {
            if (button.textContent?.trim() === "任务演进") button.addEventListener("click", () => performance.mark("evolution-click"), { once: true });
          });
          (window as unknown as { graphPaint: Promise<number> }).graphPaint = new Promise(resolve => {
            const observer = new MutationObserver(() => {
              if (document.querySelectorAll(".evolution-world .tree-task").length < expected || !document.querySelector(`path[data-to="${tip}"]`)) return;
              observer.disconnect();
              requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())));
            });
            observer.observe(document.body, { childList: true, subtree: true });
          });
        }, { expected: count, tip: initialTip });
        await button.click();
        const timings = await page.evaluate(async () => {
          const rendered = await (window as unknown as { graphPaint: Promise<number> }).graphPaint;
          const request = performance.getEntriesByType("resource").find(entry => entry.name.endsWith("/api/evolution")) as PerformanceResourceTiming | undefined;
          if (!request) throw new Error("No evolution request");
          return { click: performance.getEntriesByName("evolution-click")[0]!.startTime, requestStart: request.startTime, responseEnd: request.responseEnd, rendered };
        });
        browserSamples.push({ clickToRequestMs: +(timings.requestStart - timings.click).toFixed(2), requestMs: +(timings.responseEnd - timings.requestStart).toFixed(2), responseToPaintMs: +(timings.rendered - timings.responseEnd).toFixed(2), clickToPaintMs: +(timings.rendered - timings.click).toFixed(2) });
        await writeFile(join(project, "project-update"), `refresh-${i}`);
        await git(project, "add", "project-update"); await git(project, "commit", "-qm", `refresh ${i}`);
        const tip = await git(project, "rev-parse", "HEAD");
        const refresh = await page.evaluate(async tip => {
          performance.clearResourceTimings();
          const rendered = new Promise<number>((resolve, reject) => {
            const timer = setTimeout(() => { observer.disconnect(); reject(new Error("New path did not render")); }, 15000);
            const observer = new MutationObserver(() => {
              if (!document.querySelector(`path[data-to="${tip}"]`)) return;
              clearTimeout(timer); observer.disconnect();
              requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())));
            });
            observer.observe(document.body, { childList: true, subtree: true, attributes: true });
          });
          const start = performance.now();
          const response = await fetch("/__bench/notify", { method: "POST" });
          if (!response.ok) throw new Error(`Notify failed: ${response.status}`);
          const paint = await rendered;
          const entry = performance.getEntriesByType("resource").find(item => item.name.endsWith("/api/evolution")) as PerformanceResourceTiming | undefined;
          if (!entry) throw new Error("No SSE-triggered evolution request");
          return { start, request: entry.startTime, end: entry.responseEnd, paint };
        }, tip);
        refreshSamples.push({ triggerToRequestMs: +(refresh.request - refresh.start).toFixed(2), requestMs: +(refresh.end - refresh.request).toFixed(2), responseToPaintMs: +(refresh.paint - refresh.end).toFixed(2), triggerToPaintMs: +(refresh.paint - refresh.start).toFixed(2) });
        await page.close();
      }
    } finally { await browser.close(); await app.close(); await runtime.close(); }
  }
  console.log(JSON.stringify({ count, repeats, samples, browserSamples, refreshSamples }, null, 2));
} finally { await runner.close(); store.close(); await rm(root, { recursive: true, force: true }); }
