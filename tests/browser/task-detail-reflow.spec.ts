import { expect } from "@playwright/test";
import { test, expectBrowserZoom } from "./task-detail-zoom.fixture";
import type { TaskView } from "../../src/shared/contracts";

test("compact detail keeps its filtered log and reading state across tabs and resize", async ({ page, request }, info) => {
  const setup = await (await request.post("/__test/live/large")).json();
  const view = await (await request.get(`/api/tasks/${setup.task.id}`)).json() as TaskView;
  const realZoom = process.env.PIDONE_DETAIL_REAL_ZOOM === "1";
  if (!realZoom) await page.setViewportSize({ width: 960, height: 660 });
  await page.goto("/");
  await expectBrowserZoom(page);
  const card = page.locator(`.task-card[data-task-id="${setup.task.id}"]`);
  await card.click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  const taskTab = detail.getByRole("tab", { name: "任务", exact: true });
  const logTab = detail.getByRole("tab", { name: "执行日志" });
  await expect(taskTab).toHaveAttribute("aria-selected", "true");
  await expect(detail.getByText(view.confirmedGoal, { exact: true })).toBeVisible();
  await expect(detail.getByText("进度 / Todos", { exact: false }).first()).toBeVisible();
  await expect(detail.locator(".prototype-attachment")).toHaveCount(0);
  await taskTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(logTab).toBeFocused();
  await expect(logTab).toHaveAttribute("aria-selected", "true");
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  await expect(logs.locator(`[data-seq="${setup.expected.latestSeq}"]`)).toBeVisible();
  const filter = detail.getByLabel("筛选执行成员");
  await filter.selectOption(setup.workers[0].id);
  await logs.evaluate(node => { node.scrollTop -= 300; });
  await expect.poll(() => logs.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeGreaterThan(150);
  const seq = await logs.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return [...node.querySelectorAll<HTMLElement>(".log-entry")].find(row => {
      const top = row.getBoundingClientRect().top;
      return top > bounds.top + 30 && top < bounds.bottom - 80 && row.querySelector("summary");
    })?.dataset.seq;
  });
  expect(seq).toBeTruthy();
  const row = logs.locator(`[data-seq="${seq}"]`);
  await row.locator("summary").click();
  await expect(row.locator("details")).toHaveAttribute("open", "");
  const reading = await logs.evaluate(node => node.scrollTop);
  await taskTab.click();
  await logTab.click();
  await expect(filter).toHaveValue(setup.workers[0].id);
  await expect.poll(() => logs.evaluate((node, top) => Math.abs(node.scrollTop - top), reading)).toBeLessThan(20);
  await expect(logs.locator(`[data-seq="${seq}"] details`)).toHaveAttribute("open", "");
  await page.screenshot({ path: info.outputPath("compact-log.png") });
  if (!realZoom) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(taskTab).toBeHidden();
    await expect(detail.getByRole("button", { name: "关闭详情" })).toBeVisible();
    await page.setViewportSize({ width: 360, height: 720 });
    await expect(taskTab).toBeVisible();
  }
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "关闭详情" }).click();
  await expect(card).toBeFocused();
});
