// Prepare an interrupted project with controlled actors, then explicitly resume
// the same task on disk with the selected real model and default role packages.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";
import { BackgroundModelFailure } from "../src/server/agents.js";
import { loadSettings } from "../src/server/config.js";
import { freePort } from "../src/server/preview.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { controlledFactory, invoke, waitFor } from "../tests/fakes.js";
import { testConfig, exec, writeFixturePlan } from "../tests/helpers.js";
import { prepareDemo } from "./prepare-demo.js";
import { readConnection } from "./harness-trial.js";
import { orchestrationFixture } from "./orchestration-fixture.js";

const [dir, connection] = process.argv.slice(2);
if (!dir || !connection) throw Error("Expected <fresh-dir> <connection-id>");
initializeAgentProcessEnvironment();
const root = resolve(dir);
const selected = readConnection(connection);
await mkdir(root, { mode: 0o700 });
const project = await prepareDemo(join(root, "project"));
const { files, goal, todos } = orchestrationFixture("chain");
for (const [file, body] of Object.entries(files)) await writeFile(join(project, file), body);
await exec("git", ["add", "."], { cwd: project });
await exec("git", ["-c", "user.name=Validation", "-c", "user.email=validation@localhost",
  "commit", "--no-gpg-sign", "-m", "Seed recovery"], { cwd: project });
const config = testConfig(project, join(root, "data"), await freePort());
const settings = await loadSettings(config);
settings.roles.taskLead.thinkingLevel = "low";
await writeFile(config.settingsFile, JSON.stringify(settings));
const path = join(config.dataDir, "pidone.sqlite");
const contract = "export const key = 'state';\n";
const partial = "import {key} from './contract.mjs';\nexport const save = (m,v) => m.set(key,v);\n";

async function prepareInterruptedTask() {
  const store = new Store(path);
  let written = false;
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "main") return "Recorded";
    if (input.role === "worker") {
      if (input.name === "contract") {
        await writeFile(join(input.cwd, "contract.mjs"), contract);
        await promisify(execFile)(process.execPath, ["test.mjs", "contract"], {cwd:input.cwd});
        return JSON.stringify({ status:"completed", summary:"contract.mjs 已导出 key，node test.mjs contract 通过" });
      }
      if (input.name === "api") return JSON.stringify({ status:"blocked", summary:"缺少 store.mjs 的 load 实现，未写 API" });
      await writeFile(join(input.cwd, "store.mjs"), partial);
      written = true;
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), {once:true}));
      return "";
    }
    const taskId = input.taskId!;
    const workItems = ["contract","store","api","page"].map((id,i) => ({
      id, name:id, objective:"交付 " + id, assignment:goal.criteria[i]!, thinkingLevel:"low",
      dependencies:id === "page" ? ["store"] : [], ownedPaths:[id === "page" ? "index.html" : id + ".mjs"],
      acceptanceCriteria:[goal.criteria[i]!], expectedArtifacts:[id],
    }));
    await invoke(input, "delegate_worker", {workItems});
    await waitFor(() => written && store.workItemOutcomes(taskId,1).filter(r =>
      r.status === "completed" || r.status === "blocked").length === 2, 60_000);
    await invoke(input, "cancel_work_item", {assignmentId:"store", goalRevision:1});
    throw new BackgroundModelFailure("controlled lead failure");
  });
  const runtime = new Runtime(config, store, controlled.factory);
  try {
    const main = store.sessions()[0]!;
    const {questionId} = runtime.reviewTaskScope(main.id, goal.goal);
    store.answerQuestion(main.id, questionId, "按此范围拟提案");
    const plan = await runtime.prepareTaskPlan(main.id, questionId, "test-task");
    await writeFixturePlan(plan.writeDirectory, todos.join("\n- [ ] "));
    await writeFile(join(plan.writeDirectory, "design.md"), "# Design\n\n" + goal.criteria.join("\n"));
    const proposal = await runtime.publishTaskProposal(main.id, goal, questionId, plan.changeName);
    const task = await runtime.confirm(main.id, proposal.proposalId);
    if (!("id" in task)) throw Error("Missing task");
    await runtime.scope(task.id).job;
    const saved = store.task(task.id);
    const states = Object.fromEntries(store.workItemOutcomes(task.id,1).map(r => [r.id, r.status]));
    if (saved.status !== "failed" || saved.pauseReason !== "controlled lead failure" ||
        states.contract !== "completed" || states.api !== "blocked" || states.store !== "cancelled" ||
        await readFile(join(saved.worktree!, "store.mjs"), "utf8") !== partial)
      throw Error("Unexpected recovery fixture");
    return { id: task.id, states, failedAt: saved.updatedAt, seq: store.lastSeq };
  } finally { await runtime.close(); store.close(); }
}

const before = await prepareInterruptedTask();
const store = new Store(path);
const runtime = new Runtime(config, store);
const defaults = runtime.factory.modelSettingsStore.read();
runtime.factory.modelSettingsStore.read = () => ({ ...defaults, revision:1, models:[selected], defaultModelId:selected.id,
  roles:{main:selected.id, taskLead:selected.id, worker:selected.id} });
const id = before.id;
try {
  const authorizedAt = new Date().toISOString();
  await runtime.resume(id);
  console.log("Real recovery", id, before.states);
  while (["running","queued","pausing"].includes(store.task(id).status) &&
    !store.sessions().some(s => s.taskId === id && s.pendingQuestionId)) await delay(1000);
  const task = store.task(id);
  const events = store.taskExportEvents(id).filter(e => e.seq > before.seq);
  const progress = events.find(e => e.role === "worker" && e.kind === "tool" && e.data.phase === "end" &&
    ["write","edit"].includes(String(e.data.toolName)));
  const work = store.workerAssignmentSummaries(id).filter(w => !(w.workItemId in before.states));
  const report = { before, goalRevision:task.goalRevision, authorizedAt, firstSuccessfulEdit:progress?.createdAt ?? null,
    model:selected.modelId, status:task.status, work:work.map(w => ({ id:w.workItemId, execution:w.executionId,
      paths:w.executionId && store.workerAssignment(id,w.executionId)?.ownedPaths, dependencies:JSON.parse(w.dependencies) })),
    contractPreserved:await readFile(join(task.worktree!, "contract.mjs"),"utf8") === contract,
    checks:store.checks(id).map(c => ({id:c.id,kind:c.kind,codeSha:c.codeSha,exitCode:c.exitCode})) };
  await writeFile(join(root, "evidence.json"), JSON.stringify(report, null, 2));
  console.log(id, task.status, report.work.length);
} finally { await runtime.close(); store.close(); }
