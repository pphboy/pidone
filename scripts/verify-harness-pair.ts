import { cp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";
import type { ModelConfiguration } from "../src/server/model-settings.js";
import { freePort } from "../src/server/preview.js";
import { serverConfig } from "../src/server/config.js";
import { thinkingFixture } from "./harness-thinking-fixture.js";
import { prepareDemo } from "./prepare-demo.js";
import { exec } from "./validation-process.js";
import { assertPair, buildIdentity, runtimeDigest, harnessDigest, runtimeEntry, measure, type PromptMeasure } from "./harness-comparison.js";

const [mode, scenario, dir, oldTree, newTree, connectionId, first] = process.argv.slice(2);
if ((mode !== "roles" && mode !== "end-to-end") || (scenario !== "tooltip" && scenario !== "parallel" && scenario !== "thinking") ||
    !dir || !oldTree || !newTree || !connectionId || (first !== "baseline" && first !== "candidate"))
  throw Error("Expected <roles|end-to-end> <tooltip|parallel|thinking> <fresh-dir> <old-tree> <new-tree> <connection-id> <baseline|candidate>");
initializeAgentProcessEnvironment();
const output = resolve(dir);
await mkdir(output, { mode: 0o700 });
const source = await prepareDemo(join(output, "source"));
const parallel = scenario === "parallel";
const thinking = scenario === "thinking";
const goal = thinking ? thinkingFixture.goal : {
  title: "修复提示定位",
  goal: "本地独立演示页。点击 Works 显示提示，修复提示偏离按钮的问题。无外部依赖，使用 node test.mjs 验证，node server.mjs 启动。" +
    (parallel ? "修改前先独立保存旧版定位证据，并独立更新使用说明。实现须等基线；文档与基线之间无依赖。" : ""),
  criteria: [
    ...(parallel ? ["修改前读取 index.html 并在 baseline.txt 记录原来的定位方式与偏移值。", "在 usage.md 说明如何点击 Works 显示提示。"] : []),
    "仅修改 index.html 的定位样式，让提示以按钮容器为基准，左对齐并位于其下方。原定向测试 node test.mjs 通过。",
    "正式候选及整合后检查通过，整合后实际浏览器点击 #works 后 #tip 可见且文字为 Works help。",
  ],
};
const files = thinking ? thinkingFixture.files : {
  "index.html": '<!doctype html><meta charset="utf-8"><title>Works</title><style>#anchor{display:inline-block;position:relative;margin:80px}#tip{position:fixed;left:300px;top:12px;white-space:nowrap}</style><span id="anchor"><button id="works" onclick="document.getElementById(\'tip\').hidden=false">Works</button><span hidden id="tip">Works help</span></span>',
  "test.mjs": `import {readFileSync} from 'node:fs';import assert from 'node:assert/strict';
const css=readFileSync('index.html','utf8').replace(/\\s/g,'').match(/#tip\\{([^}]+)\\}/)[1];
for (const rule of ['position:absolute','left:0','top:100%']) assert(css.includes(rule),rule);console.log('position checked');`,
  "server.mjs": `import {createServer} from 'node:http';import {readFileSync} from 'node:fs';
createServer((req,res)=>{res.setHeader('content-type','text/html');res.end(readFileSync('index.html'))}).listen(+process.env.PORT,process.env.HOST);`,
};
for (const [name, body] of Object.entries(files)) await writeFile(join(source, name), body);
await exec("git", ["add", "."], { cwd: source });
await exec("git", ["-c", "user.name=Validation", "-c", "user.email=validation@localhost", "commit", "--no-gpg-sign", "-m", "Seed tooltip"], { cwd: source });
const baseSha = (await exec("git", ["rev-parse", "HEAD"], { cwd: source })).stdout.trim();
const saved = new Database(serverConfig(source, output, 0).globalModelSettingsFile, { readonly: true, fileMustExist: true });
const selected = (() => {
  try {
    const row = saved.prepare("SELECT value FROM settings WHERE id=1").get() as { value: string };
    return (JSON.parse(row.value) as ModelConfiguration).models.find(m => m.id === connectionId);
  } finally { saved.close(); }
})();
if (!selected) throw Error("Missing saved model");
const roles = { main: selected.id, taskLead: selected.id, worker: selected.id };
const baseline = await buildIdentity(resolve(oldTree)), candidate = await buildIdentity(resolve(newTree));
const fixed = { material: baseSha, model: selected.modelId, thinking: "low" as const };
const identities = {
  baseline: { ...baseline, ...fixed, runtime: mode === "roles" ? candidate.runtime : baseline.runtime },
  candidate: { ...candidate, ...fixed },
};
assertPair(mode, identities.baseline, identities.candidate);
const order = first === "candidate" ? ["candidate", "baseline"] as const : ["baseline", "candidate"] as const;
await writeFile(join(output, "pair.json"), JSON.stringify({ mode, scenario, order, identities }, null, 2));
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => stop.abort());
for (const variant of order) {
  if (stop.signal.aborted) break;
  const root = join(output, variant);
  const tree = resolve(variant === "candidate" ? newTree : oldTree);
  const runtimeRoot = mode === "roles" ? resolve(newTree) : tree;
  const identity = identities[variant];
  const project = join(root, "project");
  await mkdir(join(root, "dist/server"), { recursive: true });
  await cp(join(runtimeRoot, runtimeEntry), join(root, runtimeEntry));
  await cp(join(tree, "dist/harness"), join(root, "dist/harness"), { recursive: true });
  await symlink(resolve("node_modules"), join(root, "node_modules"), "junction");
  await writeFile(join(root, "package.json"), '{"type":"module"}');
  if (await runtimeDigest(root) !== identity.runtime || await harnessDigest(root) !== identity.harness)
    throw Error("Build changed during comparison");
  const api: typeof import("./comparison-runtime.js") = await import(pathToFileURL(join(root, runtimeEntry)).href);
  await exec("git", ["clone", "--no-local", source, project]);
  await exec("git", ["remote", "remove", "origin"], { cwd: project });
  const config = api.serverConfig(project, join(root, "data"), await freePort());
  config.globalMemoryFile = join(root, "memory.sqlite");
  config.globalSkillsDir = join(root, "skills");
  config.globalModelSettingsFile = join(root, "models.sqlite");
  config.piDir = join(root, "pi");
  const settings = await api.loadSettings(config);
  settings.roles.taskLead.thinkingLevel = fixed.thinking;
  await writeFile(config.settingsFile, JSON.stringify(settings));
  const store = new api.Store(join(config.dataDir, "pidone.sqlite"));
  const models = new Database(config.globalModelSettingsFile);
  try {
    models.exec("CREATE TABLE settings (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL)");
    models.prepare("INSERT INTO settings VALUES (1,0,?)").run(JSON.stringify({ roles, defaultModelId: selected.id, models: [selected] }));
  } finally { models.close(); }
  const factory = new api.AgentFactory(config, store);
  const create = factory.createActor.bind(factory);
  const inputs: PromptMeasure[] = [];
  factory.createActor = async input => {
    const actor = await create(input);
    if (input.role !== "main") {
      const run = actor.run;
      actor.run = (text, ...rest) => {
        const assignment = input.role === "worker" ? JSON.parse(text) : undefined;
        inputs.push({ id: actor.record.id, chars: text.length,
          requestedLevel: input.thinkingLevel,
          workItemId: assignment?.workItem?.id,
          prerequisites: assignment?.prerequisites?.map((item: { workerId: string }) => item.workerId) });
        return run(text, ...rest);
      };
    }
    return actor;
  };
  const runtime = new api.Runtime(config, store, factory);
  try {
    const main = store.sessions()[0]!;
    const { questionId } = runtime.reviewTaskScope(main.id, goal.goal);
    store.answerQuestion(main.id, questionId, "按此范围拟提案");
    const plan = await runtime.prepareTaskPlan(main.id, questionId);
    const artifacts = {
      ".openspec.yaml": "schema: spec-driven\nskip_specs: true\n",
      "proposal.md": "# Proposal\n\n" + goal.goal,
      "design.md": "# Design\n\n" + (thinking ? thinkingFixture.design : "保留 DOM 和点击交互，使用已有相对定位容器，提示使用绝对定位，left 为 0、top 为 100%。"),
      "tasks.md": "# Tasks\n\n" + goal.criteria.map((c, i) => "- [ ] " + (i + 1) + ". " + c).join("\n"),
    };
    for (const [file, text] of Object.entries(artifacts)) await writeFile(join(plan.writeDirectory, file), text);
    const proposal = await runtime.publishTaskProposal(main.id, goal, questionId, plan.changeName);
    const started = await runtime.confirm(main.id, proposal.proposalId);
    if (!("id" in started)) throw Error("Task did not start");
    const id = started.id;
    console.log(scenario, mode, variant, id);
    while (!stop.signal.aborted && ["running", "queued", "pausing"].includes(store.task(id).status) &&
        !store.sessions().some(s => s.taskId === id && s.pendingQuestionId)) await delay(1000);
    if (store.task(id).status === "running") await runtime.pause(id, "验收中断");
    const task = store.task(id);
    const { delivery } = await runtime.monitor(id);
    // A final model request can still be winding down at the delivery event.
    await runtime.close();
    const { buildMonitorView } = await import("../src/server/monitor.js");
    const monitor = buildMonitorView(store, task, delivery);
    const events = store.taskExportEvents(id);
    const observed = measure(task, events, monitor, inputs);
    const matched = task.baseSha === baseSha && monitor.executions.every(e =>
      e.model === "pidone-" + selected.id + "/" + selected.modelId && (e.role !== "taskLead" || e.thinkingLevel === fixed.thinking));
    await writeFile(join(root, "evidence.json"), JSON.stringify({ identity, matched, ...observed }, null, 2));
    console.log(id, observed.status, observed.calls);
    if (!matched) throw Error("Unexpected source or actual connection/level");
  } finally {
    await runtime.close();
    store.close();
    await rm(config.globalModelSettingsFile, { force: true });
  }
}
