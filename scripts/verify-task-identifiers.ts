// Real Main proposal samples in a disposable project. Never export raw events or credentials.
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { homedir } from "node:os";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createAgentSession } from "@earendil-works/pi-coding-agent";
import { prepareDemo } from "./prepare-demo.js";
import { serverConfig, loadSettings } from "../src/server/config.js";
import { AgentFactory } from "../src/server/agents.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { ModelSettingsStore, type ModelConfiguration } from "../src/server/model-settings.js";
import { freePort } from "../src/server/preview.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";
import { credentialFilter } from "../src/server/model-credentials.js";

initializeAgentProcessEnvironment();
const parent = resolve(".pidone/task-identifiers-acceptance");
await mkdir(parent, { recursive: true });
const folder = await mkdtemp(join(parent, "run-"));
const report: Record<string, unknown> = { status: "failed", kind: "real Main and Pi SDK; proposal only", cases: [] };
let stage = "read saved connection";
let redact = credentialFilter([]).redact;
let store: Store | undefined;
let runtime: Runtime | undefined;
try {
  const library = new Database(join(homedir(), ".pidone", "model-settings.sqlite"), { readonly: true, fileMustExist: true });
  let selected: ModelConfiguration["models"][number];
  try {
    const row = library.prepare("SELECT value FROM settings WHERE id=1").get() as { value: string } | undefined;
    if (!row) throw Error("No saved model configuration");
    const config = JSON.parse(row.value) as ModelConfiguration;
    const id = process.env.PIDONE_TEST_MODEL_ID?.trim() || config.roles.main || config.defaultModelId;
    const model = config.models.find(item => item.id === id);
    if (!model) throw Error("No saved Main connection");
    selected = model;
  } finally { library.close(); }
  redact = credentialFilter([selected.apiKey, selected.baseUrl, new URL(selected.baseUrl).origin]).redact;
  stage = "prepare isolated project";
  const project = await prepareDemo(join(folder, "project"));
  const config = serverConfig(project, join(folder, "data"), await freePort());
  config.piDir = join(folder, "pi");
  config.globalSkillsDir = join(folder, "skills");
  config.globalMemoryFile = join(folder, "memory.sqlite");
  config.globalModelSettingsFile = join(folder, "models.sqlite");
  const models = new ModelSettingsStore(config.globalModelSettingsFile);
  try { models.save({ expectedRevision: 0, protocol: selected.protocol, baseUrl: selected.baseUrl, modelId: selected.modelId, apiKey: selected.apiKey, contextWindow: selected.contextWindow }); }
  finally { models.close(); }
  await loadSettings(config);
  store = new Store(join(config.dataDir, "pidone.sqlite"));
  runtime = new Runtime(config, store, new AgentFactory(config, store, createAgentSession));
  const currentStore = store, currentRuntime = runtime;
  const cases = report.cases as Record<string, unknown>[];
  const prompts = [
    "请为一个任务看板新增按状态筛选卡片的功能：提供全部、进行中和已完成三个选项，切换时只显示对应任务。先整理范围供我确认，不要实现。",
    "请修复任务看板的状态筛选：当前从进行中切到已完成后仍显示旧卡片，应立即展示已完成任务。先整理范围供我确认，不要实现。",
  ];
  async function wait(check: () => boolean, label: string, timeout = 240_000) {
    const until = Date.now() + timeout;
    while (!check()) { if (Date.now() > until) throw Error(`timeout ${label}`); await delay(200); }
  }
  for (const [index, prompt] of prompts.entries()) {
    stage = `scenario ${index + 1} scope`;
    const session = index === 0 ? currentStore.sessions()[0]! : currentStore.createSession("Main · 新的讨论");
    const prepared = currentRuntime.prototypeFiles.prepare(session.id, "board-filter", "A · 状态筛选", [], new Set(), false);
    await writeFile(join(prepared.writeDirectory, "index.html"), '<!-- Prototype: A\nTask: 未关联\nChanges: 状态筛选\nScope: 看板\n-->\n<!doctype html><title>状态筛选</title><nav><button>全部</button><button>进行中</button><button>已完成</button></nav><main>任务卡片</main>');
    await writeFile(join(prepared.writeDirectory, "style.css"), "button { margin: .5rem; }\n");
    await currentStore.publishPreview(session.id, { title: "看板筛选方案", variants: [{ id: "a", label: "A · 状态筛选", prototype: prepared.prototype, format: "html" }] }, undefined, currentRuntime.prototypeFiles);
    const events: Array<{ tool: string; phase: string; activityId: unknown; summary: string; output?: string }> = [];
    const off = currentStore.onEvent(event => {
      if (event.sessionId !== session.id || event.kind !== "tool") return;
      const tool = String(event.data.toolName);
      if (!["prepare_task_plan", "propose_task"].includes(tool)) return;
      events.push({ tool, phase: String(event.data.phase), activityId: event.data.activityId, summary: event.summary, output: typeof event.data.output === "string" ? event.data.output : undefined });
    });
    try {
      await currentRuntime.send(session.id, `${prompt} 我选择刚才展示的 A · 状态筛选原型，请作为任务材料保留。`);
      await wait(() => !currentRuntime.snapshot().busySessionIds.includes(session.id), "scope response");
      const question = currentStore.currentScopeQuestion(session.id);
      assert(question && !question.confirmed, "Main did not publish scope");
      stage = `scenario ${index + 1} proposal`;
      await currentRuntime.answer(session.id, { questionId: question.id, optionIds: ["propose"], text: "" });
      await wait(() => !currentRuntime.snapshot().busySessionIds.includes(session.id), "proposal response");
      const proposal = currentStore.session(session.id).pendingProposal;
      const scenario = index ? "fix" : "add";
      if (!proposal?.review) {
        cases.push({ scenario, status: "proposal-not-published" });
        throw Error("Main did not publish reviewed proposal");
      }
      stage = `scenario ${index + 1} compare identity`;
      const prepEnd = events.findLast(e => e.tool === "prepare_task_plan" && e.phase === "end");
      const publishEnd = events.findLast(e => e.tool === "propose_task" && e.phase === "end");
      assert(prepEnd?.output && publishEnd?.output, "Missing successful tool result");
      const prep = events.find(e => e.tool === prepEnd.tool && e.phase === "start" && e.activityId === prepEnd.activityId);
      const publish = events.find(e => e.tool === publishEnd.tool && e.phase === "start" && e.activityId === publishEnd.activityId);
      assert(prep && publish, "Missing corresponding tool arguments");
      const { actionSlug } = JSON.parse(prep.summary.slice(prep.summary.indexOf("{")));
      const { changeName: toolReturnedChangeName } = JSON.parse(prepEnd.output);
      const { changeName: publishedChangeName } = JSON.parse(publish.summary.slice(publish.summary.indexOf("{")));
      assert(/^[a-z]+(?:-[a-z0-9]+)+$/.exec(actionSlug)?.[0] === actionSlug && actionSlug.length <= 32, "Invalid actionSlug");
      assert(new RegExp(`^${actionSlug}-[0-9a-f]{6}$`).exec(toolReturnedChangeName)?.[0] === toolReturnedChangeName, "Invalid returned Change Name");
      assert(toolReturnedChangeName === publishedChangeName, "Returned name differs from publication input");
      assert(toolReturnedChangeName === proposal.review.changeName, "Returned name differs from reviewed name");
      assert(JSON.parse(publishEnd.output).proposalId === proposal.id, "Reviewed proposal differs from publication result");
      assert.equal(currentStore.listTasks().length, 0);
      assert(proposal.prototypes?.some(item => item.path === prepared.prototype.path), "Selected prototype missing from proposal");
      cases.push({ scenario, status: "passed", actionSlug, toolReturnedChangeName, publishedChangeName });
      console.log(`Scenario ${index + 1} published`);
    } finally { off(); }
  }
  report.status = "passed";
} catch (error) {
  report.failedStage = stage;
  report.error = redact(String(error)).slice(0, 500);
  process.exitCode = 1;
} finally {
  try { await runtime?.close(); } finally { store?.close(); }
  await rm(join(folder, "project"), { recursive: true, force: true });
  await rm(join(folder, "data"), { recursive: true, force: true });
  await rm(join(folder, "pi"), { recursive: true, force: true });
  await rm(join(folder, "models.sqlite"), { force: true });
  await rm(join(folder, "models.sqlite-wal"), { force: true });
  await rm(join(folder, "models.sqlite-shm"), { force: true });
  await writeFile(join(folder, "evidence.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
  console.log(relative(process.cwd(), join(folder, "evidence.json")));
}
