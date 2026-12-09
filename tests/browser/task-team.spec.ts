import { test, expect, type Page } from "@playwright/test";

async function openTeam(page: Page, id: string) {
  await page.goto("/");
  await page.locator(`.task-card[data-task-id="${id}"]`).click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  return detail;
}

test("empty and many real executions, duplicate names and thinking levels", async ({ page, request }) => {
  const { task, other } = await (await request.post("/__test/live/setup")).json();
  let detail = await openTeam(page, other.id);
  await expect(detail.getByText("暂未分配成员")).toBeVisible();
  await detail.getByRole("button", { name: "关闭详情" }).click();
  for (let i = 0; i < 12; i++) {
    const response = await request.post(`/__test/live/${task.id}/identity`, { data: {
      id: `${task.id}-identity-${i}`, name: i < 2 ? "同名超长成员名称用于验证完整提示和筛选定位" : `成员 ${i}`,
      role: i === 0 ? "taskLead" : "worker", status: "running", createdAt: `2026-01-01T00:00:${String(i).padStart(2, "0")}Z`, thinkingLevel: i === 0 ? "off" : null,
    } });
    expect(response.ok()).toBeTruthy();
  }
  detail = await openTeam(page, task.id);
  const members = detail.locator(".task-team-member");
  await expect(members).toHaveCount(12);
  await expect(members.first()).toHaveAttribute("title", /同名超长成员名称/);
  await expect(members.first().locator("small")).toHaveText("off");
  await expect(members.nth(1).locator("small")).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "下一组成员" })).toBeVisible();
  const filter = detail.getByLabel("筛选执行成员");
  await filter.selectOption(`${task.id}-identity-1`);
  await expect(members.nth(1)).toHaveAttribute("aria-pressed", "true");
});

test("live SSE follows matching updates only at bottom; dialog and tabs preserve context", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 40, label: "BEFORE" } });
  const detail = await openTeam(page, task.id);
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  const filter = detail.getByLabel("筛选执行成员");
  await filter.selectOption(`${task.id}-W-0`);
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "BOTTOM" } });
  await expect(logs.getByText(/BOTTOM-0/)).toBeVisible();
  await logs.evaluate(node => { node.scrollTop = 0; });
  await expect(detail.getByRole("button", { name: "跳到最新记录" })).toBeVisible();
  const reading = await logs.evaluate(node => node.scrollTop);
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "OTHER-MEMBER", actorIndex: 1 } });
  await expect(logs.getByText(/OTHER-MEMBER/)).toHaveCount(0);
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "OLD-READ" } });
  await expect.poll(() => logs.evaluate((node, top) => Math.abs(node.scrollTop - top), reading)).toBeLessThan(20);
  await detail.getByRole("tab", { name: "任务", exact: true }).click();
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(filter).toHaveValue(`${task.id}-W-0`);
  await expect.poll(() => logs.evaluate((node, top) => Math.abs(node.scrollTop - top), reading)).toBeLessThan(20);
  const entry = detail.getByRole("button", { name: "运行详情" });
  await entry.click();
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
  await expect(filter).toHaveValue(`${task.id}-W-0`);
  await expect.poll(() => logs.evaluate((node, top) => Math.abs(node.scrollTop - top), reading)).toBeLessThan(20);
  await detail.getByRole("button", { name: "跳到最新记录" }).click();
  await expect(logs.getByText(/OLD-READ-0/)).toBeVisible();
  await detail.getByRole("button", { name: "关闭详情" }).click();
  await page.locator(`.task-card[data-task-id="${task.id}"]`).click();
  await expect(detail.getByRole("tab", { name: "任务", exact: true })).toHaveAttribute("aria-selected", "true");
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(filter).toHaveValue("all");
});

test("updates while task tab is active are not replayed on returning to team", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  const detail = await openTeam(page, task.id);
  await page.evaluate(() => {
    const original = Element.prototype.animate;
    (window as any).__memberAnimations = 0;
    Element.prototype.animate = function (...args) {
      if (this.classList.contains("task-team-member")) (window as any).__memberAnimations++;
      return original.apply(this, args);
    };
  });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "ACTIVE" } });
  await expect.poll(() => page.evaluate(() => (window as any).__memberAnimations)).toBe(1);
  await detail.getByRole("tab", { name: "任务", exact: true }).click();
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "INACTIVE" } });
  // Wait for the public SSE to update the mounted hidden team, not just the POST response.
  await expect(detail.locator(".task-team-member").first()).toHaveAttribute("title", /INACTIVE/);
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  expect(await page.evaluate(() => (window as any).__memberAnimations)).toBe(1);
});

test("public SSE identity boundary and reduced motion", async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  const detail = await openTeam(page, task.id);
  const member = detail.locator(".task-team-member").first();
  const send = async (data: object) => {
    const response = await request.post(`/__test/live/${task.id}/event`, { data });
    expect(response.ok()).toBeTruthy();
  };
  await send({ actorId: `${task.id}-W-0`, role: "worker", label: "PUBLIC-MEMBER" });
  const memberRow = detail.locator(".log-entry").filter({ hasText: "PUBLIC-MEMBER" });
  await expect(memberRow).toBeVisible();
  await expect(memberRow.locator(".pixel-avatar")).toHaveAttribute("style", await member.locator(".pixel-avatar").getAttribute("style") ?? "");
  await expect.poll(() => member.evaluate(node => node.getAnimations().length)).toBe(0);
  await send({ actorId: "unknown-execution", role: "worker", label: "PUBLIC-UNKNOWN" });
  const unknown = detail.locator(".log-entry").filter({ hasText: "PUBLIC-UNKNOWN" });
  await expect(unknown.locator(".log-avatar-unknown")).toBeVisible();
  await expect(unknown.locator(".pixel-avatar")).toHaveCount(0);
  await send({ label: "PUBLIC-RUNTIME" });
  await expect(detail.locator(".log-entry").filter({ hasText: "PUBLIC-RUNTIME" }).locator(".log-avatar-runtime")).toBeVisible();
  await send({ actorId: `${task.id}-W-0`, role: "worker", label: "PRIVATE-HIDDEN", hidden: true });
  await expect(detail.getByText("PRIVATE-HIDDEN", { exact: false })).toHaveCount(0);
  await detail.getByRole("tab", { name: "任务", exact: true }).click();
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect.poll(() => member.evaluate(node => node.getAnimations().length)).toBe(0);
});

test("reads the complete public command and output with filtered siblings", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "BEFORE-A", actorIndex: 0 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "OTHER-B", actorIndex: 1 } });
  await request.post(`/__test/live/${task.id}/command`);
  try {
    const detail = await openTeam(page, task.id);
    const logs = detail.getByRole("log", { name: "Task 执行日志" });
    const filter = detail.getByLabel("筛选执行成员");
    await filter.selectOption(`${task.id}-W-0`);
    await expect(logs.getByText(/live-second/).last()).toBeVisible();
    await request.post(`/__test/live/${task.id}/release`);
    const outputRow = logs.locator(".log-entry").filter({ hasText: "命令退出 0" }).last();
    await expect(outputRow).toBeVisible();
    await outputRow.locator(".task-team-log-open").click();

    const reader = detail.getByRole("region", { name: "日志详情" });
    await expect(reader).toBeVisible();
    await expect(logs).toBeHidden();
    await expect(reader.getByRole("heading", { name: "日志详情" })).toBeVisible();
    await expect(reader.locator(".task-team-reader-event")).toContainText("Developer 1");
    await expect(reader.locator(".task-team-reader-meta")).toContainText("worker");
    await expect(reader.locator(".task-team-reader-meta")).toContainText("fixture/model");
    await expect(reader.locator(".task-team-reader-meta")).toContainText(`${task.id}-W-0`);
    await expect(reader.locator(".log-full-output")).toContainText("live-first");
    await expect(reader.locator(".log-full-output")).toContainText("live-second");
    await expect(reader.locator(".task-team-reader-sequence span")).toHaveText(/\d+ \/ \d+/);

    const position = reader.locator(".task-team-reader-sequence span");
    const original = await position.innerText();
    await reader.getByRole("button", { name: "上一条日志" }).click();
    await expect(position).not.toHaveText(original);
    await reader.getByRole("button", { name: "下一条日志" }).click();
    await expect(position).toHaveText(original);

    await reader.getByRole("button", { name: "返回团队日志" }).click();
    await expect(reader).toHaveCount(0);
    await expect(logs).toBeVisible();
    await expect(filter).toHaveValue(`${task.id}-W-0`);
    await expect(outputRow.locator(".task-team-log-open")).toBeFocused();

    const startRow = logs.locator(".log-entry").filter({ hasText: "$ " }).last();
    await expect(startRow).toBeVisible();
    await startRow.locator(".task-team-log-open").click();
    await expect(reader).toBeVisible();
    await expect(reader.locator(".log-command")).toContainText("$ ");
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    await expect(detail).toBeVisible();
    await expect(startRow.locator(".task-team-log-open")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
  } finally {
    await request.post(`/__test/live/${task.id}/release`);
  }
});

test("a historical reader keeps its record and scroll under new events, tabs and container sizes", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  await request.post(`/__test/live/${task.id}/event`, { data: {
    actorId: `${task.id}-W-0`, role: "worker",
    label: `HISTORY-LONG ${"实际公开输出\\n".repeat(220)}`,
  } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 24, label: "HISTORY", actorIndex: 0 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "OTHER", actorIndex: 1 } });
  const detail = await openTeam(page, task.id);
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  const stream = detail.locator(".log-stream");
  const filter = detail.getByLabel("筛选执行成员");
  await filter.selectOption(`${task.id}-W-0`);
  await expect.poll(() => stream.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
  await stream.evaluate((node) => { node.scrollTop = 0; });
  await expect.poll(() => stream.evaluate((node) => node.scrollTop)).toBeLessThan(20);
  const historyRow = stream.locator(".log-entry").filter({ hasText: "HISTORY-LONG" });
  await expect(historyRow).toBeVisible();
  await historyRow.locator(".task-team-log-open").click();
  const reader = detail.getByRole("region", { name: "日志详情" });
  const readerScroll = reader.locator(".task-team-reader-scroll");
  const position = reader.locator(".task-team-reader-sequence span");
  await expect(reader.locator(".log-full-output")).toContainText("HISTORY-LONG");
  await readerScroll.evaluate((node) => { node.scrollTop = 120; });
  await expect.poll(() => readerScroll.evaluate((node) => node.scrollTop)).toBeGreaterThan(50);
  const readerTop = await readerScroll.evaluate((node) => node.scrollTop);
  const [selected] = (await position.innerText()).split(" / ");
  const total = (await position.innerText()).split(" / ")[1];
  const sourceTop = await stream.evaluate((node) => node.scrollTop);
  expect(sourceTop).toBeLessThan(20);

  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "HISTORY-LIVE" } });
  await expect.poll(async () => (await position.innerText()).split(" / ")[1]).not.toBe(total);
  expect((await position.innerText()).split(" / ")[0]).toBe(selected);
  await expect.poll(() => readerScroll.evaluate((node, top) => Math.abs(node.scrollTop - top), readerTop)).toBeLessThan(2);
  await expect.poll(() => stream.evaluate((node, top) => Math.abs(node.scrollTop - top), sourceTop)).toBeLessThan(20);

  await detail.getByRole("tab", { name: "任务", exact: true }).click();
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(reader).toBeVisible();
  expect((await position.innerText()).split(" / ")[0]).toBe(selected);
  await expect.poll(() => stream.evaluate((node, top) => Math.abs(node.scrollTop - top), sourceTop)).toBeLessThan(20);
  await expect.poll(() => readerScroll.evaluate((node, top) => Math.abs(node.scrollTop - top), readerTop)).toBeLessThan(2);

  await page.locator(".task-details-sheet").evaluate((node) => { (node as HTMLElement).style.width = "1100px"; });
  await expect(logs).toBeVisible();
  const sourceBox = await logs.boundingBox();
  const readerBox = await reader.boundingBox();
  expect(sourceBox!.x).toBeLessThan(readerBox!.x);
  await expect(filter).toHaveValue(`${task.id}-W-0`);

  await page.locator(".task-details-sheet").evaluate((node) => { (node as HTMLElement).style.width = "520px"; });
  await expect(logs).toBeHidden();
  await expect(reader).toBeVisible();
  await page.setViewportSize({ width: 360, height: 720 });
  await expect(reader).toBeVisible();
  await expect(logs).toBeHidden();
  expect(await reader.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);

  await reader.getByRole("button", { name: "返回团队日志" }).click();
  await expect(logs).toBeVisible();
  await expect(filter).toHaveValue(`${task.id}-W-0`);
  await expect.poll(() => stream.evaluate((node, top) => Math.abs(node.scrollTop - top), sourceTop)).toBeLessThan(30);
  await expect(historyRow.locator(".task-team-log-open")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
});

test("filter changes retarget the reader without stale content", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 3 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "FILTER-A", actorIndex: 0 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "FILTER-B", actorIndex: 1 } });
  const detail = await openTeam(page, task.id);
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  const filter = detail.getByLabel("筛选执行成员");
  await page.locator(".task-details-sheet").evaluate((node) => { (node as HTMLElement).style.width = "1100px"; });
  await filter.selectOption(`${task.id}-W-0`);
  await logs.locator(".log-entry").filter({ hasText: "FILTER-A-1" }).locator(".task-team-log-open").click();
  const reader = detail.getByRole("region", { name: "日志详情" });
  await expect(reader).toBeVisible();
  await expect(reader.locator(".task-team-reader-meta")).toContainText(`${task.id}-W-0`);

  await filter.selectOption(`${task.id}-W-1`);
  await expect(reader).toBeVisible();
  await expect(reader.locator(".task-team-reader-meta")).toContainText(`${task.id}-W-1`);
  await expect(reader.locator(".task-team-reader-sequence span")).toHaveText(/^\d+ \/ \d+$/);

  await filter.selectOption("all");
  await expect(reader.locator(".task-team-reader-meta")).toContainText(`${task.id}-W-1`);
  await expect(reader.locator(".task-team-reader-sequence span")).toHaveText(/^\d+ \/ \d+$/);
});

test("run details keeps the independent non-team log expansion", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "MONITOR-A", actorIndex: 0 } });
  const detail = await openTeam(page, task.id);
  await detail.getByRole("button", { name: "运行详情" }).click();
  const monitor = page.getByRole("dialog", { name: "运行详情" });
  await expect(monitor).toBeVisible();
  await monitor.getByRole("tab", { name: "执行与交付" }).click();
  const monitorLogs = monitor.getByRole("log", { name: "Task 执行日志" });
  await expect(monitorLogs.locator(".log-entry").last()).toBeVisible();
  const row = monitorLogs.locator(".log-entry").last();
  await expect(row.locator(".task-team-log-open")).toHaveCount(0);
  await row.locator("details.log-details summary").click();
  await expect(row.locator("details.log-details")).toHaveJSProperty("open", true);
  await expect(row.locator(".log-command")).not.toBeEmpty();
  await page.keyboard.press("Escape");
  await expect(monitor).toHaveCount(0);
  await expect(detail).toBeVisible();
});
