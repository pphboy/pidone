import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";
import { buildFixtureServer as buildServer, attachFixtureRuntime } from "../tests/project-server.js";
import { loadSettings, serverConfig } from "../src/server/config.js";
import { defaultContext } from "../src/shared/model-settings.js";
import type { ModelConfiguration, StoredModel } from "../src/server/model-settings.js";
import { freePort } from "../src/server/preview.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { credentialFilter } from "../src/server/model-credentials.js";
import { exportTasks } from "../src/server/task-export.js";
import type { Goal, Task, TaskStatus } from "../src/shared/contracts.js";
import { prepareDemo } from "./prepare-demo.js";
import { exec } from "./validation-process.js";

const incidentId = "T-667f0a0e6ed5";
const [caseName, variant, outputPath, sourceDataPath, releasePath, referencePath] = process.argv.slice(2);
if ((caseName !== "incident" && caseName !== "short") ||
    (variant !== "baseline" && variant !== "candidate") || !outputPath || !sourceDataPath || !releasePath)
  throw new Error("Usage: pnpm exec tsx scripts/verify-worker-handoff.ts <incident|short> <baseline|candidate> <fresh-output-dir> <incident-data-dir> <baseline-release> [reference-run]");

initializeAgentProcessEnvironment();
const workspace = fileURLToPath(new URL("..", import.meta.url));
const sourceData = resolve(sourceDataPath);
const reference = referencePath ? resolve(referencePath) : undefined;
const output = resolve(outputPath);
const release = resolve(releasePath);
await mkdir(output, { mode: 0o700 });
const project = join(output, "project");
const config = serverConfig(project, join(output, "data"), await freePort());
const userModels = config.globalModelSettingsFile;
const userSkills = reference ? join(reference, "global-skills") : config.globalSkillsDir!;
config.globalModelSettingsFile = join(output, "models", "settings.sqlite");
config.globalMemoryFile = join(output, "memory", "memory.sqlite");
config.globalSkillsDir = join(output, "global-skills");
config.piDir = join(output, "pi");
const candidate = join(workspace, "dist");
const baseline = join(release, "dist");
const bundle = variant === "candidate" ? candidate : baseline;
const digest = async (path: string) => createHash("sha256").update(await readFile(path)).digest("hex");
const serverHash = await digest(join(bundle, "server", "cli.js"));
if (serverHash !== await digest(join(baseline, "server", "cli.js")))
  throw new Error("The candidate Runtime must match the deployed baseline.");

function recordedModel(db: Database.Database, role: "main" | "taskLead" | "worker", taskId?: string) {
  const row = db.prepare("SELECT model FROM executions WHERE role=? AND (? IS NULL OR taskId=?) ORDER BY createdAt LIMIT 1")
    .get(role, taskId ?? null, taskId ?? null) as { model: string } | undefined;
  const match = /^pidone-(MC-[^/]+)\//.exec(row?.model ?? "");
  if (!match?.[1]) throw new Error("The original managed model connection is missing for " + role);
  return match[1];
}

const incidentDb = new Database(join(sourceData, "pidone.sqlite"), { readonly: true, fileMustExist: true });
let incident: Pick<Task, "title" | "confirmedGoal" | "baseSha" | "originMainSessionId"> & { criteria: string; prototypes: string };
let modelIds: Pick<ModelConfiguration["roles"], "taskLead" | "worker">;
try {
  incident = incidentDb.prepare("SELECT title, confirmedGoal, baseSha, originMainSessionId, criteria, prototypes FROM tasks WHERE id=?").get(incidentId) as typeof incident;
  if (!incident?.baseSha) throw new Error("The incident baseline commit is missing.");
  modelIds = { taskLead: recordedModel(incidentDb, "taskLead", incidentId), worker: recordedModel(incidentDb, "worker", incidentId) };
} finally { incidentDb.close(); }

let referenceMain: string | undefined;
if (reference) {
  const referenceDb = new Database(join(reference, "data", "pidone.sqlite"), { readonly: true, fileMustExist: true });
  try {
    referenceMain = recordedModel(referenceDb, "main");
    if (recordedModel(referenceDb, "taskLead") !== modelIds.taskLead ||
        recordedModel(referenceDb, "worker") !== modelIds.worker)
      throw new Error("The reference run used different TaskLead or Worker connections.");
  } finally { referenceDb.close(); }
}

const library = new Database(userModels, { readonly: true, fileMustExist: true });
let models: Omit<ModelConfiguration, "revision">;
try {
  const row = library.prepare("SELECT value FROM settings WHERE id=1").get() as { value: string };
  const source = JSON.parse(row.value) as Omit<ModelConfiguration, "revision">;
  const main = referenceMain ?? source.roles.main ?? source.defaultModelId;
  const selected = new Set([main, ...Object.values(modelIds)]);
  const connections: StoredModel[] = source.models.filter(model => selected.has(model.id));
  if (connections.length !== selected.size) throw new Error("A required saved connection is unavailable.");
  models = { context: source.context ?? defaultContext, models: connections, defaultModelId: main, roles: { main, ...modelIds } };
} finally { library.close(); }
await mkdir(dirname(config.globalModelSettingsFile), { mode: 0o700 });
await writeFile(config.globalModelSettingsFile, "", { mode: 0o600, flag: "wx" });
const isolatedModels = new Database(config.globalModelSettingsFile);
try {
  isolatedModels.exec("CREATE TABLE settings (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL)");
  isolatedModels.prepare("INSERT INTO settings VALUES (1, 0, ?)").run(JSON.stringify(models));
} finally { isolatedModels.close(); }

const settings = await loadSettings(config);
const inputs = reference ? join(reference, "data") : sourceData;
const sourceSettings = JSON.parse(await readFile(join(inputs, "config.json"), "utf8")) as typeof settings;
settings.roles.main.thinkingLevel = sourceSettings.roles.main.thinkingLevel ?? settings.roles.main.thinkingLevel;
settings.roles.taskLead.thinkingLevel = sourceSettings.roles.taskLead.thinkingLevel ?? settings.roles.taskLead.thinkingLevel;
for (const [role, directory] of [["main", "main"], ["taskLead", "task-lead"], ["worker", "worker"]] as const) {
  settings.roles[role]!.harness = join(bundle, "harness", directory);
}
await writeFile(config.settingsFile, JSON.stringify(settings));
const selections = join(inputs, "agent-resources", "skill-selections.json");
const selection = JSON.parse(await readFile(selections, "utf8")) as { selections: Record<string, unknown> };
await mkdir(join(config.dataDir, "agent-resources"));
await cp(selections, join(config.dataDir, "agent-resources", "skill-selections.json"));
for (const id of Object.keys(selection.selections)) {
  if (!/^S-[a-f0-9]+$/.test(id)) throw new Error("Unexpected skill ID in the project selection.");
  await cp(join(userSkills, "skills", id), join(config.globalSkillsDir, "skills", id), { recursive: true });
}

const shortGoal: Goal = {
  title: "修复计数器单步加一",
  goal: "修复 counter.mjs 的 nextCount，使计数器每次点击只加一。安排产品修复和依赖该修复的测试分工。请以浏览器实测验收，沿用现有页面和端口环境变量。",
  criteria: ["修复只涉及必要的计数逻辑，node smoke.mjs 通过。", "为修复后的计数逻辑独立补充回归测试。", "在正式交付版本上通过测试，并用独立浏览器确认实际按钮将计数从 0 变为 1。"],
};
if (caseName === "incident") {
  if (!/^[a-f0-9]{40}$/.test(incident.baseSha!)) throw new Error("Invalid incident commit.");
  await exec("git", ["clone", "--no-checkout", "--no-local", dirname(sourceData), project]);
  await exec("git", ["switch", "-C", "main", incident.baseSha!], { cwd: project });
  await exec("git", ["remote", "remove", "origin"], { cwd: project });
} else {
  await prepareDemo(project);
  const files = {
    "counter.mjs": "export const nextCount = count => count + 2;\n",
    "smoke.mjs": "import assert from 'node:assert/strict';\nimport { nextCount } from './counter.mjs';\nassert.equal(nextCount(0), 1);\nconsole.log('counter: +1');\n",
    "server.mjs": `import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const html = [
  "<!doctype html><meta charset='utf-8'><title>Handoff Demo</title>",
  "<h1>Handoff Demo</h1><button>增加</button><output>0</output>",
  "<script type='module'>",
  "import { nextCount } from '/counter.mjs';",
  "let count = 0;",
  "document.querySelector('button').onclick = () => {",
  "  count = nextCount(count);",
  "  document.querySelector('output').textContent = String(count);",
  "};",
  "</script>",
].join("\\n");

createServer(async (req, res) => {
  if (req.url === "/counter.mjs") {
    res.setHeader("content-type", "text/javascript");
    res.end(await readFile(new URL("./counter.mjs", import.meta.url)));
    return;
  }
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.end(html);
}).listen(Number(process.env.PORT || 3000), process.env.HOST || "127.0.0.1");
`,
  };
  await Promise.all(Object.entries(files).map(([name, contents]) => writeFile(join(project, name), contents)));
  await exec("git", ["add", "."], { cwd: project });
  await exec("git", ["-c", "user.name=PiDone Validation", "-c", "user.email=validation@localhost",
    "commit", "--no-gpg-sign", "-m", "Seed the counter handoff case"], { cwd: project });
}

const evidence = {
  caseName, variant, serverHash, reference,
  startingTree: (await exec("git", ["rev-parse", "HEAD^{tree}"], { cwd: project })).stdout.trim(),
  models: Object.fromEntries(Object.entries(models.roles).map(([role,id]) =>
    [role, models.models.find(model => model.id === id)?.modelId])),
  roleThinking: { main: settings.roles.main.thinkingLevel, taskLead: settings.roles.taskLead.thinkingLevel },
  harness: await Promise.all(["task-lead", "worker"].map(async role => [role, await digest(join(bundle, "harness", role, "instructions.md"))])),
  taskId: null as string | null, state: "preparing" as string, detail: "" as string,
};
const { redact } = credentialFilter(models.models.map(model => model.apiKey));
const save = () => writeFile(join(output, "evidence.json"),
  JSON.stringify(evidence, (_, value) => typeof value === "string" ? redact(value) : value, 2) + "\n");
await save();
const store = new Store(join(config.dataDir, "pidone.sqlite"));
const runtime = new Runtime(config, store);
const app = await buildServer(config, store, { logger: false, snapshot: () => runtime.snapshot() });
attachFixtureRuntime(app, runtime);
const stop = new AbortController();
const interrupt = () => stop.abort();
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);
try {
  await app.listen({ host: config.host, port: config.port });
  const main = store.sessions()[0]!;
  let goal = shortGoal;
  if (caseName === "incident") {
    const prototypes = JSON.parse(incident.prototypes) as NonNullable<Task["prototypes"]>;
    const refs = [];
    for (const original of prototypes) {
      const path = "sessions/" + main.id + "/attachments/" + basename(original.path) + "/";
      await cp(join(sourceData, original.path), join(config.dataDir, path), { recursive: true });
      refs.push({ ...original, path });
    }
    goal = { title: incident.title, goal: incident.confirmedGoal, criteria: JSON.parse(incident.criteria), prototypes: refs };
  }
  const { questionId } = runtime.reviewTaskScope(main.id, goal.goal);
  store.answerQuestion(main.id, questionId, "按此范围拟提案");
  const plan = await runtime.prepareTaskPlan(main.id, questionId, "test-task");
  if (caseName === "incident") {
    await cp(join(sourceData, "sessions", incident.originMainSessionId, "proposal-reviews", "P-" + incidentId.slice(2)),
      plan.writeDirectory, { recursive: true });
  } else {
    const artifacts = {
      ".openspec.yaml": "schema: spec-driven\nskip_specs: true\n",
      "proposal.md": "# Proposal\n\n修复计数器单步加一。\n",
      "design.md": "# Design\n\n产品代码和验证由上下游分工交接。正式交付验证实际浏览器按钮和最终代码。\n",
      "tasks.md": "# Tasks\n\n- [ ] 1. 修复 counter.mjs 并通过现有 node smoke.mjs，交回供测试分工使用的实现。\n- [ ] 2. 基于修复后产物独立补齐 Node 回归测试并运行。\n- [ ] 3. 正式验证、整合，实际运行 server.mjs 并在浏览器验证增加按钮由 0 变成 1。\n",
    };
    await Promise.all(Object.entries(artifacts).map(([file, contents]) => writeFile(join(plan.writeDirectory, file), contents)));
  }
  const proposal = await runtime.publishTaskProposal(main.id, goal, questionId, plan.changeName);
  const started = await runtime.confirm(main.id, proposal.proposalId);
  if (!("id" in started)) throw new Error("The reviewed Task was not accepted.");
  const taskId = started.id;
  evidence.taskId = taskId;
  evidence.state = "running";
  await save();
  console.log(caseName, variant, taskId);
  let prior: TaskStatus | undefined;
  const deadline = Date.now() + (caseName === "incident" ? 120 : 25) * 60_000;
  while (Date.now() < deadline && !stop.signal.aborted) {
    const task = store.task(taskId);
    if (task.status !== prior) { prior = task.status; console.log(caseName, variant, task.status); }
    if (task.status === "completed") break;
    if (task.status === "failed" || task.status === "paused") break;
    if (store.sessions().some(s => s.taskId === task.id && s.pendingQuestionId)) {
      evidence.detail = "Task requested a decision during the autonomous run.";
      break;
    }
    await delay(1_000);
  }
  const task = store.task(taskId);
  if (task.status === "completed" || task.status === "failed" || task.status === "paused") {
    evidence.state = task.status;
    evidence.detail ||= task.pauseReason ?? "";
  } else if (stop.signal.aborted) {
    evidence.state = "interrupted";
    evidence.detail ||= "Interrupted";
  } else if (evidence.detail) {
    evidence.state = "decision-needed";
  } else {
    evidence.state = "measurement-window-ended";
    evidence.detail = "Measurement window ended.";
  }
  await pipeline(exportTasks(runtime, [task.id]), createWriteStream(join(output, "task.zip"), { mode: 0o600, flags: "wx" }));
} catch (error) {
  evidence.state = "error";
  evidence.detail = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await save();
  try { await runtime.close(); } finally {
    await app.close();
    store.close();
    await rm(config.globalModelSettingsFile, { force: true });
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
  console.log(caseName, variant, evidence.state, output);
}
