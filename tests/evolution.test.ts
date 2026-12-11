import { expect, it, vi } from "vitest";
import { rm } from "node:fs/promises";
import { CommandRunner } from "../src/server/engineering.js";
import { readEvolution } from "../src/server/evolution.js";
import { Store } from "../src/server/store.js";
import { Runtime } from "../src/server/runtime.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { exec, gitProject, taskFixture, tempDir, testConfig as serverConfig } from "./helpers.js";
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

it("reuses the project first-parent path while preserving off-path integration history", async () => {
  const project = await gitProject(), store = new Store(":memory:"), runner = new CommandRunner(store);
  try {
    const fixture = await evolutionFixture(project, store);
    const exec = runner.exec.bind(runner);
    const spy = vi.spyOn(runner, "exec");
    const config = serverConfig(project, project, 4310);
    const view = await readEvolution(config, store, runner);
    const firstParentLogs = () => spy.mock.calls.filter(call => call[3].includes("log") && call[3].includes("--first-parent"));
    expect(firstParentLogs()).toHaveLength(1);
    const expected = await fixture.git(project, "log", "--reverse", "--first-parent", "--format=%H", fixture.mergedA, `^${fixture.base}`);
    expect(view.updates.filter(node => node.project).map(node => node.id)).toEqual([fixture.mergedA, fixture.base, ...expected.split("\n").filter(id => id !== fixture.mergedA)]);
    expect(view.tasks.find(row => row.taskId === fixture.a.id)?.updateIds).toEqual([fixture.a1, fixture.a2]);

    // The saved integration is now on a side path, not HEAD's first-parent path.
    await fixture.git(project, "reset", "--hard", fixture.mergedB);
    spy.mockClear();
    const side = await readEvolution(config, store, runner);
    expect(firstParentLogs()).toHaveLength(2);
    expect(side.updates.filter(node => node.project).map(node => node.id)).toEqual([fixture.mergedB, fixture.base, fixture.mergedA]);
    expect(side.tasks.find(row => row.taskId === fixture.a.id)?.updateIds).toEqual([fixture.a1, fixture.a2]);

    // Truncated fallback history must not silently become a partial graph.
    spy.mockImplementation(async (...args) => {
      const result = await exec(...args);
      return args[3].includes("--first-parent") && args[3].includes(fixture.mergedA) ? { ...result, truncated: true } : result;
    });
    await expect(readEvolution(config, store, runner)).rejects.toMatchObject({ code: "EVOLUTION_UNAVAILABLE" });
  } finally { await runner.close(); store.close(); }
});

it("preserves project traversal when the common boundary is off the first-parent chain", async () => {
  const project = await gitProject(), store = new Store(":memory:"), runner = new CommandRunner(store);
  try {
    const fixture = await evolutionFixture(project, store);
    store.setTaskDeleted(fixture.a.id, new Date().toISOString());
    store.setTaskDeleted(fixture.b.id, new Date().toISOString());
    store.insertTask(taskFixture(store, { baseSha: fixture.b1, status: "paused" }));
    const view = await readEvolution(serverConfig(project, project, 4310), store, runner);
    const expected = await fixture.git(project, "log", "--reverse", "--topo-order", "--first-parent", "--format=%H", fixture.mergedA, `^${fixture.b1}`);
    expect(new Set(view.updates.filter(node => node.project).map(node => node.id))).toEqual(new Set([fixture.b1, ...expected.split("\n")]));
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
    expect((await app.inject({ url: "/api/projects/P-000000000001/evolution", headers })).json()).toEqual({ projectTipId: null, updates: [], tasks: [] });
    const sha = (await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim();
    const task = store.insertTask(taskFixture(store, { baseSha: sha, status: "paused" }));
    const seq = store.lastSeq;
    const response = await app.inject({ url: "/api/projects/P-000000000001/evolution", headers });
    expect(response.statusCode).toBe(200);
    expect(response.json().tasks[0].taskId).toBe(task.id);
    expect(response.json().tasks[0].updateIds).toEqual([]);
    expect(store.lastSeq).toBe(seq);
    expect((await app.inject({ url: "/api/projects/P-000000000001/evolution?revision=HEAD", headers })).statusCode).toBe(400);
    expect((await app.inject({ url: "/api/projects/P-000000000001/evolution", headers: { ...headers, origin: "https://untrusted.example" } })).statusCode).toBe(403);
    store.insertTask(taskFixture(store, { baseSha: "0".repeat(40) }));
    expect((await app.inject({ url: "/api/projects/P-000000000001/evolution", headers })).json().tasks.some((row: { historyUnavailable: boolean }) => row.historyUnavailable)).toBe(true);
    vi.spyOn(runtime.runner, "exec").mockResolvedValue({ command: "git", exitCode: 0, output: "incomplete", truncated: true });
    expect((await app.inject({ url: "/api/projects/P-000000000001/evolution", headers })).statusCode).toBe(409);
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
