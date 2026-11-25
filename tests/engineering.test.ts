import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { it, expect, vi } from "vitest";
import { setTimeout as realDelay } from "node:timers/promises";
import { writeFile, readFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  CommandRunner,
  Engineering,
  exists,
} from "../src/server/engineering.js";
import { Store, newId, now } from "../src/server/store.js";
import { serverConfig } from "../src/server/config.js";
import { exec, gitProject, taskFixture, tempDir, writeFixturePlan } from "./helpers.js";
import { waitFor } from "./fakes.js";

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
    expect(root.stdout.trim()).toBe(ready.worktree);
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
  expect(await engineering.git(task.id, project, ["worktree", "list", "--porcelain"])).toContain(`worktree ${workspace.worktree}`);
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

it("archives valid specs, preserves archive Todos, and integrates without overwriting user work", async () => {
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
  let task = store.insertTask(taskFixture(store, { status: "running" }));
  task = await engineering.prepare(task, signal);
  const root = task.changeRoot!;
  await mkdir(join(root, "specs", "validation-page"), { recursive: true });
  await writeFile(
    join(root, "proposal.md"),
    "# Proposal\n\n## Why\nCreate a test page.\n\n## What Changes\n- Adds a page.\n\n## Capabilities\n### New Capabilities\n- `validation-page`: test page\n### Modified Capabilities\nNone.\n\n## Impact\nLocal files.\n",
  );
  await writeFile(
    join(root, "specs", "validation-page", "spec.md"),
    "# Spec Delta\n\n## Purpose\nProvide a simple validation page so that the integration test can exercise actual specification synchronization and archival.\n\n## ADDED Requirements\n\n### Requirement: A validation page is available\nThe system SHALL expose a validation page to its local user.\n\n#### Scenario: Open the page\n- **WHEN** the user opens the page\n- **THEN** the page is available\n",
  );
  await writeFile(join(root, "design.md"), "# Design\nUse a local file.\n");
  await writeFile(
    join(root, "tasks.md"),
    "# Tasks\n\n- [x] 1.1 Write and verify the page\n",
  );
  await writeFile(join(task.worktree!, "page.txt"), "validation page\n");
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
  const checklist = join(root, "tasks.md");
  const verified = await readFile(checklist, "utf8");
  await writeFile(checklist, verified + "* [ ] Still pending\n");
  await expect(engineering.integrate(task.id, signal)).rejects.toMatchObject({code: "TODOS_UNFINISHED"});
  expect(store.task(task.id).mergeSha).toBeNull();
  expect(await exists(root)).toBe(true);
  await writeFile(checklist, verified);

  const configPath = join(project, ".git/config");
  await exec("git", ["config", "--local", "core.worktree", join(project, "previous-checkout")], { cwd: project });
  const gitConfig = await readFile(configPath, "utf8");
  await writeFile(join(project, "user-note.txt"), "preserve user work");
  await expect(engineering.integrate(task.id, signal)).rejects.toThrow(
    "未提交修改",
  );
  expect(await readFile(join(project, "user-note.txt"), "utf8")).toBe(
    "preserve user work",
  );
  await rm(join(project, "user-note.txt"));
  const result = await engineering.integrate(task.id, signal);
  expect(result.mergeSha).toBeTruthy();
  expect(result.changeRoot).toContain("/archive/");
  expect((await engineering.todos(result)).every((t) => t.done)).toBe(true);
  expect(await readFile(join(project, "page.txt"), "utf8")).toBe(
    "validation page\n",
  );
  expect(await readFile(configPath, "utf8")).toBe(gitConfig);
  expect(
    await engineering.git(task.id, project, [`--work-tree=${project}`, "status", "--porcelain"]),
  ).toBe("");
  await runner.close();
  store.close();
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
    await expect(eng.integrate(task.id, signal)).rejects.toMatchObject({code:"TODOS_UNFINISHED"});
  } finally { await runner.close(); store.close(); }
});
