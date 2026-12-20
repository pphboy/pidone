import { it, expect, vi } from "vitest";
import { mkdir, open, readdir, readFile, writeFile, rm, rename, symlink } from "node:fs/promises";
import { join } from "node:path";
import { BackgroundModelFailure } from "../src/server/agents.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { loadSettings } from "../src/server/config.js";
import { exists } from "../src/server/engineering.js";
import { changeReaderLimits, type ChangeFile } from "../src/shared/change-reader.js";
import { isActionSlug, isSemanticChangeName } from "../src/shared/task-identity.js";
import { exec, fixtureProposalSchema, tempDir, taskFixture, testConfig, gitProject, writeFixturePlan, reviewedProposalFixture } from "./helpers.js";
import { controlledFactory, invoke, submitReport, waitFor } from "./fakes.js";

const randomControl = vi.hoisted(() => ({ suffix: undefined as string | undefined }));
vi.mock("node:crypto", async importOriginal => {
  const original = await importOriginal<typeof import("node:crypto")>();
  return { ...original, randomBytes: (...args: unknown[]) =>
    randomControl.suffix && args[0] === 3 && args.length === 1
      ? Buffer.from(randomControl.suffix, "hex") : (original.randomBytes as Function)(...args) };
});

it("validates whole action slugs and semantic names", () => {
  expect(isActionSlug("restore-project-sidebar-on-login")).toBe(true);
  expect(isActionSlug("restore-project-sidebar-on-switch")).toBe(false);
  for (const suffix of ["\n", "\r", "\u2028", "\u2029"]) {
    expect(isActionSlug(`fix-task${suffix}`)).toBe(false);
    expect(isSemanticChangeName(`fix-task-1234ab${suffix}`)).toBe(false);
    expect(isSemanticChangeName(`fix-task-1234abcd${suffix}`)).toBe(false);
  }
  for (const value of ["fix--task-1234abcd", "fix-task-1234aB", "task-1234abcd", "fix-task-1234abc",
    "restore-project-sidebar-on-switch-1234ab", `fix-${"x".repeat(45)}-1234abcd`])
    expect(isSemanticChangeName(value)).toBe(false);
  expect(isSemanticChangeName("restore-project-sidebar-on-login-1234ab")).toBe(true);
  expect(isSemanticChangeName(`fix-${"x".repeat(44)}-1234abcd`)).toBe(true);
});

it("does not reuse a full claimed name across confirmed sessions", async () => {
  const config = testConfig(await gitProject(), await tempDir(), 4310);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "Ready");
  const runtime = new Runtime(config, store, controlled.factory);
  const first = store.sessions()[0]!, second = store.createSession("Other Main");
  const goal = { title: "Scoped", goal: "Deliver the reviewed change", criteria: ["Review the result"] };
  try {
    const a = runtime.reviewTaskScope(first.id, goal.goal);
    const b = runtime.reviewTaskScope(second.id, goal.goal);
    await runtime.answer(first.id, { questionId: a.questionId, optionIds: ["propose"], text: "" });
    await runtime.answer(second.id, { questionId: b.questionId, optionIds: ["propose"], text: "" });
    randomControl.suffix = "ce5814";
    const draft = await runtime.prepareTaskPlan(first.id, a.questionId, "fix-task");
    expect(draft.changeName).toBe("fix-task-ce5814");
    const otherPhrase = await runtime.prepareTaskPlan(first.id, a.questionId, "fix-sidebar");
    expect(otherPhrase.changeName).toBe("fix-sidebar-ce5814");
    const claim = join(config.dataDir, "planning-claims", draft.changeName, "ready.json");
    const before = await readFile(claim, "utf8");
    await writeFixturePlan(draft.writeDirectory, "Original contents");
    const contents = await readFile(join(draft.writeDirectory, "tasks.md"), "utf8");
    await expect(runtime.prepareTaskPlan(second.id, b.questionId, "fix-task")).rejects.toMatchObject({ code: "DRAFT_COLLISION" });
    expect(await exists(join(config.dataDir, "sessions", second.id, "planning", b.questionId))).toBe(false);
    expect(await readFile(claim, "utf8")).toBe(before);
    expect(await readFile(join(draft.writeDirectory, "tasks.md"), "utf8")).toBe(contents);
    await expect(runtime.publishTaskProposal(second.id, goal, b.questionId, draft.changeName)).rejects.toMatchObject({ code: "DRAFT_OWNERSHIP" });
    const { proposalId } = await runtime.publishTaskProposal(first.id, goal, a.questionId, draft.changeName);
    await expect(runtime.confirm(second.id, proposalId)).rejects.toThrow();
    const task = await runtime.confirm(first.id, proposalId);
    expect(task).toMatchObject({ id: `T-${draft.changeName}`, changeName: draft.changeName });
    randomControl.suffix = "398e9a";
    const secondDraft = await runtime.prepareTaskPlan(second.id, b.questionId, "fix-task");
    expect(secondDraft.changeName).toBe("fix-task-398e9a");
    await writeFixturePlan(secondDraft.writeDirectory, "Independent contents");
    const secondProposal = await runtime.publishTaskProposal(second.id, goal, b.questionId, secondDraft.changeName);
    const secondTask = await runtime.confirm(second.id, secondProposal.proposalId);
    expect(secondTask).toMatchObject({ id: `T-${secondDraft.changeName}`, changeName: secondDraft.changeName });
    expect(store.listTasks().map(task => task.id).sort()).toEqual([`T-${secondDraft.changeName}`, `T-${draft.changeName}`]);
    expect("changeRoot" in secondTask && await readFile(join(secondTask.changeRoot!, "tasks.md"), "utf8")).toContain("Independent contents");
    expect("changeRoot" in task && await readFile(join(task.changeRoot!, "tasks.md"), "utf8")).toBe(contents);
  } finally { randomControl.suffix = undefined; await runtime.close(); store.close(); }
});

it("enforces the planning tool schema and carries a registered prototype through publication", async () => {
  const config = testConfig(await gitProject(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "Ready");
  const runtime = new Runtime(config, store, controlled.factory);
  const main = store.sessions()[0]!;
  try {
    const sources = store.prototypeSources(main.id);
    const { prototype, writeDirectory } = runtime.prototypeFiles.prepare(main.id, "selected", "Selected", [...sources.refs.values()], sources.frozen, false);
    await writeFile(join(writeDirectory, "index.html"), '<!-- Prototype: selected\nTask: 待关联\nChanges: test\nScope: fixture\n-->\n<!doctype html><link rel="stylesheet" href="style.css"><button>Run</button><script src="app.js"></script>');
    await writeFile(join(writeDirectory, "style.css"), "button { color: red }");
    await writeFile(join(writeDirectory, "app.js"), "console.log('selected')");
    await store.publishPreview(main.id, { title: "Options", variants: [{ id: "selected", label: "Selected", prototype, format: "html" }] }, undefined, runtime.prototypeFiles);
    const { questionId } = runtime.reviewTaskScope(main.id, "Deliver selected prototype");
    await runtime.answer(main.id, { questionId, optionIds: ["propose"], text: "" });
    await runtime.send(main.id, "Ready");
    await waitFor(() => controlled.inputs.some(input => input.role === "main"));
    const input = controlled.inputs.find(item => item.role === "main")!;
    await expect(invoke(input, "prepare_task_plan", { scopeId: questionId })).rejects.toThrow();
    await expect(invoke(input, "prepare_task_plan", { scopeId: questionId, actionSlug: "restore-project-sidebar-on-switch" })).rejects.toThrow(/32.*ASCII/);
    expect(await exists(join(config.dataDir, "planning-claims"))).toBe(false);
    expect(await exists(join(config.dataDir, "sessions", main.id, "planning", questionId))).toBe(false);
    const prepared = await invoke(input, "prepare_task_plan", { scopeId: questionId, actionSlug: "fix-selected" });
    const block = prepared.content[0];
    if (block?.type !== "text") throw new Error("Missing draft");
    const draft = JSON.parse(block.text) as { changeName: string; writeDirectory: string };
    expect(draft.changeName).toMatch(/^fix-selected-[a-f0-9]{6}$/);
    await writeFixturePlan(draft.writeDirectory, "Selected prototype");
    const result = await invoke(input, "propose_task", { scopeId: questionId, changeName: draft.changeName, title: "Fix selected", goal: "Deliver selected prototype", criteria: ["Selected works"], prototypes: [prototype] });
    const proposalBlock = result.content[0];
    if (proposalBlock?.type !== "text") throw new Error("Missing proposal");
    const { proposalId } = JSON.parse(proposalBlock.text);
    expect(store.reviewProposal(main.id, proposalId)).toMatchObject({ review: { changeName: draft.changeName }, prototypes: [prototype] });
  } finally { await runtime.close(); store.close(); }
});

it.each([
  { changeName: "task-15a54db68325", semantic: false },
  { changeName: "hide-change-name-align-task-header-icons-398e9a4f", semantic: true },
])("confirms a pre-upgrade reviewed snapshot for $changeName after reopening SQLite", async ({ changeName, semantic }) => {
  const config = testConfig(await gitProject(), await tempDir(), 4310);
  const database = join(config.dataDir, "legacy-test.sqlite");
  let store = new Store(database);
  let runtime = new Runtime(config, store, controlledFactory(config, store, async () => "Ready").factory);
  const main = store.sessions()[0]!;
  const goal = { title: "Legacy", goal: "Preserve the reviewed legacy change", criteria: ["Keep its identity"] };
  try {
    const { questionId } = runtime.reviewTaskScope(main.id, goal.goal);
    await runtime.answer(main.id, { questionId, optionIds: ["propose"], text: "" });
    const cwd = join(config.dataDir, "sessions", main.id, "planning", questionId, changeName);
    const directory = await runtime.engineering.prepareDraft(cwd, changeName, new AbortController().signal);
    await writeFixturePlan(directory, "Legacy snapshot");
    if (semantic) {
      await expect(runtime.publishTaskProposal(main.id, goal, questionId, changeName)).rejects.toMatchObject({ code: "DRAFT_OWNERSHIP" });
      const claim = join(config.dataDir, "planning-claims", changeName);
      await mkdir(claim, { recursive: true });
      await writeFile(join(claim, "ready.json"), JSON.stringify({ sessionId: main.id, scopeId: questionId, changeName }));
    }
    const { proposalId } = await runtime.publishTaskProposal(main.id, goal, questionId, changeName);
    const proposal = store.reviewProposal(main.id, proposalId)!;
    expect(proposal.review?.changeName).toBe(changeName);
    delete proposal.taskId;
    delete proposal.review!.preview;
    const row = store.raw.prepare(`SELECT id FROM messages WHERE sessionId = ? AND json_extract(proposal, '$.id') = ? ORDER BY rowid DESC LIMIT 1`).get(main.id, proposalId) as { id: string };
    store.raw.prepare("UPDATE messages SET proposal = ? WHERE id = ?").run(JSON.stringify(proposal), row.id);
    store.patchSession(main.id, { pendingProposal: proposal });
    await runtime.close(); store.close();
    store = new Store(database);
    runtime = new Runtime(config, store, controlledFactory(config, store, async () => "Ready").factory);
    expect(store.session(main.id).pendingProposal?.id).toBe(proposalId);
    const task = await runtime.confirm(main.id, proposalId);
    expect(task).toMatchObject({ id: `T-${semantic ? changeName : proposalId.slice(2)}`, changeName });
    if (!("id" in task)) throw new Error("Expected a created task");
    expect(await readFile(join(task.changeRoot!, "tasks.md"), "utf8")).toContain("Legacy snapshot");
    expect((await exec("git", ["branch", "--list", `pidone/${task.id.toLowerCase()}`], { cwd: config.project })).stdout).toContain(task.id.toLowerCase());
    expect(store.reviewProposal(main.id, proposalId)?.review?.changeName).toBe(changeName);
    expect(store.task(task.id).changeName).toBe(changeName);
  } finally { await runtime.close(); store.close(); }
});

function fileText(file: ChangeFile) {
  if (file.kind !== "text" && file.kind !== "markdown")
    throw new Error(`Expected a text Change file, received ${file.kind}`);
  return file.content;
}

it("binds a published plan to its confirmed scope, session and exact task checklist", async () => {
  const config = testConfig(await gitProject(), await tempDir(), 4310);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "Ready");
  const runtime = new Runtime(config, store, controlled.factory);
  const main = store.sessions()[0]!, other = store.createSession("Other Main");
  const goal = { title: "Scoped", goal: "Deliver only the reviewed change", criteria: ["Uses the presented checklist"] };
  try {
    const { questionId } = runtime.reviewTaskScope(main.id, goal.goal);
    await expect(runtime.prepareTaskPlan(main.id, questionId, "test-task")).rejects.toMatchObject({ code: "SCOPE_REVIEW_REQUIRED" });
    await runtime.answer(main.id, { questionId, optionIds: ["propose"], text: "" });
    expect(store.listTasks()).toEqual([]);
    await expect(runtime.prepareTaskPlan(other.id, questionId, "test-task")).rejects.toMatchObject({ code: "SCOPE_REVIEW_REQUIRED" });
    for (const invalid of ["fix", "Fix-task", "fix--task", "fix/task", "fix-task\n", "restore-project-sidebar-on-switch"])
      await expect(runtime.prepareTaskPlan(main.id, questionId, invalid)).rejects.toThrow(/32.*ASCII/);
    expect(await exists(join(config.dataDir, "planning-claims"))).toBe(false);
    expect(await exists(join(config.dataDir, "sessions", main.id, "planning", questionId))).toBe(false);
    const draft = await runtime.prepareTaskPlan(main.id, questionId, "restore-project-sidebar-on-login");
    expect(draft.changeName).toMatch(/^restore-project-sidebar-on-login-[a-f0-9]{6}$/);
    expect(draft.changeName).toHaveLength(39);
    expect((await exec("git", ["status", "--porcelain"], { cwd: config.project })).stdout).toBe("");
    expect(await exists(join(config.project, ".pidone/worktrees"))).toBe(false);
    await expect(runtime.publishTaskProposal(main.id, goal, questionId, draft.changeName))
      .rejects.toMatchObject({ code: "PLAN_NOT_READY" });
    const claim = join(config.dataDir, "planning-claims", draft.changeName);
    const claimRecord = await readFile(join(claim, "ready.json"), "utf8");
    await writeFile(join(claim, "ready.json"), JSON.stringify({ sessionId: other.id, scopeId: questionId, changeName: draft.changeName }));
    await expect(runtime.publishTaskProposal(main.id, goal, questionId, draft.changeName)).rejects.toMatchObject({ code: "DRAFT_OWNERSHIP" });
    await writeFile(join(claim, "ready.json"), claimRecord);
    const movedDraft = `${draft.cwd}-moved`;
    await rename(draft.cwd, movedDraft);
    await symlink(movedDraft, draft.cwd, "dir");
    await expect(runtime.publishTaskProposal(main.id, goal, questionId, draft.changeName)).rejects.toMatchObject({ code: "DRAFT_OWNERSHIP" });
    await rm(draft.cwd);
    await rename(movedDraft, draft.cwd);
    await writeFixturePlan(draft.writeDirectory, "First review");
    await rm(join(draft.writeDirectory, "design.md"));
    const checklist = join(draft.writeDirectory, "tasks.md");
    await writeFile(checklist, "- [ ]\n");
    await expect(runtime.publishTaskProposal(main.id, goal, questionId, draft.changeName)).rejects.toThrow();
    await writeFile(checklist, "- [ ] First review\n");
    const first = await runtime.publishTaskProposal(main.id, goal, questionId, draft.changeName);
    await writeFile(checklist, "- [ ] Final review\n");
    const current = await runtime.publishTaskProposal(main.id, goal, questionId, draft.changeName);
    expect(await runtime.readProposalFile(main.id, first.proposalId, "tasks.md")).toMatchObject({ content: "- [ ] First review\n" });
    await expect(runtime.readProposalFile(other.id, current.proposalId, "tasks.md")).rejects.toMatchObject({ code: "PROPOSAL_FILE_NOT_FOUND" });
    await expect(runtime.readProposalFile(main.id, current.proposalId, "../tasks.md")).rejects.toMatchObject({ code: "PROPOSAL_FILE_NOT_FOUND" });
    await expect(runtime.confirm(main.id, first.proposalId)).rejects.toMatchObject({ code: "PROPOSAL_CHANGED" });
    await runtime.send(main.id, "确认目标并执行");
    expect(store.listTasks()).toEqual([]);
    const branch = `pidone/t-${draft.changeName}`;
    await exec("git", ["branch", branch], { cwd: config.project });
    await expect(runtime.confirm(main.id, current.proposalId)).rejects.toMatchObject({ code: "WORKTREE_PATH" });
    expect((await exec("git", ["rev-parse", "--verify", `refs/heads/${branch}`], { cwd: config.project })).stdout.trim()).toBeTruthy();
    expect(store.listTasks()).toEqual([]);
    await exec("git", ["branch", "-D", branch], { cwd: config.project });
    const task = await runtime.confirm(main.id, current.proposalId);
    expect(task).toMatchObject({ id: `T-${draft.changeName}`, changeName: draft.changeName });
    expect("id" in task && task.id).toHaveLength(41);
    expect("changeRoot" in task && await readFile(join(task.changeRoot!, "tasks.md"), "utf8")).toBe("- [ ] Final review\n");
    expect(store.listTasks()).toHaveLength(1);
    expect(await runtime.readProposalFile(main.id, current.proposalId, "tasks.md")).toMatchObject({ content: "- [ ] Final review\n" });
  } finally { await runtime.close(); store.close(); }
});

it("keeps the reviewed mixed checklist and goal intact when the lead separates acceptance stages", async () => {
  const config = testConfig(await gitProject(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const original = "Repair the button and click the integrated application";
  const criteria = ["After integration the button must show Ready"];
  const controlled = controlledFactory(config, store, async (input, text, signal) => {
    if (input.role !== "taskLead") return "ready";
    const { scope } = JSON.parse(text);
    expect(scope.todos).toMatchObject([{ text: original, done: false }]);
    await writeFile(join(scope.task.changeRoot, "tasks.md"), "- [ ] Repair and test the button\n\n" + criteria[0]);
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  try {
    const main = store.sessions()[0]!;
    const { questionId } = runtime.reviewTaskScope(main.id, original);
    store.answerQuestion(main.id, questionId, "按此范围拟提案");
    const draft = await runtime.prepareTaskPlan(main.id, questionId, "test-task");
    await writeFixturePlan(draft.writeDirectory, original);
    const { proposalId } = await runtime.publishTaskProposal(main.id, { title: "Button", goal: original, criteria }, questionId, draft.changeName);
    await runtime.confirm(main.id, proposalId);
    const task = store.listTasks()[0]!;
    await expect.poll(async () => (await runtime.view(task.id)).todos[0]?.text).toBe("Repair and test the button");
    expect(store.task(task.id)).toMatchObject({ goalRevision: 1, criteria });
    expect(fileText(await runtime.readProposalFile(main.id, proposalId, "tasks.md"))).toContain(original);
    expect((await runtime.view(task.id)).todos).toMatchObject([{ done: false }]);
  } finally { await runtime.close(); store.close(); }
});

it("fixes a proposal preview to its published bytes without widening install or todos", async () => {
  const config = testConfig(await gitProject(), await tempDir(), 4310);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "Ready");
  const runtime = new Runtime(config, store, controlled.factory);
  const app = await buildServer(config, store, { logger: false, snapshot: () => runtime.snapshot() });
  registerRuntimeRoutes(app, runtime);
  const headers = { host: "127.0.0.1:4310" };
  const main = store.sessions()[0]!, other = store.createSession("Other Main");
  const goal = { title: "Fixed preview", goal: "Keep the published Change readable", criteria: ["Preview stays fixed"] };
  try {
    const { questionId } = runtime.reviewTaskScope(main.id, goal.goal);
    await runtime.answer(main.id, { questionId, optionIds: ["propose"], text: "" });
    const draft = await runtime.prepareTaskPlan(main.id, questionId, "test-task");
    await writeFixturePlan(draft.writeDirectory, "Hand off the reviewed item");
    await mkdir(join(draft.writeDirectory, "notes"));
    await mkdir(join(draft.writeDirectory, "assets"));
    await writeFile(join(draft.writeDirectory, "notes/evidence.txt"), "Captured evidence\n");
    await writeFile(join(draft.writeDirectory, "notes/nested.md"), "# Notes\n\n- [ ] Extra, not a task\n");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    await writeFile(join(draft.writeDirectory, "assets/flow.png"), png);
    await writeFile(join(draft.writeDirectory, "binary.dat"), Buffer.from([0, 1, 2, 3]));
    await writeFile(join(draft.writeDirectory, "large.txt"), Buffer.alloc(changeReaderLimits.maxTextBytes + 1, 97));
    runtime.factory.modelSettingsStore.save({
      protocol: "anthropic", baseUrl: "http://127.0.0.1:9", modelId: "test", apiKey: "a", expectedRevision: 0,
    });
    await writeFile(join(draft.writeDirectory, "notes/usage.txt"), "Main / Task / Chat\n");
    const published = await runtime.publishTaskProposal(main.id, goal, questionId, draft.changeName);
    const review = store.reviewProposal(main.id, published.proposalId)!.review!;
    expect(review.files.map(file => file.path).sort()).toEqual([".openspec.yaml", "design.md", "proposal.md", "tasks.md"]);
    expect(review.preview).toMatchObject({ version: published.proposalId, trackedPath: "tasks.md" });
    expect(review.preview!.files.find(file => file.path === "binary.dat")).toMatchObject({ unavailable: "unsupported" });
    expect(review.preview!.files.find(file => file.path === "large.txt")).toMatchObject({ unavailable: "too-large" });
    expect(await runtime.readProposalFile(main.id, published.proposalId, "notes/usage.txt"))
      .toEqual({ path: "notes/usage.txt", kind: "text", content: "Main / Task / Chat\n" });

    const directory = await runtime.readProposalChange(main.id, published.proposalId);
    expect(directory).toEqual({
      source: "proposal",
      version: published.proposalId,
      files: ["assets/flow.png", ".openspec.yaml", "binary.dat", "design.md", "large.txt", "notes/evidence.txt", "notes/nested.md", "notes/usage.txt", "proposal.md", "tasks.md"]
        .sort().map(path => ({ path })),
      trackedPath: "tasks.md",
      limited: false,
    });
    expect(directory).not.toHaveProperty("legacy");
    expect(fileText(await runtime.readProposalFile(main.id, published.proposalId, ".openspec.yaml")))
      .toBe("schema: spec-driven\nskip_specs: true\n");
    expect(await runtime.readProposalFile(main.id, published.proposalId, "notes/evidence.txt"))
      .toEqual({ path: "notes/evidence.txt", kind: "text", content: "Captured evidence\n" });
    expect(await runtime.readProposalFile(main.id, published.proposalId, "tasks.md"))
      .toEqual({ path: "tasks.md", kind: "markdown", content: "# Tasks\n\n- [ ] Hand off the reviewed item\n" });
    expect(await runtime.readProposalFile(main.id, published.proposalId, "assets/flow.png"))
      .toEqual({ path: "assets/flow.png", kind: "image", mimeType: "image/png", base64: png.toString("base64") });
    expect(await runtime.readProposalFile(main.id, published.proposalId, "binary.dat"))
      .toEqual({ path: "binary.dat", kind: "unavailable", reason: "unsupported" });
    expect(await runtime.readProposalFile(main.id, published.proposalId, "large.txt"))
      .toEqual({ path: "large.txt", kind: "unavailable", reason: "too-large" });
    const snapshot = join(config.dataDir, "sessions", main.id, "proposal-reviews", published.proposalId);
    expect(await exists(join(snapshot, "binary.dat"))).toBe(false);
    expect(await exists(join(snapshot, "large.txt"))).toBe(false);
    expect(await exists(join(snapshot, "notes/usage.txt"))).toBe(true);

    const routeDirectory = await app.inject({
      url: `/api/projects/P-000000000001/sessions/${main.id}/proposals/${published.proposalId}/change`, headers,
    });
    expect(routeDirectory.statusCode).toBe(200);
    expect(routeDirectory.headers["cache-control"]).toBe("no-store");
    expect(routeDirectory.json()).toEqual(directory);
    const routeFile = await app.inject({
      url: `/api/projects/P-000000000001/sessions/${main.id}/proposals/${published.proposalId}/file?path=tasks.md`, headers,
    });
    expect(routeFile.statusCode).toBe(200);
    expect(routeFile.headers["cache-control"]).toBe("no-store");
    expect(routeFile.json()).toEqual({ path: "tasks.md", kind: "markdown", content: "# Tasks\n\n- [ ] Hand off the reviewed item\n" });

    await expect(runtime.readProposalChange(other.id, published.proposalId))
      .rejects.toMatchObject({ code: "PROPOSAL_NOT_FOUND" });
    await expect(runtime.readProposalFile(other.id, published.proposalId, "tasks.md"))
      .rejects.toMatchObject({ code: "PROPOSAL_FILE_NOT_FOUND" });
    const wrongDirectory = await app.inject({
      url: `/api/projects/P-000000000001/sessions/${other.id}/proposals/${published.proposalId}/change`, headers,
    });
    expect(wrongDirectory.statusCode).toBe(404);
    expect(wrongDirectory.json()).toMatchObject({ code: "PROPOSAL_NOT_FOUND" });
    const wrongFile = await app.inject({
      url: `/api/projects/P-000000000001/sessions/${other.id}/proposals/${published.proposalId}/file?path=tasks.md`, headers,
    });
    expect(wrongFile.statusCode).toBe(404);
    expect(wrongFile.json()).toMatchObject({ code: "PROPOSAL_FILE_NOT_FOUND" });
    const missing = await app.inject({
      url: `/api/projects/P-000000000001/sessions/${main.id}/proposals/${published.proposalId}/file?path=missing.md`, headers,
    });
    expect(missing.statusCode).toBe(404);

    // Draft changes after publication do not alter the fixed directory or bytes.
    await writeFile(join(draft.writeDirectory, "tasks.md"), "# Tasks\n\n- [ ] Draft after publication\n");
    await writeFile(join(draft.writeDirectory, "later.md"), "# Later\n");
    await rm(join(draft.writeDirectory, "notes/evidence.txt"));
    expect(fileText(await runtime.readProposalFile(main.id, published.proposalId, "tasks.md")))
      .toBe("# Tasks\n\n- [ ] Hand off the reviewed item\n");
    expect(fileText(await runtime.readProposalFile(main.id, published.proposalId, "notes/evidence.txt")))
      .toBe("Captured evidence\n");
    expect((await runtime.readProposalChange(main.id, published.proposalId)).files.map(file => file.path))
      .not.toContain("later.md");

    // The real handoff still installs only the reviewed schema files and uses
    // the same captured bytes; extra previews stay out of the Task and TODOs.
    const confirmed = await runtime.confirm(main.id, published.proposalId);
    if (!("changeRoot" in confirmed)) throw new Error("Task was not created");
    const task = confirmed;
    expect(task.changeRoot).toBeTruthy();
    for (const file of review.files) {
      const view = await runtime.readProposalFile(main.id, published.proposalId, file.path);
      if (view.kind === "text" || view.kind === "markdown")
        expect(await readFile(join(task.changeRoot!, file.path), "utf8")).toBe(view.content);
    }
    for (const extra of ["notes/evidence.txt", "notes/nested.md", "notes/usage.txt", "assets/flow.png", "binary.dat", "large.txt"])
      expect(await exists(join(task.changeRoot!, extra))).toBe(false);
    expect((await runtime.view(task.id)).todos.map(todo => todo.text))
      .toEqual(["Hand off the reviewed item"]);

    // Changes in the Task worktree stay on the Task source and never feed the proposal.
    await writeFile(join(task.changeRoot!, "tasks.md"), "# Tasks\n\n- [ ] Changed after handoff\n");
    await writeFile(join(task.changeRoot!, "worktree-only.md"), "# Worktree only\n");
    expect(fileText(await runtime.readProposalFile(main.id, published.proposalId, "tasks.md")))
      .toBe("# Tasks\n\n- [ ] Hand off the reviewed item\n");
    const proposalAfter = await runtime.readProposalChange(main.id, published.proposalId);
    expect(proposalAfter.files.map(file => file.path)).not.toContain("worktree-only.md");
    const taskDirectory = await runtime.changeDirectory(task.id);
    expect(taskDirectory).toMatchObject({ source: "worktree" });
    expect(taskDirectory.version).not.toContain(task.worktree!);
    expect(taskDirectory.files.map(file => file.path)).toContain("worktree-only.md");
  } finally { await app.close(); await runtime.close(); store.close(); }
});

it("keeps an older proposal on its saved list without rescuing it from live files", async () => {
  const config = testConfig(await gitProject(), await tempDir(), 4310);
  const store = new Store(":memory:");
  const runtime = new Runtime(config, store, controlledFactory(config, store, async () => "Ready").factory);
  const main = store.sessions()[0]!;
  const goal = { title: "Legacy preview", goal: "Read only the older saved files", criteria: ["No live fallback"] };
  try {
    const { questionId } = runtime.reviewTaskScope(main.id, goal.goal);
    await runtime.answer(main.id, { questionId, optionIds: ["propose"], text: "" });
    const draft = await runtime.prepareTaskPlan(main.id, questionId, "test-task");
    await writeFixturePlan(draft.writeDirectory, "Older saved item");
    const published = await runtime.publishTaskProposal(main.id, goal, questionId, draft.changeName);
    const row = store.raw.prepare(`SELECT id, proposal FROM messages WHERE sessionId = ?
      AND json_extract(proposal, '$.id') = ? ORDER BY rowid DESC LIMIT 1`)
      .get(main.id, published.proposalId) as { id: string; proposal: string };
    const stored = JSON.parse(row.proposal) as { review: { preview?: unknown } };
    delete stored.review.preview;
    store.raw.prepare("UPDATE messages SET proposal = ? WHERE id = ?")
      .run(JSON.stringify(stored), row.id);

    expect(await runtime.readProposalChange(main.id, published.proposalId)).toEqual({
      source: "proposal",
      version: published.proposalId,
      files: ["design.md", "proposal.md", "tasks.md"].map(path => ({ path })),
      trackedPath: "tasks.md",
      limited: false,
      legacy: true,
    });
    await expect(runtime.readProposalFile(main.id, published.proposalId, ".openspec.yaml"))
      .rejects.toMatchObject({ code: "PROPOSAL_FILE_NOT_FOUND" });
    expect(fileText(await runtime.readProposalFile(main.id, published.proposalId, "tasks.md")))
      .toBe("# Tasks\n\n- [ ] Older saved item\n");

    await writeFile(join(draft.writeDirectory, "live.md"), "# Live draft\n");
    await writeFile(join(draft.writeDirectory, "tasks.md"), "# Tasks\n\n- [ ] Live draft\n");
    const snapshot = join(config.dataDir, "sessions", main.id, "proposal-reviews", published.proposalId);
    await rm(join(snapshot, "design.md"));
    await expect(runtime.readProposalFile(main.id, published.proposalId, "live.md"))
      .rejects.toMatchObject({ code: "PROPOSAL_FILE_NOT_FOUND" });
    expect((await runtime.readProposalChange(main.id, published.proposalId)).files.map(file => file.path))
      .toEqual(["design.md", "proposal.md", "tasks.md"]);
    expect(await runtime.readProposalFile(main.id, published.proposalId, "design.md"))
      .toEqual({ path: "design.md", kind: "unavailable", reason: "unreadable" });
    expect(fileText(await runtime.readProposalFile(main.id, published.proposalId, "tasks.md")))
      .toBe("# Tasks\n\n- [ ] Older saved item\n");
  } finally { await runtime.close(); store.close(); }
});

it("starts three confirmed TaskLeads in separate worktrees while earlier leads are still running", async () => {
  const config = testConfig(await gitProject(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "main") return "Understanding acknowledged";
    await new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  try {
    const main = store.sessions()[0]!;
    await reviewedProposalFixture(runtime, main.id, { title: "Scope", goal: "Confirmed goal", criteria: ["Works"] });
    const id = store.session(main.id).pendingProposal!.id;
    await runtime.send(main.id, "确认");
    await waitFor(() => controlled.runs.some(run => run.text === "确认"));
    expect(store.listTasks()).toEqual([]);
    expect(store.session(main.id).pendingProposal?.id).toBe(id);
    await runtime.send(main.id, "确认目标并执行");
    expect(store.listTasks()).toHaveLength(0);
    await runtime.confirm(main.id, id);
    expect(store.listTasks()).toHaveLength(1);
    const task = store.listTasks()[0]!;
    await waitFor(() => controlled.runs.some(run => run.input.role === "taskLead"), 15_000);
    const start = controlled.runs.find(run => run.input.role === "taskLead")!;
    expect(JSON.parse(start.text)).toMatchObject({ event: "task_start", scope: { task: { id: task.id } } });
    await expect(runtime.confirm(main.id, id)).rejects.toThrow("摘要已变化");
    expect(store.listTasks()).toHaveLength(1);

    const tasks = [task];
    const starts = () => controlled.runs.filter(run => run.input.role === "taskLead");
    for (const title of ["B", "C"]) {
      const next = await reviewedProposalFixture(runtime, main.id, { title, goal: title, criteria: ["Works"] });
      const confirmation = runtime.confirm(main.id, next.proposalId);
      await expect(runtime.confirm(main.id, next.proposalId)).rejects.toMatchObject({ code: "TASK_CONFIRMATION_IN_PROGRESS" });
      await confirmation;
      const created = store.listTasks().find(item => item.title === title)!;
      tasks.push(created);
      await waitFor(() => starts().some(run => run.input.taskId === created.id), 15_000);
      expect(store.session(main.id).pendingProposal).toBeNull();
      expect(store.sessions().filter(session => session.taskId === created.id)).toHaveLength(1);
      expect(store.messages(main.id).filter(message => message.role === "system" && message.taskId === created.id)).toHaveLength(1);
    }
    expect(store.listTasks()).toHaveLength(3);
    expect(store.listTasks().every(item => item.status === "running")).toBe(true);
    expect(await exists(join(config.dataDir, "worktrees"))).toBe(false);
    const registered = await exec("git", ["worktree", "list", "--porcelain"], { cwd: config.project });
    for (const created of tasks) {
      const worktree = join(config.project, ".pidone/worktrees", created.id);
      const changeRoot = join(worktree, "openspec/changes", created.changeName);
      const started = starts().find(run => run.input.taskId === created.id)!;
      expect(registered.stdout).toContain(`worktree ${worktree}\n`);
      expect(started.input.cwd).toBe(worktree);
      expect(JSON.parse(started.text)).toMatchObject({ event: "task_start", scope: { task: { worktree, changeRoot } } });
      expect(await exists(join(changeRoot, ".openspec.yaml"))).toBe(true);
    }

    // Pausing B triggers another scheduling pass while A and C keep working.
    const thirdJob = runtime.scope(tasks[2]!.id).job;
    await runtime.pause(tasks[1]!.id);
    expect(runtime.scope(tasks[2]!.id).job).toBe(thirdJob);
    expect(starts().map(run => run.input.taskId)).toEqual(tasks.map(item => item.id));
  } finally { await runtime.close(); store.close(); }
});

it("keeps confirmation pending until its worktree has a readable OpenSpec config", async () => {
  const project = await gitProject();
  const config = testConfig(project, await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "Ready");
  const runtime = new Runtime(config, store, controlled.factory);
  const hook = join(project, ".git/hooks/post-checkout");
  await writeFile(hook, "#!/bin/sh\nmkdir -p dist\nprintf 'local output' > dist/keep.txt\nrm openspec/config.yaml\nexit 1\n", { mode: 0o700 });
  try {
    const main = store.sessions()[0]!;
    const pending = await reviewedProposalFixture(runtime, main.id, { title: "Retry", goal: "Prepare the worktree", criteria: ["Works"] });
    await expect(runtime.confirm(main.id, pending.proposalId)).rejects.toMatchObject({
      code: "WORKTREE_PREPARE_FAILED",
    });
    expect(store.listTasks()).toEqual([]);
    expect(store.session(main.id).pendingProposal?.id).toBe(pending.proposalId);
    expect(store.messages(main.id).filter(message => message.taskId || message.role === "user" && !message.replyToQuestionId)).toEqual([]);
    const worktrees = join(project, ".pidone/worktrees");
    const entries = await readdir(worktrees);
    expect(entries).toHaveLength(1);
    const worktree = join(worktrees, entries[0]!);
    expect(await readFile(join(worktree, "dist/keep.txt"), "utf8")).toBe("local output");

    await rm(hook);
    const configPath = join(worktree, "openspec/config.yaml");
    await expect(runtime.confirm(main.id, pending.proposalId)).rejects.toMatchObject({ code: "WORKTREE_PREPARE_FAILED" });
    expect(store.listTasks()).toEqual([]);
    expect(store.session(main.id).pendingProposal?.id).toBe(pending.proposalId);
    expect(store.messages(main.id).filter(message => message.taskId || message.role === "user" && !message.replyToQuestionId)).toEqual([]);

    await writeFile(configPath, await readFile(join(project, "openspec/config.yaml"), "utf8"));
    const created = await runtime.confirm(main.id, pending.proposalId);
    expect(created).toMatchObject({ worktree });
    expect(store.listTasks().map(task => task.id)).toEqual([expect.stringMatching(/^T-test-task-/)]);
    expect(await readdir(worktrees)).toEqual(entries);
    expect(await readFile(join(worktree, "dist/keep.txt"), "utf8")).toBe("local output");
  } finally { await runtime.close(); store.close(); }
});

it("discards an unpublished clean checkout when the goal is replaced during preparation", async () => {
  const project = await gitProject();
  const config = testConfig(project, await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "Ready");
  const runtime = new Runtime(config, store, controlled.factory);
  try {
    const main = store.sessions()[0]!;
    const goal = { title: "Old goal", goal: "Prepare the first option", criteria: ["Works"] };
    const pending = await reviewedProposalFixture(runtime, main.id, goal);
    const prepare = runtime.engineering.prepareWorkspace.bind(runtime.engineering);
    vi.spyOn(runtime.engineering, "prepareWorkspace").mockImplementationOnce(async (id, signal) => {
      const ready = await prepare(id, signal);
      await reviewedProposalFixture(runtime, main.id, { ...goal, title: "New goal" });
      return ready;
    });

    await expect(runtime.confirm(main.id, pending.proposalId)).rejects.toMatchObject({ code: "PROPOSAL_CHANGED" });
    expect(store.session(main.id).pendingProposal?.title).toBe("New goal");
    expect(store.listTasks()).toEqual([]);
    expect(await readdir(join(project, ".pidone/worktrees"))).toEqual([]);
    const refs = await exec("git", ["branch", "--list", "pidone/*"], { cwd: project });
    expect(refs.stdout).toBe("");
  } finally { await runtime.close(); store.close(); }
});

it("can retry the same proposal after an artifact write fails partway", async () => {
  const project = await gitProject();
  const config = testConfig(project, await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const runtime = new Runtime(config, store, controlledFactory(config, store, async () => "Ready").factory);
  try {
    const main = store.sessions()[0]!;
    const { proposalId } = await reviewedProposalFixture(runtime, main.id, {
      title: "Retry", goal: "Exercise the reviewed artifact handoff", criteria: ["The same proposal can be retried"],
    });
    const pending = store.session(main.id).pendingProposal!;
    const taskId = "T-" + pending.review!.changeName;
    const directory = join(project, ".pidone", "worktrees", taskId);
    const probe = await open(join(config.dataDir, "fault-injection-probe"), "wx");
    const handleType = Object.getPrototypeOf(probe) as typeof probe;
    await probe.close();
    const write = handleType.writeFile;
    const fail = vi.spyOn(handleType, "writeFile").mockImplementationOnce(async function (this: typeof probe, bytes) {
      expect(Buffer.isBuffer(bytes)).toBe(true);
      await write.call(this, (bytes as Buffer).subarray(0, 4));
      throw Object.assign(new Error("Controlled partial write"), { code: "ENOSPC" });
    });
    try {
      await expect(runtime.confirm(main.id, proposalId)).rejects.toThrow("Controlled partial write");
      expect(fail).toHaveBeenCalledTimes(1);
    } finally { fail.mockRestore(); }
    expect(store.listTasks()).toEqual([]);
    expect(store.session(main.id).pendingProposal?.id).toBe(proposalId);
    expect(await exists(directory)).toBe(false);
    const result = await runtime.confirm(main.id, proposalId);
    expect(result).toMatchObject({ id: taskId, changeName: pending.review!.changeName });
    const first = pending.review!.files[0]!.path;
    expect(await readFile(join(directory, "openspec", "changes", pending.review!.changeName, first), "utf8"))
      .toBe(fileText(await runtime.readProposalFile(main.id, proposalId, first)));
  } finally { await runtime.close(); store.close(); }
});

for (const stopping of ["pause", "session", "close"] as const) {
  it(`waits for a goal-update TaskLead still initializing before ${stopping} completes`, async () => {
    const config = testConfig(await tempDir(), await tempDir(), 4310);
    await loadSettings(config);
    const store = new Store(":memory:");
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const controlled = controlledFactory(config, store, async (input, _text, signal) => {
      if (input.role === "taskLead" && !signal.aborted) {
        await writeFile(join(input.cwd, "late-write.txt"), "must not happen");
      }
      return "";
    });
    const original = controlled.factory.createActor.bind(controlled.factory);
    let initializing = false;
    controlled.factory.createActor = async input => {
      if (input.role === "taskLead") { initializing = true; await gate; }
      return original(input);
    };
    const runtime = new Runtime(config, store, controlled.factory);
    const changeRoot = join(config.project, "openspec/changes/existing");
    vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
    await mkdir(changeRoot, { recursive: true });
    await writeFile(join(changeRoot, "proposal.md"), "Old goal");
    const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
    vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
    const resume = vi.spyOn(runtime, "resume");
    try {
      const update = runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "New", goal: "New goal", criteria: ["Works"] });
      const result = update.then(() => null, error => error);
      await waitFor(() => initializing);
      let stopped = false;
      const leadSession = store.sessions().find(item => item.taskId === task.id)!.id;
      const stop = (stopping === "pause" ? runtime.pause(task.id)
        : stopping === "session" ? runtime.stopSession(leadSession) : runtime.close()).then(() => { stopped = true; });
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(stopped).toBe(false);
      release();
      await stop;
      expect(await result).toBeInstanceOf(Error);
      expect(await exists(join(config.project, "late-write.txt"))).toBe(false);
      expect(await readFile(join(changeRoot, "proposal.md"), "utf8")).toBe("Old goal");
      expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
      expect(runtime.scope(task.id).workerJobs.size).toBe(0);
      expect(resume).not.toHaveBeenCalled();
    } finally { release(); await runtime.close(); store.close(); }
  });
}

function testGate() {
  let resolve!: () => void;
  const promise = new Promise<void>(accept => { resolve = accept; });
  return { promise, resolve };
}

it.each(["pause", "session", "close"] as const)("cancels pending goal updates during model resolution on %s", async stopping => {
  const config = testConfig(await gitProject(), await tempDir(), 4310);
  const store = new Store(":memory:");
  const root = join(config.project, "openspec/changes/existing");
  await writeFixturePlan(root);
  const file = join(root, "proposal.md");
  const originalPlan = await readFile(file, "utf8");
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.name.includes("目标更新")) {
      await writeFile(file, "Revised proposal");
      await invoke(input, "complete_plan_update", { summary: "Updated" }, signal);
    }
    return "";
  });
  const reached = testGate();
  const release = testGate();
  const resolveModel = controlled.factory.resolveModel.bind(controlled.factory);
  vi.spyOn(controlled.factory, "resolveModel").mockImplementation(async (...args) => {
    if (args[0] === "taskLead") {
      reached.resolve();
      await release.promise;
    }
    return resolveModel(...args);
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const schedule = vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot: root }));
  const session = store.createSession(task.title, task.id);
  const revise = () => runtime.changeGoal(task.originMainSessionId, task.id, 1,
    { title: "Revised", goal: "New confirmed goal", criteria: ["Updated UI"] });
  try {
    const first = revise();
    await reached.promise;
    const updates = Promise.allSettled([first, revise()]);
    const stopped = stopping === "pause" ? runtime.pause(task.id)
      : stopping === "session" ? runtime.stopSession(session.id) : runtime.close();
    if (stopping === "close") release.resolve();
    await stopped;
    release.resolve();
    expect((await updates).map(result => result.status)).toEqual(["rejected", "rejected"]);
    expect(controlled.inputs.filter(input => input.name.includes("目标更新"))).toHaveLength(0);
    expect(await readFile(file, "utf8")).toBe(originalPlan);
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
    expect(schedule).not.toHaveBeenCalled();
  } finally { release.resolve(); await runtime.close(); store.close(); }
});

it.each(["preparing", "writing", "waiting", "validation", "committed"] as const)("preserves the correct revision when pausing a %s goal update", async phase => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  const root = join(config.project, "openspec/changes/existing");
  await writeFixturePlan(root);
  const originalPlan = await readFile(join(root, "proposal.md"), "utf8");
  const store = new Store(":memory:");
  const reached = testGate();
  const release = testGate();
  const file = join(root, "proposal.md");
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.name.includes("目标更新")) {
      await writeFile(file, "Revised proposal");
      if (phase === "writing") {
        reached.resolve();
        await release.promise;
        signal.throwIfAborted();
        await writeFile(file, "Late edit");
      }
      if (phase === "waiting") {
        await invoke(input, "ask_user", { question: "Which title?", kind: "text" }, signal);
      } else {
        await invoke(input, "complete_plan_update", { summary: "Updated" }, signal);
      }
    }
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot: root }));
  const session = store.createSession(task.title, task.id);
  const schedule = vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  const content = runtime.engineering.planContent.bind(runtime.engineering);
  vi.spyOn(runtime.engineering, "planContent").mockImplementation(async (...args) => {
    if (phase === "preparing") { reached.resolve(); await release.promise; }
    return content(...args);
  });
  vi.spyOn(runtime.engineering, "refresh").mockResolvedValue(task);
  vi.spyOn(runtime.engineering, "cli").mockImplementation(async () => {
    if (phase === "validation") { reached.resolve(); await release.promise; }
    return "{}";
  });
  // A Task event is published synchronously when the new revision becomes visible.
  const off = store.onEvent(event => {
    if (phase === "committed" && event.taskId === task.id && store.task(task.id).goalRevision === 2) reached.resolve();
  });
  try {
    const update = runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "New", goal: "New goal", criteria: ["Works"] });
    const result = Promise.allSettled([update]);
    if (phase === "waiting") {
      await waitFor(() => !!store.session(session.id).pendingQuestionId &&
        store.executions(task.id).some(exec => exec.role === "taskLead" && exec.status === "completed"));
    } else await reached.promise;
    const stopping = runtime.pause(task.id);
    release.resolve();
    await stopping;
    const committed = phase === "committed";
    expect((await result)[0]?.status).toBe(committed ? "fulfilled" : "rejected");
    expect(store.task(task.id)).toMatchObject({ id: task.id, changeName: task.changeName, changeRoot: task.changeRoot, status: "paused", goalRevision: committed ? 2 : 1 });
    expect(await readFile(file, "utf8")).toBe(phase === "preparing" ? originalPlan : "Revised proposal");
    expect(schedule).not.toHaveBeenCalled();
    if (committed) {
      await runtime.resume(task.id);
      expect(schedule).toHaveBeenCalledTimes(1);
    } else await expect(runtime.resume(task.id)).rejects.toMatchObject({ code: "PLAN_UPDATE_INCOMPLETE" });
  } finally { off(); release.resolve(); await runtime.close(); store.close(); }
});

it("keeps the old goal paused when its planner fails", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "taskLead") throw new Error("Actual planner failure");
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const changeRoot = join(config.project, "openspec/changes/existing");
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  await mkdir(changeRoot, { recursive: true });
  await writeFile(join(changeRoot, "proposal.md"), "Old goal");
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
  try {
    await expect(runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "New", goal: "New goal", criteria: ["Works"] })).rejects.toThrow("Actual planner failure");
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
    expect(runtime.scope(task.id).workerJobs.size).toBe(0);
    expect(runtime.scope(task.id).control).toBeUndefined();
  } finally { await runtime.close(); store.close(); }
});

it("releases goal-update control when the lead cannot initialize", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "");
  controlled.factory.createActor = async () => { throw new Error("Harness initialization failed"); };
  const runtime = new Runtime(config, store, controlled.factory);
  const changeRoot = join(config.project, "openspec/changes/existing");
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  await mkdir(changeRoot, { recursive: true });
  await writeFile(join(changeRoot, "proposal.md"), "Old goal");
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
  try {
    await expect(runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "New", goal: "New goal", criteria: ["Works"] })).rejects.toThrow("Harness initialization failed");
    expect(runtime.scope(task.id).control).toBeUndefined();
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
  } finally { await runtime.close(); store.close(); }
});

for (const phase of ["preparation", "initialization", "writing", "validation", "finalization"] as const) {
  it(`rejects resume during goal-update ${phase} and resumes the new goal after completion`, async () => {
    const config = testConfig(await tempDir(), await tempDir(), 4310);
    await loadSettings(config);
    const store = new Store(":memory:");
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let reached = false;
    const hold = async (at: typeof phase) => {
      if (phase === at) { reached = true; await gate; }
    };
    const controlled = controlledFactory(config, store, async (input, _text, signal) => {
      if (input.role === "taskLead") {
        await hold("writing");
        await writeFile(join(input.cwd, "openspec/changes/existing/proposal.md"), "Updated goal");
        const toolNames = input.tools.map(tool => tool.name);
        for (const unavailable of ["delegate_worker", "prepare_delivery", "submit_delivery", "finish_task"])
          expect(toolNames).not.toContain(unavailable);
        await invoke(input, "complete_plan_update", { summary: "Updated" }, signal);
      }
      return "";
    });
    const create = controlled.factory.createActor.bind(controlled.factory);
    controlled.factory.createActor = async input => {
      if (input.role === "taskLead") await hold("initialization");
      return create(input);
    };
    const runtime = new Runtime(config, store, controlled.factory);
    const changeRoot = join(config.project, "openspec/changes/existing");
    vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
    await mkdir(changeRoot, { recursive: true });
    await writeFile(join(changeRoot, "proposal.md"), "Old goal");
    const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
    const schedule = vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
    const planContent = runtime.engineering.planContent.bind(runtime.engineering);
    vi.spyOn(runtime.engineering, "planContent").mockImplementation(async (...args) => {
      await hold("preparation");
      return planContent(...args);
    });
    vi.spyOn(runtime.engineering, "cli").mockImplementation(async () => {
      await hold("validation");
      return "{}";
    });
    vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () => {
      await hold("finalization");
      return store.task(task.id);
    });
    const update = runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "New", goal: "New goal", criteria: ["Works"] });
    const settled = update.catch(() => undefined);
    try {
      await waitFor(() => reached);
      await expect(runtime.resume(task.id)).rejects.toMatchObject({ code: "GOAL_UPDATE_IN_PROGRESS", status: 409 });
      expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
      expect(schedule).not.toHaveBeenCalled();
      release();
      const result = await update;
      expect(result).toMatchObject({ status: "queued", goalRevision: 2, confirmedGoal: "New goal" });
      expect(schedule).toHaveBeenCalledTimes(1);
      expect(runtime.scope(task.id).control).toBeUndefined();
      store.patchTask(task.id, { status: "paused", pauseReason: "User pause" });
      await expect(runtime.resume(task.id)).resolves.toMatchObject({ accepted: true });
      expect(schedule).toHaveBeenCalledTimes(2);
    } finally { release(); await settled; await runtime.close(); store.close(); }
  });
}

it.each(["stale", "plannerFailure"] as const)("releases resume protection after a %s goal update", async failure => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "taskLead") throw new Error("Planner failed");
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const changeRoot = join(config.project, "openspec/changes/existing");
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  await mkdir(changeRoot, { recursive: true });
  await writeFile(join(changeRoot, "proposal.md"), "Old goal");
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  try {
    await expect(runtime.changeGoal(task.originMainSessionId, task.id, failure === "stale" ? 0 : 1,
      { title: "New", goal: "New goal", criteria: ["Works"] })).rejects.toThrow();
    if (failure === "stale") await expect(runtime.resume(task.id)).resolves.toMatchObject({ accepted: true });
    else await expect(runtime.resume(task.id)).rejects.toMatchObject({ code: "PLAN_UPDATE_INCOMPLETE" });
  } finally { await runtime.close(); store.close(); }
});

it("keeps resume protection for a queued goal update after the preceding update settles", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let secondReached = false;
  const controlled = controlledFactory(config, store, async (input, text, signal) => {
    if (input.role === "taskLead") {
      const goal = JSON.parse(text).goal.goal;
      if (goal === "Second goal") { secondReached = true; await gate; }
      expect(store.task(input.taskId!).status).toBe("paused");
      await writeFile(join(input.cwd, "openspec/changes/existing/proposal.md"), goal);

      await invoke(input, "complete_plan_update", { summary: "Updated" }, signal);
    }
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const changeRoot = join(config.project, "openspec/changes/existing");
  vi.spyOn(runtime.engineering, "workflowSchema").mockResolvedValue(fixtureProposalSchema);
  await mkdir(changeRoot, { recursive: true });
  await writeFile(join(changeRoot, "proposal.md"), "Old goal");
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: config.project, changeName: "existing", changeRoot }));
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () => store.task(task.id));
  const first = runtime.changeGoal(task.originMainSessionId, task.id, 1, { title: "First", goal: "First goal", criteria: ["Works"] });
  const second = runtime.changeGoal(task.originMainSessionId, task.id, 2, { title: "Second", goal: "Second goal", criteria: ["Works"] });
  const settled = Promise.allSettled([first, second]);
  try {
    await first;
    await waitFor(() => secondReached);
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 2 });
    await expect(runtime.resume(task.id)).rejects.toMatchObject({ code: "GOAL_UPDATE_IN_PROGRESS" });
    release();
    await expect(second).resolves.toMatchObject({ status: "queued", goalRevision: 3, confirmedGoal: "Second goal" });
    store.patchTask(task.id, { status: "paused", pauseReason: "User pause" });
    await expect(runtime.resume(task.id)).resolves.toMatchObject({ accepted: true });
  } finally { release(); await settled; await runtime.close(); store.close(); }
});

it("keeps the old goal paused when the Lead invalidates a spec after submitting it", async () => {
  const config = testConfig(await gitProject(),await tempDir(),4310);
  await loadSettings(config);
  const store = new Store(":memory:");
  let specFile: string, submitted = false;
  const controlled = controlledFactory(config,store,async (input,_text,signal)=>{
    if (input.name === "TaskLead · 目标更新") {
      await writeFile(specFile, "# Spec Delta\n\n## ADDED Requirements\n\n### Requirement: Counter\nThe app SHALL display a counter.\n\n#### Scenario: Open\n- **WHEN** the page opens\n- **THEN** the counter is visible\n");
      await invoke(input,"complete_plan_update",{summary:"Validated"},signal);
      submitted = true;
      await writeFile(specFile, "# Spec Delta\n");
    }
    return "";
  });
  const runtime = new Runtime(config,store,controlled.factory);
  try {
    const task = await runtime.engineering.prepare(store.insertTask(taskFixture(store,{status:"paused"})),new AbortController().signal);
    await writeFixturePlan(task.changeRoot!);
    await writeFile(join(task.changeRoot!,".openspec.yaml"), "schema: spec-driven\n");
    const dir=join(task.changeRoot!,"specs/counter");
    await mkdir(dir,{recursive:true});
    specFile=join(dir,"spec.md");
    await expect(runtime.changeGoal(task.originMainSessionId,task.id,1,{title:"New",goal:"Revised",criteria:["Counter"]})).rejects.toMatchObject({code:"OPENSPEC_FAILED"});
    expect(submitted).toBe(true);
    expect(store.task(task.id)).toMatchObject({status:"paused",goalRevision:1,confirmedGoal:task.confirmedGoal});
    expect(controlled.runs.some(run => run.input.role === "worker")).toBe(false);
  } finally { await runtime.close(); store.close(); }
});

it("compares schema outputs and live tracking files for replanning and both TODO readers", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  const root = join(config.project, "openspec/changes/existing");
  const schemaDir = join(config.project, "openspec/schemas/split-plan");
  const files = join(root, "plans");
  await mkdir(files, { recursive: true });
  await mkdir(schemaDir, { recursive: true });
  await writeFile(join(config.project, "openspec/config.yaml"), "schema: split-plan\n");
  await writeFile(join(schemaDir, "schema.yaml"), [
    "name: split-plan", "version: 1", "artifacts:",
    "  - id: plan", "    generates: brief.txt", "    template: brief.txt", "    description: Proposal",
    "  - id: checklist", '    generates: "plans/a.txt"', "    template: checklist.txt",
    "    description: Checks", "    requires: [plan]", "apply:", "  requires: [checklist]",
    '  tracks: "plans/*.txt"',
  ].join("\n"));
  await writeFile(join(root, ".openspec.yaml"), "schema: split-plan\nskip_specs: true\n");
  await writeFile(join(root, "brief.txt"), "Verify the task UI.");
  await writeFile(join(files, "a.txt"), "- [x] Verify the initial view\n");
  await loadSettings(config);
  const store = new Store(":memory:");
  let updateFile = "meeting-notes.md";
  let leadReads: { paths: string[]; texts: string[] }[] = [];
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.name === "TaskLead · 目标更新") {
      if (updateFile === "plans/alias.txt") await symlink("a.txt", join(root, updateFile));
      else await writeFile(join(root, updateFile), "- [ ] Verify keyboard controls\n");
      await invoke(input, "complete_plan_update", { summary: "Checked" }, signal);
    } else if (input.role === "taskLead") {
      const result = await invoke(input, "read_scope", {}, signal);
      const block = result.content[0];
      if (block?.type !== "text") throw new Error("Missing scope");
      const scope = JSON.parse(block.text);
      leadReads.push({ paths: scope.task.artifacts.tasks, texts: scope.todos.map((t: { text: string }) => t.text) });
    }
    return "Done";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const schedule = vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  try {
    const task = store.insertTask(taskFixture(store, {
      changeName: "existing", changeRoot: root, worktree: config.project, status: "paused",
    }));
    await runtime.engineering.refresh(task.id);
    const session = store.createSession(task.title, task.id);
    const observe = async (texts: string[], names: string[]) => {
      const paths = names.map(name => join(files, name));
      const view = await runtime.view(task.id);
      expect(view.todos.map(t => t.text)).toEqual(texts);
      expect(view.artifacts.tasks).toEqual(paths);
      leadReads = [];
      await runtime.send(session.id, "Read the current checklist");
      await waitFor(() => leadReads.length === 1 && !runtime.snapshot().busySessionIds.includes(session.id));
      expect(leadReads[0]).toEqual({ paths, texts });
    };
    await observe(["Verify the initial view"], ["a.txt"]);
    await writeFile(join(files, "b.txt"), "- [ ] Verify keyboard controls\n");
    await observe(["Verify the initial view", "Verify keyboard controls"], ["a.txt", "b.txt"]);
    const apply = JSON.parse(await runtime.engineering.cli(task.id, config.project,
      ["instructions", "apply", "--change", task.changeName, "--json"]));
    const { todos } = await runtime.view(task.id);
    expect(apply.progress).toMatchObject({ complete: todos.filter(todo => todo.done).length, total: todos.length });
    await rm(join(files, "b.txt"));
    await observe(["Verify the initial view"], ["a.txt"]);

    const goal = { title: "Keyboard", goal: "Verify keyboard support", criteria: ["Controls work"] };
    const update = () => runtime.changeGoal(task.originMainSessionId, task.id, 1, goal);
    schedule.mockClear(); // Foreground inspection also runs a scheduler pass.
    await expect(update()).rejects.toMatchObject({ code: "PLAN_UNCHANGED" });
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
    expect(schedule).not.toHaveBeenCalled();
    updateFile = "plans/alias.txt";
    await expect(update()).rejects.toMatchObject({ code: "PLAN_UNCHANGED" });
    expect(schedule).not.toHaveBeenCalled();
    await observe(["Verify the initial view"], ["a.txt"]);
    schedule.mockClear();
    const aliased = JSON.parse(await runtime.engineering.cli(task.id, config.project,
      ["instructions", "apply", "--change", task.changeName, "--json"]));
    expect(aliased.progress).toMatchObject({ complete: 1, total: 1 });
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
    expect(schedule).not.toHaveBeenCalled();
    updateFile = "plans/b.txt";
    await expect(update()).resolves.toMatchObject({ status: "queued", goalRevision: 2 });
    expect(schedule).toHaveBeenCalledTimes(1);
    const beforeRename = await runtime.engineering.planContent(store.task(task.id));
    await rename(join(files, "b.txt"), join(files, "c.txt"));
    expect(await runtime.engineering.planContent(store.task(task.id))).not.toEqual(beforeRename);
  } finally { await runtime.close(); store.close(); }
});

it.each(["worker", "taskLead"] as const)("projects mixed packages independently when %s is custom", async custom => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  const settings = await loadSettings(config);
  settings.roles[custom].harness = "./legacy";
  await writeFile(config.settingsFile, JSON.stringify(settings));
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async (input, text, signal) => {
    const prompt = JSON.parse(text);
    if (input.role === "worker") {
      if (input.name === "fix") {
        settings.roles.worker.harness = custom === "worker" ? undefined : "./later";
        await writeFile(config.settingsFile, JSON.stringify(settings));
      }
      return JSON.stringify({ status: "completed", summary: input.name + "-artifact" });
    }
    if (prompt.event === "task_start") {
      await invoke(input, "delegate_worker", { workItems: ["fix", "verify"].map(id => ({
        id, name: id, objective: `Deliver ${id}`, assignment: "own-" + id, thinkingLevel: "medium",
        dependencies: id === "fix" ? [] : ["fix"], ownedPaths: [id], acceptanceCriteria: ["test"], expectedArtifacts: [id],
      })) }, signal);
    } else await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return "ready";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  const root = join(config.project, "plan");
  await writeFixturePlan(root, "Fix the tooltip");
  const preference = runtime.memory.create({ role:"main", scope:"project", type:"preference", title:"private title", content:"private original" });
  const task = store.insertTask(taskFixture(store, { status: "paused", goalRevision: 2, worktree: config.project,
    criteria: ["Verify keyboard focus on the icon"],
    changeRoot: root, artifacts: { tasks: [join(root, "tasks.md")] } }));
  runtime.memory.update(preference.id, {title:"private title",type:"preference",content:"private revision",expectedVersion:1});
  store.check({ id: "history", name: "regression", kind: "test", taskId: task.id, command: "test",
    createdAt: task.createdAt, output: "LARGE_OUTPUT".repeat(420), codeSha: "old", exitCode: 0, goalRevision: 1 });
  try {
    await runtime.resume(task.id);
    await waitFor(() => controlled.runs.some(r => r.text.includes('"task_continue"')));
    const inputs = controlled.runs.map(r => JSON.parse(r.text));
    const start = inputs.find(p => p.event === "task_start");
    expect(start.scope.todos).toMatchObject([{ text: expect.stringContaining("Fix the tooltip") }]);
    const next = inputs.find(p => p.event === "task_continue");
    expect(start.scope.workerSkills).toEqual(custom === "taskLead" ? undefined : []);
    expect(next.scope.workerSkills).toBeUndefined();
    const worker = inputs.find(p => p.workItem?.id === "verify");
    expect(worker.prerequisites[0].result).toBe("fix-artifact");
    for (const prompt of [start, next, worker]) {
      expect(prompt.scope.task.criteria).toEqual(["Verify keyboard focus on the icon"]);
      expect(prompt.scope.task.goalRevision).toBe(2);
      expect(JSON.stringify(prompt)).not.toMatch(/private (title|original|revision)/);
      const legacy = custom === (prompt === worker ? "worker" : "taskLead");
      expect(JSON.stringify(prompt).includes("LARGE_OUTPUT")).toBe(legacy);
      if (!legacy) expect(prompt.scope.checks[0]).toMatchObject({ goalState: "historical", truncated: true });
    }
    if (custom === "worker") {
      expect(next.changedWorkItemIds.sort()).toEqual(["fix", "verify"]);
      expect(next.scope.workItems).toHaveLength(2);
      expect(next.scope.results).toEqual(expect.arrayContaining(["fix", "verify"].map(workItemId =>
        expect.objectContaining({ workItemId, summary: workItemId + "-artifact", summaryTruncated: false }))));
      expect(JSON.stringify(next).match(/fix-artifact/g)).toHaveLength(1);
      expect(JSON.stringify(start)).not.toContain("fix-artifact");
    } else {
      expect(next.changedWorkItemIds).toBeUndefined();
      expect(JSON.stringify(worker).match(/fix-artifact/g)).toHaveLength(1);
    }
  } finally { await runtime.close(); store.close(); }
});

it("expands one investigation to independent fixes and hands off only the blocked work under the same strategy", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  const store = new Store(":memory:");
  const task = store.insertTask(taskFixture(store, {
    status: "paused", worktree: config.project, changeRoot: join(config.project, "plan"),
  }));
  const item = (id: string, dependencies: string[] = []) => ({
    id, name: id, objective: `Verify ${id}`, assignment: `Check ${id}`, thinkingLevel: "low",
    dependencies, ownedPaths: [`${id}.ts`], acceptanceCriteria: ["Check duration"], expectedArtifacts: [id],
  });
  let releaseFixes!: () => void;
  const fixes = new Promise<void>(resolve => { releaseFixes = resolve; });
  const findings = "Preview and download read the duration independently";
  const blocker = "Zero reaches download.ts. Data source ruled out. Fix the missing zero in export.ts.";
  const controlled = controlledFactory(config, store, async (input, text, signal) => {
    if (input.role === "main") return "";
    const prompt = JSON.parse(text);
    if (input.role === "worker") {
      const { id } = prompt.workItem;
      if (id === "preview" || id === "download") await fixes;
      await submitReport(input, id === "download"
        ? { status: "blocked", summary: blocker }
        : { status: "completed", summary: id === "inspect" ? findings : `Verified ${id}` });
    } else if (prompt.event === "task_start") {
      await invoke(input, "report_progress", {
        executionStrategy: "multi", goalRevision: task.goalRevision, summary: "Trace the duration",
        firstAction: { name: "delegate_worker", args: { workItems: [item("inspect")] } },
      }, signal);
    } else if (prompt.scope.results.some((r: { summary?: string }) => r.summary === findings)) {
      await invoke(input, "delegate_worker", { workItems: [
        item("preview", ["inspect"]), item("download", ["inspect"]),
      ] }, signal);
    } else if (prompt.changedWorkItemIds.includes("download")) {
      const blocked = prompt.scope.results.find((r: { workItemStatus: string }) => r.workItemStatus === "blocked");
      await invoke(input, "delegate_worker", { workItems: [{
        ...item("export", ["preview"]),
        assignment: `Follow up ${blocked.workItemId}: ${blocked.summary} Retest the downloaded CSV.`,
      }] }, signal);
    } else {
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    }
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  try {
    await runtime.resume(task.id);
    await waitFor(() => store.currentActiveWorkers().length === 2);
    expect(store.currentActiveWorkers().map(w => w.name).sort()).toEqual(["download", "preview"]);
    releaseFixes();
    const continuations = () => controlled.runs.filter(r => r.input.role === "taskLead").slice(1);
    await waitFor(() => continuations().length === 3);
    const prompts = continuations().map(r => JSON.parse(r.text));
    expect(prompts.map(p => p.changedWorkItemIds.sort())).toEqual([["inspect"], ["download", "preview"], ["export"]]);
    expect(prompts[1].scope.results).toContainEqual(expect.objectContaining({
      workItemId: "download", executionStatus: "completed", workItemStatus: "blocked", summary: blocker,
    }));
    for (const prompt of prompts) {
      expect(prompt.scope.strategy).toMatchObject({ executionStrategy: "multi", goalRevision: task.goalRevision });
    }
    const workers = controlled.runs.filter(r => r.input.role === "worker").map(r => JSON.parse(r.text));
    expect(workers).toHaveLength(4);
    for (const fix of workers.slice(1, 3)) {
      expect(fix.prerequisites).toMatchObject([{ id: "inspect", result: findings }]);
    }
    expect(workers[3]).toMatchObject({
      workItem: { id: "export", ownedPaths: ["export.ts"] },
      assignment: `Follow up download: ${blocker} Retest the downloaded CSV.`,
      prerequisites: [{ id: "preview", result: "Verified preview" }],
    });
    expect(prompts[2].scope.results).toContainEqual(expect.objectContaining({
      workItemId: "export", workItemStatus: "completed",
    }));
  } finally { releaseFixes(); await runtime.close(); store.close(); }
});

it("hands off only after an in-scope repair and keeps missing or cross-scope prerequisites blocked", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async (input, text) => {
    if (input.role !== "worker") return "ready";
    const { workItem, prerequisites } = JSON.parse(text);
    if (workItem.id === "verify") expect(prerequisites).toMatchObject([{ id: "fix", result: "verified fix" }]);
    if (["missing", "outside"].includes(workItem.id))
      return JSON.stringify({ status: "blocked", summary: workItem.id === "missing" ? "missing baseline" : "needs shared.ts" });
    return JSON.stringify({ status: "completed", summary: "verified " + workItem.id });
  });
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  const task = store.insertTask(taskFixture(store, { status: "running", worktree: config.project }));
  try {
    await runtime.send(store.createSession(task.title, task.id).id, "read");
    await waitFor(() => controlled.inputs.length > 0);
    const assignments = [["missing"], ["outside"], ["fix"], ["verify", "fix"], ["wait", "missing", "outside"]];
    await invoke(controlled.inputs[0]!, "delegate_worker", {
      workItems: assignments.map(([id, ...dependencies]) => ({ id, name: id, objective: `Deliver ${id}`, assignment: id, dependencies,
        ownedPaths: [id], thinkingLevel: "low", acceptanceCriteria: ["verify"], expectedArtifacts: ["check"] })),
    });
    await runtime.scope(task.id).workerJobs.drain();
    const events = store.taskExportEvents(task.id);
    const ready = events.find(e => e.data.workItemId === "fix" && e.data.workItemStatus === "completed")!;
    const start = events.find(e => (e.data.execution as { name?: string })?.name === "verify" &&
      (e.data.execution as { assignment: string }).assignment)!;
    expect(start.seq).toBeGreaterThan(ready.seq);
    expect(start.createdAt >= ready.createdAt).toBe(true);
    expect(controlled.runs.some(r => r.input.name === "wait")).toBe(false);
    expect(store.workItemOutcomes(task.id, 1).find(r => r.id === "wait")?.status).toBe("blocked");
  } finally { await runtime.close(); store.close(); }
});

it.each(["early", "draining"])("keeps an %s answer in the original conversation during lead failure", async timing => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  const store = new Store(":memory:");
  let fail!: () => void, finish!: () => void;
  const failure = new Promise<void>(resolve => { fail = resolve; });
  const work = new Promise<void>(resolve => { finish = resolve; });
  const controlled = controlledFactory(config, store, async (input, text, signal) => {
    if (input.role === "main") return "";
    if (input.role === "worker") {
      const file = join(input.cwd, "a");
      await writeFile(file, "saved");
      input.onWorkerWrite?.(file);
      await work;
      return JSON.stringify({status:"completed", summary:"saved"});
    }
    if (text === "progress") return "draining";
    if (JSON.parse(text).event === "question_answer") return "answered";
    await invoke(input, "delegate_worker", {workItems:["a","b"].map(id => ({
      id, name:id, objective:"deliver " + id, assignment:"write", thinkingLevel:"low",
      dependencies:id === "b" ? ["a"] : [], ownedPaths:[id], acceptanceCriteria:["test"], expectedArtifacts:[id],
    }))}, signal);
    await invoke(input, "ask_user", {kind:"text",question:"which?"}, signal);
    await failure;
    throw new BackgroundModelFailure("interrupted");
  });
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering,"requirePlan").mockResolvedValue();
  vi.spyOn(runtime.engineering,"taskTip").mockResolvedValue("valid");
  const task = store.insertTask(taskFixture(store, {status:"paused", worktree:config.project, changeRoot:join(config.project,"plan")}));
  try {
    await runtime.resume(task.id);
    const scope = runtime.scope(task.id);
    await waitFor(() => scope.workerJobs.pendingWriteReviews().length === 1 && !!scope.lead &&
      !!store.session(scope.lead.record.sessionId).pendingQuestionId);
    const session = scope.lead!.record.sessionId;
    const answer = {questionId:store.session(session).pendingQuestionId!, optionIds:[], text:"blue"};
    if (timing === "early") await runtime.answer(session, answer);
    fail();
    await waitFor(() => scope.workerJobs.closing);
    if (timing === "draining") await runtime.answer(session, answer);
    await waitFor(() => store.messages(session).some(m => m.content === "answered"));
    await runtime.send(session, "progress");
    await waitFor(() => store.messages(session).some(m => m.content === "draining"));
    finish();
    await scope.job;
    const runs = controlled.runs.filter(r => r.input.role === "taskLead");
    expect(runs.map(r => r.input.sessionId)).toEqual([session,session,session]);
    expect(runs.map(r => r.text === "progress" ? r.text : JSON.parse(r.text).event))
      .toEqual(["task_start","question_answer","progress"]);
    expect(store.messages(session).filter(m => m.replyToQuestionId === answer.questionId)).toHaveLength(1);
    expect(store.task(task.id).status).toBe("failed");
    expect(scope.workerJobs.pendingWriteReviews()).toHaveLength(0);
  } finally { fail(); finish(); await runtime.close(); store.close(); }
});

it("reopens interrupted work on disk only after explicit continuation in the same task session", async () => {
  const root = await tempDir(), config = testConfig(root, await tempDir(), 4310);
  const path = join(config.dataDir, "interrupted.sqlite");
  const before = new Store(path);
  const task = before.insertTask(taskFixture(before, {status:"running", worktree:root, changeRoot:join(root,"plan")}));
  const session = before.createSession("lead", task.id);
  const input = ["saved","lost"].map(workItemId => ({
    taskId:task.id, goalRevision:1, workItemId, name:workItemId, objective:"work", assignment:"complete",
    ownedPaths:[workItemId], acceptanceCriteria:["verify"], expectedArtifacts:[workItemId], dependencies:[],
  }));
  before.saveWorkerAssignments(input);
  for (const row of input) before.event({
    taskId:task.id, kind:"task", summary:row.name, data:{ workItemId:row.name, goalRevision:1,
      workItemStatus:row.name === "saved" ? "completed":"claimed", result:row.name === "saved" ? "prior":undefined },
  });
  before.patchTask(task.id, {phase:"TaskLead 调用失败，等待已开工的 Worker 收尾"});
  before.close();
  const store = new Store(path);
  store.markInterrupted();
  const controlled = controlledFactory(config, store, async (actor, _text, signal) => {
    if (actor.role === "taskLead")
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), {once:true}));
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  try {
    expect(store.task(task.id).status).toBe("paused");
    expect(controlled.runs).toEqual([]);
    expect(runtime.scope(task.id).workerJobs.outcomes(task,store)).toEqual(expect.arrayContaining([
      expect.objectContaining({id:"saved",status:"completed", result:"prior"}),
      expect.objectContaining({id:"lost",status:"interrupted"}),
    ]));
    await runtime.resume(task.id);
    await expect(runtime.resume(task.id)).rejects.toMatchObject({code:"CANNOT_RESUME"});
    await waitFor(() => controlled.runs.length > 0);
    expect(controlled.runs).toHaveLength(1);
    const run = controlled.runs[0]!;
    expect(run.input.sessionId).toBe(session.id);
    expect(JSON.parse(run.text).scope.workItems).toMatchObject([
      {id:"lost",status:"interrupted"},{id:"saved",status:"completed"},
    ]);
  } finally { await runtime.close(); store.close(); }
});

it("reopens a recorded candidate without starting a fresh combined delivery", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const file = join(config.dataDir, "reopen.sqlite");
  const before = new Store(file);
  const task = before.insertTask(taskFixture(before, { status: "paused", worktree: config.project, changeRoot: join(config.project, "plan") }));
  before.event({
    taskId: task.id, kind: "system", summary: "candidate", data: {
      integration: { goalRevision: 1, sourceSha: "source", verifiedSha: "source", candidate: { mergeSha: "candidate", targetSha: "old" } },
    }
  });
  before.close();
  const store = new Store(file);
  let feedback: unknown;
  const controlled = controlledFactory(config, store, async (input, _, signal) => {
    if (input.role !== "taskLead") return "ok";
    const result = await invoke(input, "run_delivery", {
      goalRevision: 1, message: "fix: verify button",
      candidateCheck: { name: "initial", command: "exit 0" }, mergedCheck: { name: "merged", command: "exit 0" },
      preview: { command: "serve" }
    }, signal);
    feedback = result.content[0];
    throw Error("end controlled trial");
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const recover = vi.spyOn(runtime.engineering, "classifyLegacyDelivery").mockResolvedValue(undefined);
  const prepare = vi.spyOn(runtime.engineering, "prepareDelivery");
  try {
    await runtime.resume(task.id);
    await runtime.scope(task.id).job;
    expect(feedback).toMatchObject({ text: expect.stringContaining("INTEGRATION_EXISTS") });
    expect(store.checks(task.id)).toEqual([]);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(prepare).not.toHaveBeenCalled();
    expect(store.latestIntegration(task.id, 1)?.candidate.mergeSha).toBe("candidate");
  } finally { await runtime.close(); store.close(); }
});

it("cancels Single admission when the Task stops during plan validation", async () => {
  const root = await tempDir(), config = testConfig(root, await tempDir(), 4310);
  const store = new Store(":memory:");
  const task = store.insertTask(taskFixture(store, { status: "paused", worktree: root, changeRoot: join(root, "plan") }));
  const { factory } = controlledFactory(config, store, async (input, _, signal) => {
    if (input.role !== "taskLead") return "";
    await invoke(input, "report_progress", { executionStrategy: "single", summary: "Local fix", goalRevision: 1,
      firstAction: { name: "write", args: { path: "note", content: "ok" } } }, signal);
    return "";
  });
  const runtime = new Runtime(config, store, factory);
  let release!: () => void;
  const check = vi.spyOn(runtime.engineering, "requirePlan").mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
  try {
    await runtime.resume(task.id);
    await waitFor(() => check.mock.calls.length > 0);
    const stopped = runtime.pause(task.id, "Stop before start");
    await waitFor(() => !!check.mock.calls[0]?.[1]?.aborted);
    release();
    await stopped;
    expect(store.task(task.id)).toMatchObject({ status: "paused", implementationStarted: false });
    expect(store.strategyAction(task.id, 1)).toBeUndefined();
    expect(store.strategy(task.id, 1)?.executionStrategy).toBe("single");
  } finally { release?.(); await runtime.close(); store.close(); }
});
