import { chmod, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandRunner, Engineering, exists } from "../src/server/engineering.js";
import { Store, newId } from "../src/server/store.js";
import type { Check, Task } from "../src/shared/contracts.js";
import { exec, gitProject, integrationInput, taskFixture, tempDir, testConfig, writeFixturePlan } from "./helpers.js";

const page = "Actual task artifact\n";
const message = `${integrationInput.message}\n\nVerify the prepared result before publication.`;
const git = async (cwd: string, ...args: string[]) => (await exec("git", args, { cwd })).stdout.trimEnd();
const head = (cwd: string) => git(cwd, "rev-parse", "HEAD");
const commit = async (cwd: string, label: string) => {
  await git(cwd, "add", ".");
  await git(cwd, "-c", "user.name=PiDone Test", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false", "commit", "-m", label);
  return head(cwd);
};

let project: string, data: string, store: Store, runner: CommandRunner, engineering: Engineering;
let signal: AbortSignal, task: Task, worktree: string, sha: string, plan: string, checkOrder: number;
let formalChecks: Check[];
const prepare = () => engineering.prepareDelivery(task.id, signal, message);
const candidates = async () => await readdir(join(data, "delivery-workspaces")).catch((error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return [];
  throw error;
});
const registration = () => git(project, "worktree", "list", "--porcelain");
const taskCheck = async (phase?: Check["phase"], exitCode = 0) => {
  const check = await runner.exec(task.id, worktree, process.execPath, ["-e",
    "const f = require('node:fs'); if (!f.readFileSync('page.txt', 'utf8').startsWith('Actual task artifact')) process.exit(3); process.exit(Number(process.argv[1]));",
    String(exitCode)], { signal, silent: true });
  expect(check.exitCode).toBe(exitCode);
  formalChecks.push({ ...check, id: newId("check"), taskId: task.id, name: "Verify task artifact", kind: "test", phase,
    codeSha: sha, goalRevision: task.goalRevision, createdAt: new Date(1_800_000_000_000 + checkOrder++).toISOString() });
};

beforeEach(async () => {
  project = await gitProject();
  data = await tempDir();
  store = new Store(":memory:");
  // Isolate the engineering contract from the separately tested Store migration.
  // Only the lookup is stubbed; fixture verification commands run against real files.
  formalChecks = [];
  vi.spyOn(store, "checks").mockImplementation(id => formalChecks.filter(check => check.taskId === id));
  runner = new CommandRunner(store);
  engineering = new Engineering(testConfig(project, data, 4310), store, runner);
  signal = new AbortController().signal;
  checkOrder = 0;
  task = await engineering.prepare(store.insertTask(taskFixture(store, { status: "running" })), signal);
  worktree = task.worktree!;
  plan = task.changeRoot!;
  await writeFixturePlan(plan);
  await writeFile(join(plan, ".openspec.yaml"), "schema: spec-driven\n");
  await mkdir(join(plan, "specs/validation-page"), { recursive: true });
  await writeFile(join(plan, "specs/validation-page/spec.md"), [
    "## ADDED Requirements", "", "### Requirement: Supply the validation page", "A validation page SHALL be present.",
    "", "#### Scenario: Open the artifact", "- **WHEN** the user opens the file", "- **THEN** the page is available", "",
  ].join("\n"));
  await writeFile(join(plan, "tasks.md"), "# Tasks\n\n- [x] Verify the actual task artifact\n");
  await writeFile(join(worktree, "page.txt"), page);
  task = await engineering.refresh(task.id, signal);
  sha = await engineering.checkpoint(task, "Checkpoint verified source", signal);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await runner?.close();
  store?.close();
  for (const directory of [project, data]) if (directory) await rm(directory, { recursive: true, force: true });
});

describe("prepare a real delivery candidate", () => {
  it("archives the exact semantic change even when a longer same-suffix archive exists", async () => {
    const name = "fix-chat-focus-ce581404";
    const semanticRoot = join(worktree, "openspec/changes", name);
    await writeFixturePlan(semanticRoot);
    await writeFile(join(semanticRoot, ".openspec.yaml"), "schema: spec-driven\n");
    await mkdir(join(semanticRoot, "specs/validation-page"), { recursive: true });
    await writeFile(join(semanticRoot, "specs/validation-page/spec.md"), [
      "## ADDED Requirements", "", "### Requirement: Supply the validation page", "A validation page SHALL be present.",
      "", "#### Scenario: Open the artifact", "- **WHEN** the user opens the file", "- **THEN** the page is available", "",
    ].join("\n"));
    const other = join(worktree, "openspec/changes/archive", `2026-01-02-revert-${name}`);
    await mkdir(other, { recursive: true });
    await writeFile(join(other, "marker"), "other change");
    const result = await engineering["archiveForDelivery"]({ ...task, changeName: name, changeRoot: semanticRoot }, worktree, signal);
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}-fix-chat-focus-ce581404$/);
    expect(await readFile(join(other, "marker"), "utf8")).toBe("other change");
  });
  it("reopens the exact two-parent candidate with target, source, synced spec and archive without applying or publishing", async () => {
    await taskCheck("source");
    await writeFile(join(project, "target.txt"), "Independently committed target artifact\n");
    const target = await commit(project, "Advance the target independently");
    await writeFile(join(project, "README.md"), "Local staged work\n");
    await git(project, "add", "README.md");
    await writeFile(join(project, "README.md"), "Local unstaged work\n");
    await writeFile(join(project, "local.txt"), "Untracked local work\n");
    const before = store.task(task.id);
    const status = () => git(project, "status", "--porcelain");
    const projectStatus = await status();
    const prepared = await prepare();
    const engineeringAgain = new Engineering(testConfig(project, data, 4310), store, runner);
    const { worktree: candidate } = await engineeringAgain.verifyPreparedDelivery(JSON.parse(JSON.stringify(prepared)), signal);
    const { integration, locator } = prepared;
    const { mergeSha, archiveName } = integration.candidate;
    expect(prepared).toMatchObject({ taskId: task.id, baseBranch: "main", sourceWorktree: worktree, sourceFingerprint: expect.any(String),
      repository: { root: project, gitDir: join(project, ".git"), commonDir: join(project, ".git"), fingerprint: expect.any(String) },
      integration: { goalRevision: task.goalRevision, verifiedSha: sha, candidate: { targetSha: target } } });
    expect(candidate).not.toBe(worktree);
    expect(await candidates()).toEqual([locator]);
    expect(await head(candidate)).toBe(mergeSha);
    expect(await git(candidate, "show", "-s", "--format=%P", mergeSha)).toBe(`${target} ${integration.sourceSha}`);
    expect(await git(candidate, "show", "-s", "--format=%P", integration.sourceSha)).toBe(sha);
    expect(await git(candidate, "show", "-s", "--format=%B", mergeSha)).toBe(message);
    expect(await readFile(join(candidate, "page.txt"), "utf8")).toMatch(/^Actual task artifact\r?\n$/);
    expect(await readFile(join(candidate, "target.txt"), "utf8")).toContain("Independently committed target artifact");
    expect(await readFile(join(candidate, "openspec/specs/validation-page/spec.md"), "utf8")).toContain("Supply the validation page");
    expect(await readFile(join(candidate, "openspec/changes/archive", archiveName!, "tasks.md"), "utf8")).toContain("[x] Verify");
    expect(await exists(join(candidate, "openspec/changes", task.changeName))).toBe(false);
    expect(await head(project)).toBe(target);
    expect(await status()).toBe(projectStatus);
    expect(await git(project, "show", ":README.md")).toBe("Local staged work");
    expect(await readFile(join(project, "README.md"), "utf8")).toBe("Local unstaged work\n");
    expect(await readFile(join(project, "local.txt"), "utf8")).toBe("Untracked local work\n");
    expect(await exists(join(project, "page.txt"))).toBe(false);
    expect(await head(worktree)).toBe(sha);
    expect(await git(worktree, "status", "--porcelain")).toBe("");
    expect(await exists(plan)).toBe(true);
    expect(store.task(task.id)).toEqual(before);
    expect(store.latestIntegration(task.id, task.goalRevision)).toBeUndefined();
    await engineeringAgain.releasePreparedDelivery(prepared, signal);
    expect(await candidates()).toEqual([]);
  });

  it("rejects a replaced implementation checkout even if the task branch and SHA match", async () => {
    await taskCheck("source");
    const prepared = await prepare();
    const branch = await git(worktree, "branch", "--show-current");
    await git(project, "worktree", "remove", "--", worktree);
    await git(project, "worktree", "add", "--", worktree, branch);
    expect(await head(worktree)).toBe(sha);
    await expect(engineering.verifyPreparedDelivery(prepared, signal)).rejects.toMatchObject({ code: "TASK_SOURCE_CHANGED" });
    await engineering.releasePreparedDelivery(prepared, signal);
    expect(await head(worktree)).toBe(sha);
  });

  it("rejects legacy and wrong-phase passes, and gives the latest source result priority", async () => {
    await taskCheck();
    await taskCheck("candidate");
    await taskCheck("integrated");
    await expect(prepare()).rejects.toMatchObject({ code: "CHECK_REQUIRED" });
    await taskCheck("source");
    await taskCheck("source", 1);
    await taskCheck("candidate");
    await expect(prepare()).rejects.toMatchObject({ code: "CHECK_REQUIRED" });
    expect(await candidates()).toEqual([]);
    await taskCheck("source");
    const prepared = await prepare();
    await engineering.releasePreparedDelivery(prepared, signal);
  });

  it("rejects dirty work without changing the checkpoint, staged edits or untracked content", async () => {
    await taskCheck("source");
    const file = join(worktree, "page.txt");
    await writeFile(file, "Staged local revision\n");
    await git(worktree, "add", "page.txt");
    await writeFile(file, "Unstaged local revision\n");
    await writeFile(join(worktree, "untracked.txt"), "Local draft\n");
    const status = await git(worktree, "status", "--porcelain");
    await expect(prepare()).rejects.toMatchObject({ code: "TASK_SOURCE_CHANGED" });
    expect(await head(worktree)).toBe(sha);
    expect(store.task(task.id).commitSha).toBe(sha);
    expect(await git(worktree, "status", "--porcelain")).toBe(status);
    expect(await git(worktree, "show", ":page.txt")).toBe("Staged local revision");
    expect(await readFile(file, "utf8")).toBe("Unstaged local revision\n");
    expect(await readFile(join(worktree, "untracked.txt"), "utf8")).toBe("Local draft\n");
    expect(await candidates()).toEqual([]);
  });

  it("does not prepare an empty or unfinished, formally tested checklist", async () => {
    for (const [line, code] of [["- [x] ", "PLAN_NOT_READY"], ["- [ ] Verify actual artifact", "TODOS_UNFINISHED"]]) {
      await writeFile(join(plan, "tasks.md"), `# Tasks\n\n${line}\n`);
      sha = await engineering.checkpoint(task, "Update checklist", signal);
      await taskCheck("source");
      await expect(prepare()).rejects.toMatchObject({ code });
      expect(await head(worktree)).toBe(sha);
      expect(await candidates()).toEqual([]);
    }
  });

  it("rejects a real merge conflict without editing the target or implementation or publishing a candidate", async () => {
    await taskCheck("source");
    await writeFile(join(project, "page.txt"), "Conflicting target content\n");
    const target = await commit(project, "Add conflicting target artifact");
    const registered = await registration();
    await expect(prepare()).rejects.toMatchObject({ code: "INTEGRATION_CONFLICT", diagnostic: expect.stringContaining("page.txt") });
    expect(await candidates()).toEqual([]);
    expect(await registration()).toBe(registered);
    expect(await head(project)).toBe(target);
    expect(await head(worktree)).toBe(sha);
    expect(await readFile(join(project, "page.txt"), "utf8")).toBe("Conflicting target content\n");
    expect(await readFile(join(worktree, "page.txt"), "utf8")).toBe(page);
    expect(await exists(plan)).toBe(true);
    expect(store.latestIntegration(task.id, task.goalRevision)).toBeUndefined();
  });

  it("rejects malformed input and a real Git hook's malformed merge message", async () => {
    await expect(engineering.prepareDelivery(task.id, signal, "not Conventional Commits"))
      .rejects.toMatchObject({ code: "INTEGRATION_MESSAGE_INVALID" });
    expect(await candidates()).toEqual([]);
    await taskCheck("source");
    const hooks = join(data, "hooks");
    await mkdir(hooks);
    const hook = join(hooks, "prepare-commit-msg");
    await writeFile(hook, '#!/bin/sh\nif [ "$2" = merge ]; then echo "Malformed merge message" > "$1"; fi\n');
    await chmod(hook, 0o755);
    await git(project, "config", "core.hooksPath", hooks);
    const target = await head(project);
    await expect(prepare()).rejects.toMatchObject({ code: "INTEGRATION_MESSAGE_INVALID" });
    expect(await head(project)).toBe(target);
    expect(await head(worktree)).toBe(sha);
    expect(await candidates()).toEqual([]);
    expect(store.latestIntegration(task.id, task.goalRevision)).toBeUndefined();
  });

  it.each(["target", "source", "cancel"] as const)("rejects %s drift after construction and does not return the candidate", async drift => {
    await taskCheck("source");
    const attempt = new AbortController();
    const apply = runner.exec.bind(runner);
    let injected = false;
    const expected = drift === "target" ? { code: "TARGET_CHANGED" } : drift === "source"
      ? { code: "TASK_SOURCE_CHANGED" } : { name: "AbortError" };
    vi.spyOn(runner, "exec").mockImplementation(async (...args) => {
      const result = await apply(...args);
      if (!injected && args[2] === "git" && args[3].includes("--no-ff")) {
        injected = true;
        if (drift === "target") {
          await writeFile(join(project, "target.txt"), "Advance independently\n");
          await commit(project, "Move target at preparation boundary");
        } else if (drift === "source") {
          await writeFile(join(worktree, "not-tested.txt"), "New untracked source work\n");
        } else attempt.abort();
      }
      return result;
    });
    await expect(engineering.prepareDelivery(task.id, attempt.signal, message)).rejects.toMatchObject(expected);
    expect(injected).toBe(true);
    expect(await head(worktree)).toBe(sha);
    if (drift === "source") expect(await readFile(join(worktree, "not-tested.txt"), "utf8")).toContain("New untracked source work");
    expect(await candidates()).toEqual([]);
    expect(await exists(join(project, "page.txt"))).toBe(false);
    expect(store.latestIntegration(task.id, task.goalRevision)).toBeUndefined();
  });
});
