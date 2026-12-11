import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { chromium, expect } from "@playwright/test";
import { createAgentSession } from "@earendil-works/pi-coding-agent";
import Database from "better-sqlite3";
import { ccProfile } from "./cc-profile.js";
import { prepareDemo } from "./prepare-demo.js";
import { serverConfig, loadSettings } from "../src/server/config.js";
import { AgentFactory } from "../src/server/agents.js";
import { Store, now } from "../src/server/store.js";
import { Runtime } from "../src/server/runtime.js";
import { buildFixtureServer as buildServer } from "../tests/project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "../tests/project-server.js";
import { taskFixture } from "../tests/helpers.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";

initializeAgentProcessEnvironment();
const folder = resolve(
  ".pidone/tag-ui-acceptance",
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
const database = join(config.dataDir, "pidone.sqlite");
const baseUrl = `http://127.0.0.1:${config.port}`;
const evidence: Record<string, unknown> = {
  project,
  model: `${profile.provider}/${profile.model}`,
  folder,
  status: "running",
  dialogue: [] as string[],
  controlledFixtureOnly: true,
};
const actions: { toolName: unknown; summary: string }[] = [];
let store!: Store;
let runtime!: Runtime;
let app!: Awaited<ReturnType<typeof buildServer>>;
async function start() {
  store = new Store(database);
  store.onEvent((event) => {
    if (event.kind !== "tool" || event.data.phase !== "start") return;
    actions.push({ toolName: event.data.toolName, summary: event.summary });
  });
  runtime = new Runtime(
    config,
    store,
    new AgentFactory(config, store, createAgentSession, profile),
  );
  app = await buildServer(config, store, {
    logger: false,
    snapshot: () => runtime.snapshot(),
  });
  registerRuntimeRoutes(app, runtime);
  await app.listen({ host: config.host, port: config.port });
}
async function stop() {
  await runtime.close();
  await app.close();
  store.close();
}
const save = () =>
  writeFile(join(folder, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function waitFor(check: () => boolean, description: string, milliseconds = 300_000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > milliseconds)
      throw new Error(`Timed out: ${description}`);
    await pause(100);
  }
}
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  console.log(`Real tag UI acceptance: ${folder}`);
  await start();
  const main = store.sessions().find((session) => session.target === "main")!,
    chat = store.insertTask(
      taskFixture(store, {
        id: "T-chat",
        title: "已有聊天分类",
        status: "paused",
        tags: ["聊天"],
      }),
    ),
    repair = store.insertTask(
      taskFixture(store, {
        id: "T-repair",
        title: "已有修复分类",
        status: "paused",
        tags: ["修复"],
      }),
    ),
    target = store.insertTask(
      taskFixture(store, {
        id: "T-tag-target",
        title: "标签验收目标",
        status: "paused",
        phase: "受控验收阶段",
        pauseReason: "受控验收暂停",
        tags: ["聊天", "修复"],
        worktree: project,
      }),
    );
  store.putExecution({
    id: "W-tag-fixture",
    taskId: target.id,
    sessionId: store.createSession(target.title, target.id).id,
    role: "worker",
    name: "Tag Fixture Worker",
    model: "fixture/model",
    thinkingLevel: "high",
    status: "completed",
    assignment: "保留原执行与成员",
    result: "fixture result",
    createdAt: now(),
    updatedAt: now(),
  });
  store.event({
    taskId: target.id,
    actorId: "W-tag-fixture",
    role: "worker",
    model: "fixture/model",
    kind: "tool",
    summary: "受控执行动作",
    data: { activityId: "tag-fixture", phase: "start" },
  });
  const before = store.task(target.id),
    beforeExecutions = store.executions(target.id),
    beforeEvents = store.eventList(target.id);
  evidence.seeded = [chat, repair, target].map(({ id, title, tags }) => ({ id, title, tags }));
  evidence.before = {
    status: before.status,
    phase: before.phase,
    pauseReason: before.pauseReason,
    goalRevision: before.goalRevision,
    updatedAt: before.updatedAt,
    tags: before.tags,
    executions: beforeExecutions,
    visibleEvents: beforeEvents.filter((event) => !event.data.hideFromLog).length,
  };

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(baseUrl + '/projects/P-000000000001');
  const card = () => page.locator(`.task-card[data-task-id="${target.id}"]`);
  await expect(card()).toBeVisible();
  const tone = async () =>
    (await card().locator('.task-tag[data-tag="聊天"]').getAttribute("class"))
      ?.split(/\s+/)
      .find((name) => name.startsWith("tag-tone-"));
  evidence.initialTone = await tone();
  evidence.initialCardLog = await card().locator(".card-log").innerText();
  evidence.initialMembers = await card().locator(".avatar-stack > span").count();

  await card().getByRole("button", { name: "按标签筛选：聊天" }).click();
  await expect(page.locator(".task-filter-count")).toContainText("2 / 3 个任务");
  await expect(page.locator(`.task-card[data-task-id="${repair.id}"]`)).toHaveCount(0);
  await page.screenshot({ path: join(folder, "filtered-before.png") });

  await card().locator(".card-heading h2").click();
  const dialog = page.getByRole("dialog", { name: "Task 详情" });
  await expect(dialog).toBeVisible();
  evidence.detailBefore = {
    tags: await dialog.locator(".detail-tags .task-tag").allInnerTexts(),
    status: await dialog.locator(".badge").innerText(),
    phase: await dialog.locator(".drawer-heading > p").first().innerText(),
    log: await dialog.locator(".log-stream").innerText(),
  };

  const request =
    `请把任务 ${target.id} 的标签完整替换为 体验优化、文档，移除 聊天、修复。` +
    "只做标签维护，不创建工程 Task、不改变执行状态或日志；完成后简短确认实际保存结果。";
  (evidence.dialogue as string[]).push(request);
  await runtime.send(main.id, request);
  await waitFor(
    () => JSON.stringify(store.task(target.id).tags) === JSON.stringify(["体验优化", "文档"]),
    "Main saved replacement tags",
  );
  await expect(dialog.locator(".detail-tags .task-tag")).toHaveText([
    "体验优化",
    "文档",
  ]);
  await expect(card()).toHaveCount(0);
  await expect(page.locator(".task-filter-count")).toContainText("1 / 3 个任务");

  const after = store.task(target.id),
    afterExecutions = store.executions(target.id),
    afterEvents = store.eventList(target.id);
  evidence.saved = {
    tags: after.tags,
    status: after.status,
    phase: after.phase,
    pauseReason: after.pauseReason,
    goalRevision: after.goalRevision,
    updatedAt: after.updatedAt,
    updatedAtPreserved: after.updatedAt === before.updatedAt,
    executionsPreserved:
      JSON.stringify(afterExecutions) === JSON.stringify(beforeExecutions),
    visibleEventsPreserved:
      afterEvents.filter((event) => !event.data.hideFromLog).length ===
      beforeEvents.filter((event) => !event.data.hideFromLog).length,
    hiddenTagEvents: afterEvents.filter((event) => event.data.hideFromLog).length,
  };
  evidence.detailAfter = {
    tags: await dialog.locator(".detail-tags .task-tag").allInnerTexts(),
    status: await dialog.locator(".badge").innerText(),
    phase: await dialog.locator(".drawer-heading > p").first().innerText(),
    log: await dialog.locator(".log-stream").innerText(),
  };
  await page.screenshot({ path: join(folder, "detail-after-update.png") });
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  await page.getByRole("button", { name: "移除标签筛选：聊天" }).click();
  await expect(card()).toBeVisible();
  await expect(card().locator(".task-tag")).toHaveText(["体验优化", "文档"]);
  evidence.updatedTone = await card()
    .locator('.task-tag[data-tag="体验优化"]')
    .getAttribute("class");
  await page.screenshot({ path: join(folder, "board-after-update.png") });
  evidence.actions = actions;
  evidence.sqliteBeforeRestart = new Database(database, { readonly: true })
    .prepare("SELECT tags FROM tasks WHERE id = ?")
    .get(target.id);
  await browser.close();
  browser = undefined;
  await stop();

  await start();
  evidence.sqliteAfterRestart = new Database(database, { readonly: true })
    .prepare("SELECT tags FROM tasks WHERE id = ?")
    .get(target.id);
  browser = await chromium.launch({ headless: true });
  const reopened = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await reopened.goto(baseUrl + '/projects/P-000000000001');
  const reopenedCard = reopened.locator(`.task-card[data-task-id="${target.id}"]`);
  await expect(reopenedCard).toBeVisible();
  await expect(reopenedCard.locator(".task-tag")).toHaveText([
    "体验优化",
    "文档",
  ]);
  const reopenedTone = await reopenedCard
    .locator('.task-tag[data-tag="体验优化"]')
    .getAttribute("class");
  evidence.restart = {
    tags: store.task(target.id).tags,
    tonePreserved: reopenedTone === evidence.updatedTone,
    status: store.task(target.id).status,
  };
  await reopened.screenshot({ path: join(folder, "after-restart.png") });
  await browser.close();
  browser = undefined;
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
  await browser?.close();
  await runtime?.close().catch(() => {});
  await app?.close().catch(() => {});
  store?.close();
  await save();
}
