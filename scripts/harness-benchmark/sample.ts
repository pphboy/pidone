import { cp, lstat, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { tasks, type TaskId } from "../../benchmarks/harness/tasks.js";
import { taskGoal } from "../../benchmarks/harness/goal.js";
import { buildMonitorView } from "../../src/server/monitor.js";
import { freePort } from "../../src/server/preview.js";
import type { StoredModel } from "../../src/server/model-settings.js";
import type * as Api from "../comparison-runtime.js";
import { diagnostics } from "./timing.js";
import { projectSnapshot, protectedFiles, seedCommit } from "./fixtures.js";
import { prepareDemo } from "../prepare-demo.js";
import { measure } from "../harness-comparison.js";
import { checkout, git, node, readPinnedCheck, type PinnedCheck } from "./checkout.js";
import { configureModel } from "./models.js";
import { completeTokenCoverage, coordination, readMembers, runningElapsed, strategyFailure } from "./evidence.js";
import { emptySample, sameModel, type FixedThinking, type RoleIdentity, type RunRecord, type Sample, type SampleKey } from "./records.js";

export async function seedTask(root: string, task: TaskId, checker: PinnedCheck) {
  const checkSource = await readPinnedCheck(checker);
  const project = await prepareDemo(root);
  if (task === "D02" || task === "D04b" || task === "D06b") await projectSnapshot(project, task);
  for (const [name, value] of Object.entries(tasks[task].files)) {
    const path = join(project, name);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, value);
  }
  await writeFile(join(project, "check.mjs"), checkSource);
  await git(project, "add", ".");
  if (task.startsWith("D")) return { project, sha: await seedCommit(project) };
  await git(project, "-c", "user.name=Benchmark", "-c", "user.email=benchmark@localhost", "commit", "--no-gpg-sign", "-m", "Seed benchmark task");
  return { project, sha: await git(project, "rev-parse", "HEAD") };
}

type RuntimeApi = typeof Api;
export interface SampleOptions {
  api: RuntimeApi;
  root: string;
  seed: Awaited<ReturnType<typeof seedTask>>;
  key: SampleKey;
  model: StoredModel;
  workerModel?: StoredModel;
  roles?: RunRecord["roles"];
  signal: AbortSignal;
  timeoutMs: number;
  checker: PinnedCheck;
  regressionChecker?: PinnedCheck;
  onProgress?: (elapsedMs: number) => void;
  soloHarness: string;
  routing?: boolean;
  fixedThinking?: FixedThinking;
  createFactory?: (config: ReturnType<RuntimeApi["serverConfig"]>, store: InstanceType<RuntimeApi["Store"]>) => InstanceType<RuntimeApi["AgentFactory"]>;
}

export async function runSample(options: SampleOptions): Promise<Sample> {
  const { api, root, seed, key, model, workerModel = model, signal } = options;
  const actualModels = new Map<string, RoleIdentity>();
  const row = emptySample(key);
  await readPinnedCheck(options.checker);
  if (key.task === "T03") {
    if (!options.regressionChecker) throw new Error("T03 缺少固定的回归验收脚本。");
    await readPinnedCheck(options.regressionChecker);
  }
  const solo = key.variant === "solo";
  const project = join(root, "project");
  await checkout(seed.project, seed.sha, project);
  await readPinnedCheck(options.checker, join(project, "check.mjs"));
  await git(project, "switch", "--quiet", "-C", "main");
  const config = await isolatedConfig(api, project, root, solo && !options.routing ? options.soloHarness : undefined, options.fixedThinking);
  signal.throwIfAborted();

  let store: InstanceType<RuntimeApi["Store"]> | undefined;
  let runtime: InstanceType<RuntimeApi["Runtime"]> | undefined;
  const acceptedBatches: string[][] = [];
  let delegateCalls = 0;
  try {
    await configureModel(config.globalModelSettingsFile, model, workerModel);
    const taskStore = store = new api.Store(join(config.dataDir, "pidone.sqlite"));
    const factory = options.createFactory?.(config, store) ?? new api.AgentFactory(config, store);
    runtime = new api.Runtime(config, store, factory);
    const lead = await factory.resolveModel("taskLead");
    row.window = lead.model.contextWindow;
    const create = factory.createActor.bind(factory);
    factory.createActor = async input => {
      const tools = input.tools.map(tool => tool.name !== "delegate_worker" ? tool : {
        ...tool,
        execute: async (...args: Parameters<typeof tool.execute>) => {
          delegateCalls++;
          const result = await tool.execute(...args);
          const content = result.content[0];
          if (content?.type === "text") {
            const receipt = JSON.parse(content.text) as { assignmentIds?: string[] };
            if (Array.isArray(receipt.assignmentIds)) acceptedBatches.push(receipt.assignmentIds);
          }
          return result;
        },
      });
      const thinkingLevel = options.fixedThinking;
      let preparedModel = input.preparedModel;
      if (input.role === "worker" && thinkingLevel) {
        preparedModel ??= await factory.resolveModel("worker");
        // Preserve the legacy xhigh override only on the same connection.
        if (workerModel.id === model.id && thinkingLevel === "xhigh")
          preparedModel = { ...preparedModel, model: lead.model };
      }
      const actor = await create({ ...input, tools, preparedModel, thinkingLevel: thinkingLevel ?? input.thinkingLevel });
      if (options.roles && input.role !== "main" && actor.sdk.model) {
        actualModels.set(actor.record.id, modelIdentity(actor.sdk.model));
      }
      return actor;
    };
    const goal = taskGoal(key.task, options.routing);
    const main = store.sessions()[0]!;
    const { questionId } = runtime.reviewTaskScope(main.id, goal.goal);
    store.answerQuestion(main.id, questionId, "按此范围拟提案");
    const plan = await runtime.prepareTaskPlan(main.id, questionId, "test-task");
    const artifacts = {
      ".openspec.yaml": "schema: spec-driven\nskip_specs: true\n",
      "proposal.md": "# Proposal\n\n" + goal.goal,
      "design.md": "# Design\n\n" + goal.criteria.join("\n\n"),
      "tasks.md": "# Tasks\n\n" + goal.criteria.map((criterion, i) => `- [ ] ${i + 1}. ${criterion}`).join("\n"),
    };
    for (const [file, content] of Object.entries(artifacts))
      await writeFile(join(plan.writeDirectory, file), content + "\n");
    const proposal = await runtime.publishTaskProposal(main.id, goal, questionId, plan.changeName);
    signal.throwIfAborted();
    const started = await runtime.confirm(main.id, proposal.proposalId);
    if (!("id" in started)) throw new Error("没有创建正式 Benchmark Task。");
    const id = row.taskId = started.id;
    const timer = AbortSignal.timeout(options.timeoutMs);
    const stop = AbortSignal.any([signal, timer]);
    let nextProgressAt = 0;
    while (!stop.aborted) {
      const current = taskStore.task(id);
      if (!["running", "queued", "pausing"].includes(current.status)) break;
      if (taskStore.sessions().some(session => session.taskId === id && session.pendingQuestionId)) {
        row.status = "awaiting_input";
        break;
      }
      if (options.onProgress && current.status === "running" && performance.now() >= nextProgressAt) {
        const elapsedMs = runningElapsed(current.elapsed, Date.now());
        if (elapsedMs !== null) options.onProgress(elapsedMs);
        nextProgressAt = performance.now() + 5000;
      }
      await delay(100, undefined, { signal: stop }).catch(error => { if (!stop.aborted) throw error; });
    }
    if (taskStore.task(id).status !== "completed" && row.status !== "awaiting_input") {
      if (signal.aborted) row.status = "cancelled";
      else if (timer.aborted) row.status = "timed_out";
    }
    if (["running", "queued"].includes(taskStore.task(id).status))
      await runtime.pause(id, "Benchmark stopped before delivery");

    const { delivery } = await runtime.monitor(id);
    await runtime.close();
    await clearModel(config.globalModelSettingsFile);
    const task = taskStore.task(id);
    const events = taskStore.taskExportEvents(id);
    const observed = buildMonitorView(taskStore, task, delivery);
    const summary = measure(task, events, observed, []);
    const checks = taskStore.checks(id);
    const members = readMembers(taskStore, id, task.goalRevision, events);
    const decision = options.routing ? observed.strategy : undefined;
    const workerCount = decision?.implementationWorkers ?? observed.executions.filter(e => e.role === "worker").length;
    // Tool execution-start events include invalid arguments and calls rejected
    // before the benchmark's execute wrapper is reached.
    delegateCalls = Math.max(delegateCalls, events.filter(e => e.role === "taskLead" &&
      e.kind === "tool" && e.data.phase === "start" && e.data.toolName === "delegate_worker").length);
    const team = coordination(key.task, decision ? decision.executionStrategy === "single" : solo,
      workerCount, members, acceptedBatches, delegateCalls);
    const { usage } = observed;

    Object.assign(row, {
      base: task.baseSha, delivered: task.mergeSha, elapsedMs: summary.elapsedMs, calls: summary.calls, retries: summary.retries,
      workers: workerCount, peak: team.peak, handoffsMs: team.handoffs.map(item => item.gapMs),
      members: members.map((m, i) => ({
        member: i + 1, started: m.start, ended: m.end, settled: m.settledAt, phase: m.status,
      })),
      tokens: usage && { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite,
        total: usage.total, complete: completeTokenCoverage(observed, taskStore.monitorSnapshots(id)) },
      phases: checks.flatMap(c => c.phase ? [{ id: c.id, kind: c.kind, phase: c.phase, code: c.codeSha, exitCode: c.exitCode }] : []),
      thinking: observed.executions.map(e => ({ role: e.role, level: e.thinkingLevel ?? null,
        ...(options.roles && { model: actualModels.get(e.id) }) })),
    });
    if (key.task.startsWith("D")) row.timing = diagnostics(task, events, observed, members);
    const version = taskStore.currentDelivery(id)?.version;
    const formal = !!(task.mergeSha && task.status === "completed" && summary.delivery &&
      version?.phase === "completed" && version.candidateSha === task.mergeSha && version.synchronization);
    if (options.routing) {
      row.formal = formal;
      row.executionStrategy = decision?.executionStrategy;
      row.strategyReason = decision?.strategyReason;
      row.sameResponse = taskStore.strategyAction(id, task.goalRevision)?.paired === 1;
      row.delegateCalls = delegateCalls;
      row.strategyFailure = strategyFailure(row);
      row.strategyValid = !row.strategyFailure;
    }
    await writeFile(join(root, "coordination.json"), JSON.stringify({ acceptedBatches, members, ...team }, null, 2));
    if (row.status !== "pending") return row;
    const usesModel = observed.executions.some(e => e.role === "taskLead") &&
      observed.executions.every(e => {
        const expected = e.role === "worker" ? workerModel : model;
        if (options.createFactory && !options.roles) return true;
        return e.model === `pidone-${expected.id}/${expected.modelId}` &&
          (!options.roles || sameModel(actualModels.get(e.id), options.roles[e.role === "worker" ? "worker" : "taskLead"]));
      });
    if (options.fixedThinking && observed.executions.some(e => e.thinkingLevel !== options.fixedThinking))
      return fail(row, "thinking_mismatch");
    if (task.baseSha !== seed.sha || !usesModel) return fail(row, "model_mismatch");
    if (!task.mergeSha || !formal) return fail(row, "formal_delivery");
    if (!options.routing && !team.passed) return fail(row, team.reason as Sample["reason"]);
    if (key.task === "T07" && !checks.some(check => check.phase === "source" && check.exitCode !== 0 && check.command.includes("node check.mjs T07")))
      return fail(row, "recovery_missing");

    // Verify the batch digest again after all Agent processes stop. The actual
    // integrated checkout is the input to the verifier, never its source.
    const verified = join(root, "verified");
    if (options.routing) row.independent = false;
    try {
      await checkout(project, task.mergeSha, verified);
      await readPinnedCheck(options.checker, join(verified, "check.mjs"));
      if (key.task === "D02" || key.task === "D04b") {
        for (const name of protectedFiles(key.task)) {
          if (await git(verified,"rev-parse","HEAD:"+name) !== await git(seed.project,"rev-parse",seed.sha+":"+name))
            throw Error("宿主或预览材料被改写 " + name);
        }
      }
      const { stdout } = await runPinnedVerifier(options.checker, verified,
        [key.task, ...(tasks[key.task].web ? ["--browser"] : key.task === "D06b" ? ["--independent"] : [])], signal, 90_000);
      if (!stdout.trimEnd().endsWith(key.task + " passed")) return fail(row, "independent_check");
      if (key.task === "T03" && options.regressionChecker) {
        const regression = join(verified, "regression.test.mjs");
        if (!(await lstat(regression)).isFile()) return fail(row, "independent_check");
        const regressionSeed = join(root, "regression-seed");
        await checkout(seed.project, seed.sha, regressionSeed);
        await cp(regression, join(regressionSeed, "regression.test.mjs"));
        await runPinnedVerifier(options.regressionChecker, verified, [verified, regressionSeed], signal, 50_000);
      }
    } catch (error) {
      if (signal.aborted) return { ...row, status: "cancelled" };
      await writeFile(join(root, "verification.log"), error instanceof Error ? error.message : "Independent check failed");
      return fail(row, "independent_check");
    }
    if (options.routing) {
      row.independent = true;
      if (row.strategyFailure) return fail(row, row.strategyFailure);
    }
    return { ...row, status: "passed" };
  } catch (error) {
    if (!row.taskId || !store) throw error;
    const task = store.task(row.taskId);
    row.base = task.baseSha;
    row.delivered = task.mergeSha;
    row.elapsedMs = task.elapsed?.state === "recorded" ? task.elapsed.accumulatedMs : null;
    await writeFile(join(root, "driver.log"), redactError(error, model, workerModel));
    return signal.aborted ? { ...row, status: "cancelled" } : fail(row, "driver_error");
  } finally {
    try { await runtime?.close(); }
    finally {
      store?.close();
      await clearModel(config.globalModelSettingsFile);
    }
  }
}

export async function runPinnedVerifier(checker: PinnedCheck, project: string, args: string[], signal: AbortSignal, timeout: number) {
  // Keep dependency resolution relative to the pinned verifier, and make
  // only the benchmarked files relative to the integrated checkout.
  const source = `process.chdir(${JSON.stringify(project)});\n${(await readPinnedCheck(checker)).toString("utf8")}`;
  return node(process.execPath, ["--input-type=module", "--eval", source, "--", checker.path, ...args],
    { cwd: dirname(checker.path), signal, timeout });
}

async function isolatedConfig(api: RuntimeApi, project: string, root: string, soloHarness?: string, level?: FixedThinking) {
  const config = api.serverConfig(project, join(root, "data"), await freePort());
  config.appRoot = join(root, "global");
  config.globalMemoryFile = join(config.appRoot, "memory.sqlite");
  config.globalSkillsDir = join(config.appRoot, "skills");
  config.globalModelSettingsFile = join(config.appRoot, "models.sqlite");
  config.piDir = join(root, "pi");
  const settings = await api.loadSettings(config);
  settings.roles.taskLead.thinkingLevel = level ?? "low";
  if (level) settings.roles.main.thinkingLevel = level;
  if (soloHarness) settings.roles.taskLead.harness = soloHarness;
  await writeFile(config.settingsFile, JSON.stringify(settings));
  return config;
}

async function clearModel(path: string) {
  await Promise.all(["", "-wal", "-shm", "-journal"].map(suffix => rm(path + suffix, { force: true })));
}

function modelIdentity(model: { id: string; api: string; contextWindow: number }): RoleIdentity {
  return { id: model.id, protocol: model.api === "anthropic-messages" ? "anthropic" : "openai", window: model.contextWindow };
}

export function redactError(error: unknown, ...models: StoredModel[]) {
  const message = error instanceof Error ? error.message : "Benchmark driver failed";
  return models.flatMap(model => [model.apiKey, model.baseUrl]).sort((a, b) => b.length - a.length)
    .reduce((text, value) => value ? text.replaceAll(value, "[redacted]") : text, message);
}

export async function verifyHarnessLoads(api: RuntimeApi, root: string, model: StoredModel, soloHarness?: string,
  { worker = model, thinking }: { worker?: StoredModel; thinking?: FixedThinking } = {}) {
  const project = join(root, "project");
  await mkdir(project, { recursive: true });
  const config = await isolatedConfig(api, project, root, soloHarness, thinking);
  const store = new api.Store(join(config.dataDir, "pidone.sqlite"));
  const factory = new api.AgentFactory(config, store);
  try {
    await configureModel(config.globalModelSettingsFile, model, worker);
    const lead = await factory.resolveModel("taskLead");
    const roles = { taskLead: modelIdentity(lead.model), worker: modelIdentity((await factory.resolveModel("worker")).model) };
    const session = store.createSession("Benchmark preflight");
    for (const role of soloHarness ? ["taskLead"] as const : ["main", "taskLead", "worker"] as const) {
      const expected = role === "worker" ? worker : model;
      const prepared = await factory.resolveModel(role);
      if (role === "worker" && thinking === "xhigh" && model.id === worker.id) prepared.model = lead.model;
      const actor = await factory.createActor({
        role, taskId: null, sessionId: session.id, cwd: project, name: role, tools: [], thinkingLevel: thinking, preparedModel: prepared,
      });
      try {
        if (actor.record.model !== `pidone-${expected.id}/${expected.modelId}` || !actor.sdk.model ||
            modelIdentity(actor.sdk.model).protocol !== expected.protocol || thinking && actor.sdk.thinkingLevel !== thinking)
          throw new Error(`${role} 模型连接、协议或档位与实验设置不符`);
      } finally { await actor.dispose(); }
    }
    return roles;
  } catch (error) {
    throw new Error(redactError(error, model, worker));
  } finally {
    factory.modelSettingsStore.close();
    await factory.modelTransport.close();
    await factory.resources.close();
    store.close();
    await clearModel(config.globalModelSettingsFile);
  }
}

function fail(row: Sample, reason: Sample["reason"]): Sample {
  return { ...row, status: "failed", reason };
}

export function sampleDirectory(root: string, key: SampleKey) {
  return join(root, "samples", `${key.task}-${key.repeat}-${key.variant}`);
}
