import { expect, type Locator } from "@playwright/test";
import { test, expectBrowserZoom } from "./task-detail-zoom.fixture";
import type { TaskView } from "../../src/shared/contracts";

type MergedSetup = {
  task: { id: string };
  expected: { finalKey: string };
};

async function expectReaderWidthBound(reader: Locator) {
  const metrics = await reader.evaluate((element) => {
    const scroll = element.querySelector<HTMLElement>(".task-team-reader-scroll")!;
    const doc = element.querySelector<HTMLElement>(".task-team-reader-document")!;
    const bounds = scroll.getBoundingClientRect();
    const overflow = [...doc.querySelectorAll<HTMLElement>("*")]
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.right > bounds.right + 1 || rect.left < bounds.left - 1;
      })
      .map((node) => `${node.tagName}.${String(node.className)}`);
    return {
      scroll: [scroll.scrollWidth, scroll.clientWidth] as const,
      document: [doc.scrollWidth, doc.clientWidth] as const,
      viewport: [document.documentElement.scrollWidth, innerWidth] as const,
      overflow,
    };
  });
  expect(metrics.scroll[0]).toBeLessThanOrEqual(metrics.scroll[1] + 1);
  expect(metrics.document[0]).toBeLessThanOrEqual(metrics.document[1] + 1);
  expect(metrics.viewport[0]).toBeLessThanOrEqual(metrics.viewport[1] + 1);
  expect(metrics.overflow).toEqual([]);
}

test("compact Chat split reader keeps long command, identity and body inside its scroller", async ({ page, request }, info) => {
  const setup = (await (
    await request.post("/__test/live/merged")
  ).json()) as MergedSetup;
  const longCommand = `$ cd /home/p/Project/pi-work/.pidone/worktrees/T-very-long-${"a".repeat(150)} && grep -rn 'disabled' apps/ui-shared/controls.css | head -30; echo ${"z".repeat(240)}`;
  const longId = `${setup.task.id}-W-${"b".repeat(260)}`;
  await request.post(`/__test/live/merged/${setup.task.id}/event`, { data: {
    kind: "tool",
    summary: longCommand,
    data: { activityId: "long-command", toolName: "bash", phase: "start", output: "first line\nsecond line" },
  } });
  await request.post(`/__test/live/${setup.task.id}/identity`, { data: {
    id: longId,
    name: "长 ID 成员",
    role: "worker",
    status: "running",
    createdAt: "2026-01-01T00:00:00Z",
    thinkingLevel: "high",
  } });
  await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "LONG-ID-RECORD", actorIndex: 0 } });
  try {
    await page.goto("/projects/P-000000000001");
    await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
    await page.getByRole("button", { name: "与任务看板并排" }).click();
    const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
    await expect(separator).toBeVisible();
    await page.setViewportSize({ width: 960, height: 660 });
    await page.locator(`.task-card[data-task-id="${setup.task.id}"]`).click();
    const detail = page.getByRole("dialog", { name: "Task 详情" });
    await detail.getByRole("tab", { name: "团队", exact: true }).click();
    const logs = detail.getByRole("log", { name: "Task 执行日志" });
    const reader = detail.getByRole("region", { name: "日志详情" });
    const title = reader.locator(".task-team-reader-document > header h2");
    const sheet = page.locator(".task-details-sheet");
    expect(await sheet.evaluate((node) => node.getBoundingClientRect().width)).toBeLessThanOrEqual(960);

    const open = async (key: string) => {
      const row = logs.locator(`.log-entry[data-key="${key}"]`);
      await row.scrollIntoViewIfNeeded();
      await row.locator(".task-team-log-open").click();
      await expect(reader).toBeVisible();
      await expect(logs).toBeVisible();
    };
    const back = async () => {
      await reader.getByRole("button", { name: "返回团队日志" }).click();
      await expect(reader).toHaveCount(0);
    };

    await open("long-command");
    await expect(title).toHaveText("执行命令");
    expect(await reader.locator(".log-command").evaluate((node) => node.textContent)).toBe(longCommand);
    expect(await reader.evaluate((node, command) => (node as HTMLElement).innerText.split(command).length - 1, longCommand)).toBe(1);
    await page.evaluate(async () => { await document.fonts.ready; });
    await expectReaderWidthBound(reader);
    await page.screenshot({ path: info.outputPath("execution-log-reader-chat-split.png") });
    await back();

    const idRow = logs.locator(".log-entry").filter({ hasText: "LONG-ID-RECORD" }).last();
    await idRow.scrollIntoViewIfNeeded();
    await idRow.locator(".task-team-log-open").click();
    await expect(reader).toBeVisible();
    await expect(title).toHaveText("工具调用");
    await expect(reader.locator(".task-team-reader-meta code")).toHaveText(longId);
    await page.evaluate(async () => { await document.fonts.ready; });
    await expectReaderWidthBound(reader);
    await back();

    await open(setup.expected.finalKey);
    await expect(title).toHaveText("公开消息");
    await expect(reader.locator(".task-team-reader-warning")).toContainText("模型输出异常长");
    await page.evaluate(async () => { await document.fonts.ready; });
    await expectReaderWidthBound(reader);
  } finally {
    await request.post("/__test/live/merged/cleanup");
  }
});

test("split Chat retains detail tabs, keyboard navigation and close focus", async ({ page, request }) => {
  const setup = await (await request.post("/__test/live/large")).json();
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await expect(separator).toBeVisible();
  const card = page.locator(`.task-card[data-task-id="${setup.task.id}"] .card-open`);
  await card.click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  const task = detail.getByRole("tab", { name: "任务", exact: true });
  const team = detail.getByRole("tab", { name: "团队", exact: true });
  const review = detail.getByRole("tab", { name: "验收", exact: true });
  await expect(task).toBeVisible();
  await expect(team).toBeVisible();
  await expect(task).toHaveAttribute("aria-selected", "true");
  await task.focus();
  await page.keyboard.press("ArrowRight");
  await expect(team).toBeFocused();
  await expect(team).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(review).toBeFocused();
  await expect(review).toHaveAttribute("aria-selected", "true");
  expect((await detail.boundingBox())?.width).toBe(Math.min(520, page.viewportSize()!.width));
  await page.keyboard.press("Home");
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
  await page.route(`**/api/projects/P-000000000001/tasks/${setup.task.id}`, async route => {
    const response = await route.fetch();
    const view = await response.json();
    await route.fulfill({ response, json: { ...view, confirmedGoal: goal, todos } });
  });
  await page.goto("/projects/P-000000000001");
  await page.locator(`.task-card[data-task-id="${setup.task.id}"]`).click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  const text = detail.locator("#task-goal-text");
  await expect(text).toHaveText(goal);
  const expandGoal = detail.getByRole("button", { name: "查看全文" });
  await expandGoal.click();
  await expect(detail.locator("[data-task-goal-full]")).toHaveText(goal);
  expect((await detail.boundingBox())?.width).toBe(Math.min(1120, page.viewportSize()!.width));
  await detail.getByRole("tab", { name: "验收", exact: true }).click();
  expect((await detail.boundingBox())?.width).toBe(Math.min(520, page.viewportSize()!.width));
  await detail.getByRole("tab", { name: "任务", exact: true }).click();
  await expect(detail.locator("[data-task-goal-full]")).toBeVisible();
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
  const view = await (await request.get(`/api/projects/P-000000000001/tasks/${setup.task.id}`)).json() as TaskView;
  const realZoom = process.env.PIDONE_DETAIL_REAL_ZOOM === "1";
  if (!realZoom) await page.setViewportSize({ width: 960, height: 660 });
  await page.goto("/projects/P-000000000001");
  await expectBrowserZoom(page);
  const card = page.locator(`.task-card[data-task-id="${setup.task.id}"] .card-open`);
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
  await page.keyboard.press("Escape");
  await expect(reader).toBeHidden();
  await expect(detail).toBeVisible();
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
