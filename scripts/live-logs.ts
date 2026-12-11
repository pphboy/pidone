import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import type { Snapshot, TaskView } from "../src/shared/contracts.js";

const url = process.env.PIDONE_LIVE_URL ?? "http://127.0.0.1:4320";
const folder = resolve(
  ".pidone/log-acceptance",
  new Date().toISOString().replace(/[:.]/g, "-"),
);
await mkdir(folder, { recursive: true });
async function read<T>(path: string): Promise<T> {
  const response = await fetch(url + path);
  if (!response.ok) throw new Error(`API ${response.status}`);
  return response.json() as Promise<T>;
}
const initial = await read<Snapshot>("/api/projects/P-000000000001/snapshot");
if (initial.tasks.length) throw new Error("真实日志验收需要新的空验证实例");
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: "zh-CN" });
const errors: string[] = [];
page.on("pageerror", (error) => errors.push(error.message));
let navigations = 0;
page.on("framenavigated", (frame) => {
  if (frame === page.mainFrame()) navigations++;
});
try {
  await page.goto(url + "/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  await page
    .getByRole("textbox", { name: "输入消息" })
    .fill(
      "请在当前空验证仓库创建一个最小 Node Web 页面，显示 Hello PiDone，支持 PORT 环境变量，补实际测试并自主交付。请委派名为 Live Log Coder 的 Worker 实现。为验证真实执行输出，该 Worker 先公开说明要做什么，然后在实际 bash 工具中运行一条 Node 诊断命令：每秒输出一次 PIDONE_LIVE_LOG、序号和 Node 版本，共 6 次后自然结束；这是诊断数据，不要伪造工具日志。不需要额外功能。请先整理目标让我确认，确认后执行。",
    );
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const approveScope = page.getByRole("button", { name: "按此范围拟提案", exact: true }).last();
  await approveScope.waitFor({ timeout: 120_000 });
  await approveScope.click();
  const review = page.getByRole("button", { name: "查看提案", exact: true }).last();
  await review.waitFor({ timeout: 120_000 });
  await review.click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: "创建任务", exact: true });
  await confirm.waitFor({ timeout: 120_000 });
  await confirm.click();
  let taskId = "";
  await expect
    .poll(
      async () => {
        taskId = (await read<Snapshot>("/api/projects/P-000000000001/snapshot")).tasks[0]?.id ?? "";
        return taskId;
      },
      { timeout: 120_000 },
    )
    .not.toBe("");
  const card = page.locator(`[data-task-id="${taskId}"]`);
  await expect(card.locator(".avatar-stack > span[title]").first()).toBeVisible(
    { timeout: 180_000 },
  );
  expect(await page.getByRole("dialog", { name: "Task 详情" }).count()).toBe(0);
  await page.screenshot({
    path: join(folder, "01-home-workers.png"),
    fullPage: true,
  });
  const home = await read<TaskView>(`/api/projects/P-000000000001/tasks/${taskId}`);
  const workers = home.executions.filter(
    (execution) => execution.role === "worker",
  );
  expect(workers.length).toBeGreaterThan(0);
  await card.click();
  const logs = page.getByRole("log", { name: "Task 执行日志" });
  await expect(logs).toBeVisible();
  const observed = new Map<
    number,
    {
      seq: number;
      activityId: string;
      actorId: string;
      agentName: string;
      eventTime: string;
      observedAt: string;
      commandEnded: boolean;
    }
  >();
  const started = Date.now();
  let current: TaskView = home;
  while (Date.now() - started < 10 * 60_000 && observed.size < 2) {
    current = await read<TaskView>(`/api/projects/P-000000000001/tasks/${taskId}`);
    for (const event of current.events) {
      if (
        event.data.phase !== "update" ||
        event.data.toolName !== "bash" ||
        !event.data.output?.includes("PIDONE_LIVE_LOG") ||
        !event.actorId ||
        !event.data.activityId
      )
        continue;
      const ended = current.events.some(
        (row) =>
          row.data.activityId === event.data.activityId &&
          row.data.phase === "end",
      );
      if (ended || observed.has(event.seq)) continue;
      const actor = current.executions.find(
        (execution) => execution.id === event.actorId,
      )!;
      const entry = logs.locator(`[data-seq="${event.seq}"]`);
      await expect(entry.locator(".log-output")).toBeVisible();
      await expect(entry.locator(".log-actor")).toHaveText(actor.name);
      await expect
        .poll(() =>
          logs.evaluate(
            (element) =>
              element.scrollHeight - element.scrollTop - element.clientHeight,
          ),
        )
        .toBeLessThan(3);
      observed.set(event.seq, {
        seq: event.seq,
        activityId: event.data.activityId,
        actorId: event.actorId,
        agentName: actor.name,
        eventTime: event.createdAt,
        observedAt: new Date().toISOString(),
        commandEnded: false,
      });
      await page.screenshot({
        path: join(folder, `02-live-output-${observed.size}.png`),
        fullPage: true,
      });
    }
    if (["failed", "paused"].includes(current.status))
      throw new Error(`执行中断：${current.pauseReason}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  expect(observed.size).toBeGreaterThanOrEqual(2);
  expect(
    current.events.some(
      (event) =>
        event.role === "worker" &&
        event.kind === "message" &&
        event.data.logOnly,
    ),
  ).toBe(true);
  expect(navigations).toBe(1);
  expect(errors).toEqual([]);
  const evidence = {
    taskId,
    url,
    originMainSessionId: current.originMainSessionId,
    workers: workers.map((worker) => ({
      id: worker.id,
      name: worker.name,
      model: worker.model,
    })),
    homeUpdatedBeforeOpeningDetails: true,
    manualRefreshes: 0,
    liveOutputsObservedBeforeToolEnd: [...observed.values()],
    screenshots: folder,
    taskStatusAtObservation: current.status,
    sdkEvents: true,
  };
  await writeFile(
    join(folder, "evidence.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      success: true,
      taskId,
      evidence: join(folder, "evidence.json"),
    }),
  );
} catch (error) {
  await page.screenshot({ path: join(folder, "failure.png"), fullPage: true });
  throw error;
} finally {
  await browser.close();
}
