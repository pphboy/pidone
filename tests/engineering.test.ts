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
import { exec, gitProject, taskFixture, tempDir } from "./helpers.js";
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
  const runner = new CommandRunner(store),
    engineering = new Engineering(
      serverConfig(project, data, 4310),
      store,
      runner,
    );
  const task = store.insertTask(taskFixture(store, { status: "running" }));
  const ready = await engineering.prepare(task, new AbortController().signal);
  expect(ready.worktree).not.toBe(project);
  expect(ready.baseSha).toBeTruthy();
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
  expect(
    await engineering.git(task.id, project, ["status", "--porcelain"]),
  ).toBe("");
  await runner.close();
  store.close();
});
