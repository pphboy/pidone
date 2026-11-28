// Controlled real-Git benchmark. No existing project data is touched.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { exec } from "../tests/helpers.js";
import { taskFixture, testConfig } from "../tests/helpers.js";
import { Store, now } from "../src/server/store.js";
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
  const browserSamples = [], refreshSamples = [], outputSamples = [];
  if (process.argv.includes("--browser")) {
    const port = Number(process.env.PIDONE_BENCH_PORT ?? 4499);
    const config = testConfig(project, root, port);
    await loadSettings(config);
    const runtime = new Runtime(config, store), app = await buildServer(config, store, { logger: false });
    registerRuntimeRoutes(app, runtime);
    const workers = store.listTasks().slice(0, 12).map((task, i) => {
      const worker = { id: `W-bench-${i}`, taskId: task.id, sessionId: `S-bench-${i}`, role: "worker" as const, name: `Worker ${i}`, model: "fixture", thinkingLevel: null, status: "running" as const, assignment: "benchmark", result: null, createdAt: now(), updatedAt: now() };
      store.putExecution(worker, true);
      return worker;
    });
    let outputGitCalls = 0;
    const runtimeExec = runtime.runner.exec.bind(runtime.runner);
    runtime.runner.exec = async (...args: Parameters<typeof runtime.runner.exec>) => { outputGitCalls++; return runtimeExec(...args); };
    app.post("/__bench/output", async () => {
      let rounds = 0;
      const interval = setInterval(() => {
        for (const worker of workers) store.event({ taskId: worker.taskId, actorId: worker.id, role: "worker", kind: "message", summary: "benchmark output", data: { phase: "update", output: `round ${rounds} ${worker.id}` } });
        if (++rounds === 60) clearInterval(interval);
      }, 50);
      return { workers: workers.length, rounds: 60, intervalMs: 50 };
    });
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
        // tsx may emit this helper inside serialized evaluate callbacks.
        await page.addInitScript("globalThis.__name = (value) => value");
        let evolutionCount = 0;
        page.on("request", request => { if (request.url().endsWith("/api/evolution")) evolutionCount++; });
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
        browserSamples.push({ clickToRequestMs: +(timings.requestStart - timings.click).toFixed(2), requestMs: +(timings.responseEnd - timings.requestStart).toFixed(2), responseToPaintMs: +(timings.rendered - timings.responseEnd).toFixed(2), clickToPaintMs: +(timings.rendered - timings.click).toFixed(2), evolutionRequests: evolutionCount });
        evolutionCount = 0;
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
        refreshSamples.push({ triggerToRequestMs: +(refresh.request - refresh.start).toFixed(2), requestMs: +(refresh.end - refresh.request).toFixed(2), responseToPaintMs: +(refresh.paint - refresh.end).toFixed(2), triggerToPaintMs: +(refresh.paint - refresh.start).toFixed(2), evolutionRequests: evolutionCount });
        if (process.argv.includes("--output") && count >= 12) {
          // Real store events and existing SSE, 12 concurrent workers at 20 lines/s for 3s.
          // rAF samples while exercising the actual canvas pointer and wheel handlers.
          let requests = 0, evolutionRequests = 0;
          const onRequest = (request: import("playwright").Request) => { if (request.url().includes("/api/")) requests++; if (request.url().endsWith("/api/evolution")) evolutionRequests++; };
          page.on("request", onRequest);
          outputGitCalls = 0;
          const frames = await page.evaluate(async () => {
            const canvas = document.querySelector<HTMLElement>(".evolution-canvas")!;
            // Synthetic pointer events have no browser-managed capture; handlers still receive the drag.
            canvas.setPointerCapture = () => {};
            const rect = canvas.getBoundingClientRect();
            const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
            const intervals: number[] = [];
            let previous = 0, frame = 0;
            const start = performance.now();
            const response = await fetch("/__bench/output", { method: "POST" });
            if (!response.ok) throw new Error("output trigger failed");
            await new Promise<void>(resolve => {
              const tick = (time: number) => {
                if (previous) intervals.push(time - previous);
                previous = time;
                if (frame === 0) canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0, clientX: x, clientY: y }));
                canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, buttons: 1, clientX: x + Math.sin(frame / 10) * 40, clientY: y + Math.cos(frame / 10) * 20 }));
                if (frame % 10 === 0) canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: frame % 20 ? 20 : -20, clientX: x, clientY: y }));
                frame++;
                if (time - start < 3500) requestAnimationFrame(tick);
                else { canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 })); resolve(); }
              };
              requestAnimationFrame(tick);
            });
            intervals.sort((a, b) => a - b);
            return { frames: intervals.length, p95Ms: intervals[Math.floor(intervals.length * .95)], maxMs: intervals.at(-1), over33ms: intervals.filter(n => n > 33.4).length };
          });
          page.off("request", onRequest);
          outputSamples.push({ ...frames, requests, evolutionRequests, gitCalls: outputGitCalls, workers: workers.length, intendedEvents: workers.length * 60 });
        }
        await page.close();
      }
    } finally { await browser.close(); await app.close(); await runtime.close(); }
  }
  console.log(JSON.stringify({ count, repeats, samples, browserSamples, refreshSamples, outputSamples }, null, 2));
} finally { await runner.close(); store.close(); await rm(root, { recursive: true, force: true }); }
