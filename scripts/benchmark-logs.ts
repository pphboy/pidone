// Run in each revision with the same Node/dependencies: pnpm exec tsx scripts/benchmark-logs.ts [--capture]
// Controlled Store events exercise the real HTTP/SSE transport, not a real model.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { Store } from "../src/server/store.js";
import { buildFixtureServer as buildServer } from "../tests/project-server.js";
import { testConfig, taskFixture } from "../tests/helpers.js";

const root = await mkdtemp(join(tmpdir(), "pidone-log-bench-"));
const port = Number(process.env.PIDONE_BENCH_PORT ?? 4497);
const config = testConfig(root, root, port);
const store = new Store(join(root, "bench.sqlite"));
let logs: { init(): Promise<void>; install(): void; close(): Promise<void> } | undefined;
if (process.argv.includes("--capture")) {
  // Dynamic so the same script runs in the baseline, where logs.ts does not exist.
  const modulePath = "../src/server/logs.js";
  const { ServiceLogs } = await import(modulePath);
  logs = new ServiceLogs(root); await logs!.init(); logs!.install();
}
const app = await buildServer(config, store);
const task = store.insertTask(taskFixture(store, { status: "running" }));
app.post("/__bench/events", async (request) => {
  const { batch } = request.body as { batch: number };
  for (let i = 0; i < 20; i++) store.delta({ sessionId: "bench-session", actorId: "bench-actor", text: `batch-${batch}-delta-${i}` });
  for (let i = 0; i < 5; i++) store.event({ taskId: task.id, kind: "delivery", summary: `batch-${batch}-task-${i}`, data: {} });
  return { ok: true };
});
const base = `http://127.0.0.1:${port}`;
const abort = new AbortController();
try {
  await app.listen({ host: "127.0.0.1", port });
  const response = await fetch(`${base}/api/projects/P-000000000001/events`, { signal: abort.signal });
  if (!response.ok || !response.body) throw new Error(`SSE ${response.status}`);
  const reader = response.body.getReader();
  let buffer = "", deltas = 0, changes = 0;
  const waiting = new Map<string, () => void>();
  const pump = (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += new TextDecoder().decode(value, { stream: true });
        let end: number;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2);
          if (frame.includes("event: delta\n")) deltas++;
          if (frame.includes("event: change\n")) changes++;
          for (const [marker, resolve] of waiting) if (frame.includes(marker)) { waiting.delete(marker); resolve(); }
        }
      }
    } catch (error) { if (!abort.signal.aborted) throw error; }
  })();
  const http: number[] = [], sse: number[] = [];
  for (let i = 0; i < 320; i++) {
    const start = performance.now(); const r = await fetch(`${base}/api/health`); if (!r.ok) throw new Error(`health ${r.status}`); await r.arrayBuffer();
    if (i >= 20) http.push(performance.now() - start);
  }
  for (let batch = 0; batch < 22; batch++) {
    const marker = `batch-${batch}-task-4`;
    let timer: ReturnType<typeof setTimeout>;
    const seen = new Promise<void>((resolve, reject) => { waiting.set(marker, resolve); timer = setTimeout(() => reject(new Error(`SSE timeout ${marker}`)), 5000); });
    const start = performance.now();
    const r = await fetch(`${base}/__bench/events`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ batch }) });
    if (!r.ok) throw new Error(`events ${r.status}`); await r.arrayBuffer(); await seen; clearTimeout(timer!);
    if (batch >= 2) sse.push(performance.now() - start);
  }
  const summary = (values: number[]) => { const sorted = [...values].sort((a,b) => a-b); return { n: values.length, medianMs: +sorted[Math.floor(sorted.length/2)]!.toFixed(3), p95Ms: +sorted[Math.ceil(sorted.length*.95)-1]!.toFixed(3), maxMs: +sorted.at(-1)!.toFixed(3) }; };
  abort.abort(); await pump;
  // stderr is redirected by the caller; preserve the JSON as a single identifiable line.
  console.error(`BENCH_RESULT ${JSON.stringify({ capture: !!logs, node: process.version, http: summary(http), sseBatch: summary(sse), received: { deltas, changes }, workload: "320 sequential health requests, 22 sequential batches of 20 chat deltas + 5 persisted task events; first 20 requests and 2 batches warmup" })}`);
} finally {
  abort.abort(); await app.close(); await logs?.close(); store.close(); await rm(root, { recursive: true, force: true });
}
