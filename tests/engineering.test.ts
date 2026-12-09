import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { it, expect, vi } from "vitest";
import { setTimeout as realDelay } from "node:timers/promises";
import { writeFile, readFile, mkdir, readdir, rm, chmod } from "node:fs/promises";
import { devNull } from "node:os";
import { basename, dirname, join, normalize, sep } from "node:path";
import {
  CommandRunner,
  Engineering,
  exists,
} from "../src/server/engineering.js";
import { Store, newId, now } from "../src/server/store.js";
import { exec, gitProject, integrationInput, taskFixture, tempDir, testConfig, testConfig as serverConfig, writeFixturePlan } from "./helpers.js";
import { controlledFactory, invoke, waitFor } from "./fakes.js";
import { Runtime } from "../src/server/runtime.js";
import { applyToBranch } from "../src/server/git-fast-forward.js";

it("does not invent a workspace reference when project initialization is incomplete", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    data = await tempDir();
  await exec("git", ["init", root]);
  const runner = new CommandRunner(store),
    engineering = new Engineering(
      serverConfig(root, data, 4310),
      store,
      runner,
    ),
    task = store.insertTask(taskFixture(store));
  await expect(
    engineering.prepare(task, new AbortController().signal),
  ).rejects.toThrow();
  expect(store.task(task.id).worktree).toBeNull();
  expect(store.task(task.id).changeRoot).toBeNull();
  await runner.close();
  store.close();
});

it.each(["absolute", "relative"])("recovers an obsolete %s Git working directory without editing config", async (kind) => {
  const project = await gitProject();
  const configFile = join(project, ".git/config");
  const obsolete = kind === "absolute" ? join(project, "missing") : "../missing";
  await exec("git", ["config", "--local", "core.worktree", obsolete], { cwd: project });
  const original = await readFile(configFile, "utf8");
  const store = new Store(":memory:");
  const runner = new CommandRunner(store);
  const engineering = new Engineering(serverConfig(project, await tempDir(), 4310), store, runner);
  const task = store.insertTask(taskFixture(store));
  try {
    const ready = await engineering.prepare(task, new AbortController().signal);
    const root = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: ready.worktree! });
    expect(normalize(root.stdout.trim())).toBe(ready.worktree);
    expect(ready.changeRoot).toContain(task.changeName);
    expect(await readFile(configFile, "utf8")).toBe(original);
  } finally {
    await runner.close();
    store.close();
  }
});

it("refuses an ambiguous Git binding before writing a task worktree", async () => {
  const project = await gitProject();
  const other = await tempDir();
  const data = await tempDir();
  const store = new Store(":memory:");
  const runner = new CommandRunner(store);
  const signal = new AbortController().signal;
  const task = store.insertTask(taskFixture(store));
  try {
    await exec("git", ["config", "--local", "core.worktree", other], { cwd: project });
    const direct = new Engineering(serverConfig(project, data, 4310), store, runner);
    await expect(direct.prepare(task, signal)).rejects.toMatchObject({
      code: "PROJECT_ROOT", message: expect.stringContaining("另一个可用路径"),
    });

    // A forward pointer to Git metadata is insufficient to override its
    // configured location when the metadata has no link back to this checkout.
    await exec("git", ["config", "--local", "core.worktree", join(project, "missing")], { cwd: project });
    await writeFile(join(other, ".git"), `gitdir: ${join(project, ".git")}\n`);
    const indirect = new Engineering(serverConfig(other, data, 4310), store, runner);
    await expect(indirect.prepare(task, signal)).rejects.toMatchObject({
      code: "PROJECT_ROOT", message: expect.stringContaining("未指回绑定项目"),
    });
    expect(store.task(task.id).worktree).toBeNull();
    const registered = await exec("git", ["worktree", "list", "--porcelain"], { cwd: project });
    expect(registered.stdout).not.toContain(task.id);
  } finally {
    await runner.close();
    store.close();
  }
});

it("streams real command output before exit, attributed to the requesting execution", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    runner = new CommandRunner(store);
  const task = store.insertTask(taskFixture(store));
  const actor = {
    id: "L-command",
    taskId: task.id,
    sessionId: task.originMainSessionId,
    name: "TaskLead",
    role: "taskLead" as const,
    model: "fixture/model",
    thinkingLevel: null,
    status: "running" as const,
    assignment: "test",
    result: null,
    createdAt: now(),
    updatedAt: now(),
  };
  store.putExecution(actor);
  let exited = false;
  const command = runner
    .exec(
      task.id,
      root,
      process.execPath,
      [
        "-e",
        "const fs=require('node:fs'); console.log('phase-one'); let second=false; const t=setInterval(()=>{if(!second&&fs.existsSync('continue')){second=true; console.error('phase-two');}if(fs.existsSync('exit')){clearInterval(t);process.exit(0)}},20)",
      ],
      { actor },
    )
    .then((result) => {
      exited = true;
      return result;
    });
  try {
    await waitFor(() =>
      store
        .eventList(task.id)
        .some((e) => e.data.output?.includes("phase-one")),
    );
    expect(exited).toBe(false);
    await writeFile(join(root, "continue"), "");
    await waitFor(() =>
      store
        .eventList(task.id)
        .some((e) => e.data.output?.includes("phase-two")),
    );
    expect(exited).toBe(false);
    await writeFile(join(root, "exit"), "");
    const result = await command;
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("phase-one\nphase-two");
    const events = store.eventList(task.id).filter((e) => e.data.activityId);
    expect(
      events.every((e) => e.actorId === actor.id && e.model === actor.model),
    ).toBe(true);
    expect(new Set(events.map((e) => e.data.activityId)).size).toBe(1);
    expect(events.at(-1)?.data.phase).toBe("end");
  } finally {
    await runner.close();
    await command;
    store.close();
  }
});

it("creates real worktrees/changes and reads live OpenSpec checkboxes", async () => {
  const project = await gitProject(),
    data = await tempDir(),
    store = new Store(":memory:");
  const gitignore = "node_modules/\ndist/\n";
  await writeFile(join(project, ".gitignore"), gitignore);
  await exec("git", ["-c", "user.name=PiDone Test", "-c", "user.email=test@localhost",
    "-c", "commit.gpgsign=false", "commit", "-am", "Keep local worktree ignores outside tracked files"], { cwd: project });
  const originalExclude = await readFile(join(project, ".git/info/exclude"), "utf8");
  const runner = new CommandRunner(store),
    engineering = new Engineering(
      serverConfig(project, data, 4310),
      store,
      runner,
    );
  const task = store.insertTask(taskFixture(store, { status: "running" }));
  const signal = new AbortController().signal;
  const { workspace } = await engineering.prepareWorkspace(task.id, signal);
  expect(workspace.worktree).toBe(join(project, ".pidone/worktrees", task.id));
  expect(workspace.baseSha).toBe(await engineering.git(task.id, project, ["rev-parse", "HEAD"]));
  expect(await engineering.git(task.id, workspace.worktree, ["rev-parse", "HEAD"])).toBe(workspace.baseSha);
  expect(await engineering.git(task.id, workspace.worktree, ["symbolic-ref", "--short", "HEAD"])).toBe(`pidone/${task.id.toLowerCase()}`);
  expect(await engineering.git(task.id, project, ["worktree", "list", "--porcelain"])).toContain(`worktree ${workspace.worktree.split(sep).join("/")}`);
  expect(await exists(join(workspace.worktree, "openspec/changes", task.changeName))).toBe(false);
  expect(await readFile(join(project, ".gitignore"), "utf8")).toBe(gitignore);
  expect(await readFile(join(project, ".git/info/exclude"), "utf8")).toBe(originalExclude + "\n/.pidone/worktrees/\n");
  expect(await engineering.git(task.id, project, ["status", "--porcelain"])).toBe("");
  const ready = await engineering.prepare(store.patchTask(task.id, workspace), signal);
  expect(ready.worktree).toBe(workspace.worktree);
  expect(ready.changeRoot).toContain(task.changeName);
  const file = ready.artifacts.tasks![0]!;
  await writeFile(
    file,
    "# Tasks\n\n- [ ] 1.1 Implement and test\n- [x] 1.2 Review\n",
  );
  expect((await engineering.todos(ready)).map((t) => t.done)).toEqual([
    false,
    true,
  ]);
  await writeFile(file, "# Tasks\n\n- [x] 1.1 Implement and test\n");
  expect((await engineering.todos(ready))[0]?.done).toBe(true);
  await runner.close();
  store.close();
});

it.each(["recorded", "unrecorded"])("continues a %s legacy worktree after the project advances", async (kind) => {
  const project = await gitProject(), data = await tempDir();
  const store = new Store(":memory:"), runner = new CommandRunner(store);
  const engineering = new Engineering(serverConfig(project, data, 4310), store, runner);
  let task = store.insertTask(taskFixture(store));
  const worktree = join(data, "worktrees", task.id);
  try {
    const baseSha = await engineering.git(task.id, project, ["rev-parse", "HEAD"]);
    await engineering.git(task.id, project, ["worktree", "add", "-b", `pidone/${task.id.toLowerCase()}`, worktree, baseSha]);
    const notes = join(worktree, "notes.txt");
    await writeFile(notes, "Existing work");
    await engineering.git(task.id, project, ["-c", "user.name=PiDone Test", "-c", "user.email=test@localhost",
      "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "Advance the project"]);
    if (kind === "recorded") task = store.patchTask(task.id, { worktree, baseSha, baseBranch: "main" });
    const ready = await engineering.prepare(task, new AbortController().signal);
    expect(ready).toMatchObject({ worktree, baseSha, baseBranch: "main", changeRoot: join(worktree, "openspec/changes", task.changeName) });
    expect(await readFile(notes, "utf8")).toBe("Existing work");
    expect(await exists(join(project, ".pidone/worktrees", task.id))).toBe(false);
  } finally {
    await runner.close();
    store.close();
  }
});

it("rejects a legacy path registered to a different branch", async () => {
  const project = await gitProject(), data = await tempDir();
  const store = new Store(":memory:"), runner = new CommandRunner(store);
  const engineering = new Engineering(serverConfig(project, data, 4310), store, runner);
  const task = store.insertTask(taskFixture(store));
  const worktree = join(data, "worktrees", task.id);
  try {
    await engineering.git(task.id, project, ["worktree", "add", "-b", "other-task", worktree, "HEAD"]);
    await expect(engineering.prepare(task, new AbortController().signal)).rejects.toMatchObject({
      code: "WORKTREE_PATH", message: expect.stringContaining(worktree),
    });
    expect(store.task(task.id).worktree).toBeNull();
    expect(await engineering.git(task.id, worktree, ["symbolic-ref", "--short", "HEAD"])).toBe("other-task");
    expect(await exists(join(project, ".pidone/worktrees", task.id))).toBe(false);
  } finally {
    await runner.close();
    store.close();
  }
});

it("keeps an ordinary command running beyond the former default deadline until explicitly stopped", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    runner = new CommandRunner(store),
    controller = new AbortController();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let exited = false;
  const work = runner.exec("T-no-deadline", root, process.execPath, ["-e",
    "setInterval(()=>require('node:fs').appendFileSync('heartbeat','x'),20)",
  ], { signal: controller.signal }).then((result) => { exited = true; return result; });
  try {
    for (let i = 0; i < 100 && !(await exists(join(root, "heartbeat"))); i++) await realDelay(10);
    expect(await exists(join(root, "heartbeat"))).toBe(true);
    await vi.advanceTimersByTimeAsync(181_000);
    expect(exited).toBe(false);
    const before = await readFile(join(root, "heartbeat"), "utf8");
    await realDelay(60);
    expect((await readFile(join(root, "heartbeat"), "utf8")).length).toBeGreaterThan(before.length);
    controller.abort();
    expect((await work).exitCode).toBe(130);
  } finally {
    controller.abort();
    await runner.close();
    await work;
    vi.useRealTimers();
    store.close();
  }
});

it("cancels a real writing command before acknowledging it stopped", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    runner = new CommandRunner(store),
    controller = new AbortController();
  const heartbeat = join(root, "heartbeat");
  const work = runner.exec(
    "T-process",
    root,
    process.execPath,
    [
      "-e",
      "setInterval(()=>require('node:fs').appendFileSync('heartbeat','x'),20)",
    ],
    { signal: controller.signal },
  );
  for (let i = 0; i < 100 && !(await exists(heartbeat)); i++)
    await new Promise((r) => setTimeout(r, 20));
  expect(await exists(heartbeat)).toBe(true);
  controller.abort();
  expect((await work).exitCode).toBe(130);
  const before = await readFile(heartbeat, "utf8");
  await new Promise((r) => setTimeout(r, 80));
  expect(await readFile(heartbeat, "utf8")).toBe(before);
  expect(
    (await runner.run("T-process", root, 'node -e "process.exit(2)"')).exitCode,
  ).toBe(2);
  await runner.close();
  store.close();
});

async function checkedIntegration({ updatesReadme = false } = {}) {
  const project = await gitProject(),
    store = new Store(":memory:"),
    data = await tempDir();
  const runner = new CommandRunner(store),
    engineering = new Engineering(
      serverConfig(project, data, 4310),
      store,
      runner,
    ),
    signal = new AbortController().signal;
  const verified = await prepareCheckedTask(store, runner, engineering, signal, { updatesReadme });
  return { project, store, runner, engineering, ...verified, data, signal };
}

async function prepareCheckedTask(store: Store, runner: CommandRunner, engineering: Engineering,
  signal: AbortSignal, { capability = "validation-page", filename = "page.txt", updatesReadme = false } = {}) {
  let task = store.insertTask(taskFixture(store, { status: "running" }));
  task = await engineering.prepare(task, signal);
  const root = task.changeRoot!;
  await mkdir(join(root, "specs", capability), { recursive: true });
  await writeFile(
    join(root, "proposal.md"),
    "# Proposal\n\n## Why\nCreate a test page.\n\n## What Changes\n- Adds a page.\n\n## Capabilities\n" +
    `### New Capabilities\n- \`${capability}\`: test page\n### Modified Capabilities\nNone.\n\n## Impact\nLocal files.\n`,
  );
  await writeFile(
    join(root, "specs", capability, "spec.md"),
    "# Spec Delta\n\n## Purpose\nProvide a simple validation page so that the integration test can exercise actual specification synchronization and archival.\n\n## ADDED Requirements\n\n### Requirement: A validation page is available\nThe system SHALL expose a validation page to its local user.\n\n#### Scenario: Open the page\n- **WHEN** the user opens the page\n- **THEN** the page is available\n",
  );
  await writeFile(join(root, "design.md"), "# Design\nUse a local file.\n");
  await writeFile(
    join(root, "tasks.md"),
    "# Tasks\n\n- [x] 1.1 Write and verify the page\n",
  );
  await writeFile(join(task.worktree!, filename), "validation page\n");
  if (updatesReadme) await writeFile(join(task.worktree!, "README.md"), "task version\n");
  task = await engineering.refresh(task.id, signal);
  const sha = await engineering.checkpoint(
    task,
    "Verify integration fixture",
    signal,
  );
  const check = await runner.exec(task.id, task.worktree!, process.execPath, [
    "-e",
    "process.exit(0)",
  ]);
  store.check({
    id: newId("test"),
    taskId: task.id,
    name: "Fixture verification",
    kind: "test",
    command: check.command,
    codeSha: sha,
    goalRevision: 1,
    exitCode: check.exitCode,
    output: check.output,
    createdAt: now(),
  });
  return { task, root, sha };
}

it("serializes compatible deliveries on the latest target and cancels a waiting request independently", async () => {
  const { project, store, runner, engineering, task: a, signal } = await checkedIntegration();
  let releaseA!: () => void;
  const gate = new Promise<void>(resolve => { releaseA = resolve; });
  const pending: Promise<unknown>[] = [];
  try {
    const { task: b } = await prepareCheckedTask(store, runner, engineering, signal, { capability: "second-page", filename: "second.txt" });
    expect(a.baseSha).toBe(b.baseSha);
    const apply = runner.applyBranch.bind(runner);
    const writes = vi.spyOn(runner, "applyBranch").mockImplementation(async (...args) => {
      if (args[0] === a.id && args[1] === project) await gate;
      return apply(...args);
    });
    const turns = vi.spyOn(engineering as unknown as {
      acquireIntegrationTurn(branch: string, signal: AbortSignal): Promise<() => void>;
    }, "acquireIntegrationTurn");
    const first = engineering.integrate(a.id, signal, integrationInput.message);
    pending.push(first);
    await waitFor(() => writes.mock.calls.some(([id, cwd]) => id === a.id && cwd === project), 25_000);

    const stop = new AbortController();
    const cancelled = engineering.integrate(b.id, stop.signal, integrationInput.message);
    pending.push(cancelled);
    await waitFor(() => turns.mock.calls.some(([, s]) => s === stop.signal), 25_000);
    stop.abort();
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
    expect(store.latestIntegration(b.id, b.goalRevision)).toBeUndefined();

    const second = engineering.integrate(b.id, signal, integrationInput.message);
    pending.push(second);
    await waitFor(() => turns.mock.calls.length === 3, 25_000);
    releaseA();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(writes.mock.calls.filter(([, cwd]) => cwd === project).map(([id]) => id)).toEqual([a.id, b.id]);
    const firstCandidate = store.latestIntegration(a.id, a.goalRevision)!.candidate;
    const secondCandidate = store.latestIntegration(b.id, b.goalRevision)!.candidate;
    expect(firstCandidate).toMatchObject({ targetSha: a.baseSha, mergeSha: firstResult.mergeSha });
    expect(secondCandidate).toMatchObject({ targetSha: firstResult.mergeSha, mergeSha: secondResult.mergeSha });
    const ref = async (cwd: string, name = "HEAD") => (await exec("git", ["rev-parse", name], { cwd })).stdout.trim();
    expect(await ref(project)).toBe(secondResult.mergeSha);
    expect(await ref(project, "HEAD^1")).toBe(firstResult.mergeSha);
    expect(await ref(a.worktree!)).toBe(firstResult.mergeSha);
    expect(await ref(b.worktree!)).toBe(secondResult.mergeSha);
    for (const file of ["page.txt", "second.txt"])
      expect(await readFile(join(project, file), "utf8")).toMatch(/^validation page\r?\n$/);
  } finally {
    releaseA();
    await Promise.allSettled(pending);
    await runner.close();
    store.close();
  }
}, 120_000);

it("refuses a foreign Task checkout before a check or first delivery can stage its draft", async () => {
  const { project, task, store, runner, engineering, data, signal, sha } = await checkedIntegration();
  const wt = task.worktree!;
  const git = async (...args: string[]) => (await exec("git", args, { cwd: wt })).stdout.trim();
  const config = testConfig(project, data, 4310);
  const runtime = new Runtime(config, store, controlledFactory(config, store, async () => "ok").factory);
  try {
    const owned = await git("branch", "--show-current");
    const main = await git("rev-parse", "main");
    await git("switch", "-qc", "user-draft");
    const draft = join(wt, "draft.txt");
    await writeFile(draft, "first edit\n");
    await git("add", "draft.txt");
    await writeFile(draft, "first edit\nsecond edit\n");
    await writeFile(join(wt, "untracked.txt"), "personal draft\n");
    const staged = await git("diff", "--cached"), status = await git("status", "--porcelain");
    for (const attempt of [
      () => engineering.integrate(task.id, signal, integrationInput.message),
      () => runtime.runCheck(task.id, "Verify task", "echo verified", signal),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ code: "TASK_SOURCE_CHANGED" });
      expect(await git("branch", "--show-current")).toBe("user-draft");
      expect(await git("rev-parse", "user-draft")).toBe(sha);
      expect(await git("rev-parse", owned)).toBe(sha);
      expect(await git("rev-parse", "main")).toBe(main);
      expect(await git("diff", "--cached")).toBe(staged);
      expect(await git("status", "--porcelain")).toBe(status);
    }
    expect(store.checks(task.id)).toHaveLength(1);
  } finally { await runtime.close(); await runner.close(); store.close(); }
});

it("locks the Task checkout during checkpoint staging and binds check evidence to its branch", async () => {
  const { task, store, runner, engineering, data, project, signal } = await checkedIntegration();
  const wt = task.worktree!;
  const git = async (...args: string[]) => (await exec("git", args, { cwd: wt })).stdout.trim();
  const config = testConfig(project, data, 4310);
  const runtime = new Runtime(config, store, controlledFactory(config, store, async () => "ok").factory);
  try {
    const owned = await git("branch", "--show-current"), before = await git("rev-parse", "HEAD");
    await git("branch", "user-draft");
    await writeFile(join(wt, "page.txt"), "task checkpoint\n");
    const execute = runner.exec.bind(runner);
    let attempted = false;
    vi.spyOn(runner, "exec").mockImplementation(async (...args) => {
      if (!attempted && args[1] === wt && args[2] === "git" && args[3].includes("add") && args[3].includes("--all")) {
        attempted = true;
        await expect(git("switch", "user-draft")).rejects.toThrow();
      }
      return execute(...args);
    });
    const source = await engineering.checkpoint(task, "Task changes", signal);
    expect(attempted).toBe(true);
    expect(source).not.toBe(before);
    expect(await git("rev-parse", owned)).toBe(source);
    expect(await git("rev-parse", "user-draft")).toBe(before);
    expect(await git("status", "--porcelain")).toBe("");
    await git("branch", "-f", "user-draft", source);
    await expect(runtime.runCheck(task.id, "Switch during check", "git switch user-draft", signal))
      .rejects.toMatchObject({ code: "TASK_SOURCE_CHANGED" });
    expect(store.checks(task.id)).toHaveLength(1);
  } finally { await runtime.close(); await runner.close(); store.close(); }
});

it.each(["switch", "advance"])("rejects a Task source %s after candidate preparation and before project publication", async change => {
  const { project, task, engineering, store, runner, signal, sha } = await checkedIntegration();
  const git = async (...args: string[]) => (await exec("git", args, { cwd: task.worktree! })).stdout.trim();
  const before = await git("rev-parse", "main");
  const execute = runner.exec.bind(runner);
  let changed = false;
  vi.spyOn(runner, "exec").mockImplementation(async (...args) => {
    const result = await execute(...args);
    if (!changed && args[3].includes("--no-ff")) {
      changed = true;
      if (change === "switch") await git("switch", "-qc", "scratch", sha);
      else await git("-c", "user.name=Test", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false",
        "commit", "-qm", "Updated task source", "--allow-empty");
    }
    return result;
  });
  try {
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({ code: "TASK_SOURCE_CHANGED" });
    expect(changed).toBe(true);
    expect(await git("rev-parse", "main")).toBe(before);
    expect(await exists(join(project, "page.txt"))).toBe(false);
  } finally { await runner.close(); store.close(); }
});

it("archives specs and integrates with unrelated staged, unstaged, and untracked changes intact", async () => {
  const { project, store, runner, engineering, task, root, data, signal } = await checkedIntegration();
  try {
    const checklist = join(root, "tasks.md");
    const verified = await readFile(checklist, "utf8");
    await writeFile(checklist, verified + "* [ ] Still pending\n");
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({ code: "TODOS_UNFINISHED" });
    expect(store.task(task.id).mergeSha).toBeNull();
    expect(await exists(root)).toBe(true);
    await writeFile(checklist, verified);
    await exec("git", ["config", "core.splitIndex", "true"], { cwd: project });
    await exec("git", ["config", "merge.log", "true"], { cwd: project });
    await writeFile(join(project, "README.md"), "user staged\n");
    await exec("git", ["add", "README.md"], { cwd: project });
    await writeFile(join(project, "README.md"), "user unstaged\n");
    await writeFile(join(project, "user-note.txt"), "preserve user work");
    await writeFile(join(project, ".git/info/exclude"), "ignored-local.txt\n");
    await writeFile(join(project, "ignored-local.txt"), "keep ignored file");
    const state = async () => Promise.all([
      exec("git", ["diff", "--cached"], { cwd: project }),
      exec("git", ["diff"], { cwd: project }),
    ]).then(parts => parts.map(part => part.stdout));
    const before = await state();
    const target = (await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim();
    const message = [
      integrationInput.message, "", "Exercise delivery with a page instead of a stub.", "",
      "BREAKING CHANGE: the validation entry now opens the page", "Refs: #42",
    ].join("\n");
    const result = await engineering.integrate(task.id, signal, message);
    const parents = (await exec("git", ["show", "-s", "--format=%P", "HEAD"], { cwd: project })).stdout.trim().split(" ");
    expect(parents).toEqual([target, store.latestIntegration(task.id, 1)?.sourceSha]);
    expect((await exec("git", ["show", "-s", "--format=%B", "HEAD"], { cwd: project })).stdout.trimEnd()).toBe(message);
    expect((await exec("git", ["rev-parse", "HEAD"], { cwd: task.worktree! })).stdout.trim()).toBe(result.mergeSha);
    expect(basename(dirname(result.changeRoot!))).toBe("archive");
    expect((await engineering.todos(result)).every(todo => todo.done)).toBe(true);
    expect(await readFile(join(project, "page.txt"), "utf8")).toMatch(/^validation page\r?\n$/);
    expect(await readFile(join(project, "user-note.txt"), "utf8")).toBe("preserve user work");
    expect(await readFile(join(project, "ignored-local.txt"), "utf8")).toBe("keep ignored file");
    expect(await state()).toEqual(before);
    expect((await readdir(data)).filter(name => name.startsWith("integration-"))).toEqual([]);
  } finally { await runner.close(); store.close(); }
});

it.each([
  ["commit.cleanup", "strip"],
  ["i18n.commitEncoding", "ISO-8859-1"],
])("preserves the published merge message with %s=%s", async (key, value) => {
  const { project, store, runner, engineering, task, signal } = await checkedIntegration();
  const configFile = join(project, ".git/config");
  const message = "fix(delivery): preserve café labels\n\n# Background\nKeep labels readable.\n\nRefs: #42";
  try {
    await exec("git", ["config", "--local", key, value], { cwd: project });
    const config = await readFile(configFile);
    const result = await engineering.integrate(task.id, signal, message);
    const head = await exec("git", ["rev-parse", "HEAD"], { cwd: project });
    const actual = await exec("git", ["show", "-s", "--format=%B", "--encoding=UTF-8", "HEAD"], { cwd: project });
    expect(head.stdout.trim()).toBe(result.mergeSha);
    expect(actual.stdout.trimEnd()).toBe(message);
    expect(await readFile(configFile)).toEqual(config);
  } finally { await runner.close(); store.close(); }
});

it("does not publish a merge when a Git hook rewrites its message to an invalid format", async () => {
  const { project, store, runner, engineering, task, data, signal } = await checkedIntegration();
  const git = async (...args: string[]) => (await exec("git", args, { cwd: project })).stdout.trim();
  try {
    const before = await git("rev-parse", "HEAD");
    const hook = join(data, "prepare-commit-msg");
    await writeFile(hook, [
      "#!/bin/sh",
      'if test "$2" = merge; then',
      '  echo "Rewritten merge message" > "$1"',
      "fi",
    ].join("\n") + "\n");
    await chmod(hook, 0o755);
    await git("config", "core.hooksPath", data);
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({
      code: "INTEGRATION_MESSAGE_INVALID", diagnostic: expect.stringContaining("首行须为"),
    });
    expect(await git("rev-parse", "HEAD")).toBe(before);
    expect(store.latestIntegration(task.id, 1)).toBeUndefined();
    expect(store.task(task.id).mergeSha).toBeNull();
  } finally { await runner.close(); store.close(); }
});

it("integrates in the bound checkout with an obsolete Git path and unrelated local work", async () => {
  const { project, store, runner, engineering, task, signal } = await checkedIntegration();
  const readme = join(project, "README.md");
  const configFile = join(project, ".git/config");
  const git = async (...args: string[]) =>
    (await exec("git", [`--work-tree=${project}`, ...args], { cwd: project })).stdout;
  try {
    await git("config", "--local", "core.worktree", join(project, "previous-checkout"));
    const originalConfig = await readFile(configFile, "utf8");
    await writeFile(readme, "staged note\n");
    await git("add", "README.md");
    await writeFile(readme, "staged note\nworking note\n");
    await writeFile(join(project, "user-note.txt"), "untracked note\n");
    const staged = await git("diff", "--cached");
    const unstaged = await git("diff");
    const status = await git("status", "--porcelain");

    const result = await engineering.integrate(task.id, signal, integrationInput.message);
    expect(result.mergeSha).toBeTruthy();
    expect(result.mergeSha).toBe((await git("rev-parse", "HEAD")).trim());
    expect(await engineering.git(task.id, task.worktree!, ["rev-parse", "HEAD"])).toBe(result.mergeSha);
    expect(basename(dirname(result.changeRoot!))).toBe("archive");
    expect(await readFile(join(project, "page.txt"), "utf8")).toMatch(/^validation page\r?\n$/);
    expect(await readFile(join(project, "user-note.txt"), "utf8")).toBe("untracked note\n");
    expect(await git("diff", "--cached")).toBe(staged);
    expect(await git("diff")).toBe(unstaged);
    expect(await git("status", "--porcelain")).toBe(status);
    expect(await readFile(configFile, "utf8")).toBe(originalConfig);
  } finally { await runner.close(); store.close(); }
});

it("protects local files at the point of application and resumes an interrupted worktree sync", async () => {
  const { project, store, runner, engineering, task, root, sha, data, signal } = await checkedIntegration();
  const head = async () => (await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim();
  try {
    const before = await head();
    const collision = join(project, "page.txt");
    const exclude = join(project, ".git/info/exclude");
    // Even identical content belongs to the user if it predates checkout.
    const localCopy = await readFile(join(task.worktree!, "page.txt"));
    await writeFile(collision, localCopy);
    for (const ignored of [false, true]) {
      if (ignored) await writeFile(exclude, "page.txt\n");
      await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({
        code: "INTEGRATION_APPLY_BLOCKED", repair: "task-source", diagnostic: expect.stringContaining("page.txt"),
      });
      expect(await head()).toBe(before);
      expect(await readFile(collision)).toEqual(localCopy);
      expect(store.task(task.id).mergeSha).toBeNull();
      expect(store.task(task.id).changeRoot).toBe(task.changeRoot);
      expect(store.latestIntegration(task.id, 1)?.verifiedSha).toBe(sha);
      const plan = join(root, "design.md");
      const content = await readFile(plan, "utf8");
      await writeFile(plan, content + "\nCompatible delivery plan.\n");
      await engineering.requirePlan(store.task(task.id), signal);
      await writeFile(plan, content);
    }
    await rm(collision);
    const check = store.checks(task.id)[0]!;
    store.check({ ...check, id: newId("check"), exitCode: 1, createdAt: new Date(Date.now() + 1000).toISOString() });
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({ code: "CHECK_REQUIRED" });
    expect(await head()).toBe(before);
    store.check({ ...check, id: newId("check"), exitCode: 0, createdAt: new Date(Date.now() + 2000).toISOString() });
    const original = runner.applyBranch.bind(runner);
    const interrupted = new AbortController();
    const git = vi.spyOn(runner, "applyBranch").mockImplementation((...args) => {
      if (args[1] === task.worktree) {
        interrupted.abort();
        interrupted.signal.throwIfAborted();
      }
      return original(...args);
    });
    await expect(engineering.integrate(task.id, interrupted.signal, integrationInput.message)).rejects.toMatchObject({ name: "AbortError" });
    git.mockRestore();
    const applied = await head();
    expect(applied).not.toBe(before);
    expect(store.task(task.id).mergeSha).toBeNull();
    const taskGit = async (...args: string[]) => (await exec("git", args, { cwd: task.worktree! })).stdout.trim();
    await taskGit("-c", "user.name=Test", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false",
      "commit", "--allow-empty", "-m", "Task work advanced");
    const advanced = await taskGit("rev-parse", "HEAD");
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({ code: "INTEGRATION_SYNC_BLOCKED" });
    expect(await taskGit("rev-parse", "HEAD")).toBe(advanced);
    expect(await head()).toBe(applied);
    await taskGit("reset", "--soft", sha);
    expect((await engineering.integrate(task.id, signal, "feat: describe the same task on retry")).mergeSha).toBe(applied);
    expect(await head()).toBe(applied);
    expect(await taskGit("show", "-s", "--format=%B", applied)).toBe(integrationInput.message);
    expect((await exec("git", ["rev-parse", "HEAD"], { cwd: task.worktree! })).stdout.trim()).toBe(applied);
    expect(store.eventList(task.id).filter(e => e.summary === "已在临时工作区归档 OpenSpec")).toHaveLength(1);
    expect((await readdir(data)).filter(name => name.startsWith("integration-"))).toEqual([]);
  } finally { await runner.close(); store.close(); }
});

it("refuses to apply a prepared integration when the target advances", async () => {
  const { project, store, runner, engineering, task, signal } = await checkedIntegration();
  const apply = runner.applyBranch.bind(runner);
  const attempts = vi.spyOn(runner, "applyBranch").mockImplementationOnce(async (...args) => {
    await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "--allow-empty", "-m", "Project advanced"], { cwd: project });
    await apply(...args);
  });
  try {
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({ code: "TARGET_CHANGED" });
    expect(store.task(task.id).mergeSha).toBeNull();
    expect(await exists(join(project, "page.txt"))).toBe(false);
  } finally { attempts.mockRestore(); await runner.close(); store.close(); }
});

it("rejects a branch switch at the final write boundary even when both refs have the same tip", async () => {
  const { project, store, runner, engineering, task, signal } = await checkedIntegration();
  const git = async (...args: string[]) => (await exec("git", args, { cwd: project })).stdout;
  const before = await git("rev-parse", "main");
  await git("branch", "other");
  await writeFile(join(project, "README.md"), "staged work\n");
  await git("add", "README.md");
  await writeFile(join(project, "README.md"), "unstaged work\n");
  const staged = await git("diff", "--cached"), unstaged = await git("diff");
  const apply = runner.applyBranch.bind(runner);
  const boundary = vi.spyOn(runner, "applyBranch").mockImplementationOnce(async (...args) => {
    await git("switch", "other");
    await apply(...args);
  });
  try {
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({ code: "TARGET_CHANGED" });
    expect(boundary).toHaveBeenCalledTimes(1);
    expect(await git("rev-parse", "main")).toBe(before);
    expect(await git("rev-parse", "other")).toBe(before);
    expect(await git("diff", "--cached")).toBe(staged);
    expect(await git("diff")).toBe(unstaged);
    expect(await exists(join(project, "page.txt"))).toBe(false);
    expect(store.task(task.id).mergeSha).toBeNull();
    await git("switch", "main");
    expect((await engineering.integrate(task.id, signal, integrationInput.message)).mergeSha).toBeTruthy();
  } finally { await runner.close(); store.close(); }
});

it.each([false, true])("preserves the user's next commit after a failed ref update (concurrent edit: %s)", async editPage => {
  const { project, store, runner, engineering, task, data, signal } = await checkedIntegration();
  const git = async (...args: string[]) => (await exec("git", args, { cwd: project })).stdout;
  try {
    await git("config", "user.name", "Test");
    await git("config", "user.email", "test@localhost");
    if (editPage) await git("config", "core.splitIndex", "true");
    await writeFile(join(project, "README.md"), "first edit\n");
    await git("add", "README.md");
    await writeFile(join(project, "README.md"), "first edit\nsecond edit\n");
    const before = await git("rev-parse", "main");
    const changes = await git("status", "--porcelain");

    // The detached checkout runs post-merge after writing the project files,
    // while the named branch's update-ref process is still waiting for commit.
    const referenceHook = join(data, "reference-transaction");
    const mergeHook = join(data, "post-merge");
    await writeFile(referenceHook, [
      "#!/bin/sh",
      'if test "$1" = prepared && grep -q " refs/heads/main$"; then',
      '  echo "$PPID" > "$(dirname "$0")/publisher"',
      "fi",
    ].join("\n") + "\n");
    await writeFile(mergeHook, [
      "#!/bin/sh",
      'pidfile="$(dirname "$0")/publisher"',
      'test -f "$pidfile" || exit 0',
      ...(editPage ? ['echo "new user edit" > page.txt'] : []),
      'kill -TERM "$(cat "$pidfile")" && mv "$pidfile" "$(dirname "$0")/after-checkout"',
    ].join("\n") + "\n");
    await chmod(referenceHook, 0o755);
    await chmod(mergeHook, 0o755);
    await git("config", "core.hooksPath", data);
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({
      code: "INTEGRATION_APPLY_BLOCKED", repair: undefined,
      ...(editPage ? { diagnostic: expect.stringContaining("page.txt") } : {}),
    });
    expect(await exists(join(data, "after-checkout"))).toBe(true);
    expect(await git("rev-parse", "main")).toBe(before);
    expect(await git("status", "--porcelain")).toBe(changes + (editPage ? "?? page.txt\n" : ""));
    if (editPage) expect(await readFile(join(project, "page.txt"), "utf8")).toBe("new user edit\n");
    await git("-c", "commit.gpgsign=false", "commit", "-m", "Save ordinary local edit");
    expect(await git("diff", "--name-only", "HEAD^", "HEAD")).toBe("README.md\n");
    expect(await git("show", "HEAD:README.md")).toBe("first edit\n");
    expect(await readFile(join(project, "README.md"), "utf8")).toBe("first edit\nsecond edit\n");
  } finally { await runner.close(); store.close(); }
});

it("restores original line endings when branch publication fails after checkout", async () => {
  const { project, store, runner, engineering, task, data, signal } = await checkedIntegration({ updatesReadme: true });
  const git = async (...args: string[]) => (await exec("git", args, { cwd: project })).stdout.trim();
  const readme = join(project, "README.md");
  const index = join(project, ".git/index");
  try {
    vi.stubEnv("GIT_CONFIG_GLOBAL", devNull);
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    await writeFile(join(project, ".git/info/attributes"), "README.md text eol=crlf\n");
    const before = await readFile(readme, "utf8");
    expect(before).toBe("# Validation project\n");
    expect(await git("status", "--porcelain")).toBe("");
    const head = await git("rev-parse", "HEAD");
    const staged = await readFile(index);
    await writeFile(join(data, "reference-transaction"), [
      "#!/bin/sh",
      'if test "$1" = prepared && grep -q " refs/heads/main$"; then',
      '  echo "$PPID" > "$(dirname "$0")/publisher"',
      "fi",
    ].join("\n") + "\n", { mode: 0o755 });
    await writeFile(join(data, "post-merge"), [
      "#!/bin/sh", 'dir=$(dirname "$0")', 'test -f "$dir/publisher" || exit 0',
      'cp README.md "$dir/checked-out"', 'kill -TERM "$(cat "$dir/publisher")"',
    ].join("\n") + "\n", { mode: 0o755 });
    await git("config", "core.hooksPath", data);

    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({ code: "INTEGRATION_APPLY_BLOCKED" });
    expect(await readFile(join(data, "checked-out"), "utf8")).toBe("task version\r\n");
    expect(await readFile(readme, "utf8")).toBe(before);
    expect(await readFile(index)).toEqual(staged);
    expect(await git("rev-parse", "HEAD")).toBe(head);
    expect(await git("status", "--porcelain")).toBe("");
    expect(await exists(index + ".lock")).toBe(false);
    expect((await readdir(project)).some(name => name.startsWith(".pidone-checkout-"))).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    await runner.close();
    store.close();
  }
});

it.each(["filter", "sibling"])("restores project files and staging after checkout failure: %s", async failure => {
  const root = await tempDir();
  const git = async (...args: string[]) => (await exec("git", args, { cwd: root })).stdout.trim();
  try {
    await git("init", "-qb", "main", "--template=");
    await git("config", "user.name", "Test");
    await git("config", "user.email", "test@localhost");
    await git("config", "commit.gpgsign", "false");
    await mkdir(join(root, "old"));
    await writeFile(join(root, "old/one.txt"), "one\n");
    await writeFile(join(root, "old/two.txt"), "two\n");
    await writeFile(join(root, "README"), "base\n");
    await writeFile(join(root, ".gitattributes"), "zz.asset filter=asset\n");
    await git("add", ".");
    await git("commit", "-qm", "Base");
    const base = await git("rev-parse", "HEAD");
    await git("switch", "-qc", "task");
    await git("rm", "-qr", "old");
    await writeFile(join(root, "a-delivered"), "delivery\n");
    await writeFile(join(root, "b-edited"), "task text\n");
    await writeFile(join(root, "zz.asset"), "asset\n");
    await git("add", ".");
    await git("commit", "-qm", "Task");
    const candidate = await git("rev-parse", "HEAD");
    await git("switch", "-q", "main");
    const privateWorkspace = join(root, ".git", "checkout");
    await git("worktree", "add", "--detach", "--no-checkout", privateWorkspace, base);
    const privateDir = await git("-C", privateWorkspace, "rev-parse", "--absolute-git-dir");
    await writeFile(join(root, "README"), "staged\n");
    await git("add", "README");
    await writeFile(join(root, "README"), "unstaged\n");
    const staged = await git("diff", "--cached");
    if (failure === "filter") {
      await git("config", "filter.asset.smudge", "echo user-edit > b-edited && false");
      await git("config", "filter.asset.required", "true");
    } else {
      const hooks = join(root, ".git/hooks");
      await mkdir(hooks, { recursive: true });
      await writeFile(join(hooks, "reference-transaction"), [
        "#!/bin/sh", 'if test "$1" = prepared && grep -q " refs/heads/main$"; then echo "$PPID" > "$(dirname "$0")/publisher"; fi',
      ].join("\n"), { mode: 0o755 });
      await writeFile(join(hooks, "post-merge"), [
        "#!/bin/sh", "mkdir -p old", "echo note > old/note.txt", 'kill -TERM "$(cat "$(dirname "$0")/publisher")"',
      ].join("\n"), { mode: 0o755 });
      await git("config", "core.hooksPath", hooks);
    }
    await expect(applyToBranch(root, privateDir, "main", base, candidate, new AbortController().signal))
      .rejects.toThrow(failure === "filter" ? /smudge filter/ : /无法确认目标版本更新/);
    expect(await git("rev-parse", "HEAD")).toBe(base);
    expect(await git("diff", "--cached")).toBe(staged);
    expect(await readFile(join(root, "README"), "utf8")).toBe("unstaged\n");
    expect(await readFile(join(root, "old/one.txt"), "utf8")).toBe("one\n");
    expect(await readFile(join(root, "old/two.txt"), "utf8")).toBe("two\n");
    expect(await exists(join(root, "a-delivered"))).toBe(false);
    expect(await exists(join(root, "zz.asset"))).toBe(false);
    if (failure === "filter") expect(await readFile(join(root, "b-edited"), "utf8")).toBe("user-edit\n");
    else {
      expect(await exists(join(root, "b-edited"))).toBe(false);
      expect(await readFile(join(root, "old/note.txt"), "utf8")).toBe("note\n");
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

it.each([
  ["reject", "committed"], ["edit", "committed"], ["delete", "committed"], ["success", "committed"],
  ["reject", "staged"], ["reject", "untracked"], ["success", "mixed"],
  ["ref-failure", "committed"], ["ref-edit", "committed"], ["ref-delete", "committed"],
])("protects existing filtered files through conversion: %s, %s attributes", async (scenario, attributes) => {
  const root = await tempDir();
  const git = async (...args: string[]) => (await exec("git", args, { cwd: root })).stdout.trim();
  try {
    await git("init", "-qb", "main", "--template=");
    await git("config", "user.name", "Test");
    await git("config", "user.email", "test@localhost");
    await git("config", "commit.gpgsign", "false");
    const mixed = attributes === "mixed";
    if (mixed) await mkdir(join(root, "nested"));
    const asset = join(root, mixed ? "nested/tracked.asset" : "tracked.asset");
    const old = Buffer.from("old bytes\0\r\n");
    await writeFile(asset, old);
    const attrPath = join(root, ".gitattributes");
    const rules = "tracked.asset -text filter=asset\n";
    if (attributes === "committed") await writeFile(attrPath, rules);
    await git("add", ".");
    await git("commit", "-qm", "Base");
    const base = await git("rev-parse", "HEAD");
    await git("switch", "-qc", "task");
    await writeFile(asset, "new bytes\n");
    await git("commit", "-qam", "Task");
    const candidate = await git("rev-parse", "HEAD");
    await git("switch", "-q", "main");
    const privateWorkspace = join(root, ".git", "checkout");
    await git("worktree", "add", "--detach", "--no-checkout", privateWorkspace, base);
    const privateDir = await git("-C", privateWorkspace, "rev-parse", "--absolute-git-dir");
    await writeFile(join(root, "notes.txt"), "staged notes");
    await git("add", "notes.txt");
    if (attributes !== "committed") await writeFile(attrPath, rules);
    if (attributes === "staged" || mixed) await git("add", ".gitattributes");
    if (mixed) {
      await writeFile(attrPath, "tracked.asset -filter\n");
      await writeFile(join(root, "nested/.gitattributes"), "*.csv text\n");
    }
    const staged = await git("diff", "--cached");
    const driver = join(root, ".git", "convert");
    const duringConversion = scenario === "edit" ? 'echo editor > tracked.asset' :
      scenario === "delete" ? 'rm -f tracked.asset' : ":";
    await writeFile(driver, [
      "#!/bin/sh", 'data=$(cat)', 'if test "$data" = "new bytes"; then',
      '  test ! -f .git/converted || exit 1', '  touch .git/converted', "  " + duringConversion,
      scenario === "reject" ? "  exit 1" : '  echo "converted"; exit 0', "fi", 'printf "%s" "$data"',
    ].join("\n") + "\n", { mode: 0o755 });
    await git("config", "filter.asset.smudge", ".git/convert");
    await git("config", "filter.asset.clean", "sed 's/^converted$/new bytes/'");
    await git("config", "filter.asset.required", "true");
    if (scenario.startsWith("ref-")) {
      const hooks = join(root, ".git/hooks");
      await mkdir(hooks, { recursive: true });
      await writeFile(join(hooks, "reference-transaction"), [
        "#!/bin/sh", 'if test "$1" = prepared && grep -q " refs/heads/main$"; then echo "$PPID" > "$(dirname "$0")/publisher"; fi',
      ].join("\n"), { mode: 0o755 });
      await writeFile(join(hooks, "post-merge"), [
        "#!/bin/sh", 'test "$(cat tracked.asset)" = converted || exit 1',
        scenario === "ref-edit" ? "echo editor > tracked.asset" : scenario === "ref-delete" ? "rm tracked.asset" : ":",
        'kill -TERM "$(cat "$(dirname "$0")/publisher")"',
      ].join("\n"), { mode: 0o755 });
      await git("config", "core.hooksPath", hooks);
    }
    const applying = applyToBranch(root, privateDir, "main", base, candidate, new AbortController().signal);
    if (scenario === "success") {
      await applying;
      expect(await git("rev-parse", "main")).toBe(candidate);
      expect(await readFile(asset, "utf8")).toBe("converted\n");
    } else {
      await expect(applying).rejects.toThrow();
      expect(await git("rev-parse", "main")).toBe(base);
      if (scenario.endsWith("delete")) expect(await exists(asset)).toBe(false);
      else expect(await readFile(asset)).toEqual(scenario.endsWith("edit") ? Buffer.from("editor\n") : old);
    }
    expect(await git("diff", "--cached")).toBe(staged);
    expect(await readFile(attrPath, "utf8")).toBe(mixed ? "tracked.asset -filter\n" : rules);
    if (mixed) expect(await readFile(join(root, "nested/.gitattributes"), "utf8")).toBe("*.csv text\n");
    expect((await readdir(root)).filter(name => name.startsWith(".pidone-checkout-"))).toEqual([]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it.each(["update", "delete", "user edit"] as const)("rolls back %s without invoking filters again", async scenario => {
  const root = await tempDir();
  const fixture = join(root, "fixture");
  const project = join(root, "project");
  const gate = join(fixture, "release");
  await mkdir(fixture);
  await mkdir(project);
  const git = async (...args: string[]) => (await exec("git", args, { cwd: project })).stdout.trim();
  const controller = new AbortController();
  let applying: Promise<unknown> | undefined;
  let settled = false;
  try {
    await git("init", "-qb", "main", "--template=");
    await git("config", "user.name", "Test");
    await git("config", "user.email", "test@localhost");
    await git("config", "commit.gpgsign", "false");
    const early = join(project, "a-early.asset");
    const attrs = join(project, ".gitattributes");
    const rules = "a-early.asset -text filter=old\nzz-late.asset filter=late\n";
    await writeFile(early, "repository bytes\n");
    await writeFile(attrs, rules);
    await git("add", ".");
    await git("commit", "-qm", "Base");
    const base = await git("rev-parse", "HEAD");
    await git("switch", "-qc", "candidate");
    if (scenario === "delete") await rm(early);
    else await writeFile(early, "candidate bytes\n");
    await writeFile(attrs, "zz-late.asset filter=late\n");
    await writeFile(join(project, "zz-late.asset"), "new candidate file\n");
    await git("add", "-A");
    await git("commit", "-qm", "Candidate");
    const candidate = await git("rev-parse", "HEAD");
    await git("switch", "-q", "main");
    const privateWorkspace = join(root, "checkout");
    await git("worktree", "add", "--detach", "--no-checkout", privateWorkspace, base);
    const privateDir = await git("-C", privateWorkspace, "rev-parse", "--absolute-git-dir");

    const oldBytes = "workspace-repository bytes\n";
    await writeFile(join(project, "note"), "staged\n");
    await git("add", "note");
    const staged = await git("diff", "--cached");
    await writeFile(join(project, "note"), "user edit\n");
    for (const name of ["old", "late"]) {
      const driver = join(fixture, name);
      await writeFile(driver, [
        "#!/bin/sh", 'dir=$(dirname "$0")',
        `touch "$dir/started-${name}"`,
        'while ! test -e "$dir/release"; do sleep 0.05; done',
        name === "old" ? "sed 's/^/workspace-/'" : "cat",
      ].join("\n") + "\n", { mode: 0o755 });
      await git("config", `filter.${name}.smudge`, driver);
      await git("config", `filter.${name}.clean`, name === "old" ? "sed 's/^workspace-//'" : "cat");
      await git("config", `filter.${name}.required`, "true");
    }
    await writeFile(gate, "");
    await rm(early);
    await git("restore", "--source", base, "--worktree", "--staged", "--", "a-early.asset");
    expect(await readFile(early, "utf8")).toBe(oldBytes);
    await rm(join(fixture, "started-old"));
    await rm(gate);
    applying = applyToBranch(project, privateDir, "main", base, candidate, controller.signal)
      .then(() => undefined, error => error).finally(() => { settled = true; });
    await vi.waitFor(async () => expect(settled || await exists(join(fixture, "started-late"))).toBe(true), { timeout: 5000 });
    if (settled) throw await applying;
    if (scenario === "delete") expect(await exists(early)).toBe(false);
    else expect(await readFile(early, "utf8")).toBe("candidate bytes\n");
    if (scenario === "user edit") await writeFile(early, "edited while stopping\n");
    controller.abort();
    await vi.waitFor(async () => expect(settled || await exists(join(fixture, "started-old"))).toBe(true), { timeout: 4500 });
    expect(await exists(join(fixture, "started-old"))).toBe(false);
    expect(await applying).toBeInstanceOf(Error);
    expect(await exists(join(project, ".git/index.lock"))).toBe(false);
    expect((await readdir(project)).filter(name => name.startsWith(".pidone-checkout-"))).toEqual([]);
    expect(await readFile(early, "utf8")).toBe(scenario === "user edit" ? "edited while stopping\n" : oldBytes);
    expect(await readFile(attrs, "utf8")).toBe(rules);
    expect(await exists(join(project, "zz-late.asset"))).toBe(false);
    expect(await git("rev-parse", "HEAD")).toBe(base);
    expect(await git("diff", "--cached")).toBe(staged);
    expect(await readFile(join(project, "note"), "utf8")).toBe("user edit\n");
  } finally {
    controller.abort();
    await writeFile(gate, "");
    await applying;
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  ["candidate", false], ["staged", false], ["untracked", false], ["staged", true], ["untracked", true],
] as const)("checks existing file conversion with %s attributes (representable: %s)", async (source, representable) => {
  const root = await tempDir();
  const git = async (...args: string[]) => (await exec("git", args, { cwd: root })).stdout.trim();
  try {
    await git("init", "-qb", "main", "--template=");
    await git("config", "user.name", "Test");
    await git("config", "user.email", "test@localhost");
    await git("config", "commit.gpgsign", "false");
    const file = join(root, "message.txt"), attrs = join(root, ".gitattributes");
    const old = Buffer.from("original\n");
    const candidateText = representable ? "café\n" : "new 😀\n";
    const progressFilter = source === "untracked" && representable;
    const rules = "message.txt -text working-tree-encoding=ISO-8859-1" + (progressFilter ? " filter=progress" : "") + "\n";
    if (progressFilter) {
      await git("config", "filter.progress.smudge", "echo 'converting file' >&2; cat");
      await git("config", "filter.progress.clean", "cat");
    }
    await writeFile(file, old);
    await git("add", "message.txt");
    await git("commit", "-qm", "Base");
    const base = await git("rev-parse", "HEAD");
    await git("switch", "-qc", "task");
    await writeFile(file, candidateText);
    await git("add", "message.txt");
    if (source === "candidate") {
      await writeFile(attrs, rules);
      await git("add", ".gitattributes");
    }
    await git("commit", "-qm", "Task");
    const candidate = await git("rev-parse", "HEAD");
    // A deliberately unrepresentable blob cannot be clean in its task checkout.
    await git("switch", "--discard-changes", "-q", "main");
    if (source !== "candidate") await writeFile(attrs, rules);
    if (source === "staged") await git("add", ".gitattributes");
    await writeFile(join(root, "note"), "staged\n");
    await git("add", "note");
    await writeFile(join(root, "note"), "unstaged\n");
    const staged = await git("diff", "--cached");
    const privateWorkspace = join(root, ".git", "checkout");
    await git("worktree", "add", "--detach", "--no-checkout", privateWorkspace, base);
    const privateDir = await git("-C", privateWorkspace, "rev-parse", "--absolute-git-dir");
    const applying = applyToBranch(root, privateDir, "main", base, candidate, new AbortController().signal);
    if (representable) {
      await applying;
      expect(await git("rev-parse", "main")).toBe(candidate);
      expect(await readFile(file)).toEqual(Buffer.from("café\n", "latin1"));
    } else {
      await expect(applying).rejects.toThrow("message.txt");
      expect(await git("rev-parse", "main")).toBe(base);
      expect(await readFile(file)).toEqual(old);
    }
    expect(await git("diff", "--cached")).toBe(staged);
    expect(await readFile(join(root, "note"), "utf8")).toBe("unstaged\n");
    expect((await readdir(root)).filter(name => name.startsWith(".pidone-checkout-"))).toEqual([]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("protects checkout and index while the named update is prepared, including on cancellation", async () => {
  const { project, store, runner, engineering, task, data } = await checkedIntegration();
  const before = (await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout;
  await exec("git", ["branch", "other"], { cwd: project });
  await exec("git", ["branch", "task-other"], { cwd: task.worktree! });
  const hook = join(data, "reference-transaction");
  const marker = join(data, "prepared"), release = join(data, "release");
  // Git invokes this hook with the ref locks already held. The marker makes
  // the competing checkout deterministic without depending on process speed.
  await writeFile(hook, [
    "#!/bin/sh",
    'if test "$1" = prepared && grep -q " refs/heads/main$"; then',
    '  touch "$(dirname "$0")/prepared"',
    '  while ! test -e "$(dirname "$0")/release"; do sleep 0.05; done',
    "fi",
  ].join("\n") + "\n");
  await chmod(hook, 0o755);
  await exec("git", ["config", "core.hooksPath", data], { cwd: project });
  const stop = new AbortController();
  const result = engineering.integrate(task.id, stop.signal, integrationInput.message).then(() => null, error => error);
  try {
    await vi.waitFor(async () => expect(await exists(marker)).toBe(true), { timeout: 10000 });
    await expect(exec("git", ["switch", "other"], { cwd: project })).rejects.toThrow();
    await expect(exec("git", ["switch", "task-other"], { cwd: task.worktree! })).rejects.toThrow();
    stop.abort();
    await writeFile(release, "");
    expect(await result).toMatchObject({ name: "AbortError" });
    expect((await exec("git", ["branch", "--show-current"], { cwd: project })).stdout.trim()).toBe("main");
    expect((await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout).toBe(before);
    expect((await exec("git", ["status", "--porcelain"], { cwd: project })).stdout).toBe("");
    expect(await exists(join(project, "page.txt"))).toBe(false);
    await exec("git", ["switch", "other"], { cwd: project });
  } finally { stop.abort(); await writeFile(release, ""); await result; await runner.close(); store.close(); }
});

it.each(["verified", "candidate", "write boundary"])("keeps the Task and scratch branches intact on a %s checkout switch", async timing => {
  const { project, task, store, runner, engineering, signal, sha } = await checkedIntegration();
  const taskGit = async (...args: string[]) => (await exec("git", args, { cwd: task.worktree! })).stdout.trim();
  const branch = await taskGit("symbolic-ref", "--short", "HEAD");
  const apply = runner.applyBranch.bind(runner);
  let candidate = "";
  let switched = false;
  const execute = runner.exec.bind(runner);
  vi.spyOn(runner, "exec").mockImplementation(async (...args) => {
    const result = await execute(...args);
    if (candidate && timing !== "write boundary" && !switched && args[1] === project &&
        args[3][0] === "merge-base" && args[3].includes(candidate)) {
      switched = true;
      await taskGit("switch", "-qc", "scratch", timing === "candidate" ? candidate : sha);
    }
    return result;
  });
  const writes = vi.spyOn(runner, "applyBranch").mockImplementation(async (...args) => {
    if (args[1] === project) {
      await apply(...args);
      candidate = args[5];
      return;
    }
    if (timing === "write boundary") await taskGit("switch", "-qc", "scratch", sha);
    await apply(...args);
  });
  try {
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({ code: "INTEGRATION_SYNC_BLOCKED" });
    expect(await taskGit("symbolic-ref", "--short", "HEAD")).toBe("scratch");
    expect(await taskGit("rev-parse", "scratch")).toBe(timing === "candidate" ? candidate : sha);
    expect(await taskGit("rev-parse", branch)).toBe(sha);
    expect(await taskGit("rev-parse", task.baseBranch!)).toBe(candidate);
    expect(store.task(task.id).mergeSha).toBeNull();
    writes.mockRestore();
    await taskGit("switch", "-q", branch);
    expect((await engineering.integrate(task.id, signal, integrationInput.message)).mergeSha).toBe(candidate);
    expect(await taskGit("rev-parse", branch)).toBe(candidate);
  } finally { writes.mockRestore(); await runner.close(); store.close(); }
});

it.each(["checkout collision", "local deletion", "index lock"])("stops on a task %s after publication and resumes only the pending sync", async blocker => {
  const { project, store, runner, engineering, task, data } = await checkedIntegration();
  const config = testConfig(project, data, 4310);
  const observed: Record<string, unknown>[] = [];
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role !== "taskLead") return "已报告下一步";
    const call = async () => {
      const response = await invoke(input, "integrate", integrationInput, signal);
      const first = response.content[0];
      if (first?.type !== "text") throw new Error("Missing integration result");
      return JSON.parse(first.text);
    };
    const result = await call();
    observed.push(result);
    if (result.blocked) {
      observed.push(await call());
      return "我会保留本地编辑，准备兼容方案并同步已交付版本。";
    }
    // Hold the resumed turn at the next real delivery step for inspection.
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const path = join(task.worktree!, "README.md");
  const lock = (await exec("git", ["rev-parse", "--path-format=absolute", "--git-path", "index.lock"], { cwd: task.worktree! })).stdout.trim();
  try {
    await writeFile(join(project, "README.md"), "new project version\n");
    await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-am", "Project edit"], { cwd: project });
    const apply = runtime.runner.applyBranch.bind(runtime.runner);
    let inject = true;
    const publish = vi.spyOn(runtime.runner, "applyBranch").mockImplementation(async (...args) => {
      if (inject && args[1] === task.worktree) {
        inject = false;
        if (blocker === "index lock") await writeFile(lock, "held by fixture", { flag: "wx" });
        else if (blocker === "local deletion") await rm(path);
        else await writeFile(path, "local task edits\n");
      }
      return apply(...args);
    });
    const syncCount = () => publish.mock.calls.filter(([, cwd]) => cwd === task.worktree).length;
    store.patchTask(task.id, { status: "paused" });
    await runtime.resume(task.id);
    await waitFor(() => store.task(task.id).status === "failed");
    await runtime.scope(task.id).job;
    expect(observed[0]).toMatchObject({
      blocked: true, code: "INTEGRATION_SYNC_BLOCKED",
      diagnostic: expect.stringContaining(blocker === "index lock" ? "index.lock" : "README.md"),
      ...(blocker === "index lock" ? { nextStep: expect.stringContaining("通过 Main 明确继续") } : {}),
    });
    expect(observed[1]).toEqual(observed[0]);
    expect(syncCount()).toBe(1);
    expect(controlled.runs.filter(run => run.input.role === "taskLead").map(run => JSON.parse(run.text).event))
      .toEqual(["task_start"]);
    expect(store.task(task.id)).toMatchObject({ mergeSha: null, pauseReason: expect.stringContaining("项目已更新") });
    const published = await engineering.git(task.id, project, ["rev-parse", "HEAD"]);
    expect(store.latestIntegration(task.id, 1)?.candidate.mergeSha).toBe(published);
    if (blocker === "index lock") {
      await runtime.resume(task.id);
      await waitFor(() => observed.length === 4 && store.task(task.id).status === "failed");
      await runtime.scope(task.id).job;
      expect(syncCount()).toBe(2);
      expect(observed[3]).toEqual(observed[2]);
      expect(await readFile(lock, "utf8")).toBe("held by fixture");
      await rm(lock);
    } else {
      if (blocker === "local deletion") expect(await exists(path)).toBe(false);
      else {
        expect(await readFile(path, "utf8")).toBe("local task edits\n");
        await writeFile(join(task.worktree!, "local-note.txt"), await readFile(path));
      }
      await exec("git", ["restore", "README.md"], { cwd: task.worktree! });
    }
    const attempts = syncCount();
    await runtime.resume(task.id);
    await waitFor(() => store.task(task.id).mergeSha === published);
    expect(store.task(task.id).mergeSha).toBe(published);
    expect(publish.mock.calls.filter(([, cwd]) => cwd === project)).toHaveLength(1);
    expect(syncCount()).toBe(attempts + 1);
    if (blocker === "checkout collision")
      expect(await readFile(join(task.worktree!, "local-note.txt"), "utf8")).toBe("local task edits\n");
    await runtime.pause(task.id);
  } finally { await runtime.close(); await runner.close(); store.close(); }
});

it.each(["modified", "deleted", "staged"])("protects a locally %s tracked file from an integration that changes it", async state => {
  const { project, store, runner, engineering, task, signal } = await checkedIntegration({ updatesReadme: true });
  const readme = join(project, "README.md");
  try {
    if (state === "deleted") await rm(readme);
    else await writeFile(readme, "user edits\n");
    if (state === "staged") await engineering.git(task.id, project, ["add", "README.md"]);
    const staged = await engineering.git(task.id, project, ["diff", "--cached"]);
    const head = await engineering.git(task.id, project, ["rev-parse", "HEAD"]);
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({
      code: "INTEGRATION_APPLY_BLOCKED", repair: "task-source", diagnostic: expect.stringContaining("README.md"),
    });
    expect(await engineering.git(task.id, project, ["rev-parse", "HEAD"])).toBe(head);
    if (state === "deleted") expect(await exists(readme)).toBe(false);
    else expect(await readFile(readme, "utf8")).toBe("user edits\n");
    expect(await engineering.git(task.id, project, ["diff", "--cached"])).toBe(staged);
    expect(store.task(task.id).mergeSha).toBeNull();
    await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-am", "Keep the project README"], { cwd: project });
    const committed = await engineering.git(task.id, project, ["rev-parse", "HEAD"]);
    await expect(engineering.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({
      code: "INTEGRATION_CONFLICT", diagnostic: expect.stringContaining("README.md"),
    });
    expect(await engineering.git(task.id, project, ["rev-parse", "HEAD"])).toBe(committed);
  } finally { await runner.close(); store.close(); }
});

it("admits only real, readable plan inputs in the active change", async () => {
  const project = await gitProject(), store = new Store(":memory:");
  const runner = new CommandRunner(store), engineering = new Engineering(serverConfig(project, await tempDir(), 4310), store, runner);
  const signal = new AbortController().signal;
  try {
    const task = await engineering.prepare(store.insertTask(taskFixture(store)), signal);
    await expect(engineering.requirePlan(task, signal)).rejects.toMatchObject({code: "PLAN_NOT_READY"});
    await writeFixturePlan(task.changeRoot!);
    const file = join(task.changeRoot!, "tasks.md");
    await rm(join(task.changeRoot!, "proposal.md"));
    await expect(engineering.requirePlan(task, signal)).rejects.toThrow("proposal");
    await writeFile(join(task.changeRoot!, "proposal.md"), "A real proposal");
    await writeFile(file, "# Tasks\n- [ ]  \n");
    await expect(engineering.requirePlan(task, signal)).rejects.toThrow(/TODO|task|check/i);
    await writeFile(file, "- [ ] Verify the first feature\n");
    await engineering.requirePlan(task, signal);
    expect(await engineering.todos(store.task(task.id))).toEqual([expect.objectContaining({text:"Verify the first feature",done:false})]);
  } finally { await runner.close(); store.close(); }
});

it("matches the OpenSpec CLI for alternate markers, wrapped text, links and empty checkboxes", async () => {
  const project = await gitProject(), store = new Store(":memory:");
  const runner = new CommandRunner(store), eng = new Engineering(serverConfig(project, await tempDir(), 4310), store, runner);
  const signal = new AbortController().signal;
  try {
    const task = await eng.prepare(store.insertTask(taskFixture(store)), signal);
    await writeFixturePlan(task.changeRoot!);
    const path = task.artifacts.tasks![0]!;
    for (const contents of [
      "* [ ] One action",
      ["- [X] Done", "  * [ ] Pending", "    wrapped description", "+ [~] Later",
       "1. [] Ordered", "2) [ x ] Checked", "- [Reference](./guide.md)", "- [A](./guide.md)", "- [ ]"].join("\r\n"),
    ]) {
      await writeFile(path, contents);
      const {stdout} = await exec("openspec", ["instructions","apply","--change",task.changeName,"--json"], {cwd: task.worktree!});
      const cli = JSON.parse(stdout);
      await eng.requirePlan(task,signal);
      const todos = await eng.todos(store.task(task.id));
      expect(todos.length).toBe(cli.progress.total);
      expect(todos.filter(t=>t.done).length).toBe(cli.progress.complete);
      expect(todos.filter(t=>t.text).map(t=>[t.text,t.done])).toEqual(cli.tasks.map((t: {description:string;done:boolean})=>[t.description,t.done]));
    }
  } finally { await runner.close(); store.close(); }
});

it("allows a conditional design omission but honors a schema that requires design", async () => {
  const project = await gitProject(), store = new Store(":memory:");
  const runner = new CommandRunner(store), eng = new Engineering(serverConfig(project,await tempDir(),4310),store,runner);
  const signal = new AbortController().signal;
  try {
    const task = await eng.prepare(store.insertTask(taskFixture(store)),signal);
    const root = task.changeRoot!, cwd = task.worktree!;
    await writeFixturePlan(root,"Correct the typo");
    await rm(join(root,"design.md"));
    await eng.requirePlan(task,signal);
    await rm(join(root,"proposal.md"));
    await expect(eng.requirePlan(task,signal)).rejects.toThrow("proposal");
    await writeFile(join(root,"proposal.md"),"Correct one typo.");
    await exec("openspec", ["schema","fork","spec-driven","required-design"],{cwd});
    const schema = join(cwd,"openspec/schemas/required-design/schema.yaml");
    const original = await readFile(schema,"utf8");
    await writeFile(schema, original.replace("When to include design.md (create only if any apply):","Always create design.md."));
    await writeFile(join(root,".openspec.yaml"),"schema: required-design\nskip_specs: true\n");
    await expect(eng.requirePlan(task,signal)).rejects.toThrow("design");
  } finally { await runner.close(); store.close(); }
});

it("rejects a required empty delta before delegation and accepts the repaired spec", async () => {
  const project = await gitProject(), store = new Store(":memory:");
  const runner = new CommandRunner(store), eng = new Engineering(serverConfig(project, await tempDir(), 4310), store, runner);
  const signal = new AbortController().signal;
  try {
    const task = await eng.prepare(store.insertTask(taskFixture(store)), signal);
    const root = task.changeRoot!, dir = join(root, "specs/counter");
    await writeFixturePlan(root);
    await writeFile(join(root, ".openspec.yaml"), "schema: spec-driven\n");
    await mkdir(dir, { recursive: true });
    const delta = join(dir, "spec.md");
    await writeFile(delta, "# Spec Delta\n\n## ADDED Requirements\n");
    await expect(eng.requirePlan(task, signal)).rejects.toMatchObject({ code: "OPENSPEC_FAILED" });
    await writeFile(delta, [
      "# Spec Delta", "", "## Purpose",
      "Describe the visible count so the test can verify how the counter is displayed in its initial state.",
      "", "## ADDED Requirements", "", "### Requirement: Display a count",
      "The page SHALL show the current count.", "", "#### Scenario: Open the page",
      "- **WHEN** the user opens the page", "- **THEN** the count is visible",
    ].join("\n"));
    await eng.requirePlan(task, signal);
    expect((await eng.todos(store.task(task.id)))[0]?.text).toBe("Verify the implementation");
  } finally { await runner.close(); store.close(); }
});

it("uses the forked schema's conditional design and full tracking glob for Card and integration", async () => {
  const project = await gitProject(), store = new Store(":memory:");
  const runner = new CommandRunner(store), eng = new Engineering(serverConfig(project, await tempDir(), 4310), store, runner);
  const signal = new AbortController().signal;
  try {
    const task = await eng.prepare(store.insertTask(taskFixture(store)), signal);
    const cwd = task.worktree!, root = task.changeRoot!;
    await writeFixturePlan(root);
    await rm(join(root, "design.md"));
    await exec("openspec", ["schema", "fork", "spec-driven", "split-plan"], {cwd});
    const schema = join(cwd, "openspec/schemas/split-plan/schema.yaml");
    const custom = parseYaml(await readFile(schema, "utf8"));
    const checklist = custom.artifacts.find((a: { id: string }) => a.id === "tasks");
    checklist.id = "checklist";
    checklist.generates = custom.apply.tracks = "plans/*.md";
    custom.apply.requires = ["checklist"];
    custom.artifacts.find((a: { id: string }) => a.id === "design").instruction =
      "Create this design document only if at least one condition below applies:\n- Cross-module changes.";
    await writeFile(schema, stringifyYaml(custom));
    await writeFile(join(root, ".openspec.yaml"), "schema: split-plan\nskip_specs: true\n");
    await mkdir(join(root, "plans"));
    const a = join(root, "plans/a.md"), b = join(root, "plans/b.md");
    await writeFile(a, "- [x] Implement feature\n");
    await writeFile(b, "- [ ]\n");
    await eng.requirePlan(task, signal);
    const current = store.task(task.id);
    expect(current.artifacts.tasks).toEqual([a,b]);
    const todos = await eng.todos(current);
    const cli = JSON.parse((await exec("openspec", ["instructions","apply","--change",task.changeName,"--json"], {cwd})).stdout);
    expect(todos.map(t => t.done)).toEqual([true,false]);
    expect(cli.progress).toEqual({complete:1,remaining:1,total:todos.length});
    await expect(eng.integrate(task.id, signal, integrationInput.message)).rejects.toMatchObject({code:"TODOS_UNFINISHED"});
  } finally { await runner.close(); store.close(); }
});

it("snapshots and installs a reviewed draft using the committed custom schema", async () => {
  const project = await gitProject(), store = new Store(":memory:");
  const data = await tempDir(), runner = new CommandRunner(store);
  const eng = new Engineering(serverConfig(project, data, 4310), store, runner);
  const signal = new AbortController().signal;
  try {
    await exec("openspec", ["schema", "fork", "spec-driven", "review-plan"], { cwd: project });
    const schema = join(project, "openspec/schemas/review-plan/schema.yaml");
    const custom = parseYaml(await readFile(schema, "utf8"));
    custom.artifacts.find((entry: { id: string }) => entry.id === "tasks").generates = "plan/*.md";
    custom.apply.tracks = "plan/*.md";
    await writeFile(schema, stringifyYaml(custom));
    await writeFile(join(project, "openspec/config.yaml"), "schema: review-plan\n");
    await exec("git", ["add", "openspec"], { cwd: project });
    await exec("git", ["-c", "user.name=PiDone Test", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false",
      "commit", "-m", "Use custom planning schema"], { cwd: project });
    const draft = join(data, "draft"), name = "task-review", snapshot = join(data, "review");
    const root = await eng.prepareDraft(draft, name, signal);
    await writeFile(join(root, ".openspec.yaml"), "schema: review-plan\nskip_specs: true\n");
    await writeFile(join(root, "proposal.md"), "Test the custom plan.");
    await mkdir(join(root, "plan"));
    await writeFile(join(root, "plan/first.md"), "- [ ] Use the first reviewed item\n");
    await writeFile(join(root, "plan/second.md"), "- [ ] Use the second reviewed item\n");
    await writeFile(join(root, "notes.md"), "Not a plan artifact\n");
    const files = await eng.snapshotPlan(draft, snapshot, name, signal);
    expect(files.filter(file => file.tracked).map(file => file.path)).toEqual(["plan/first.md", "plan/second.md"]);
    expect(files.some(file => file.path === "design.md")).toBe(false);
    // The original entry point keeps its install-only snapshot.
    expect(await exists(join(snapshot, "notes.md"))).toBe(false);

    const previewSnapshot = join(data, "review-preview");
    const previewed = await eng.snapshotPlanWithPreview(draft, previewSnapshot, name, "P-preview", signal);
    expect(previewed.files).toEqual(files);
    expect(previewed.preview.files.map(file => file.path)).toContain("notes.md");
    expect(await readFile(join(previewSnapshot, "notes.md"), "utf8")).toBe("Not a plan artifact\n");
    const { workspace } = await eng.prepareWorkspace("T-review", signal);
    const task = { id: "T-review", ...workspace, changeName: name, changeRoot: null, artifacts: {} };
    const { plan } = await eng.installReviewedPlan(task, snapshot, files, signal);
    expect((await eng.todos({ ...task, ...plan })).map(todo => todo.text)).toEqual([
      "Use the first reviewed item", "Use the second reviewed item",
    ]);
    const existing = join(plan.changeRoot, "plan/first.md");
    await writeFile(existing, "- [ ] Keep the existing local edit\n");
    await expect(eng.installReviewedPlan(task, snapshot, files, signal))
      .rejects.toMatchObject({ code: "PROPOSAL_CHANGED" });
    expect(await readFile(existing, "utf8")).toBe("- [ ] Keep the existing local edit\n");
  } finally { await runner.close(); store.close(); }
});

it("retains confirmed project publication when only the Task sync tool is cancelled", async () => {
  const { project, store, runner, task, data } = await checkedIntegration();
  const config = testConfig(project, data, 4310);
  const toolController = new AbortController();
  const observed: Record<string, unknown>[] = [];
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role !== "taskLead") return "已记录";
    const response = await invoke(input, "integrate", integrationInput, observed.length ? signal : toolController.signal);
    const result = response.content[0];
    if (result?.type !== "text") throw new Error("Missing integration result");
    const outcome = JSON.parse(result.text);
    observed.push(outcome);
    if (outcome.blocked) {
      expect(await invoke(input, "integrate", integrationInput, signal)).toEqual(response);
      return "已说明同步进度";
    }
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const publish = vi.spyOn(runtime.runner, "applyBranch");
  const hook = join(data, "reference-transaction");
  const release = join(data, "release-sync");
  try {
    // The named Task ref reaches prepare only after the project publication has been confirmed.
    await writeFile(hook, [
      "#!/bin/sh",
      `if test "$1" = prepared && grep -q " refs/heads/pidone/${task.id.toLowerCase()}$"; then`,
      '  touch "$(dirname "$0")/sync-started"',
      '  while ! test -e "$(dirname "$0")/release-sync"; do sleep 0.05; done',
      "fi",
    ].join("\n") + "\n", { mode: 0o755 });
    await exec("git", ["config", "core.hooksPath", data], { cwd: project });
    store.patchTask(task.id, { status: "paused" });
    await runtime.resume(task.id);
    await vi.waitFor(async () => expect(await exists(join(data, "sync-started"))).toBe(true), { timeout: 10000 });
    const published = (await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim();
    expect(store.latestIntegration(task.id, task.goalRevision)?.candidate.mergeSha).toBe(published);
    toolController.abort();
    await writeFile(release, "");
    await waitFor(() => store.task(task.id).status === "failed");
    await runtime.scope(task.id).job;
    expect(observed).toHaveLength(1);
    expect(observed[0]).toMatchObject({ blocked: true, code: "INTEGRATION_SYNC_BLOCKED" });
    expect(store.task(task.id).pauseReason).toMatch(/项目已(?:更新|合入).*同步结果待核对/);
    expect(store.task(task.id).mergeSha).toBeNull();
    expect(controlled.runs.filter(run => run.input.role === "taskLead").map(run => JSON.parse(run.text).event))
      .toEqual(["task_start"]);

    await runtime.resume(task.id);
    await waitFor(() => store.task(task.id).mergeSha === published);
    expect((await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim()).toBe(published);
    expect(publish.mock.calls.filter(([, cwd]) => cwd === project)).toHaveLength(1);
  } finally {
    await writeFile(release, "");
    await runtime.close();
    await runner.close();
    store.close();
  }
});

it.each([
  ["task pause", "existing"],
  ["tool cancellation", "existing"],
  ["task pause", "added"],
  ["tool cancellation", "added"],
] as const)("stops a running Task checkout filter on %s for an %s file before releasing the index lock", async (reason, fileKind) => {
  const { project, data, task, store, runner, sha } = await checkedIntegration();
  const config = testConfig(project, data, 4310);
  const controller = new AbortController();
  let resuming = false;
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "taskLead") {
      await invoke(input, "integrate", integrationInput, resuming || reason === "task pause" ? signal : controller.signal);
      if (resuming && !signal.aborted)
        await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    }
    return "已处理本次工具结果";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const worktree = task.worktree!;
  const asset = fileKind === "added" ? "zz-assets/delivery.asset" : "README.md";
  const earlierPath = "a-published.txt";
  const release = join(data, "release"), heartbeat = join(data, "heartbeat"), driver = join(data, "smudge");
  const lock = (await exec("git", ["rev-parse", "--path-format=absolute", "--git-path", "index.lock"], { cwd: worktree })).stdout.trim();
  try {
    const original = fileKind === "existing" ? await readFile(join(worktree, asset)) : undefined;
    if (fileKind === "added") await mkdir(join(project, "zz-assets"));
    await writeFile(join(project, asset), "published version\n");
    await writeFile(join(project, earlierPath), "another published file\n");
    await exec("git", ["add", "--", asset, earlierPath], { cwd: project });
    await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-m", "Project edit"], { cwd: project });
    await writeFile(join(project, ".git/info/attributes"), `${asset} filter=slow\n`);
    await writeFile(join(data, "target"), worktree);
    await writeFile(driver, [
      "#!/bin/sh", 'dir=$(dirname "$0")', 'if test "$PWD" = "$(cat "$dir/target")"; then',
      '  exec 2>/dev/null',
      reason === "task pause" ? '  trap \'echo stopped > "$dir/terminated"; exit 1\' TERM' : "  trap '' TERM",
      '  while ! test -e "$dir/release"; do echo x >> "$dir/heartbeat"; sleep 0.025; done',
      "fi", "cat",
    ].join("\n") + "\n", { mode: 0o755 });
    await exec("git", ["config", "filter.slow.smudge", driver], { cwd: project });
    await exec("git", ["config", "filter.slow.clean", "cat"], { cwd: project });
    await exec("git", ["config", "filter.slow.required", "true"], { cwd: project });
    store.patchTask(task.id, { status: "paused" });
    await runtime.resume(task.id);
    await vi.waitFor(async () => expect(await exists(heartbeat)).toBe(true), { timeout: 10000 });
    expect(await exists(lock)).toBe(true);
    const version = (await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim();
    expect(store.latestIntegration(task.id, task.goalRevision)?.candidate.mergeSha).toBe(version);
    const stop = reason === "task pause" ? runtime.pause(task.id) : controller.abort();
    await Promise.all([stop, vi.waitFor(() =>
      expect(store.task(task.id).status).toBe(reason === "task pause" ? "paused" : "failed"), { timeout: 5000 })]);
    if (reason === "task pause") expect(await exists(join(data, "terminated"))).toBe(true);
    else expect(store.task(task.id).pauseReason).toMatch(/项目已更新.*同步结果待核对/);
    expect(await exists(lock)).toBe(false);
    expect((await readdir(worktree)).filter(path => path.startsWith(".pidone-checkout-"))).toEqual([]);
    expect((await exec("git", ["rev-parse", "HEAD"], { cwd: worktree })).stdout.trim()).toBe(sha);
    expect((await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim()).toBe(version);
    expect((await exec("git", ["status", "--porcelain"], { cwd: worktree })).stdout).toBe("");
    if (original) expect(await readFile(join(worktree, asset))).toEqual(original);
    else expect(await exists(join(worktree, asset))).toBe(false);
    expect(await exists(join(worktree, earlierPath))).toBe(false);
    const lastBeat = await readFile(heartbeat, "utf8");
    await realDelay(120);
    expect(await readFile(heartbeat, "utf8")).toBe(lastBeat);
    if (fileKind === "added") {
      await writeFile(release, "");
      resuming = true;
      await runtime.resume(task.id);
      await waitFor(() => store.task(task.id).mergeSha === version);
      expect((await exec("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim()).toBe(version);
      expect(await readFile(join(worktree, asset), "utf8")).toBe("published version\n");
      expect(await readFile(join(worktree, earlierPath), "utf8")).toBe("another published file\n");
      expect((await exec("git", ["status", "--porcelain"], { cwd: worktree })).stdout).toBe("");
    }
  } finally {
    await writeFile(release, "");
    await runtime.close(); await runner.close(); store.close();
  }
});

it.each(["task pause", "tool cancellation"] as const)("reports files retained by checkout rollback on %s", async reason => {
  const { project, data, task, store, runner, sha } = await checkedIntegration();
  const config = testConfig(project, data, 4310);
  const controller = new AbortController();
  const pausing = reason === "task pause";
  let outcome: unknown;
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "taskLead") {
      const response = await invoke(input, "integrate", integrationInput, pausing ? signal : controller.signal);
      const result = response.content[0];
      if (result?.type !== "text") throw new Error("Missing integration result");
      outcome = JSON.parse(result.text);
    }
    return "已处理本次工具结果";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const worktree = task.worktree!;
  const retained = "a-generated.asset", pending = "zz-late.asset";
  const driver = join(data, "wait-for-release"), release = join(data, "release");
  const git = async (...args: string[]) => (await exec("git", args, { cwd: project })).stdout.trim();
  try {
    await writeFile(join(project, retained), "published version\n");
    await writeFile(join(project, pending), "published version\n");
    await git("add", "--", retained, pending);
    await git("-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-m", "Project edit");
    await writeFile(join(project, ".git/info/attributes"), `${retained} -text filter=generated\n${pending} -text filter=late\n`);
    await writeFile(join(data, "target"), worktree);
    await writeFile(driver, [
      "#!/bin/sh", 'dir=$(dirname "$0")', 'if test "$PWD" = "$(cat "$dir/target")"; then',
      '  touch "$dir/started"',
      '  while ! test -e "$dir/release"; do sleep 0.05; done',
      "fi", "cat",
    ].join("\n") + "\n", { mode: 0o755 });
    await git("config", "filter.generated.smudge", "sed 's/^/workspace-/'");
    await git("config", "filter.generated.clean", "sed 's/^workspace-//'");
    await git("config", "filter.late.smudge", driver);
    await git("config", "filter.late.clean", "cat");
    await git("config", "filter.late.required", "true");

    store.patchTask(task.id, { status: "paused" });
    await runtime.resume(task.id);
    await vi.waitFor(async () => expect(outcome !== undefined || await exists(join(data, "started"))).toBe(true), { timeout: 10000 });
    expect(outcome).toBeUndefined();
    const published = await git("rev-parse", "HEAD");
    expect(store.latestIntegration(task.id, task.goalRevision)?.candidate.mergeSha).toBe(published);
    if (pausing) await runtime.pause(task.id);
    else {
      controller.abort();
      await waitFor(() => store.task(task.id).status === "failed");
    }
    expect(store.task(task.id).status).toBe(pausing ? "paused" : "failed");
    expect(await readFile(join(worktree, retained), "utf8")).toBe("workspace-published version\n");
    expect(await exists(join(worktree, pending))).toBe(false);
    expect(await git("-C", worktree, "rev-parse", "HEAD")).toBe(sha);
    expect(await git("rev-parse", "HEAD")).toBe(published);
    const lock = await git("-C", worktree, "rev-parse", "--path-format=absolute", "--git-path", "index.lock");
    expect(await exists(lock)).toBe(false);
    if (!pausing) expect(outcome).toMatchObject({
      blocked: true, code: "INTEGRATION_SYNC_BLOCKED", diagnostic: expect.stringContaining(retained),
    });
    expect(store.eventList(task.id).filter(event => event.kind === "system" && event.data.output === retained)).toHaveLength(1);
  } finally {
    await writeFile(release, "");
    await runtime.close(); await runner.close(); store.close();
  }
});
