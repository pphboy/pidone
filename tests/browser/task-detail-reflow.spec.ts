import { expect } from "@playwright/test";
import { test, expectBrowserZoom } from "./task-detail-zoom.fixture";
import type { TaskView } from "../../src/shared/contracts";

test("split Chat retains detail tabs, keyboard navigation and close focus", async ({ page, request }) => {
  const setup = await (await request.post("/__test/live/large")).json();
  await page.goto("/");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await expect(separator).toBeVisible();
  const card = page.locator(`.task-card[data-task-id="${setup.task.id}"]`);
  await card.click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  const task = detail.getByRole("tab", { name: "任务", exact: true });
  const team = detail.getByRole("tab", { name: "团队", exact: true });
  await expect(task).toBeVisible();
  await expect(team).toBeVisible();
  await expect(task).toHaveAttribute("aria-selected", "true");
  await task.focus();
  await page.keyboard.press("ArrowRight");
  await expect(team).toBeFocused();
  await expect(team).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(task).toBeFocused();
  await expect(task).toHaveAttribute("aria-selected", "true");
  await detail.getByRole("button", { name: "关闭详情" }).click();
  await expect(card).toBeFocused();
  await expect(separator).toBeVisible();
});

for (const long of [false, true]) test(`${long ? "long" : "short"} goal and multiple todos expand in place`, async ({ page, request }) => {
  const setup = await (await request.post("/__test/live/large")).json();
  const goal = long ? "长目标内容".repeat(70) : "简短目标";
  const todos = Array.from({ length: 5 }, (_, i) => ({ id: `todo-${i}`, text: `受控待办 ${i + 1}`, done: i < 2 }));
  await page.route(`**/api/tasks/${setup.task.id}`, async route => {
    const response = await route.fetch();
    const view = await response.json();
    await route.fulfill({ response, json: { ...view, confirmedGoal: goal, todos } });
  });
  await page.goto("/");
  await page.locator(`.task-card[data-task-id="${setup.task.id}"]`).click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  const text = detail.locator("#task-goal-text");
  await expect(text).toHaveText(goal);
  const expandGoal = detail.getByRole("button", { name: "展开全文" });
  if (long) {
    await expect(text).toHaveClass(/task-goal-clamped/);
    await expandGoal.click();
    await expect(text).not.toHaveClass(/task-goal-clamped/);
    await detail.getByRole("button", { name: "收起全文" }).click();
    await expect(text).toHaveClass(/task-goal-clamped/);
  } else await expect(expandGoal).toHaveCount(0);
  const list = detail.locator("#task-todo-list");
  await expect(list).toContainText("受控待办 1");
  await expect(list).not.toContainText("受控待办 5");
  await expect(detail.locator(".todos-section")).toContainText("2 / 5");
  await detail.getByRole("button", { name: "查看全部待办" }).click();
  await expect(list).toContainText("受控待办 5");
  await detail.getByRole("button", { name: "收起待办" }).click();
  await expect(list).not.toContainText("受控待办 5");
});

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
  const logTab = detail.getByRole("tab", { name: "团队", exact: true });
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
  // Expansion can make this row taller than the entire viewport. Anchor the
  // reader at its summary, not at an overscan-only row that happens to remain
  // mounted after focus moves to the tab.
  await row.locator("summary").scrollIntoViewIfNeeded();
  const reading = await logs.evaluate((node, seq) => {
    const summary = node.querySelector(`[data-seq="${seq}"] summary`)!;
    return { scrollTop: node.scrollTop, offset: summary.getBoundingClientRect().top - node.getBoundingClientRect().top };
  }, seq);
  expect(reading.offset).toBeGreaterThanOrEqual(0);
  expect(reading.offset).toBeLessThan(await logs.evaluate(node => node.clientHeight));
  await taskTab.click();
  await logTab.click();
  await expect(filter).toHaveValue(setup.workers[0].id);
  await expect.poll(() => logs.evaluate((node, top) => Math.abs(node.scrollTop - top), reading.scrollTop)).toBeLessThan(20);
  await expect(logs.locator(`[data-seq="${seq}"] details`)).toHaveAttribute("open", "");
  await expect.poll(() => logs.evaluate((node, seq) => {
    const summary = node.querySelector(`[data-seq="${seq}"] summary`);
    return summary ? summary.getBoundingClientRect().top - node.getBoundingClientRect().top : null;
  }, seq)).toBeGreaterThanOrEqual(0);
  const restoredOffset = await row.locator("summary").evaluate((summary, node) => summary.getBoundingClientRect().top - (node as HTMLElement).getBoundingClientRect().top, await logs.elementHandle());
  expect(Math.abs(restoredOffset - reading.offset)).toBeLessThan(20);
  await page.screenshot({ path: info.outputPath("compact-log.png") });
  if (!realZoom) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(taskTab).toBeVisible();
    await expect(detail.getByRole("button", { name: "关闭详情" })).toBeVisible();
    await page.setViewportSize({ width: 360, height: 720 });
    await expect(taskTab).toBeVisible();
  }
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "关闭详情" }).click();
  await expect(card).toBeFocused();
});
