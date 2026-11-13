import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Task } from "../src/shared/contracts.js";
import { Store, newId, now } from "../src/server/store.js";
import { serverConfig } from "../src/server/config.js";
export const exec = promisify(execFile);
export function testConfig(project: string, dataDir: string, port: number) {
  return {
    ...serverConfig(project, dataDir, port), piDir: join(dataDir, "pi"),
    globalModelSettingsFile: join(dataDir, "global-models", "settings.sqlite"),
  };
}
export async function tempDir() {
  return mkdtemp(join(tmpdir(), "pidone-test-"));
}
export function taskFixture(store: Store, patch: Partial<Task> = {}): Task {
  const session = store.sessions()[0] ?? store.createSession("Main");
  const stamp = now();
  return {
    id: newId("T"),
    title: "Test task",
    confirmedGoal: "Build a useful page",
    criteria: ["The page works"],
    attachmentIds: [],
    tags: [],
    originMainSessionId: session.id,
    relatedTaskId: null,
    goalRevision: 1,
    status: "queued",
    phase: "等待执行",
    pauseReason: null,
    worktree: null,
    changeName: "task-" + newId("test").toLowerCase(),
    changeRoot: null,
    baseSha: null,
    baseBranch: null,
    commitSha: null,
    mergeSha: null,
    artifacts: {},
    result: null,
    createdAt: stamp,
    updatedAt: stamp,
    deletedAt: null,
    ...patch,
  };
}
export async function gitProject() {
  const root = await tempDir();
  await exec("git", ["init", "--initial-branch=main", root]);
  await writeFile(join(root, "README.md"), "# Validation project\n");
  await writeFile(join(root, ".gitignore"), "node_modules/\ndist/\n.pidone/\n");
  await mkdir(join(root, "openspec"), { recursive: true });
  await exec("openspec", ["init", "--tools", "none", "--no-animation"], {
    cwd: root,
  });
  await exec("git", ["add", "."], { cwd: root });
  await exec(
    "git",
    [
      "-c",
      "user.name=PiDone Test",
      "-c",
      "user.email=test@localhost",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-m",
      "Initial validation project",
    ],
    { cwd: root },
  );
  return root;
}
