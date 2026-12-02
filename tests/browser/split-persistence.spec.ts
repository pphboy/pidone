import { test, expect } from "@playwright/test";

for (const [name, selector] of [["任务看板", ".board"], ["任务演进", ".workspace-evolution"], ["项目文件", ".project-files"]] as const) {
  test(`split restores ${name} and width on reload`, async ({ page }) => {
    await page.goto("/");
    const rail = page.getByRole("navigation", { name: "工作区导航" });
    await rail.getByRole("button", { name: "Chat" }).click();
    await page.getByRole("button", { name: "与任务看板并排" }).click();
    const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
    await separator.focus();
    await page.keyboard.press("ArrowRight");
    const width = await separator.getAttribute("aria-valuenow");
    await rail.getByRole("button", { name, exact: true }).click();
    await page.reload();
    await expect(rail.getByRole("button", { name, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
    await expect(separator).toHaveAttribute("aria-valuenow", width!);
    await expect(page.locator(selector)).toBeVisible();
    await page.getByRole("button", { name: "退出并排" }).click();
    await page.reload();
    await expect(separator).toBeHidden();
    await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  });
}

test("narrow reload keeps split preference; explicit Chat navigation clears it", async ({ page }) => {
  await page.goto("/");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await rail.getByRole("button", { name: "项目文件" }).click();
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeHidden();
  await page.reload();
  await expect(rail.getByRole("button", { name: "项目文件" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeVisible();
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.reload();
  await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeHidden();
});

test("invalid preference defaults to board while retaining width", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pidone-ui", JSON.stringify({ state: { splitWork: "invalid", sidebarWidth: 500 }, version: 0 })));
  await page.goto("/");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toHaveAttribute("aria-valuenow", "500");
});

test("unavailable storage does not prevent switching layouts", async ({ page }) => {
  await page.addInitScript(() => {
    for (const method of ["getItem", "setItem", "removeItem"] as const) Object.defineProperty(Storage.prototype, method, { value: () => { throw new Error("blocked"); } });
  });
  await page.goto("/");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeVisible();
  await page.getByRole("button", { name: "退出并排" }).click();
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeHidden();
});

test("task detail opens and closes without changing split or focus", async ({ page, request }) => {
  const task = await (await request.post("/__test/plan")).json();
  await page.goto("/");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  const width = await separator.getAttribute("aria-valuenow");
  const card = page.locator(`.task-card[data-task-id="${task.id}"]`);
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Task 详情" })).toBeVisible();
  await page.getByRole("button", { name: "关闭详情" }).click();
  await expect(card).toBeFocused();
  await expect(separator).toHaveAttribute("aria-valuenow", width!);
  await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  await card.click();
  await page.getByRole("button", { name: "与 TaskLead 对话" }).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  await expect(separator).toBeHidden();
});
