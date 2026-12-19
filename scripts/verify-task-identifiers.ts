// Real Main proposal samples in a disposable project. Never export raw events or credentials.
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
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
const report: Record<string, unknown> = { status: "failed", node: process.version, kind: "real Main and Pi SDK; proposal only", cases: [] };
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
  report.model = /^[a-z0-9][a-z0-9_.:-]{0,127}$/i.test(selected.modelId) ? selected.modelId : "[custom model omitted]";
  report.protocol = selected.protocol;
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
  const digestPaths = ["src/server/runtime.ts", "src/server/agents.ts", "src/harness/main/instructions.md", "src/harness/main/skills/openspec-propose/SKILL.md", "scripts/verify-task-identifiers.ts"];
  report.sha256 = Object.fromEntries(await Promise.all(digestPaths.map(async path => [path, createHash("sha256").update(await readFile(path)).digest("hex")])));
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
    const events: Array<{ tool: string; phase: string; summary: string; output?: string }> = [];
    const off = currentStore.onEvent(event => {
      if (event.sessionId !== session.id || !["tool", "error"].includes(event.kind)) return;
      events.push({ tool: String(event.data.toolName), phase: String(event.data.phase), summary: event.summary, output: typeof event.data.output === "string" ? event.data.output : undefined });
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
      if (!proposal?.review) {
        cases.push({ scenario: index ? "fix" : "add", status: "proposal-not-published", publicToolNames: events.filter(e => e.phase === "start").map(e => e.tool), errors: events.filter(e => e.phase === "end" && e.summary.includes("失败")).map(e => e.tool) });
        throw Error("Main did not publish reviewed proposal");
      }
      const prep = events.find(e => e.tool === "prepare_task_plan" && e.phase === "start");
      const prepEnd = events.find(e => e.tool === "prepare_task_plan" && e.phase === "end");
      const publish = events.find(e => e.tool === "propose_task" && e.phase === "start");
      assert(prep && prepEnd && publish);
      const args = JSON.parse(prep.summary.slice(prep.summary.indexOf("{") ));
      const pubArgs = JSON.parse(publish.summary.slice(publish.summary.indexOf("{")));
      assert.match(args.actionSlug, /^[a-z]+(?:-[a-z0-9]+)+$/);
      assert(args.actionSlug.length <= 48);
      assert.match(proposal.review.changeName, new RegExp(`^${args.actionSlug}-[0-9a-f]{8}$`));
      assert.equal(pubArgs.changeName, proposal.review.changeName);
      assert(prepEnd.output?.includes(proposal.review.changeName));
      assert.equal(currentStore.listTasks().length, 0);
      assert(proposal.prototypes?.some(item => item.path === prepared.prototype.path), "Selected prototype missing from proposal");
      const titleRows = currentStore.raw.prepare("SELECT count(*) AS n FROM project_model_usage WHERE entryId LIKE 'title-%'").get() as { n: number };
      cases.push({ scenario: index ? "fix" : "add", title: proposal.title, actionSlug: args.actionSlug, toolReturnedChangeName: proposal.review.changeName, publishedChangeName: pubArgs.changeName, scopeConfirmed: true, noTaskCreated: true, proposalFiles: proposal.review.files.map(f => f.path), selectedPrototypeCount: proposal.prototypes?.length ?? 0, chatTitleUsageRowsCumulative: titleRows.n, publicToolNames: events.filter(e => e.phase === "start").map(e => e.tool) });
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
}
