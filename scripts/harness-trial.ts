import { cp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import type { ModelConfiguration, StoredModel } from "../src/server/model-settings.js";
import { freePort } from "../src/server/preview.js";
import { serverConfig } from "../src/server/config.js";
import { exec } from "./validation-process.js";
import { type Identity, runtimeDigest, harnessDigest, runtimeEntry, measure, type PromptMeasure } from "./harness-comparison.js";

export function readConnection(connectionId: string) {
  const saved = new Database(serverConfig(".", ".", 0).globalModelSettingsFile, { readonly: true, fileMustExist: true });
  const selected = (() => {
    try {
      const row = saved.prepare("SELECT value FROM settings WHERE id=1").get() as { value: string };
      return (JSON.parse(row.value) as ModelConfiguration).models.find(m => m.id === connectionId);
    } finally { saved.close(); }
  })();
  if (!selected) throw Error("Missing saved model");
  return selected;
}

export function trialArtifacts(goal: { goal: string; criteria: string[] }, design: string, todos: string[]) {
  if (!todos.length || todos.some(s => !s.trim() || /[\r\n]/.test(s))) throw Error("Expected nonempty implementation TODOs");
  return {
    ".openspec.yaml": "schema: spec-driven\nskip_specs: true\n",
    "proposal.md": "# Proposal\n\n" + goal.goal,
    "design.md": "# Design\n\n" + design,
    "tasks.md": "# Tasks\n\n" + todos.map((c, i) => "- [ ] " + (i + 1) + ". " + c).join("\n"),
  };
}

export async function runTrial(options: {
  root: string; tree: string; runtimeRoot: string; source: string; identity: Identity;
  goal: { title: string; goal: string; criteria: string[] }; design: string; todos: string[];
  protectLocalNote?: boolean; selected: StoredModel; stop: AbortController; slots?: 3 | 8;
}) {
  const { root, tree, runtimeRoot, source, identity, goal, design, selected, stop, slots } = options;
  const { material: baseSha, thinking } = identity;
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
  if (options.protectLocalNote) await writeFile(join(project, "lead-local-note.txt"), "preserve local input\n", {flag:"wx"});
  const config = api.serverConfig(project, join(root, "data"), await freePort());
  config.globalMemoryFile = join(root, "memory.sqlite");
  config.globalSkillsDir = join(root, "skills");
  config.globalModelSettingsFile = join(root, "models.sqlite");
  config.piDir = join(root, "pi");
  const settings = await api.loadSettings(config);
  settings.roles.taskLead.thinkingLevel = "low";
  await writeFile(config.settingsFile, JSON.stringify(settings));
  const store = new api.Store(join(config.dataDir, "pidone.sqlite"));
  const factory = new api.AgentFactory(config, store);
  // Only the chosen connection is available to this run. Never copy keys into the fixture.
  const defaults = factory.modelSettingsStore.read();
  factory.modelSettingsStore.read = () => ({
    ...defaults, revision: 1, models: [selected], defaultModelId: selected.id,
    roles: { main: selected.id, taskLead: selected.id, worker: selected.id },
  });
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
  const runtime = new api.Runtime(config, store, factory, slots);
  try {
    const main = store.sessions()[0]!;
    const { questionId } = runtime.reviewTaskScope(main.id, goal.goal);
    store.answerQuestion(main.id, questionId, "按此范围拟提案");
    const plan = await runtime.prepareTaskPlan(main.id, questionId, "test-task");
    const artifacts = trialArtifacts(goal, design, options.todos);
    for (const [file, text] of Object.entries(artifacts)) await writeFile(join(plan.writeDirectory, file), text);
    const proposal = await runtime.publishTaskProposal(main.id, goal, questionId, plan.changeName);
    const confirmationAt = Date.now();
    const started = await runtime.confirm(main.id, proposal.proposalId);
    if (!("id" in started)) throw Error("Task did not start");
    const id = started.id;
    if (slots && (runtime.scope(id).workerJobs.slots ?? 3) !== slots)
      throw Error("Unexpected worker slot count");
    console.log(root, id);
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
      e.model === "pidone-" + selected.id + "/" + selected.modelId && (e.role !== "taskLead" || e.thinkingLevel === thinking));
    await writeFile(join(root, "evidence.json"), JSON.stringify({ identity, matched, confirmationAt, ...observed }, null, 2));
    console.log(id, observed.status, observed.calls);
    if (!matched) throw Error("Unexpected source or actual connection/level");
  } finally {
    await runtime.close();
    store.close();
    await rm(config.globalModelSettingsFile, { force: true });
  }
}
