import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { createAgentSession } from "@earendil-works/pi-coding-agent";
import { ccProfile } from "./cc-profile.js";
import { prepareDemo } from "./prepare-demo.js";
import { serverConfig, loadSettings } from "../src/server/config.js";
import { AgentFactory } from "../src/server/agents.js";
import { Store, now } from "../src/server/store.js";
import { Runtime } from "../src/server/runtime.js";
import type { Task } from "../src/shared/contracts.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";

initializeAgentProcessEnvironment();
const folder = resolve(
  ".pidone/tag-acceptance",
  new Date().toISOString().replace(/[:.]/g, "-"),
);
await mkdir(folder, { recursive: true });
const project = await prepareDemo(join(folder, "project"));
const reserve = createServer().listen(0, "127.0.0.1");
await once(reserve, "listening");
const address = reserve.address();
if (!address || typeof address === "string") throw new Error("Missing address");
await new Promise<void>((done) => reserve.close(() => done()));
const config = serverConfig(project, join(folder, "data"), address.port);
config.globalSkillsDir = join(folder, "global-skills");
config.globalModelSettingsFile = join(folder, "global-models.sqlite");
await loadSettings(config);
const profile = await ccProfile();
const store = new Store(join(config.dataDir, "pidone.sqlite"));
const runtime = new Runtime(
  config,
  store,
  new AgentFactory(config, store, createAgentSession, profile),
);
const main = store.sessions().find((session) => session.target === "main")!;
const evidence: Record<string, unknown> = {
  project,
  model: `${profile.provider}/${profile.model}`,
  folder,
  status: "running",
  dialogue: [] as string[],
};
const actions: {
  role: string | null;
  toolName: unknown;
  summary: string;
  output?: string;
}[] = [];
store.onEvent((event) => {
  if (event.kind !== "tool" || event.data.phase !== "start") return;
  actions.push({
    role: event.role,
    toolName: event.data.toolName,
    summary: event.summary,
  });
});
store.onEvent((event) => {
  if (event.kind !== "tool" || event.data.phase !== "update") return;
  const current = actions.findLast(
    (action) => action.toolName === event.data.toolName,
  );
  if (current && typeof event.data.output === "string")
    current.output = event.data.output.slice(0, 8_000);
});
const save = () =>
  writeFile(join(folder, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
function task(id: string, title: string, tags: string[]): Task {
  const stamp = now();
  return {
    id,
    title,
    confirmedGoal: "标签验收固定任务，不执行工程工作",
    criteria: ["标签可查询"],
    attachmentIds: [],
    tags,
    originMainSessionId: main.id,
    relatedTaskId: null,
    implementationStarted: false,
    goalRevision: 1,
    status: "paused",
    phase: "已暂停",
    pauseReason: "验收固定任务",
    worktree: null,
    changeName: `task-${id.toLowerCase()}`,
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
  };
}
const chat = store.insertTask(task("T-chat", "聊天会话草稿", ["聊天"])),
  repair = store.insertTask(task("T-repair", "修复登录问题", ["修复"])),
  target = store.insertTask(
    task("T-tag-target", "标签维护目标", ["聊天", "修复"]),
  );
evidence.seeded = [chat, repair, target].map(({ id, title, tags }) => ({
  id,
  title,
  tags,
}));
async function waitFor(
  check: () => boolean,
  description: string,
  milliseconds = 180_000,
) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > milliseconds)
      throw new Error(`Timed out: ${description}`);
    await new Promise((done) => setTimeout(done, 500));
  }
}
async function say(text: string) {
  (evidence.dialogue as string[]).push(text);
  const before = store.messages(main.id).length;
  await runtime.send(main.id, text);
  await waitFor(
    () =>
      runtime.snapshot().busySessionIds.includes(main.id) ||
      store.messages(main.id).length > before,
    "Main started",
    30_000,
  );
  await waitFor(
    () =>
      !runtime.snapshot().busySessionIds.includes(main.id) &&
      store.messages(main.id).length > before,
    "Main response",
  );
}
try {
  console.log(`Real Main tag acceptance: ${folder}`);
  await say(
    `这是一次独立的标签验收，不修改项目、不执行工程任务。项目中已有任务 ${chat.id} 使用标签 聊天，${repair.id} 使用标签 修复。现在只整理一个新目标“修复切换会话丢草稿”，给出标题、目标和验收条件，并按默认方法提供 2–3 个标签供我确认。`,
  );
  const scopeId = store.session(main.id).pendingQuestionId;
  if (!scopeId || store.messages(main.id).find(message => message.id === scopeId)?.question?.purpose !== "task-scope")
    throw new Error("Main did not publish an Explore scope card");
  await runtime.answer(main.id, { questionId: scopeId, optionIds: ["propose"], text: "" });
  await waitFor(() => !!store.session(main.id).pendingProposal?.review, "Reviewed tagged proposal");
  const proposal = store.session(main.id).pendingProposal;
  if (!proposal) throw new Error("Main did not propose a tagged goal");
  evidence.proposal = {
    id: proposal.id,
    title: proposal.title,
    tags: proposal.tags,
  };
  if (!proposal.tags?.length)
    throw new Error("Proposal did not include tags");
  if (proposal.tags.length > 3)
    throw new Error(`Proposal used ${proposal.tags.length} tags`);
  expectKnown(proposal.tags);

  await say(
    `请把任务 ${target.id} 的标签完整替换为 修复、体验优化（移除 聊天）。只做标签维护，不创建工程 Task、不改变执行状态；完成后告诉我实际保存结果。`,
  );
  const saved = store.task(target.id);
  evidence.targetBefore = target.tags;
  evidence.targetSaved = saved;
  expectTags(saved.tags, ["修复", "体验优化"]);
  await say(
    `请查询任务 ${target.id} 当前已保存的标签，只读核对并原样告诉我，不要修改任何内容。`,
  );
  evidence.queryReply = store.messages(main.id).at(-1)?.content;
  evidence.actions = actions;
  evidence.status = "passed";
  evidence.checkedAt = now();
  console.log(`Passed: ${join(folder, "evidence.json")}`);
} catch (error) {
  evidence.status = "failed";
  evidence.error = profile.redact(String(error));
  evidence.actions = actions;
  console.error(evidence.error);
  process.exitCode = 1;
} finally {
  await runtime.close();
  await save();
  store.close();
}

function expectKnown(tags: string[]) {
  const known = new Set([...chat.tags, ...repair.tags]);
  if (!tags.some((tag) => known.has(tag)))
    throw new Error(`Proposal did not reuse a known category: ${tags.join(",")}`);
}
function expectTags(actual: string[], expected: string[]) {
  const saved = [...actual].sort(),
    wanted = [...expected].sort();
  if (JSON.stringify(saved) !== JSON.stringify(wanted))
    throw new Error(
      `Saved tags were ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
    );
}
