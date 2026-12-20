import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { loadSettings } from "../src/server/config.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { resolveExecutionTeam } from "../src/server/execution-presets.js";
import type { Goal, Task } from "../src/shared/contracts.js";
import { controlledFactory, invoke, waitFor, type Behavior } from "./fakes.js";
import { exec, gitProject, reviewedProposalFixture, tempDir, testConfig } from "./helpers.js";
import { attachFixtureRuntime, buildFixtureServer, fixtureApi } from "./project-server.js";

const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
const auto = { evidenceRequired: true, approval: "auto" };
const human = { evidenceRequired: true, approval: "human" };
const report: Goal = {
  title: "Project inventory", goal: "Deliver only a readable inventory report", criteria: ["Open the generated report and verify the entries"],
  verification: "non_application", tags: ["Docs"],
};
const web: Goal = {
  title: "Project inventory page", goal: "Render and filter the inventory in a browser", criteria: ["Filter the actual inventory in a browser"],
};

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function fixture(behavior: Behavior = async () => "Ready") {
  const project = await gitProject();
  const data = await tempDir();
  const config = testConfig(project, data, 4310);
  await loadSettings(config);
  const db = join(data, "delivery-confirm.sqlite");
  const store = new Store(db);
  const controlled = controlledFactory(config, store, behavior);
  const runtime = new Runtime(config, store, controlled.factory);
  // Stop ordinary implementation, not confirmation or goal-control work.
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const app = await buildFixtureServer(config, store, { logger: false });
  attachFixtureRuntime(app, runtime);
  const sessionId = store.sessions()[0]!.id;
  const request = (method: "POST" | "GET", path: string, payload?: Record<string, unknown>, requestHeaders = headers) =>
    app.inject({ method, url: fixtureApi + path, payload, headers: requestHeaders });
  const confirm = (proposalId: string, fields: Record<string, unknown> = {}, session = sessionId) =>
    request("POST", `/sessions/${session}/confirm`, { proposalId, ...fields });
  const newProposal = async (goal: Goal) => (await reviewedProposalFixture(runtime, sessionId, goal)).proposalId;
  let shuttingDown: Promise<void> | undefined;
  const shutdown = () => shuttingDown ??= (async () => { await runtime.close(); await app.close(); store.close(); })();
  const close = async () => {
    try { await shutdown(); }
    finally { await Promise.all([project, data].map(path => rm(path, { recursive: true, force: true }))); }
  };
  return { project, db, store, runtime, controlled, sessionId, request, confirm, newProposal, shutdown, close };
}

it("retries the same reviewed proposal after failed preparation and deduplicates concurrent and historical confirmations", async () => {
  const f = await fixture(), resumePreparation = gate();
  let preparing = false;
  let pending: ReturnType<typeof f.confirm> | undefined;
  try {
    const proposalId = await f.newProposal(report);
    const create = f.store.session(f.sessionId).pendingProposal!;
    const taskId = `T-${create.review!.changeName}`;
    const worktree = join(f.project, ".pidone", "worktrees", taskId);
    const branchTip = (await exec("git", ["rev-parse", "main"], { cwd: f.project })).stdout;
    const hook = join(f.project, ".git/hooks/post-checkout");
    await writeFile(hook, "#!/bin/sh\nmkdir -p dist\nprintf 'local output' > dist/keep.txt\nexit 1\n", { mode: 0o700 });
    const failed = await f.confirm(proposalId, { approval: "human" });
    expect(failed.statusCode, failed.body).toBe(409);
    expect(failed.json().code).toBe("WORKTREE_PREPARE_FAILED");
    expect(f.store.listTasks()).toEqual([]);
    expect(f.store.session(f.sessionId).pendingProposal).toMatchObject({ id: proposalId, verification: "non_application" });
    expect(await readFile(join(worktree, "dist", "keep.txt"), "utf8")).toBe("local output");
    const stillFailing = await f.confirm(proposalId, { approval: "human" });
    expect(stillFailing.statusCode, stillFailing.body).toBe(409);
    expect(stillFailing.json().code).toBe("WORKTREE_PREPARE_FAILED");
    expect(f.store.listTasks()).toEqual([]);
    await writeFile(hook, "#!/bin/sh\nprintf 'hook ran' > dist/retried.txt\n");
    const original = f.runtime.engineering.prepareWorkspace.bind(f.runtime.engineering);
    const prepare = vi.spyOn(f.runtime.engineering, "prepareWorkspace").mockImplementationOnce(async (...args) => {
      preparing = true;
      await resumePreparation.promise;
      return original(...args);
    });

    pending = f.confirm(proposalId, { approval: "human" });
    await waitFor(() => preparing);
    const duplicate = await f.confirm(proposalId, { approval: "auto" });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().code).toBe("TASK_CONFIRMATION_IN_PROGRESS");
    resumePreparation.resolve();
    const created = await pending;
    expect(created.statusCode, created.body).toBe(202);
    const task = created.json<Task>();
    expect(task).toMatchObject({ id: taskId, worktree, deliveryPolicy: human, verification: "non_application", tags: ["Docs"] });
    expect(await readFile(join(worktree, "dist", "keep.txt"), "utf8")).toBe("local output");
    expect(await readFile(join(worktree, "dist", "retried.txt"), "utf8")).toBe("hook ran");
    expect((await exec("git", ["worktree", "list", "--porcelain"], { cwd: f.project })).stdout).not.toContain(`locked PiDone task confirmation ${proposalId}`);
    expect((await f.confirm(proposalId, { approval: "auto" })).json().code).toBe("PROPOSAL_CHANGED");
    expect(f.store.listTasks().map(saved => saved.id)).toEqual([task.id]);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect((await exec("git", ["rev-parse", "main"], { cwd: f.project })).stdout).toBe(branchTip);
    expect(f.store.messages(f.sessionId).filter(msg => msg.role === "user" && msg.proposal?.id === proposalId)).toHaveLength(1);
  } finally {
    resumePreparation.resolve();
    await pending?.catch(() => {});
    await f.close();
  }
});

it("rechecks a draft after workspace installation; invalid resources do not consume the card", async () => {
  const f = await fixture();
  try {
    const proposalId = await f.newProposal(report);
    const resources = f.runtime.factory.resources;
    const skill = await resources.createSkill({ name: "ephemeral", description: "An installation removed during confirmation." });
    const initial = await resolveExecutionTeam(f.runtime.factory);
    const team = { ...initial, worker: { ...initial.worker, skillIds: [skill.id] } };
    const actual = f.runtime.engineering.installReviewedPlan.bind(f.runtime.engineering);
    const install = vi.spyOn(f.runtime.engineering, "installReviewedPlan").mockImplementationOnce(async (...args) => {
      const installed = await actual(...args);
      const detail = await resources.detail(skill.id);
      await resources.deleteSkill(skill.id, detail.contentVersion!);
      return installed;
    });
    const failed = await f.confirm(proposalId, { team });
    expect(failed.statusCode, failed.body).toBe(409);
    expect(failed.json()).toMatchObject({ code: "EXECUTION_SELECTION_INVALID", issues: [
      { role: "worker", kind: "skill", skillId: skill.id, code: "SKILL_UNAVAILABLE" },
    ] });
    expect(f.store.session(f.sessionId).pendingProposal?.id).toBe(proposalId);
    expect(f.store.listTasks()).toEqual([]);
    expect((await f.confirm(proposalId, { team })).statusCode).toBe(409);
    expect(install).toHaveBeenCalledTimes(1);
    const retried = await f.confirm(proposalId, { team: initial, approval: "human" });
    expect(retried.statusCode, retried.body).toBe(202);
    const task = retried.json<Task>();
    expect(f.store.taskExecutionTeam(task.id)).toEqual(initial);
    expect(task.deliveryPolicy).toEqual(human);
    const update = f.runtime.proposal(f.sessionId, report, { taskId: task.id, baseRevision: 1 }).proposalId;
    expect((await f.confirm(update, { team: initial })).json().code).toBe("EXECUTION_TEAM_NOT_ALLOWED");
    expect((await f.confirm(update, { team: initial, action: "reject" })).statusCode).toBe(400);
    expect(f.store.session(f.sessionId).pendingProposal?.id).toBe(update);
  } finally { await f.close(); }
});

it("uses Web and auto for an old client and keeps independent settings through labels, recycle recovery and SQLite reopen", async () => {
  const f = await fixture();
  try {
    const first = await f.confirm(await f.newProposal(web));
    const second = await f.confirm(await f.newProposal(report), { approval: "human" });
    expect(first.statusCode, first.body).toBe(202);
    expect(second.statusCode, second.body).toBe(202);
    const a = first.json<Task>(), b = second.json<Task>();
    expect(a.id).not.toBe(b.id);
    expect(a).toMatchObject({ deliveryPolicy: auto, verification: "web" });
    expect(b).toMatchObject({ deliveryPolicy: human, verification: "non_application" });
    const team = f.store.taskExecutionTeam(a.id);
    expect(team).toMatchObject({ taskLead: { model: { source: "legacy" }, skillIds: [] }, worker: { skillIds: [] } });
    const detail = (await f.request("GET", `/tasks/${a.id}`)).json<Task>();
    f.store.setTaskTags(b.id, ["Renamed"]);
    expect((await f.request("POST", `/tasks/${b.id}/delete`)).statusCode).toBe(200);
    const restored = await f.request("POST", `/tasks/${b.id}/restore`);
    expect(restored.statusCode, restored.body).toBe(200);
    const restoredTask = restored.json<Task>();
    expect(restoredTask).toMatchObject({ deletedAt: null, tags: ["Renamed"] });
    expect((await f.request("POST", `/tasks/${b.id}/resume`)).statusCode).toBe(200);
    await f.shutdown();
    const reopened = new Store(f.db);
    try {
      expect(reopened.taskExecutionTeam(a.id)).toEqual(team);
      expect(reopened.taskExecutionTeam(b.id)).toEqual(team);
      expect([detail, reopened.task(a.id)].map(saved => [saved.deliveryPolicy, saved.verification]))
        .toEqual([[auto, "web"], [auto, "web"]]);
      for (const saved of [restoredTask, reopened.task(b.id)])
        expect(saved).toMatchObject({ deliveryPolicy: human, verification: "non_application", tags: ["Renamed"] });
    } finally { reopened.close(); }
  } finally { await f.close(); }
});

it("rejects cross-session, unreviewed, reject-body and verification or policy overrides before task creation", async () => {
  const f = await fixture();
  try {
    const unreviewed = f.runtime.proposal(f.sessionId, web).proposalId;
    const denied = await f.confirm(unreviewed, { approval: "human" });
    expect(denied.statusCode).toBe(409);
    expect(denied.json().code).toBe("PROPOSAL_REVIEW_REQUIRED");
    const proposalId = await f.newProposal(web);
    for (const fields of [
      { approval: "manual" }, { action: "reject", approval: "human" },
      { verification: "non_application" }, { evidenceRequired: false },
      { deliveryPolicy: human }, { criteria: report.criteria },
    ]) {
      const result = await f.confirm(proposalId, fields);
      expect(result.statusCode).toBe(400);
      expect(result.json().code).toBe("INVALID_INPUT");
    }
    const untrusted = await f.request("POST", `/sessions/${f.sessionId}/confirm`, { proposalId, approval: "human" }, {
      ...headers, origin: "https://untrusted.example",
    });
    expect(untrusted.statusCode).toBe(403);
    const otherSessionId = f.store.createSession("Other Main").id;
    expect((await f.confirm(proposalId, { approval: "human" }, otherSessionId)).statusCode).toBe(409);
    expect(f.store.listTasks()).toEqual([]);
    expect(f.store.session(f.sessionId).pendingProposal?.id).toBe(proposalId);
    const rejected = await f.confirm(proposalId, { action: "reject" });
    expect(rejected.statusCode).toBe(202);
    expect(rejected.json()).toMatchObject({ rejected: true });
    expect(f.store.listTasks()).toEqual([]);
  } finally { await f.close(); }
});

it("binds goal updates to the reviewed verification, rejects old conflicting cards and keeps the prior binding on interruption", async () => {
  const releasePlan = gate();
  let edits = 0, holdingPlan = false;
  let changeName: string;
  const f = await fixture(async (input, _text, signal) => {
    if (!input.goalUpdate) return "Ready";
    await writeFile(join(input.cwd, "openspec", "changes", changeName, "proposal.md"), `# Proposal\n\nUpdated plan ${++edits}.\n`);
    await invoke(input, "complete_plan_update", { summary: "Validated plan" }, signal);
    if (edits === 2) {
      holdingPlan = true;
      await releasePlan.promise;
    }
    return "Updated";
  });
  try {
    const created = await f.confirm(await f.newProposal(report), { approval: "human" });
    expect(created.statusCode, created.body).toBe(202);
    const task = created.json<Task>();
    changeName = task.changeName;
    const otherSessionId = f.store.createSession("Other Main").id;
    const stale = f.runtime.proposal(otherSessionId, report, { taskId: task.id, baseRevision: 1 }).proposalId;
    const revise = (goal: Goal, baseRevision: number) => f.runtime.proposal(f.sessionId, goal, { taskId: task.id, baseRevision }).proposalId;
    const updateId = revise(web, 1);
    const rejected = await f.confirm(updateId, { approval: "auto" });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().code).toBe("DELIVERY_POLICY_NOT_ALLOWED");
    expect(f.store.session(f.sessionId).pendingProposal?.id).toBe(updateId);
    const original = f.store.task(task.id);
    expect(original.goalRevision).toBe(1);
    expect((await f.confirm(updateId)).statusCode).toBe(202);
    await waitFor(() => f.store.task(task.id).goalRevision === 2);
    const updated = f.store.task(task.id);
    expect(updated).toMatchObject({ goalRevision: 2, title: web.title, tags: ["Docs"] });

    expect((await f.confirm(stale, {}, otherSessionId)).statusCode).toBe(202);
    await waitFor(() => f.controlled.runs.some(run => run.input.sessionId === otherSessionId && run.text.includes("goal_update_failed")));
    const main = f.controlled.inputs.find(input => input.sessionId === otherSessionId)!;
    const retry = { title: report.title, goal: report.goal, criteria: report.criteria, taskId: task.id, baseRevision: 2, proposalId: stale };
    await expect(invoke(main, "apply_confirmed_change", { ...retry, verification: "web" })).rejects.toThrow();
    await expect(invoke(main, "apply_confirmed_change", retry)).rejects.toMatchObject({ code: "VERIFICATION_CHANGED" });
    expect(edits).toBe(1);

    expect((await f.confirm(revise(report, 2))).statusCode).toBe(202);
    await waitFor(() => holdingPlan);
    await f.runtime.pause(task.id, "Fixture interrupts final publication");
    const paused = f.store.task(task.id);
    expect(paused).toMatchObject({ status: "paused", goalRevision: 2, title: web.title });
    releasePlan.resolve();
    expect((await f.confirm(revise(report, 2))).statusCode).toBe(202);
    await waitFor(() => f.store.task(task.id).goalRevision === 3);
    const reapprovedGoal = f.store.task(task.id);
    expect(reapprovedGoal.title).toBe(report.title);
    const revisions = [original, updated, paused, reapprovedGoal];
    expect(revisions.map(saved => saved.verification)).toEqual(["non_application", "web", "web", "non_application"]);
    expect(revisions.map(saved => saved.deliveryPolicy)).toEqual([human, human, human, human]);
  } finally {
    releasePlan.resolve();
    await f.close();
  }
});
