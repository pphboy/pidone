import { expect, it, vi } from "vitest";
import { rm } from "node:fs/promises";
import { CommandRunner } from "../src/server/engineering.js";
import { readEvolution } from "../src/server/evolution.js";
import { Store } from "../src/server/store.js";
import { serverConfig } from "../src/server/config.js";
import { Runtime } from "../src/server/runtime.js";
import { buildServer } from "../src/server/app.js";
import { registerRuntimeRoutes } from "../src/server/routes.js";
import { exec, gitProject, taskFixture, tempDir } from "./helpers.js";
import { evolutionFixture } from "./evolution-fixture.js";

it("reconstructs parallel contributions after fast-forward, deduplicates shared starts, and is read-only", async () => {
  const project = await gitProject(), store = new Store(":memory:"), runner = new CommandRunner(store);
  try {
    const fixture = await evolutionFixture(project, store);
    const empty = await fixture.create("尚无更新", fixture.mergedA);
    const tasks = store.listTasks(), seq = store.lastSeq;
    const before = await fixture.git(project, "status", "--porcelain");
    const head = await fixture.git(project, "rev-parse", "HEAD");
    const taskHead = await fixture.git(fixture.a.worktree!, "rev-parse", "HEAD");
    const view = await readEvolution(serverConfig(project, project, 4310), store, runner);
    const a = view.tasks.find(row => row.taskId === fixture.a.id)!;
    const b = view.tasks.find(row => row.taskId === fixture.b.id)!;
    expect(a.updateIds).toEqual([fixture.a1, fixture.a2]);
    expect(b.updateIds).toEqual([fixture.b1]);
    expect(a.integrationId).toBe(fixture.mergedA);
    expect(a.tipId).toBe(fixture.mergedA);
    expect(view.tasks.find(row => row.taskId === empty.id)?.updateIds).toEqual([]);
    expect(view.updates.filter(node => node.id === fixture.base)).toHaveLength(1);
    expect(view.updates.find(node => node.id === fixture.mergedA)?.parentIds).toEqual([fixture.mergedB, fixture.a2]);
    expect(new Set(view.updates.map(node => node.id)).size).toBe(view.updates.length);
    expect(view.tasks.every(row => !row.historyUnavailable)).toBe(true);
    expect(await fixture.git(project, "status", "--porcelain")).toBe(before);
    expect(await fixture.git(project, "rev-parse", "HEAD")).toBe(head);
    expect(await fixture.git(fixture.a.worktree!, "rev-parse", "HEAD")).toBe(taskHead);
    expect(store.listTasks()).toEqual(tasks);
    expect(store.lastSeq).toBe(seq);
    const later = await fixture.save(fixture.b, "b.txt", "after integration");
    const next = await readEvolution(serverConfig(project, project, 4310), store, runner);
    expect(next.tasks.find(row => row.taskId === fixture.b.id)?.updateIds).toEqual([fixture.b1, later]);
    expect(next.tasks.find(row => row.taskId === fixture.b.id)?.tipId).toBe(later);
    const reintegrated = await fixture.integrate(fixture.b, later);
    const repeated = await readEvolution(serverConfig(project, project, 4310), store, runner);
    expect(repeated.tasks.find(row => row.taskId === fixture.b.id)?.updateIds).toEqual([fixture.b1, later]);
    expect(repeated.tasks.find(row => row.taskId === fixture.b.id)?.integrationId).toBe(reintegrated);
  } finally { await runner.close(); store.close(); }
});

it("keeps known history when one reference is missing and rejects a foreign worktree's contents", async () => {
  const project = await gitProject(), store = new Store(":memory:"), runner = new CommandRunner(store);
  try {
    const fixture = await evolutionFixture(project, store);
    const bad = store.insertTask(taskFixture(store, { baseSha: "f".repeat(40), status: "failed" }));
    const foreign = await gitProject();
    const wrong = store.insertTask(taskFixture(store, { baseSha: fixture.base, worktree: foreign, status: "paused" }));
    await rm(fixture.a.worktree!, { recursive: true, force: true });
    const view = await readEvolution(serverConfig(project, project, 4310), store, runner);
    expect(view.tasks.find(row => row.taskId === bad.id)?.historyUnavailable).toBe(true);
    expect(view.tasks.find(row => row.taskId === wrong.id)?.historyUnavailable).toBe(true);
    expect(view.tasks.find(row => row.taskId === wrong.id)?.updateIds).toEqual([]);
    expect(view.tasks.find(row => row.taskId === fixture.a.id)?.updateIds).toEqual([fixture.a1, fixture.a2]);
    expect(view.tasks.find(row => row.taskId === fixture.a.id)?.historyUnavailable).toBe(false);
    expect(view.updates.some(node => node.id === "f".repeat(40))).toBe(false);
  } finally { await runner.close(); store.close(); }
});

it("hides recycled task cards without withdrawing integrated project outcomes", async () => {
  const project = await gitProject(), store = new Store(":memory:"), runner = new CommandRunner(store);
  try {
    const fixture = await evolutionFixture(project, store);
    const before = await readEvolution(serverConfig(project, project, 4310), store, runner);
    store.setTaskDeleted(fixture.b.id, new Date().toISOString());
    const after = await readEvolution(serverConfig(project, project, 4310), store, runner);
    expect(after.tasks.some(row => row.taskId === fixture.b.id)).toBe(false);
    expect(after.tasks.some(row => row.taskId === fixture.a.id)).toBe(true);
    expect(after.projectTipId).toBe(before.projectTipId);
    const projectIds = (view: typeof after) =>
      view.updates.filter(node => node.project).map(node => node.id).sort();
    expect(projectIds(after)).toEqual(projectIds(before));
    expect(after.updates.some(node => node.id === fixture.mergedA)).toBe(true);
    expect(after.updates.some(node => node.id === fixture.mergedB)).toBe(true);
  } finally { await runner.close(); store.close(); }
});

it("serves empty and partial graphs with local access and no arbitrary revision parameters", async () => {
  const project = await gitProject(), store = new Store(":memory:"), config = serverConfig(project, project, 4310);
  const runtime = new Runtime(config, store), app = await buildServer(config, store, { logger: false });
  registerRuntimeRoutes(app, runtime);
  const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
  try {
    expect((await app.inject({ url: "/api/evolution", headers })).json()).toEqual({ projectTipId: null, updates: [], tasks: [] });
    const sha = (await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim();
    const task = store.insertTask(taskFixture(store, { baseSha: sha, status: "paused" }));
    const seq = store.lastSeq;
    const response = await app.inject({ url: "/api/evolution", headers });
    expect(response.statusCode).toBe(200);
    expect(response.json().tasks[0].taskId).toBe(task.id);
    expect(response.json().tasks[0].updateIds).toEqual([]);
    expect(store.lastSeq).toBe(seq);
    expect((await app.inject({ url: "/api/evolution?revision=HEAD", headers })).statusCode).toBe(400);
    expect((await app.inject({ url: "/api/evolution", headers: { ...headers, origin: "https://untrusted.example" } })).statusCode).toBe(403);
    store.insertTask(taskFixture(store, { baseSha: "0".repeat(40) }));
    expect((await app.inject({ url: "/api/evolution", headers })).json().tasks.some((row: { historyUnavailable: boolean }) => row.historyUnavailable)).toBe(true);
    vi.spyOn(runtime.runner, "exec").mockResolvedValue({ command: "git", exitCode: 0, output: "incomplete", truncated: true });
    expect((await app.inject({ url: "/api/evolution", headers })).statusCode).toBe(409);
  } finally { await app.close(); await runtime.close(); store.close(); }
});

it("reports a truncated command instead of treating incomplete output as complete history", async () => {
  const store = new Store(":memory:"), runner = new CommandRunner(store);
  try {
    const result = await runner.exec("", await tempDir(), process.execPath, ["-e", "process.stdout.write('a'.repeat(2100000))"], { silent: true });
    expect(result.truncated).toBe(true);
    expect(result.output).toHaveLength(2_000_000);
    expect(store.lastSeq).toBe(0);
  } finally { await runner.close(); store.close(); }
});
