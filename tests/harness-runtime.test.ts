import { it, expect, vi } from "vitest";
import { mkdir, open, readdir, readFile, writeFile, rm, rename, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Runtime } from "../src/server/runtime.js";
import { Store, registerSecret } from "../src/server/store.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { loadSettings } from "../src/server/config.js";
import { exists } from "../src/server/engineering.js";
import { changeReaderLimits, type ChangeFile } from "../src/shared/change-reader.js";
import { exec, fixtureProposalSchema, tempDir, taskFixture, testConfig, gitProject, writeFixturePlan, reviewedProposalFixture } from "./helpers.js";
import { controlledFactory, invoke, waitFor } from "./fakes.js";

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
    await expect(runtime.prepareTaskPlan(main.id, questionId)).rejects.toMatchObject({ code: "SCOPE_REVIEW_REQUIRED" });
    await runtime.answer(main.id, { questionId, optionIds: ["propose"], text: "" });
    expect(store.listTasks()).toEqual([]);
    await expect(runtime.prepareTaskPlan(other.id, questionId)).rejects.toMatchObject({ code: "SCOPE_REVIEW_REQUIRED" });
    const draft = await runtime.prepareTaskPlan(main.id, questionId);
    expect((await exec("git", ["status", "--porcelain"], { cwd: config.project })).stdout).toBe("");
    expect(await exists(join(config.project, ".pidone/worktrees"))).toBe(false);
    await expect(runtime.publishTaskProposal(main.id, goal, questionId, draft.changeName))
      .rejects.toMatchObject({ code: "PLAN_NOT_READY" });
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
    const task = await runtime.confirm(main.id, current.proposalId);
    expect("changeRoot" in task && await readFile(join(task.changeRoot!, "tasks.md"), "utf8")).toBe("- [ ] Final review\n");
    expect(store.listTasks()).toHaveLength(1);
    expect(await runtime.readProposalFile(main.id, current.proposalId, "tasks.md")).toMatchObject({ content: "- [ ] Final review\n" });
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
    const draft = await runtime.prepareTaskPlan(main.id, questionId);
    await writeFixturePlan(draft.writeDirectory, "Hand off the reviewed item");
    await mkdir(join(draft.writeDirectory, "notes"));
    await mkdir(join(draft.writeDirectory, "assets"));
    await writeFile(join(draft.writeDirectory, "notes/evidence.txt"), "Captured evidence\n");
    await writeFile(join(draft.writeDirectory, "notes/nested.md"), "# Notes\n\n- [ ] Extra, not a task\n");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    await writeFile(join(draft.writeDirectory, "assets/flow.png"), png);
    await writeFile(join(draft.writeDirectory, "binary.dat"), Buffer.from([0, 1, 2, 3]));
    await writeFile(join(draft.writeDirectory, "large.txt"), Buffer.alloc(changeReaderLimits.maxTextBytes + 1, 97));
    const previewSecret = "preview-secret-2f5a8c";
    registerSecret(previewSecret);
    await writeFile(join(draft.writeDirectory, "notes/secret.txt"), `token=${previewSecret}\n`);
    await writeFile(join(draft.writeDirectory, `${previewSecret}.md`), "# Hidden path\n");
    const published = await runtime.publishTaskProposal(main.id, goal, questionId, draft.changeName);
    const review = store.reviewProposal(main.id, published.proposalId)!.review!;
    expect(review.files.map(file => file.path).sort()).toEqual([".openspec.yaml", "design.md", "proposal.md", "tasks.md"]);
    expect(review.preview).toMatchObject({ version: published.proposalId, trackedPath: "tasks.md" });
    expect(review.preview!.files.find(file => file.path === "binary.dat")).toMatchObject({ unavailable: "unsupported" });
    expect(review.preview!.files.find(file => file.path === "large.txt")).toMatchObject({ unavailable: "too-large" });
    expect(review.preview!.files.find(file => file.path === "notes/secret.txt")).toMatchObject({ unavailable: "unreadable" });
    expect(review.preview!.files.map(file => file.path)).not.toContain(`${previewSecret}.md`);
    expect(await runtime.readProposalFile(main.id, published.proposalId, "notes/secret.txt"))
      .toEqual({ path: "notes/secret.txt", kind: "unavailable", reason: "unreadable" });
    await expect(runtime.readProposalFile(main.id, published.proposalId, `${previewSecret}.md`))
      .rejects.toMatchObject({ code: "PROPOSAL_FILE_NOT_FOUND" });

    const directory = await runtime.readProposalChange(main.id, published.proposalId);
    expect(directory).toEqual({
      source: "proposal",
      version: published.proposalId,
      files: ["assets/flow.png", ".openspec.yaml", "binary.dat", "design.md", "large.txt", "notes/evidence.txt", "notes/nested.md", "notes/secret.txt", "proposal.md", "tasks.md"]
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
    expect(await exists(join(snapshot, "notes/secret.txt"))).toBe(false);
    expect(await exists(join(snapshot, `${previewSecret}.md`))).toBe(false);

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
    for (const extra of ["notes/evidence.txt", "notes/nested.md", "notes/secret.txt", "assets/flow.png", "binary.dat", "large.txt"])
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
    const draft = await runtime.prepareTaskPlan(main.id, questionId);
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
      code: "WORKTREE_PREPARE_FAILED", message: expect.stringContaining("已保留"),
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
    await expect(runtime.confirm(main.id, pending.proposalId)).rejects.toMatchObject({
      code: "OPENSPEC_NOT_INITIALIZED", message: expect.stringContaining(configPath),
    });
    expect(store.listTasks()).toEqual([]);
    expect(store.session(main.id).pendingProposal?.id).toBe(pending.proposalId);
    expect(store.messages(main.id).filter(message => message.taskId || message.role === "user" && !message.replyToQuestionId)).toEqual([]);

    await writeFile(configPath, await readFile(join(project, "openspec/config.yaml"), "utf8"));
    await runtime.confirm(main.id, pending.proposalId);
    expect(store.listTasks()).toHaveLength(1);
    expect(store.listTasks()[0]?.worktree).toBe(worktree);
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
    const taskId = "T-" + proposalId.slice(2);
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
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: committed ? 2 : 1 });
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
        expect(input.tools.some(tool => tool.name === "delegate_worker")).toBe(false);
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
    await expect(update()).rejects.toMatchObject({ code: "PLAN_UNCHANGED" });
    expect(store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
    expect(schedule).not.toHaveBeenCalled();
    updateFile = "plans/alias.txt";
    await expect(update()).rejects.toMatchObject({ code: "PLAN_UNCHANGED" });
    await observe(["Verify the initial view"], ["a.txt"]);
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
        id, name: id, assignment: "own-" + id, thinkingLevel: "medium",
        dependencies: id === "fix" ? [] : ["fix"], ownedPaths: [id], acceptanceCriteria: ["test"], expectedArtifacts: [id],
      })) }, signal);
    } else await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return "ready";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  const root = join(config.project, "plan");
  await writeFixturePlan(root, "Fix the tooltip");
  const task = store.insertTask(taskFixture(store, { status: "paused", goalRevision: 2, worktree: config.project,
    changeRoot: root, artifacts: { tasks: [join(root, "tasks.md")] } }));
  store.check({ id: "history", name: "regression", kind: "test", taskId: task.id, command: "test",
    createdAt: task.createdAt, output: "LARGE_OUTPUT".repeat(420), codeSha: "old", exitCode: 0, goalRevision: 1 });
  try {
    await runtime.resume(task.id);
    await waitFor(() => controlled.runs.some(r => r.text.includes('"task_continue"')));
    const inputs = controlled.runs.map(r => JSON.parse(r.text));
    const start = inputs.find(p => p.event === "task_start");
    expect(start.scope.todos).toMatchObject([{ text: expect.stringContaining("Fix the tooltip") }]);
    const next = inputs.find(p => p.event === "task_continue");
    const worker = inputs.find(p => p.workItem?.id === "verify");
    expect(worker.prerequisites[0].result).toBe("fix-artifact");
    for (const prompt of [start, next, worker]) {
      const legacy = custom === (prompt === worker ? "worker" : "taskLead");
      expect(JSON.stringify(prompt).includes("LARGE_OUTPUT")).toBe(legacy);
      if (!legacy) expect(prompt.scope.checks[0]).toMatchObject({ goalState: "historical", truncated: true });
    }
    if (custom === "worker") {
      expect(next.changedWorkItemIds.sort()).toEqual(["fix", "verify"]);
      expect(next.scope.workItems).toHaveLength(2);
      expect(JSON.stringify(next)).not.toContain("fix-artifact");
    } else {
      expect(next.changedWorkItemIds).toBeUndefined();
      expect(JSON.stringify(worker).match(/fix-artifact/g)).toHaveLength(1);
    }
  } finally { await runtime.close(); store.close(); }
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
      workItems: assignments.map(([id, ...dependencies]) => ({ id, name: id, assignment: id, dependencies,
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
