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

for (const long of [false, true]) test(`${long ? "long" : "short"} goal opens read-only and todos never collapse`, async ({ page, request }) => {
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
  await expandGoal.click();
  await expect(detail.locator("[data-task-goal-full]")).toHaveText(goal);
  await page.keyboard.press("Escape");
  await expect(detail.locator("[data-task-goal-full]")).toHaveCount(0);
  await expect(expandGoal).toBeFocused();
  const list = detail.locator("#task-todo-list");
  await expect(list.locator(".todo span")).toHaveText(todos.map(todo => todo.text));
  await expect(list.locator(".todo.done")).toHaveCount(2);
  await expect(list.getByRole("checkbox")).toHaveCount(0);
  await expect(detail.locator(".todos-section")).toContainText("2 / 5");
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
  // Rows above the fold are measured asynchronously after the native scroll.
  // Their estimate-to-actual correction moves scrollTop while keeping the
  // visible record in place, so wait for the metrics to settle before
  // recording the anchor under test.
  await expect.poll(() => logs.evaluate(async node => {
    const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    let previous = "";
    let stable = 0;
    for (let index = 0; index < 30 && stable < 3; index++) {
      await frame();
      const next = `${node.scrollTop}:${node.scrollHeight}`;
      stable = next === previous ? stable + 1 : 0;
      previous = next;
    }
    return stable;
  })).toBe(3);
  const seq = await logs.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return [...node.querySelectorAll<HTMLElement>(".log-entry")].find(row => {
      const top = row.getBoundingClientRect().top;
      return top > bounds.top + 30 && top < bounds.bottom - 80 && row.querySelector(".task-team-log-open");
    })?.dataset.seq;
  });
  expect(seq).toBeTruthy();
  const row = logs.locator(`[data-seq="${seq}"]`);
  const opener = row.locator(".task-team-log-open");
  const source = await logs.evaluate((node, seq) => {
    const bounds = node.getBoundingClientRect();
    const opener = node.querySelector<HTMLElement>(`[data-seq="${seq}"] .task-team-log-open`);
    return {
      top: node.scrollTop,
      height: node.scrollHeight,
      openerTop: opener!.getBoundingClientRect().top - bounds.top,
    };
  }, seq!);
  await opener.click();
  const reader = detail.getByRole("region", { name: "日志详情" });
  const position = reader.locator(".task-team-reader-sequence span");
  await expect(reader).toBeVisible();
  const reading = await position.innerText();
  await taskTab.click();
  await logTab.click();
  await expect(reader).toBeVisible();
  await expect(position).toHaveText(reading);
  await reader.getByRole("button", { name: "返回团队日志" }).click();
  await expect(filter).toHaveValue(setup.workers[0].id);
  await expect(opener).toBeFocused();
  // The original scrollTop must survive when the virtual prefix did not
  // change. When the hidden panel remounts and previously estimated rows
  // above the fold are measured, the prefix height changes and scrollTop
  // follows it; the record-relative assertion below is authoritative then.
  await expect.poll(() => logs.evaluate((node, anchor) =>
    node.scrollHeight === anchor.height ? Math.abs(node.scrollTop - anchor.top) : 0,
  { top: source.top, height: source.height })).toBeLessThan(30);
  // The same record stays under the fold at the same relative viewport
  // position after returning.
  await expect.poll(() => logs.evaluate((node, anchor) => {
    const bounds = node.getBoundingClientRect();
    const opener = node.querySelector<HTMLElement>(`[data-seq="${anchor.seq}"] .task-team-log-open`);
    return opener ? Math.abs(opener.getBoundingClientRect().top - bounds.top - anchor.top) : 9999;
  }, { seq: seq!, top: source.openerTop })).toBeLessThan(3);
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
