import { mkdtemp, writeFile, mkdir, readFile, realpath } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Goal, Task } from "../src/shared/contracts.js";
import type { Runtime } from "../src/server/runtime.js";
import { Store, newId, now } from "../src/server/store.js";
import { serverConfig } from "../src/server/config.js";
import { exec } from "../scripts/validation-process.js";
export { exec };
export const integrationInput = { message: "feat(delivery): add a validation page" };

export function testConfig(project: string, dataDir: string, port: number) {
  return {
    ...serverConfig(project, dataDir, port), piDir: join(dataDir, "pi"),
    globalModelSettingsFile: join(dataDir, "global-models", "settings.sqlite"),
    globalMemoryFile: join(dataDir, "global-memory", "memory.sqlite"),
    globalSkillsDir: join(dataDir, "global-skills"),
  };
}
export async function tempDir() {
  return realpath(await mkdtemp(join(tmpdir(), "pidone-test-")));
}

export async function previewTestTls(dir: string) {
  const key = join(dir, "preview-key.pem");
  const cert = join(dir, "preview-cert.pem");
  await promisify(execFile)("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
    "-keyout", key, "-out", cert,
  ]);
  return { key: await readFile(key), cert: await readFile(cert) };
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
    implementationStarted: false,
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

// The controlled TaskLead uses a real, isolated spec-driven change.
export async function writeFixturePlan(changeRoot: string, description = "Verify the implementation") {
  await mkdir(changeRoot, { recursive: true });
  await writeFile(join(changeRoot, ".openspec.yaml"), "schema: spec-driven\nskip_specs: true\n");
  await writeFile(join(changeRoot, "proposal.md"), "# Proposal\n\nExercise the confirmed workflow.\n");
  await writeFile(join(changeRoot, "design.md"), "# Design\n\nUse the existing fixture.\n");
  await writeFile(join(changeRoot, "tasks.md"), `# Tasks\n\n- [ ] ${description}\n`);
}

export async function reviewedProposalFixture(runtime: Runtime, sessionId: string, goal: Goal) {
  const { questionId } = runtime.reviewTaskScope(sessionId, goal.goal);
  runtime.store.answerQuestion(sessionId, questionId, "按此范围拟提案");
  const { changeName, writeDirectory } = await runtime.prepareTaskPlan(sessionId, questionId, "test-task");
  await writeFixturePlan(writeDirectory);
  return runtime.publishTaskProposal(sessionId, goal, questionId, changeName);
}

// Goal-control unit fixtures model a single declared proposal file.
export const fixtureProposalSchema = { artifacts: [{ id: "proposal", generates: "proposal.md" }] };
