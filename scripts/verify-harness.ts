import { exec } from "./validation-process.js";
import { mkdir, readFile, writeFile, cp, appendFile, readdir, readlink } from "node:fs/promises";
import { globSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { chromium, expect } from "@playwright/test";
import { createAgentSession } from "@earendil-works/pi-coding-agent";
import Database from "better-sqlite3";
import { createManagedModelRuntime, managedProviderId } from "../src/server/model-runtime.js";
import type { StoredModel } from "../src/server/model-settings.js";
import { redactText } from "../src/server/store.js";
import { ccProfile } from "./cc-profile.js";
import { prepareDemo } from "./prepare-demo.js";
import { serverConfig, loadSettings } from "../src/server/config.js";
import { AgentFactory } from "../src/server/agents.js";
import { Store } from "../src/server/store.js";
import { Runtime } from "../src/server/runtime.js";
import { buildFixtureServer as buildServer } from "../tests/project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "../tests/project-server.js";
import { freePort } from "../src/server/preview.js";
import type { Execution } from "../src/shared/contracts.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";

initializeAgentProcessEnvironment();

const existing = process.argv[2];
const folder = existing ? resolve(existing)
  : resolve(".pidone/harness-acceptance", new Date().toISOString().replace(/[:.]/g, "-"));
await mkdir(folder, { recursive: true });
const project = existing ? join(folder, "project") : await prepareDemo(join(folder, "project"));
const reserve = createServer().listen(0, "127.0.0.1");
await once(reserve, "listening");
const address = reserve.address();
if (!address || typeof address === "string") throw new Error("Missing address");
await new Promise<void>(resolve => reserve.close(() => resolve()));
const config = serverConfig(project, join(folder, "data"), address.port);
config.globalSkillsDir = join(folder, "global-skills");
const userModelLibrary = config.globalModelSettingsFile;
config.globalModelSettingsFile = join(folder, "global-models.sqlite");
await loadSettings(config);
// Use one explicitly chosen saved connection for every role in the isolated project.
async function savedProfile(id: string) {
  const library = new Database(userModelLibrary, { readonly: true, fileMustExist: true });
  let connection: StoredModel;
  try {
    const row = library.prepare(`SELECT model.value AS record FROM settings,
      json_each(settings.value, '$.models') AS model WHERE json_extract(model.value, '$.id') = ?`).get(id) as
      { record: string } | undefined;
    if (!row) throw new Error("Selected PiDone model connection does not exist");
    connection = JSON.parse(row.record) as StoredModel;
  } finally { library.close(); }
  return { models: await createManagedModelRuntime([connection]), provider: managedProviderId(connection),
    model: connection.modelId, redact: redactText };
}
const profile = process.env.PIDONE_TEST_MODEL_ID ? await savedProfile(process.env.PIDONE_TEST_MODEL_ID) : await ccProfile();
const store = new Store(join(config.dataDir, "pidone.sqlite"));
const factory = () => new AgentFactory(config, store, createAgentSession, profile);
let runtime = new Runtime(config, store, factory());
const app = await buildServer(config, store, { logger: false, snapshot: () => runtime.snapshot() });
registerRuntimeRoutes(app, runtime);
await app.listen({ host: config.host, port: config.port });
const main = store.sessions()[0]!;
const evidence: Record<string, unknown> = existing
  ? JSON.parse(await readFile(join(folder, "evidence.json"), "utf8"))
  : { project, model: `${profile.provider}/${profile.model}`, folder, status: "running", dialogue: [] };
if (existing) {
  if (evidence.error) evidence.previousFailure = evidence.error;
  delete evidence.error;
  evidence.status = "running";
}
type PlanSample = { seq: number; taskId: string; revision: number; todos: { text: string; done: boolean }[]; started: boolean | null };
// Observe effects around a Lead tool call, including plans written via bash.
function planFiles(root: string) {
  const files = new Map<string, string>();
  for (const path of globSync(["*.md", "specs/**/*.md"], { cwd: root })) {
    const file = lstatSync(join(root, path), { bigint: true });
    if (file.isFile()) files.set(path, `${file.ino}:${file.size}:${file.mtimeNs}`);
  }
  return files;
}
const beforePlanTool = new Map<string, Map<string, string>>();
const planChanges: { seq: number; actor: string; paths: string[] }[] = [];
const plans: Promise<PlanSample>[] = [];
const actions: { actorId?: string | null; role?: string | null; toolName: unknown; summary: string }[] = [];
store.onEvent(event => {
  const activity = event.data.activityId;
  if (event.taskId && event.actorId && event.role === "taskLead" && activity &&
      ["write", "edit", "bash"].includes(String(event.data.toolName))) {
    const task = store.task(event.taskId);
    if (task.changeRoot && (!task.implementationStarted || runtime.scope(task.id).control)) {
      if (event.data.phase === "start") beforePlanTool.set(activity, planFiles(task.changeRoot));
      if (event.data.phase === "end") {
        const before = beforePlanTool.get(activity);
        beforePlanTool.delete(activity);
        if (before) {
          const paths = [...planFiles(task.changeRoot)].filter(([path, version]) => before.get(path) !== version).map(([path]) => path);
          if (paths.length) planChanges.push({seq:event.seq, actor:event.actorId, paths});
        }
      }
    }
  }
  if (event.taskId && event.data.toolName === "delegate_worker" && event.data.phase === "start") {
    const taskId = event.taskId;
    plans.push(runtime.view(taskId).then(task => ({
      seq: event.seq, taskId, revision: task.goalRevision,
      todos: task.todos.map(({text, done}) => ({text, done})), started: task.implementationStarted,
    })));
  }
  if (event.kind === "tool" && event.data.phase === "start")
    actions.push({ actorId: event.actorId, role: event.role, toolName: event.data.toolName, summary: event.summary });
});
const save = () => writeFile(join(folder, "evidence.json"), profile.redact(JSON.stringify(evidence, null, 2)) + "\n");
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function wait(check: () => boolean, description: string, milliseconds = 180_000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > milliseconds) throw new Error(`Timed out: ${description}`);
    await pause(500);
  }
}
async function say(text: string) {
  (evidence.dialogue as string[]).push(text);
  // These scripted replies answer Main's clarification when one is open.
  // Ordinary messages deliberately do not clear a structured question.
  const questionId = store.session(main.id).pendingQuestionId;
  const question = questionId && store.messages(main.id).find(message => message.id === questionId)?.question;
  const isClarification = !!questionId && !!question && question.purpose !== "task-scope";
  const response = await fetch(`http://127.0.0.1:${config.port}/api/projects/P-000000000001/sessions/${main.id}/${isClarification ? "answers" : "messages"}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(isClarification ? { questionId, optionIds: [], text } : { content: text }),
  });
  if (!response.ok) throw new Error(`Message rejected: ${await response.text()}`);
  await wait(() => !runtime.snapshot().busySessionIds.includes(main.id), "Main response");
}
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let recheckProcess: ReturnType<typeof spawn> | undefined;
async function verifyCompletion(taskId: string, applicationUrl?: string) {
  const task = store.task(taskId);
  if (task.status !== "completed" || !task.result) throw new Error("Task not delivered");
  await runtime.scope(taskId).job;
  await wait(() => store.messages(main.id).some(m => m.type === "completion" && m.delivery?.url === task.result!.url), "Main delivery publication");
  await wait(() => !runtime.snapshot().busySessionIds.includes(main.id), "Main completion report");
  const deliveryEvent = store.eventList(taskId).find(event => event.kind === "delivery");
  expect(deliveryEvent).toBeDefined();
  const furtherLeadRuns = store.eventList(taskId).filter(event =>
    event.seq > deliveryEvent!.seq && event.role === "taskLead" &&
    (event.data.execution as Execution | undefined)?.status === "running");
  expect(furtherLeadRuns).toHaveLength(0);
  const completionMessages = store.messages(main.id).filter(message => message.taskId === taskId && message.type === "completion");
  expect(completionMessages).toHaveLength(1);
  evidence.completionClosure = {
    status: store.task(taskId).status, deliverySeq: deliveryEvent!.seq,
    furtherLeadRuns: furtherLeadRuns.length, mainCompletionMessages: completionMessages.length,
    executionSettled: true,
  };
  const workers = store.executions(taskId).filter(e => e.role === "worker");
  expect(workers.length).toBeGreaterThan(0);
  expect(store.eventList(taskId).some(e => e.role === "worker" && e.kind === "tool")).toBe(true);
  const allActions = store.eventList().filter(event => event.kind === "tool" && event.data.phase === "start");
  const edits = allActions.filter(action => ["write", "edit"].includes(String(action.data.toolName)));
  if (!existing) {
    expect(allActions.some(action => action.role === "main" && action.data.toolName === "propose_task")).toBe(true);
    for (const edit of edits.filter(action => action.role === "main"))
      expect(edit.summary.replaceAll("\\", "/")).toContain("/planning/");
    const samples = (await Promise.all(plans)).filter(sample => sample.taskId === taskId);
    const first = samples[0];
    if (!first) throw new Error("Missing TaskView before delegation");
    expect(first.todos.length).toBeGreaterThan(0);
    expect(first.started).toBe(false);
    expect(first.todos.every(todo => !todo.done)).toBe(true);
    const history = store.eventList();
    const started = history.find(event => event.taskId === taskId &&
      (event.data.task as { implementationStarted?: boolean } | undefined)?.implementationStarted);
    expect(started!.seq).toBeGreaterThan(first.seq);
    const planningWrites = edits.filter(event => event.taskId === taskId && event.role === "taskLead");
    const changePath = `openspec/changes/${task.changeName}/`;
    for (const entry of planningWrites) expect(entry.summary).toContain(changePath);
    const reviewed = evidence.initialReview as { todos: string[] };
    expect(first.todos.map(todo => todo.text)).toEqual(reviewed.todos);
    const revisionActor = store.executions(taskId).find(run => run.name === "TaskLead · 目标更新");
    expect(planChanges.some(entry => entry.actor === revisionActor?.id)).toBe(true);
    evidence.planning = { samples, firstStartSeq: started!.seq, authors: planChanges };
  }
  evidence.actions = allActions.map(event => ({ actorId: event.actorId, role: event.role, toolName: event.data.toolName, summary: event.summary }));
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(applicationUrl ?? task.result.url);
  await expect(page).toHaveTitle("Harness Demo");
  await page.getByRole("button", { name: "增加", exact: true }).click();
  await expect(page.getByText("1", { exact: true })).toBeVisible();
  await expect(page.getByText("由 Worker 协作完成", { exact: true })).toBeVisible();
  await page.screenshot({ path: join(folder, "application.png"), fullPage: true });
  const workbench = await browser.newPage({ locale: "zh-CN" });
  await workbench.goto(`http://127.0.0.1:${config.port}/projects/P-000000000001`);
  await workbench.getByRole("navigation", { name: "工作区导航" })
    .getByRole("button", { name: "任务看板", exact: true }).click();
  await expect(workbench.getByRole("region", { name: "已完成", exact: true })
    .getByRole("heading", { name: task.title, exact: true })).toBeVisible();
  await workbench.screenshot({ path: join(folder, "completion.png"), fullPage: true });
  evidence.delivery = task.result;
  evidence.executions = store.executions(taskId);
  evidence.checks = store.checks(taskId);
  await browser.close(); browser = undefined;
}
try {
  console.log(`Live Harness acceptance: ${folder}`);
  if (!existing) {
  await say("先看看当前仓库现状，和我讨论一个最小 Web 应用：页面标题 Harness Demo，一个增加计数按钮。现在仅讨论，不要实施或修改文件。目标是之后能在浏览器点按钮看到计数增加，不需要账号、持久化或其他功能。");
  expect(store.listTasks()).toHaveLength(0);
  expect((await exec("git", ["status", "--porcelain"], { cwd: project })).stdout).toBe("");
  await say("对，你理解正确。这只是确认需求理解，还没有要求开始实现。");
  expect(store.listTasks()).toHaveLength(0);
  expect((await exec("git", ["status", "--porcelain"], { cwd: project })).stdout).toBe("");
  evidence.discussionPreservedProject = true;
  await say("请给我 Explore 范围卡：Node.js 本地应用支持 PORT 环境变量；页面标题 Harness Demo，按钮可访问名称“增加”，初始显示 0，点击变成 1；补实际自动测试。创建后按团队方式自主实现、验证、整合并返回运行链接。不要增加功能。");
  const scopeId = store.session(main.id).pendingQuestionId;
  if (!scopeId || store.messages(main.id).find(message => message.id === scopeId)?.question?.purpose !== "task-scope")
    throw new Error("Main did not publish the Explore scope card");
  expect(store.listTasks()).toHaveLength(0);
  await runtime.answer(main.id, { questionId: scopeId, optionIds: ["propose"], text: "" });
  await wait(() => !!store.session(main.id).pendingProposal?.review, "Main-authored OpenSpec proposal");
  const proposal = store.session(main.id).pendingProposal;
  if (!proposal?.review) {
    const failure = store.messages(main.id).findLast(message => message.role === "system" && message.content.startsWith("操作未完成"));
    throw new Error(failure ? profile.redact(failure.content) : "Main did not propose a goal");
  }
  expect(proposal.review.scopeId).toBe(scopeId);
  expect(store.listTasks()).toHaveLength(0);
  expect((await exec("git", ["status", "--porcelain"], { cwd: project })).stdout).toBe("");
  const tracked = proposal.review.files.find(file => file.tracked);
  if (!tracked) throw new Error("No tracking file on the reviewed proposal");
  const checklist = await runtime.readProposalFile(main.id, proposal.id, tracked.path);
  if (checklist.kind !== "text" && checklist.kind !== "markdown")
    throw new Error(`Reviewed checklist is not text: ${checklist.path}`);
  evidence.initialReview = {
    scopeId, proposalId: proposal.id, files: proposal.review.files.map(file => file.path),
    todos: [...checklist.content.matchAll(/^\s*-\s*\[\s*\]\s+(.+)$/gm)].map(match => match[1]!.trim()),
  };
  await runtime.confirm(main.id, proposal.id);
  await wait(() => store.listTasks().length === 1, "Task creation");
  const taskId = store.listTasks()[0]!.id;
  evidence.taskId = taskId;
  let last = "";
  let updateRequested = false;
  const started = Date.now();
  while (Date.now() - started < 25 * 60_000) {
    const task = store.task(taskId);
    const phase = `${task.status}: ${task.phase}`;
    if (phase !== last) { console.log(phase); last = phase; await save(); }
    if (["failed", "paused"].includes(task.status)) throw new Error(task.pauseReason ?? phase);
    if (!updateRequested && task.status === "running" && store.executions(taskId).some(e => e.role === "worker" && e.status === "completed")) {
      updateRequested = true;
      await runtime.pause(taskId, "验收中确认目标变更");
      await wait(() => !runtime.snapshot().busySessionIds.includes(main.id), "Pause notification");
      await say(`任务 ${taskId} 的目标增加一条：页面底部显示“由 Worker 协作完成”。其他目标不变。请整理同一任务的目标变更供我确认，先不要恢复执行。`);
      const changed = store.session(main.id).pendingProposal;
      if (!changed || changed.taskId !== taskId) throw new Error("Main did not propose the current Task goal change");
      await runtime.confirm(main.id, changed.id);
      await wait(() => store.task(taskId).goalRevision === 2 || !!store.task(taskId).pauseReason?.startsWith("目标工件更新未完成"), "TaskLead goal update", 300_000);
      if (store.task(taskId).goalRevision !== 2) throw new Error(store.task(taskId).pauseReason ?? "Goal update failed");
      evidence.goalUpdateAuthor = store.executions(taskId).find(e => e.name === "TaskLead · 目标更新")?.id;
      console.log("Confirmed goal updated through TaskLead");
    }
    if (task.status === "completed") break;
    await pause(1000);
  }
  const task = store.task(taskId);
  if (task.status !== "completed" || !task.result) throw new Error("Task not delivered");
  if (!updateRequested) throw new Error("Task finished before goal-update acceptance ran");
  await verifyCompletion(taskId);
  }
  if (existing) {
    const taskId = String(evidence.taskId), task = store.task(taskId);
    if (task.status !== "completed" || !task.result || !task.worktree)
      throw new Error("Only a genuinely completed delivery can be rechecked");
    await say(`实现形态沿用已交付的零依赖 Node 静态应用。请把任务 ${taskId} 已验证的结果以工作台的正式成果卡片发布到当前会话，包含真实版本和验证记录；只发布已有成果，不创建任务，不修改项目，不重新实施。`);
    // Acceptance cleanup stopped the old preview. Inspect the same delivered
    // code on a temporary port without changing the Task or its delivery URL.
    const codeSha = (await exec("git", ["rev-parse", "HEAD"], { cwd: task.worktree })).stdout.trim();
    expect(codeSha).toBe(task.result.mergeSha);
    const port = await freePort(), url = `http://127.0.0.1:${port}`;
    recheckProcess = spawn("npm", ["start"], {
      cwd: task.worktree, detached: true, stdio: "ignore",
      env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
    });
    let startupError: Error | undefined;
    recheckProcess.once("error", error => { startupError = error; });
    await expect.poll(async () => {
      if (startupError) throw startupError;
      return fetch(url).then(response => response.ok, () => false);
    }, { timeout: 15_000 }).toBe(true);
    evidence.applicationRecheck = { url, codeSha, temporary: true };
    await verifyCompletion(taskId, url);
    const before = actions.length;
    await runtime.send(main.id, `请查询任务 ${taskId} 当前真实状态和运行入口，只读调查，不要执行工程操作。`);
    await wait(() => actions.length > before || !runtime.snapshot().busySessionIds.includes(main.id), "Read before interruption");
    evidence.interruptedRestoreRead = actions.length > before;
    await runtime.stopSession(main.id);
  }
  await runtime.close();

  const custom = join(config.dataDir, "restored-main");
  await cp(new URL("../src/harness/main/", import.meta.url), custom, { recursive: true });
  const marker = `HARNESS_RESTORED_${Date.now()}`;
  await appendFile(join(custom, "instructions.md"), `\n当用户只发送 HARNESS_RESTORE_PROBE 时，仅回复 ${marker}。\n`);
  const settings = await loadSettings(config);
  settings.roles.main.harness = "./restored-main";
  await writeFile(config.settingsFile, JSON.stringify(settings, null, 2));
  runtime = new Runtime(config, store, factory());
  const beforeRestoreActions = actions.length;
  // Routes capture the prior Runtime; the restored check intentionally targets
  // the same saved session through the newly loaded Runtime.
  await runtime.send(main.id, "HARNESS_RESTORE_PROBE");
  await wait(() => !runtime.snapshot().busySessionIds.includes(main.id), "Restored Harness model response");
  expect(store.messages(main.id).at(-1)?.content.trim()).toBe(marker);
  expect(actions.slice(beforeRestoreActions).filter(action => ["bash", "write", "edit"].includes(String(action.toolName)))).toEqual([]);
  evidence.restoreActions = actions.slice(beforeRestoreActions);
  evidence.restoredHarnessPath = custom;
  evidence.restoredHarnessMarker = marker;
  evidence.restoreRetest = existing ? "passed" : undefined;
  evidence.status = "passed";
  console.log(`Passed: ${join(folder, "evidence.json")}`);
} catch (error) {
  evidence.status = "failed";
  evidence.error = profile.redact(String(error));
  console.error(evidence.error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await runtime.close();
  await app.close();
  if (recheckProcess?.pid && recheckProcess.exitCode === null) {
    try { process.kill(-recheckProcess.pid, "SIGTERM"); } catch { /* Already exited. */ }
  }
  const cleaned: number[] = [];
  // Acceptance Workers may have started their own temporary test processes.
  // Only processes whose cwd is inside this isolated run belong to this check.
  for (const pid of await readdir("/proc")) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    try {
      const cwd = await readlink(`/proc/${pid}/cwd`);
      if (cwd.startsWith(folder + "/")) {
        process.kill(Number(pid), "SIGTERM");
        cleaned.push(Number(pid));
      }
    } catch { /* The process may already have exited. */ }
  }
  evidence.cleanedTemporaryProcesses = cleaned;
  await save();
  store.close();
}
