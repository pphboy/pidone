import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { trackChatFixtureTasks } from "./chat-task.fixture";

const trackChatTask = trackChatFixtureTasks();

for (const late of [false, true]) {
  test(`Main follow-ups retain their input position during streaming and reload (late C: ${late})`, async ({ page, request }) => {
    const { id } = await (await request.post("/__test/chat/order")).json();
    const other = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "另一讨论" } })).json();
    await open(page, id);
    if (late) await page.getByRole("button", { name: "与任务看板并排" }).click();
    const a = `order-case:${id}`, b = "change-B", c = "change-C";
    const rows = page.locator(".messages .message .markdown");
    const send = async (text: string) => {
      await page.getByRole("textbox", { name: "输入消息" }).fill(text);
      await page.getByRole("button", { name: "发送消息", exact: true }).click();
      await expect(rows.filter({ hasText: text })).toHaveCount(1);
    };
    const finish = async () => expect(await (await request.post(`/__test/chat/order/${id}/finish`)).json()).toEqual({ finished: true });
    await send(a);
    await expect(rows).toHaveText([a, "answer A"]);
    const firstBubble = await rows.nth(1).elementHandle();
    await send(b);
    if (late) {
      await finish();
      await expect(rows).toHaveText([a, "answer A", b, "answer through B"]);
    }
    await send(c);
    const before = late ? [a, "answer A", b, "answer through B", c] : [a, "answer A", b, c];
    await expect(rows).toHaveText(before);
    expect(await firstBubble!.evaluate(node => node.isConnected)).toBe(true);
    await finish();
    const after = [...before, "answer through C"];
    await expect(rows).toHaveText(after);
    await finish();
    await expect(page.locator(".reply-activity[data-status=running]")).toHaveCount(0);
    await page.reload();
    await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
    await expect(rows).toHaveText(after);
    for (const target of [other.id, id]) {
      await page.getByRole("button", { name: "会话列表", exact: true }).click();
      await page.locator(`button[data-session-id="${target}"]`).click();
      await expect(rows).toHaveText(target === id ? after : []);
    }
  });
}

test("a split credential is redacted during streaming, on reconnect and in saved history", async ({ page, request }) => {
  const { id } = await (await request.post("/__test/chat/order")).json();
  await open(page, id);
  await page.getByRole("textbox", { name: "输入消息" }).fill(`order-case:${id} redaction-case`);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const answer = page.locator(".messages .message.assistant .markdown");
  const expected = "before [REDACTED] after";
  try {
    await expect(answer).toHaveText(expected, { timeout: 5000 });
    await page.reload();
    await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
    await expect(answer).toHaveText(expected);
  } finally {
    await request.post(`/__test/chat/order/${id}/finish`);
  }
  await expect.poll(async () => {
    const rows = await (await request.get(`/api/projects/P-000000000001/sessions/${id}/messages`)).json();
    return rows.filter((row: { role: string }) => row.role === "assistant").map((row: { content: string }) => row.content);
  }).toEqual([expected]);
});

async function open(page: Page, sessionId: string) {
  await page.addInitScript((id) => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })), sessionId);
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
}
async function start(page: Page, request: APIRequestContext, id: string) {
  await request.post("/__test/activity/enable", { data: { sessionId: id } });
  await page.getByRole("textbox", { name: "输入消息" }).fill(`fixture:activity:${id}`);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(async () => (await (await request.get(`/__test/activity/${id}`)).json()).ready).toBe(true);
}
async function event(request: APIRequestContext, id: string, kind: string, tool?: string) {
  expect((await request.post(`/__test/activity/${id}`, { data: { kind, tool } })).ok()).toBeTruthy();
}

test("Main activity follows SDK events, preserves scroll and terminal history", async ({ page, request }, testInfo) => {
  const session = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "执行动态验收" } })).json();
  await open(page, session.id);
  await start(page, request, session.id);
  const row = page.locator('.reply-activity[data-status="running"]');
  await expect(row).toContainText("开始处理");
  const slot = row.locator(".reply-activity-slot");
  const before = await slot.innerText();
  await page.waitForTimeout(800);
  expect(await slot.innerText()).toBe(before);
  await row.locator("button").focus();
  await page.keyboard.press("Enter");
  await expect(row.locator("button")).toHaveAttribute("aria-expanded", "true");
  for (let i = 0; i < 12; i++) await event(request, session.id, i % 2 ? "end" : "start");
  const list = row.locator("ol");
  await expect(list.locator("li")).toHaveCount(13);
  await list.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event("scroll")); });
  await event(request, session.id, "start", "read");
  await expect(list.locator("li")).toHaveCount(14);
  expect(await list.evaluate(el => el.scrollTop)).toBeLessThan(8);
  await event(request, session.id, "delta");
  await expect(page.getByText("受控流式正文")).toBeVisible();
  await event(request, session.id, "unrelated");
  await expect(page.getByText("独立消息")).toBeVisible();
  await expect(page.getByText("受控流式正文")).toBeVisible();
  await event(request, session.id, "message_end");
  await expect(page.getByText("受控流式正文")).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("desktop-running.png") });
  await event(request, session.id, "completed");
  const done = page.locator('.reply-activity[data-status="completed"]');
  await expect(done).toBeVisible();
  await expect(done.locator("button")).toHaveAttribute("aria-expanded", "false");
  await done.locator("button").click();
  await expect(done.locator("ol")).toContainText("运行命令");
  await expect(page.locator("body")).not.toContainText("SECRET_ARGUMENT");
  await expect(page.locator("body")).not.toContainText("SECRET_OUTPUT");
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(page.locator('.reply-activity[data-status="completed"]')).toBeVisible();
  await page.evaluate(() => localStorage.setItem("pidone.language", "en"));
  await page.reload();
  await page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("button", { name: "Chat" }).click();
  const translated = page.locator('.reply-activity[data-status="completed"]');
  await expect(translated).toContainText("Reply completed");
  await translated.locator("button").click();
  await expect(translated.getByRole("list", { name: "Public activity for this reply" })).toContainText("Command");
});

test("503 uses the same activity row and retains bilingual evidence", async ({ page, request }, testInfo) => {
  const session = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "503 fixture" } })).json();
  await open(page, session.id);
  await start(page, request, session.id);
  const row = page.locator('.reply-activity[data-status="running"]');
  await event(request, session.id, "waiting");
  await expect(row.locator(".reply-activity-slot")).toContainText("模型接口暂不可用（503），等待自动重试");
  await row.locator("button").click();
  await expect(row.locator("ol")).toContainText("模型接口暂不可用（503）");
  await page.screenshot({ path: testInfo.outputPath("503-waiting.png") });
  await event(request, session.id, "recovered");
  await expect(row.locator(".reply-activity-slot")).toContainText("模型接口已恢复，继续执行");
  await event(request, session.id, "completed");
  await page.evaluate(() => localStorage.setItem("pidone.language", "en"));
  await page.reload();
  await page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("button", { name: "Chat" }).click();
  const done = page.locator('.reply-activity[data-status="completed"]');
  await done.locator("button").click();
  await expect(done.locator("ol")).toContainText("Model API unavailable (503), waiting to retry automatically");
  await expect(done.locator("ol")).toContainText("Model API recovered, continuing execution");
});

test("narrow TaskLead failure remains isolated from Main and can be reopened", async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 740 });
  const main = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "隔离 Main" } })).json();
  const { session } = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
  trackChatTask(session.taskId);
  await open(page, session.id);
  await start(page, request, session.id);
  const row = page.locator('.reply-activity[data-status="running"]');
  await event(request, session.id, "waiting");
  await expect(row.locator(".reply-activity-slot")).toContainText("模型接口暂不可用（503），等待自动重试");
  await event(request, session.id, "recovered");
  await expect(row.locator(".reply-activity-slot")).toContainText("模型接口已恢复，继续执行");
  await event(request, session.id, "start", "read");
  await expect(row).toContainText("正在读取");
  await page.screenshot({ path: testInfo.outputPath("narrow-task.png") });
  await event(request, session.id, "failed");
  const failed = page.locator('.reply-activity[data-status="failed"]');
  await expect(failed).toContainText("回复失败");
  await failed.locator("button").click();
  await expect(failed.locator("ol")).toContainText("正在读取");
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.getByRole("tab", { name: "Main 讨论", exact: true }).click();
  await page.locator(`button[data-session-id="${main.id}"]`).click();
  await expect(page.locator(".reply-activity")).toHaveCount(0);
  await start(page, request, main.id);
  await event(request, main.id, "waiting");
  await expect(page.locator('.reply-activity[data-status="running"]')).toContainText("模型接口暂不可用（503）");
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  const stopped = page.locator('.reply-activity[data-status="paused"]');
  await expect(stopped).toContainText("已停止");
  await expect(stopped.locator(".reply-activity-new")).toHaveCount(0);
  await expect.poll(async () => (await (await request.get(`/__test/activity/${main.id}`)).json()).ready).toBe(false);
  // A late callback from an invalidated reply must not revive its activity.
  expect((await request.post(`/__test/activity/${main.id}`, { data: { kind: "recovered" } })).ok()).toBeTruthy();
  await expect(stopped).not.toContainText("模型接口已恢复");
});
