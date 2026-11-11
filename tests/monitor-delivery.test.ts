import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { deliveryEvidence } from "../src/server/monitor.js";
import { CommandRunner } from "../src/server/engineering.js";
import { Store, newId, now } from "../src/server/store.js";
import {
  exec,
  gitProject,
  taskFixture,
  tempDir,
  testConfig,
} from "./helpers.js";
import type { Task } from "../src/shared/contracts.js";

async function git(cwd: string, args: string[]) {
  return exec("git", args, { cwd });
}
async function commit(cwd: string, message: string) {
  await git(cwd, ["add", "."]);
  await git(cwd, [
    "-c",
    "user.name=PiDone Test",
    "-c",
    "user.email=test@localhost",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    message,
  ]);
  return (await git(cwd, ["rev-parse", "HEAD"])).stdout.trim();
}
async function fixture() {
  const project = await gitProject(),
    store = new Store(":memory:"),
    runner = new CommandRunner(store),
    config = testConfig(project, await tempDir(), 4310),
    base = (await git(project, ["rev-parse", "HEAD"])).stdout.trim();
  const make = (patch: Partial<Task> = {}) =>
    store.insertTask(
      taskFixture(store, { worktree: project, baseSha: base, ...patch }),
    );
  return {
    project,
    store,
    runner,
    config,
    base,
    make,
    close: () => store.close(),
  };
}

describe("monitor delivery projection", () => {
  it("reads the task base point plus untracked paths, including spaces and renames", async () => {
    const f = await fixture();
    try {
      await writeFile(join(f.project, "file with space.txt"), "changed\n");
      await writeFile(join(f.project, "untracked file.txt"), "new\n");
      await git(f.project, ["mv", "README.md", "renamed readme.md"]);
      const task = f.make();
      const delivery = await deliveryEvidence(
        f.store,
        f.runner,
        f.config,
        task,
      );
      expect(delivery.filesComplete).toBe(true);
      expect(delivery.files.map((file) => file.path)).toEqual([
        "file with space.txt",
        "renamed readme.md",
        "untracked file.txt",
      ]);
      expect(
        delivery.files.every((file) => file.source === "workspace"),
      ).toBe(true);
    } finally {
      f.close();
    }
  });

  it("uses each integration merge's first parent so a parallel task's files stay out", async () => {
    const f = await fixture();
    try {
      const a = join(await tempDir(), "task-a"),
        b = join(await tempDir(), "task-b");
      await git(f.project, ["worktree", "add", "-b", "task-a", a, f.base]);
      await git(f.project, ["worktree", "add", "-b", "task-b", b, f.base]);
      await writeFile(join(a, "a file.txt"), "A\n");
      await commit(a, "Task A");
      await writeFile(join(b, "b file.txt"), "B\n");
      await commit(b, "Task B");
      await git(f.project, [
        "-c",
        "user.name=PiDone Test",
        "-c",
        "user.email=test@localhost",
        "-c",
        "commit.gpgsign=false",
        "merge",
        "--no-ff",
        "--no-edit",
        "task-a",
      ]);
      await git(f.project, [
        "-c",
        "user.name=PiDone Test",
        "-c",
        "user.email=test@localhost",
        "-c",
        "commit.gpgsign=false",
        "merge",
        "--no-ff",
        "--no-edit",
        "task-b",
      ]);
      const mergeB = (await git(f.project, ["rev-parse", "HEAD"])).stdout.trim();
      await git(b, ["merge", "--ff-only", mergeB]);
      await writeFile(join(b, "later file.txt"), "Later\n");
      const task = f.make({
        worktree: b,
        mergeSha: mergeB,
        commitSha: mergeB,
        status: "running",
      });
      f.store.check({
        id: newId("check"),
        taskId: task.id,
        name: "Old test",
        kind: "test",
        command: "pnpm test",
        codeSha: "a".repeat(40),
        goalRevision: 1,
        exitCode: 0,
        output: "passed",
        createdAt: now(),
      });
      const delivery = await deliveryEvidence(
        f.store,
        f.runner,
        f.config,
        task,
      );
      expect(delivery.files.map((file) => file.path)).toEqual([
        "b file.txt",
        "later file.txt",
      ]);
      expect(delivery.files.map((file) => file.path)).not.toContain(
        "a file.txt",
      );
      expect(delivery.files.find((file) => file.path === "b file.txt")?.source)
        .toMatch(/^integration:/);
      expect(delivery.filesComplete).toBe(true);
      expect(delivery.checks[0]?.codeSha).toBe("a".repeat(40));
      expect(delivery.currentSha).toBe(mergeB);
      expect(f.store.task(task.id)).toMatchObject({
        status: "running",
        result: null,
      });
      // A goal change clears mergeSha but must keep the historical integration
      // boundary instead of diffing the old base into a merged worktree.
      f.store.patchTask(task.id, { mergeSha: null });
      const afterChange = await deliveryEvidence(
        f.store,
        f.runner,
        f.config,
        f.store.task(task.id),
      );
      expect(afterChange.files.map((file) => file.path)).toEqual([
        "b file.txt",
        "later file.txt",
      ]);
    } finally {
      f.close();
    }
  });

  it("keeps trusted integration files when the workspace is unavailable and marks the boundary", async () => {
    const f = await fixture();
    try {
      const task = f.make({
        worktree: null,
        mergeSha: "b".repeat(40),
        commitSha: "b".repeat(40),
      });
      const delivery = await deliveryEvidence(
        f.store,
        f.runner,
        f.config,
        task,
      );
      expect(delivery.files).toEqual([]);
      expect(delivery.filesComplete).toBe(false);
      expect(delivery.filesNote).toContain("无法确认整合");
      expect(delivery.filesNote).toContain("工作区不可用");
      expect(delivery.checks).toEqual([]);
    } finally {
      f.close();
    }
  });
});
