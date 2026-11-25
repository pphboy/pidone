// Real repository fixtures shared by reader tests and the test-only UI server.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Task } from "../src/shared/contracts.js";
import { Store, now } from "../src/server/store.js";
import { exec, taskFixture, tempDir } from "./helpers.js";

export async function evolutionFixture(project: string, store: Store) {
  return (await buildEvolutionFixture(project, store)).parallel!;
}

export async function singleEvolutionFixture(project: string, store: Store) {
  return (await buildEvolutionFixture(project, store, true)).single!;
}

async function buildEvolutionFixture(project: string, store: Store, single = false) {
  const git = async (cwd: string, ...args: string[]) => (await exec("git", [
    "-c", "user.name=Evolution Test", "-c", "user.email=evolution@localhost", "-c", "commit.gpgsign=false", ...args,
  ], { cwd })).stdout.trim();
  const base = await git(project, "rev-parse", "HEAD");
  const dir = await tempDir();
  let index = 0;
  const create = async (title: string, start: string): Promise<Task> => {
    const task = store.insertTask(taskFixture(store, {
      title, status: "running", baseSha: start, baseBranch: "main",
      createdAt: new Date(Date.now() - 3_600_000 + index++).toISOString(),
    }));
    const worktree = join(dir, task.id);
    await git(project, "worktree", "add", "-b", `test/${task.id}`, worktree, start);
    return store.patchTask(task.id, { worktree });
  };
  const save = async (task: Task, name: string, text: string) => {
    const filename = `${task.id}-${name}`;
    await writeFile(join(task.worktree!, filename), text);
    await git(task.worktree!, "add", filename);
    await git(task.worktree!, "commit", "-m", "technical commit HEAD SHA must not appear in the graph");
    const sha = await git(task.worktree!, "rev-parse", "HEAD");
    store.patchTask(task.id, { commitSha: sha, implementationStarted: true });
    return sha;
  };
  const integrate = async (task: Task, tip: string) => {
    await git(project, "merge", "--no-ff", "-m", "Merge test task", tip);
    const sha = await git(project, "rev-parse", "HEAD");
    await git(task.worktree!, "merge", "--ff-only", sha);
    store.patchTask(task.id, { mergeSha: sha, commitSha: sha });
    return sha;
  };
  if (single) {
    const task = await create("单任务成果", base);
    await save(task, "single.txt", "single update");
    return { single: { task, base } };
  }
  const a = await create("实时日志改进", base), b = await create("任务卡片布局", base);
  const a1 = await save(a, "a.txt", "one"), a2 = await save(a, "a.txt", "two");
  const b1 = await save(b, "b.txt", "parallel");
  const mergedB = await integrate(b, b1), mergedA = await integrate(a, a2);
  store.patchTask(a.id, { status: "completed", phase: "已验证并交付", result: {
    summary: "Controlled graph fixture; not real Agent delivery evidence.", url: "http://127.0.0.1:4410/api/health",
    commitSha: mergedA, mergeSha: mergedA, checks: [], deliveredAt: now(), previewStatus: "running",
  } });
  return { parallel: { a: store.task(a.id), b: store.task(b.id), base, a1, a2, b1, mergedA, mergedB, create, save, integrate, git } };
}
