import { expect, test } from "@playwright/test";
import type { Task } from "../../src/shared/contracts.js";

test.afterEach(async ({ request }) => {
  await request.post("/__test/completed-board/cleanup");
});

test("completed board folds delivery history without hiding filtered tasks", async ({ page, request }, info) => {
  const response = await request.post("/__test/completed-board/setup");
  expect(response.ok()).toBeTruthy();
  const { tasks } = await response.json() as { tasks: Task[] };
  expect(tasks).toHaveLength(6);
  const oldest = tasks[0]!, incoming = tasks[5]!;
  const done = page.getByRole("region", { name: "已完成", exact: true });
  const active = page.getByRole("region", { name: "进行中", exact: true });
  const card = (task: Task) => page.locator(`.task-card[data-task-id="${task.id}"]`);
  const ids = () => done.locator(".task-card").evaluateAll(els => els.map(el => el.getAttribute("data-task-id")));
  const toggle = () => page.getByRole("button", { name: "展开更早的 1 条" });
  const stats = page.locator(".task-counts b");

  await page.goto("/projects/P-000000000001");
  await expect(done.locator(".task-card")).toHaveCount(5);
  expect(await ids()).toEqual(tasks.slice(0, 5).reverse().map(task => task.id));
  await expect(toggle()).toHaveCount(0);
  await expect(active.locator(`[data-task-id="${incoming.id}"]`)).toBeVisible();
  await expect(stats.nth(2)).toHaveText("5");

  expect((await request.post(`/__test/completed-board/${incoming.id}/deliver`)).ok()).toBeTruthy();
  await expect(done.locator(`[data-task-id="${incoming.id}"]`)).toBeVisible();
  await expect(toggle()).toBeVisible();
  expect(await ids()).toEqual(tasks.slice(1).reverse().map(task => task.id));
  await expect(card(oldest)).toHaveCount(0);
  await expect(stats.nth(2)).toHaveText("6");
  await expect(toggle()).toHaveAttribute("aria-expanded", "false");
  await toggle().click();
  await expect(card(oldest)).toBeVisible();
  await expect(page.getByRole("button", { name: "收起", exact: true })).toHaveAttribute("aria-expanded", "true");
  await card(oldest).locator(".card-heading h2").click();
  await expect(page.getByRole("dialog", { name: "Task 详情" })).toContainText(oldest.title);
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  const collapse = page.getByRole("button", { name: "收起", exact: true });
  await collapse.focus();
  await page.keyboard.press("Enter");
  await expect(card(oldest)).toHaveCount(0);
  await toggle().focus();
  await page.keyboard.press("Space");
  await expect(card(oldest)).toBeVisible();
  await page.reload();
  await expect(toggle()).toBeVisible();
  await expect(card(oldest)).toHaveCount(0);

  const search = page.getByRole("searchbox", { name: "搜索任务" });
  await search.fill(oldest.title);
  await expect(card(oldest)).toBeVisible();
  await expect(toggle()).toHaveCount(0);
  await expect(stats.nth(2)).toHaveText("6");
  await card(oldest).getByRole("button", { name: "按标签筛选：历史标签" }).click();
  await expect(card(oldest)).toBeVisible();
  await expect(done.locator(".task-card")).toHaveCount(1);
  await page.getByRole("button", { name: "清除搜索文字" }).click();
  await expect(done.locator(".task-card")).toHaveCount(2);
  await expect(card(oldest)).toBeVisible();
  await expect(stats.nth(2)).toHaveText("6");
  await page.getByRole("button", { name: "清除全部" }).click();

  await page.setViewportSize({ width: 360, height: 720 });
  await expect(toggle()).toBeVisible();
  await toggle().click();
  await expect(card(oldest)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.screenshot({ path: info.outputPath("completed-board-360.png") });
  await page.getByRole("button", { name: "收起", exact: true }).click();
  await expect(card(oldest)).toHaveCount(0);
});
