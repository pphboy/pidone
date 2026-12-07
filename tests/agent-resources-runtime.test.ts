import { it, expect, vi } from "vitest";
import { join } from "node:path";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { loadSettings } from "../src/server/config.js";
import { controlledFactory, invoke, toolData, waitFor } from "./fakes.js";
import { taskFixture, tempDir, testConfig } from "./helpers.js";

async function fixture(behavior: Parameters<typeof controlledFactory>[2], globalSkillsDir?: string) {
  const root = await tempDir(), store = new Store(":memory:");
  const config = testConfig(root, await tempDir(), 4310);
  if (globalSkillsDir) config.globalSkillsDir = globalSkillsDir;
  await loadSettings(config);
  const controlled = controlledFactory(config, store, behavior);
  const runtime = new Runtime(config, store, controlled.factory);
  return { root, store, config, controlled, runtime };
}

it("rebuilds a Main actor only at an idle call boundary when resources change", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const f = await fixture(async (input, text) => {
    if (input.role !== "main") return "";
    if (text.includes("slow")) {
      await gate;
      return "Slow done";
    }
    return "Fast done";
  });
  try {
    const session = f.store.sessions()[0]!;
    const skill = await f.runtime.factory.resources.createSkill({
      name: "main-skill", description: "Main selected skill.",
    });
    await f.runtime.factory.resources.setRoleSkill(
      "main", skill.id, true, skill.selectionVersion,
    );
    const main = () => f.controlled.inputs.filter((input) => input.role === "main");
    await f.runtime.send(session.id, "slow one");
    await waitFor(() => main().length === 1);
    expect(await f.runtime.chatCandidates(session.id, "skill", "main")).toMatchObject([{ id: skill.id }]);
    const skillVersion = (await f.runtime.factory.resources.list()).skills.find((item) => item.id === skill.id)!.selectionVersion;
    await f.runtime.factory.resources.setRoleSkill("main", skill.id, false, skillVersion);
    expect(await f.runtime.chatCandidates(session.id, "skill", "main")).toMatchObject([{ id: skill.id }]);
    const first = main()[0]!;
    expect(first.resources?.instruction).toBe("");

    await f.runtime.send(session.id, "slow two");
    await waitFor(() => f.store.messages(session.id).filter((message) => message.role === "user").length === 2);
    const mainRole = (await f.runtime.factory.resources.list()).roles
      .find((role) => role.role === "main")!;
    await f.runtime.factory.resources.writeInstruction(
      "main", "UPDATED_INSTRUCTION", mainRole.instructionVersion,
    );
    // A queued continuation keeps the accepted actor even after the save.
    expect(main()).toHaveLength(1);
    release();
    await waitFor(() => f.store.messages(session.id).filter((message) => message.role === "assistant").length === 2);
    await waitFor(() => f.store.executions().every((execution) => execution.status !== "running"));
    expect(await f.runtime.chatCandidates(session.id, "skill", "main")).toEqual([]);
    expect(main()).toHaveLength(1);
    expect(main()[0]!.resources?.instruction).toBe("");

    await f.runtime.send(session.id, "fast three");
    await waitFor(() => f.store.messages(session.id).filter((message) => message.role === "assistant").length === 3);
    expect(main()).toHaveLength(2);
    expect(main()[1]!.resources?.instruction).toBe("UPDATED_INSTRUCTION");
    expect(main()[0]!.resources?.key).not.toBe(main()[1]!.resources?.key);
    expect(main()[0]!.sessionId).toBe(main()[1]!.sessionId);
    expect(first.sessionId).toBe(session.id);
  } finally {
    await f.runtime.close();
    f.store.close();
  }
});

it("rejects Skill content changes while a Main call is active and releases them", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const f = await fixture(async (input) => {
    if (input.role === "main") await gate;
    return "done";
  });
  try {
    const session = f.store.sessions()[0]!;
    const skill = await f.runtime.factory.resources.createSkill({
      name: "held-skill", description: "Held while running.",
    });
    await f.runtime.factory.resources.setRoleSkill(
      "main", skill.id, true, skill.selectionVersion,
    );
    const detail = await f.runtime.factory.resources.detail(skill.id);
    const skillFile = detail.tree.children!.find((child) => child.path === "SKILL.md")!;
    const sending = f.runtime.send(session.id, "hold");
    await waitFor(() => f.controlled.inputs.some((input) => input.role === "main"));
    await expect(
      f.runtime.factory.resources.saveFile(
        skill.id,
        "SKILL.md",
        "---\nname: held-skill\ndescription: Changed.\n---\n",
        skillFile.version,
      ),
    ).rejects.toMatchObject({ code: "SKILL_IN_USE" });
    // Selection and instructions are saved now and become effective at idle.
    const version = (await f.runtime.factory.resources.list()).skills
      .find((item) => item.id === skill.id)!.selectionVersion;
    await f.runtime.factory.resources.setRoleSkill("main", skill.id, true, version);
    release();
    await sending;
    await waitFor(() =>
      f.store.executions().every((execution) => execution.status !== "running"),
    );
    const saved = await f.runtime.factory.resources.saveFile(
      skill.id,
      "SKILL.md",
      "---\nname: held-skill\ndescription: Changed.\n---\n",
      skillFile.version,
    );
    expect(saved.content).toContain("Changed.");
  } finally {
    await f.runtime.close();
    f.store.close();
  }
});

it("isolates shared Skills across project runtimes and protects an active call", async () => {
  const global = await tempDir();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const a = await fixture(async () => "A done", global);
  const b = await fixture(async () => { await gate; return "B done"; }, global);
  try {
    const skill = await a.runtime.factory.resources.importSkill({
      files: Object.entries({
        "shared-kit/SKILL.md": "---\nname: shared-kit\ndescription: Shared runtime skill.\n---\n",
        "shared-kit/references/guide.md": "Shared reference",
      }).map(([path, content]) => ({ path, data: Buffer.from(content).toString("base64") })),
    });
    expect((await b.runtime.factory.resources.list()).skills.map(item => item.id)).toContain(skill.id);
    expect((await b.runtime.factory.resources.readFile(skill.id, "references/guide.md")).content).toBe("Shared reference");
    await b.runtime.factory.resources.setRoleSkill("main", skill.id, true, skill.selectionVersion);
    const aSession = a.store.sessions()[0]!, bSession = b.store.sessions()[0]!;
    expect(await a.runtime.chatCandidates(aSession.id, "skill", "shared")).toEqual([]);
    expect(await b.runtime.chatCandidates(bSession.id, "skill", "shared")).toMatchObject([{ id: skill.id }]);

    await a.runtime.send(aSession.id, "A call");
    await waitFor(() => a.controlled.inputs.some(input => input.role === "main"));
    expect(a.controlled.inputs.find(input => input.role === "main")!.resources?.skillIds).toEqual([]);
    expect(a.controlled.inputs.find(input => input.role === "main")!.resources?.skillDirs).toEqual([]);

    const detail = await a.runtime.factory.resources.detail(skill.id);
    const file = await a.runtime.factory.resources.readFile(skill.id, "SKILL.md");
    const sending = b.runtime.send(bSession.id, "B hold");
    await waitFor(() => b.controlled.inputs.some(input => input.role === "main"));
    const loaded = b.controlled.inputs.find(input => input.role === "main")!.resources!;
    expect(loaded.skillIds).toEqual([skill.id]);
    expect(loaded.skillDirs).toHaveLength(1);
    expect(await b.runtime.chatCandidates(bSession.id, "skill", "shared")).toMatchObject([{ id: skill.id }]);
    await expect(a.runtime.factory.resources.saveFile(skill.id, "SKILL.md", file.content, file.version))
      .rejects.toMatchObject({ code: "SKILL_IN_USE" });
    await expect(a.runtime.factory.resources.deleteSkill(skill.id, detail.contentVersion))
      .rejects.toMatchObject({ code: "SKILL_IN_USE" });
    release();
    await sending;
    await waitFor(() => b.store.executions().every(execution => execution.status !== "running"));
    await a.runtime.factory.resources.deleteSkill(skill.id, detail.contentVersion);
    expect(await b.runtime.chatCandidates(bSession.id, "skill", "shared")).toEqual([]);
  } finally {
    release();
    await a.runtime.close();
    await b.runtime.close();
    a.store.close();
    b.store.close();
  }
});

it("releases Worker resource use on completion, abort and failure", async () => {
  let release!: () => void;
  let gate = new Promise<void>((resolve) => { release = resolve; });
  const freshGate = () => {
    gate = new Promise<void>((resolve) => { release = resolve; });
  };
  const f = await fixture(async (input, text) => {
    if (input.role !== "worker") return "";
    const { assignment } = JSON.parse(text);
    if (assignment === "hold") await gate;
    if (assignment === "fail") throw new Error("Fixture failure");
    return "worker done";
  });
  const task = f.store.insertTask(taskFixture(f.store, {
    status: "running", worktree: f.root, changeRoot: join(f.root, "change"),
  }));
  vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
  const workerSkill = await f.runtime.factory.resources.createSkill({
    name: "worker-skill", description: "Worker selected skill.",
  });
  await f.runtime.factory.resources.setRoleSkill(
    "worker", workerSkill.id, true, workerSkill.selectionVersion,
  );
  const detail = await f.runtime.factory.resources.detail(workerSkill.id);
  try {
    const session = f.store.createSession(task.title, task.id);
    await f.runtime.send(session.id, "Inspect the team");
    await waitFor(() => f.controlled.runs.some(run => run.input.role === "taskLead"));
    const lead = f.controlled.inputs.find(input => input.role === "taskLead")!;
    const delegate = async (assignment: string) => {
      const receipt = toolData<{ assignmentIds: string[] }>(await invoke(lead, "delegate_worker",
        { name: "Held Worker", assignment, thinkingLevel: "low" }));
      return receipt.assignmentIds[0]!;
    };
    const outcome = (id: string) => f.store.workItemOutcomes(task.id, task.goalRevision).find(item => item.id === id);

    const running = await delegate("hold");
    await waitFor(() => f.store.currentActiveWorkers().length === 1);
    await expect(f.runtime.factory.resources.deleteSkill(workerSkill.id, detail.contentVersion))
      .rejects.toMatchObject({ code: "SKILL_IN_USE" });
    release();
    await waitFor(() => outcome(running)?.status === "completed");
    await f.runtime.factory.resources.deleteSkill(workerSkill.id, detail.contentVersion);

    const second = await f.runtime.factory.resources.createSkill({ name: "abort-skill", description: "Abort release." });
    await f.runtime.factory.resources.setRoleSkill("worker", second.id, true, second.selectionVersion);
    const secondDetail = await f.runtime.factory.resources.detail(second.id);
    freshGate();
    const aborted = await delegate("hold");
    await waitFor(() => f.store.currentActiveWorkers().length === 1);
    await invoke(lead, "cancel_work_item", { assignmentId: aborted, goalRevision: task.goalRevision });
    await waitFor(() => outcome(aborted)?.status === "cancelled");
    release();
    await f.runtime.factory.resources.deleteSkill(second.id, secondDetail.contentVersion);

    const third = await f.runtime.factory.resources.createSkill({ name: "failed-skill", description: "Failure release." });
    await f.runtime.factory.resources.setRoleSkill("worker", third.id, true, third.selectionVersion);
    const thirdDetail = await f.runtime.factory.resources.detail(third.id);
    const failed = await delegate("fail");
    await waitFor(() => outcome(failed)?.status === "failed");
    expect(outcome(failed)?.reason).toMatch(/Fixture failure/);
    await f.runtime.factory.resources.deleteSkill(third.id, thirdDetail.contentVersion);
  } finally {
    release();
    await f.runtime.close();
    f.store.close();
  }
});

it("releases Worker resource use when actor initialization fails", async () => {
  const f = await fixture(async () => "unused");
  const task = f.store.insertTask(taskFixture(f.store, {
    status: "running", worktree: f.root, changeRoot: join(f.root, "change"),
  }));
  const skill = await f.runtime.factory.resources.createSkill({
    name: "init-failure-skill", description: "Initialization failure.",
  });
  await f.runtime.factory.resources.setRoleSkill(
    "worker", skill.id, true, skill.selectionVersion,
  );
  const detail = await f.runtime.factory.resources.detail(skill.id);
  vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
  const original = f.controlled.factory.createActor;
  f.controlled.factory.createActor = async input => {
    if (input.role === "worker") throw new Error("Controlled initialization failure");
    return original(input);
  };
  try {
    const session = f.store.createSession(task.title, task.id);
    await f.runtime.send(session.id, "Inspect the team");
    await waitFor(() => f.controlled.runs.some(run => run.input.role === "taskLead"));
    const lead = f.controlled.inputs.find(input => input.role === "taskLead")!;
    await invoke(lead, "delegate_worker", { name: "Failing Worker", assignment: "initialization", thinkingLevel: "low" });
    await waitFor(() => f.store.workItemOutcomes(task.id, task.goalRevision).some(item =>
      item.status === "failed" && item.reason === "Controlled initialization failure"));
    expect(f.store.task(task.id)).toMatchObject({implementationStarted: false, phase: "Controlled initialization failure"});
    await f.runtime.factory.resources.deleteSkill(skill.id, detail.contentVersion);
  } finally {
    f.controlled.factory.createActor = original;
    await f.runtime.close();
    f.store.close();
  }
});
