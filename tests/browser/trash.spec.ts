import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import type { ChatSession, Snapshot, Task } from "../../src/shared/contracts.js";


async function ensureSessions(page: import("@playwright/test").Page) {
  if (!await page.locator(".session-picker").isVisible()) await page.locator(".session-trigger").click();
}

const card = (page: Page, task: Task) =>
  page.locator(`.task-card[data-task-id="${task.id}"]`);
const detail = (page: Page) => page.getByRole("dialog", { name: "Task 详情" });
const settings = (page: Page) =>
  page.getByRole("dialog", { name: "设置", exact: true });

test.afterEach(async ({ request }) => {
  await request.post("/__test/trash/cleanup");
});

async function setup(request: APIRequestContext) {
  return (await (
    await request.post("/__test/trash/setup")
  ).json()) as {
    first: Task;
    other: Task;
    session: ChatSession;
  };
}
async function openSettings(page: Page) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await expect(settings(page)).toBeVisible();
}
async function openTrash(page: Page) {
  await openSettings(page);
  await page.getByRole("tab", { name: "回收站", exact: true }).click();
}
async function deleteFirst(page: Page, task: Task) {
  await card(page, task).click();
  await detail(page).getByRole("button", { name: /删除任务/ }).click();
  await expect(detail(page)).toHaveCount(0);
}

test("task details are the only delete entry and keep the card until the server confirms", async ({ page, request }) => {
  const { first } = await setup(request);
  await page.goto("/projects/P-000000000001");
  await expect(card(page, first)).toBeVisible();
  expect(await page.locator(".task-card [aria-label*='删除']").count()).toBe(0);
  await card(page, first).getByRole("button", { name: "复制 Task ID" }).click();
  await expect(card(page, first)).toBeVisible();

  await request.post("/__test/trash/hold", { data: { taskId: first.id } });
  await card(page, first).click();
  const sheet = detail(page);
  await expect(sheet.locator(".drawer-heading h2")).toHaveText(first.title);
  await sheet.getByRole("button", { name: /删除任务/ }).click();
  await expect(sheet.getByText("正在停止任务并移入回收站…")).toBeVisible();
  await expect(sheet.locator(".task-delete-trigger")).toBeDisabled();
  await expect(sheet).toBeVisible();
  await expect(card(page, first)).toBeVisible();

  await request.post("/__test/trash/release");
  await expect(sheet).toHaveCount(0);
  await expect(card(page, first)).toHaveCount(0);
  await expect(page.locator(".task-notice")).toContainText("已移入回收站");
});

test("finishing a deletion does not close a task the user opened later", async ({ page, request }) => {
  const { first, other } = await setup(request);
  await page.goto("/projects/P-000000000001");
  await request.post("/__test/trash/hold", { data: { taskId: first.id } });
  await card(page, first).click();
  await detail(page).getByRole("button", { name: /删除任务/ }).click();
  await detail(page).getByRole("button", { name: "关闭详情", exact: true }).click();
  await card(page, other).click();
  await expect(detail(page).locator(".drawer-heading h2")).toHaveText(other.title);
  await request.post("/__test/trash/release");
  await expect(card(page, first)).toHaveCount(0);
  await expect(detail(page).locator(".drawer-heading h2")).toHaveText(other.title);
  await detail(page).getByRole("button", { name: "关闭详情", exact: true }).click();
});

for (const tab of ["任务", "团队"]) {
  test(`the ${tab} header opens the selected task's original TaskLead conversation`, async ({ page, request }) => {
    const { first, session } = await setup(request);
    await page.goto("/projects/P-000000000001");
    await card(page, first).click();
    const activeTab = detail(page).getByRole("tab", { name: tab, exact: true });
    await activeTab.click();
    await expect(activeTab).toHaveAttribute("aria-selected", "true");
    await detail(page).getByRole("button", { name: "与 TaskLead 对话" }).click();
    await expect(detail(page)).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
    await ensureSessions(page);
    await page.getByRole("tab", { name: "Task 会话", exact: true }).click();
    await expect(page.locator(`button[data-session-id="${session.id}"]`)).toHaveAttribute("aria-current", "true");
  });
}

test("deleting the current task chat returns to Main without mixing drafts", async ({ page, request }) => {
  const { first, session } = await setup(request);
  const snapshot = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot;
  const main = snapshot.sessions.find((row) => row.target === "main")!;
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("Main 草稿");
  await ensureSessions(page);
  await page.getByRole("tab", { name: "Task 会话", exact: true }).click();
  await page.locator(`button[data-session-id="${session.id}"]`).click();
  await expect(input).toHaveJSProperty("textContent", "");
  await input.fill("任务草稿");
  await deleteFirst(page, first);
  await expect(input).toHaveJSProperty("textContent", "Main 草稿");
  const drafts = await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("pidone-ui:P-000000000001")!);
    return raw.state.drafts as Record<string, string>;
  });
  expect(drafts[session.id]).toBe("任务草稿");
  expect(drafts[main.id]).toBe("Main 草稿");
  await ensureSessions(page);
  await page.getByRole("tab", { name: "Task 会话", exact: true }).click();
  await expect(page.locator(`button[data-session-id="${session.id}"]`)).toHaveCount(0);
});

test("settings recycle bin inspects, copies, restores and confirms permanent deletion", async ({ page, request }) => {
  const { first } = await setup(request);
  await request.post(`/api/projects/P-000000000001/tasks/${first.id}/delete`, { data: {} });
  await page.goto("/projects/P-000000000001");
  await openTrash(page);
  const row = page.locator(".trash-row", { hasText: first.title });
  await expect(row).toBeVisible();
  await expect(row).toContainText("已暂停");
  await expect(row.locator("code")).toHaveText(first.id);
  await row.getByRole("button", { name: `复制任务 ID ${first.id}` }).click();
  await expect(page.locator(".task-notice")).toContainText("任务 ID 已复制");
  await expect(row).toBeVisible();

  // Opening the shared detail does not restore the task; closing returns to
  // the same category and focused row.
  await row.locator("[data-trash-title]").click();
  const sheet = detail(page);
  await expect(sheet.locator(".drawer-heading h2")).toHaveText(first.title);
  await expect(sheet.locator(".badge.trashed")).toHaveText("回收站");
  await expect(sheet.getByRole("button", { name: /删除任务/ })).toHaveCount(0);
  await expect(sheet.locator(".task-header-chat")).toBeDisabled();
  await sheet.getByRole("tab", { name: "验收" }).click();
  await expect(sheet.locator(".task-header-chat")).toBeDisabled();
  await expect(sheet.locator(".task-header-chat")).toHaveAttribute("aria-expanded", "false");
  await expect(sheet.locator("[data-task-review-chat]")).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /恢复/ })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /彻底删除/ })).toBeVisible();
  await sheet.getByRole("button", { name: "关闭详情", exact: true }).click();
  await expect(settings(page)).toBeVisible();
  await expect(page.getByRole("tab", { name: "回收站", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(row.locator("[data-trash-title]")).toBeFocused();

  await row.getByRole("button", { name: /恢复/ }).click();
  await expect(row).toHaveCount(0);
  await expect(page.locator(".task-notice")).toContainText("任务已恢复");
  await page.keyboard.press("Escape");
  await expect(settings(page)).toBeHidden();
  await expect(card(page, first)).toBeVisible();
  await expect(card(page, first).locator(".badge.paused")).toHaveText("已暂停");

  await deleteFirst(page, first);
  await openTrash(page);
  const deleted = page.locator(".trash-row", { hasText: first.title });
  await deleted.getByRole("button", { name: /彻底删除/ }).click();
  await expect(deleted.getByRole("group", { name: "永久删除确认" })).toContainText("无法恢复");
  await deleted.getByRole("button", { name: "取消", exact: true }).click();
  await expect(deleted).toBeVisible();
  await deleted.getByRole("button", { name: /彻底删除/ }).click();
  await deleted.getByRole("button", { name: "永久删除", exact: true }).click();
  await expect(deleted).toHaveCount(0);
  await expect(page.locator(".task-notice")).toContainText("永久删除");
  expect((await request.get(`/api/projects/P-000000000001/tasks/${first.id}`)).status()).toBe(404);
});

test("a failed delete keeps the task and details, shows the real reason and rechecks facts", async ({ page, request }) => {
  const { first } = await setup(request);
  let deletes = 0,
    taskReads = 0,
    snapshots = 0;
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (req.method() === "POST" && path === `/api/projects/P-000000000001/tasks/${first.id}/delete`) deletes++;
    if (req.method() === "GET" && path === `/api/projects/P-000000000001/tasks/${first.id}`) taskReads++;
    if (req.method() === "GET" && path === "/api/projects/P-000000000001/snapshot") snapshots++;
  });
  await page.route(`**/api/projects/P-000000000001/tasks/${first.id}/delete`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({
      status: 409,
      json: {
        code: "TASK_STOP_UNCONFIRMED",
        message: "无法确认任务活动已停止，请稍后重试",
      },
    });
  });
  await page.goto("/projects/P-000000000001");
  await expect(card(page, first)).toBeVisible();
  await card(page, first).click();
  const sheet = detail(page);
  await expect(sheet.locator(".drawer-heading h2")).toHaveText(first.title);
  const readsBefore = taskReads,
    snapshotsBefore = snapshots;
  await sheet.getByRole("button", { name: /删除任务/ }).click();
  await expect(sheet.locator(".detail-action-error")).toHaveText(
    "无法确认任务活动已停止，请稍后重试",
  );
  await expect(sheet).toBeVisible();
  await expect(sheet.locator(".drawer-heading h2")).toHaveText(first.title);
  await expect(card(page, first)).toBeVisible();
  await expect(page.locator(".task-notice")).toHaveCount(0);
  expect(deletes).toBe(1);
  await expect.poll(() => taskReads).toBeGreaterThan(readsBefore);
  await expect.poll(() => snapshots).toBeGreaterThan(snapshotsBefore);
  await sheet.getByRole("button", { name: "关闭详情", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(card(page, first)).toBeVisible();
});

test("the recycle bin reads independently of model configuration and keeps a model draft", async ({ page, request }) => {
  const { first } = await setup(request);
  await request.post(`/api/projects/P-000000000001/tasks/${first.id}/delete`, { data: {} });
  await page.route("**/api/model-settings", (route) =>
    route.fulfill({ status: 503, json: { message: "模型配置暂不可读" } }),
  );
  await page.goto("/projects/P-000000000001");
  await openSettings(page);
  await page.getByRole("tab", { name: "回收站", exact: true }).click();
  await expect(page.locator(".trash-row", { hasText: first.title })).toBeVisible();
  await page.getByRole("button", { name: "全局设置", exact: true }).click();
  await page.getByRole("tab", { name: "模型", exact: true }).click();
  await expect(page.locator(".model-settings-error")).toContainText("模型配置暂不可读");
  await page.keyboard.press("Escape");
});

test("settings recycle bin keeps drafts and layout on desktop and narrow screens", async ({ page, request }) => {
  const { first } = await setup(request);
  await request.post(`/api/projects/P-000000000001/tasks/${first.id}/delete`, { data: {} });
  await page.goto("/projects/P-000000000001");
  await openSettings(page);
  await page.getByRole("button", { name: "全局设置", exact: true }).click();
  const add = page.getByRole("button", { name: /添加模型/ });
  if (await add.count()) await add.first().click();
  await page.getByRole("textbox", { name: "API 地址" }).fill("https://draft.example");
  await page.getByRole("button", { name: "项目设置", exact: true }).click();
  await page.getByRole("tab", { name: "回收站", exact: true }).click();
  await expect(page.locator(".trash-row", { hasText: first.title })).toBeVisible();
  await page.getByRole("button", { name: "全局设置", exact: true }).click();
  await page.getByRole("tab", { name: "模型", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "API 地址" })).toHaveValue("https://draft.example");

  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 720 });
    await page.getByRole("button", { name: "项目设置", exact: true }).click();
    await page.getByRole("tab", { name: "回收站", exact: true }).click();
    const row = page.locator(".trash-row", { hasText: first.title });
    await expect(row).toBeVisible();
    for (const button of await row.getByRole("button").all())
      await expect(button).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByRole("button", { name: "关闭设置", exact: true })).toBeInViewport();
    await expect(page.getByRole("tablist", { name: "设置分类" }).getByRole("tab")).toHaveText(["模型用量", "Agent", "回收站", "任务执行记录"]);
  }
});
