import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import type { Snapshot, TaskView, Message } from "../src/shared/contracts.js";
const url = process.env.PIDONE_LIVE_URL ?? "http://127.0.0.1:4310";
const folder = resolve(
  ".pidone/acceptance",
  new Date().toISOString().replace(/[:.]/g, "-"),
);
await mkdir(folder, { recursive: true });
const read = <T>(path: string) =>
  fetch(url + path).then(async (response) => {
    if (!response.ok) throw new Error(`API ${response.status}`);
    return response.json() as Promise<T>;
  });
const initial = await read<Snapshot>("/api/projects/P-000000000001/snapshot");
if (initial.tasks.length)
  throw new Error(
    "真实验收需要空的独立验证实例，不能复用已有应用来冒充首次交付",
  );
const main = initial.sessions.find((s) => s.target === "main")!;
const browser = await chromium.launch({ headless: true }),
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 }, locale: "zh-CN",
  }),
  page = await context.newPage();
const failures: string[] = [];
page.on("pageerror", (error) => failures.push(error.message));
let task: TaskView | undefined;
try {
  await page.goto(url + "/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("textbox", { name: "输入消息" }).waitFor();
  await page.screenshot({
    path: join(folder, "01-workbench.png"),
    fullPage: true,
  });
  if (!main.pendingProposal) {
    await page
      .getByRole("textbox", { name: "输入消息" })
      .fill(
        "请在当前独立验证仓库实现一个最小的待办 Web 应用，支持新增、用 checkbox 标记完成、删除。新增输入框可访问名称“新增待办”，添加按钮叫“添加”，每项有 checkbox 和“删除”按钮。不需要账号、持久化或额外功能。使用 Node.js 本地运行，支持 PORT 环境变量，补实际自动测试。请先整理目标摘要供我确认，确认后自主实现、验证、整合并返回正在运行的应用链接。",
      );
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    const approveScope = page.getByRole("button", { name: "按此范围拟提案", exact: true }).last();
    await approveScope.waitFor({ timeout: 90_000 });
    await approveScope.click();
  }
  const review = page.getByRole("button", { name: "查看提案", exact: true }).last();
  await review.waitFor({ timeout: 120_000 });
  await review.click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: "创建任务", exact: true });
  await confirm.waitFor({ timeout: 90_000 });
  await confirm.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: join(folder, "02-confirmed-goal.png"),
    fullPage: true,
  });
  await confirm.click();
  const start = Date.now();
  let last = "";
  while (Date.now() - start < 30 * 60_000) {
    const snapshot = await read<Snapshot>("/api/projects/P-000000000001/snapshot");
    const current = snapshot.tasks.find(
      (t) => t.originMainSessionId === main.id,
    );
    if (current) {
      const state = `${current.status} · ${current.phase}`;
      if (state !== last) {
        console.log(state);
        last = state;
      }
      if (current.status === "failed" || current.status === "paused")
        throw new Error(
          `Task 尚未交付：${current.pauseReason ?? current.phase}`,
        );
      if (current.status === "completed") {
        task = await read<TaskView>(`/api/projects/P-000000000001/tasks/${current.id}`);
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!task?.result) throw new Error("真实交付未在验收时间内完成");
  const messages = await read<Message[]>(`/api/projects/P-000000000001/sessions/${main.id}/messages`);
  expect(
    messages.some(
      (m) => m.taskId === task!.id && m.delivery?.url === task!.result!.url,
    ),
  ).toBe(true);
  const open = page.getByRole("link", { name: "打开运行中的应用" }).last();
  await open.waitFor({ timeout: 30_000 });
  await open.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: join(folder, "03-delivery.png"),
    fullPage: true,
  });
  const [app] = await Promise.all([context.waitForEvent("page"), open.click()]);
  await app.waitForLoadState("domcontentloaded");
  const item = `真实交付验收-${Date.now()}`;
  const input = app.getByRole("textbox", { name: "新增待办" });
  await input.fill(item);
  await app.getByRole("button", { name: "添加", exact: true }).click();
  const label = app.getByText(item, { exact: true });
  await expect(label).toBeVisible();
  const row = label.locator(
    'xpath=ancestor::*[.//input[@type="checkbox"] and .//button][1]',
  );
  await row.getByRole("checkbox").check();
  await expect(row.getByRole("checkbox")).toBeChecked();
  await app.screenshot({
    path: join(folder, "04-app-completed-item.png"),
    fullPage: true,
  });
  await row.getByRole("button", { name: /删除/ }).click();
  await expect(app.getByText(item, { exact: true })).toHaveCount(0);
  await app.screenshot({
    path: join(folder, "05-app-after-delete.png"),
    fullPage: true,
  });
  expect(failures).toEqual([]);
  const evidence = {
    taskId: task.id,
    goal: task.confirmedGoal,
    criteria: task.criteria,
    originMainSessionId: main.id,
    baseSha: task.baseSha,
    mergeSha: task.mergeSha,
    url: task.result.url,
    executions: task.executions.map((e) => ({
      id: e.id,
      role: e.role,
      name: e.name,
      model: e.model,
      status: e.status,
    })),
    checks: task.checks.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      codeSha: c.codeSha,
      exitCode: c.exitCode,
    })),
    browserActions: ["add", "complete", "delete"],
    manualImplementationAfterConfirmation: false,
    screenshots: folder,
  };
  await writeFile(
    join(folder, "evidence.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      success: true,
      taskId: task.id,
      url: task.result.url,
      evidence: join(folder, "evidence.json"),
    }),
  );
} catch (error) {
  const snapshot = await read<Snapshot>("/api/projects/P-000000000001/snapshot");
  const current = snapshot.tasks[0];
  if (current)
    await writeFile(
      join(folder, "unfinished-task.json"),
      JSON.stringify(await read<TaskView>(`/api/projects/P-000000000001/tasks/${current.id}`), null, 2),
    );
  await page.screenshot({ path: join(folder, "failure.png"), fullPage: true });
  throw error;
} finally {
  await browser.close();
}
