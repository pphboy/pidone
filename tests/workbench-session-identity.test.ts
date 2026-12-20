import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { rm } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import type { ChatSession, Execution } from "../src/shared/contracts";
import { Runtime } from "../src/server/runtime";
import { Store } from "../src/server/store";
import { applyTaskChange, snapshotQueryOptions } from "../src/web/api";
import { SessionAvatar } from "../src/web/components/session-avatar";
import { taskFixture, tempDir, testConfig } from "./helpers";

vi.mock(import("../src/web/project-context"), async original => ({ ...await original(), projectApiPath: (path: string) => path }));
vi.mock("../src/web/i18n", async importOriginal => ({
  ...await importOriginal<typeof import("../src/web/i18n")>(),
  useI18n: () => ({ t: (_: unknown, key: string, args?: { name: string }) => args?.name ?? key }),
}));

it("reuses one execution batch and exposes only visible, matching TaskLead identity with live corrections", async () => {
  vi.useFakeTimers();
  const root = await tempDir();
  const store = new Store(":memory:");
  const runtime = new Runtime(testConfig(root, root, 0), store);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const task = store.insertTask(taskFixture(store));
  const other = store.insertTask(taskFixture(store));
  const session = store.createSession("Matches", task.id);
  const missing = store.insertTask(taskFixture(store));
  const missingSession = store.createSession("Missing own lead", missing.id);
  const otherSession = store.createSession("Other task", other.id);
  const main = store.visibleSessions().find(row => row.target === "main")!;
  const run = (id: string, day: number, options: Partial<Execution> = {}): Execution => ({
    id, taskId: task.id, sessionId: session.id, role: "taskLead", name: id, status: "completed", thinkingLevel: "high",
    createdAt: `2026-01-${day.toString().padStart(2, "0")}T00:00:00.000Z`, updatedAt: `2026-01-${day.toString().padStart(2, "0")}T00:00:00.000Z`,
    model: "PRIVATE_MODEL", assignment: "PRIVATE_ASSIGNMENT", result: "PRIVATE_RESULT", ...options,
  });
  const historical = run("L-history", 7);
  const running = run("L-running", 3, { status: "running", name: "Matching running lead" });
  for (const row of [historical, running, run("old-run", 1, { status: "running" }),
    run("old-history", 2), run("wrong-role", 9, { role: "worker", status: "running" }),
    run("wrong-task", 10, { taskId: other.id, status: "running" }), run("wrong-session", 11, { sessionId: missingSession.id, status: "running" }),
    run("unrelated", 12, { sessionId: otherSession.id }), run("not-main", 13, { sessionId: main.id }),
    run("match-other", 14, { taskId: other.id, sessionId: otherSession.id }),
  ]) store.putExecution(row);
  const executions = vi.spyOn(store, "executions");
  const paths: string[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    paths.push(path);
    if (path !== "/api/snapshot") throw new Error(`Unexpected ${path}`);
    return { ok: true, status: 200, json: async () => runtime.snapshot() };
  });
  const snapshot = new QueryObserver(client, snapshotQueryOptions(client));
  const unsubscribe = snapshot.subscribe(() => {});
  const off = store.onEvent(event => applyTaskChange(client, event));
  const find = (id: string) => snapshot.getCurrentResult().data!.sessions.find(row => row.id === id)!;
  const avatar = (row: ChatSession) => renderToStaticMarkup(createElement(SessionAvatar, { session: row }));
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(executions.mock.calls).toEqual([[]]);
    expect(find(session.id).taskLead).toEqual({ id: running.id, name: running.name });
    expect(find(missingSession.id).taskLead).toBeUndefined();
    expect(find(otherSession.id).taskLead).toEqual({ id: "match-other", name: "match-other" });
    expect(find(main.id).taskLead).toBeUndefined();
    expect(JSON.stringify(snapshot.getCurrentResult().data)).not.toMatch(/PRIVATE_(ASSIGNMENT|MODEL|RESULT)|wrong-(role|task|session)/);
    expect(avatar(find(session.id))).toContain('title="Matching running lead"');
    expect(avatar(find(missingSession.id))).toContain('title="unknownLead"');
    expect(avatar(find(main.id))).toContain('title="Main"');
    expect(paths).toEqual(["/api/snapshot"]);

    // Finishing the old active execution reveals the newer matching history.
    store.putExecution({ ...running, status: "completed" });
    store.putExecution(run("old-run", 1));
    store.putExecution(run("first-own-lead", 8, { taskId: missing.id, sessionId: missingSession.id, status: "running" }));
    await vi.advanceTimersByTimeAsync(140);
    expect(find(session.id).taskLead).toEqual({ id: historical.id, name: historical.name });
    expect(avatar(find(missingSession.id))).toContain('title="first-own-lead"');
    expect(paths).toEqual(["/api/snapshot", "/api/snapshot"]);
    expect(executions.mock.calls).toEqual([[], []]);

    store.setTaskDeleted(task.id, "2026-01-20T00:00:00.000Z");
    expect(find(session.id)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(140);
    store.setTaskDeleted(task.id, null);
    await vi.advanceTimersByTimeAsync(140);
    expect(find(session.id).taskLead?.id).toBe(historical.id);
    expect(find(missingSession.id).taskLead?.id).toBe("first-own-lead");
    expect(find(otherSession.id).taskLead?.id).toBe("match-other");
    expect(paths).toHaveLength(4);
    expect(paths.every(path => path === "/api/snapshot")).toBe(true);
  } finally {
    off();
    unsubscribe();
    client.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await runtime.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("publishes a checklist start watermark distinct from the later synchronous task fact window", async () => {
  const root = await tempDir();
  const store = new Store(":memory:");
  const runtime = new Runtime(testConfig(root, root, 0), store);
  const task = store.insertTask(taskFixture(store));
  const startSeq = store.lastSeq;
  let release!: () => void;
  const gate = new Promise<void>(done => { release = done; });
  vi.spyOn(runtime.engineering, "readChecklist").mockImplementation(async () => {
    const todos = [{ id: "plan", text: "Before overlap", done: false }];
    await gate;
    return { artifacts: task.artifacts, todos };
  });
  try {
    const pending = runtime.view(task.id);
    const paused = store.patchTask(task.id, { status: "paused", phase: "Changed after checklist began" });
    const check = store.check({ id: "C-late", taskId: task.id, kind: "test", command: "fixture", name: "late", codeSha: "fixture",
      goalRevision: 1, exitCode: 0, output: "", createdAt: task.createdAt });
    release();
    const detail = await pending;
    expect(detail).toMatchObject({ checklistSeq: startSeq, status: paused.status, phase: paused.phase, checks: [check], todos: [{ done: false }] });
    expect(detail.events.at(-1)?.seq).toBeGreaterThan(startSeq);
  } finally {
    release();
    await runtime.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
