import { expect, it } from "vitest";
import { createServer } from "node:net";
import { buildServer } from "../src/server/app.js";
import { serverConfig } from "../src/server/config.js";
import { Store, now } from "../src/server/store.js";
import type { Execution } from "../src/shared/contracts.js";
import { tempDir } from "./helpers.js";

it("tracks executing identities and only signals live public output", () => {
  const store = new Store(":memory:");
  const worker: Execution = { id: "W-1", taskId: null, sessionId: "S-1", role: "worker", name: "Same", model: "fixture", thinkingLevel: null, status: "running", assignment: "", result: null, createdAt: now(), updatedAt: now() };
  const events: ReturnType<typeof store.currentActiveWorkers>[] = [];
  const output: (string | undefined)[] = [];
  store.onActiveWorkers(event => { events.push(event.workers); output.push(event.outputWorkerId); });
  store.putExecution(worker); // actor creation is not execution
  expect(store.currentActiveWorkers()).toEqual([]);
  store.putExecution({ ...worker, assignment: "work" }, true);
  store.putExecution({ ...worker, id: "W-2", assignment: "work" }, true);
  expect(store.currentActiveWorkers()).toEqual([{ id: "W-1", name: "Same" }, { id: "W-2", name: "Same" }]);
  store.event({ actorId: worker.id, role: "worker", kind: "tool", summary: "start", data: { phase: "start", output: "ignored" } });
  store.event({ actorId: worker.id, role: "worker", kind: "message", summary: "empty", data: { phase: "update", output: "  " } });
  expect(output).toEqual([undefined, undefined]);
  store.event({ actorId: worker.id, role: "worker", kind: "message", summary: "output", data: { phase: "update", output: "hello" } });
  expect(output.at(-1)).toBe("W-1");
  store.event({ actorId: worker.id, role: "worker", kind: "tool", summary: "completed", data: { phase: "end", output: "result" } });
  expect(output.filter(Boolean)).toEqual(["W-1", "W-1"]);
  store.event({ actorId: worker.id, role: "worker", kind: "tool", summary: "streamed", data: { phase: "end", streamed: true, output: "result" } });
  store.event({ actorId: worker.id, role: "worker", kind: "tool", summary: "empty", data: { phase: "end", output: " " } });
  store.event({ actorId: worker.id, role: "worker", kind: "error", summary: "failure", data: { phase: "end", output: "error" } });
  expect(output.filter(Boolean)).toEqual(["W-1", "W-1"]);
  store.putExecution({ ...worker, status: "paused" });
  store.event({ actorId: worker.id, role: "worker", kind: "tool", summary: "late", data: { phase: "end", output: "result" } });
  expect(output.filter(Boolean)).toEqual(["W-1", "W-1"]);
  store.putExecution({ ...worker, id: "W-2", status: "completed" });
  expect(events.at(-1)).toEqual([]);
  store.close();
});

it("sends an authoritative initial snapshot on every SSE connection, without replaying output signals", async () => {
  const root = await tempDir(), store = new Store(":memory:");
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  const app = await buildServer(serverConfig(root, root, port), store, { logger: false });
  const address = await app.listen({ host: "127.0.0.1", port });
  const worker: Execution = { id: "W-live", taskId: null, sessionId: "S-1", role: "worker", name: "Coder", model: "fixture", thinkingLevel: null, status: "running", assignment: "work", result: null, createdAt: now(), updatedAt: now() };
  try {
    store.putExecution(worker, true);
    store.event({ actorId: worker.id, role: "worker", kind: "message", summary: "output", data: { phase: "update", output: "old" } });
    for (let i = 0; i < 2; i++) {
      const controller = new AbortController();
      const response = await fetch(`${address}/api/events?after=0`, { signal: controller.signal });
      const reader = response.body!.getReader();
      const first = new TextDecoder().decode((await reader.read()).value);
      expect(first).toContain('event: active-workers\ndata: {"workers":[{"id":"W-live","name":"Coder"}]}');
      expect(first).not.toContain("outputWorkerId");
      controller.abort();
    }
  } finally { await app.close(); store.close(); }
});
