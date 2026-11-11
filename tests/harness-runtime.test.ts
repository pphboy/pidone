import { it, expect, vi } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { loadSettings } from "../src/server/config.js";
import { exists } from "../src/server/engineering.js";
import { tempDir, taskFixture, testConfig } from "./helpers.js";
import { controlledFactory, invoke, waitFor } from "./fakes.js";

it("keeps bare confirmation in dialogue and binds an explicit confirmation to one Task", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "main") return "Understanding acknowledged";
    await new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "prepare").mockImplementation(async task => store.patchTask(task.id, { worktree: config.project, changeRoot: join(config.project, "change") }));
  try {
    const main = store.sessions()[0]!;
    runtime.proposal(main.id, { title: "Scope", goal: "Confirmed goal", criteria: ["Works"] });
    const id = store.session(main.id).pendingProposal!.id;
    await runtime.send(main.id, "确认");
    await waitFor(() => controlled.runs.some(run => run.text === "确认"));
    expect(store.listTasks()).toEqual([]);
    expect(store.session(main.id).pendingProposal?.id).toBe(id);
    await runtime.send(main.id, "确认目标并执行");
    expect(store.listTasks()).toHaveLength(1);
    const task = store.listTasks()[0]!;
    await waitFor(() => controlled.runs.some(run => run.input.role === "taskLead"));
    const start = controlled.runs.find(run => run.input.role === "taskLead")!;
    expect(JSON.parse(start.text)).toMatchObject({ event: "task_start", scope: { task: { id: task.id } } });
    await expect(runtime.confirm(main.id, id)).rejects.toThrow("摘要已变化");
    expect(store.listTasks()).toHaveLength(1);
  } finally { await runtime.close(); store.close(); }
});

for (const stopping of ["pause", "session", "close"] as const) {
  it(`waits for a goal-update Worker still initializing before ${stopping} completes`, async () => {
    const config = testConfig(await tempDir(), await tempDir(), 4310);
    await loadSettings(config);
    const store = new Store(":memory:");
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const controlled = controlledFactory(config, store, async (input, _text, signal) => {
      if (input.role === "worker") {
        await writeFile(join(input.cwd, "late-write.txt"), "must not happen");
      } else if (input.role === "taskLead") {
        await invoke(input, "delegate_worker", { name: "Plan editor", assignment: "Update artifacts", thinkingLevel: "low" }, signal);
        await invoke(input, "complete_plan_update", { summary: "Updated" }, signal);
      }
      return "";
    });
    const original = controlled.factory.createActor.bind(controlled.factory);
    let initializing = false;
    controlled.factory.createActor = async input => {
      if (input.role === "worker") { initializing = true; await gate; }
      return original(input);
    };
    const runtime = new Runtime(config, store, controlled.factory);
    const changeRoot = join(config.project, "openspec/changes/existing");
    await mkdir(changeRoot, { recursive: true });
    await writeFile(join(changeRoot, "proposal.md"), "Old goal");
    const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
    vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
    const resume = vi.spyOn(runtime, "resume");
    try {
      const update = runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "New", goal: "New goal", criteria: ["Works"] });
      const result = update.then(() => null, error => error);
      await waitFor(() => initializing && runtime.scope(task.id).workerJobs.size === 1);
      let stopped = false;
      const leadSession = controlled.inputs.find(input => input.role === "taskLead")!.sessionId;
      const stop = (stopping === "pause" ? runtime.pause(task.id)
        : stopping === "session" ? runtime.stopSession(leadSession) : runtime.close()).then(() => { stopped = true; });
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(stopped).toBe(false);
      release();
      await stop;
      expect(await result).toBeInstanceOf(Error);
      expect(await exists(join(config.project, "late-write.txt"))).toBe(false);
      expect(await readFile(join(changeRoot, "proposal.md"), "utf8")).toBe("Old goal");
      expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
      expect(runtime.scope(task.id).workerJobs.size).toBe(0);
      expect(resume).not.toHaveBeenCalled();
    } finally { release(); await runtime.close(); store.close(); }
  });
}

it("keeps the old goal paused when its Worker fails", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "worker") throw new Error("Actual worker failure");
    if (input.role === "taskLead") await invoke(input, "delegate_worker", { name: "Failing editor", assignment: "Update", thinkingLevel: "low" }, signal);
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const changeRoot = join(config.project, "openspec/changes/existing");
  await mkdir(changeRoot, { recursive: true });
  await writeFile(join(changeRoot, "proposal.md"), "Old goal");
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
  try {
    await expect(runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "New", goal: "New goal", criteria: ["Works"] })).rejects.toThrow("Actual worker failure");
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
    expect(runtime.scope(task.id).workerJobs.size).toBe(0);
    expect(runtime.scope(task.id).control).toBeUndefined();
  } finally { await runtime.close(); store.close(); }
});

it("releases goal-update control when the lead cannot initialize", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "");
  controlled.factory.createActor = async () => { throw new Error("Harness initialization failed"); };
  const runtime = new Runtime(config, store, controlled.factory);
  const changeRoot = join(config.project, "openspec/changes/existing");
  await mkdir(changeRoot, { recursive: true });
  await writeFile(join(changeRoot, "proposal.md"), "Old goal");
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
  try {
    await expect(runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "New", goal: "New goal", criteria: ["Works"] })).rejects.toThrow("Harness initialization failed");
    expect(runtime.scope(task.id).control).toBeUndefined();
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
  } finally { await runtime.close(); store.close(); }
});

for (const phase of ["preparation", "initialization", "worker", "validation", "finalization"] as const) {
  it(`rejects resume during goal-update ${phase} and resumes the new goal after completion`, async () => {
    const config = testConfig(await tempDir(), await tempDir(), 4310);
    await loadSettings(config);
    const store = new Store(":memory:");
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let reached = false;
    const hold = async (at: typeof phase) => {
      if (phase === at) { reached = true; await gate; }
    };
    const controlled = controlledFactory(config, store, async (input, _text, signal) => {
      if (input.role === "worker") {
        await hold("worker");
        await writeFile(join(input.cwd, "openspec/changes/existing/proposal.md"), "Updated goal");
      } else if (input.role === "taskLead") {
        await invoke(input, "delegate_worker", { name: "Editor", assignment: "Update artifacts", thinkingLevel: "low" }, signal);
        await invoke(input, "complete_plan_update", { summary: "Updated" }, signal);
      }
      return "";
    });
    const create = controlled.factory.createActor.bind(controlled.factory);
    controlled.factory.createActor = async input => {
      if (input.role === "worker") await hold("initialization");
      return create(input);
    };
    const runtime = new Runtime(config, store, controlled.factory);
    const changeRoot = join(config.project, "openspec/changes/existing");
    await mkdir(changeRoot, { recursive: true });
    await writeFile(join(changeRoot, "proposal.md"), "Old goal");
    const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
    const schedule = vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
    const pause = runtime.pause.bind(runtime);
    vi.spyOn(runtime, "pause").mockImplementation(async (...args) => {
      const result = await pause(...args);
      await hold("preparation");
      return result;
    });
    vi.spyOn(runtime.engineering, "cli").mockImplementation(async () => {
      await hold("validation");
      return "{}";
    });
    let refreshes = 0;
    vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () => {
      if (++refreshes === 2) await hold("finalization");
      return store.task(task.id);
    });
    const update = runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "New", goal: "New goal", criteria: ["Works"] });
    const settled = update.catch(() => undefined);
    try {
      await waitFor(() => reached);
      if (phase === "preparation") expect(runtime.scope(task.id).control).toBeUndefined();
      await expect(runtime.resume(task.id)).rejects.toMatchObject({ code: "GOAL_UPDATE_IN_PROGRESS", status: 409 });
      expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
      expect(schedule).not.toHaveBeenCalled();
      release();
      const result = await update;
      expect(result).toMatchObject({ status: "queued", goalRevision: 2, confirmedGoal: "New goal" });
      expect(schedule).toHaveBeenCalledTimes(1);
      expect(runtime.scope(task.id).control).toBeUndefined();
      store.patchTask(task.id, { status: "paused", pauseReason: "User pause" });
      await expect(runtime.resume(task.id)).resolves.toMatchObject({ accepted: true });
      expect(schedule).toHaveBeenCalledTimes(2);
    } finally { release(); await settled; await runtime.close(); store.close(); }
  });
}

it.each(["stale", "workerFailure"] as const)("releases resume protection after a %s goal update", async failure => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "worker") throw new Error("Worker failed");
    if (input.role === "taskLead")
      await invoke(input, "delegate_worker", { name: "Editor", assignment: "Update", thinkingLevel: "low" }, signal);
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const changeRoot = join(config.project, "openspec/changes/existing");
  await mkdir(changeRoot, { recursive: true });
  await writeFile(join(changeRoot, "proposal.md"), "Old goal");
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  try {
    await expect(runtime.changeGoal(task.originMainSessionId, task.id, failure === "stale" ? 0 : 1,
      { title: "New", goal: "New goal", criteria: ["Works"] })).rejects.toThrow();
    if (failure === "stale") await expect(runtime.resume(task.id)).resolves.toMatchObject({ accepted: true });
    else await expect(runtime.resume(task.id)).rejects.toMatchObject({ code: "PLAN_UPDATE_INCOMPLETE" });
  } finally { await runtime.close(); store.close(); }
});

it("keeps resume protection for a queued goal update after the preceding update settles", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let secondReached = false;
  const controlled = controlledFactory(config, store, async (input, text, signal) => {
    if (input.role === "worker") {
      const goal = JSON.parse(text).scope.control.goal.goal;
      if (goal === "Second goal") { secondReached = true; await gate; }
      expect(store.task(input.taskId!).status).toBe("paused");
      await writeFile(join(input.cwd, "openspec/changes/existing/proposal.md"), goal);
    } else if (input.role === "taskLead") {
      await invoke(input, "delegate_worker", { name: "Editor", assignment: "Update", thinkingLevel: "low" }, signal);
      await invoke(input, "complete_plan_update", { summary: "Updated" }, signal);
    }
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const changeRoot = join(config.project, "openspec/changes/existing");
  await mkdir(changeRoot, { recursive: true });
  await writeFile(join(changeRoot, "proposal.md"), "Old goal");
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () => store.task(task.id));
  const first = runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "First", goal: "First goal", criteria: ["Works"] });
  const second = runtime.changeGoal(task.originMainSessionId, task.id, 2, { title: "Second", goal: "Second goal", criteria: ["Works"] });
  const settled = Promise.allSettled([first, second]);
  try {
    await first;
    await waitFor(() => secondReached);
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 2 });
    await expect(runtime.resume(task.id)).rejects.toMatchObject({ code: "GOAL_UPDATE_IN_PROGRESS" });
    release();
    await expect(second).resolves.toMatchObject({ status: "queued", goalRevision: 3, confirmedGoal: "Second goal" });
    store.patchTask(task.id, { status: "paused", pauseReason: "User pause" });
    await expect(runtime.resume(task.id)).resolves.toMatchObject({ accepted: true });
  } finally { release(); await settled; await runtime.close(); store.close(); }
});
