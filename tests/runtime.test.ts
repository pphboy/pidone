import { it, expect, vi } from "vitest";
import { join } from "node:path";
import { mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { Runtime } from "../src/server/runtime.js";
import { IntegrationBlocked } from "../src/server/engineering.js";
import { AppError, Store, newId, now } from "../src/server/store.js";
import { loadSettings } from "../src/server/config.js";
import type { Message, Task } from "../src/shared/contracts.js";
import { controlledFactory, invoke, submitReport, toolData, waitFor, type Behavior } from "./fakes.js";
import replay from "./fixtures/worker-review-replay.json";
import { exec, fixtureProposalSchema, gitProject, integrationInput, taskFixture, tempDir, testConfig, testConfig as serverConfig, writeFixturePlan, reviewedProposalFixture } from "./helpers.js";
import {
  prepareAttachments,
  saveAttachmentFiles,
} from "../src/server/attachments.js";

function workItem(id: string, ownedPaths: string[], dependencies: string[] = []) {
  return {
    id,
    name: id,
    assignment: `Complete ${id}`,
    thinkingLevel: "low" as const,
    dependencies,
    ownedPaths,
    acceptanceCriteria: [`Verify ${id}`],
    expectedArtifacts: [`Report the result of ${id}`],
  };
}

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function stubTaskPreparation(runtime: Runtime) {
  const worktree = runtime.config.project;
  vi.spyOn(runtime.engineering, "prepareWorkspace").mockResolvedValue({
    workspace: { worktree, baseSha: "base", baseBranch: "main" },
  });
  return vi.spyOn(runtime.engineering, "prepare").mockImplementation(async (task) =>
    runtime.store.patchTask(task.id, { changeRoot: join(worktree, "change") }),
  );
}

async function completionFixture(behavior: Behavior = async () => "没有后续工作") {
  const root = await tempDir(), store = new Store(":memory:"),
    config = testConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async (input, text, signal, images) => {
    if (input.role !== "main") return behavior(input, text, signal, images);
    const event = JSON.parse(text);
    if (event.event === "task_delivered")
      await invoke(input, "publish_delivery", { taskId: event.scope.task.id });
    return "已汇报实际结果";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(taskFixture(store, {
    status: "paused", worktree: root, changeRoot: join(root, "change"),
    commitSha: "current", mergeSha: "current",
  }));
  const git = vi.spyOn(runtime.engineering, "git").mockImplementation(
    async (_id, _cwd, args) => args[0] === "rev-parse" ? "current" : "",
  );
  vi.spyOn(runtime.engineering, "taskTip").mockImplementation((task, signal) =>
    runtime.engineering.git(task.id, task.worktree!, ["rev-parse", "HEAD"], signal));
  vi.spyOn(runtime.engineering, "checkpoint").mockImplementation(async (task, _message, signal) => {
    const sha = await runtime.engineering.taskTip(task, signal);
    store.patchTask(task.id, { commitSha: sha });
    return sha;
  });
  vi.spyOn(runtime.engineering, "taskTip").mockImplementation((task, signal) =>
    runtime.engineering.git(task.id, task.worktree!, ["rev-parse", "HEAD"], signal));
  const todos = vi.spyOn(runtime.engineering, "todos").mockResolvedValue([
    { id: "1", text: "The page works", done: true },
  ]);
  const preview = {
    ready: true, codeSha: "current", goalRevision: 1, url: "http://127.0.0.1:9999",
  };
  const previewGet = vi.spyOn(runtime.previews, "get").mockReturnValue(preview as never);
  for (const kind of ["test", "browser"] as const)
    store.check({
      id: newId("check"), taskId: task.id, name: kind, kind,
      command: "fixture", codeSha: "current", goalRevision: 1,
      exitCode: 0, output: "pass", createdAt: now(),
    });
  return {
    runtime, store, controlled, config, task, git, todos, preview, previewGet,
    close: async () => { await runtime.close(); store.close(); },
  };
}

it("lists Worker candidates for TaskLead and rejects incomplete Skill delegations before creating a Worker", async () => {
  const root = await tempDir(), config = testConfig(root, await tempDir(), 4310), store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "done");
  const runtime = new Runtime(config, store, controlled.factory);
  const resources = controlled.factory.resources;
  try {
    const task = store.insertTask(taskFixture(store, { status: "running", worktree: root }));
    vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
    const lead = { role: "taskLead" as const, taskId: task.id, name: "Lead", cwd: root,
      sessionId: store.createSession(task.title, task.id).id };
    const input = { ...lead, tools: runtime["leadTools"](lead.sessionId, task.id) };
    const scope = async () => {
      const [result] = (await invoke(input, "read_scope", {})).content;
      if (result?.type !== "text") throw new Error("Missing scope result");
      return JSON.parse(result.text);
    };
    expect((await scope()).workerSkills).toEqual([]);
    const workerSkill = await resources.createSkill({ name: "worker-only", description: "Worker instructions" });
    const leadSkill = await resources.createSkill({ name: "lead-only", description: "Lead instructions" });
    await resources.setRoleSkill("worker", workerSkill.id, true, workerSkill.selectionVersion);
    await resources.setRoleSkill("taskLead", leadSkill.id, true, leadSkill.selectionVersion);
    expect((await scope()).workerSkills).toEqual([{ id: workerSkill.id, name: workerSkill.name, description: workerSkill.description }]);
    const delegate = (skillIds?: string[]) => invoke(input, "delegate_worker", {
      name: "Worker", assignment: "Read the summary", thinkingLevel: "low", skillIds,
    });
    await expect(delegate([workerSkill.id, leadSkill.id])).rejects.toThrow(leadSkill.id);
    await expect(invoke(input, "delegate_worker", { workItems: [
      { ...workItem("explicit-a", ["a.txt"]), skillIds: [workerSkill.id] },
      { ...workItem("explicit-b", ["b.txt"]), skillIds: [leadSkill.id] },
    ] })).rejects.toThrow(leadSkill.id);
    expect(store.workItemOutcomes(task.id, task.goalRevision)).toEqual([]);
    const broken = await resources.createSkill({ name: "broken", description: "To be removed" });
    await resources.setRoleSkill("worker", broken.id, true, broken.selectionVersion);
    const snapshot = await resources.snapshot("worker");
    await writeFile(join(snapshot.skillDirs[snapshot.skillIds.indexOf(broken.id)]!, "SKILL.md"), "# Invalid Skill");
    await expect(delegate([workerSkill.id, broken.id])).rejects.toThrow(broken.id);
    const good = await resources.detail(workerSkill.id);
    await resources.deleteSkill(workerSkill.id, good.contentVersion);
    await expect(delegate([workerSkill.id])).rejects.toThrow(workerSkill.id);
    expect(store.executions(task.id)).toHaveLength(0);
    expect(store.skillUsage(task.id).records).toEqual([]);
    await delegate();
    await delegate([]);
    await runtime.scope(task.id).workerJobs.drain();
    expect(controlled.runs.filter(r => r.input.role === "worker").map(r => JSON.parse(r.text).skills)).toEqual([undefined, undefined]);
  } finally { await runtime.close(); store.close(); }
});

it("keeps accepted Skill materials for a queued WorkItem until it settles", async () => {
  const prerequisite = gate();
  const root = await tempDir(), config = testConfig(root, await tempDir(), 4310), store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async input => {
    if (input.name === "first") await prerequisite.promise;
    return '{"status":"completed","summary":"Done"}';
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const resources = controlled.factory.resources;
  try {
    const task = store.insertTask(taskFixture(store, { status: "running", worktree: root }));
    const session = store.createSession(task.title, task.id);
    const lead = { role: "taskLead" as const, taskId: task.id, name: "Lead", cwd: root, sessionId: session.id,
      tools: runtime["leadTools"](session.id, task.id) };
    vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
    const skill = await resources.createSkill({ name: "queued-skill", description: "Instructions for the successor" });
    await resources.setRoleSkill("worker", skill.id, true, skill.selectionVersion);
    const receipt = toolData(await invoke(lead, "delegate_worker", { workItems: [
      workItem("first", ["first.txt"]),
      { ...workItem("second", ["second.txt"], ["first"]), skillIds: [skill.id] },
    ] }));
    expect(receipt).toMatchObject({ accepted: true, assignmentIds: ["first", "second"] });
    await waitFor(() => controlled.runs.some(run => run.input.name === "first"));
    expect(controlled.runs.some(run => run.input.name === "second")).toBe(false);
    const { selectionVersion, contentVersion } = await resources.detail(skill.id);
    await resources.setRoleSkill("worker", skill.id, false, selectionVersion);
    await expect(resources.deleteSkill(skill.id, contentVersion)).rejects.toMatchObject({ code: "SKILL_IN_USE" });

    prerequisite.resolve();
    await runtime.scope(task.id).workerJobs.drain();
    const input = controlled.runs.find(run => run.input.name === "second");
    expect(input).toBeDefined();
    expect(JSON.parse(input!.text).skills).toMatchObject([
      { id: skill.id, name: "queued-skill", content: expect.stringContaining("Instructions for the successor") },
    ]);
    await resources.deleteSkill(skill.id, contentVersion);
  } finally { prerequisite.resolve(); await runtime.close(); store.close(); }
});

function localFileBlock() {
  return new IntegrationBlocked(
    "INTEGRATION_APPLY_BLOCKED", "交付会触及用户正在编辑的文件",
    "在任务工作区准备兼容方案", "Please commit or stash your changes", "task-source",
  );
}

it("rejects malformed merge messages before stopping the preview and lets the lead correct them", async () => {
  const accepted = { message: `feat!: add ${"𠮷".repeat(46)}` };
  const f = await completionFixture(async (input, _text, signal) => {
    for (const [params, error] of [
      [{}, "请提供合并提交消息"],
      [{ message: "Merge task branch" }, "首行须为"],
      [{ message: "fix(storage): " }, "首行须为"],
      [{ message: accepted.message + "𠮷" }, "最多 50 个字符"],
      [{ message: "fix(storage): prevent deadlock。" }, "末尾不得加句号"],
      [{ message: "fix(storage): prevent deadlock\nMissing blank line" }, "需要一个空行"],
    ] as const) {
      await expect(invoke(input, "integrate", params, signal)).rejects.toThrow(error);
    }
    expect(stop).not.toHaveBeenCalled();
    expect(integrate).not.toHaveBeenCalled();
    await invoke(input, "integrate", accepted, signal);
    return "已整合";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  const stop = vi.spyOn(f.runtime.previews, "stop");
  const integrate = vi.spyOn(f.runtime.engineering, "integrate")
    .mockImplementation(async id => f.store.patchTask(id, { mergeSha: "current" }));
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(integrate).toHaveBeenCalledExactlyOnceWith(
      f.task.id, expect.any(AbortSignal), accepted.message, expect.any(AbortSignal),
    );
    expect(f.store.task(f.task.id).status).toBe("completed");
  } finally { await f.close(); }
});

it("settles a rejected Task source check even when the lead never calls integrate", async () => {
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected continuation on the foreign branch");
    await expect(invoke(input, "run_check", { name: "Sources", command: "exit 0" }, signal))
      .rejects.toMatchObject({ code: "TASK_SOURCE_CHANGED" });
    await invoke(input, "report_progress", { summary: "等待核对任务的来源分支" }, signal);
    return "等待分支核对";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  const checkpoint = vi.spyOn(f.runtime.engineering, "checkpoint")
    .mockRejectedValue(new IntegrationBlocked("TASK_SOURCE_CHANGED", "任务工作区的来源已变化", "核对分支"));
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(checkpoint).toHaveBeenCalledTimes(1);
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", phase: "交付受阻" });
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead")).toHaveLength(1);
  } finally { await f.close(); }
});

it.each(["resume", "decision"])("settles a Main decision request without integrating and gives %s one recheck", async handoff => {
  const request = "请确认是否授权替换项目现有内容";
  let starts = 0, peerId = "";
  const f = await completionFixture(async (input, text, signal) => {
    if (input.taskId === peerId) {
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      return "";
    }
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected task_continue while waiting for Main");
    if (++starts === 1) {
      await invoke(input, "ask_main", { message: request }, signal);
      await invoke(input, "ask_main", { message: request }, signal);
    } else {
      await invoke(input, "read_scope", {}, signal);
    }
    await invoke(input, "report_progress", { summary: "仍在等待授权" }, signal);
    return "等待 Main 决定";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  const integrate = vi.spyOn(f.runtime.engineering, "integrate");
  const mainEvents = () => f.controlled.runs.filter(run => run.input.role === "main")
    .map(run => JSON.parse(run.text)).filter(event => event.scope.task.id === f.task.id);
  const leadEvents = () => f.controlled.runs.filter(run => run.input.role === "taskLead" && run.input.taskId === f.task.id)
    .map(run => JSON.parse(run.text).event);
  try {
    const next = taskFixture(f.store, { status: "paused", worktree: f.config.project, changeRoot: join(f.config.project, "next") });
    peerId = next.id;
    f.store.insertTask(next);
    await f.runtime.resume(peerId);
    await waitFor(() => f.controlled.runs.some(run => run.input.taskId === peerId));
    await f.runtime.resume(f.task.id);
    await waitFor(() => mainEvents().length > 0);
    expect(leadEvents()).toEqual(["task_start"]);
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", pauseReason: expect.stringContaining(request) });
    expect(mainEvents().map(event => [event.event, event.message])).toEqual([["lead_request", request]]);

    if (handoff === "decision") {
      const main = f.controlled.inputs.find(input => input.role === "main")!;
      await waitFor(() => now() > f.store.task(f.task.id).updatedAt);
      const decision = "先保留本地改动，按兼容方案继续";
      f.store.message(f.task.originMainSessionId, "user", decision);
      await invoke(main, "resume_task", { taskId: f.task.id, decision });
    } else await f.runtime.resume(f.task.id);
    expect(f.store.task(peerId).status).toBe("running");
    await waitFor(() => f.store.task(f.task.id).status === "failed");
    await f.runtime.scope(f.task.id).job;
    expect(leadEvents()).toEqual(["task_start", "task_start"]);
    expect(mainEvents().map(event => event.event)).toEqual(["lead_request"]);
    expect(f.store.task(f.task.id).pauseReason).toContain(request);
    expect(integrate).not.toHaveBeenCalled();
  } finally { await f.close(); }
});

it("settles a resumed sync blocker after a read-only recheck while another lead keeps running", async () => {
  let starts = 0, peerId = "";
  let resumedFacts = "";
  const f = await completionFixture(async (input, text, signal) => {
    if (input.taskId === peerId) {
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      return "";
    }
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected automatic retry of the same blocker");
    if (++starts === 1) await invoke(input, "integrate", integrationInput, signal);
    else {
      const scope = await invoke(input, "read_scope", {}, signal);
      resumedFacts = text + JSON.stringify(scope.content);
    }
    await invoke(input, "report_progress", { summary: "仍在等待 Git 索引锁释放" }, signal);
    return "等待外部操作";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  const integrate = vi.spyOn(f.runtime.engineering, "integrate").mockRejectedValue(
    new IntegrationBlocked("INTEGRATION_SYNC_BLOCKED", "项目已更新，Task 的 Git 索引锁仍在使用", "等待锁释放后续接"),
  );
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    const before = f.store.task(f.task.id);
    expect(before).toMatchObject({ status: "failed", pauseReason: expect.stringContaining("索引锁") });

    const next = taskFixture(f.store, { status: "paused", worktree: f.config.project, changeRoot: join(f.config.project, "next") });
    peerId = next.id;
    f.store.insertTask(next);
    await f.runtime.resume(peerId);
    await waitFor(() => f.controlled.runs.some(run => run.input.taskId === peerId));
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(f.store.task(peerId).status).toBe("running");
    const leadEvents = f.controlled.runs.filter(run => run.input.role === "taskLead" && run.input.taskId === f.task.id);
    expect(leadEvents.map(run => JSON.parse(run.text).event)).toEqual(["task_start", "task_start"]);
    expect(resumedFacts).toContain("索引锁");
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", phase: before.phase, pauseReason: expect.stringContaining("索引锁") });
    expect(integrate).toHaveBeenCalledTimes(1);
  } finally { await f.close(); }
});

it("keeps a Main wait after explicitly repeating the same successful check on the same revision", async () => {
  const request = "请 Main 确认替换范围", command = "git diff --quiet --exit-code";
  let starts = 0;
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event !== "task_start") throw new Error("Unchanged evidence triggered task_continue");
    await invoke(input, "run_check", { name: "核对文件状态", command }, signal);
    if (++starts === 1) await invoke(input, "ask_main", { message: request }, signal);
    await invoke(input, "report_progress", { summary: "仍在等待原决定" }, signal);
    return "等待决定";
  });
  await exec("git", ["init", "--quiet"], { cwd: f.config.project });
  f.store.patchTask(f.task.id, { mergeSha: null });
  vi.spyOn(f.runtime.engineering, "checkpoint").mockResolvedValue("current");
  const integrate = vi.spyOn(f.runtime.engineering, "integrate");
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", pauseReason: request });

    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    const checks = f.store.checks(f.task.id).filter(check => check.command === command);
    expect(checks.map(({ goalRevision, codeSha, exitCode }) => [goalRevision, codeSha, exitCode]))
      .toEqual([[1, "current", 0], [1, "current", 0]]);
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead").map(run => JSON.parse(run.text).event))
      .toEqual(["task_start", "task_start"]);
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", pauseReason: request });
    expect(integrate).not.toHaveBeenCalled();
  } finally { await f.close(); }
});

it("gives a resumed Main wait one follow-up for new evidence and stops after a progress-only turn", async () => {
  const request = "等待 Main 确认修改范围";
  let starts = 0, followups = 0;
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event === "task_start") {
      if (++starts === 1) await invoke(input, "ask_main", { message: request }, signal);
      else await invoke(input, "run_check", { name: "新增的环境验证", command: "test -d ." }, signal);
    } else if (++followups > 1) throw new Error("A progress report started another turn");
    await invoke(input, "report_progress", { summary: "仍在等原决定" }, signal);
    return "已核对当前环境";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  vi.spyOn(f.runtime.engineering, "checkpoint").mockResolvedValue("current");
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(f.store.checks(f.task.id).filter(check => check.command === "test -d ."))
      .toEqual([expect.objectContaining({ goalRevision: 1, codeSha: "current", exitCode: 0 })]);
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead").map(run => JSON.parse(run.text).event))
      .toEqual(["task_start", "task_start", "task_continue"]);
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", pauseReason: request });
  } finally { await f.close(); }
});

it("recovers a saved integration wait when a fresh runtime only reads its status on resume", async () => {
  const reason = "项目已合入，Task 的索引锁占用中\n下一步：待 Git 释放锁后同步";
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected retry of the saved blocker");
    const scope = await invoke(input, "read_scope", {}, signal);
    expect(text + JSON.stringify(scope.content)).toContain("索引锁占用中");
    return "仍在等待";
  });
  f.store.patchTask(f.task.id, { status: "failed", phase: "交付受阻", pauseReason: reason, mergeSha: null });
  const integrate = vi.spyOn(f.runtime.engineering, "integrate");
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(f.controlled.runs.map(run => run.input.role)).toEqual(["taskLead"]);
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", phase: "交付受阻", pauseReason: reason });
    expect(integrate).not.toHaveBeenCalled();
  } finally { await f.close(); }
});

it("continues authorized work after an informational Main request", async () => {
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event === "task_start") {
      await invoke(input, "ask_main", { message: "建议后续另开 Task 支持导出", waitForDecision: false }, signal);
    } else {
      await invoke(input, "integrate", integrationInput, signal);
    }
    return "已完成当前可推进的工作";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  const integrate = vi.spyOn(f.runtime.engineering, "integrate").mockImplementation(async id =>
    f.store.patchTask(id, { mergeSha: "current" }));
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(f.store.task(f.task.id).status).toBe("completed");
    expect(integrate).toHaveBeenCalledTimes(1);
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead").map(run => JSON.parse(run.text).event))
      .toEqual(["task_start", "task_continue"]);
  } finally { await f.close(); }
});

it.each(["decision", "worker"])("continues the waiting Task after a %s handoff", async handoff => {
  const request = "请决定如何处理现有文件";
  const decision = "保留现有文件并采用兼容实现";
  let starts = 0;
  const f = await completionFixture(async (input, text, signal) => {
    if (input.role === "worker") return "已完成授权的兼容性核对";
    const event = JSON.parse(text);
    if (event.event === "task_start") {
      if (++starts === 1) await invoke(input, "ask_main", { message: request }, signal);
      else if (handoff === "decision") {
        expect(event.mainDecision).toMatchObject({ request, decision });
        await invoke(input, "run_check", { name: "验证已选行为", command: "exit 0" }, signal);
      }
      else await invoke(input, "delegate_worker", {
        name: "Review", assignment: "核对已获授权的兼容实现", thinkingLevel: "low",
      }, signal);
    } else {
      if (starts < 2) throw new Error("Unexpected continuation before resume");
      expect(event.mainDecision).toBeUndefined();
      await invoke(input, "integrate", integrationInput, signal);
    }
    return "已记录实际进度";
  });
  vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
  vi.spyOn(f.runtime.engineering, "checkpoint").mockResolvedValue("current");
  const integrate = vi.spyOn(f.runtime.engineering, "integrate").mockImplementation(async id =>
    f.store.patchTask(id, { mergeSha: "current" }));
  f.store.patchTask(f.task.id, { mergeSha: null });
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", pauseReason: expect.stringContaining(request) });
    if (handoff === "decision") {
      await waitFor(() => f.controlled.inputs.some(input => input.role === "main"));
      const main = f.controlled.inputs.find(input => input.role === "main")!;
      const reply = { taskId: f.task.id, decision };
      await expect(invoke(main, "resume_task", reply)).rejects.toMatchObject({ code: "USER_INPUT_REQUIRED" });
      await waitFor(() => now() > f.store.task(f.task.id).updatedAt);
      f.store.message(f.task.originMainSessionId, "user", decision);
      await invoke(main, "resume_task", reply);
    } else await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(f.store.task(f.task.id).status).toBe("completed");
    expect(integrate).toHaveBeenCalledTimes(1);
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead").map(run => JSON.parse(run.text).event))
      .toEqual(["task_start", "task_start", "task_continue"]);
  } finally { await f.close(); }
});

it("drains a Worker already doing authorized work before settling a Main decision request", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await completionFixture(async (input, text, signal) => {
    if (input.role === "worker") { await gate; return "已核对现有状态，仍需授权"; }
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected automatic retry");
    void invoke(input, "delegate_worker", {
      name: "Review", assignment: "在已授权范围内核对当前文件", thinkingLevel: "low",
    }, signal).catch(() => {});
    await waitFor(() => f.controlled.runs.some(run => run.input.role === "worker"));
    await invoke(input, "ask_main", { message: "请确认后续的替换授权" }, signal);
    return "已提交授权请求";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.store.executions(f.task.id).some(e => e.role === "taskLead" && e.status === "completed") ||
      f.store.task(f.task.id).status === "failed");
    expect(f.store.task(f.task.id).status).toBe("running");
    release();
    await f.runtime.scope(f.task.id).job;
    expect(f.store.executions(f.task.id)).toContainEqual(expect.objectContaining({
      role: "worker", result: "已核对现有状态，仍需授权", status: "completed",
    }));
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", pauseReason: expect.stringContaining("替换授权") });
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead")).toHaveLength(1);
  } finally { release(); await f.close(); }
});

it.each([false, true])("reports a block once and settles without another attempt (lead forwarded: %s)", async forwarded => {
  const f = await completionFixture(async (input, _text, signal) => {
    const first = await invoke(input, "integrate", integrationInput, signal);
    const repeated = await invoke(input, "integrate", integrationInput, signal);
    expect(first).toEqual(repeated);
    expect(first.content[0]).toMatchObject({ text: expect.stringContaining("INTEGRATION_APPLY_BLOCKED") });
    await invoke(input, "report_progress", { summary: "我会在任务工作区验证兼容版本" }, signal);
    if (forwarded) {
      for (let i = 0; i < 2; i++)
        await invoke(input, "ask_main", { message: "我会在任务工作区验证兼容版本" }, signal);
    }
    return "交付受阻";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  const integrate = vi.spyOn(f.runtime.engineering, "integrate").mockRejectedValue(localFileBlock());
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.store.task(f.task.id).status === "failed");
    await f.runtime.scope(f.task.id).job;
    expect(integrate).toHaveBeenCalledTimes(1);
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead")).toHaveLength(1);
    expect(f.store.task(f.task.id)).toMatchObject({
      phase: forwarded ? "等待 Main 决定" : "交付受阻", pauseReason: expect.stringContaining("我会在任务工作区验证兼容版本"),
      mergeSha: null, result: null,
    });
    expect(f.store.task(f.task.id).pauseReason).not.toContain("commit or stash");
    await waitFor(() => f.controlled.runs.some(run => run.input.role === "main"));
    expect(f.controlled.runs.filter(run => run.input.role === "main").map(run => JSON.parse(run.text).event))
      .toEqual([forwarded ? "lead_request" : "task_failed"]);
  } finally { await f.close(); }
});

it("reports a project binding blocker in the origin Main once and ends the TaskLead turn", async () => {
  const f = await completionFixture(async (input, _text, signal) => {
    const result = await invoke(input, "integrate", integrationInput, signal);
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining("PROJECT_ROOT") });
    expect(await invoke(input, "integrate", integrationInput, signal)).toEqual(result);
    return "等待核对项目路径";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  const reason = "请确认项目路径";
  const integrate = vi.spyOn(f.runtime.engineering, "integrate")
    .mockRejectedValue(new AppError(400, "PROJECT_ROOT", reason));
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(integrate).toHaveBeenCalledTimes(1);
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", pauseReason: expect.stringContaining(reason) });
    const messages = f.store.messages(f.task.originMainSessionId)
      .filter(message => message.role === "system" && message.taskId === f.task.id);
    expect(messages).toEqual([expect.objectContaining({ content: expect.stringContaining(reason) })]);
    expect(f.controlled.runs.map(run => run.input.role)).toEqual(["taskLead"]);
  } finally { await f.close(); }
});

it.each(["preview", "integrate"])("settles an unexpected %s failure once while another lead keeps running", async stage => {
  let peerId = "";
  const replies: unknown[] = [];
  const f = await completionFixture(async (input, text, signal) => {
    if (input.taskId === peerId) {
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      return "";
    }
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected automatic delivery retry");
    // The SDK also lets the lead finish its turn after a tool throws.
    const attempt = () => invoke(input, "integrate", integrationInput, signal).then(
      reply => reply.content[0], (error: Error) => ({ error: error.message }));
    replies.push(await attempt(), await attempt());
    return "交付结果待核对";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  const stop = vi.spyOn(f.runtime.previews, "stop");
  const integrate = vi.spyOn(f.runtime.engineering, "integrate");
  const error = new Error("unrecognized failure");
  if (stage === "preview") stop.mockRejectedValue(error);
  else integrate.mockRejectedValue(error);
  try {
    const next = taskFixture(f.store, { status: "paused", worktree: f.config.project, changeRoot: join(f.config.project, "next") });
    peerId = next.id;
    f.store.insertTask(next);
    await f.runtime.resume(peerId);
    await waitFor(() => f.controlled.runs.some(run => run.input.taskId === peerId));
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.controlled.runs.some(run => run.input.role === "main"));
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", phase: "交付受阻", result: null });
    expect(f.store.task(peerId).status).toBe("running");
    expect(stop).toHaveBeenCalledTimes(1);
    expect(integrate).toHaveBeenCalledTimes(stage === "preview" ? 0 : 1);
    expect(replies[0]).toMatchObject({ text: expect.stringContaining("INTEGRATION_UNCONFIRMED") });
    expect(replies[0]).toMatchObject({ text: expect.stringContaining("unrecognized failure") });
    expect(replies[1]).toEqual(replies[0]);
    expect(f.controlled.runs.filter(run => run.input.taskId === f.task.id && run.input.role === "taskLead")
      .map(run => JSON.parse(run.text).event)).toEqual(["task_start"]);
    expect(f.controlled.runs.filter(run => run.input.role === "main").map(run => JSON.parse(run.text).event)).toEqual(["task_failed"]);
  } finally { stop.mockRestore(); await f.close(); }
});

it.each(["sync", "unknown"])("keeps the %s block after unrelated code passes a check", async cause => {
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected automatic delivery retry");
    const block = await invoke(input, "integrate", integrationInput, signal);
    await invoke(input, "run_check", { name: "Unrelated change", command: "exit 0" }, signal);
    expect(await invoke(input, "integrate", integrationInput, signal)).toEqual(block);
    return "已报告交付阻塞";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  vi.spyOn(f.runtime.engineering, "checkpoint").mockResolvedValue("unrelated");
  f.git.mockImplementation(async (_id, _cwd, args) => args[0] === "rev-parse" ? "unrelated" : "");
  const failure = cause === "sync" ? new IntegrationBlocked("INTEGRATION_SYNC_BLOCKED", "项目已更新", "等待同步") : new Error("unexpected");
  const integrate = vi.spyOn(f.runtime.engineering, "integrate").mockRejectedValue(failure);
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(f.store.checks(f.task.id)).toContainEqual(expect.objectContaining({ codeSha: "unrelated", exitCode: 0 }));
    expect(integrate).toHaveBeenCalledTimes(1);
    expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", phase: "交付受阻" });
  } finally { await f.close(); }
});

it("accepts missing test evidence for the same SHA only after a successful check", async () => {
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected automatic delivery retry");
    const blocked = await invoke(input, "integrate", integrationInput, signal);
    expect(blocked.content[0]).toMatchObject({ text: expect.stringContaining("CHECK_REQUIRED") });
    await invoke(input, "run_check", { name: "Failing check", command: "exit 1" }, signal);
    expect(await invoke(input, "integrate", integrationInput, signal)).toEqual(blocked);
    await invoke(input, "run_check", { name: "Passing check", command: "exit 0" }, signal);
    await invoke(input, "integrate", integrationInput, signal);
    return "已补齐验证";
  });
  f.store.patchTask(f.task.id, { commitSha: "needs-test", mergeSha: null });
  f.git.mockImplementation(async (_id, _cwd, args) => args[0] === "rev-parse" ? "needs-test" : "");
  vi.spyOn(f.runtime.engineering, "checkpoint").mockResolvedValue("needs-test");
  const integrate = vi.spyOn(f.runtime.engineering, "integrate")
    .mockRejectedValueOnce(new AppError(409, "CHECK_REQUIRED", "缺少测试证据"))
    .mockImplementation(async id => {
      expect(f.store.checks(id).filter(check => check.codeSha === "needs-test").map(check => check.exitCode)).toEqual([1, 0]);
      return f.store.patchTask(id, { status: "paused", phase: "已续接" });
    });
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(integrate).toHaveBeenCalledTimes(2);
    expect(f.store.task(f.task.id).phase).toBe("已续接");
  } finally { await f.close(); }
});

it("keeps a TODO block until the full integration plan passes after a successful check", async () => {
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected automatic delivery retry");
    const blocked = await invoke(input, "integrate", integrationInput, signal);
    await invoke(input, "run_check", { name: "Tests pass while tracking is incomplete", command: "exit 0" }, signal);
    expect(await invoke(input, "integrate", integrationInput, signal)).toEqual(blocked);
    await invoke(input, "run_check", { name: "Verify corrected plan", command: "exit 0" }, signal);
    await invoke(input, "integrate", integrationInput, signal);
    return "已补齐计划";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  vi.spyOn(f.runtime.engineering, "checkpoint").mockResolvedValue("current");
  const unfinished = new AppError(409, "TODOS_UNFINISHED", "追踪文件仍有未完成的检查项");
  // The visible TODO list already looks complete; OpenSpec also counts
  // checkboxes without descriptions in its full tracking result.
  const plan = vi.spyOn(f.runtime.engineering, "checkIntegrationPlan")
    .mockRejectedValueOnce(unfinished)
    .mockImplementation(async task => ({ task, shouldArchive: true }));
  const integrate = vi.spyOn(f.runtime.engineering, "integrate")
    .mockRejectedValueOnce(unfinished)
    .mockImplementation(async id => f.store.patchTask(id, { status: "paused", phase: "已续接" }));
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(plan).toHaveBeenCalledTimes(2);
    expect(integrate).toHaveBeenCalledTimes(2);
    expect(f.store.task(f.task.id).phase).toBe("已续接");
  } finally { await f.close(); }
});

it.each(["tool", "task"])("distinguishes %s cancellation during active integration", async source => {
  const toolController = new AbortController();
  const f = await completionFixture(async (input, text) => {
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected automatic delivery retry");
    await invoke(input, "integrate", integrationInput, toolController.signal);
    return "工具调用已结束";
  });
  const integrate = vi.spyOn(f.runtime.engineering, "integrate").mockImplementation(async (_id, signal) =>
    new Promise<never>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })));
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => integrate.mock.calls.length === 1);
    if (source === "tool") toolController.abort();
    else await f.runtime.pause(f.task.id);
    await f.runtime.scope(f.task.id).job;
    if (source === "tool") expect(f.store.task(f.task.id)).toMatchObject({ status: "failed", phase: "交付受阻" });
    else {
      expect(f.store.task(f.task.id).status).toBe("paused");
      expect(f.runtime.readScope(f.task.id).integrationBlock).toBeUndefined();
    }
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead")).toHaveLength(1);
  } finally { await f.close(); }
});

it("keeps a paused integration's late cancellation out of a resumed Task", async () => {
  let release!: () => void, resolveCancelled!: (error: unknown) => void;
  const finishCancelled = new Promise<void>(resolve => { release = resolve; });
  const cancelledResult = new Promise<unknown>(resolve => { resolveCancelled = resolve; });
  let starts = 0;
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event !== "task_start") throw new Error("Unexpected automatic delivery retry");
    if (++starts === 1) {
      resolveCancelled(await invoke(input, "integrate", integrationInput, signal).then(() => undefined, error => error));
    } else {
      release();
      await cancelledResult;
      await invoke(input, "integrate", integrationInput, signal);
    }
    return "已核对本轮交付";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  const confirmedBlock = new IntegrationBlocked("INTEGRATION_SYNC_BLOCKED", "项目已更新，任务工作区仍有本地改动", "核对保留的文件");
  const integrate = vi.spyOn(f.runtime.engineering, "integrate")
    .mockImplementationOnce(async (_id, signal) => {
      await finishCancelled;
      signal.throwIfAborted();
      throw new Error("Expected the paused integration to be cancelled");
    })
    .mockRejectedValue(confirmedBlock);
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => integrate.mock.calls.length === 1);
    await f.runtime.pause(f.task.id);
    expect(f.store.task(f.task.id).status).toBe("paused");
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.store.task(f.task.id).status === "failed");
    expect(await cancelledResult).toMatchObject({ name: "AbortError" });
    expect(integrate).toHaveBeenCalledTimes(2);
    expect(f.store.task(f.task.id).pauseReason).toContain(confirmedBlock.message);
  } finally { release(); await f.close(); }
});

it.each(["conflict", "workspace-conflict", "lock"])("hands a product decision to the same Task once during a %s block", async cause => {
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event === "task_start") {
      await invoke(input, "integrate", integrationInput, signal);
      await invoke(input, "ask_user", {
        question: "输入框为空时，要灰显还是隐藏发送按钮？",
        kind: "single",
        options: [{ id: "disabled", label: "灰显", recommended: true }, { id: "hidden", label: "隐藏" }],
      }, signal);
    } else {
      expect(JSON.parse(text)).toMatchObject({ event: "question_answer", answer: { content: "灰显" } });
      await invoke(input, "integrate", integrationInput, signal);
    }
    return "已说明方案";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  const error = cause === "conflict" ? localFileBlock() :
    new IntegrationBlocked("INTEGRATION_SYNC_BLOCKED", "项目已更新，Task 工作区尚未同步", "等待同步",
      undefined, cause === "workspace-conflict" ? "workspace-conflict" : undefined);
  const integrate = vi.spyOn(f.runtime.engineering, "integrate").mockRejectedValueOnce(error)
    .mockImplementation(async id => f.store.patchTask(id, { mergeSha: "current" }));
  const session = f.store.createSession(f.task.title, f.task.id);
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => !!f.store.session(session.id).pendingQuestionId);
    await waitFor(() => f.store.executions(f.task.id).some(e => e.role === "taskLead" && e.status === "completed"));
    expect(f.store.task(f.task.id).status).toBe("running");
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead")).toHaveLength(1);
    const questionId = f.store.session(session.id).pendingQuestionId!;
    await f.runtime.answer(session.id, { questionId, optionIds: ["disabled"], text: "" });
    await waitFor(() => ["completed", "failed"].includes(f.store.task(f.task.id).status));
    expect(f.store.task(f.task.id).status).toBe(cause === "lock" ? "failed" : "completed");
    if (cause === "lock") expect(f.store.task(f.task.id).phase).toBe("交付受阻");
    expect(integrate).toHaveBeenCalledTimes(cause === "lock" ? 1 : 2);
    const leadRuns = f.controlled.runs.filter(run => run.input.role === "taskLead");
    expect(leadRuns.map(run => [run.input.taskId, JSON.parse(run.text).event])).toEqual([
      [f.task.id, "task_start"], [f.task.id, "question_answer"],
    ]);
  } finally { await f.close(); }
});

it("allows integration after a new compatible task revision passes verification", async () => {
  let head = "current";
  const f = await completionFixture(async (input, _text, signal) => {
    const block = await invoke(input, "integrate", integrationInput, signal);
    expect(block.content[0]).toMatchObject({ text: expect.stringContaining("INTEGRATION_APPLY_BLOCKED") });
    head = "repaired";
    await invoke(input, "run_check", { name: "兼容行为回归", command: "exit 0" }, signal);
    await invoke(input, "integrate", integrationInput, signal);
    return "已验证兼容方案";
  });
  f.store.patchTask(f.task.id, { mergeSha: null });
  f.git.mockImplementation(async (_id, _cwd, args) => args[0] === "rev-parse" ? head : "");
  vi.spyOn(f.runtime.engineering, "checkpoint").mockImplementation(async task => {
    f.store.patchTask(task.id, { commitSha: head });
    return head;
  });
  const integrate = vi.spyOn(f.runtime.engineering, "integrate").mockRejectedValueOnce(localFileBlock())
    .mockImplementation(async id => {
      expect(f.store.checks(id)).toContainEqual(expect.objectContaining({ codeSha: "repaired", exitCode: 0 }));
      return f.store.patchTask(id, { status: "paused", phase: "Fixture complete" });
    });
  try {
    await f.runtime.resume(f.task.id);
    await f.runtime.scope(f.task.id).job;
    expect(integrate).toHaveBeenCalledTimes(2);
  } finally { await f.close(); }
});

it.each(["empty plan", "unfinished plan", "old checks", "old preview", "dirty workspace", "changed code"] as const)(
  "does not complete a goal with %s",
  async (missing) => {
    const f = await completionFixture();
    f.store.patchTask(f.task.id, { status: "running" });
    if (missing === "empty plan") f.todos.mockResolvedValue([]);
    if (missing === "unfinished plan") f.todos.mockResolvedValue([{ id: "1", text: "Not done", done: false }]);
    if (missing === "old checks") {
      f.store.patchTask(f.task.id, { goalRevision: 2 });
      f.preview.goalRevision = 2;
    }
    if (missing === "old preview") f.preview.goalRevision = 0;
    if (missing === "dirty workspace")
      f.git.mockImplementation(async (_id, _cwd, args) => args[0] === "rev-parse" ? "current" : " M README.md");
    if (missing === "changed code")
      f.git.mockImplementation(async (_id, _cwd, args) => args[0] === "rev-parse" ? "changed" : "");
    try {
      await expect(f.runtime.finish(f.task.id, "Nothing left")).rejects.toMatchObject({ code: "DELIVERY_NOT_READY" });
      expect(f.store.task(f.task.id)).toMatchObject({ status: "running", result: null });
      expect(f.store.eventList(f.task.id).some(event => event.kind === "delivery")).toBe(false);
    } finally { await f.close(); }
  },
);

it.each(["test", "browser"] as const)(
  "uses the latest current %s result for both completion paths and can finish after a successful recheck",
  async (kind) => {
    let calls = 0, release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const f = await completionFixture(async () => {
      if (++calls === 2) await gate;
      return "没有后续工作";
    });
    const previous = f.store.checks(f.task.id).find(check => check.kind === kind)!;
    const timestamp = Date.parse(previous.createdAt);
    const failed = f.store.check({
      ...previous, id: newId("check"), exitCode: 1, output: "Latest verification failed",
      createdAt: new Date(timestamp + 1000).toISOString(),
    });
    try {
      await f.runtime.resume(f.task.id);
      await waitFor(() => calls === 2 || f.store.task(f.task.id).status === "completed");
      expect(f.store.task(f.task.id)).toMatchObject({ status: "running", result: null });
      expect(f.store.eventList(f.task.id).some(event => event.kind === "delivery")).toBe(false);
      await expect(f.runtime.finish(f.task.id, "Too early")).rejects.toMatchObject({ code: "DELIVERY_NOT_READY" });

      const rechecked = f.store.check({
        ...failed, id: newId("check"), exitCode: 0, output: "Verified again",
        createdAt: new Date(timestamp + 2000).toISOString(),
      });
      // Newer failures outside the current scope must not override this result.
      f.store.check({ ...failed, id: newId("check"), goalRevision: 2, createdAt: new Date(timestamp + 3000).toISOString() });
      f.store.check({ ...failed, id: newId("check"), codeSha: "other-version", createdAt: new Date(timestamp + 4000).toISOString() });
      release();
      await waitFor(() => f.store.task(f.task.id).status === "completed");
      await f.runtime.scope(f.task.id).job;
      const result = f.store.task(f.task.id).result!;
      expect(result.checks).toHaveLength(2);
      expect(result.checks).toContain(rechecked.id);
      expect(result.checks).not.toContain(previous.id);
      expect(result.checks).not.toContain(failed.id);
      expect(f.store.checks(f.task.id)).toEqual(expect.arrayContaining([previous, failed, rechecked]));
      expect(calls).toBe(2);
    } finally { release(); await f.close(); }
  },
);

it("does not complete when a newer check fails during evidence reads", async () => {
  const f = await completionFixture();
  f.store.patchTask(f.task.id, { status: "running" });
  f.todos.mockImplementation(async () => {
    await f.runtime.runCheck(f.task.id, "test", 'node -e "process.exit(1)"');
    return [{ id: "1", text: "Works", done: true }];
  });
  try {
    await expect(f.runtime.finish(f.task.id, "Verified earlier")).rejects.toMatchObject({ code: "DELIVERY_NOT_READY" });
    expect(f.store.checks(f.task.id).at(-1)?.exitCode).toBe(1);
    expect(f.store.task(f.task.id)).toMatchObject({ status: "running", result: null });
  } finally { await f.close(); }
});

it("rejects automatic delivery if a Worker writes and settles during evidence reads", async () => {
  const evidenceRead = gate(), releaseEvidence = gate();
  const worktree = await gitProject();
  const sha = (await exec("git", ["rev-parse", "HEAD"], { cwd: worktree })).stdout.trim();
  const f = await completionFixture(async (input, text, signal) => {
    if (input.role === "worker") {
      await writeFile(join(worktree, "late-change.ts"), "export const lateChange = true;\n");
      return "Updated the worktree";
    }
    if (text === "Assign the late change") {
      await invoke(input, "delegate_worker", { name: "Late", assignment: "Modify one file", thinkingLevel: "low" }, signal);
      return "Worker accepted";
    }
    if (text.includes('"event":"task_continue"')) await waitFor(() => signal.aborted);
    return "Check the existing evidence";
  });
  f.git.mockRestore();
  f.preview.codeSha = sha;
  f.store.patchTask(f.task.id, { worktree, commitSha: sha, mergeSha: sha });
  vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
  f.todos.mockImplementationOnce(async () => {
    evidenceRead.resolve();
    await releaseEvidence.promise;
    return [{ id: "1", text: "Works", done: true }];
  });
  for (const check of f.store.checks(f.task.id)) {
    f.store.check({ ...check, id: newId("check"), codeSha: sha });
  }
  const session = f.store.createSession(f.task.title, f.task.id);
  try {
    await f.runtime.resume(f.task.id);
    await evidenceRead.promise;
    await f.runtime.send(session.id, "Assign the late change");
    await waitFor(() => f.store.workItemOutcomes(f.task.id, f.task.goalRevision).some(item => item.status === "completed"));
    expect(f.runtime.scope(f.task.id).workerJobs.size).toBe(0);
    expect((await exec("git", ["status", "--porcelain"], { cwd: worktree })).stdout).toContain("?? late-change.ts");
    releaseEvidence.resolve();
    await waitFor(() => f.store.task(f.task.id).status === "completed" ||
      f.controlled.runs.some(run => run.input.role === "taskLead" && run.text.includes('"event":"task_continue"')));
    expect(f.store.task(f.task.id)).toMatchObject({ status: "running", result: null });
    expect(f.store.eventList(f.task.id).some(event => event.kind === "delivery")).toBe(false);
  } finally { releaseEvidence.resolve(); await f.close(); }
});

it("does not commit completion when the user pauses during evidence reads", async () => {
  const f = await completionFixture();
  f.store.patchTask(f.task.id, { status: "running" });
  let reading = false, release!: () => void;
  f.todos.mockImplementation(async () => {
    reading = true;
    await new Promise<void>(resolve => { release = resolve; });
    return [{ id: "1", text: "Works", done: true }];
  });
  const completion = f.runtime.finish(f.task.id, "Verified").catch(error => error);
  try {
    await waitFor(() => reading);
    await f.runtime.pause(f.task.id);
    release();
    await expect(completion).resolves.toMatchObject({ code: "TASK_NOT_RUNNING" });
    expect(f.store.task(f.task.id)).toMatchObject({ status: "paused", result: null });
  } finally { release?.(); await completion; await f.close(); }
});

it("does not commit completion when the task is deleted during evidence reads", async () => {
  const f = await completionFixture();
  f.store.patchTask(f.task.id, { status: "running" });
  let reading = false, release!: () => void;
  f.todos.mockImplementation(async () => {
    reading = true;
    await new Promise<void>(resolve => { release = resolve; });
    return [{ id: "1", text: "Works", done: true }];
  });
  const completion = f.runtime.finish(f.task.id, "Verified").catch(error => error);
  try {
    await waitFor(() => reading);
    await f.runtime.deleteTask(f.task.id);
    release();
    await expect(completion).resolves.toMatchObject({ code: "TASK_DELETED" });
    expect(f.store.task(f.task.id)).toMatchObject({
      status: "paused", deletedAt: expect.any(String), result: null,
    });
    expect(f.store.eventList(f.task.id).some(event => event.kind === "delivery")).toBe(false);
  } finally { release?.(); await completion; await f.close(); }
});

it.each(["explicit", "automatic"] as const)(
  "closes a verified goal through %s completion, keeps its preview and lets another lead keep running",
  async (mode) => {
    let peerId = "";
    const f = await completionFixture(async (input, _text, signal) => {
      if (input.taskId === peerId) {
        await new Promise<void>((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
      } else if (mode === "explicit") {
        await invoke(input, "finish_task", { summary: "Verified by the team" }, signal);
      }
      return "没有后续工作";
    });
    try {
      f.previewGet.mockRestore();
      const preview = await f.runtime.previews.start(
        f.task,
        "node -e 'require(\"node:http\").createServer((_q,r)=>r.end(\"ready\")).listen(Number(process.env.PORT),process.env.HOST)'",
        "current",
        new AbortController().signal,
      );
      const stop = vi.spyOn(f.runtime.previews, "stop");
      const next = taskFixture(f.store, {
        worktree: f.config.project, changeRoot: join(f.config.project, "next-change"),
      });
      peerId = next.id;
      f.store.insertTask({ ...next, status: "paused" });
      await f.runtime.resume(peerId);
      await waitFor(() => f.controlled.runs.some(run => run.input.taskId === peerId));
      await f.runtime.resume(f.task.id);
      await waitFor(() => f.store.task(f.task.id).status === "completed");
      await f.runtime.scope(f.task.id).job;
      await waitFor(() => f.store.task(next.id).status === "running" &&
        f.store.messages(f.task.originMainSessionId).some(message => message.type === "completion"));
      const calls = f.controlled.runs.filter(run => run.input.role === "taskLead" && run.input.taskId === f.task.id);
      expect(calls).toHaveLength(1);
      expect(JSON.parse(calls[0]!.text).event).toBe("task_start");
      expect(f.store.task(f.task.id).result).toMatchObject({
        url: preview.url, commitSha: "current", mergeSha: "current", previewStatus: "running",
        checks: f.store.checks(f.task.id).map(check => check.id),
      });
      if (mode === "automatic") expect(f.store.task(f.task.id).result?.summary).not.toBe("没有后续工作");
      expect(f.store.eventList(f.task.id).filter(event => event.kind === "delivery")).toHaveLength(1);
      expect(f.store.messages(f.task.originMainSessionId).filter(message => message.type === "completion")).toHaveLength(1);
      await expect(f.runtime.finish(f.task.id, "Late completion")).rejects.toMatchObject({ code: "TASK_NOT_RUNNING" });
      expect(stop).not.toHaveBeenCalled();
      expect(await (await fetch(preview.url)).text()).toBe("ready");
      expect(f.runtime.previews.get(f.task.id)?.ready).toBe(true);
      expect(f.store.task(f.task.id).status).toBe("completed");
    } finally { await f.close(); }
  },
);

it.each(["empty plan", "unfinished plan", "old checks"] as const)(
  "continues real work instead of automatically completing a goal with %s",
  async (missing) => {
    let calls = 0;
    const f = await completionFixture(async (_input, _text, signal) => {
      if (++calls > 1)
        await new Promise<void>((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
      return "没有后续工作";
    });
    if (missing === "empty plan") f.todos.mockResolvedValue([]);
    if (missing === "unfinished plan") f.todos.mockResolvedValue([{ id: "1", text: "Not done", done: false }]);
    if (missing === "old checks") {
      f.store.patchTask(f.task.id, { goalRevision: 2 });
      f.preview.goalRevision = 2;
    }
    try {
      await f.runtime.resume(f.task.id);
      await waitFor(() => calls === 2);
      expect(JSON.parse(f.controlled.runs.filter(run => run.input.role === "taskLead")[1]!.text).event).toBe("task_continue");
      expect(f.store.task(f.task.id)).toMatchObject({ status: "running", result: null });
    } finally { await f.close(); }
  },
);

it("dispatches independent WorkItems concurrently, waits for overlapping writes and blocks failed dependencies", async () => {
  const root = await tempDir(), store = new Store(":memory:");
  const config = testConfig(root, await tempDir(), 4310);
  const writable = gate();
  const controlled = controlledFactory(config, store, async (input, text) => {
    if (input.role !== "worker") return "Ready";
    if (input.name === "A") await writable.promise;
    if (!JSON.parse(text).workItem) return "Single result";
    return JSON.stringify({ status: input.name === "B" ? "failed" : "completed", summary: input.name });
  });
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  const task = store.insertTask(taskFixture(store, { status: "running", worktree: root }));
  const session = store.createSession(task.title, task.id);
  const outcomes = () => store.workItemOutcomes(task.id, task.goalRevision);
  try {
    await runtime.send(session.id, "Review the plan");
    await waitFor(() => controlled.runs.some(run => run.input.role === "taskLead"));
    const lead = controlled.inputs.find(input => input.role === "taskLead")!;
    const batch = invoke(lead, "delegate_worker", {
      workItems: [
        workItem("A", ["src"]),
        workItem("B", ["test"]),
        workItem("overlap", ["src/index.ts"]),
        workItem("dependent", ["report"], ["B"]),
      ],
    });
    try {
      await waitFor(() => outcomes().some(item => item.id === "dependent" && item.status === "blocked"));
      expect(outcomes()).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "A", status: "claimed" }),
        expect.objectContaining({ id: "B", status: "failed", reason: "B" }),
      ]));
      expect(controlled.runs.filter(run => run.input.role === "worker").map(run => run.input.name).sort()).toEqual(["A", "B"]);
    } finally {
      writable.resolve();
      await batch;
    }
    await waitFor(() => outcomes().some(item => item.id === "overlap" && item.status === "completed"));
    await invoke(lead, "delegate_worker", { name: "Single", assignment: "Review", thinkingLevel: "low" });
    await waitFor(() => runtime.readScope(task.id).results.some(result => result.result === "Single result"));
  } finally {
    writable.resolve();
    await runtime.close();
    store.close();
  }
});

it.each(["single", "batch"] as const)("acknowledges a %s delegation before initialization and reports a start failure", async kind => {
  const root = await tempDir(), store = new Store(":memory:");
  const config = testConfig(root, await tempDir(), 4310);
  const initialization = gate();
  const controlled = controlledFactory(config, store, async () => "Ready");
  const create = controlled.factory.createActor.bind(controlled.factory);
  controlled.factory.createActor = async input => {
    if (input.role === "worker") {
      await initialization.promise;
      throw new Error("Worker initialization failed");
    }
    return create(input);
  };
  const runtime = new Runtime(config, store, controlled.factory);
  const requirePlan = vi.spyOn(runtime.engineering, "requirePlan")
    .mockRejectedValueOnce(new AppError(409, "PLAN_NOT_READY", "Missing checklist"))
    .mockResolvedValue();
  const task = store.insertTask(taskFixture(store, { status: "running", worktree: root, implementationStarted: false }));
  const session = store.createSession(task.title, task.id);
  try {
    await runtime.send(session.id, "Review the plan");
    await waitFor(() => controlled.runs.some(run => run.input.role === "taskLead"));
    const lead = controlled.inputs.find(input => input.role === "taskLead")!;
    const args = kind === "batch" ? { workItems: [workItem("A", ["a.ts"])] }
      : { name: "A", assignment: "Review", thinkingLevel: "low" };
    await expect(invoke(lead, "delegate_worker", args)).rejects.toMatchObject({ code: "PLAN_NOT_READY" });
    expect(store.workItemOutcomes(task.id, task.goalRevision)).toEqual([]);
    const receipt = toolData<{ assignmentIds: string[] }>(await invoke(lead, "delegate_worker", args));
    expect(receipt).toMatchObject({ accepted: true, goalRevision: task.goalRevision });
    expect(receipt.assignmentIds).toHaveLength(1);
    expect(requirePlan).toHaveBeenCalledTimes(2);
    expect(runtime.scope(task.id).workerJobs.size).toBe(1);
    expect(store.task(task.id).implementationStarted).toBe(false);
    expect(store.currentActiveWorkers()).toEqual([]);
    initialization.resolve();
    await waitFor(() => store.workItemOutcomes(task.id, task.goalRevision).some(item => item.status === "failed"));
    const scope = toolData(await invoke(lead, "read_scope", {}));
    expect(scope).toMatchObject({ workItems: [{
      id: receipt.assignmentIds[0], status: "failed", reason: "Worker initialization failed",
    }] });
    expect(store.task(task.id).implementationStarted).toBe(false);
  } finally {
    initialization.resolve();
    await runtime.close();
    store.close();
  }
});

it("revokes queued WorkItems without waiting for their prerequisites and validates the request's scope", async () => {
  const root = await tempDir(), store = new Store(":memory:");
  const config = testConfig(root, await tempDir(), 4310);
  const holdWriter = gate();
  const controlled = controlledFactory(config, store, async input => {
    if (input.role !== "worker") return "Ready";
    await holdWriter.promise;
    return JSON.stringify({ status: "completed", summary: "Written" });
  });
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  const task = store.insertTask(taskFixture(store, { status: "running", worktree: root, goalRevision: 2 }));
  const other = store.insertTask(taskFixture(store, { status: "running", worktree: root, goalRevision: 2 }));
  const outcomes = () => store.workItemOutcomes(task.id, task.goalRevision);
  try {
    await runtime.send(store.createSession(task.title, task.id).id, "Inspect work");
    await runtime.send(store.createSession(other.title, other.id).id, "Inspect other work");
    await waitFor(() => controlled.runs.filter(run => run.input.role === "taskLead").length === 2);
    const lead = controlled.inputs.find(input => input.taskId === task.id)!;
    const otherLead = controlled.inputs.find(input => input.taskId === other.id)!;
    await invoke(lead, "delegate_worker", { workItems: [
      workItem("active", ["src"]),
      workItem("waiting-for-path", ["src/index.ts"]),
      workItem("waiting-for-dependency", ["checks"], ["active"]),
      workItem("dependent", ["docs"], ["waiting-for-dependency"]),
    ] });
    await waitFor(() => store.currentActiveWorkers().some(execution => execution.name === "active"));
    await expect(invoke(otherLead, "cancel_work_item", { assignmentId: "active", goalRevision: 2 }))
      .rejects.toMatchObject({ code: "WORK_ITEM_NOT_FOUND" });
    await expect(invoke(lead, "cancel_work_item", { assignmentId: "active", goalRevision: 1 }))
      .rejects.toMatchObject({ code: "STALE_GOAL" });
    for (const assignmentId of ["waiting-for-path", "waiting-for-dependency"]) {
      expect(toolData(await invoke(lead, "cancel_work_item", { assignmentId, goalRevision: 2 })))
        .toMatchObject({ id: assignmentId, status: "cancelling" });
    }
    await waitFor(() => outcomes().some(item => item.id === "dependent" && item.status === "blocked"));
    expect(outcomes()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "waiting-for-path", status: "cancelled" }),
      expect.objectContaining({ id: "waiting-for-dependency", status: "cancelled" }),
    ]));
    expect(toolData(await invoke(lead, "cancel_work_item", { assignmentId: "waiting-for-path", goalRevision: 2 })))
      .toMatchObject({ id: "waiting-for-path", status: "cancelled" });
    expect(controlled.runs.filter(run => run.input.role === "worker").map(run => run.input.name)).toEqual(["active"]);
    expect(store.currentActiveWorkers()).toHaveLength(1);
  } finally {
    holdWriter.resolve();
    await runtime.close();
    store.close();
  }
});

it.each(["replace", "pause"] as const)(
  "holds a revoked WorkItem's write range until its actual stop when asked to %s",
  async action => {
    const workerA = gate(), workerB = gate(), confirmStop = gate();
    const f = await completionFixture(async (input, text, signal) => {
      if (input.role === "worker") {
        if (input.name === "A") {
          await writeFile(join(input.cwd, "a.txt"), "original draft");
          await workerA.promise;
        } else if (input.name === "B") {
          await workerB.promise;
        } else {
          expect(await readFile(join(input.cwd, "a.txt"), "utf8")).toBe("original draft");
        }
        return JSON.stringify({ status: "completed", summary: "Reviewed" });
      }
      if (text.includes('"event":"task_start"')) {
        await invoke(input, "delegate_worker", { workItems: [workItem("A", ["a.txt"]), workItem("B", ["b.txt"])] }, signal);
        return "Delegated";
      }
      if (text === "Change A's approach") {
        await invoke(input, "cancel_work_item", { assignmentId: "A", goalRevision: 1 }, signal);
        return "A is stopping. B continues.";
      }
      if (action === "replace") {
        const view = toolData<{ workItems: { id: string; status: string }[] }>(await invoke(input, "read_scope", {}, signal));
        if (view.workItems.some(item => item.id === "A" && item.status === "cancelled") &&
            !view.workItems.some(item => item.id === "replacement")) {
          await invoke(input, "delegate_worker", { workItems: [workItem("replacement", ["a.txt"])] }, signal);
        }
      }
      return "Reviewing";
    });
    vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
    const create = f.controlled.factory.createActor.bind(f.controlled.factory);
    f.controlled.factory.createActor = async input => {
      const actor = await create(input);
      if (input.role === "worker" && input.name === "A") {
        const abort = actor.abort.bind(actor);
        actor.abort = async () => {
          await abort();
          await confirmStop.promise;
        };
      }
      return actor;
    };
    const outcomes = () => f.store.workItemOutcomes(f.task.id, f.task.goalRevision);
    const hasRun = (name: string) => f.controlled.runs.some(run => run.input.role === "worker" && run.input.name === name);
    try {
      await f.runtime.resume(f.task.id);
      await waitFor(() => f.store.currentActiveWorkers().length === 2);
      const session = f.store.createSession(f.task.title, f.task.id);
      await f.runtime.send(session.id, "Change A's approach");
      await waitFor(() => f.store.messages(session.id).some(message => message.content === "A is stopping. B continues."));
      const lead = f.controlled.inputs.find(input => input.role === "taskLead")!;
      expect(outcomes()).toEqual(expect.arrayContaining([expect.objectContaining({ id: "A", status: "cancelling" })]));
      await invoke(lead, "delegate_worker", { workItems: [workItem("overlapping-probe", ["a.txt"])] });
      expect(outcomes()).toEqual(expect.arrayContaining([expect.objectContaining({ id: "overlapping-probe", status: "queued" })]));
      expect(hasRun("overlapping-probe")).toBe(false);
      if (action === "pause") {
        const paused = f.runtime.pause(f.task.id);
        await waitFor(() => f.store.task(f.task.id).status === "pausing");
        confirmStop.resolve();
        await paused;
        expect(f.store.task(f.task.id).status).toBe("paused");
        expect(hasRun("overlapping-probe")).toBe(false);
      } else {
        await invoke(lead, "cancel_work_item", { assignmentId: "overlapping-probe", goalRevision: 1 });
        await waitFor(() => outcomes().some(item => item.id === "overlapping-probe" && item.status === "cancelled"));
        expect(hasRun("replacement")).toBe(false);
        confirmStop.resolve();
        await waitFor(() => outcomes().some(item => item.id === "replacement" && item.status === "completed"));
        expect(outcomes()).toEqual(expect.arrayContaining([expect.objectContaining({ id: "A", status: "cancelled" })]));
        expect(f.store.currentActiveWorkers().map(execution => execution.name)).toEqual(["B"]);
      }
    } finally { workerA.resolve(); workerB.resolve(); confirmStop.resolve(); await f.close(); }
  },
);

it("keeps formal worktree operations exclusive with Worker admission in either order", async () => {
  const formal = gate(), worker = gate();
  const f = await completionFixture(async input => {
    if (input.role === "worker") await worker.promise;
    return "Done";
  });
  vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
  const checkpoint = vi.mocked(f.runtime.engineering.checkpoint);
  checkpoint.mockImplementationOnce(async () => { await formal.promise; throw new Error("Controlled end of check"); });
  f.store.patchTask(f.task.id, { status: "running" });
  try {
    const session = f.store.createSession(f.task.title, f.task.id);
    await f.runtime.send(session.id, "Look at the task");
    await waitFor(() => f.controlled.runs.some(run => run.input.role === "taskLead"));
    const lead = f.controlled.inputs.find(input => input.role === "taskLead")!;
    const check = f.runtime.runCheck(f.task.id, "Formal", "exit 0").catch(error => error);
    await waitFor(() => checkpoint.mock.calls.length === 1);
    const args = { name: "Writer", assignment: "Write", thinkingLevel: "low" };
    await expect(invoke(lead, "delegate_worker", args)).rejects.toMatchObject({ code: "WORKTREE_BUSY" });
    expect(f.store.workItemOutcomes(f.task.id, f.task.goalRevision)).toEqual([]);
    formal.resolve();
    expect(await check).toMatchObject({ message: "Controlled end of check" });
    await invoke(lead, "delegate_worker", args);
    await waitFor(() => f.store.currentActiveWorkers().length === 1);
    await expect(f.runtime.runCheck(f.task.id, "Formal", "exit 0")).rejects.toMatchObject({ code: "WORKERS_ACTIVE" });
    await expect(invoke(lead, "integrate", integrationInput)).rejects.toMatchObject({ code: "WORKERS_ACTIVE" });
    expect(checkpoint.mock.calls).toHaveLength(1);
  } finally { formal.resolve(); worker.resolve(); await f.close(); }
});

it("replays formal gate outcomes and reports the occupied stage before any engineering side effect", async () => {
  const work = gate(), admit = gate(), init = gate(), stopping = gate();
  const f = await completionFixture(async input => {
    if (input.role === "worker") await work.promise;
    return "Ready";
  });
  vi.spyOn(f.runtime.engineering, "requirePlan").mockImplementation(async () => { await admit.promise; });
  const create = f.controlled.factory.createActor.bind(f.controlled.factory);
  f.controlled.factory.createActor = async input => {
    if (input.name === "writer") await init.promise;
    const actor = await create(input);
    if (input.name === "writer") {
      const abort = actor.abort.bind(actor);
      actor.abort = async () => { await abort(); await stopping.promise; };
    }
    return actor;
  };
  const preview = vi.spyOn(f.runtime.previews, "start").mockResolvedValue(f.preview as never);
  const command = vi.spyOn(f.runtime.runner, "run");
  const checkpoint = vi.mocked(f.runtime.engineering.checkpoint);
  f.store.patchTask(f.task.id, { status: "running", mergeSha: null });
  const sessionId = f.store.createSession(f.task.title, f.task.id).id;
  try {
    await f.runtime.send(sessionId, "Read the task");
    await waitFor(() => !!f.runtime.scope(f.task.id).lead);
    const lead = f.controlled.inputs.find(i => i.role === "taskLead")!;
    const call = async (tool: string) => toolData<{code?: string; blockedBy?: unknown[]; action?: string; url?: string}>(
      await invoke(lead, tool, tool === "run_check" ? { name: "Check", command: "fixture-check" } : { command: "preview" }));
    const dispatch = invoke(lead, "delegate_worker", {workItems: [
      workItem("writer", ["a"]), workItem("next", ["b"], ["writer"]),
    ]});
    await waitFor(() => vi.mocked(f.runtime.engineering.requirePlan).mock.calls.length > 0);
    expect((await call("start_preview")).blockedBy).toEqual([{ status: "admitting" }]);
    admit.resolve();
    await dispatch;
    await waitFor(() => f.store.workItemOutcomes(f.task.id, 1).some(x => x.status === "claimed"));
    expect((await call("start_preview")).blockedBy).toMatchObject([
      { workItemId: "writer", status: "starting" }, { workItemId: "next", status: "queued" },
    ]);
    init.resolve();
    await waitFor(() => f.store.currentActiveWorkers().length === 1);
    const workerGates = replay.gates.filter(g => g.outcome === "WORKERS_ACTIVE");
    expect(workerGates.filter(g => g.tool === "start_preview")).toHaveLength(5);
    expect(workerGates.filter(g => g.tool === "run_check")).toHaveLength(1);
    for (const sample of workerGates) {
      expect(await call(sample.tool)).toMatchObject({ code: sample.outcome, action: "wait_for_events",
        blockedBy: [{ workItemId: "writer", status: "running", workerId: expect.any(String) },
          { workItemId: "next", status: "queued" }] });
    }
    await invoke(lead, "cancel_work_item", { assignmentId: "writer", goalRevision: 1 });
    expect((await call("run_check")).blockedBy).toMatchObject([{ status: "cancelling" }, { status: "queued" }]);
    stopping.resolve();
    await f.runtime.scope(f.task.id).workerJobs.drain();
    const missing = replay.gates.find(g => g.outcome === "INTEGRATION_REQUIRED")!;
    expect(await call(missing.tool)).toMatchObject({ ok: false, code: missing.outcome, action: "integrate" });
    expect(checkpoint).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(command.mock.calls.some(args => args[2] === "fixture-check")).toBe(false);
    expect(f.store.checks(f.task.id)).toHaveLength(2); // Only completionFixture's original evidence.
    f.store.patchTask(f.task.id, { mergeSha: "current" });
    expect(await call(replay.gates.at(-1)!.tool)).toHaveProperty("url", f.preview.url);
    expect(preview).toHaveBeenCalledTimes(1);
  } finally {
    admit.resolve(); init.resolve(); stopping.resolve(); work.resolve(); await f.close();
  }
});

it.each(["early", "question", "main", "cancel", "settle", "pause", "goal update"] as const)(
  "consumes only current write reviews across %s", async timing => {
    const first = gate(), work = gate();
    const reviews: { range: string }[][] = [];
    let peakLead = 0, activeLead = 0;
    const f = await completionFixture(async (input, text, signal) => {
      if (input.role === "worker") {
        if (input.name === "source") await work.promise;
        return '{"status":"completed","summary":"done"}';
      }
      peakLead = Math.max(peakLead, ++activeLead);
      try {
        const prompt = JSON.parse(text);
        if (prompt.event === "task_start") {
          await invoke(input, "delegate_worker", { workItems: [
            workItem("source", ["source.md"]), workItem("downstream", ["check.md"], ["source"]),
          ] }, signal);
          if (timing === "question") await invoke(input, "ask_user", { kind: "text", question: "Review?" }, signal);
          if (timing === "main") await invoke(input, "ask_main", { message: "Need a decision" }, signal);
          if (timing === "settle") {
            const result = toolData(await invoke(input, "start_preview", { command: "preview" }, signal));
            expect(result).toMatchObject({ code: "WORKERS_ACTIVE" });
          }
          await first.promise;
        }
        if (prompt.workerReviews) {
          reviews.push(prompt.workerReviews);
          if (timing === "cancel")
            await invoke(input, "cancel_work_item", { assignmentId: "source", goalRevision: 1 }, signal);
        }
        return "Reviewed";
      } finally { activeLead--; }
    });
    vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
    const scope = f.runtime.scope(f.task.id);
    try {
      for (const path of ["source.md", "probe.md"]) await writeFile(join(f.config.project, path), "output");
      await f.runtime.resume(f.task.id);
      await waitFor(() => f.store.currentActiveWorkers().length === 1);
      const observe = f.controlled.inputs.find(i => i.name === "source")!.onWorkerWrite!;
      observe(join(f.config.project, "source.md"));
      if (timing !== "cancel") observe(join(f.config.project, "probe.md"));
      expect(scope.workerJobs.pendingWriteReviews().length).toBe(timing === "cancel" ? 1 : 2);
      expect(reviews).toEqual([]);
      if (timing === "pause" || timing === "goal update") {
        const stop = timing === "pause" ? f.runtime.pause(f.task.id) :
          f.runtime.changeGoal(f.task.originMainSessionId, f.task.id, 1, {
            title: "Replan", goal: "Update goal", criteria: ["Evidence"],
          }).catch(() => {});
        await waitFor(() => scope.controller.signal.aborted);
        first.resolve(); work.resolve(); await stop;
        observe(join(f.config.project, "source.md"));
        expect(scope.workerJobs.pendingWriteReviews()).toEqual([]);
        expect(reviews).toEqual([]);
        return;
      }
      if (timing === "settle") {
        work.resolve();
        await scope.workerJobs.drain();
      }
      first.resolve();
      if (timing === "question" || timing === "main") {
        await waitFor(() => !scope.leadTurn);
        expect(reviews).toEqual([]);
        if (timing === "question") {
          const sid = scope.lead!.record.sessionId;
          await f.runtime.answer(sid, { questionId: f.store.session(sid).pendingQuestionId!, optionIds: [], text: "Go" });
        } else work.resolve();
      }
      if (timing === "main" || timing === "settle") {
        await scope.job;
        expect(reviews).toEqual([]);
        if (timing === "settle") expect(f.store.task(f.task.id).status).toBe("completed");
      } else {
        await waitFor(() => reviews.length > 0);
        if (timing === "cancel") {
          await scope.workerJobs.drain();
          observe(join(f.config.project, "probe.md"));
        }
        expect(reviews.map(r => r.map(fact => fact.range))).toEqual([timing === "cancel" ? ["inside"] : ["inside","outside"]]);
        expect(scope.workerJobs.pendingWriteReviews()).toEqual([]);
      }
      expect(peakLead).toBe(1);
    } finally { first.resolve(); work.resolve(); await f.close(); }
  },
);

it("counts only executing implementation Workers through initialization and completion", async () => {
  let releaseInit!: () => void, releaseWork!: () => void, initializing = false;
  const initGate = new Promise<void>(resolve => { releaseInit = resolve; });
  const workGate = new Promise<void>(resolve => { releaseWork = resolve; });
  const f = await completionFixture(async (input, _text, signal) => {
    if (input.role === "worker") {
      await workGate;
      return JSON.stringify({ status: "completed", summary: "done" });
    }
    void invoke(input, "delegate_worker", {
      workItems: [workItem("First", ["first"]), workItem("Second", ["second"])],
    }, signal).catch(() => {});
    await new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
    return "";
  });
  const create = f.controlled.factory.createActor.bind(f.controlled.factory);
  f.controlled.factory.createActor = async input => {
    if (input.role === "worker" && input.name === "Second") { initializing = true; await initGate; }
    return create(input);
  };
  try {
    vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
    await f.runtime.resume(f.task.id);
    await waitFor(() => initializing && f.store.currentActiveWorkers().length === 1);
    expect(f.store.currentActiveWorkers().map(worker => worker.name)).toEqual(["First"]);
    releaseInit();
    await waitFor(() => f.store.currentActiveWorkers().length === 2);
    expect(f.store.currentActiveWorkers().map(worker => worker.name).sort()).toEqual(["First", "Second"]);
    releaseWork();
    await waitFor(() => f.store.currentActiveWorkers().length === 0);
  } finally { releaseInit(); releaseWork(); await f.close(); }
});

it("does not finish a verified goal while a Worker is still initializing", async () => {
  let initializing = false, release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await completionFixture(async (input, _text, signal) => {
    if (input.role === "worker") return "Worker finished";
    if (_text.includes("task_start")) {
      void invoke(input, "delegate_worker", {
        name: "Initializing Worker", assignment: "Read the current result", thinkingLevel: "low",
      }, signal).catch(() => {});
      await waitFor(() => initializing);
    }
    return "Reviewing";
  });
  const create = f.controlled.factory.createActor.bind(f.controlled.factory);
  f.controlled.factory.createActor = async input => {
    if (input.role === "worker") { initializing = true; await gate; }
    return create(input);
  };
  try {
    vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
    await f.runtime.resume(f.task.id);
    await waitFor(() => initializing && f.store.executions(f.task.id)
      .some(execution => execution.role === "taskLead" && execution.status === "completed"));
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead")).toHaveLength(1);
    expect(f.runtime.scope(f.task.id).workers.size).toBe(0);
    expect(f.runtime.scope(f.task.id).workerJobs.size).toBe(1);
    await expect(f.runtime.finish(f.task.id, "Too early")).rejects.toMatchObject({ code: "WORKERS_ACTIVE" });
    expect(f.store.task(f.task.id)).toMatchObject({ status: "running", result: null });
    release();
    await waitFor(() => f.store.task(f.task.id).status === "completed");
  } finally { release(); await f.close(); }
});

it.each(["early", "late"] as const)("delivers a %s answer before automatically completing an otherwise verified goal", async (timing) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event === "task_start") {
      await invoke(input, "ask_user", { question: "补充交付说明？", kind: "text" }, signal);
      await gate;
    }
    return "Reviewed";
  });
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.controlled.inputs.some(input => input.role === "taskLead"));
    const lead = f.controlled.inputs.find(input => input.role === "taskLead")!;
    await waitFor(() => !!f.store.session(lead.sessionId).pendingQuestionId);
    if (timing === "late") {
      release();
      await waitFor(() => f.store.executions(f.task.id).some(execution => execution.role === "taskLead" && execution.status === "completed"));
    }
    expect(f.store.task(f.task.id)).toMatchObject({ status: "running", result: null });
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead")).toHaveLength(1);
    const answer = { questionId: f.store.session(lead.sessionId).pendingQuestionId!, optionIds: [], text: "沿用已验证成果即可" };
    await f.runtime.answer(lead.sessionId, answer);
    expect(f.store.session(lead.sessionId).pendingQuestionId).toBeNull();
    await expect(f.runtime.answer(lead.sessionId, answer)).rejects.toMatchObject({ code: "QUESTION_ANSWERED" });
    release();
    await waitFor(() => f.store.task(f.task.id).status === "completed");
    await f.runtime.scope(f.task.id).job;
    const calls = f.controlled.runs.filter(run => run.input.role === "taskLead");
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1]!.text)).toMatchObject({ event: "question_answer", answer: { content: "沿用已验证成果即可" } });
  } finally { release(); await f.close(); }
});

it("retains an accepted answer when another question is published before the turn ends", async () => {
  let releaseFirst!: () => void, releaseSecond!: () => void;
  const first = new Promise<void>(resolve => { releaseFirst = resolve; });
  const second = new Promise<void>(resolve => { releaseSecond = resolve; });
  const f = await completionFixture(async (input, text, signal) => {
    if (JSON.parse(text).event === "task_start") {
      await invoke(input, "ask_user", { question: "第一项说明？", kind: "text" }, signal);
      await first;
      await invoke(input, "ask_user", { question: "第二项说明？", kind: "text" }, signal);
      await second;
    }
    return "Reviewed";
  });
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.controlled.inputs.some(input => input.role === "taskLead"));
    const lead = f.controlled.inputs.find(input => input.role === "taskLead")!;
    await waitFor(() => !!f.store.session(lead.sessionId).pendingQuestionId);
    const firstId = f.store.session(lead.sessionId).pendingQuestionId!;
    await f.runtime.answer(lead.sessionId, { questionId: firstId, optionIds: [], text: "说明一" });
    releaseFirst();
    await waitFor(() => !!f.store.session(lead.sessionId).pendingQuestionId);
    const secondId = f.store.session(lead.sessionId).pendingQuestionId!;
    await f.runtime.answer(lead.sessionId, { questionId: secondId, optionIds: [], text: "说明二" });
    await expect(f.runtime.finish(f.task.id, "Too early")).rejects.toMatchObject({ code: "DELIVERY_NOT_READY" });
    releaseSecond();
    await waitFor(() => f.store.task(f.task.id).status === "completed");
    await f.runtime.scope(f.task.id).job;
    const calls = f.controlled.runs.filter(run => run.input.role === "taskLead");
    expect(calls.map(run => JSON.parse(run.text).event)).toEqual(["task_start", "question_answer", "question_answer"]);
    expect(calls.slice(1).map(run => JSON.parse(run.text))).toMatchObject([
      { question: { id: firstId }, answer: { content: "说明一" } },
      { question: { id: secondId }, answer: { content: "说明二" } },
    ]);
  } finally { releaseFirst(); releaseSecond(); await f.close(); }
});

it("reports a real evidence read error without automatically retrying the TaskLead", async () => {
  const f = await completionFixture();
  f.git.mockRejectedValue(new Error("Cannot read repository"));
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.store.task(f.task.id).status === "failed");
    await f.runtime.scope(f.task.id).job;
    expect(f.controlled.runs.filter(run => run.input.role === "taskLead")).toHaveLength(1);
    expect(f.store.task(f.task.id).pauseReason).toBe("Cannot read repository");
  } finally { await f.close(); }
});

it("confirms once, delegates actual scope work and pauses all workers without coupling Main stop", async () => {
  const root = await gitProject(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let runtime: Runtime;
  const controlled = controlledFactory(
    config,
    store,
    async (input, _text, signal) => {
      if (input.role === "main") return "Main summary";
      if (input.role === "taskLead") {
        await invoke(
          input,
          "delegate_worker",
          {
            name: "Coder",
            assignment: "Wait for task cancellation",
            thinkingLevel: "medium",
          },
          signal,
        );
        return "Waiting";
      }
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        ),
      );
      return "unreachable";
    },
  );
  runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  stubTaskPreparation(runtime);
  const a = store.sessions()[0]!,
    b = store.createSession("Main B");
  const goal = { title: "Goal", goal: "Build a page", criteria: ["Works"] };
  await reviewedProposalFixture(runtime, a.id, goal);
  expect(store.listTasks()).toHaveLength(0);
  expect(
    store.messages(a.id).find((m) => m.proposal)?.type,
  ).toBe("attention");
  const task = await runtime.confirm(
    a.id,
    store.session(a.id).pendingProposal!.id,
  );
  expect("id" in task).toBe(true);
  const id = store.listTasks()[0]!.id;
  await waitFor(() => runtime.scope(id).workers.size === 1);
  expect(controlled.inputs.filter((i) => i.role === "taskLead")).toHaveLength(
    1,
  );
  const worker = controlled.inputs.find((i) => i.role === "worker")!;
  const lead = controlled.inputs.find((i) => i.role === "taskLead")!;
  expect(worker.tools.map((t) => t.name)).not.toContain("finish_task");
  expect(lead.tools.map((t) => t.name)).not.toContain("send_message");
  expect(worker.tools.map((t) => t.name)).not.toContain("send_message");
  await expect(invoke(worker, "read_scope", { taskId: "not-this-scope" })).rejects.toThrow();
  const read = await invoke(worker, "read_scope", {});
  expect(JSON.stringify(read)).toContain(id);
  expect(JSON.stringify(read)).not.toContain("not-this-scope");
  await runtime.stopSession(a.id);
  expect(store.task(id).status).toBe("running");
  await runtime.pause(id, "Scope-wide pause");
  expect(store.task(id).status).toBe("paused");
  expect(
    store
      .executions(id)
      .filter((e) => e.role === "worker")
      .every((e) => e.status === "paused"),
  ).toBe(true);
  await waitFor(() =>
    store.messages(a.id).some((m) => m.content === "Main summary"),
  );
  expect(store.messages(b.id)).toEqual([]);
  await expect(runtime.confirm(a.id, "expired-confirmation")).rejects.toThrow(
    "摘要已变化",
  );
  await runtime.close();
  store.close();
});

it("binds ask_user to the calling Main or TaskLead and keeps it away from Workers", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role === "main") {
        await invoke(
          input,
          "ask_user",
          {
            question: "Main 问题",
            kind: "single",
            options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
          },
          signal,
        );
        return "Main asked";
      }
      if (input.role === "taskLead") {
        void invoke(
          input,
          "delegate_worker",
          { name: "Reader", assignment: "Read", thinkingLevel: "low" },
          signal,
        ).catch(() => {});
        await invoke(
          input,
          "ask_user",
          {
            question: "TaskLead 问题",
            kind: "multi",
            options: [
              { id: "x", label: "X" },
              { id: "y", label: "Y" },
            ],
          },
          signal,
        );
        return "Lead asked";
      }
      return "Worker read";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    a = store.sessions()[0]!,
    b = store.createSession("Main B");
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  try {
    await runtime.send(a.id, "ask main");
    await waitFor(() => !!store.session(a.id).pendingQuestionId);
    const mainQuestion = store
      .messages(a.id)
      .find((message) => message.question)!;
    expect(mainQuestion.type).toBe("attention");
    expect(store.messages(b.id)).toEqual([]);
    const mainInput = controlled.inputs.find((input) => input.role === "main")!;
    expect(mainInput.tools.map((tool) => tool.name)).toContain("ask_user");
    await expect(
      invoke(mainInput, "ask_user", {
        question: " ",
        kind: "text",
      }),
    ).rejects.toThrow();
    await expect(
      invoke(mainInput, "ask_user", {
        question: "重复选项",
        kind: "single",
        options: [{ id: "same", label: "A" }, { id: "same", label: "B" }],
      }),
    ).rejects.toThrow("重复");
    expect(store.session(a.id).pendingQuestionId).toBe(mainQuestion.id);
    const task = store.insertTask(
      taskFixture(store, { status: "running", worktree: root }),
    );
    const taskSession = store.createSession(task.title, task.id);
    await runtime.send(taskSession.id, "ask lead");
    await waitFor(() => !!store.session(taskSession.id).pendingQuestionId);
    const leadQuestion = store
      .messages(taskSession.id)
      .find((message) => message.question)!;
    expect(leadQuestion.type).toBe("normal");
    expect(
      store
        .eventList()
        .find(
          (event) =>
            (event.data.message as { id?: string } | undefined)?.id ===
            leadQuestion.id,
        )?.role,
    ).toBe("taskLead");
    await waitFor(() =>
      controlled.inputs.some((input) => input.role === "worker"),
    );
    const worker = controlled.inputs.find((input) => input.role === "worker")!;
    expect(worker.tools.map((tool) => tool.name)).not.toContain("ask_user");
    expect(worker.tools.map((tool) => tool.name)).not.toContain("ask_main");
  } finally {
    await runtime.close();
    store.close();
  }
});

it("routes an answer to A while B pauses and resumes and C continues working", async () => {
  let aId: string, cId: string;
  let advanceC!: () => void;
  const cMayReport = new Promise<void>(resolve => { advanceC = resolve; });
  const f = await completionFixture(async (input, text, signal) => {
    if (input.taskId === aId && JSON.parse(text).event === "task_start") {
      await invoke(input, "ask_user", { question: "A 的验收条件？", kind: "text" }, signal);
      return "等待 A 的回答";
    }
    if (input.taskId === cId) {
      await cMayReport;
      await invoke(input, "report_progress", { summary: "C 已完成独立检查" }, signal);
    }
    if (!signal.aborted)
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return "结束";
  });
  aId = f.task.id;
  const peer = (name: string) => f.store.insertTask(taskFixture(f.store, {
    status: "paused", worktree: f.config.project, changeRoot: join(f.config.project, name),
  }));
  const b = peer("B"), c = peer("C");
  cId = c.id;
  try {
    await Promise.all([aId, b.id, c.id].map(id => f.runtime.resume(id)));
    const aSession = f.store.createSession("A", aId);
    await waitFor(() => !!f.store.session(aSession.id).pendingQuestionId &&
      f.controlled.runs.filter(run => run.input.role === "taskLead").length === 3);
    const questionId = f.store.session(aSession.id).pendingQuestionId!;
    const bScope = f.runtime.scope(b.id);
    await f.runtime.pause(b.id);
    advanceC();
    await waitFor(() => f.store.task(c.id).phase === "C 已完成独立检查");
    expect(f.store.session(aSession.id).pendingQuestionId).toBe(questionId);

    await f.runtime.answer(aSession.id, { questionId, optionIds: [], text: "按 A 的条件验收" });
    const leadRuns = () => f.controlled.runs.filter(run => run.input.role === "taskLead");
    await waitFor(() => leadRuns().some(run => JSON.parse(run.text).event === "question_answer"));
    expect(f.store.task(b.id).status).toBe("paused");
    await f.runtime.resume(b.id);
    await waitFor(() => leadRuns().filter(run => run.input.taskId === b.id).length === 2);
    expect(f.runtime.scope(b.id)).toBe(bScope);
    expect(leadRuns().filter(run => JSON.parse(run.text).event === "question_answer")
      .map(run => [run.input.taskId, JSON.parse(run.text).answer.content])).toEqual([[aId, "按 A 的条件验收"]]);
    expect(f.store.listTasks().every(task => task.status === "running")).toBe(true);
  } finally { advanceC(); await f.close(); }
});

it("waits a running TaskLead for exactly one answer while Workers finish", async () => {
  const root = await gitProject(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role === "main") return "Main";
      if (input.role === "worker") return "Worker completed";
      if (text.includes("task_start")) {
        void invoke(
          input,
          "delegate_worker",
          { name: "Waiting Worker", assignment: "Work", thinkingLevel: "low" },
          signal,
        ).catch(() => {});
        await invoke(
          input,
          "ask_user",
          {
            question: "继续当前实现吗？",
            kind: "confirm",
            options: [
              { id: "yes", label: "继续" },
              { id: "no", label: "停止" },
            ],
          },
          signal,
        );
        return "等待回答";
      }
      return "继续实现";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  stubTaskPreparation(runtime);
  const main = store.sessions()[0]!;
  await reviewedProposalFixture(runtime, main.id, {
    title: "Question task",
    goal: "Implement waiting",
    criteria: ["Works"],
  });
  await runtime.confirm(main.id, store.session(main.id).pendingProposal!.id);
  const task = store.listTasks()[0]!,
    taskSession = store.createSession(task.title, task.id);
  try {
    await waitFor(() => !!store.session(taskSession.id).pendingQuestionId);
    const question = store
      .messages(taskSession.id)
      .find((message) => message.question)!;
    await waitFor(() =>
      store
        .executions(task.id)
        .some((execution) => execution.role === "worker" && execution.status === "completed"),
    );
    expect(store.task(task.id).status).toBe("running");
    expect(
      controlled.runs.filter((run) => run.input.role === "taskLead"),
    ).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(
      controlled.runs.filter((run) => run.input.role === "taskLead"),
    ).toHaveLength(1);
    expect(
      controlled.runs.some((run) => run.text.includes("task_continue")),
    ).toBe(false);
    expect(store.session(taskSession.id).pendingQuestionId).toBe(question.id);
    const accepted = await runtime.answer(taskSession.id, {
      questionId: question.id,
      optionIds: ["yes"],
      text: "",
    });
    expect(accepted.accepted).toBe(true);
    await waitFor(() =>
      controlled.runs.some((run) => run.text.includes("question_answer")),
    );
    const answered = controlled.runs.filter((run) =>
      run.text.includes("question_answer"),
    );
    expect(answered).toHaveLength(1);
    expect(answered[0]?.input.role).toBe("taskLead");
    expect(answered[0]?.text).toContain(question.content);
    expect(answered[0]?.text).not.toContain("task_continue");
    expect(
      controlled.inputs.filter((input) => input.role === "taskLead"),
    ).toHaveLength(1);
    expect(store.task(task.id).status).toBe("running");
  } finally {
    await runtime.pause(task.id);
    await runtime.close();
    store.close();
  }
});

it.each(["answer first", "worker first", "together"] as const)(
  "keeps an owned question on the original TaskLead when the answer and settlement arrive %s",
  async timing => {
    const work = gate();
    let liveTurns = 0, mostLiveTurns = 0;
    const f = await completionFixture(async (input, text, signal) => {
      if (input.role === "worker") {
        await work.promise;
        return "Worker settled";
      }
      ++liveTurns;
      mostLiveTurns = Math.max(mostLiveTurns, liveTurns);
      try {
        if (text.includes('"event":"task_start"')) {
          await invoke(input, "delegate_worker", { name: "A", assignment: "Review", thinkingLevel: "low" }, signal);
          return "Worker dispatched";
        }
        if (text === "Ask a question during the work") {
          await invoke(input, "ask_user", { question: "Which already approved check comes first?", kind: "text" }, signal);
          return "Waiting for your choice";
        }
        if (text.includes('"event":"question_answer"')) return "Answer received";
        return "Reviewing";
      } finally { --liveTurns; }
    });
    vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
    const answered = () => f.controlled.runs.filter(run => run.input.role === "taskLead" &&
      run.text.includes('"event":"question_answer"'));
    try {
      await f.runtime.resume(f.task.id);
      await waitFor(() => f.store.currentActiveWorkers().length === 1);
      const session = f.store.createSession(f.task.title, f.task.id);
      await f.runtime.send(session.id, "Ask a question during the work");
      await waitFor(() => f.store.messages(session.id).some(message => message.content === "Waiting for your choice"));
      const questionId = f.store.session(session.id).pendingQuestionId!;
      const answer = () => f.runtime.answer(session.id, { questionId, optionIds: [], text: "Keyboard first" });
      if (timing === "worker first") {
        work.resolve();
        await waitFor(() => f.runtime.scope(f.task.id).workerJobs.size === 0);
        expect(f.store.task(f.task.id).status).toBe("running");
        expect(f.controlled.runs.filter(run => run.input.role === "taskLead")).toHaveLength(2);
      }
      const submission = answer();
      if (timing === "together") work.resolve();
      await submission;
      await waitFor(() => f.store.messages(session.id).some(message => message.content === "Answer received"));
      if (timing === "answer first") expect(f.store.currentActiveWorkers()).toHaveLength(1);
      work.resolve();
      await waitFor(() => f.store.task(f.task.id).status === "completed");
      expect(answered()).toHaveLength(1);
      expect(answered()[0]!.input.sessionId).toBe(session.id);
      expect(mostLiveTurns).toBe(1);
    } finally { work.resolve(); await f.close(); }
  },
);

it("rechecks a foreground question before starting an already selected background continuation", async () => {
  const workerA = gate(), workerB = gate();
  const attemptedContinuation = gate();
  const f = await completionFixture(async (input, text, signal) => {
    if (input.role === "worker") {
      await (input.name === "A" ? workerA : workerB).promise;
      return JSON.stringify({ status: "completed", summary: "Done" });
    }
    if (text.includes('"event":"task_start"')) {
      await invoke(input, "delegate_worker", { workItems: [workItem("A", ["a.ts"])] }, signal);
      await invoke(input, "delegate_worker", { workItems: [workItem("B", ["b.ts"])] }, signal);
      return "Dispatched";
    }
    if (text === "Ask before you continue") {
      await invoke(input, "ask_user", { question: "Which check first?", kind: "text" }, signal);
      return "Waiting for confirmation";
    }
    if (text.includes('"event":"question_answer"')) return "Answer received";
    return "Reviewing";
  });
  vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
  const session = f.store.createSession(f.task.title, f.task.id);
  const scheduling = f.runtime as unknown as {
    runScheduledLead(...args: unknown[]): Promise<unknown>;
  };
  const runScheduledLead = scheduling.runScheduledLead.bind(f.runtime);
  let scheduled = 0;
  vi.spyOn(scheduling, "runScheduledLead").mockImplementation(async (...args) => {
    if (++scheduled !== 2) return runScheduledLead(...args);
    // Admit a foreground turn after the background loop has selected its
    // continuation, but before the final idle boundary starts a model call.
    await f.runtime.send(session.id, "Ask before you continue");
    await waitFor(() => f.store.messages(session.id).some(message => message.content === "Waiting for confirmation"));
    try { return await runScheduledLead(...args); }
    finally { attemptedContinuation.resolve(); }
  });
  try {
    await f.runtime.resume(f.task.id);
    await waitFor(() => f.store.currentActiveWorkers().length === 2);
    workerA.resolve();
    await attemptedContinuation.promise;
    const questionId = f.store.session(session.id).pendingQuestionId!;
    expect(questionId).toBeTruthy();
    expect(f.controlled.runs.some(run => run.text.includes('"event":"task_continue"'))).toBe(false);
    expect(f.store.currentActiveWorkers().map(worker => worker.name)).toEqual(["B"]);
    await f.runtime.answer(session.id, { questionId, optionIds: [], text: "Keyboard first" });
    await waitFor(() => f.store.messages(session.id).some(message => message.content === "Answer received"));
    expect(f.controlled.runs.filter(run => run.text.includes('"event":"question_answer"'))).toHaveLength(1);
  } finally {
    workerA.resolve();
    workerB.resolve();
    await f.close();
  }
});

it("pause ends a pending question wait and a later answer does not resume the Task", async () => {
  const root = await gitProject(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role === "main") return "Main";
      if (input.role === "worker") return "Worker";
      if (text.includes("task_start")) {
        await invoke(
          input,
          "ask_user",
          { question: "暂停后还继续吗？", kind: "action", options: [{ id: "go", label: "继续" }] },
          signal,
        );
        return "等待回答";
      }
      return "已回答";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory);
  stubTaskPreparation(runtime);
  const main = store.sessions()[0]!;
  await reviewedProposalFixture(runtime, main.id, {
    title: "Pause task",
    goal: "Pause waiting",
    criteria: ["Works"],
  });
  await runtime.confirm(main.id, store.session(main.id).pendingProposal!.id);
  const task = store.listTasks()[0]!,
    taskSession = store.createSession(task.title, task.id);
  try {
    await waitFor(() => !!store.session(taskSession.id).pendingQuestionId);
    const question = store
      .messages(taskSession.id)
      .find((message) => message.question)!;
    await runtime.pause(task.id, "User pause");
    expect(store.task(task.id).status).toBe("paused");
    const accepted = await runtime.answer(taskSession.id, {
      questionId: question.id,
      optionIds: ["go"],
      text: "",
    });
    expect(accepted.accepted).toBe(true);
    await waitFor(() =>
      controlled.runs.some((run) => run.text.includes("question_answer")),
    );
    expect(store.task(task.id).status).toBe("paused");
  } finally {
    await runtime.pause(task.id).catch(() => {});
    await runtime.close();
    store.close();
  }
});

it("hands early and late answers to Main exactly once without closing ordinary chat", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hold = true;
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role !== "main") return "Worker";
      if (text === "ask") {
        await invoke(
          input,
          "ask_user",
          {
            question: "先做哪一项？",
            kind: "single",
            options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
          },
          signal,
        );
        if (hold) await gate;
        return "问题已发布";
      }
      return "收到";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    a = store.sessions()[0]!,
    b = store.createSession("Main B");
  try {
    void runtime.send(a.id, "ask");
    await waitFor(() => !!store.session(a.id).pendingQuestionId);
    const question = store.messages(a.id).find((message) => message.question)!;
    await runtime.send(a.id, "普通聊天不会回答问题");
    expect(store.session(a.id).pendingQuestionId).toBe(question.id);
    await runtime.answer(a.id, {
      questionId: question.id,
      optionIds: ["a"],
      text: "",
    });
    release();
    await waitFor(() =>
      controlled.runs.some((run) => run.text.includes("question_answer")),
    );
    expect(
      controlled.runs.filter((run) => run.text.includes("question_answer")),
    ).toHaveLength(1);
    expect(
      store.messages(a.id).filter((message) => message.role === "user"),
    ).toHaveLength(3);
    hold = false;
    await runtime.send(a.id, "ask");
    await waitFor(() => !!store.session(a.id).pendingQuestionId);
    const lateQuestion = store
      .messages(a.id)
      .find(
        (message) =>
          message.question &&
          message.id === store.session(a.id).pendingQuestionId,
      )!;
    await runtime.answer(a.id, {
      questionId: lateQuestion.id,
      optionIds: ["b"],
      text: "",
    });
    await waitFor(
      () =>
        controlled.runs.filter((run) => run.text.includes("question_answer"))
          .length === 2,
    );
    expect(
      controlled.runs.filter((run) => run.text.includes("question_answer")),
    ).toHaveLength(2);
    await runtime.send(b.id, "hello B");
    await waitFor(() =>
      controlled.runs.some(
        (run) => run.input.sessionId === b.id && run.text === "hello B",
      ),
    );
    expect(store.session(a.id).pendingQuestionId).toBeNull();
  } finally {
    release();
    await runtime.close();
    store.close();
  }
});

it("keeps an accepted answer when the following model call fails and never resends it", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role !== "main") return "Worker";
      if (text === "ask") {
        await invoke(
          input,
          "ask_user",
          { question: "这次会失败吗？", kind: "text" },
          signal,
        );
        return "问题已发布";
      }
      throw new Error("Controlled model failure");
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    main = store.sessions()[0]!;
  try {
    await runtime.send(main.id, "ask");
    await waitFor(() => !!store.session(main.id).pendingQuestionId);
    const question = store.messages(main.id).find((message) => message.question)!;
    const accepted = await runtime.answer(main.id, {
      questionId: question.id,
      optionIds: [],
      text: "会失败",
    });
    expect(accepted.accepted).toBe(true);
    await waitFor(() =>
      store
        .messages(main.id)
        .some((message) => message.content.includes("操作未完成")),
    );
    expect(
      store.messages(main.id).find((message) => message.id === accepted.message.id)
        ?.content,
    ).toBe("会失败");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(
      controlled.runs.filter((run) => run.text.includes("question_answer")),
    ).toHaveLength(1);
    expect(
      store.messages(main.id).filter((message) => message.replyToQuestionId === question.id),
    ).toHaveLength(1);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("does not start a waiting Main for background Task notifications", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role !== "main") return "Worker";
      if (text === "ask") {
        await invoke(
          input,
          "ask_user",
          { question: "继续吗？", kind: "text" },
          signal,
        );
        return "问题已发布";
      }
      return "收到回答";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    main = store.sessions()[0]!;
  try {
    await runtime.send(main.id, "ask");
    await waitFor(() => !!store.session(main.id).pendingQuestionId);
    const task = store.insertTask(
      taskFixture(store, { status: "running", originMainSessionId: main.id }),
    );
    await runtime.pause(task.id, "Background pause");
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(
      controlled.runs.some((run) => run.text.includes("task_paused")),
    ).toBe(false);
    const question = store.messages(main.id).find((message) => message.question)!;
    await runtime.answer(main.id, {
      questionId: question.id,
      text: "继续",
      optionIds: [],
    });
    await waitFor(() =>
      controlled.runs.some((run) => run.text.includes("question_answer")),
    );
    expect(
      controlled.runs.find((run) => run.text.includes("question_answer"))?.text,
    ).toContain("继续");
  } finally {
    await runtime.close();
    store.close();
  }
});

it("records an explicit proposal rejection and rechecks the current proposal after model preflight", async () => {
  const root = await gitProject(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Main reply"),
    runtime = new Runtime(config, store, controlled.factory),
    main = store.sessions()[0]!;
  try {
    await reviewedProposalFixture(runtime, main.id, {
      title: "Rejected goal",
      goal: "Do not run",
      criteria: ["Never"],
    });
    const rejected = store.session(main.id).pendingProposal!;
    const result = await runtime.confirm(main.id, rejected.id, "reject");
    expect("rejected" in result && result.rejected).toBe(true);
    expect(store.listTasks()).toEqual([]);
    expect(store.session(main.id).pendingProposal).toBeNull();
    const rejection = store.messages(main.id).find(
      (message) =>
        message.role === "user" &&
        message.content === "暂不创建任务：Rejected goal",
    );
    expect(rejection).toBeDefined();
    // A rejection must not carry the proposal id that apply_confirmed_change
    // treats as execution approval.
    expect(rejection?.proposal).toBeNull();
    await waitFor(() =>
      controlled.runs.some((run) => run.text.includes("proposal_rejected")),
    );
    await expect(
      runtime.confirm(main.id, rejected.id, "reject"),
    ).rejects.toThrow("摘要已变化");
    await reviewedProposalFixture(runtime, main.id, {
      title: "Race goal",
      goal: "Only current proposal runs",
      criteria: ["Current"],
    });
    const raced = store.session(main.id).pendingProposal!;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const resolve = controlled.factory.resolveModel.bind(
      controlled.factory,
    );
    vi.spyOn(controlled.factory, "resolveModel").mockImplementation(
      async (...args) => {
        await gate;
        return resolve(...args);
      },
    );
    const pending = runtime.confirm(main.id, raced.id);
    await new Promise((resolve) => setTimeout(resolve, 20));
    store.patchSession(main.id, {
      pendingProposal: { ...raced, id: "P-replaced" },
    });
    release();
    await expect(pending).rejects.toThrow("摘要已变化");
    expect(store.listTasks()).toEqual([]);
  } finally {
    await runtime.close();
    store.close();
  }
});

it.each(["early", "late"] as const)("waits for a %s answer inside goal-update control before completing validation", async (timing) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let planRevision = 0;
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.name.includes("目标更新")) {
        if (text.includes("question_answer")) {
          await invoke(
            input,
            "complete_plan_update",
            { summary: "Updated" },
            signal,
          );
          return "Completed";
        }
        await writeFile(
          join(input.cwd, "openspec", "changes", "existing", "proposal.md"),
          `Updated confirmed goal ${++planRevision}`,
        );
        await invoke(
          input,
          "ask_user",
          {
            question: "按这个顺序继续吗？",
            kind: "confirm",
            options: [
              { id: "yes", label: "继续" },
              { id: "no", label: "停止" },
            ],
          },
          signal,
        );
        await gate;
        return "等待回答";
      }
      return "Main";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    changeRoot = join(root, "openspec", "changes", "existing");
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  await mkdir(changeRoot, { recursive: true });
  const task = store.insertTask(
    taskFixture(store, {
      status: "paused",
      worktree: root,
      changeName: "existing",
      changeRoot,
    }),
  );
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () =>
    store.task(task.id),
  );
  vi.spyOn(
    runtime as unknown as { schedule(): void },
    "schedule",
  ).mockImplementation(() => {});
  const taskSession = store.createSession(task.title, task.id);
  const pending = runtime.changeGoal(task.originMainSessionId, task.id, 1, {
    title: "Revised",
    goal: "New confirmed behavior",
    criteria: ["Revised works"],
  });
  try {
    await waitFor(() => !!store.session(taskSession.id).pendingQuestionId);
    const question = store
      .messages(taskSession.id)
      .find((message) => message.question)!;
    expect(store.task(task.id).status).toBe("paused");
    expect(store.task(task.id).goalRevision).toBe(1);
    if (timing === "late") {
      release();
      await waitFor(() => store.executions(task.id).some(execution => execution.name.includes("目标更新") && execution.status === "completed"));
    }
    await runtime.answer(taskSession.id, {
      questionId: question.id,
      optionIds: ["yes"],
      text: "",
    });
    release();
    const updated = await pending;
    expect(updated.goalRevision).toBe(2);
    expect(updated.confirmedGoal).toBe("New confirmed behavior");
    expect(controlled.runs.filter(run => run.input.name.includes("目标更新") && run.text.includes("question_answer"))).toHaveLength(1);
  } finally {
    release();
    await pending.catch(() => {});
    await runtime.close();
    store.close();
  }
});

it("sends typed Main messages from the bound session and rejects invalid input", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Response"),
    runtime = new Runtime(config, store, controlled.factory),
    a = store.sessions()[0]!,
    b = store.createSession("Main B");
  await runtime.send(a.id, "hello");
  await runtime.send(b.id, "hello B");
  await waitFor(
    () => controlled.inputs.filter((input) => input.role === "main").length === 2,
  );
  const [mainA, mainB] = controlled.inputs.filter(
    (input) => input.role === "main",
  );
  await invoke(mainA!, "send_message", { content: "默认普通消息" });
  await invoke(mainA!, "send_message", {
    type: "attention",
    content: "请补充必要的验收信息",
  });
  await expect(
    invoke(mainA!, "send_message", { type: "urgent", content: "Unknown" }),
  ).rejects.toThrow();
  await expect(
    invoke(mainA!, "send_message", { type: "attention", content: "   " }),
  ).rejects.toThrow();
  await invoke(mainB!, "send_message", { content: "只属于 B" });
  expect(store.messages(a.id).map((message) => message.content)).toEqual(
    expect.arrayContaining(["默认普通消息", "请补充必要的验收信息"]),
  );
  expect(
    store.messages(a.id).find((message) => message.content === "默认普通消息")
      ?.type,
  ).toBe("normal");
  expect(
    store
      .messages(a.id)
      .find((message) => message.content === "请补充必要的验收信息")?.type,
  ).toBe("attention");
  expect(
    store.messages(b.id).some((message) => message.content === "只属于 B"),
  ).toBe(true);
  expect(
    store
      .messages(b.id)
      .some((message) => message.content === "请补充必要的验收信息"),
  ).toBe(false);
  const event = store
    .eventList()
    .find(
      (row) =>
        (row.data.message as { content?: string } | undefined)?.content ===
        "请补充必要的验收信息",
    );
  expect(event?.role).toBe("main");
  expect(event?.sessionId).toBe(a.id);
  await runtime.close();
  store.close();
});

it("shares worker results, preserves task identity and rejects stale goal updates", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Response"),
    runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(
    taskFixture(store, {
      status: "paused",
      goalRevision: 2,
      tags: ["保留"],
      worktree: root,
      changeRoot: join(root, "change"),
    }),
  );
  store.putExecution({
    id: newId("W"),
    taskId: task.id,
    sessionId: task.originMainSessionId,
    role: "worker",
    name: "A",
    model: "fixture",
    thinkingLevel: null,
    status: "completed",
    assignment: "Build",
    result: "Artifact is in app.js",
    createdAt: now(),
    updatedAt: now(),
  });
  expect(runtime.readScope(task.id).results[0]?.result).toBe(
    "Artifact is in app.js",
  );
  await expect(
    runtime.changeGoal(task.originMainSessionId, task.id, 1, {
      title: "New",
      goal: "Different",
      criteria: ["New behavior"],
    }),
  ).rejects.toThrow("版本 2");
  expect(store.task(task.id).confirmedGoal).toBe(task.confirmedGoal);
  expect(store.task(task.id).tags).toEqual(["保留"]);
  const a = store.createSession("Task A", task.id),
    b = store.createSession("Task B", task.id);
  expect(a.id).toBe(b.id);
  await runtime.send(a.id, "Inspect");
  await runtime.send(b.id, "Inspect again");
  await waitFor(() =>
    controlled.inputs.some((input) => input.role === "taskLead"),
  );
  expect(
    controlled.inputs.filter((input) => input.role === "taskLead"),
  ).toHaveLength(1);
  await runtime.close();
  store.close();
});

it("applies a goal change only after stopped work and successful artifact validation", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let planRevision = 0;
  const controlled = controlledFactory(
    config,
    store,
    async (input, _text, signal) => {
      if (input.name.includes("目标更新")) {
        expect(store.task(input.taskId!).status).toBe("paused");
        const shared = await invoke(input, "read_scope", {}, signal);
        const context = JSON.parse((shared.content[0] as { text: string }).text);
        expect(context.control.kind).toBe("goal_update");
        expect(context.control.attachments.map((file: { name: string }) => file.name))
          .toEqual([planRevision ? "updated.md" : "original.md"]);
        await writeFile(
          join(input.cwd, "openspec", "changes", "existing", "proposal.md"),
          `Updated confirmed goal ${++planRevision}`,
        );
        await invoke(
          input,
          "complete_plan_update",
          { summary: "Updated" },
          signal,
        );
      }
      return "Updated";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    changeRoot = join(root, "openspec", "changes", "existing");
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  await mkdir(changeRoot, { recursive: true });
  const task = store.insertTask(
    taskFixture(store, {
      status: "paused",
      tags: ["旧标签"],
      worktree: root,
      changeName: "existing",
      changeRoot,
    }),
  );
  const materials = await prepareAttachments(
    ["original.md", "updated.md"].map((name) => ({
      name,
      mimeType: "text/plain",
      data: Buffer.from(name).toString("base64"),
    })),
  );
  await saveAttachmentFiles(config.dataDir, materials);
  store.message(task.originMainSessionId, "user", "Reference materials", {
    attachments: materials,
  });
  store.patchTask(task.id, { attachmentIds: [materials[0]!.id] });
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () =>
    store.task(task.id),
  );
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const updated = await runtime.changeGoal(
    task.originMainSessionId,
    task.id,
    1,
    {
      title: "Revised",
      goal: "New confirmed behavior",
      criteria: ["Revised works"],
      tags: [" 聊天 ", "UX", "ux"],
    },
  );
  expect(updated.id).toBe(task.id);
  expect(updated.goalRevision).toBe(2);
  expect(updated.confirmedGoal).toBe("New confirmed behavior");
  expect(updated.attachmentIds).toEqual([materials[0]!.id]);
  expect(updated.tags).toEqual(["聊天", "UX"]);
  const replaced = await runtime.changeGoal(
    task.originMainSessionId,
    task.id,
    2,
    {
      title: "Replaced materials",
      goal: "Use the updated reference",
      criteria: ["Updated"],
      attachmentIds: [materials[1]!.id],
    },
  );
  expect(replaced.attachmentIds).toEqual([materials[1]!.id]);
  expect(replaced.tags).toEqual(["聊天", "UX"]);
  expect(
    controlled.runs.filter((run) => run.input.name.includes("目标更新")).at(-1)
      ?.text,
  ).toContain(materials[1]!.id);
  const broken = store.insertTask(
    taskFixture(store, {
      status: "paused",
      tags: ["保留"],
      worktree: root,
      changeName: "existing",
      changeRoot,
      attachmentIds: [materials[0]!.id],
    }),
  );
  vi.mocked(runtime.engineering.cli).mockRejectedValue(
    new Error("Invalid artifact"),
  );
  await expect(
    runtime.changeGoal(broken.originMainSessionId, broken.id, 1, {
      title: "Bad update",
      goal: "New goal",
      criteria: ["New"],
      attachmentIds: [materials[1]!.id],
      tags: ["不应生效"],
    }),
  ).rejects.toThrow();
  expect(store.task(broken.id).status).toBe("paused");
  expect(store.task(broken.id).goalRevision).toBe(1);
  expect(store.task(broken.id).attachmentIds).toEqual([materials[0]!.id]);
  expect(store.task(broken.id).tags).toEqual(["保留"]);
  await runtime.close();
  store.close();
});

it("keeps proposed tags in the proposal until confirmation and persists them on the new task", async () => {
  const root = await gitProject(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Response"),
    runtime = new Runtime(config, store, controlled.factory);
  stubTaskPreparation(runtime);
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const main = store.sessions()[0]!,
    existing = store.insertTask(
      taskFixture(store, { status: "paused", tags: ["保留"] }),
    );
  await reviewedProposalFixture(runtime, main.id, {
    title: "Tagged goal",
    goal: "Build a tagged page",
    criteria: ["Works"],
    tags: [" 聊天 ", "UX", "ux"],
  });
  expect(store.listTasks()).toHaveLength(1);
  expect(store.task(existing.id).tags).toEqual(["保留"]);
  expect(store.session(main.id).pendingProposal?.tags).toEqual(["聊天", "UX"]);
  const created = await runtime.confirm(
    main.id,
    store.session(main.id).pendingProposal!.id,
  );
  expect(store.task((created as Task).id).tags).toEqual(["聊天", "UX"]);

  runtime.proposal(
    main.id,
    {
      title: "Changed goal",
      goal: "Replace the tags",
      criteria: ["Works"],
      tags: ["新分类"],
    },
    { taskId: existing.id, baseRevision: 1 },
  );
  expect(store.task(existing.id).tags).toEqual(["保留"]);
  expect(store.session(main.id).pendingProposal?.tags).toEqual(["新分类"]);
  await runtime.close();
  store.close();
});

it("does not apply replacement tags when a goal update is stopped", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let entered!: () => void;
  const started = new Promise<void>((resolve) => (entered = resolve));
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (!input.name.includes("目标更新")) return "Response";
    entered();
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      ),
    );
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory),
    changeRoot = join(root, "openspec", "changes", "existing");
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  await mkdir(changeRoot, { recursive: true });
  const task = store.insertTask(
    taskFixture(store, {
      status: "paused",
      tags: ["保留"],
      worktree: root,
      changeName: "existing",
      changeRoot,
    }),
  );
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () =>
    store.task(task.id),
  );
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const updating = runtime.changeGoal(task.originMainSessionId, task.id, 1, {
    title: "Stopped goal",
    goal: "Should not replace tags",
    criteria: ["New"],
    tags: ["新分类"],
  });
  await started;
  await runtime.pause(task.id, "验收中停止目标更新");
  await expect(updating).rejects.toThrow();
  expect(store.task(task.id).tags).toEqual(["保留"]);
  await runtime.close();
  store.close();
});

it("exposes tag metadata maintenance only to Main and preserves task execution facts", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, _text, signal) => {
      if (input.role === "main") return "Response";
      if (input.role === "taskLead") {
        await invoke(
          input,
          "delegate_worker",
          { name: "Coder", assignment: "Wait", thinkingLevel: "low" },
          signal,
        );
        return "";
      }
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        ),
      );
      return "";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const main = store.sessions()[0]!;
  const completed = store.insertTask(
    taskFixture(store, {
      status: "completed",
      phase: "已验证并交付",
      worktree: root,
      goalRevision: 4,
      result: {
        summary: "Delivered",
        url: "http://127.0.0.1:9999",
        commitSha: "abc",
        mergeSha: "abc",
        checks: ["check-1"],
        deliveredAt: now(),
        previewStatus: "running",
      },
    }),
  );
  store.putExecution({
    id: "W-completed",
    taskId: completed.id,
    sessionId: completed.originMainSessionId,
    role: "worker",
    name: "Coder",
    model: "fixture/model",
    thinkingLevel: "high",
    status: "completed",
    assignment: "Build",
    result: "Done",
    createdAt: now(),
    updatedAt: now(),
  });
  store.check({
    id: "check-1",
    taskId: completed.id,
    name: "Tests",
    kind: "test",
    command: "pnpm test",
    codeSha: "abc",
    goalRevision: 4,
    exitCode: 0,
    output: "pass",
    createdAt: now(),
  });
  const running = store.insertTask(
    taskFixture(store, { status: "running", phase: "执行中", worktree: root }),
  );
  const taskSession = store.createSession("Task chat", running.id);
  await runtime.send(main.id, "hello");
  await runtime.send(taskSession.id, "inspect");
  await waitFor(
    () =>
      controlled.inputs.some((input) => input.role === "main") &&
      controlled.inputs.some((input) => input.role === "worker"),
  );
  const mainInput = controlled.inputs.find((input) => input.role === "main")!,
    leadInput = controlled.inputs.find((input) => input.role === "taskLead")!,
    workerInput = controlled.inputs.find((input) => input.role === "worker")!;
  expect(mainInput.tools.map((item) => item.name)).toContain("set_task_tags");
  expect(leadInput.tools.map((item) => item.name)).not.toContain("set_task_tags");
  expect(workerInput.tools.map((item) => item.name)).not.toContain("set_task_tags");

  const before = store.task(completed.id),
    executions = store.executions(completed.id),
    checks = store.checks(completed.id),
    taskCount = store.listTasks().length;
  const saved = await invoke(mainInput, "set_task_tags", {
    taskId: completed.id,
    tags: [" 聊天 ", "UX", "ux"],
  });
  expect(JSON.parse((saved as { content: { text: string }[] }).content[0]!.text)).toEqual({
    taskId: completed.id,
    tags: ["聊天", "UX"],
  });
  expect(store.task(completed.id)).toMatchObject({
    ...before,
    tags: ["聊天", "UX"],
  });
  expect(store.executions(completed.id)).toEqual(executions);
  expect(store.checks(completed.id)).toEqual(checks);
  expect(store.listTasks()).toHaveLength(taskCount);

  for (const tags of [
    ["   "],
    ["bad\u0007name"],
    ["x".repeat(41)],
    ["only", 3],
    Array.from({ length: 11 }, (_, index) => `t${index}`),
  ]) {
    await expect(
      invoke(mainInput, "set_task_tags", { taskId: completed.id, tags }),
    ).rejects.toThrow();
    expect(store.task(completed.id).tags).toEqual(["聊天", "UX"]);
  }
  await expect(
    invoke(mainInput, "set_task_tags", { taskId: "T-missing", tags: ["聊天"] }),
  ).rejects.toThrow("找不到这个 Task");
  expect(store.task(completed.id).tags).toEqual(["聊天", "UX"]);
  await invoke(mainInput, "set_task_tags", { taskId: completed.id, tags: [] });
  expect(store.task(completed.id).tags).toEqual([]);

  const paused = store.insertTask(
    taskFixture(store, {
      status: "paused",
      phase: "已暂停",
      pauseReason: "等待用户",
      worktree: root,
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  store.message(main.id, "user", "给这个任务加标签并继续");
  await invoke(mainInput, "set_task_tags", {
    taskId: paused.id,
    tags: ["修复"],
  });
  expect(store.task(paused.id)).toMatchObject({
    status: "paused",
    phase: "已暂停",
    pauseReason: "等待用户",
    tags: ["修复"],
  });
  await invoke(mainInput, "resume_task", { taskId: paused.id });
  expect(store.task(paused.id).status).toBe("queued");
  await runtime.close();
  store.close();
});

it("does not record passing evidence when a real command changes its verification input", async () => {
  const root = await gitProject(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const runtime = new Runtime(config, store),
    worktree = join(config.dataDir, "verification-worktree"),
    task = store.insertTask(taskFixture(store, { status: "running", worktree }));
  try {
    await exec("git", ["worktree", "add", "-qb", `pidone/${task.id.toLowerCase()}`, worktree, "HEAD"], { cwd: root });
    await expect(runtime.runCheck(task.id, "Changing input", `node -e "require('node:fs').appendFileSync('README.md','changed')"`))
      .rejects.toThrow("验证期间代码或目标发生变化");
    expect(store.checks(task.id)).toEqual([]);
    expect(store.eventList(task.id).some((event) => event.data.exitCode === 0)).toBe(true);
    const checked = await runtime.runCheck(task.id, "Stable input", `node -e "console.log('verified')"`);
    expect(checked.exitCode).toBe(0);
    expect(checked.codeSha).toBe(await runtime.engineering.git(task.id, worktree, ["rev-parse", "HEAD"]));
  } finally { await runtime.close(); store.close(); }
});

it("does not accept self-reports or stale evidence and retains completed deliveries on feedback", async () => {
  const root = await gitProject(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
      config,
      store,
      async () => "Delivery summary",
    ),
    runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(
    taskFixture(store, {
      status: "running",
      worktree: root,
      commitSha: "current",
      mergeSha: "current",
    }),
  );
  vi.spyOn(runtime.engineering, "git").mockImplementation(
    async (_id, _cwd, args) => (args[0] === "rev-parse" ? "current" : ""),
  );
  vi.spyOn(runtime.engineering, "todos").mockResolvedValue([
    { id: "1", text: "Works", done: true },
  ]);
  vi.spyOn(runtime.previews, "get").mockReturnValue({
    ready: true,
    codeSha: "current",
    goalRevision: 1,
    url: "http://127.0.0.1:9999",
  } as never);
  await expect(runtime.finish(task.id, "Worker says done")).rejects.toThrow(
    "缺少真实测试",
  );
  for (const kind of ["test", "browser"] as const)
    store.check({
      id: newId("check"),
      taskId: task.id,
      name: kind,
      kind,
      command: "fixture",
      codeSha: "stale",
      goalRevision: 1,
      exitCode: 0,
      output: "pass",
      createdAt: now(),
    });
  await expect(runtime.finish(task.id, "Old checks")).rejects.toThrow(
    "缺少真实测试",
  );
  for (const kind of ["test", "browser"] as const)
    store.check({
      id: newId("check"),
      taskId: task.id,
      name: kind,
      kind,
      command: "fixture",
      codeSha: "current",
      goalRevision: 1,
      exitCode: 0,
      output: "pass",
      createdAt: now(),
    });
  await runtime.finish(task.id, "Verified result");
  expect(store.task(task.id).status).toBe("completed");
  expect(
    store
      .messages(task.originMainSessionId)
      .some((m) => m.delivery?.url === "http://127.0.0.1:9999"),
  ).toBe(true);
  const unfinished = store.insertTask(
    taskFixture(store, { status: "running", originMainSessionId: task.originMainSessionId }),
  );
  await runtime.send(task.originMainSessionId, "publish the delivery");
  const otherMain = store.createSession("Other Main");
  await runtime.send(otherMain.id, "unrelated discussion");
  await waitFor(
    () =>
      controlled.inputs.filter((input) => input.role === "main").length === 2,
  );
  const [deliveryMain, unrelatedMain] = controlled.inputs.filter(
    (input) => input.role === "main",
  );
  await expect(
    invoke(deliveryMain!, "publish_delivery", { taskId: unfinished.id }),
  ).rejects.toThrow("没有该任务的已验证交付结果");
  await expect(
    invoke(unrelatedMain!, "publish_delivery", { taskId: task.id }),
  ).rejects.toThrow("没有该任务的已验证交付结果");
  await invoke(deliveryMain!, "publish_delivery", { taskId: task.id });
  await invoke(deliveryMain!, "publish_delivery", { taskId: task.id });
  const completions = store
    .messages(task.originMainSessionId)
    .filter((message) => message.type === "completion");
  expect(completions).toHaveLength(1);
  expect(completions[0]?.delivery?.url).toBe("http://127.0.0.1:9999");
  expect(
    store
      .eventList()
      .find(
        (event) =>
          (event.data.message as Message | undefined)?.id === completions[0]?.id,
      )?.role,
  ).toBe("main");
  await expect(runtime.resume(task.id)).rejects.toThrow("完成后的修改");
  vi.mocked(runtime.engineering.git).mockRestore();
  await reviewedProposalFixture(runtime, task.originMainSessionId, {
    title: "Iteration",
    goal: "Improve the delivery",
    criteria: ["Improved"],
    relatedTaskId: task.id,
  });
  stubTaskPreparation(runtime).mockRejectedValue(
    new Error("Controlled iteration setup"),
  );
  await runtime.confirm(
    task.originMainSessionId,
    store.session(task.originMainSessionId).pendingProposal!.id,
  );
  const iteration = store.listTasks().find((t) => t.relatedTaskId === task.id)!;
  expect(iteration.id).not.toBe(task.id);
  expect(iteration.changeName).not.toBe(task.changeName);
  expect(store.task(task.id).result?.summary).toBe("Verified result");
  await runtime.close();
  store.close();
});

it("allows complete workers to collaborate and share results without write modes", async () => {
  const root = await gitProject(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let release!: () => void;
  const gate = new Promise<void>((accept) => {
    release = accept;
  });
  let consumed = false;
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role === "main") return "Summary";
      if (input.role === "worker") {
        if (input.name === "A") {
          await gate;
          await writeFile(join(input.cwd, "app.js"), "// actual Worker output\n");
          return JSON.stringify({ status: "completed", summary: "Result A: app.js" });
        }
        const result = await invoke(input, "read_scope", {}, signal);
        consumed = JSON.stringify(result).includes("Result A");
        if (input.name === "B")
          expect(await readFile(join(input.cwd, "app.js"), "utf8")).toContain("actual Worker output");
        return JSON.parse(text).workItem
          ? JSON.stringify({ status: "completed", summary: "Reviewed A" })
          : "Reviewed A";
      }
      await invoke(
        input,
        "delegate_worker",
        { workItems: [workItem("A", ["app.js"])] },
        signal,
      );
      await invoke(
        input,
        "delegate_worker",
        { name: "B", assignment: "Review result A", thinkingLevel: "high" },
        signal,
      );
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        ),
      );
      return "";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  stubTaskPreparation(runtime);
  const session = store.sessions()[0]!;
  await reviewedProposalFixture(runtime, session.id, {
    title: "Shared",
    goal: "Collaborate",
    criteria: ["Done"],
  });
  await runtime.confirm(
    session.id,
    store.session(session.id).pendingProposal!.id,
  );
  const task = store.listTasks()[0]!;
  await waitFor(() => runtime.scope(task.id).workers.size === 1);
  const lead = controlled.inputs.find((input) => input.role === "taskLead")!;
  const scope = await invoke(lead, "read_scope", {});
  expect(scope).not.toHaveProperty("workerProfiles");
  await expect(
    invoke(lead, "delegate_worker", {
      name: "Old profile",
      assignment: "Use the removed profile selection",
      thinkingLevel: "low",
      profile: "worker",
    }),
  ).rejects.toThrow();
  const queued = invoke(lead, "delegate_worker", {
    name: "Concurrent",
    assignment: "Also write",
    thinkingLevel: "medium",
  });
  expect(controlled.inputs.find((input) => input.name === "Concurrent")).toBeUndefined();
  const workerCount = controlled.inputs.filter((input) => input.role === "worker").length;
  for (const thinkingLevel of [undefined, "ultra"]) {
    await expect(
      invoke(lead, "delegate_worker", {
        name: "Invalid level",
        assignment: "Read the code",
        thinkingLevel,
      }),
    ).rejects.toThrow();
  }
  expect(controlled.inputs.filter((input) => input.role === "worker")).toHaveLength(workerCount);
  release();
  await queued;
  await waitFor(() => consumed && store.executions(task.id).filter(e => e.role === "worker" && e.status === "completed").length === 3);
  expect(
    store.executions(task.id).filter((e) => e.role === "worker"),
  ).toHaveLength(3);
  expect(
    controlled.inputs
      .filter((input) => input.role === "worker")
      .map((input) => [input.name, input.thinkingLevel])
      .sort(),
  ).toEqual([["A", "low"], ["B", "high"], ["Concurrent", "medium"]]);
  const workerResources = controlled.inputs
    .filter((input) => input.role === "worker")
    .map((input) => input.resources?.key);
  expect(new Set(workerResources).size).toBe(1);
  expect(workerResources[0]).toBeTruthy();
  await runtime.pause(task.id);
  await runtime.close();
  store.close();
});

it("ignores former execution allowances and still stops all work on user pause", async () => {
  const root = await gitProject(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310),
    settings = await loadSettings(config);
  await writeFile(config.settingsFile, JSON.stringify({
    ...settings, limits: { modelTurns: 1, taskMinutes: 0.0001, commandSeconds: 0.001 },
  }));
  expect(await loadSettings(config)).not.toHaveProperty("limits");
  const controlled = controlledFactory(
    config,
    store,
    async (input, _text, signal) => {
      if (input.role === "main") return "Actual task state.";
      if (input.role === "taskLead")
        await invoke(
          input,
          "delegate_worker",
          { name: "Coder", assignment: "Work", thinkingLevel: "medium" },
          signal,
        );
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        ),
      );
      return "";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  stubTaskPreparation(runtime);
  const main = store.sessions()[0]!;
  await reviewedProposalFixture(runtime, main.id, {
    title: "Continuous",
    goal: "Continue until the user stops",
    criteria: ["Done"],
  });
  await runtime.confirm(main.id, store.session(main.id).pendingProposal!.id);
  const task = store.listTasks()[0]!;
  await waitFor(() => runtime.scope(task.id).workers.size === 1);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(store.task(task.id).status).toBe("running");
  await runtime.pause(task.id, "Explicit user pause");
  expect(store.task(task.id).status).toBe("paused");
  expect(store.task(task.id).pauseReason).toBe("Explicit user pause");
  await runtime.close();
  store.close();
});

it("moves a running task to the recycle bin only after its worker and task conversation stop", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let workerStarted!: () => void;
  const started = new Promise<void>((resolve) => (workerStarted = resolve));
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "main") return "Main reply";
    if (input.role === "taskLead") {
      await invoke(
        input,
        "delegate_worker",
        { name: "Coder", assignment: "Wait", thinkingLevel: "low" },
        signal,
      );
      return "";
    }
    workerStarted();
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      ),
    );
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory),
    main = store.sessions()[0]!,
    other = store.createSession("Other Main");
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  const task = store.insertTask(taskFixture(store, { status: "running", worktree: root })),
    taskSession = store.createSession("Task chat", task.id);
  try {
    const sending = runtime.send(taskSession.id, "work").catch(() => null);
    await started;
    const deleted = await runtime.deleteTask(task.id);
    expect(deleted).toMatchObject({ id: task.id, status: "paused" });
    expect(deleted.deletedAt).not.toBeNull();
    await sending;
    expect(store.listTasks()).toEqual([]);
    expect(store.listTrash().map((row) => row.id)).toEqual([task.id]);
    await waitFor(() =>
      store.executions(task.id).every((execution) => execution.status !== "running"),
    );
    const writes = store.messages(taskSession.id).length;
    expect(store.messages(taskSession.id).some((message) => message.role === "user")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(store.messages(taskSession.id)).toHaveLength(writes);
    await expect(runtime.send(taskSession.id, "again")).rejects.toThrow("回收站");
    await runtime.send(other.id, "still works");
    await waitFor(() => store.messages(other.id).some((message) => message.content === "Main reply"));
    expect(store.task(task.id).deletedAt).not.toBeNull();
    expect(store.messages(main.id)).toEqual([]);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("stops a paused task's new conversation when it is deleted", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let leadStarted!: () => void;
  const started = new Promise<void>((resolve) => (leadStarted = resolve));
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role !== "taskLead") return "Main reply";
    leadStarted();
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      ),
    );
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(
      taskFixture(store, { status: "paused", worktree: root, pauseReason: "等待用户" }),
    ),
    taskSession = store.createSession("Task chat", task.id);
  try {
    const sending = runtime.send(taskSession.id, "new question").catch(() => null);
    await started;
    const deleted = await runtime.deleteTask(task.id);
    await sending;
    expect(deleted.deletedAt).not.toBeNull();
    expect(store.task(task.id).status).toBe("paused");
    expect(store.messages(taskSession.id).some((message) => message.role === "assistant")).toBe(false);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("keeps a completed delivery completed, stops its preview and never re-executes on restore", async () => {
  const store = new Store(":memory:"),
    config = serverConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const runtime = new Runtime(config, store),
    stop = vi.spyOn(runtime.previews, "stop").mockResolvedValue();
  const task = store.insertTask(
    taskFixture(store, {
      status: "completed",
      phase: "已验证并交付",
      result: {
        summary: "Delivered",
        url: "http://127.0.0.1:9999",
        commitSha: "abc",
        mergeSha: "abc",
        checks: [],
        deliveredAt: now(),
        previewStatus: "running",
      },
    }),
  );
  try {
    const deleted = await runtime.deleteTask(task.id);
    expect(stop).toHaveBeenCalledWith(task.id);
    expect(deleted).toMatchObject({ status: "completed", deletedAt: expect.any(String) });
    expect(deleted.result?.previewStatus).toBe("stopped");
    const restored = await runtime.restoreTask(task.id);
    expect(restored).toMatchObject({ id: task.id, status: "completed", deletedAt: null });
    expect(restored.result?.previewStatus).toBe("stopped");
    expect(store.executions(task.id)).toEqual([]);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("does not enter the recycle bin when owned activity cannot be confirmed stopped", async () => {
  const store = new Store(":memory:"),
    config = serverConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const runtime = new Runtime(config, store);
  vi.spyOn(runtime.previews, "stop").mockRejectedValue(new Error("preview refused to stop"));
  const task = store.insertTask(taskFixture(store, { status: "paused" }));
  try {
    await expect(runtime.deleteTask(task.id)).rejects.toThrow("preview refused");
    expect(store.task(task.id).deletedAt).toBeNull();
    expect(store.listTrash()).toEqual([]);
    expect(store.listTasks().map((row) => row.id)).toEqual([task.id]);
  } finally {
    vi.restoreAllMocks();
    await runtime.close();
    store.close();
  }
});

it("settles an in-flight goal update and unanswered question before deleting without requeueing", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let updateStarted!: () => void;
  const started = new Promise<void>((resolve) => (updateStarted = resolve));
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (!input.name.includes("目标更新")) return "Response";
    updateStarted();
    await invoke(
      input,
      "ask_user",
      {
        question: "工件怎么整理？",
        kind: "single",
        options: [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
        ],
      },
      signal,
    );
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      ),
    );
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory),
    changeRoot = join(root, "openspec", "changes", "existing");
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  await mkdir(changeRoot, { recursive: true });
  const task = store.insertTask(
      taskFixture(store, {
        status: "paused",
        worktree: root,
        changeName: "existing",
        changeRoot,
      }),
    ),
    goalSession = store.createSession("Goal chat", task.id);
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () => store.task(task.id));
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  try {
    const updating = runtime.changeGoal(task.originMainSessionId, task.id, 1, {
      title: "Changed goal",
      goal: "Change while deleting",
      criteria: ["New"],
    }).catch((error) => error);
    await started;
    await waitFor(() => !!store.session(goalSession.id).pendingQuestionId);
    const deleted = await runtime.deleteTask(task.id);
    const failure = await updating;
    expect(failure).toBeInstanceOf(Error);
    expect(deleted.deletedAt).not.toBeNull();
    expect(store.task(task.id)).toMatchObject({
      status: "paused",
      goalRevision: 1,
      confirmedGoal: "Build a useful page",
    });
    expect(store.task(task.id).pauseReason).not.toBe("目标工件更新未完成：");
    expect(store.listTasks()).toEqual([]);
    expect(runtime.snapshot().sessions.some((session) => session.taskId === task.id)).toBe(false);
    expect(store.sessions().some((session) => session.taskId === task.id)).toBe(true);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("restores without executing, requires explicit confirmation to purge and keeps chat history", async () => {
  const store = new Store(":memory:"),
    config = serverConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Response"),
    runtime = new Runtime(config, store, controlled.factory),
    task = store.insertTask(taskFixture(store, { status: "paused" })),
    taskSession = store.createSession("Task chat", task.id);
  store.message(taskSession.id, "user", "保留的对话");
  try {
    await runtime.deleteTask(task.id);
    const runs = controlled.runs.length;
    await expect(runtime.purgeTask(task.id, false)).rejects.toThrow("明确确认");
    expect(store.task(task.id).deletedAt).not.toBeNull();
    const restored = await runtime.restoreTask(task.id);
    expect(restored).toMatchObject({ id: task.id, status: "paused", deletedAt: null });
    expect(controlled.runs).toHaveLength(runs);
    await runtime.deleteTask(task.id);
    expect(await runtime.purgeTask(task.id, true)).toEqual({ taskId: task.id, purged: true });
    expect(() => store.task(task.id)).toThrow("找不到这个 Task");
    expect(store.listTrash()).toEqual([]);
    expect(store.messages(taskSession.id).map((message) => message.content)).toEqual([
      "保留的对话",
    ]);
    await expect(runtime.purgeTask(task.id, true)).rejects.toThrow("找不到这个 Task");
  } finally {
    await runtime.close();
    store.close();
  }
});

it("lets Main inspect and manage recycled tasks and permits one explicit restore-and-continue", async () => {
  const store = new Store(":memory:"),
    config = serverConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Main reply"),
    runtime = new Runtime(config, store, controlled.factory),
    main = store.sessions()[0]!;
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const task = store.insertTask(
      taskFixture(store, { status: "paused", pauseReason: "等待用户", updatedAt: now() }),
    ),
    taskSession = store.createSession("Task chat", task.id);
  store.message(taskSession.id, "user", "历史");
  try {
    await runtime.deleteTask(task.id);
    await runtime.send(main.id, "管理回收站");
    await waitFor(() => controlled.inputs.some((input) => input.role === "main"));
    const mainInput = controlled.inputs.find((input) => input.role === "main")!;
    const listed = await invoke(mainInput, "list_tasks", { deleted: true });
    expect(JSON.parse((listed as { content: { text: string }[] }).content[0]!.text)).toMatchObject([
      { id: task.id, deletedAt: expect.any(String) },
    ]);
    const read = await invoke(mainInput, "get_task", { taskId: task.id });
    expect(JSON.parse((read as { content: { text: string }[] }).content[0]!.text)).toMatchObject({
      task: { id: task.id, deletedAt: expect.any(String) },
    });
    await invoke(mainInput, "set_task_tags", { taskId: task.id, tags: ["回收"] });
    expect(store.task(task.id)).toMatchObject({ tags: ["回收"], deletedAt: expect.any(String) });
    await expect(invoke(mainInput, "purge_task", { taskId: task.id })).rejects.toThrow();
    expect(() => store.task(task.id)).not.toThrow();
    await invoke(mainInput, "delete_task", { taskId: task.id });
    expect(() => store.task(task.id)).not.toThrow();
    store.message(main.id, "user", "恢复并继续");
    await invoke(mainInput, "resume_task", { taskId: task.id });
    expect(store.task(task.id).deletedAt).toBeNull();
    expect(["queued", "running"]).toContain(store.task(task.id).status);
    await runtime.pause(task.id, "验收后暂停");
    store.setTaskDeleted(task.id, now());
    store.patchTask(task.id, { pauseReason: "目标工件更新未完成：旧计划" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    store.message(main.id, "user", "把回收站里这个任务继续");
    await expect(invoke(mainInput, "resume_task", { taskId: task.id })).rejects.toThrow("工件");
    expect(store.task(task.id).deletedAt).not.toBeNull();
    await runtime.restoreTask(task.id);
    await invoke(mainInput, "restore_task", { taskId: task.id });
  } finally {
    await runtime.close();
    store.close();
  }
});

it("does not start a goal-update control that is still preparing when deletion begins", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Response");
  const resolveModel = controlled.factory.resolveModel.bind(controlled.factory);
  let preparing!: () => void;
  const started = new Promise<void>((resolve) => (preparing = resolve));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let gated = false;
  controlled.factory.resolveModel = async (name) => {
    if (name === "taskLead" && !gated) {
      gated = true;
      preparing();
      await gate;
    }
    return resolveModel(name);
  };
  const runtime = new Runtime(config, store, controlled.factory),
    changeRoot = join(root, "openspec", "changes", "preparing");
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  await mkdir(changeRoot, { recursive: true });
  const task = store.insertTask(
    taskFixture(store, {
      status: "paused",
      worktree: root,
      changeName: "preparing",
      changeRoot,
    }),
  );
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () => store.task(task.id));
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  try {
    const updating = runtime.changeGoal(task.originMainSessionId, task.id, 1, {
      title: "Preparing goal",
      goal: "Start while deleting",
      criteria: ["New"],
    }).catch((error) => error);
    await started;
    const deleting = runtime.deleteTask(task.id);
    let settled = false;
    void deleting.finally(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(settled).toBe(false);
    release();
    expect(await updating).toBeInstanceOf(Error);
    const deleted = await deleting;
    expect(deleted.deletedAt).not.toBeNull();
    expect(store.task(task.id).goalRevision).toBe(1);
    expect(store.task(task.id).pauseReason).not.toContain("工件更新未完成");
    expect(controlled.inputs.some((input) => input.name.includes("目标更新"))).toBe(false);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("cancels a task conversation whose TaskLead is still initializing before deleting", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async (input) => {
    if (input.role === "taskLead") return "Unexpected lead run";
    return "Main reply";
  });
  const createActor = controlled.factory.createActor.bind(controlled.factory);
  let initializing!: () => void;
  const started = new Promise<void>((resolve) => (initializing = resolve));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let gated = false;
  controlled.factory.createActor = async (input) => {
    if (input.role === "taskLead" && !gated) {
      gated = true;
      initializing();
      await gate;
    }
    return createActor(input);
  };
  const runtime = new Runtime(config, store, controlled.factory),
    otherMain = store.createSession("Other Main"),
    task = store.insertTask(
      taskFixture(store, {
        status: "paused",
        worktree: root,
        pauseReason: "等待用户",
      }),
    ),
    taskSession = store.createSession("Task chat", task.id);
  try {
    const sending = runtime.send(taskSession.id, "new task question").catch(() => null);
    await started;
    const deleting = runtime.deleteTask(task.id);
    let settled = false;
    void deleting.finally(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(settled).toBe(false);
    release();
    const deleted = await deleting;
    await sending;
    expect(deleted.deletedAt).not.toBeNull();
    expect(store.task(task.id)).toMatchObject({
      status: "paused",
      deletedAt: expect.any(String),
    });
    expect(store.messages(taskSession.id).filter((message) => message.role === "assistant")).toEqual([]);
    expect(controlled.runs.filter((run) => run.input.role === "taskLead")).toEqual([]);
    expect(
      store.executions(task.id).some((execution) => execution.role === "taskLead" && execution.result),
    ).toBe(false);
    await runtime.send(otherMain.id, "still works");
    await waitFor(() => store.messages(otherMain.id).some((message) => message.content === "Main reply"));
    expect(store.listTasks()).toEqual([]);
    expect(store.listTrash().map((row) => row.id)).toEqual([task.id]);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("hands the lead a reviewed plan and still blocks delegation if the tracking file disappears", async () => {
  const root = await gitProject(), store = new Store(":memory:");
  const config = testConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const attempts: string[] = [];
  const controlled = controlledFactory(config, store, async (input, text, signal) => {
    if (input.role !== "taskLead") return "done";
    const task = store.task(input.taskId!);
    const delegate = () => invoke(input, "delegate_worker", {
      name:"Builder", assignment:"Implement the first TODO", thinkingLevel:"low",
    },signal);
    expect(JSON.parse(text).scope.todos).toMatchObject([{text:"Verify the implementation", done:false}]);
    await rm(join(task.changeRoot!, "tasks.md"));
    const before = store.sessions().length;
    await expect(delegate()).rejects.toMatchObject({code:"PLAN_NOT_READY"});
    expect(store.sessions()).toHaveLength(before);
    expect(store.task(task.id).implementationStarted).toBe(false);
    attempts.push("refused");
    await writeFixturePlan(task.changeRoot!);
    const view = await runtime.view(task.id);
    expect(view.todos[0]?.done).toBe(false);
    expect(view.implementationStarted).toBe(false);
    await delegate();
    attempts.push("accepted");
    await new Promise<void>((_resolve,reject) => signal.addEventListener("abort", () => reject(new Error("Stopped")), {once:true}));
    return "";
  });
  const runtime = new Runtime(config,store,controlled.factory);
  try {
    const main = store.sessions()[0]!;
    await reviewedProposalFixture(runtime,main.id,{title:"Plan first",goal:"Implement a feature",criteria:["Works"]});
    await runtime.confirm(main.id,store.session(main.id).pendingProposal!.id);
    const taskId = store.listTasks()[0]!.id;
    await waitFor(
      () => attempts.includes("accepted") && controlled.runs.some(run =>
        run.input.role === "worker" && run.input.taskId === taskId && run.input.name === "Builder"),
      25_000,
    );
    expect(attempts).toEqual(["refused", "accepted"]);
    expect(store.task(taskId).implementationStarted).toBe(true);
    expect(controlled.runs.filter(run => run.input.role === "worker")).toHaveLength(1);
  } finally { await runtime.close(); store.close(); }
});

it.each(["pause", "goal change"] as const)("cancels delegation during the plan check on %s", async reason => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "Ready");
  const runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(taskFixture(store, {status: "running", worktree: config.project}));
  const session = store.createSession(task.title, task.id);
  let markEntered!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { markEntered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(runtime.engineering, "requirePlan").mockImplementation(async () => {
    markEntered();
    await gate;
  });
  try {
    await runtime.send(session.id, "Read the confirmed goal");
    await waitFor(() => controlled.runs.some(run => run.input.role === "taskLead"));
    const lead = controlled.inputs.find(input => input.role === "taskLead")!;
    const before = store.sessions().length;
    const result = invoke(lead, "delegate_worker", {name:"Coder", assignment:"Implement", thinkingLevel:"low"})
      .then(() => undefined, error => error);
    await entered;
    const stopping = reason === "pause" ? runtime.pause(task.id, "Stop planning") : undefined;
    if (reason === "goal change") store.patchTask(task.id, {goalRevision:2});
    release();
    expect(await result).toBeInstanceOf(Error);
    await stopping;
    expect(controlled.inputs.filter(input => input.role === "worker")).toHaveLength(0);
    expect(store.sessions()).toHaveLength(before);
    expect(store.task(task.id).implementationStarted).toBe(false);
  } finally { release(); await runtime.close(); store.close(); }
});

it.each(["pause", "close"])("drops an accepted Worker candidate on %s before completion", async mode => {
  const accepted = gate(), cleanup = gate();
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async input => {
    if (input.role !== "worker") return "ready";
    await submitReport(input, { status: "completed", summary: "candidate" });
    accepted.resolve();
    await cleanup.promise;
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  const task = store.insertTask(taskFixture(store, { status: "running", worktree: config.project }));
  try {
    await runtime.send(store.createSession(task.title, task.id).id, "review");
    await waitFor(() => controlled.inputs.length > 0);
    await invoke(controlled.inputs[0]!, "delegate_worker", { workItems: [
      workItem("first", ["a"]), workItem("next", ["b"], ["first"]),
    ] });
    await accepted.promise;
    if (mode === "pause") await runtime.pause(task.id, "wait");
    else await runtime.close();
    expect(store.workItemOutcomes(task.id, 1).every(item => item.status !== "completed")).toBe(true);
    expect(controlled.inputs.some(i => i.name === "next")).toBe(false);
    expect(runtime.readScope(task.id).results).toHaveLength(0);
  } finally {
    cleanup.resolve();
    if (mode === "pause") await runtime.close();
    store.close();
  }
});

it("indexes only visible task evidence by exact ID and preserves its revision, bounds and legacy shape", async () => {
  const f = await completionFixture(), other = await completionFixture();
  try {
    const { store, runtime, task } = f;
    const lead = { role: "taskLead" as const, name: "lead", sessionId: store.createSession("lead", task.id).id,
      taskId: task.id, cwd: f.config.project, tools: [runtime["scopeTool"](task.id, "taskLead")] };
    const worker = { ...lead, role: "worker" as const, tools: [runtime["scopeTool"](task.id, "worker")] };
    const read = async (args: object, input: Parameters<typeof invoke>[0] = lead) => toolData(await invoke(input, "read_scope", args));
    const check = store.checks(task.id)[0]!;
    const old = { ...check, id: "old", goalRevision: 0, codeSha: "earlier", exitCode: 1, output: "x".repeat(6000) };
    store.check(old);
    store.check({ ...check, id: "later", createdAt: now() });
    const execution = { id: "W-old", taskId: task.id, sessionId: lead.sessionId, role: "worker" as const, model: "fixture",
      name: "old", thinkingLevel: null, status: "completed" as const, assignment: "", result: "y".repeat(12000),
      createdAt: now(), updatedAt: now() };
    store.putExecution(execution);
    store.putExecution({ ...execution, id: "W-unknown" });
    store.event({ taskId: task.id, kind: "task", actorId: execution.id, summary: "old",
      data: { workItemId: "source", goalRevision: 0, workItemStatus: "blocked" } });
    const snapshot = { seq: store.lastSeq, task: store.task(task.id), checks: store.checks(task.id) };
    expect(await read({})).toMatchObject({ results: [{ id: execution.id, result: "y".repeat(10_000) },
      { id: "W-unknown", result: "y".repeat(10_000) }], workerSkills: [], todos: [] });
    const index = await read({ view: "summary" });
    expect(index).toMatchObject({ results: [
      { workerId: execution.id, goalState: "historical", workItemStatus: "blocked", executionStatus: "completed", truncated: true },
      { workerId: "W-unknown", goalState: "unknown", codeSha: null },
    ], workerSkills: [], todos: [] });
    expect(JSON.stringify(index)).not.toContain("yyyy");
    expect(await read({ view: "summary" }, worker)).not.toHaveProperty("workItems");
    expect(await read({ view: "check", checkId: old.id }, worker)).toMatchObject({
      goalState: "historical", codeSha: "earlier", exitCode: 1, truncated: true, output: "x".repeat(5000) });
    expect(await read({ view: "result", workerId: execution.id })).toMatchObject({ result: "y".repeat(10000), goalRevision: 0 });
    for (const selector of [{ workerId: execution.id }, { view: "result" }, { view: "check", workerId: "wrong" },
      { view: "summary", projectId: "other" }, { view: "summary", taskId: other.task.id },
      { view: "result", workerId: "absent" }, { view: "check", checkId: other.store.checks(other.task.id)[0]!.id }])
      await expect(read(selector)).rejects.toThrow();
    expect({ seq: store.lastSeq, task: store.task(task.id), checks: store.checks(task.id) }).toEqual(snapshot);
    for (let i = 0; i < 12; i++) store.putExecution({ ...execution, id: "W-" + i });
    await expect(read({ view: "result", workerId: execution.id })).rejects.toMatchObject({ code: "EVIDENCE_UNAVAILABLE" });
  } finally { await f.close(); await other.close(); }
});
