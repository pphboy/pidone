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
