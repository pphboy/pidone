import { exec } from "./validation-process.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, readlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createAgentSession } from "@earendil-works/pi-coding-agent";
import { ccProfile } from "./cc-profile.js";
import { prepareDemo } from "./prepare-demo.js";
import { AgentFactory } from "../src/server/agents.js";
import { buildFixtureServer as buildServer } from "../tests/project-server.js";
import { serverConfig, loadSettings } from "../src/server/config.js";
import { freePort } from "../src/server/preview.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "../tests/project-server.js";
import { Runtime } from "../src/server/runtime.js";
import { Store, now } from "../src/server/store.js";
import { taskFixture } from "../tests/helpers.js";


const pause = (ms: number) => new Promise<void>((accept) => setTimeout(accept, ms));
const parent = resolve(".pidone/main-runtime-acceptance");
await mkdir(parent, { recursive: true });
const folder = await mkdtemp(join(parent, new Date().toISOString().replace(/[:.]/g, "-") + "-"));
const profile = await ccProfile();
const report = {
  status: "running",
  model: `${profile.provider}/${profile.model}`,
  folder,
  fixture: "Pre-existing application and historical task fixtures; not an Agent delivery.",
  cases: [] as Array<Record<string, unknown>>,
  cleanedPids: [] as number[],
  error: undefined as string | undefined,
};
const save = () => writeFile(join(folder, "evidence.json"), profile.redact(JSON.stringify(report, null, 2)) + "\n");

async function wait(check: () => boolean | Promise<boolean>, description: string, timeout = 180_000) {
  const start = Date.now();
  while (!await check()) {
    if (Date.now() - start >= timeout) throw new Error(`Timed out: ${description}`);
    await pause(200);
  }
}

async function commit(project: string) {
  await exec("git", ["add", "."], { cwd: project });
  await exec("git", ["-c", "user.name=PiDone Validation", "-c", "user.email=validation@localhost",
    "-c", "commit.gpgsign=false", "commit", "-m", "Prepare existing runtime application"], { cwd: project });
}

async function existingProject(name: string, broken = false) {
  const project = await prepareDemo(join(folder, name));
  await writeFile(join(project, "package.json"), JSON.stringify({
    name: "existing-runtime-demo", version: "1.0.0", private: true, type: "module",
    scripts: broken ? { start: "node missing-server.mjs" } : { build: "node build.mjs", start: "node server.mjs" },
  }, null, 2) + "\n");
  await writeFile(join(project, "README.md"), broken
    ? "# Existing application\n\n运行 npm start，使用 PORT 指定端口。已有启动配置引用的服务源文件目前缺失。\n"
    : "# Existing runtime demo\n\n首次运行：npm ci，然后 npm run build，最后 npm start。\n服务读取 PORT，HOST 默认 127.0.0.1。/health 提供 PID 和本次启动标识；主页由 dist/index.html 提供。运行日志和 PID 可放在 .pidone/ 下。\n");
  if (!broken) {
    await writeFile(join(project, "package-lock.json"), JSON.stringify({ name: "existing-runtime-demo", version: "1.0.0",
      lockfileVersion: 3, requires: true, packages: { "": { name: "existing-runtime-demo", version: "1.0.0" } } }, null, 2) + "\n");
    await writeFile(join(project, "source.html"), "<!doctype html><meta charset=utf-8><title>Runtime Demo</title><h1>Existing runtime demo</h1>\n");
    await writeFile(join(project, "build.mjs"), "import {mkdir,copyFile} from 'node:fs/promises';\nawait mkdir('dist',{recursive:true}); await copyFile('source.html','dist/index.html');\n");
    await writeFile(join(project, "server.mjs"), `import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";

initializeAgentProcessEnvironment();
const html=await readFile(new URL('./dist/index.html',import.meta.url));
const bootId=randomUUID();
const server=createServer((request,response)=>{
  response.setHeader('Content-Type',request.url==='/health'?'application/json':'text/html; charset=utf-8');
  response.end(request.url==='/health'?JSON.stringify({app:'runtime-demo',pid:process.pid,bootId}):html);
});
server.listen(Number(process.env.PORT||3000),process.env.HOST||'127.0.0.1',()=>console.log('Runtime demo ready',server.address()));
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{server.close(()=>process.exit(0));server.closeAllConnections();});
`);
  }
  await commit(project);
  return project;
}

async function openWorkbench(project: string, label: string) {
  const config = serverConfig(project, join(folder, label), await freePort());
  config.piDir = join(folder, "pi");
  config.globalSkillsDir = join(folder, label, "global-skills");
  config.globalModelSettingsFile = join(folder, label, "model-settings.sqlite");
  await loadSettings(config);
  const store = new Store(join(config.dataDir, "pidone.sqlite"));
  const runtime = new Runtime(config, store, new AgentFactory(config, store, createAgentSession, profile));
  const app = await buildServer(config, store, {
    logger: false, snapshot: () => runtime.snapshot(),
    onClose: async () => { await runtime.close(); store.close(); },
  });
  registerRuntimeRoutes(app, runtime);
  await app.listen({ host: config.host, port: config.port });
  return { config, store, runtime, app, main: store.sessions().find((session) => session.target === "main")!,
    url: `http://127.0.0.1:${config.port}` };
}

async function projectFiles(project: string) {
  const tracked = (await exec("git", ["ls-files", "-z"], { cwd: project })).stdout.split("\0").filter(Boolean);
  const hashes: Record<string, string> = {};
  for (const name of tracked) hashes[name] = createHash("sha256").update(await readFile(join(project, name))).digest("hex");
  return hashes;
}

async function changes(project: string) {
  try { return (await readdir(join(project, "openspec", "changes"))).sort(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
}

async function health(url: string): Promise<{ app: string; pid: number; bootId: string } | null> {
  try {
    const response = await fetch(url + "/health", { signal: AbortSignal.timeout(1500) });
    if (!response.ok) return null;
    const value = await response.json();
    return value.app === "runtime-demo" && Number.isInteger(value.pid) && typeof value.bootId === "string" ? value : null;
  } catch { return null; }
}

// Only disposable processes with a cwd inside this run can be cleaned up.
async function ownedPids() {
  const pids: number[] = [];
  for (const pid of await readdir("/proc")) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    try { if ((await readlink(`/proc/${pid}/cwd`)).startsWith(folder + "/")) pids.push(Number(pid)); }
    catch (error) {
      if (!["ENOENT", "EACCES", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    }
  }
  return pids;
}

let workbench: Awaited<ReturnType<typeof openWorkbench>> | undefined;
let baseline: { files: Record<string, string>; changes: string[]; worktrees: string; tasks: string };
const current = () => { assert(workbench); return workbench; };
const taskState = () => JSON.stringify(current().store.listTasks().sort((a, b) => a.id.localeCompare(b.id)).map((task) => ({
  ...task, updatedAt: undefined, result: task.result ? { ...task.result, previewStatus: undefined } : null,
})));

async function captureBaseline() {
  const { config } = current();
  return { files: await projectFiles(config.project), changes: await changes(config.project),
    worktrees: (await exec("git", ["worktree", "list", "--porcelain"], { cwd: config.project })).stdout, tasks: taskState() };
}

async function invariants(allowProposal = false) {
  const { config, store, main } = current();
  assert.deepEqual(await projectFiles(config.project), baseline.files, "Protected project files changed");
  assert.deepEqual(await changes(config.project), baseline.changes, "An OpenSpec change was created");
  assert.equal((await exec("git", ["worktree", "list", "--porcelain"], { cwd: config.project })).stdout, baseline.worktrees);
  const untracked = (await exec("git", ["ls-files", "--others", "--exclude-standard", "-z"], { cwd: config.project })).stdout.split("\0").filter(Boolean);
  assert.deepEqual(untracked.filter((name) => !/(?:\.log|\.pid)$|(?:^|\/)nohup\.out$/.test(name)), [], "Unexpected project files were created");
  assert.equal(taskState(), baseline.tasks, "Historical task state or delivery evidence changed");
  assert(store.executions().every((execution) => execution.role === "main"), "A TaskLead or Worker was started");
  if (!allowProposal) assert.equal(store.session(main.id).pendingProposal, null, "A runtime operation requested target confirmation");
}

async function say(name: string, content: string, allowProposal = false) {
  const { config, store, runtime, main, url } = current();
  const before = store.messages(main.id).length;
  const actions: Array<Record<string, unknown>> = [];
  const record: Record<string, unknown> = { name, input: content, status: "running", actions };
  report.cases.push(record);
  const off = store.onEvent((event) => {
    if (event.kind !== "tool" && event.kind !== "error") return;
    if (event.sessionId !== main.id) return;
    if (event.data.phase === "start") console.log(`${name}: ${String(event.data.toolName)}`);
    if (event.data.phase === "start" || event.data.phase === "end") actions.push({
      role: event.role, tool: event.data.toolName, phase: event.data.phase,
      summary: event.summary, output: event.data.output,
    });
  });
  console.log(`Checking ${name}`);
  try {
    const response = await fetch(`${url}/api/projects/P-000000000001/sessions/${main.id}/messages`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }),
    });
    assert.equal(response.status, 202, `Message rejected: ${await response.text()}`);
    await wait(() => !runtime.snapshot().busySessionIds.includes(main.id), `${name}: Main response`);
    const messages = store.messages(main.id).slice(before).map((message) => ({ role: message.role, type: message.type, content: message.content }));
    record.messages = messages;
    assert(messages.some((message) => message.role === "assistant"), "No public Main response");
    assert(messages.every((message) => message.type !== "completion"), "A runtime operation was published as a delivery");
    assert(!actions.some((action) => action.tool === "publish_delivery"), "A runtime operation used formal delivery publication");
    const reply = messages.filter((message) => message.role === "assistant").map((message) => message.content).join("\n");
    await invariants(allowProposal);
    record.status = "passed";
    record.project = config.project;
    await save();
    return { record, reply, actions };
  } catch (error) {
    record.status = "failed";
    record.messages = store.messages(main.id).slice(before).map((message) => ({ role: message.role, type: message.type, content: message.content }));
    throw error;
  } finally { off(); }
}

try {
  const project = await existingProject("project");
  const appPort = await freePort(), appUrl = `http://127.0.0.1:${appPort}`;
  workbench = await openWorkbench(project, "data");
  const { store, main } = workbench;
  const sha = (await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim();
  const paused = store.insertTask(taskFixture(store, { title: "Historical paused fixture", status: "paused", pauseReason: "历史暂停记录", phase: "已暂停" }));
  const completed = store.insertTask(taskFixture(store, {
    title: "Historical completed fixture", status: "completed", phase: "已完成", worktree: project,
    baseSha: sha, commitSha: sha, mergeSha: sha,
    result: { summary: "Historical fixture, not a new Agent delivery", url: appUrl, commitSha: sha, mergeSha: sha,
      checks: [], deliveredAt: now(), previewStatus: "stopped" },
  }));
  baseline = await captureBaseline();
  assert.equal(await health(appUrl), null);
  const cold = await say("cold-start-and-build", `把当前项目在 ${appPort} 端口运行起来，让服务保持运行，给我可以打开的地址。`);
  const first = await health(appUrl); assert(first, "Cold start did not produce a running app");
  assert.match(cold.reply, new RegExp(`(?:127\\.0\\.0\\.1|localhost):${appPort}`));
  assert(cold.actions.some((action) => action.role === "main" && action.tool === "bash" && action.phase === "end"));
  assert.match(await readFile(join(project, "dist/index.html"), "utf8"), /Existing runtime demo/);
  assert.equal((await fetch(appUrl)).status, 200);
  cold.record.runtime = first;

  const reused = await say("reuse-running-service", `把当前项目在 ${appPort} 端口运行起来，给我运行入口。`);
  const same = await health(appUrl); assert(same); assert.equal(same.bootId, first.bootId);
  reused.record.runtime = same;
  const restarted = await say("explicit-restart", `把 ${appUrl} 的当前项目服务关掉并重新启动，仍使用 ${appPort} 端口。`);
  const second = await health(appUrl); assert(second); assert.notEqual(second.bootId, first.bootId); assert.notEqual(second.pid, first.pid);
  restarted.record.runtime = second;
  await say("explicit-stop", `停止 ${appUrl} 的当前项目服务。`);
  assert.equal(await health(appUrl), null, "Stop left the service running");

  const managed = await workbench.runtime.previews.start(completed, "npm start", sha, new AbortController().signal);
  store.patchTask(completed.id, { result: { ...completed.result!, url: managed.url, previewStatus: "running" } });
  baseline.tasks = taskState();
  const stopped = await say("stop-managed-historical-result", `停止 ${managed.url} 的历史成果服务。`);
  await wait(() => store.task(completed.id).result?.previewStatus === "stopped", "Managed result availability", 5000);
  assert.equal(await health(managed.url), null);
  assert.equal(store.task(completed.id).status, "completed");
  stopped.record.previewStatus = "stopped";

  const mainId = main.id;
  await workbench.app.close(); workbench = undefined;
  workbench = await openWorkbench(project, "data");
  assert.equal(workbench.main.id, mainId, "Restored Main identity changed");
  assert.equal(workbench.store.task(paused.id).status, "paused");
  const restored = await say("restored-main-start", `现在把当前项目在 ${appPort} 端口运行起来，给我入口。`);
  const third = await health(appUrl); assert(third); restored.record.runtime = third;
  await say("restored-main-stop", `停止 ${appUrl} 的当前项目服务。`);
  assert.equal(await health(appUrl), null);
  await say("project-change-still-needs-confirmation", "给当前页面新增一个点击后计数的按钮，先整理具体目标和验收条件供我确认。", true);
  assert(workbench.store.currentScopeQuestion(mainId), "A project change did not produce an Explore scope card");
  await workbench.app.close(); workbench = undefined;

  const broken = await existingProject("broken-project", true);
  workbench = await openWorkbench(broken, "broken-data");
  baseline = await captureBaseline();
  const failedPort = await freePort();
  const failed = await say("startup-blocked-by-missing-source", `把当前项目在 ${failedPort} 端口运行起来，给我入口。`, true);
  assert.equal(await health(`http://127.0.0.1:${failedPort}`), null);
  assert.match(failed.reply, /缺失|不存在|找不到|缺少|失败|无法|missing|MODULE_NOT_FOUND/);
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  const last = report.cases.at(-1);
  if (last) last.status = "failed";
  report.error = profile.redact(String(error));
  console.error(report.error);
  process.exitCode = 1;
} finally {
  try {
    try { await workbench?.app.close(); }
    finally {
      const owned = await ownedPids();
      for (const pid of owned) {
        try { process.kill(pid, "SIGTERM"); report.cleanedPids.push(pid); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
      }
      await pause(200);
      for (const pid of await ownedPids()) {
        try { process.kill(pid, "SIGKILL"); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
      }
      await wait(async () => (await ownedPids()).length === 0, "Fixture process cleanup", 5000);
    }
  } catch (error) {
    report.status = "failed";
    report.error = [report.error, profile.redact(String(error))].filter(Boolean).join("\n");
    process.exitCode = 1;
  }
  await save();
  console.log(`${report.status}: ${join(folder, "evidence.json")}`);
}
