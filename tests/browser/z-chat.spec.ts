import {
  expect,
  type Page,
  type Locator,
  type APIRequestContext,
} from "@playwright/test";
import { test, expectBrowserZoom } from "./task-detail-zoom.fixture";
import { oldScopeFirstLine, oldScopeNestedHeading, scopeSamples, type ScopeLanguage } from "./scope-review.fixture";
import { more, openMainToolbar } from "./session-toolbar.fixture.js";
import type {
  ChatSession,
  MainSettings,
  Snapshot,
} from "../../src/shared/contracts.js";

const composerAlert = (page: Page) => page.locator(".command-deck > .chat-error").and(page.getByRole("alert"));
const mcpReadAlert = (page: Page) => page.locator(".messages .main-mcp-read-error").and(page.getByRole("alert"));

async function ensureSessions(page: import("@playwright/test").Page) {
  if (!await page.locator(".session-picker").isVisible()) await page.locator(".session-trigger").click();
}

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const file = (name: string, value = "reference text") => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(value),
});
async function openMain(
  page: Page,
  request: APIRequestContext,
  name = "Chat 交互验证",
  preserveStored = false,
) {
  const session = (await (
    await request.post("/api/projects/P-000000000001/sessions", { data: { name } })
  ).json()) as ChatSession;
  await page.addInitScript(
    ({ id, preserveStored }) => {
      if (preserveStored && localStorage.getItem("pidone-ui:P-000000000001")) return;
      localStorage.setItem(
        "pidone-ui:P-000000000001",
        JSON.stringify({
          state: {
            sessionId: id,
            expanded: true,
            height: 520,
            drafts: {},
            offset: { x: 0, y: 0 },
          },
          version: 0,
        }),
      );
    },
    { id: session.id, preserveStored },
  );
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  return session;
}
async function openStoredSession(
  page: Page,
  session: ChatSession,
  height = 520,
) {
  await page.addInitScript(
    ({ id, height }) =>
      localStorage.setItem(
        "pidone-ui:P-000000000001",
        JSON.stringify({
          state: {
            sessionId: id,
            expanded: true,
            height,
            drafts: {},
            offset: { x: 0, y: 0 },
          },
          version: 0,
        }),
      ),
    { id: session.id, height },
  );
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
}
const proposalPendingText = {
  zh: "审阅提案后确认创建任务，确认后会自动安排执行。",
  en: "Review the proposal, then confirm to create the task. It will be scheduled to run automatically.",
} as const;
function proposalReviewMessage(card: Locator) {
  const message = card.locator("xpath=ancestor::*[@data-message-id][1]");
  return { message, text: message.locator(":scope > .markdown") };
}
async function choose(
  page: Page,
  files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0],
) {
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "选择文件", exact: true }).click();
  await (await picker).setFiles(files);
}
const thinkingButton = (page: Page) =>
  page.getByRole("button", { name: /Main 思考强度/ });
const sessionTab = (page: Page, category: "main" | "task") =>
  page.getByRole("tab", {
    name: category === "main" ? "Main 讨论" : "Task 会话",
    exact: true,
  });
async function openSessions(page: Page) {
  await ensureSessions(page);
}
async function selectSession(
  page: Page,
  id: string,
  category?: "main" | "task",
) {
  await openSessions(page);
  if (category) await sessionTab(page, category).click();
  await page.locator(`button[data-session-id="${id}"]`).click();
}

async function expectNoLanding(message: Locator) {
  await expect(message).toHaveCSS("outline-style", "none");
  expect(await message.evaluate(el => [getComputedStyle(el, "::before").content, getComputedStyle(el, "::after").content])).toEqual(["none", "none"]);
}
async function expectLanding(message: Locator) {
  await expect(message).toHaveCSS("outline-width", "2px");
  await expect(message).toHaveCSS("outline-style", "solid");
  await expect(message).toHaveCSS("outline-color", "rgb(86, 122, 155)");
  await expect(message).toHaveCSS("outline-offset", "3px");
  await expect(message).toHaveCSS("border-radius", "12px");
  expect(await message.evaluate(el => [getComputedStyle(el, "::before").content, getComputedStyle(el, "::after").content])).toEqual(["none", "none"]);
}

async function sendQuestion(
  page: Page,
  request: APIRequestContext,
  session: ChatSession,
  prompt = "fixture:question:single",
  previousId?: string,
) {
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill(prompt);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.locator('.question-card[aria-label="待回答的问题"]'),
  ).toBeVisible();
  let pending: string | null = null;
  await expect
    .poll(async () => {
      const snapshot = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot;
      pending =
        snapshot.sessions.find((row) => row.id === session.id)
          ?.pendingQuestionId ?? null;
      return pending && pending !== previousId ? pending : null;
    })
    .not.toBeNull();
  await expect(
    page.locator(`.question-card[data-question-id="${pending}"]`),
  ).toBeVisible();
  return pending!;
}

test("Markdown pipe tables render during streaming and after history reload", async ({ page, request }) => {
  const connected = page.waitForResponse(response => new URL(response.url()).pathname === "/api/projects/P-000000000001/events");
  const session = await openMain(page, request);
  const messages = `/__test/messages/${session.id}`;
  const prose = "输入 A | B";
  const example = "| A | B |\n| - | - |";
  const intro = `${prose}\n\n\`\`\`md\n${example}\n\`\`\`\n\n| 项目 | 状态 |`;
  const divider = "\n| --- | --- |";
  const rows = "\n| 构建 | 通过 |\n| A \\| B | `完成` |";
  await request.post(messages, { data: { type: "normal", content: "准备读取表格" } });
  await connected;
  const stream = page.locator(".message.streaming");
  const delta = (text: string) => request.post(`${messages}/delta`, { data: { text } });
  await delta(intro);
  await expect(stream).toContainText("| 项目 | 状态 |");
  await expect(stream.getByRole("table")).toHaveCount(0);
  await delta(divider);
  await expect(stream.getByRole("columnheader")).toHaveText(["项目", "状态"]);
  await delta(rows);
  const cells = ["构建", "通过", "A | B", "完成"];
  await expect(stream.getByRole("cell")).toHaveText(cells);
  await request.post(messages, { data: { type: "normal", content: intro + divider + rows, finishStream: true } });
  await expect(stream).toHaveCount(0);
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  const saved = page.locator(".message.assistant").filter({ hasText: prose });
  await expect(saved.getByRole("table")).toHaveCount(1);
  await expect(saved.getByRole("columnheader")).toHaveText(["项目", "状态"]);
  await expect(saved.getByRole("cell")).toHaveText(cells);
  await expect(saved.locator("pre code")).toHaveText(example);
  await expect(saved.getByText(prose, { exact: true })).toBeVisible();
});

test("a wide Markdown pipe table scrolls inside a narrow chat message", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await openMain(page, request);
  const headers = Array.from({ length: 24 }, (_, i) => `列${i + 1}`);
  const content = [headers.join(" | "), headers.map(() => "---").join(" | ")].join("\n");
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill(content);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const message = page.locator(".message.user");
  await expect(message.getByRole("columnheader")).toHaveText(headers);
  const lastColumn = message.getByRole("columnheader", { name: "列24", exact: true });
  await lastColumn.scrollIntoViewIfNeeded();
  await expect(lastColumn).toBeInViewport();
  expect(await message.locator(".markdown-table-scroll").evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.locator(".messages").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await input.fill("继续讨论");
  await expect(page.getByRole("button", { name: "发送消息", exact: true })).toBeInViewport();
});

for (const width of [1440, 390]) test(`scope landing visual evidence ${width}px`, async ({ page, request }, info) => {
  await page.setViewportSize({ width, height: 900 });
  const session = await openMain(page, request, `落点视觉 ${width}`);
  if (width === 1440) {
    await page.getByRole("button", { name: "与任务看板并排" }).click();
    await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  } else {
    await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toHaveCount(0);
  }
  const text = await (await request.post(`/__test/messages/${session.id}`, { data: { type: "attention", content: "受控通知文本落点" } })).json();
  const textLanding = page.locator(`[data-message-id="${text.id}"]`);
  await expect(textLanding).toBeVisible();
  await expectNoLanding(textLanding);
  await page.locator(".message-trigger").click();
  await expectNoLanding(textLanding);
  await page.keyboard.press("Escape");
  await textLanding.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath(`text-${width}-rest.png`) });
  const textBackground = await textLanding.evaluate(el => getComputedStyle(el).backgroundColor);
  await textLanding.click();
  await expectNoLanding(textLanding);
  await expect(textLanding).toHaveCSS("background-color", textBackground);
  await page.locator(".message-trigger").click();
  await page.locator("#message-center-panel button").filter({ hasText: "受控通知文本落点" }).first().click();
  await expect(textLanding).toBeFocused();
  await expectLanding(textLanding);
  await expect(textLanding).toHaveCSS("background-color", textBackground);
  expect(await page.locator(".messages").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.screenshot({ path: info.outputPath(`text-${width}-focus.png`) });
  await page.keyboard.press("Tab");
  await expect(textLanding).not.toBeFocused();
  await expect(textLanding).not.toHaveAttribute("data-landing");
  await textLanding.click();
  await expect(textLanding).not.toHaveAttribute("data-landing");
  await page.locator(".message-trigger").click();
  await page.locator("#message-center-panel button").filter({ hasText: "受控通知文本落点" }).first().click();
  await expect(textLanding).toHaveAttribute("data-landing", "true");
  await page.getByRole("textbox", { name: "输入消息" }).click();
  await expect(textLanding).not.toHaveAttribute("data-landing");
  await page.screenshot({ path: info.outputPath(`text-${width}-tab.png`) });
  const composer = page.getByRole("textbox", { name: "输入消息" });
  await composer.fill("fixture:scoped-proposal:long");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const userMessage = page.locator('.message.user').filter({ hasText: 'fixture:scoped-proposal:long' });
  await userMessage.click();
  await expectNoLanding(userMessage);
  await expect(userMessage).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  for (const message of [userMessage, textLanding]) {
    await message.scrollIntoViewIfNeeded();
    const textNode = message.locator(".markdown p").first();
    const box = (await textNode.boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + Math.min(box.width - 2, 100), box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
    expect(selected.length).toBeGreaterThan(0);
    await page.keyboard.press("ControlOrMeta+c");
    await composer.fill("");
    await composer.focus();
    await page.keyboard.press("ControlOrMeta+v");
    await expect(composer).toHaveText(selected);
    await composer.fill("");
    await expectNoLanding(message);
  }
  const button = page.getByRole("button", { name: "按此范围拟提案" });
  await expect(button).toBeVisible();
  const landing = button.locator("xpath=ancestor::*[@data-message-id][1]");
  await landing.scrollIntoViewIfNeeded();
  await composer.focus();
  const before = await landing.boundingBox();
  expect(before!.height).toBeGreaterThan(350);
  const scrollBefore = await page.locator(".messages").evaluate(el => el.scrollTop);
  const baselineOverflow = await page.locator(".messages").evaluate(el => el.scrollWidth - el.clientWidth);
  expect(baselineOverflow).toBe(0);
  await page.screenshot({ path: info.outputPath(`scope-${width}-rest.png`) });
  await page.locator(".message-trigger").click();
  await page.locator("#message-center-panel button").filter({ hasText: "为既有工作台审阅计划" }).first().click();
  await expect(landing).toBeFocused();
  const after = await landing.boundingBox();
  expect(after?.width).toBe(before?.width);
  expect(after?.height).toBe(before?.height);
  expect(after?.x).toBe(before?.x);
  const scrollAfter = await page.locator(".messages").evaluate(el => el.scrollTop);
  expect(after!.y + scrollAfter).toBeCloseTo(before!.y + scrollBefore, 0);
  await expect(page.locator('.message[data-landing]')).toHaveCount(1);
  await expectLanding(landing);
  const motion = await landing.evaluate(el => ({ transition: getComputedStyle(el).transitionDuration, animation: getComputedStyle(el).animationName }));
  expect(motion.transition).toBe("0s");
  expect(motion.animation).toBe("none");
  await expect(landing.locator(".question-card")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  expect(await page.locator(".messages").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(baselineOverflow);
  await page.screenshot({ path: info.outputPath(`scope-${width}-focus.png`) });
  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS("outline-style", "solid");
  await expect(landing).not.toHaveAttribute("data-landing");
  await page.screenshot({ path: info.outputPath(`scope-${width}-tab.png`) });
  await page.emulateMedia({ forcedColors: "active" });
  await page.locator(".message-trigger").click();
  await page.locator("#message-center-panel button").filter({ hasText: "为既有工作台审阅计划" }).first().click();
  await expect(landing).toBeFocused();
  const outline = await landing.evaluate(el => ({ color: getComputedStyle(el).outlineColor, width: getComputedStyle(el).outlineWidth }));
  expect(outline.color).not.toBe("rgba(0, 0, 0, 0)");
  expect(parseFloat(outline.width)).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath(`scope-${width}-forced.png`) });
  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  const buttonOutline = await button.evaluate(el => ({ color: getComputedStyle(el).outlineColor, width: getComputedStyle(el).outlineWidth, style: getComputedStyle(el).outlineStyle }));
  expect(buttonOutline.style).not.toBe("none");
  expect(buttonOutline.color).not.toBe("rgba(0, 0, 0, 0)");
  expect(parseFloat(buttonOutline.width)).toBeGreaterThan(0);
});

test("message center returns to pending cards across sessions and retains history after reload", async ({ page, request }) => {
  const first = await openMain(page, request, "消息中心第一会话");
  const firstId = await sendQuestion(page, request, first);
  await page.getByRole("textbox", { name: "输入消息" }).fill("第一会话未发送草稿");
  await choose(page, file("消息附件.txt"));
  await expect(page.getByText("消息附件.txt")).toBeVisible();
  const second = (await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "消息中心第二会话" } })).json()) as ChatSession;
  await selectSession(page, second.id, "main");
  const secondId = await sendQuestion(page, request, second, "fixture:question:confirm");
  await expectNoLanding(page.locator(`.question-card[data-question-id="${secondId}"]`).locator("xpath=ancestor::*[@data-message-id][1]"));
  await selectSession(page, first.id, "main");
  await expectNoLanding(page.locator(`.question-card[data-question-id="${firstId}"]`).locator("xpath=ancestor::*[@data-message-id][1]"));
  await selectSession(page, second.id, "main");
  const bell = page.locator(".message-trigger");
  await expect(bell.locator(".message-dot")).toHaveCount(1);
  await bell.click();
  const panel = page.locator("#message-center-panel");
  await expect(panel.getByText("这轮先完善哪一块")).toBeVisible();
  await expect(panel.getByText("是否创建这个任务？")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bell.locator(".message-dot")).toHaveCount(1);
  await bell.click();
  await panel.getByRole("button").filter({ hasText: "这轮先完善哪一块" }).click();
  const firstCard = page.locator(`.question-card[data-question-id="${firstId}"]`);
  await expect(firstCard).toBeVisible();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveText("第一会话未发送草稿");
  await expect(page.getByText("消息附件.txt")).toBeVisible();
  const landing = firstCard.locator("xpath=ancestor::*[@data-message-id][1]");
  await expect(landing).toBeFocused();
  await expectLanding(landing);
  await expect(firstCard).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.keyboard.press("Tab");
  await expect(landing).not.toBeFocused();
  await expect(landing).not.toHaveAttribute("data-landing");
  await expect(bell.locator(".message-dot")).toHaveCount(1);
  await firstCard.getByText("先统一任务确认样式", { exact: true }).click();
  await firstCard.getByRole("button", { name: "确认发送" }).click();
  await expect(firstCard).toHaveClass(/answered/);
  await expect(bell.locator(".message-dot")).toHaveCount(1);
  await bell.click();
  await panel.getByRole("button").filter({ hasText: "是否创建这个任务？" }).click();
  const secondCard = page.locator(`.question-card[data-question-id="${secondId}"]`);
  await expect(secondCard).toBeVisible();
  await expect(secondCard.locator("xpath=ancestor::*[@data-message-id][1]")).toBeFocused();
  await secondCard.getByRole("button", { name: "暂不创建", exact: true }).click();
  await expect(secondCard).toHaveClass(/answered/);
  // Other tests share the server; only assert the two created entries are no longer pending.
  await bell.click();
  await expect(panel.locator(".message-group").first().getByText("这轮先完善哪一块")).toHaveCount(0);
  await expect(panel.locator(".message-group").first().getByText("是否创建这个任务？")).toHaveCount(0);
  await page.reload();
  await bell.click();
  await expect(panel.getByText("这轮先完善哪一块")).toBeVisible();
  await panel.getByRole("button").filter({ hasText: "这轮先完善哪一块" }).click();
  await expect(firstCard).toHaveClass(/answered/);
  await expect(firstCard.getByRole("button")).toHaveCount(0);
});

test("mark read across Main sessions preserves cards and survives reload and reconnect", async ({ page, request }) => {
  expect((await request.post("/__test/clear-main-actions")).ok()).toBe(true);
  const first = await openMain(page, request, "已读第一会话", true);
  const firstId = await sendQuestion(page, request, first);
  await page.getByRole("textbox", { name: "输入消息" }).fill("已读前的草稿");
  const second = (await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "已读第二会话" } })).json()) as ChatSession;
  await selectSession(page, second.id, "main");
  const secondId = await sendQuestion(page, request, second, "fixture:question:confirm");
  const bell = page.locator(".message-trigger"), panel = page.locator("#message-center-panel");
  await expect(bell.locator(".message-dot")).toHaveCount(1);
  await bell.click();
  const firstRow = panel.locator(".message-group").first().getByRole("button").filter({ hasText: "这轮先完善哪一块" });
  const secondRow = panel.locator(".message-group").first().getByRole("button").filter({ hasText: "是否创建这个任务？" });
  await expect(firstRow).toHaveAttribute("data-unread", "true");
  await expect(secondRow).toHaveAttribute("data-unread", "true");
  await page.keyboard.press("Escape");
  await expect(bell.locator(".message-dot")).toHaveCount(1);
  await bell.click();
  await expect(firstRow).toHaveAttribute("data-unread", "true");
  await firstRow.click();
  const firstCard = page.locator(`.question-card[data-question-id="${firstId}"]`);
  await expect(firstCard.locator("xpath=ancestor::*[@data-message-id][1]")).toBeFocused();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveText("已读前的草稿");
  await expect(bell.locator(".message-dot")).toHaveCount(1);
  await bell.click();
  await expect(firstRow).toHaveAttribute("data-unread", "true");
  await panel.getByRole("button", { name: "全部标为已读" }).click();
  await expect(bell.locator(".message-dot")).toHaveCount(0);
  await expect(firstRow).not.toHaveAttribute("data-unread");
  await expect(secondRow).not.toHaveAttribute("data-unread");
  await expect(firstRow).toHaveAccessibleName(/待处理.*已读/);
  const connected = page.waitForResponse(response => new URL(response.url()).pathname === "/api/projects/P-000000000001/events" && response.status() === 200);
  await page.reload();
  await connected;
  await expect(bell.locator(".message-dot")).toHaveCount(0);
  await bell.click();
  await expect(firstRow).not.toHaveAttribute("data-unread");
  await expect(secondRow).not.toHaveAttribute("data-unread");
  await request.post("/__test/evolution/connection", { data: { blocked: true } });
  const reconnected = page.waitForResponse(response => new URL(response.url()).pathname === "/api/projects/P-000000000001/events" && response.status() === 200, { timeout: 30000 });
  await request.post("/__test/evolution/connection", { data: { blocked: false } });
  await reconnected;
  await expect(bell.locator(".message-dot")).toHaveCount(0);
  await expect(firstRow).not.toHaveAttribute("data-unread");
  await expect(secondRow).not.toHaveAttribute("data-unread");
  await request.post(`/__test/messages/${first.id}`, { data: { type: "attention", content: "受控纯提醒" } });
  await request.post(`/__test/messages/${first.id}`, { data: { type: "completion", content: "受控交付记录" } });
  const attention = panel.getByRole("button").filter({ hasText: "受控纯提醒" });
  const completion = panel.getByRole("button").filter({ hasText: "受控交付记录" });
  await expect(attention).toBeVisible();
  await expect(completion).toBeVisible();
  await expect(attention).not.toHaveAttribute("data-unread");
  await expect(completion).not.toHaveAttribute("data-unread");
  await expect(attention).not.toHaveAccessibleName(/未读/);
  await expect(completion).not.toHaveAccessibleName(/未读/);
  await expect(bell.locator(".message-dot")).toHaveCount(0);
  await secondRow.click();
  const secondCard = page.locator(`.question-card[data-question-id="${secondId}"]`);
  await expect(secondCard.locator("xpath=ancestor::*[@data-message-id][1]")).toBeFocused();
  await expect(secondCard.getByRole("button", { name: "暂不创建", exact: true })).toBeEnabled();
  await selectSession(page, first.id, "main");
  await expect(firstCard.getByRole("button", { name: "确认发送" })).toBeVisible();
  await firstCard.getByText("先统一任务确认样式", { exact: true }).click();
  await firstCard.getByRole("button", { name: "确认发送" }).click();
  await expect(firstCard).toHaveClass(/answered/);
  await sendQuestion(page, request, first, "fixture:question:single", firstId);
  await expect(bell.locator(".message-dot")).toHaveCount(1);
  await bell.click();
  await expect(firstRow).toHaveAttribute("data-unread", "true");
  await expect(firstRow).toHaveAccessibleName(/待处理.*未读/);
  await expect(secondRow).not.toHaveAttribute("data-unread");
  await expect(secondRow).toHaveAccessibleName(/待处理.*已读/);
  await secondRow.click();
  await expect(secondCard.locator("xpath=ancestor::*[@data-message-id][1]")).toBeFocused();
  await secondCard.getByRole("button", { name: "暂不创建", exact: true }).click();
  await expect(secondCard).toHaveClass(/answered/);
});

test("message navigation preserves the visible split and its width", async ({ page, request }) => {
  const session = await openMain(page, request, "并排定位会话");
  const id = await sendQuestion(page, request, session);
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await separator.focus();
  await page.keyboard.press("ArrowRight");
  const width = await separator.getAttribute("aria-valuenow");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await rail.getByRole("button", { name: "项目文件" }).click();
  await page.locator(".message-trigger").click();
  await page.locator("#message-center-panel").getByRole("button").filter({ hasText: "这轮先完善哪一块" }).first().click();
  const card = page.locator(`.question-card[data-question-id="${id}"]`);
  await expect(card.locator("xpath=ancestor::*[@data-message-id][1]")).toBeFocused();
  await expect(rail.getByRole("button", { name: "项目文件" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".project-files")).toBeVisible();
  await expect(separator).toHaveAttribute("aria-valuenow", width!);
  await card.getByText("先统一任务确认样式", { exact: true }).click();
  await card.getByRole("button", { name: "确认发送" }).click();
  await expect(card).toHaveClass(/answered/);
  await expect(separator).toHaveAttribute("aria-valuenow", width!);
});

test("last pending action extinguishes the message dot", async ({ page, request }) => {
  expect((await request.post("/__test/clear-main-actions")).ok()).toBe(true);
  const session = await openMain(page, request, "最后待处理会话");
  const bell = page.locator(".message-trigger");
  await expect(bell.locator(".message-dot")).toHaveCount(0);
  const id = await sendQuestion(page, request, session);
  await expect(bell.locator(".message-dot")).toHaveCount(1);
  const card = page.locator(`.question-card[data-question-id="${id}"]`);
  await card.getByText("先统一任务确认样式", { exact: true }).click();
  await card.getByRole("button", { name: "确认发送" }).click();
  await expect(card).toHaveClass(/answered/);
  await expect(bell.locator(".message-dot")).toHaveCount(0);
});

test("new pending card does not open hidden Chat", async ({ page, request }) => {
  const session = await openMain(page, request, "隐藏聊天会话");
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  await page.route(`**/api/projects/P-000000000001/sessions/${session.id}/messages`, async route => {
    if (route.request().method() !== "POST") return route.continue();
    entered(); await gate; await route.continue();
  });
  await page.getByRole("textbox", { name: "输入消息" }).fill("fixture:question:single");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await started;
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await rail.getByRole("button", { name: "任务看板" }).click();
  release();
  await expect.poll(async () => ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot).sessions.find(row => row.id === session.id)?.pendingQuestionId).toBeTruthy();
  await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#message-center-panel")).toHaveCount(0);
  await rail.getByRole("button", { name: "Chat" }).click();
  const card = page.locator('.question-card').last();
  await expect(card).toBeVisible();
  await card.getByText("先统一任务确认样式", { exact: true }).click();
  await card.getByRole("button", { name: "确认发送" }).click();
  await expect(card).toHaveClass(/answered/);
});

test("superseded slow navigation cannot steal focus and live messages do not scroll away", async ({ page, request }) => {
  const first = await openMain(page, request, "慢定位第一会话");
  const firstId = await sendQuestion(page, request, first);
  const second = (await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "慢定位第二会话" } })).json()) as ChatSession;
  await selectSession(page, second.id, "main");
  const secondId = await sendQuestion(page, request, second, "fixture:question:confirm");
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
  await page.route(`**/api/projects/P-000000000001/sessions/${first.id}/messages`, async route => { entered(); await gate; await route.continue(); });
  const bell = page.locator(".message-trigger"), panel = page.locator("#message-center-panel");
  await bell.click();
  await panel.locator(".message-group").first().getByRole("button").filter({ hasText: "这轮先完善哪一块" }).first().click();
  await enteredPromise;
  await panel.locator(".message-group").first().getByRole("button").filter({ hasText: "是否创建这个任务？" }).first().click();
  const card = page.locator(`.question-card[data-question-id="${secondId}"]`);
  const target = card.locator("xpath=ancestor::*[@data-message-id][1]");
  await expect(target).toBeFocused();
  release();
  await expect(page.locator(`.question-card[data-question-id="${firstId}"]`)).toHaveCount(0);
  await request.post(`/__test/messages/${second.id}`, { data: { type: "normal", content: "定位后的实时追加" } });
  await expect(page.getByText("定位后的实时追加")).toBeAttached();
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
});

test("a single question selects without sending, submits once and stays answered after reload", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const answers: string[] = [];
  page.on("request", (event) => {
    if (event.method() === "POST" && event.url().includes("/answers"))
      answers.push(event.url());
  });
  const questionId = await sendQuestion(page, request, session);
  const card = page.locator(`.question-card[data-question-id="${questionId}"]`);
  const radios = card.getByRole("radio");
  await expect(radios).toHaveCount(2);
  await expect(radios.nth(0)).not.toBeChecked();
  await expect(card.getByText("推荐", { exact: true })).toBeVisible();
  const before = await page.locator(".message.user").count();
  await card.getByText("先统一任务确认样式", { exact: true }).click();
  await expect(radios.nth(1)).toBeChecked();
  await expect(page.locator(".message.user")).toHaveCount(before);
  expect(answers).toHaveLength(0);
  await card.getByRole("button", { name: "确认发送", exact: true }).click();
  await expect(page.locator(".message.user").last()).toContainText(
    "先统一任务确认样式",
  );
  await expect(card).toHaveClass(/answered/);
  await expect(card.getByRole("button")).toHaveCount(0);
  await expect(card.locator(".choice")).toHaveCount(0);
  expect(answers).toHaveLength(1);
  await expect(
    page.locator(".message.user .reply-reference").last(),
  ).toContainText("这轮先完善哪一块");
  await page.reload();
  const restored = page.locator(
    `.question-card[data-question-id="${questionId}"]`,
  );
  await expect(restored).toHaveClass(/answered/);
  await expect(restored.locator(".choice")).toHaveCount(0);
  await expect(
    page.locator(".message.user", { hasText: "先统一任务确认样式" }),
  ).toHaveCount(1);
});

test("question drafts survive session switching and an unclear result is never replayed", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const questionId = await sendQuestion(page, request, session, "fixture:question:text");
  const card = page.locator(`.question-card[data-question-id="${questionId}"]`);
  const answer = card.getByRole("textbox", { name: "你的回答" });
  await answer.fill("第一行\n第二行");
  await answer.press("Enter");
  await expect(page.locator(".message.user")).toHaveCount(1);
  await ensureSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent", "");
  await selectSession(page, session.id, "main");
  await expect(
    page.locator(`.question-card[data-question-id="${questionId}"]`).getByRole(
      "textbox",
      { name: "你的回答" },
    ),
  ).toHaveValue("第一行\n第二行\n");
  let attempts = 0;
  await page.route(/\/answers$/, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    return route.abort("failed");
  });
  await page
    .locator(`.question-card[data-question-id="${questionId}"]`)
    .getByRole("button", { name: "确认发送", exact: true })
    .click();
  await expect(composerAlert(page)).toContainText("发送状态未确认");
  await expect(
    page.locator(`.question-card[data-question-id="${questionId}"]`).getByRole(
      "textbox",
      { name: "你的回答" },
    ),
  ).toHaveValue("第一行\n第二行\n");
  expect(attempts).toBe(1);
  await page.unroute(/\/answers$/);
  await page
    .locator(`.question-card[data-question-id="${questionId}"]`)
    .getByRole("button", { name: "确认发送", exact: true })
    .click();
  await expect(
    page.locator(`.question-card[data-question-id="${questionId}"]`),
  ).toHaveClass(/answered/);
  await expect(page.locator(".message.user").last()).toContainText("第一行");
});

test("question submission locks repeated clicks while one answer is in flight", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const questionId = await sendQuestion(page, request, session);
  const card = page.locator(`.question-card[data-question-id="${questionId}"]`);
  await card.getByRole("radio", { name: /先打通提问与回复/ }).check();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  await page.route(/\/answers$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    await gate;
    return route.continue();
  });
  const button = card.getByRole("button", { name: "确认发送", exact: true });
  await button.dblclick();
  await expect(button).toBeDisabled();
  release();
  await expect(card).toHaveClass(/answered/);
  expect(attempts).toBe(1);
  await expect(
    page.locator(".message.user", { hasText: "先打通提问与回复" }),
  ).toHaveCount(1);
});

test("a multi question toggles checkboxes and submits selected labels with a supplement", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const questionId = await sendQuestion(page, request, session, "fixture:question:multi");
  const card = page.locator(`.question-card[data-question-id="${questionId}"]`);
  const boxes = card.getByRole("checkbox");
  await expect(boxes).toHaveCount(2);
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await expect(boxes.nth(0)).toBeChecked();
  await boxes.nth(1).uncheck();
  await expect(card.locator(".selection-hint")).toContainText("已选 1 项");
  await card
    .getByRole("textbox", { name: "补充说明或文字回答" })
    .fill("还要保留键盘操作");
  await card.getByRole("button", { name: "确认发送", exact: true }).click();
  const answer = page.locator(".message.user").last();
  await expect(answer).toContainText("先打通提问与回复");
  await expect(answer).toContainText("补充：还要保留键盘操作");
  await expect(card).toHaveClass(/answered/);
});

test("a new question replaces the previous pending card and the old one cannot submit", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const first = await sendQuestion(page, request, session);
  const second = await sendQuestion(page, request, session, "fixture:question:text", first);
  expect(second).not.toBe(first);
  const firstCard = page.locator(`.question-card[data-question-id="${first}"]`);
  await expect(firstCard).toHaveClass(/inactive/);
  await expect(firstCard).toContainText("问题已更新，不能再提交");
  await expect(firstCard.locator("textarea")).toHaveCount(0);
  const secondCard = page.locator(`.question-card[data-question-id="${second}"]`);
  await expect(secondCard.getByRole("textbox", { name: "你的回答" })).toBeVisible();
  const rejected = await request.post(`/api/projects/P-000000000001/sessions/${session.id}/answers`, {
    data: { questionId: first, text: "回答旧问题" },
  });
  expect(rejected.status()).toBe(409);
});

test("confirm and action questions submit their named button directly without creating a Task", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const before = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()).tasks.length;
  const confirmId = await sendQuestion(page, request, session, "fixture:question:confirm");
  const confirmCard = page.locator(
    `.question-card[data-question-id="${confirmId}"]`,
  );
  await confirmCard.getByRole("button", { name: "确认并创建", exact: true }).click();
  await expect(confirmCard).toHaveClass(/answered/);
  await expect(page.locator(".message.user").last()).toContainText("确认并创建");
  expect((await (await request.get("/api/projects/P-000000000001/snapshot")).json()).tasks.length).toBe(
    before,
  );
  const actionId = await sendQuestion(page, request, session, "fixture:question:action");
  const actionCard = page.locator(
    `.question-card[data-question-id="${actionId}"]`,
  );
  await actionCard.getByRole("button", { name: "重试预览", exact: true }).click();
  await expect(actionCard).toHaveClass(/answered/);
  await expect(page.locator(".message.user").last()).toContainText("重试预览");
  expect((await (await request.get("/api/projects/P-000000000001/snapshot")).json()).tasks.length).toBe(
    before,
  );
});

test("pending proposal stays on the board until Chat is selected", async ({ page, request }) => {
  const snapshot = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot;
  const session = snapshot.sessions.find((row) => row.target === "main")!;
  await openStoredSession(page, session);
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板" }).click();
  const proposal = await (await request.post("/__test/proposal", { data: {} })).json();
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  await rail.getByRole("button", { name: "Chat" }).click();
  await expect(page.locator(`[data-proposal-id="${proposal.id}"]`)).toBeVisible();
});

test("a new goal preserves the narrow view and split when space returns", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const snapshot = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot;
  const session = snapshot.sessions.find((row) => row.target === "main")!;
  await openStoredSession(page, session);
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  const files = rail.getByRole("button", { name: "项目文件" });
  await files.click();
  const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await expect(separator).toBeVisible();
  const width = await separator.getAttribute("aria-valuenow");

  await page.setViewportSize({ width: 360, height: 720 });
  await expect(separator).toHaveCount(0);
  await expect(files).toHaveAttribute("aria-current", "page");
  const proposal = await (await request.post("/__test/proposal", { data: {} })).json();
  const card = page.locator(`[data-proposal-id="${proposal.id}"]`);
  await expect(files).toHaveAttribute("aria-current", "page");
  await expect(card).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(separator).toBeVisible();
  await expect(separator).toHaveAttribute("aria-valuenow", width!);
  await expect(files).toHaveAttribute("aria-current", "page");
  await expect(card).toBeVisible();
  await page.setViewportSize({ width: 360, height: 720 });
  await expect(separator).toHaveCount(0);
  await expect(files).toHaveAttribute("aria-current", "page");
  await expect(card).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

for (const action of ["创建并执行", "返回聊天"] as const) {
  test(`goal ${action} preserves the visible split`, async ({ page, request }) => {
    await openMain(page, request);
    await page.getByRole("button", { name: "与任务看板并排" }).click();
    const rail = page.getByRole("navigation", { name: "工作区导航" });
    await rail.getByRole("button", { name: "项目文件" }).click();
    const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
    await separator.focus();
    await page.keyboard.press("ArrowRight");
    const width = await separator.getAttribute("aria-valuenow");
    await page.getByRole("textbox", { name: "输入消息" }).fill("讨论确认流程");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    const card = page.locator(".question-card.goal-question").last();
    await expect(rail.getByRole("button", { name: "项目文件" })).toHaveAttribute("aria-current", "page");
    await expect(separator).toHaveAttribute("aria-valuenow", width!);
    await card.getByRole("button", { name: "查看提案", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "工作台验收任务" });
    await expect(dialog.getByRole("button", { name: action, exact: true })).toBeEnabled();
    await dialog.getByRole("button", { name: action, exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(rail.getByRole("button", { name: "项目文件" })).toHaveAttribute("aria-current", "page");
    await expect(separator).toHaveAttribute("aria-valuenow", width!);
  });
}

test("a rejected goal confirmation stays dialogue and invalidates the old card", async ({
  page,
  request,
}) => {
  await openMain(page, request);
  const before = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()).tasks.length;
  await page.getByRole("textbox", { name: "输入消息" }).fill("讨论确认流程");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const card = page.locator(".question-card.goal-question").last();
  await expect(
    card.getByRole("button", { name: "查看提案", exact: true }),
  ).toBeEnabled();
  const proposalId = await card.getAttribute("data-proposal-id");
  expect(proposalId).toBeTruthy();
  const pending = proposalReviewMessage(
    page.locator(`.question-card.goal-question[data-proposal-id="${proposalId}"]`),
  );
  await expect(pending.text).toHaveText(proposalPendingText.zh);
  await page.getByRole("textbox", { name: "输入消息" }).fill("暂不创建");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message.user").last()).toContainText(
    "暂不创建任务：工作台验收任务",
  );
  await expect(card.locator(".selection-hint")).toContainText("仅供回看");
  await expect(pending.text).toHaveCount(0);
  await expect(pending.message).not.toContainText(proposalPendingText.zh);
  await card.getByRole("button", { name: "查看提案", exact: true }).click();
  const history = page.getByRole("dialog", { name: "工作台验收任务" });
  await expect(history.getByText("历史提案 · 仅供回看")).toBeVisible();
  await expect(history.locator(".proposal-footer")).toHaveCount(0);
  await history.getByRole("navigation").getByRole("button", { name: "proposal.md" }).click();
  await expect(history.getByText("历史提案 · 仅供回看")).toBeVisible();
  await expect(history.getByRole("button", { name: "创建并执行", exact: true })).toHaveCount(0);
  expect((await (await request.get("/api/projects/P-000000000001/snapshot")).json()).tasks.length).toBe(
    before,
  );
});

test("question controls keep keyboard names and avoid horizontal overflow in docked and 360px layouts", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const session = await openMain(page, request);
  const questionId = await sendQuestion(page, request, session);
  const card = page.locator(`.question-card[data-question-id="${questionId}"]`);
  await expect(
    card.getByRole("radio", { name: /先打通提问与回复/ }),
  ).toBeVisible();
  await expect(card.getByRole("textbox", { name: "补充说明或文字回答" })).toBeVisible();
  await expect(card.getByRole("button", { name: "确认发送", exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板" }).click();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(card).toBeVisible();
  expect(
    await page.locator(".command-deck").evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await card.getByRole("radio", { name: /先统一任务确认样式/ }).focus();
  await page.keyboard.press("Space");
  await expect(
    card.getByRole("radio", { name: /先统一任务确认样式/ }),
  ).toBeChecked();
});

test("bare confirmation remains dialogue instead of calling the execution confirmation endpoint", async ({ page, request }) => {
  const session = await openMain(page, request);
  const before = await (await request.get("/api/projects/P-000000000001/snapshot")).json();
  const confirmations: string[] = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith(`/api/projects/P-000000000001/sessions/${session.id}/confirm`)) confirmations.push(r.url()); });
  await page.getByRole("textbox", { name: "输入消息" }).fill("讨论确认流程");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("button", { name: "查看提案", exact: true }).last()).toBeVisible();
  await page.getByRole("textbox", { name: "输入消息" }).fill("确认");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message.user").last()).toContainText("确认");
  await expect.poll(async () => (await (await request.get(`/api/projects/P-000000000001/sessions/${session.id}/messages`)).json()).filter((m: { role: string }) => m.role === "assistant").length).toBeGreaterThan(1);
  expect(confirmations).toEqual([]);
  const after = await (await request.get("/api/projects/P-000000000001/snapshot")).json();
  expect(after.tasks.length).toBe(before.tasks.length);
});

test("reviews scope and the actual change artifacts before starting a new task", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const session = await openMain(page, request);
  const composer = page.getByRole("textbox", { name: "输入消息" });
  await composer.fill("fixture:scoped-proposal");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const scope = page.getByRole("button", { name: "按此范围拟提案", exact: true });
  await expect(scope).toBeVisible();
  await expect(page.getByRole("button", { name: "查看提案" })).toHaveCount(0);
  await scope.click();
  const open = page.getByRole("button", { name: "查看提案", exact: true });
  await expect(open).toBeVisible();
  const reviewCard = page.locator(".question-card.goal-question").last();
  const proposalId = await reviewCard.getAttribute("data-proposal-id");
  expect(proposalId).toBeTruthy();
  const card = page.locator(`.question-card.goal-question[data-proposal-id="${proposalId}"]`);
  const pending = proposalReviewMessage(card);
  await expect(pending.text).toHaveText(proposalPendingText.zh);
  expect(((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot).tasks
    .some(task => task.originMainSessionId === session.id)).toBe(false);
  await composer.fill("继续讨论的草稿");
  await page.locator(".message-trigger").click();
  const messagePanel = page.locator("#message-center-panel");
  await messagePanel.locator(".message-entry[data-unread=true]").filter({ hasText: "已评审的计划" }).click();
  await expect(open.locator("xpath=ancestor::*[@data-message-id][1]")).toBeFocused();
  await open.click();
  const dialog = page.getByRole("dialog", { name: "已评审的计划" });
  const directory = dialog.getByRole("navigation", { name: "Change 文件目录" });
  const body = dialog.locator("[data-change-reader-body]");
  await expect(body).toContainText("核对已审计划的真实清单");
  await dialog.locator("[data-change-directory-toggle]").click();
  await expect(body).toBeHidden();
  await expect(directory.getByRole("button", { name: "tasks.md" })).toHaveAttribute("aria-current", "true");
  await expect(directory.getByText("原型", { exact: true })).toHaveCount(0);
  await directory.getByRole("button", { name: "proposal.md" }).focus();
  await page.keyboard.press("Enter");
  await expect(body).toContainText("Exercise the confirmed workflow.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await dialog.getByRole("button", { name: "返回聊天" }).click();
  await expect(open).toBeFocused();
  await expect(composer).toHaveText("继续讨论的草稿");
  await open.click();
  await dialog.getByRole("button", { name: "创建并执行", exact: true }).click();
  await expect.poll(async () => {
    const data = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot;
    const task = data.tasks.find(row => row.originMainSessionId === session.id);
    if (!task) return [];
    return (await (await request.get("/api/projects/P-000000000001/tasks/" + task.id)).json()).todos
      .map((todo: { text: string }) => todo.text);
  }).toEqual(["核对已审计划的真实清单", "已完成的准备"]);
  await expect(pending.text).toHaveCount(0);
  await expect(pending.message).not.toContainText(proposalPendingText.zh);
  await expect(card.locator(".selection-hint")).toHaveText("仅供回看");
});

const scopeLabels = {
  zh: { submit: "按此范围拟提案", expand: "展开完整范围", collapse: "收起范围", pending: "待确认", confirmed: "已确认", updated: "已更新", input: "输入消息", send: "发送消息", proposal: "查看提案", split: "与任务看板并排", hint: "不会创建任务" },
  en: { submit: "Draft proposal for this scope", expand: "Expand full scope", collapse: "Collapse scope", pending: "Awaiting confirmation", confirmed: "Confirmed", updated: "Superseded", input: "Enter message", send: "Send message", proposal: "View proposal", split: "Split with task board", hint: "not create a task" },
};

const scopeCard = (page: Page) => page.locator("article.scope-review");
const messageRow = (card: Locator) => card.locator("xpath=ancestor::*[@data-message-id][1]");

async function sendScopePrompt(page: Page, language: ScopeLanguage, variant: string, uiLanguage = language) {
  const labels = scopeLabels[uiLanguage];
  const composer = page.getByRole("textbox", { name: labels.input });
  await composer.fill(`fixture:scope-review:${language}:${variant}`);
  await page.getByRole("button", { name: labels.send, exact: true }).click();
}

async function expectScopeTip(page: Page, label: string) {
  const tip = page.locator(".scope-action-tip").filter({ hasText: label });
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(label);
  await expect(tip).toBeInViewport({ ratio: 1 });
  expect(await tip.evaluate(el => {
    // Hit-test the label's corners too: a normal viewport check alone does
    // not catch overflow clipping or another UI surface painting over it.
    const { top, right, bottom, left } = el.getBoundingClientRect();
    el.style.pointerEvents = "auto";
    const visible = [left + 4, right - 4].every(x =>
      [top + 4, bottom - 4].every(y => document.elementFromPoint(x, y) === el));
    el.style.removeProperty("pointer-events");
    return visible && el.scrollWidth === el.clientWidth;
  })).toBe(true);
}

async function expectScopeAction(button: Locator, width: number) {
  await expect(button).toBeVisible();
  await expect(button).toHaveText("");
  await expect(button.locator("svg")).toHaveCount(1);
  const box = (await button.boundingBox())!;
  const size = width <= 640 ? 40 : 36;
  expect(box.width).toBeGreaterThanOrEqual(size);
  expect(box.height).toBeGreaterThanOrEqual(size);
}

async function expectNoChatOverflow(page: Page) {
  const sizes = await page.locator(".messages").evaluate(el => [
    document.documentElement.scrollWidth - document.documentElement.clientWidth, el.scrollWidth - el.clientWidth,
  ]);
  expect(sizes).toEqual([0, 0]);
}

for (const language of ["zh", "en"] as const) for (const layout of ["standalone", "split", 360, 390] as const) {
  test(`inline scope ${language} ${layout}: read long and short, confirm and revisit`, async ({ page, request }, info) => {
    const width = typeof layout === "number" ? layout : 1440;
    await page.setViewportSize({ width, height: 820 });
    const session = await openMain(page, request, `Controlled scope ${language} ${layout}`);
    const labels = scopeLabels[language];
    const sample = scopeSamples[language];
    if (language === "en") {
      await page.evaluate(() => localStorage.setItem("pidone.language", "en"));
      await page.reload();
      await page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("button", { name: "Chat" }).click();
    }
    if (layout === "split") {
      await page.getByRole("button", { name: labels.split }).click();
      await expect(page.locator(".workbench")).toHaveClass(/workbench-split/);
    }
    const proposal = page.getByRole("button", { name: labels.proposal, exact: true });
    const scope = scopeCard(page).first();
    const markdown = scope.locator(".scope-markdown");
    const footer = scope.locator("footer");
    const submit = footer.getByRole("button", { name: labels.submit, exact: true });
    const title = scope.getByRole("heading", { name: sample.title, exact: true });
    await sendScopePrompt(page, language, "long");
    await expect(scope.locator(".scope-status")).toHaveText(labels.pending);
    await expect(scope.getByRole("button")).toHaveCount(1);
    await expect(proposal).toHaveCount(0);
    await expect(title).toHaveCount(1);
    await expect(title.getByRole("link")).toHaveAttribute("href", "https://example.com/piwork");
    await expect(markdown.locator("p").first()).toHaveText(sample.conclusion);
    await expect(scope).not.toHaveClass(/ordinary-assistant/);
    await expect(scope.locator('.ordinary-assistant')).toHaveCount(0);
    await expect(markdown.getByRole("heading", { level: 2 })).toHaveText([sample.requirements, sample.coverage, sample.exclusions, sample.checks]);
    await expect(markdown.locator("ul > li")).toHaveCount(3);
    await expect(markdown.locator("ol > li")).toHaveCount(3);
    await expect(markdown.locator("strong")).toHaveText(["600", "400"]);
    await expect(markdown.locator("ul")).toHaveCSS("list-style-type", "disc");
    await expect(markdown.locator("ol")).toHaveCSS("list-style-type", "decimal");
    await expect(markdown.locator("ul > li").nth(1)).toHaveCSS("margin-top", "5px");
    await expect(markdown.locator("strong").first()).toHaveCSS("font-weight", "650");
    await expect(markdown.getByText(sample.lastCheck, { exact: true })).toBeVisible();
    await expect(footer).toContainText(labels.hint);
    await expectNoChatOverflow(page);
    const lead = await markdown.evaluate(el => {
      const title = el.querySelector("h1")!, para = el.querySelector("p")!;
      return { width: el.clientWidth, contentWidth: (para as HTMLElement).clientWidth, title: title.getBoundingClientRect().bottom, conclusion: para.getBoundingClientRect().top };
    });
    expect(lead.contentWidth).toBeGreaterThan(lead.width - 36);
    expect(lead.title).toBeLessThan(lead.conclusion);
    await title.scrollIntoViewIfNeeded();
    await expect(title).toBeInViewport();
    await page.screenshot({ path: info.outputPath("long-pending-top.png") });
    const scroller = page.locator(".messages");
    const before = await scroller.evaluate(el => el.scrollTop);
    await submit.scrollIntoViewIfNeeded();
    const after = await scroller.evaluate(el => el.scrollTop);
    if (width < 640 || layout === "split") expect(after).toBeGreaterThan(before);
    await expectScopeAction(submit, width);
    await submit.hover();
    await expectScopeTip(page, labels.submit);
    await page.screenshot({ path: info.outputPath("long-pending-footer.png") });
    await page.mouse.move(0, 0);
    await expect(page.locator(".scope-action-tip")).toHaveCount(0);
    const originalText = await markdown.innerText();
    const doSubmit = async () => {
      if (layout === 390) return submit.click();
      await title.getByRole("link").focus();
      await page.keyboard.press("Tab");
      await expect(submit).toBeFocused();
      await expect(submit).toHaveCSS("outline-style", "solid");
      await expect(submit).toHaveCSS("outline-width", "2px");
      await expectScopeTip(page, labels.submit);
      await page.keyboard.press("Enter");
    };
    const confirmRequests: string[] = [];
    page.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/confirm")) confirmRequests.push(req.url()); });
    await doSubmit();
    await expect(proposal).toBeVisible();
    await expect(proposal.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " message ")][1]')).not.toHaveClass(/ordinary-assistant/);
    await expect(scope.locator(".scope-status")).toHaveText(labels.confirmed);
    await expect(footer).toHaveCount(0);
    await expect(title).toBeVisible();
    await expect(markdown.locator("p").first()).toBeHidden();
    const reply = page.locator(".message.user").filter({ has: page.getByText(labels.submit, { exact: true }) });
    await expect(reply).toHaveCount(1);
    await expect(reply.locator(".markdown")).toHaveText(labels.submit);
    await expect(reply.locator(".reply-reference")).toHaveCount(0);
    expect(confirmRequests).toEqual([]);
    const snapshot = await (await request.get("/api/projects/P-000000000001/snapshot")).json() as Snapshot;
    expect(snapshot.tasks.some(task => task.originMainSessionId === session.id)).toBe(false);
    const sessionUrl = `/api/projects/P-000000000001/sessions/${session.id}/messages`;
    const messages = await (await request.get(sessionUrl)).json();
    const expand = scope.getByRole("button", { name: labels.expand, exact: true });
    const collapse = scope.getByRole("button", { name: labels.collapse, exact: true });
    await expectScopeAction(expand, width);
    if (layout !== 390) await expect(expand).toBeFocused();
    await expand.hover();
    await expectScopeTip(page, labels.expand);
    await page.screenshot({ path: info.outputPath("confirmed-collapsed.png") });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await title.getByRole("link").focus();
    await page.mouse.move(0, 0);
    await page.keyboard.press("Shift+Tab");
    await expect(expand).toBeFocused();
    await expectScopeTip(page, labels.expand);
    await page.keyboard.press("Space");
    await expect(collapse).toBeFocused();
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await expectScopeTip(page, labels.collapse);
    expect(await markdown.innerText()).toBe(originalText);
    await expect(title).toHaveCount(1);
    await expectNoChatOverflow(page);
    await page.screenshot({ path: info.outputPath("confirmed-expanded.png") });
    await page.keyboard.press("Enter");
    await expect(expand).toBeFocused();
    await expect(markdown.locator("p").first()).toBeHidden();
    expect((await (await request.get(sessionUrl)).json()).map((row: { id: string }) => row.id)).toEqual(messages.map((row: { id: string }) => row.id));
    await page.reload();
    const navigation = page.getByRole("navigation", { name: language === "en" ? "Workspace navigation" : "工作区导航" });
    if (!await page.getByRole("textbox", { name: labels.input }).isVisible()) await navigation.getByRole("button", { name: "Chat" }).click();
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(markdown.locator("p").first()).toBeHidden();
    if (layout === "split" && !(await page.locator(".workbench").getAttribute("class"))?.includes("workbench-split")) {
      await page.getByRole("button", { name: labels.split }).click();
    }
    await sendScopePrompt(page, language, "short");
    const short = scopeCard(page).last();
    await expect(scopeCard(page)).toHaveCount(2);
    await expect(short.locator(".scope-status")).toHaveText(labels.pending);
    const shortMarkdown = short.locator(".scope-markdown");
    await expect(shortMarkdown.getByRole("heading")).toHaveText(sample.shortTitle);
    await expect(shortMarkdown.locator("p")).toHaveText(sample.shortBody);
    await expect(shortMarkdown.getByRole("list")).toHaveCount(0);
    await expectScopeAction(short.getByRole("button", { name: labels.submit }), width);
    await short.scrollIntoViewIfNeeded();
    await expectNoChatOverflow(page);
    await page.screenshot({ path: info.outputPath("short-pending.png") });
  });
}

test("scope feedback replaces the current card; legacy text, failed submission and message location stay intact", async ({ page, request }, info) => {
  const { submit, expand, collapse, input, send, proposal, updated, pending } = scopeLabels.zh;
  const sessionName = "Controlled legacy scope";
  const session = await openMain(page, request, sessionName);
  const sessionUrl = `/api/projects/P-000000000001/sessions/${session.id}`;
  expect((await request.put(`${sessionUrl}/name`, { data: { name: sessionName } })).ok()).toBe(true);
  const posts: string[] = [];
  page.on("request", req => { if (req.method() === "POST" && /\/(answers|confirm)$/.test(req.url())) posts.push(req.url()); });
  await sendScopePrompt(page, "zh", "legacy");
  const legacy = scopeCard(page).first();
  await expect(legacy.locator(".scope-status")).toHaveText(pending);
  const legacyContent = await legacy.locator(".scope-markdown").innerText();
  await expect(legacy.getByText(oldScopeFirstLine, { exact: true })).toBeVisible();
  await expect(legacy.getByRole("heading", { name: oldScopeNestedHeading })).toBeVisible();
  await expect(legacy.locator("[data-scope-topic]")).toHaveCount(0);
  await sendScopePrompt(page, "zh", "short");
  const short = scopeCard(page).nth(1);
  await expect(legacy.locator(".scope-status")).toHaveText(updated);
  await expect(legacy.getByText(oldScopeFirstLine, { exact: true })).toBeHidden();
  await expect(legacy.getByRole("button", { name: submit })).toHaveCount(0);
  await expect(messageRow(legacy).locator(".message-type")).toHaveCount(0);
  await expect(short.getByRole("button", { name: submit })).toBeVisible();
  await expect(page.getByRole("button", { name: proposal })).toHaveCount(0);
  expect(posts).toEqual([]);
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(legacy.locator(".scope-status")).toHaveText(updated);
  await expect(legacy.getByRole("button", { name: expand })).toHaveAttribute("aria-expanded", "false");
  const shortTitle = scopeSamples.zh.shortTitle;
  await page.locator(".message-trigger").click();
  const panel = page.locator("#message-center-panel");
  const pendingList = panel.locator("section").filter({ has: page.getByRole("heading", { name: "待处理", exact: true }) });
  const currentReminder = pendingList.getByRole("button").filter({ hasText: shortTitle }).filter({ hasText: sessionName });
  await expect(currentReminder).toBeVisible();
  await expect(pendingList.getByRole("button", { name: /引用中的标题不是评审主题/ })).toHaveCount(0);
  await currentReminder.click();
  await expect(messageRow(short)).toBeFocused();
  await legacy.getByRole("button", { name: expand }).click();
  expect(await legacy.locator(".scope-markdown").innerText()).toBe(legacyContent);
  await expect(short.getByRole("heading", { name: shortTitle })).toBeVisible();
  await expect(short.getByRole("button", { name: submit })).toBeVisible();
  await legacy.getByRole("button", { name: collapse }).click();
  await expect(legacy.getByText(oldScopeFirstLine, { exact: true })).toBeHidden();
  await legacy.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("superseded-no-topic.png") });
  await page.getByRole("textbox", { name: input }).fill("补充说明留在原输入框");
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(`${sessionUrl}/answers`, async route => { await gate; await route.abort("failed"); });
  const button = short.getByRole("button", { name: submit });
  await button.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(button).toBeDisabled();
  await expect.poll(() => posts.length).toBe(1);
  release();
  await expect(composerAlert(page)).toContainText("发送状态未确认");
  await expect(button).toBeEnabled();
  await expect(page.getByRole("textbox", { name: input })).toHaveText("补充说明留在原输入框");
  await expect(short.locator(".scope-status")).toHaveText(pending);
  const afterFailure = await (await request.get(`${sessionUrl}/messages`)).json();
  expect(afterFailure.filter((row: { replyToQuestionId?: string }) => row.replyToQuestionId)).toHaveLength(0);
  await page.unroute(`${sessionUrl}/answers`);
  await button.press("Enter");
  await expect(page.getByRole("button", { name: proposal })).toBeVisible();
  await expect(composerAlert(page)).toHaveCount(0);
  await expect(mcpReadAlert(page)).toContainText("无法读取 MCP 操作");
  expect(posts.map(url => new URL(url).pathname)).toEqual([`${sessionUrl}/answers`, `${sessionUrl}/answers`]);
  await expect(short.getByRole("heading", { name: shortTitle })).toBeVisible();
  await short.getByRole("button", { name: expand }).click();
  await expect(short.locator(".scope-reading").getByRole("heading")).toHaveCount(0);
  await expect(short.getByText(scopeSamples.zh.shortBody, { exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: input }).fill("fixture:question:text");
  await page.getByRole("button", { name: send, exact: true }).click();
  await page.getByRole("textbox", { name: "你的回答" }).fill("用普通回复回答提问");
  await page.getByRole("button", { name: "确认发送" }).click();
  await expect(page.locator(".message.user .reply-reference")).toHaveText("回复：你希望最终交付什么？");
});

test("wide scope content wraps prose and keeps horizontal scrolling local to tables and code", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 360, height: 820 });
  await openMain(page, request, "Controlled wide Markdown scope");
  await sendScopePrompt(page, "en", "wide", "zh");
  // The content language and UI language are independent; use the zh UI for this check.
  const reading = scopeCard(page).locator(".scope-reading");
  await expect(reading.locator("pre code")).toContainText("wide-code-");
  await expectNoChatOverflow(page);
  for (const selector of [".markdown-table-scroll", "pre"]) {
    const layout = await reading.locator(selector).evaluate(el => ({ overflow: getComputedStyle(el).overflowX, excess: el.scrollWidth - el.clientWidth }));
    expect(layout.overflow).toMatch(/auto|scroll/);
    expect(layout.excess).toBeGreaterThan(0);
  }
  await reading.locator("pre").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("local-markdown-scroll.png") });
});

for (const width of [1280, 360]) for (const language of ["zh", "en"] as const) {
  test(`proposal reading and return ${language} ${width}px`, async ({ page, request }, testInfo) => {
    await page.setViewportSize({ width, height: 760 });
    const session = await openMain(page, request);
    await page.getByRole("textbox", { name: "输入消息" }).fill("fixture:scoped-proposal");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    await page.getByRole("button", { name: "按此范围拟提案" }).click();
    await expect(page.getByRole("button", { name: "查看提案" })).toBeVisible();
    const reviewCard = page.locator(".question-card.goal-question").last();
    const proposalId = await reviewCard.getAttribute("data-proposal-id");
    expect(proposalId).toBeTruthy();
    const card = page.locator(`.question-card.goal-question[data-proposal-id="${proposalId}"]`);
    const pending = proposalReviewMessage(card);
    const expectPendingLayout = async (stage: "initial" | "reloaded") => {
      await expect(pending.text).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      if (width !== 360) return;
      const layout = await pending.message.evaluate((root) => {
        const text = root.querySelector<HTMLElement>(":scope > .markdown");
        const question = root.querySelector<HTMLElement>(".question-card.goal-question");
        if (!text || !question) return null;
        return {
          overflow: text.scrollWidth > text.clientWidth || root.scrollWidth > root.clientWidth,
          gap: question.getBoundingClientRect().top - text.getBoundingClientRect().bottom,
        };
      });
      expect(layout).not.toBeNull();
      expect(layout!.overflow).toBe(false);
      expect(layout!.gap).toBeGreaterThanOrEqual(-1);
      await testInfo.attach(`proposal-pending-layout-${language}-${stage}`, {
        body: Buffer.from(JSON.stringify({ width, language, stage, ...layout })),
        contentType: "application/json",
      });
    };
    await expect(pending.text).toHaveText(proposalPendingText.zh);
    await expectPendingLayout("initial");
    if (language === "en") {
      await page.evaluate(() => localStorage.setItem("pidone.language", "en"));
      await page.reload();
      await page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("button", { name: "Chat" }).click();
      await expect(pending.text).toHaveText(proposalPendingText.en);
      await expectPendingLayout("reloaded");
    }
    const composer = page.getByRole("textbox", { name: language === "en" ? "Enter message" : "输入消息" });
    const open = page.getByRole("button", { name: language === "en" ? "View proposal" : "查看提案", exact: true });
    await composer.fill("draft remains");
    const confirmations: string[] = [];
    page.on("request", r => { if (r.method() === "POST" && r.url().endsWith(`/api/projects/P-000000000001/sessions/${session.id}/confirm`)) confirmations.push(r.url()); });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "已评审的计划" });
    const directory = dialog.getByRole("navigation", { name: language === "en" ? "Change file directory" : "Change 文件目录" });
    const toggle = dialog.locator("[data-change-directory-toggle]");
    if (width === 360) await toggle.click();
    await expect(directory.getByRole("button", { name: "tasks.md" })).toHaveAttribute("aria-current", "true");
    if (width === 360) {
      await expect(dialog.locator("[data-change-reader-body]")).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(toggle).toBeFocused();
    }
    await expect(dialog.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "阅读层次" })).toBeVisible();
    const boxes = dialog.locator("[data-change-reader-body]").getByRole("checkbox");
    await expect(boxes).toHaveCount(2);
    await expect(boxes.nth(0)).not.toBeChecked();
    await expect(boxes.nth(1)).toBeChecked();
    await expect(boxes.nth(0)).toBeDisabled();
    await expect(boxes.nth(1)).toBeDisabled();
    await expect(dialog.getByRole("table")).toBeVisible();
    await expect(dialog.getByRole("link", { name: "参考链接" })).toHaveAttribute("href", "https://example.com/");
    await expect(dialog.locator("pre code")).toContainText("wide-code-");
    if (width === 360) {
      const geometry = await dialog.evaluate(el => {
        const measure = (selector: string) => {
          const node = el.querySelector<HTMLElement>(selector)!;
          return { client: node.clientWidth, scroll: node.scrollWidth, overflow: getComputedStyle(node).overflowX };
        };
        return { dialog: el.getBoundingClientRect().width, page: document.documentElement.scrollWidth, table: measure('.markdown-table-scroll'), code: measure('pre') };
      });
      console.log('360px', JSON.stringify(geometry));
      expect(geometry.table.scroll).toBeGreaterThan(geometry.table.client);
      expect(geometry.code.scroll).toBeGreaterThan(geometry.code.client);
      expect(geometry.table.overflow).toMatch(/auto|scroll/);
      expect(geometry.code.overflow).toMatch(/auto|scroll/);
      await testInfo.attach('proposal-360-geometry', { body: Buffer.from(JSON.stringify(geometry)), contentType: 'application/json' });
    }
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const create = dialog.getByRole("button", { name: language === "en" ? "Create and run" : "创建并执行", exact: true });
    const back = dialog.getByRole("button", { name: language === "en" ? "Back to chat" : "返回聊天", exact: true });
    await expect(create).toBeInViewport();
    await expect(back).toBeInViewport();
    if (width === 360) await toggle.click();
    await directory.getByRole("button", { name: "proposal.md" }).focus();
    await page.keyboard.press("Enter");
    await expect(dialog.getByText("Exercise the confirmed workflow.")).toBeVisible();
    await back.click();
    await expect(open).toBeFocused();
    await expect(composer).toHaveText("draft remains");
    expect(confirmations).toEqual([]);
    await open.click();
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await expect(composer).toHaveText("draft remains");
    expect(confirmations).toEqual([]);
    const send = page.getByRole("button", { name: language === "en" ? "Send message" : "发送消息", exact: true });
    await composer.fill("暂不创建");
    await send.click();
    await expect(card.locator(".selection-hint")).toHaveText(language === "en" ? "Read-only history" : "仅供回看");
    await expect(pending.text).toHaveCount(0);
    await expect(pending.message).not.toContainText(proposalPendingText[language]);
    await open.click();
    await expect(dialog.getByText(language === "en" ? "Past proposal · Read only" : "历史提案 · 仅供回看")).toBeVisible();
    await expect(dialog.locator(".proposal-footer")).toHaveCount(0);
    if (width === 360) await toggle.click();
    await directory.getByRole("button", { name: "proposal.md" }).click();
    await expect(dialog.getByText(language === "en" ? "Past proposal · Read only" : "历史提案 · 仅供回看")).toBeVisible();
    await testInfo.attach("proposal-return", { body: Buffer.from(JSON.stringify({ width, language, confirmations: confirmations.length })), contentType: "application/json" });
  });
}

test("docked Chat fills the dialog and older proposals do not backfill files", async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const session = await openMain(page, request);
  const composer = page.getByRole("textbox", { name: "输入消息" });
  await composer.fill("fixture:scoped-proposal");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await page.getByRole("button", { name: "按此范围拟提案" }).click();
  const open = page.getByRole("button", { name: "查看提案", exact: true });
  const card = page.locator(".question-card.goal-question");
  const proposalId = await card.getAttribute("data-proposal-id");
  expect(proposalId).toBeTruthy();
  const dialog = page.getByRole("dialog", { name: "已评审的计划" });
  const reader = dialog.locator("[data-change-reader]");
  const measure = async (stage: string) => {
    await expect(reader).toHaveAttribute("data-layout", "split");
    // Compare the same pending layout after the proposal's workbench state arrives.
    if (stage !== "docked-history") await expect(dialog.getByRole("checkbox", { name: "合并前需要人工验收" })).toBeVisible();
    const geometry = await dialog.evaluate(el => {
      const d = el.getBoundingClientRect();
      const w = el.querySelector(".proposal-workspace")!.getBoundingClientRect();
      return { dialog: { x: d.x, width: d.width }, workspace: { x: w.x, width: w.width }, viewport: innerWidth };
    });
    console.log(stage, JSON.stringify(geometry));
    expect(Math.abs(geometry.dialog.x * 2 + geometry.dialog.width - geometry.viewport)).toBeLessThan(2);
    expect(Math.abs(geometry.workspace.width - (geometry.dialog.width - 2))).toBeLessThan(2);
    await testInfo.attach(stage, { body: Buffer.from(JSON.stringify(geometry)), contentType: "application/json" });
    return geometry;
  };
  await open.click();
  const standalone = await measure("standalone");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await expect(separator).toBeVisible();
  await composer.fill("docked draft stays");
  const confirmations: string[] = [];
  page.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/confirm")) confirmations.push(req.url()); });
  await open.click();
  const docked = await measure("docked");
  expect(docked.dialog.width).toBeCloseTo(standalone.dialog.width, 0);
  await expect(dialog.locator("[data-change-reader-body]")).toContainText("核对已审计划的真实清单");
  await expect(dialog.locator('[data-change-file-path=".openspec.yaml"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await expect(composer).toHaveText("docked draft stays");
  expect(confirmations).toEqual([]);
  const before = await separator.boundingBox();
  expect(before).not.toBeNull();
  await page.mouse.move(before!.x + before!.width / 2, before!.y + before!.height / 2);
  await page.mouse.down();
  await page.mouse.move(before!.x - 200, before!.y + before!.height / 2, { steps: 10 });
  await page.mouse.up();
  const after = await separator.boundingBox();
  expect(after!.x).toBeLessThan(before!.x - 20);
  await open.click();
  const narrowed = await measure("narrowed-docked");
  expect(narrowed.dialog.width).toBeCloseTo(standalone.dialog.width, 0);
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await expect(composer).toHaveText("docked draft stays");
  expect(confirmations).toEqual([]);

  await composer.fill("暂不创建");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(card.locator(".selection-hint")).toHaveText("仅供回看");
  await open.click();
  await measure("docked-history");
  await expect(dialog.locator(".ep-summary")).toHaveCount(0);
  await expect(dialog.locator(".proposal-footer")).toHaveCount(0);
  await expect(dialog.getByText("历史提案 · 仅供回看")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(confirmations).toEqual([]);

  const legacy = await request.post("/__test/proposal/legacy", { data: { sessionId: session.id, proposalId } });
  expect(legacy.ok()).toBeTruthy();
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await open.click();
  await expect(reader).toHaveAttribute("data-layout", "split");
  const directory = dialog.locator("[data-change-directory]");
  await expect(directory.locator('[data-change-note="legacy"]')).toBeVisible();
  await expect(directory.locator('[data-change-file-path=".openspec.yaml"]')).toHaveCount(0);
  await expect(directory.locator('[data-change-file-path="tasks.md"]')).toHaveAttribute("aria-current", "true");
});

test("proposal creation reports real workspace conflict and recovers after repair", async ({ page, request }) => {
  const session = await openMain(page, request);
  await request.post(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { data: { content: "修正日志排序" } });
  const open = page.getByRole("button", { name: "查看提案", exact: true }).last();
  const card = page.locator(".question-card.goal-question").last();
  const proposalId = await card.getAttribute("data-proposal-id");
  expect(proposalId).toBeTruthy();
  expect((await request.post("/__test/proposal/workspace-conflict", { data: { proposalId, blocked: true } })).ok()).toBe(true);
  await open.click();
  const dialog = page.getByRole("dialog", { name: "工作台验收任务" });
  const response = page.waitForResponse(r => r.url().endsWith(`/api/projects/P-000000000001/sessions/${session.id}/confirm`) && r.request().method() === "POST");
  await dialog.getByRole("button", { name: "创建并执行" }).click();
  const result = await response;
  expect(result.status()).toBe(409);
  const confirmation = result.request().postDataJSON();
  expect(confirmation).toMatchObject({ proposalId, action: "confirm", approval: "auto", team: {
    taskLead: { model: { source: "legacy" }, skillIds: expect.any(Array) },
    worker: { model: { source: "legacy" }, skillIds: expect.any(Array) },
  } });
  expect((await result.json()).code).toBe("WORKTREE_PATH");
  await expect(dialog.getByRole("alert")).toContainText("无法确认任务工作区");
  await expect(dialog.getByRole("button", { name: "创建并执行" })).toBeEnabled();
  expect((await request.post("/__test/proposal/workspace-conflict", { data: { proposalId, blocked: false } })).ok()).toBe(true);
  const retry = page.waitForResponse(r => r.url().endsWith(`/api/projects/P-000000000001/sessions/${session.id}/confirm`) && r.request().method() === "POST");
  await dialog.getByRole("button", { name: "创建并执行" }).click();
  const saved = await retry;
  expect(saved.ok(), await saved.text()).toBeTruthy();
  expect(saved.request().postDataJSON()).toEqual(confirmation);
  await expect.poll(async () => ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot)
    .tasks.find(t => t.originMainSessionId === session.id)?.deliveryPolicy).toEqual({ approval: "auto", evidenceRequired: true });
});

test("proposal creation locks in flight and displays the actual error before retry", async ({ page, request }) => {
  const session = await openMain(page, request);
  await request.post(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { data: { content: "修正日志排序" } });
  const open = page.getByRole("button", { name: "查看提案", exact: true }).last();
  await open.click();
  const dialog = page.getByRole("dialog", { name: "工作台验收任务" });
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  let attempts = 0;
  await page.route(`**/api/projects/P-000000000001/sessions/${session.id}/confirm`, async route => {
    attempts++; entered(); await gate;
    await route.fulfill({ status: 500, json: { message: "受控的具体创建失败原因" } });
  }, { times: 1 });
  await dialog.getByRole("button", { name: "创建并执行", exact: true }).click();
  await started;
  await expect(dialog.getByRole("button", { name: "正在准备任务…" })).toBeDisabled();
  expect(attempts).toBe(1);
  release();
  await expect(dialog.getByRole("alert")).toContainText("受控的具体创建失败原因");
  await dialog.getByRole("button", { name: "返回聊天" }).click();
  await expect(open).toBeEnabled();
  await open.click();
  await dialog.getByRole("button", { name: "创建并执行" }).click();
  await expect.poll(async () => ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot).tasks.some(t => t.originMainSessionId === session.id)).toBe(true);
});

for (const status of ["paused", "completed"] as const) {
  test(`stops a new ${status} Task conversation without changing the Task`, async ({ page, request }) => {
    const setup = await (await request.post("/__test/chat/task", { data: { status } })).json();
    await page.addInitScript((id) => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({
      state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0,
    })), setup.session.id);
    await page.goto("/projects/P-000000000001");
    await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
    await page.getByRole("textbox", { name: "输入消息" }).fill("fixture:conversation:slow");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    const stop = page.getByRole("button", { name: "停止生成", exact: true });
    await expect(stop).toBeVisible();
    await expect(page.getByRole("button", { name: "暂停任务", exact: true })).toHaveCount(0);
    await stop.click();
    await expect(stop).toHaveCount(0);
    const task = await (await request.get(`/api/projects/P-000000000001/tasks/${setup.task.id}`)).json();
    expect(task.status).toBe(status);
    await expect(page.locator(".chat-error")).toHaveCount(0);
  });
}

for (const expanded of [false, true]) {
  test(`keyboard submission supports composition and repeated-key protection in ${expanded ? "expanded" : "compact"} mode`, async ({
    page,
    request,
  }) => {
    const session = await openMain(page, request);
    const input = page.getByRole("textbox", { name: "输入消息" });
    if (expanded)
      await page
        .getByRole("button", { name: "展开多行输入", exact: true })
        .click();
    const sent: string[] = [];
    page.on("request", (event) => {
      if (
        event.method() === "POST" &&
        /\/sessions\/[^/]+\/messages$/.test(event.url())
      )
        sent.push(event.postDataJSON().content);
    });
    await expect(
      page.getByRole("button", { name: "发送消息", exact: true }),
    ).toBeDisabled();
    await input.fill("fixture:chat:中文选词");
    await input.dispatchEvent("compositionstart", { data: "中文" });
    await input.dispatchEvent("keydown", {
      key: "Enter",
      code: "Enter",
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    await input.dispatchEvent("keydown", {
      key: "Enter",
      code: "Enter",
      bubbles: true,
      cancelable: true,
    });
    expect(sent).toHaveLength(0);
    await expect(input).toHaveJSProperty("textContent", "fixture:chat:中文选词");
    await input.dispatchEvent("compositionend", { data: "中文" });
    await input.press("Shift+Enter");
    await expect.poll(() => page.evaluate((id) => JSON.parse(localStorage.getItem("pidone-ui:P-000000000001")!).state.drafts[id], session.id)).toBe("fixture:chat:中文选词\n");
    expect(sent).toHaveLength(0);
    await input.press("Enter");
    await expect(input).toHaveJSProperty("textContent", "");
    for (const shortcut of ["Control+Enter", "Meta+Enter"]) {
      await input.fill(`fixture:chat:${shortcut}`);
      await input.press(shortcut);
      await expect(input).toHaveJSProperty("textContent", "");
    }
    await input.fill("fixture:chat:once");
    await input.evaluate((element) => {
      for (let i = 0; i < 2; i++)
        element.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            bubbles: true,
            cancelable: true,
          }),
        );
    });
    await expect(input).toHaveJSProperty("textContent", "");
    expect(sent.filter((value) => value === "fixture:chat:once")).toHaveLength(
      1,
    );
    expect(sent).toHaveLength(4);
  });
}

test("file selection, clipboard, drop, removal and drafts work across Main and Task", async ({
  page,
  request,
}) => {
  const a = await openMain(page, request);
  await choose(page, [file("reference.md")]);
  await page
    .getByRole("textbox", { name: "输入消息" })
    .evaluate((element, data) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File(
          [Uint8Array.from(atob(data), (value) => value.charCodeAt(0))],
          "clipboard.png",
          { type: "image/png" },
        ),
      );
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: transfer,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, png.toString("base64"));
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("普通文字粘贴"));
  await page.getByRole("textbox", { name: "输入消息" }).focus();
  await page.keyboard.press("Control+V");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent",
    "普通文字粘贴",
  );
  await page.locator(".command-deck").evaluate((element) => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(["const value = 1;"], "dropped.ts", { type: "text/plain" }),
    );
    element.dispatchEvent(
      new DragEvent("dragover", {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    );
    element.dispatchEvent(
      new DragEvent("drop", {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(page.locator(".draft-file")).toHaveCount(3);
  await page
    .getByRole("button", { name: "移除附件 reference.md", exact: true })
    .click();
  await choose(page, [
    file("unsupported.pdf"),
    { ...file("too-large.ts"), buffer: Buffer.alloc(1024 * 1024 + 1) },
  ]);
  await expect(composerAlert(page)).toContainText("unsupported.pdf");
  await expect(composerAlert(page)).toContainText("1 MiB");
  await expect(page.locator(".draft-file")).toHaveCount(2);
  await choose(page, [
    file("one.md"),
    file("two.md"),
    file("three.md"),
    file("four.md"),
  ]);
  await expect(page.locator(".draft-file")).toHaveCount(5);
  await expect(composerAlert(page)).toContainText("最多 5 个附件");
  await page.getByRole("textbox", { name: "输入消息" }).fill("A 的草稿");
  await ensureSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }).click();
  await page.getByRole("textbox", { name: "输入消息" }).fill("B 的草稿");
  await choose(page, [file("only-b.md")]);
  await selectSession(page, a.id, "main");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent",
    "A 的草稿",
  );
  await expect(page.locator(".draft-file")).toHaveCount(5);
  await expect(page.locator(".draft-files")).not.toContainText("only-b.md");
  const { other } = await (await request.post("/__test/live/setup")).json();
  const taskSession = await (
    await request.post("/api/projects/P-000000000001/sessions", { data: { taskId: other.id } })
  ).json();
  await selectSession(page, taskSession.id, "task");
  await expect(page.locator(".draft-file")).toHaveCount(0);
  await expect(thinkingButton(page)).toHaveCount(0);
  await choose(page, [file("task-reference.ts")]);
  await selectSession(page, a.id, "main");
  await expect(page.locator(".draft-file")).toHaveCount(5);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent",
    "A 的草稿",
  );
});

test("attachment-only messages retain history, original bytes and goal material names", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  await choose(page, [
    { name: "screen.png", mimeType: "image/png", buffer: png },
    file("notes.md", "# Reference\n中文材料"),
  ]);
  await expect(
    page.getByRole("button", { name: "发送消息", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".draft-file")).toHaveCount(0);
  await expect(page.locator(".message.user .sent-file")).toHaveCount(2);
  await expect(page.locator('[aria-label="目标参考材料"]')).toContainText(
    "notes.md",
  );
  expect(
    (await (await request.get("/api/projects/P-000000000001/snapshot")).json()).sessions.find(
      (row: ChatSession) => row.id === session.id,
    ).name,
  ).toBe("screen.png");
  const link = page
    .locator(".message.user")
    .getByRole("link", { name: "下载附件 notes.md", exact: true });
  expect(
    await (await request.get((await link.getAttribute("href"))!)).text(),
  ).toBe("# Reference\n中文材料");
  const image = page.locator(".message.user").getByRole("button", { name: "查看图片 screen.png", exact: true });
  expect(await (await request.get((await image.locator("img").getAttribute("src"))!)).body()).toEqual(png);
  const material = page.getByLabel("目标参考材料").getByRole("link", { name: "查看图片 screen.png" });
  await expect(material).toHaveAttribute("target", "_blank");
  await expect(material).toHaveAttribute("href", (await image.locator("img").getAttribute("src"))!);
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(page.locator(".message.user .sent-file")).toHaveCount(2);
  await expect(page.locator(".draft-file")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent", "");
});

async function largePng(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2400;
    canvas.height = 1600;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#438ab0";
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  return Buffer.from(base64, "base64");
}

for (const target of ["Main", "Task"] as const) {
  test(`sent image modal preserves ${target} context and supports keyboard and pointer dismissal`, async ({ page, request, context }) => {
    if (target === "Main") await openMain(page, request);
    else {
      const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
      await openStoredSession(page, setup.session);
    }
    await choose(page, [
      { name: "modal.png", mimeType: "image/png", buffer: await largePng(page) },
      file("source.ts", "const answer = 42;"),
    ]);
    await expect(page.locator(".draft-file")).toHaveCount(2);
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    const trigger = page.locator(".message.user").getByRole("button", { name: "查看图片 modal.png" });
    await expect(trigger).toBeVisible();
    const download = page.locator(".message.user").getByRole("link", { name: "下载附件 source.ts" });
    await expect(download).toHaveAttribute("target", "_blank");
    expect(await (await request.get((await download.getAttribute("href"))!)).text()).toBe("const answer = 42;");
    const input = page.getByRole("textbox", { name: "输入消息" });
    await input.fill("保留的草稿");
    const messages = page.getByLabel("聊天消息", { exact: true });
    await trigger.scrollIntoViewIfNeeded();
    const scroll = await messages.evaluate(el => el.scrollTop);
    const pages: Page[] = [];
    context.on("page", page => pages.push(page));
    await trigger.focus();
    await trigger.press("Enter");
    const dialog = page.getByRole("dialog", { name: "modal.png" });
    await expect(dialog).toBeVisible();
    const close = dialog.getByRole("button", { name: "关闭图片预览" });
    await expect(close).toBeFocused();
    const image = dialog.getByRole("img", { name: "modal.png" });
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    const box = (await image.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    expect(box.width / box.height).toBeCloseTo(2400 / 1600, 2);
    expect(box.width).toBeLessThan(2400);
    expect(box.height).toBeLessThan(1600);
    for (const key of ["Tab", "Tab", "Shift+Tab"]) {
      await page.keyboard.press(key);
      expect(await dialog.evaluate(el => document.activeElement === document.body || el.contains(document.activeElement))).toBe(true);
    }
    await close.click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(1, 1);
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(await messages.evaluate(el => el.scrollTop)).toBe(scroll);
    await expect(input).toHaveJSProperty("textContent", "保留的草稿");
    expect(pages).toHaveLength(0);
    await trigger.press("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await trigger.press("Space");
    await expect(dialog).toBeVisible();
  });
}

test("sent image modal fits narrow screens and reports loading failure", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await openMain(page, request);
  await choose(page, [{ name: "narrow.png", mimeType: "image/png", buffer: await largePng(page) }]);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const trigger = page.locator(".message.user").getByRole("button", { name: "查看图片 narrow.png" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "narrow.png" });
  const image = dialog.getByRole("img", { name: "narrow.png" });
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  const imageBox = (await image.boundingBox())!;
  expect(imageBox.width / imageBox.height).toBeCloseTo(2400 / 1600, 2);
  expect(imageBox.x).toBeGreaterThanOrEqual(0);
  expect(imageBox.y).toBeGreaterThanOrEqual(0);
  expect(imageBox.x + imageBox.width).toBeLessThanOrEqual(360);
  expect(imageBox.y + imageBox.height).toBeLessThanOrEqual(720);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  await dialog.getByRole("button", { name: "关闭图片预览" }).click();
  const src = (await trigger.locator("img").getAttribute("src"))!;
  await page.route(`**${src}`, route => route.abort());
  await trigger.click();
  await expect(dialog.getByRole("alert")).toContainText("图片加载失败");
  await dialog.getByRole("button", { name: "关闭图片预览" }).click();
  await expect(trigger).toBeFocused();
});

test("a rejected send stays with its origin and a delayed success preserves later edits", async ({
  page,
  request,
}) => {
  const a = await openMain(page, request);
  let release!: () => void;
  let gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reject = true;
  await page.route(/\/api\/projects\/P-000000000001\/sessions\/[^/]+\/messages$/, async (route) => {
    if (
      route.request().method() !== "POST" ||
      !route.request().url().includes(a.id)
    )
      return route.continue();
    await gate;
    return reject
      ? route.fulfill({ status: 400, json: { message: "受控附件拒绝" } })
      : route.continue();
  });
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("fixture:chat:origin-a");
  await choose(page, [file("a.md")]);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await ensureSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }).click();
  await input.fill("B 的新草稿");
  await choose(page, [file("b.md")]);
  release();
  await expect(input).toHaveJSProperty("textContent", "B 的新草稿");
  await expect(page.locator(".draft-files")).toContainText("b.md");
  await expect(composerAlert(page)).toHaveCount(0);
  await expect(mcpReadAlert(page)).toContainText("无法读取 MCP 操作");
  await selectSession(page, a.id, "main");
  await expect(composerAlert(page)).toContainText("受控附件拒绝");
  await expect(input).toHaveJSProperty("textContent", "fixture:chat:origin-a");
  await expect(page.locator(".draft-files")).toContainText("a.md");
  reject = false;
  gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await input.fill("A 后来新增的内容");
  await choose(page, [file("later.md")]);
  release();
  await expect(page.locator(".draft-file")).toHaveCount(1);
  await expect(page.locator(".draft-files")).toContainText("later.md");
  await expect(input).toHaveJSProperty("textContent", "A 后来新增的内容");
});

test("an unconfirmed network result preserves the draft without automatic replay", async ({
  page,
  request,
}) => {
  await openMain(page, request);
  let attempts = 0;
  await page.route(/\/api\/projects\/P-000000000001\/sessions\/[^/]+\/messages$/, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    return route.abort("failed");
  });
  await choose(page, [file("unsure.md")]);
  await page.getByRole("textbox", { name: "输入消息" }).fill("这次是否已接受");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(composerAlert(page)).toContainText("发送状态未确认");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent",
    "这次是否已接受",
  );
  await expect(page.locator(".draft-file")).toHaveCount(1);
  expect(attempts).toBe(1);
});

test("Main thinking preference is shared, durable, honest while running and handles unavailable choices", async ({
  page,
  request,
}) => {
  await request.post("/api/projects/P-000000000001/main/settings", { data: { thinkingLevel: "low" } });
  await openMain(page, request);
  const setting = thinkingButton(page),
    menu = page.getByRole("menu", { name: "Main 思考强度", exact: true });
  await expect(setting).toBeEnabled();
  await expect(setting).toHaveText("低");
  await setting.click();
  await expect(menu).toBeVisible();
  await expect(
    menu.getByRole("menuitemradio", { name: "低", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
  await menu.getByRole("menuitemradio", { name: "高", exact: true }).click();
  await expect(setting).toHaveText("高");
  await openSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(setting).toHaveText("高");
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(setting).toHaveText("高");
  await page
    .getByRole("textbox", { name: "输入消息" })
    .fill("fixture:chat:slow");
  await page.getByRole("textbox", { name: "输入消息" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "停止生成", exact: true }),
  ).toBeVisible();
  await setting.click();
  await menu.getByRole("menuitemradio", { name: "中", exact: true }).click();
  await expect(setting).toHaveText("中");
  await expect(setting).toHaveAccessibleDescription(
    /所有 Main 共用.*后续新调用生效/,
  );
  await setting.click();
  await expect(menu).toContainText("所有 Main 共用");
  await expect(menu).toContainText("后续新调用生效");
  await page.keyboard.press("Escape");
  await expect(setting).toBeFocused();
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await page.route("**/api/projects/P-000000000001/main/settings", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, json: { message: "思考强度未保存" } })
      : route.continue(),
  );
  await setting.click();
  await menu.getByRole("menuitemradio", { name: "高", exact: true }).click();
  await expect(composerAlert(page)).toContainText("未保存");
  await expect(setting).toHaveText("中");
  expect(
    ((await (await request.get("/api/projects/P-000000000001/main/settings")).json()) as MainSettings)
      .thinkingLevel,
  ).toBe("medium");
  await page.unroute("**/api/projects/P-000000000001/main/settings");
  await page.route("**/api/projects/P-000000000001/main/settings", (route) =>
    route.fulfill({ status: 500, json: { message: "能力读取失败" } }),
  );
  await openSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(page.locator(".settings-note")).toContainText("读取失败");
  await expect(setting).toBeDisabled();
  await expect(setting).toHaveText("中");
  await page.unroute("**/api/projects/P-000000000001/main/settings");
  await page.route("**/api/projects/P-000000000001/main/settings", (route) =>
    route.fulfill({
      json: {
        thinkingLevel: "medium",
        effectiveThinkingLevel: "off",
        availableThinkingLevels: ["off"],
        model: "fixture/plain",
        reason: "当前模型不支持调整思考强度",
      },
    }),
  );
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(setting).toBeDisabled();
  await expect(setting).toHaveText("关闭");
  await expect(page.locator(".settings-note")).toContainText(
    "不支持调整思考强度",
  );
});

test("thinking menu protects pending writes and retains the confirmed value", async ({
  page,
  request,
}) => {
  await request.post("/api/projects/P-000000000001/main/settings", { data: { thinkingLevel: "low" } });
  await openMain(page, request);
  const setting = thinkingButton(page),
    menu = page.getByRole("menu", { name: "Main 思考强度", exact: true });
  await expect(setting).toBeEnabled();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  await page.route("**/api/projects/P-000000000001/main/settings", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    writes++;
    await gate;
    await route.continue();
  });
  await setting.click();
  await menu.getByRole("menuitemradio", { name: "高", exact: true }).click();
  await expect(setting).toHaveAttribute("aria-disabled", "true");
  await expect(setting).toHaveText("低");
  expect(writes).toBe(1);
  await setting.dispatchEvent("click");
  await expect(menu).toHaveCount(0);
  expect(writes).toBe(1);
  release();
  await expect(setting).toHaveText("高");
  await expect(setting).toHaveAttribute("aria-disabled", "false");
  await expect(setting).toBeEnabled();
});

for (const protocol of ["openai", "anthropic"] as const) {
  test(`managed ${protocol} exposes and saves every thinking level after refresh`, async ({ page, request }) => {
    await request.post("/__test/models/reset", { data: {} });
    await request.post("/__test/models/managed-thinking", { data: { enabled: true } });
    try {
      const fixture = await (await request.get("/__test/models/fixture")).json();
      const settings = await (await request.get("/api/projects/P-000000000001/model-settings")).json();
      const saved = await request.post("/api/projects/P-000000000001/models", { data: { ...fixture, protocol, baseUrl: fixture.baseUrl + (protocol === "openai" ? "/v1" : ""), modelId: `unknown-${protocol}`, expectedRevision: settings.revision } });
      expect(saved.ok()).toBe(true);
      await openMain(page, request);
      const setting = thinkingButton(page), menu = page.getByRole("menu", { name: "Main 思考强度", exact: true });
      const labels = ["关闭", "极简", "低", "中", "高", "更高", "最高"];
      const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
      for (let i = 0; i < levels.length; i++) {
        await setting.click();
        const options = menu.getByRole("menuitemradio");
        await expect(options).toHaveText(labels);
        for (const option of await options.all()) await expect(option).toBeEnabled();
        await options.nth(i).click();
        await expect(setting).toHaveText(labels[i]!);
        expect((await (await request.get("/api/projects/P-000000000001/main/settings")).json()).thinkingLevel).toBe(levels[i]);
        await page.reload();
        await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
        await expect(setting).toHaveText(labels[i]!);
      }
    } finally {
      await request.post("/__test/models/managed-thinking", { data: { enabled: false } });
      await request.post("/__test/models/reset", { data: {} });
    }
  });
}

test("seven thinking levels remain reachable without widening the narrow page", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.route("**/api/projects/P-000000000001/main/settings", (route) =>
    route.fulfill({
      json: {
        thinkingLevel: "max",
        effectiveThinkingLevel: "max",
        availableThinkingLevels: [
          "off",
          "minimal",
          "low",
          "medium",
          "high",
          "xhigh",
          "max",
        ],
        model: "fixture/all",
        reason: null,
      },
    }),
  );
  await openMain(page, request);
  const setting = thinkingButton(page),
    menu = page.getByRole("menu", { name: "Main 思考强度", exact: true }),
    writes: string[] = [];
  page.on("request", (event) => {
    if (event.method() === "POST") writes.push(event.url());
  });
  await expect(setting).toHaveText("最高");
  await expect(setting).toHaveAccessibleDescription(/所有 Main 共用/);
  await setting.click();
  const options = menu.getByRole("menuitemradio");
  await expect(options).toHaveCount(7);
  await expect(options).toHaveText([
    "关闭",
    "极简",
    "低",
    "中",
    "高",
    "更高",
    "最高",
  ]);
  await expect(
    menu.getByRole("menuitemradio", { name: "最高", exact: true }),
  ).toBeFocused();
  for (const label of ["关闭", "极简", "低", "中", "高", "更高", "最高"]) {
    await page.keyboard.press("ArrowDown");
    await expect(
      menu.getByRole("menuitemradio", { name: label, exact: true }),
    ).toBeFocused();
  }
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  await expect(menu).toContainText("后续新调用生效");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(setting).toBeFocused();
  await setting.click();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(menu).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("thinking menu stays anchored and reachable across Chat and split layouts", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openMain(page, request, "思考菜单布局");
  const check = async () => {
    const trigger = thinkingButton(page),
      menu = page.getByRole("menu", {
        name: "Main 思考强度",
        exact: true,
      });
    await trigger.click();
    await expect(menu).toBeVisible();
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1280);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    const selected = menu.locator(
      '[role="menuitemradio"][aria-checked="true"]',
    );
    await expect(selected).toBeFocused();
    await page.getByText("思考强度", { exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(selected).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  };
  await check();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await check();
});

test("session picker starts in the current category, searches and sorts real sessions", async ({
  page,
  request,
}) => {
  const tag = `picker-${Date.now()}`;
  const beta = (await (
    await request.post("/api/projects/P-000000000001/sessions", { data: { name: `${tag} beta` } })
  ).json()) as ChatSession;
  const gamma = (await (
    await request.post("/api/projects/P-000000000001/sessions", { data: { name: `${tag} gamma` } })
  ).json()) as ChatSession;
  const alpha = await openMain(page, request, `${tag} alpha`);
  const { task } = await (await request.post("/__test/live/setup")).json();
  const taskSession = (await (
    await request.post("/api/projects/P-000000000001/sessions", { data: { taskId: task.id } })
  ).json()) as ChatSession;
  await openSessions(page);
  await expect(sessionTab(page, "main")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(sessionTab(page, "task")).toHaveAttribute(
    "aria-selected",
    "false",
  );
  await expect(page.locator('.session-row-open[aria-current="true"]')).toHaveAttribute(
    "data-session-id",
    alpha.id,
  );
  await page.getByLabel("搜索会话").fill(tag.toUpperCase());
  const snapshot = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot;
  const expected = snapshot.sessions
    .filter((row) => [alpha.id, beta.id, gamma.id].includes(row.id))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((row) => row.name);
  await expect(page.locator(".session-picker-list .session-row-name")).toHaveText(
    expected,
  );
  await expect(
    page.locator(".session-row").filter({ has: page.locator(`button[data-session-id="${beta.id}"]`) }).locator("time"),
  ).toHaveText(/^\d{2}:\d{2}$/);
  await expect(
    page.locator(".session-row").filter({ has: page.locator(`button[data-session-id="${alpha.id}"]`) }).locator("time"),
  ).toHaveText(/^\d{2}:\d{2}$/);
  await expect(
    page.locator(`button[data-session-id="${alpha.id}"] .session-current`),
  ).toBeVisible();
  await expect(page.locator('.session-categories')).toBeHidden();
  await page.getByLabel("搜索会话").fill("no-such-session");
  await expect(
    page.getByText("没有匹配的会话。可清空搜索或切换分类继续查找。"),
  ).toBeVisible();
  await page
    .getByLabel("搜索会话")
    .fill(task.id.slice(2, 12).toUpperCase());
  await expect(
    page.locator(`button[data-session-id="${taskSession.id}"]`),
  ).toBeVisible();
  await page.locator('.session-search button[aria-label="清空搜索"]').click();
  await expect(page.getByLabel("搜索会话")).toHaveValue("");
  await sessionTab(page, "task").click();
  await expect(
    page.locator(`button[data-session-id="${taskSession.id}"]`),
  ).toBeVisible();
  await sessionTab(page, "main").click();
  await expect(
    page.locator(`button[data-session-id="${alpha.id}"]`),
  ).toBeVisible();
});

test("session picker distinguishes an empty category from no search results", async ({
  page,
  request,
}) => {
  await openMain(page, request, "空分类会话");
  const real = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot;
  await page.route("**/api/projects/P-000000000001/snapshot", (route) =>
    route.fulfill({
      json: {
        ...real,
        sessions: real.sessions.filter((row) => row.target === "main"),
        busySessionIds: [],
      },
    }),
  );
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await openSessions(page);
  await sessionTab(page, "task").click();
  await expect(page.getByText("暂无 Task 会话。", { exact: true })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "搜索会话" });
  await search.fill("no-such-session");
  await expect(
    page.getByText("没有匹配的会话。可清空搜索或切换分类继续查找。"),
  ).toBeVisible();
  const clear = page.getByRole("button", { name: "清空搜索", exact: true });
  await expect(clear).toHaveCount(1);
  await clear.click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(page.getByRole("tab", { name: "Main 讨论" })).toHaveAttribute("aria-selected", "true");
  await sessionTab(page, "task").click();
  await expect(page.getByText("暂无 Task 会话。", { exact: true })).toBeVisible();
});

test("session picker restores focus and keeps drafts, attachments and background replies", async ({
  page,
  request,
}) => {
  const main = await openMain(page, request, "会话切换保留");
  const { task } = await (await request.post("/__test/live/setup")).json();
  const taskSession = (await (
    await request.post("/api/projects/P-000000000001/sessions", { data: { taskId: task.id } })
  ).json()) as ChatSession;
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("Main 的待用草稿 ");
  await input.pressSequentially("@READ");
  await expect(page.getByRole("option", { name: /README.md/ })).toBeVisible();
  await input.press("Enter");
  const reference = input.locator(".chat-reference");
  await expect(reference).toHaveText("@README.md");
  const referenceData = (await reference.getAttribute("data-reference"))!;
  expect(JSON.parse(referenceData)).toMatchObject({ kind: "file", path: "README.md" });
  await choose(page, [file("return-draft.md")]);
  await request.post(`/api/projects/P-000000000001/sessions/${main.id}/messages`, {
    data: { content: "fixture:chat:slow" },
  });
  await expect(
    page.getByRole("button", { name: "停止生成", exact: true }),
  ).toBeVisible();
  await openSessions(page);
  await page.locator('.session-trigger').click();
  await page.locator('.session-trigger').click();
  await expect(input.locator('.chat-reference')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '移除附件 return-draft.md', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '停止生成', exact: true })).toBeVisible();
  const currentRow = page.locator(`[data-session-row="${main.id}"]`);
  const currentTitle = currentRow.locator(".session-row-open");
  const search = page.getByRole("searchbox", { name: "搜索会话" });
  // The first user message can automatically name the live session.
  const query = "fixture:chat:slow";
  await expect(currentTitle).toContainText(query);
  await search.fill(query);
  await expect(currentTitle).toBeVisible();
  const toolbar = await openMainToolbar(currentRow);
  await expect(toolbar.getByRole("button")).toHaveCount(4);
  await expect(reference).toHaveAttribute("data-reference", referenceData);
  await more(currentRow).click();
  await expect(toolbar).toHaveCount(0);
  await expect(search).toHaveValue(query);
  await expect(currentTitle).toHaveAttribute("aria-current", "true");
  await expect(currentTitle.locator('[aria-label="回复中"]')).toBeVisible();
  await expect(input).toContainText("Main 的待用草稿");
  await expect(reference).toHaveText("@README.md");
  await expect(reference).toHaveAttribute("data-reference", referenceData);
  await expect(page.getByRole("button", { name: "移除附件 return-draft.md", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
  await search.clear();
  await sessionTab(page, "task").click();
  await page.getByRole("button", { name: "关闭会话列表", exact: true }).click();
  await expect(page.locator(".session-trigger")).toBeFocused();
  await expect(input).toContainText("Main 的待用草稿");
  await expect(input.locator('.chat-reference')).toHaveCount(1);
  await openSessions(page);
  await expect(sessionTab(page, "main")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator(".session-trigger")).toBeFocused();
  await selectSession(page, taskSession.id, "task");
  await expect(page.locator(".session-picker")).toBeVisible();
  await expect(page.locator(`button[data-session-id="${taskSession.id}"]`)).toHaveAttribute("aria-current", "true");
  await expect(input).toHaveJSProperty("textContent", "");
  expect(
    ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot)
      .busySessionIds,
  ).toContain(main.id);
  await openSessions(page);
  await expect(sessionTab(page, "task")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await sessionTab(page, "main").click();
  await page.locator(`button[data-session-id="${main.id}"]`).click();
  await expect(input).toContainText("Main 的待用草稿");
  await expect(input.locator('.chat-reference')).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "移除附件 return-draft.md", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
});

test("closing the session list returns to the latest messages", async ({
  page,
  request,
}) => {
  const session = (await (
    await request.post("/api/projects/P-000000000001/sessions", { data: { name: "会话滚动位置" } })
  ).json()) as ChatSession;
  for (let index = 0; index < 16; index++)
    await request.post(`/__test/messages/${session.id}`, {
      data: {
        type: "normal",
        content: `历史消息 ${String(index).padStart(2, "0")}：${"用于撑高消息区的正文内容。".repeat(6)}`,
      },
    });
  await openStoredSession(page, session, 420);
  const messages = page.getByLabel("聊天消息", { exact: true });
  await expect(messages).toContainText("历史消息 15");
  await messages.evaluate((element) => { element.scrollTop = 100; });
  const readingTop = await messages.evaluate(element => element.scrollTop);
  expect(readingTop).toBeGreaterThan(0);
  await page.locator('.session-trigger').click();
  await page.locator('.session-trigger').click();
  await expect.poll(() => messages.evaluate(element => element.scrollTop)).toBe(readingTop);
  await messages.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await openSessions(page);
  await page.getByRole("button", { name: "关闭会话列表", exact: true }).click();
  await expect
    .poll(async () =>
      messages.evaluate(
        (element) =>
          element.scrollTop + element.clientHeight >= element.scrollHeight - 2,
      ),
    )
    .toBe(true);
});

test("session picker scrolls independently and keeps long names usable at 360px", async ({
  page,
  request,
}, info) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const tag = `narrow-${Date.now()}`,
    long = "需要完整保留的长会话名称".repeat(4);
  for (let index = 0; index < 20; index++)
    await request.post("/api/projects/P-000000000001/sessions", {
      data: { name: `${tag} ${String(index).padStart(2, "0")} ${long}` },
    });
  await openMain(page, request, `${tag} current`);
  await openSessions(page);
  const list = page.locator(".session-picker-list");
  expect(
    await list.evaluate((element) => element.scrollHeight > element.clientHeight),
  ).toBe(true);
  expect(
    await list.evaluate((element) => getComputedStyle(element).overflowY),
  ).toBe("auto");
  const headerY = (await page.getByLabel("搜索会话").boundingBox())!.y;
  await list.hover();
  await page.mouse.wheel(0, 400);
  await expect
    .poll(async () => list.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  expect((await page.getByLabel("搜索会话").boundingBox())!.y).toBe(headerY);
  await expect(page.getByLabel("搜索会话")).toBeVisible();
  await expect(sessionTab(page, "main")).toBeVisible();
  await expect(
    page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await page.getByLabel("搜索会话").fill(`${tag} 11`);
  const row = page.locator(".session-picker-list .session-row").first();
  const timestamp = await row.locator(".session-row-time").getAttribute("title");
  expect(timestamp).toBeTruthy();
  await expect(row.locator('.session-row-open')).toHaveAttribute("title", `${tag} 11 ${long} · ${timestamp}`);
  const name = row.locator('.session-row-name'), time = row.locator('time');
  const metrics = await name.evaluate(el => ({ overflow: el.scrollWidth > el.clientWidth, whiteSpace: getComputedStyle(el).whiteSpace, ellipsis: getComputedStyle(el).textOverflow }));
  expect(metrics).toEqual({ overflow: true, whiteSpace: 'nowrap', ellipsis: 'ellipsis' });
  const nameBox = (await name.boundingBox())!, timeBox = (await time.boundingBox())!;
  expect(Math.abs(nameBox.y + nameBox.height / 2 - timeBox.y - timeBox.height / 2)).toBeLessThan(3);
  expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(timeBox.x);
  await page.screenshot({ path: info.outputPath('session-picker-360.png') });
  await row.locator('.session-row-open').focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".session-picker")).toHaveCount(0);
  await expect(page.locator(".session-trigger")).toBeFocused();
});

for (const width of [1280, 360]) {
  test(`multiline expansion preserves the draft and does not write at ${width}px`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    const a = await openMain(page, request);
    const input = page.getByRole("textbox", { name: "输入消息" });
    await expect(thinkingButton(page)).toBeVisible();
    const content =
      "第一行：调整任务列\n第二行：保留任务\n第三行：保持输入\n第四行：展开编辑";
    await input.fill(content);
    const automaticHeight = await input.evaluate((element) => element.clientHeight);
    expect(automaticHeight).toBeGreaterThan(48);
    await choose(page, [file("draft.md"), file("draft.ts")]);
    const writes: string[] = [];
    page.on("request", (event) => {
      if (event.method() === "POST") writes.push(event.url());
    });
    const beforeHeight = (await page.locator(".command-deck").boundingBox())!
      .height;
    await page
      .getByRole("button", { name: "展开多行输入", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "收起多行输入", exact: true }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      await input.evaluate(
        (element) =>
          element.clientHeight /
          parseFloat(getComputedStyle(element).lineHeight),
      ),
    ).toBeGreaterThanOrEqual(4);
    await expect(input).toBeFocused();
    await expect(input).toHaveJSProperty("innerText", content);
    await expect(page.locator(".draft-file")).toHaveCount(2);
    expect((await page.locator(".command-deck").boundingBox())!.height).toBe(
      beforeHeight,
    );
    await page
      .getByRole("button", { name: "收起多行输入", exact: true })
      .click();
    await expect(input).toHaveJSProperty("innerText", content);
    await expect.poll(() => input.evaluate((element) => element.clientHeight)).toBe(automaticHeight);
    expect(await input.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
    await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板" }).click();
    await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
    await expect(input).toHaveJSProperty("innerText", content);
    expect(writes).toEqual([]);
    await ensureSessions(page);
    await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }).click();
    await expect(
      page.getByRole("button", { name: "展开多行输入", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await input.fill("B 的草稿");
    await selectSession(page, a.id, "main");
    await expect(input).toHaveJSProperty("innerText", content);
    await expect(page.locator(".draft-file")).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: "展开多行输入", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
  });
}

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 1280, height: 720 },
  { width: 360, height: 720 },
]) {
  test(`Chat keeps composition controls visible at ${viewport.width}x${viewport.height}`, async ({
    page,
    request,
  }, info) => {
    await page.setViewportSize(viewport);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const main = await openMain(page, request);
    const input = page.getByRole("textbox", { name: "输入消息" });
    await expect(thinkingButton(page)).toBeEnabled();
    const empty = await page.locator(".composer").evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      fontSize: getComputedStyle(element.querySelector(".chat-editor")!).fontSize,
    }));
    expect(empty.height).toBeLessThanOrEqual(110);
    expect(empty.fontSize).toBe("14px");
    await page.screenshot({
      path: info.outputPath(`compact-empty-${viewport.width}.png`),
    });
    await input.fill("fixture:chat:layout");
    await input.press("Enter");
    await expect(page.locator(".message.assistant pre")).toBeVisible();
    await input.fill("fixture:chat:slow");
    await input.press("Enter");
    await expect(
      page.getByRole("button", { name: "停止生成", exact: true }),
    ).toBeVisible();
    await input.fill(
      "多行需求与代码参考 ".repeat(25) + "\n继续补充细节\n".repeat(40),
    );
    await page
      .getByRole("button", { name: "展开多行输入", exact: true })
      .click();
    const reference = await page.screenshot();
    await choose(page, [
      { name: "界面参考.png", mimeType: "image/png", buffer: reference },
      file("需求说明.md"),
      file("source.ts"),
      file("styles.css"),
      file("long-reference-".repeat(10) + ".js"),
    ]);
    for (const name of ["发送消息", "停止生成"]) {
      const control = page.getByRole("button", { name, exact: true });
      await expect(control).toBeVisible();
      const box = (await control.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(viewport.width);
    expect(
      await input.evaluate(
        (element) => element.scrollHeight > element.clientHeight,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`chat-${viewport.width}.png`),
    });
    await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板" }).click();
    await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
    await page.getByRole("button", { name: "停止生成", exact: true }).click();
    const { task } = await (await request.post("/__test/live/setup")).json();
    const session = await (
      await request.post("/api/projects/P-000000000001/sessions", { data: { taskId: task.id } })
    ).json();
    await selectSession(page, session.id, "task");
    await expect(
      page.getByRole("button", { name: "暂停任务", exact: true }),
    ).toBeVisible();
    await expect(thinkingButton(page)).toHaveCount(0);
    await input.fill("Task 执行细节\n".repeat(30));
    await page
      .getByRole("button", { name: "展开多行输入", exact: true })
      .click();
    await choose(page, [file("task-reference.md"), file("task-source.ts")]);
    const pause = page.getByRole("button", { name: "暂停任务", exact: true });
    {
      const control = page.locator(".session-trigger");
      await expect(control).toBeVisible();
      const box = (await control.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
    await expect(pause).toBeVisible();
    const pauseBox = (await pause.boundingBox())!;
    expect(pauseBox.y + pauseBox.height).toBeLessThanOrEqual(viewport.height);
    await page.keyboard.press("Tab");
    await pause.focus();
    expect(
      await pause.evaluate((element) => getComputedStyle(element).outlineStyle),
    ).toBe("solid");
    await page.screenshot({
      path: info.outputPath(`chat-task-${viewport.width}.png`),
    });
    await request.post(`/api/projects/P-000000000001/tasks/${task.id}/pause`);
    await request.post(`/api/projects/P-000000000001/sessions/${main.id}/stop`);
    expect(errors).toEqual([]);
  });
}

test("session avatars resolve the corresponding lead and update with real execution records", async ({ page, request }) => {
  const main = await openMain(page, request);
  const anotherMain = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "头像会话 B" } })).json() as ChatSession;
  const { task, other } = await (await request.post("/__test/live/setup")).json();
  const taskSession = await (await request.post("/api/projects/P-000000000001/sessions", { data: { taskId: task.id } })).json() as ChatSession;
  const otherSession = await (await request.post("/api/projects/P-000000000001/sessions", { data: { taskId: other.id } })).json() as ChatSession;
  await page.getByRole("textbox", { name: "输入消息" }).fill("Main 的独立草稿");
  const row = (id: string) => page.locator(`button[data-session-id="${id}"]`),
    header = page.locator(".deck-identity");
  const openPicker = async (category: "main" | "task") => {
    await openSessions(page);
    await sessionTab(page, category).click();
  };
  await openPicker("main");
  await expect(row(main.id).getByRole("img", { name: "Main 头像", exact: true })).toBeVisible();
  const mainStyle = await header.locator(".pixel-avatar").getAttribute("style"),
    anotherStyle = await row(anotherMain.id).locator(".pixel-avatar").getAttribute("style");
  await row(anotherMain.id).click();
  await expect(header.locator(".pixel-avatar")).toHaveAttribute("style", anotherStyle!);
  await openPicker("main");
  await row(main.id).click();
  await expect(header.locator(".pixel-avatar")).toHaveAttribute("style", mainStyle!);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent", "Main 的独立草稿");
  await openPicker("task");
  await expect(row(taskSession.id).getByRole("img", { name: "TaskLead 身份未记录" })).toBeVisible();
  await row(taskSession.id).click();
  await expect(header.getByRole("img", { name: "TaskLead 身份未记录" })).toBeVisible();
  const record = async (taskId: string, data: Record<string, unknown>) => {
    const response = await request.post(`/__test/live/${taskId}/identity`, { data });
    expect(response.ok()).toBe(true);
  };
  const current = { id: `${task.id}-current`, name: "Current Lead", role: "taskLead", status: "running", createdAt: "2026-01-01T00:00:00Z" };
  await record(task.id, current);
  await record(task.id, { id: `${task.id}-history`, name: "Recent Lead", role: "taskLead", status: "completed", createdAt: "2026-02-01T00:00:00Z" });
  await record(task.id, { id: `${task.id}-worker`, name: "Wrong Worker", role: "worker", status: "running", createdAt: "2026-03-01T00:00:00Z" });
  await record(task.id, { id: `${task.id}-foreign-session`, name: "Wrong Session", role: "taskLead", status: "running", sessionId: main.id, createdAt: "2026-04-01T00:00:00Z" });
  await record(other.id, { id: `${other.id}-lead`, name: "Other Lead", role: "taskLead", status: "running", createdAt: "2026-05-01T00:00:00Z" });
  await expect(header.getByRole("img", { name: "Current Lead 头像" })).toBeVisible();
  await openPicker("task");
  await expect(row(taskSession.id).getByRole("img", { name: "Current Lead 头像" })).toBeVisible();
  await expect(row(otherSession.id).getByRole("img", { name: "Other Lead 头像" })).toBeVisible();
  await page.getByRole("button", { name: "关闭会话列表", exact: true }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await request.post(`/__test/live/${task.id}/action`, { data: { role: "taskLead", label: "Current lead log" } });
  const logAvatar = page.locator(`.task-card[data-task-id="${task.id}"] .card-log .pixel-avatar`);
  await expect(logAvatar).toBeVisible();
  await expect(header.locator(".pixel-avatar")).toHaveAttribute("style", (await logAvatar.getAttribute("style"))!);
  await record(task.id, { ...current, status: "completed" });
  await expect(header.getByRole("img", { name: "Recent Lead 头像" })).toBeVisible();
  await openPicker("task");
  await expect(row(taskSession.id).getByRole("img", { name: "Recent Lead 头像" })).toBeVisible();
  await sessionTab(page, "main").click();
  await row(main.id).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent", "Main 的独立草稿");
});

async function expectSessionTitleHint(page: Page, name: string, identity: string) {
  const trigger = page.locator(".session-trigger");
  const hint = trigger.locator(".tool-hint");
  await expect(trigger).toHaveAccessibleName(`会话列表: ${name}, ${identity}${await trigger.locator(".deck-activity").count() ? " · 回复中" : ""}`);
  await expect(trigger.locator(".deck-context b")).not.toHaveAttribute("title");
  await page.keyboard.press("Tab");
  await trigger.focus();
  await expect(trigger).toBeFocused();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText(`会话列表: ${name}`);
  await expect(page.locator(".tool-hint:visible")).toHaveCount(1);
}

for (const target of ["main", "task"] as const) {
  test(`${target} conversation header keeps window controls separate across responsive layouts`, async ({ page, request }, info) => {
    let session: ChatSession, identity: string;
    if (target === "main") {
      session = await openMain(page, request, "需要保持标题与窗口操作分开的长会话名称".repeat(5));
      identity = "Main";
    } else {
      const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
      session = await (await request.post('/api/projects/P-000000000001/sessions', { data: { taskId: setup.task.id, name: '需要保持任务标题与操作分开的长会话名称'.repeat(5) } })).json() as ChatSession;
      identity = `TaskLead · ${setup.task.id.slice(0, 10)}`;
      await page.addInitScript(id => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: id, expanded: true, height: 420, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })), session.id);
      await page.goto("/projects/P-000000000001");
      await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
    }
    const checkHeader = async () => {
      const title = page.locator(".deck-context b"), context = page.locator(".deck-context"), controls = page.locator(".deck-controls"), status = page.locator(".deck-activity");
      await expect(title).toHaveText(session.name);
      await expectSessionTitleHint(page, session.name, identity);
      await expect(page.locator('.deck-recipient')).toHaveText(identity);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      const t = (await title.boundingBox())!, c = (await context.boundingBox())!, buttons = (await controls.boundingBox())!, pane = (await page.locator(".command-deck").boundingBox())!;
      expect(t.width).toBeGreaterThan(target === "main" ? 15 : 60);
      expect(t.x + t.width).toBeLessThanOrEqual(c.x + c.width + .5);
      expect(c.x + c.width).toBeLessThanOrEqual(buttons.x);
      expect(buttons.x + buttons.width).toBeLessThanOrEqual(pane.x + pane.width);
      if (await status.isVisible()) {
        const s = (await status.boundingBox())!;
        expect(t.y + t.height).toBeLessThanOrEqual(s.y + 1);
        expect(s.x + s.width).toBeLessThanOrEqual(buttons.x);
      }
    };
    let started = false;
    try {
      for (const busy of [false, true]) {
        if (busy) {
          await request.post(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { data: { content: target === "main" ? "fixture:chat:slow" : "fixture:conversation:slow" } });
          started = true;
          await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
          await expect(page.locator('.deck-activity')).toHaveText('回复中');
          if (target === 'main') session = ((await (await request.get('/api/projects/P-000000000001/snapshot')).json()) as Snapshot).sessions.find(row => row.id === session.id)!;
        }
        for (const width of [1280, 768, 600, 360]) {
          await page.setViewportSize({ width, height: 720 });
          await checkHeader();
          if (busy && width === 360) await page.screenshot({ path: info.outputPath(`${target}-360-busy.png`) });
        }
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.getByRole("button", { name: "与任务看板并排" }).click();
        const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
        await divider.focus(); for (let i = 0; i < 3; i++) await divider.press("ArrowLeft");
        await expect(divider).toHaveAttribute("aria-valuenow", "320");
        await checkHeader();
        if (busy) await page.screenshot({ path: info.outputPath(`${target}-split-320-busy.png`) });
        await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
        await checkHeader();
      }
    } finally { if (started) await request.post(`/api/projects/P-000000000001/sessions/${session.id}/stop`); }
  });
}

for (const locale of ['zh', 'en'] as const) {
  test(`icon-only chat controls retain ${locale} labels and keyboard operation`, async ({ page, request }) => {
    await openMain(page, request);
    await page.evaluate(language => localStorage.setItem('pidone.language', language), locale);
    await page.reload();
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    const labels = locale === 'zh'
      ? { split: '与任务看板并排', exit: '退出并排', list: '会话列表', create: '新建 Main 会话', close: '关闭会话列表', clear: '清空搜索', search: '搜索会话' }
      : { split: 'Split with task board', exit: 'Exit split view', list: 'Session list', create: 'New Main conversation', close: 'Close session list', clear: 'Clear search', search: 'Search sessions' };
    const button = (name: string) => page.getByRole('button', { name, exact: true }).and(page.locator('button[aria-label]'));
    const check = async (name: string, title = name, within: Page | Locator = page) => {
      const control = within.getByRole('button', { name, exact: true }).and(page.locator('button[aria-label]'));
      const scope = control.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " tool-hint-scope ")][1]');
      await expect(control).not.toHaveAttribute('title');
      await expect(control.locator('svg')).toHaveCount(1);
      await expect(control.locator('> :not(svg)')).toHaveCount(1);
      const before = await scope.boundingBox();
      const hit = (await control.boundingBox())!;
      expect(Math.min(hit.width, hit.height)).toBeGreaterThanOrEqual(24);
      await page.keyboard.press('Tab');
      await control.focus();
      await expect(control).toBeFocused();
      expect(await control.evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe('none');
      const hint = control.locator('.tool-hint');
      await expect(hint).toHaveText(title);
      await expect(hint).toBeVisible();
      await expect(page.locator('.tool-hint:visible')).toHaveCount(1);
      expect(await scope.boundingBox()).toEqual(before);
      expect(await control.boundingBox()).toEqual(hit);
      const box = (await hint.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      const overlaps = await hint.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return Array.from(el.closest('.command-deck')!.querySelectorAll('.deck-head button, .session-picker-head button, .session-search button, .session-search input'))
          .some(control => {
            const other = control.getBoundingClientRect();
            return Math.min(rect.right, other.right) - Math.max(rect.left, other.left) > 0.5 &&
              Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top) > 0.5;
          });
      });
      expect(overlaps).toBe(false);
    };
    await check(labels.split);
    await expect(button(labels.split).locator('.lucide-panel-left-open')).toBeVisible();
    await page.keyboard.press('Enter');
    await check(labels.exit);
    await expect(button(labels.exit).locator('.lucide-panel-left-close')).toBeVisible();
    await page.keyboard.press('Enter');
    // Exiting split lands on the work view; return to Chat.
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    if (await page.locator(".session-picker").isVisible()) await page.locator(".session-trigger").click();
    await expect(page.locator(".session-trigger")).toHaveAccessibleName(new RegExp(labels.list));
    await page.keyboard.press("Tab");
    await page.locator(".session-trigger").focus();
    await expect(page.locator(".session-trigger")).toBeFocused();
    expect(await page.locator(".session-trigger").evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe("none");
    await page.keyboard.press('Enter');
    await check(labels.create, labels.create, page.locator(".session-picker"));
    await check(labels.close);
    await page.getByLabel(labels.search).fill('query');
    await check(labels.clear);
    await page.keyboard.press('Enter');
    await expect(page.getByLabel(labels.search)).toHaveValue('');
    await button(labels.close).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.session-picker')).toHaveCount(0);
    await expect(page.locator('.session-trigger')).toBeFocused();
    await page.setViewportSize({ width: 360, height: 720 });
    if (await page.locator(".session-picker").isVisible()) await page.locator(".session-trigger").click();
    await expect(page.locator(".session-trigger")).toHaveAccessibleName(new RegExp(labels.list));
    await page.keyboard.press("Tab");
    await page.locator(".session-trigger").focus();
    await expect(page.locator(".session-trigger")).toBeFocused();
    expect(await page.locator(".session-trigger").evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe("none");
    await page.keyboard.press('Enter');
    await check(labels.create, labels.create, page.locator(".session-picker"));
    await check(locale === 'zh' ? '返回当前对话' : 'Return to conversation');
    const search = page.getByLabel(labels.search);
    await search.fill('query');
    await check(labels.clear);
    await search.focus();
    await search.dispatchEvent('compositionstart', { data: '组字' });
    await search.press('Escape');
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('query');
    await search.dispatchEvent('compositionend', { data: '组字' });
    await search.press('Escape');
    await expect(page.locator('.session-picker')).toHaveCount(0);
    await expect(page.locator('.session-trigger')).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
}

test("minimum-width Task sidebar keeps reply status separate from its full identity", async ({ page, request }) => {
  const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
  await page.addInitScript(id => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: id, expanded: true, height: 420, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })), setup.session.id);
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await divider.focus(); for (let i = 0; i < 3; i++) await divider.press("ArrowLeft");
  await expect(divider).toHaveAttribute("aria-valuenow", "320");
  try {
    await request.post(`/api/projects/P-000000000001/sessions/${setup.session.id}/messages`, { data: { content: "fixture:conversation:slow" } });
    await expect(page.locator(".deck-activity")).toHaveText("回复中");
    const title = page.locator(".deck-context b");
    const identity = `TaskLead · ${setup.task.id.slice(0, 10)}`;
    await expect(title).toHaveText(setup.session.name);
    await expect(page.locator('.deck-recipient')).toHaveText(identity);
    const region = (await page.locator(".deck-context").boundingBox())!, text = (await title.boundingBox())!, status = (await page.locator(".deck-activity").boundingBox())!, controls = (await page.locator(".deck-controls").boundingBox())!;
    expect(text.x + text.width).toBeLessThanOrEqual(region.x + region.width + .5);
    expect(text.y + text.height).toBeLessThanOrEqual(status.y + 1);
    expect(status.x + status.width).toBeLessThanOrEqual(controls.x);
    await expectSessionTitleHint(page, setup.session.name, identity);
  } finally { await request.post(`/api/projects/P-000000000001/sessions/${setup.session.id}/stop`); }
  expect((await (await request.get(`/api/projects/P-000000000001/tasks/${setup.task.id}`)).json()).status).toBe("paused");
});

test("board scroll remains local and reachable with a long task list", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (let i = 0; i < 12; i++) await request.post("/__test/chat/task", { data: { status: "paused" } });
  const session = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("滚动保留草稿"); await choose(page, [file("scroll-reference.md")]);
  const board = page.locator(".board");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板" }).click();
  await expect(board.locator(".task-card").first()).toBeVisible();
  const wide = await board.evaluate(el => ({ client: el.clientWidth, scroll: el.scrollWidth, widths: [...el.querySelectorAll(".column")].map(n => n.getBoundingClientRect().width) }));
  expect(wide.scroll).toBe(wide.client);
  expect(Math.max(...wide.widths) - Math.min(...wide.widths)).toBeLessThan(1);
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await divider.focus(); for (let i = 0; i < 30; i++) await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", (await divider.getAttribute("aria-valuemax"))!);
  const toolbarBefore = await page.locator(".task-toolbar").boundingBox();
  const deckBefore = await page.locator(".command-deck").boundingBox();
  const metrics = await board.evaluate(el => ({ client: el.clientWidth, scroll: el.scrollWidth, height: el.clientHeight, scrollHeight: el.scrollHeight, bottom: el.getBoundingClientRect().bottom, widths: [...el.querySelectorAll(".column")].map(n => n.getBoundingClientRect().width) }));
  expect(metrics.scroll).toBeGreaterThan(metrics.client);
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.height);
  expect(metrics.bottom).toBeLessThanOrEqual(900);
  expect(Math.min(...metrics.widths)).toBeGreaterThanOrEqual(260);
  expect(Math.max(...metrics.widths) - Math.min(...metrics.widths)).toBeLessThan(1);
  await board.focus();
  for (let i = 0; i < 50; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => board.evaluate(el => Math.abs(el.scrollWidth - el.clientWidth - el.scrollLeft))).toBeLessThanOrEqual(1);
  for (let i = 0; i < 50; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(() => board.evaluate(el => el.scrollLeft)).toBe(0);
  await board.hover();
  await page.mouse.wheel(2000, 0);
  await expect.poll(() => board.evaluate(el => Math.abs(el.scrollWidth - el.clientWidth - el.scrollLeft))).toBeLessThanOrEqual(1);
  expect(await board.evaluate(el => el.scrollTop)).toBe(0);
  expect(await page.locator(".task-toolbar").boundingBox()).toEqual(toolbarBefore);
  expect(await page.locator(".command-deck").boundingBox()).toEqual(deckBefore);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
  await expect(input).toHaveJSProperty("innerText", "滚动保留草稿");
  await expect(page.getByRole("button", { name: "移除附件 scroll-reference.md" })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pidone-ui:P-000000000001")!).state.sessionId)).toBe(session.id);
  await page.screenshot({ path: info.outputPath("long-board.png") });
  const trigger = page.locator(".task-search-trigger");
  if (await trigger.isVisible()) await trigger.click();
  const search = page.getByRole("searchbox", { name: "搜索任务" });
  await search.fill("不存在的任务");
  await expect(board.locator(".task-card")).toHaveCount(0);
  await search.fill("");
  if (await page.locator(".close-task-search").isVisible()) await page.locator(".close-task-search").click();
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(page.locator(".workspace-evolution")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 360, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("placement and D1 toolbar operations do not stop an in-flight Main response", async ({ page, request }) => {
  const session = await openMain(page, request, "侧栏运行中");
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("fixture:chat:slow"); await input.press("Enter");
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
  const writes: string[] = [];
  page.on("request", r => { if (r.method() === "POST") writes.push(r.url()); });
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "项目文件" }).click();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
  expect(writes).toEqual([]);
  expect((await (await request.get("/api/projects/P-000000000001/snapshot")).json()).busySessionIds).toContain(session.id);
  await input.fill("下一条草稿");
  await page.setViewportSize({ width: 360, height: 720 });
  await expect(input).toHaveJSProperty("textContent", "下一条草稿");
  for (const name of ["停止生成", "发送消息"]) {
    const r = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(r.x + r.width).toBeLessThanOrEqual(360); expect(r.y + r.height).toBeLessThanOrEqual(720);
  }
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toHaveCount(0);
  await expect(input).toHaveJSProperty("textContent", "下一条草稿");
});

test("complete history retains read failure feedback and retry", async ({ page, request }) => {
  let fail = true;
  await page.route(/\/api\/projects\/P-000000000001\/sessions\/[^/]+\/messages$/, route =>
    route.request().method() === "GET" && fail
      ? route.fulfill({ status: 500, json: { message: "受控读取失败" } })
      : route.continue(),
  );
  await openMain(page, request);
  const historyError = page.locator(".messages .chat-notice").and(page.getByRole("alert")).filter({ hasText: "消息读取失败：受控读取失败" });
  await expect(historyError).toBeVisible();
  fail = false;
  await historyError.getByRole("button", { name: "重新读取", exact: true }).click();
  await expect(historyError).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "从一个交付目标开始。", exact: true })).toBeVisible();
});

for (const target of ["main", "taskLead"] as const) {
  test(`Skill candidates stay in the ${target} role scope and support compact selection`, async ({ page, request }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const prefix = `popup-${target === "main" ? "main" : "lead"}`;
    const createSkill = async (name: string, description: string) => {
      const response = await request.post("/api/projects/P-000000000001/agent-resources/skills", { data: { name, description } });
      expect(response.ok()).toBeTruthy();
      return response.json();
    };
    const longName = `${prefix}-${"a".repeat(40)}`;
    const first = await createSkill(longName, "A very long description ".repeat(20));
    const second = await createSkill(`${prefix}-second`, "Second selected description");
    const other = await createSkill(`${prefix}-other-role`, "Other role description");
    const unselected = await createSkill(`${prefix}-unselected`, "Not selected description");
    for (const [skill, role] of [[first, target], [second, target], [other, target === "main" ? "taskLead" : "main"]] as const) {
      const response = await request.post(`/api/projects/P-000000000001/agent-resources/roles/${role}/skills`, { data: { skillId: skill.id, selected: true, expectedVersion: skill.selectionVersion } });
      expect(response.ok()).toBeTruthy();
    }
    let session: ChatSession;
    if (target === "main") session = await openMain(page, request);
    else {
      const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
      session = setup.session;
      await openStoredSession(page, session);
    }
    const input = page.getByRole("textbox", { name: "输入消息" });
    const menu = page.getByRole("listbox", { name: "输入候选" });
    let sends = 0;
    page.on("request", event => { if (event.method() === "POST" && event.url().endsWith(`/sessions/${session.id}/messages`)) sends++; });
    await input.fill(`$${prefix}`);
    await expect(menu.getByRole("option")).toHaveCount(2);
    await expect(menu).toContainText(first.name);
    await expect(menu).toContainText(second.name);
    await expect(menu).not.toContainText(other.name);
    await expect(menu).not.toContainText(unselected.name);
    await expect(menu.locator(".chat-candidates-title")).toHaveCount(0);
    await expect(menu.locator(":scope > :not([role=option])")).toHaveCount(0);
    const longOption = menu.getByRole("option", { name: new RegExp(longName) });
    const geometry = await longOption.evaluate(element => {
      const name = element.querySelector("strong")!, description = element.querySelector("small")!;
      const box = element.getBoundingClientRect(), nameBox = name.getBoundingClientRect(), descriptionBox = description.getBoundingClientRect();
      return { right: box.right, nameBottom: nameBox.bottom, descriptionTop: descriptionBox.top, nameOverflow: name.scrollWidth > name.clientWidth, descriptionOverflow: description.scrollWidth > description.clientWidth, ellipsis: getComputedStyle(name).textOverflow === "ellipsis" && getComputedStyle(description).textOverflow === "ellipsis" };
    });
    expect(geometry.right).toBeLessThanOrEqual(360);
    expect(geometry.descriptionTop).toBeGreaterThanOrEqual(geometry.nameBottom);
    expect(geometry.nameOverflow && geometry.descriptionOverflow && geometry.ellipsis).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(menu.getByRole("option", { selected: true })).toHaveCount(1);
    await input.press("ArrowDown");
    const selectedText = await menu.getByRole("option", { selected: true }).locator("strong").innerText();
    await input.press("Enter");
    await expect(input.locator(".chat-reference")).toHaveText(`$${selectedText}`);
    expect(sends).toBe(0);
    await input.fill(`$${prefix}-second`);
    await expect(menu.getByRole("option")).toHaveCount(1);
    await input.press("Tab");
    await expect(input.locator(".chat-reference")).toHaveText(`$${second.name}`);
    await input.fill(`$${prefix}-second`);
    await expect(menu.getByRole("option")).toHaveCount(1);
    await menu.getByRole("option").click();
    await expect(input.locator(".chat-reference")).toHaveText(`$${second.name}`);
    await input.fill(`$${prefix}-other`);
    await expect(menu).toContainText("没有匹配的候选");
    await input.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(input).toHaveJSProperty("textContent", `$${prefix}-other`);
    await input.fill(`$${prefix}-second`);
    await expect(menu.getByRole("option")).toHaveCount(1);
    await input.dispatchEvent("compositionstart", { data: "中文" });
    await input.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true, cancelable: true });
    await expect(input.locator(".chat-reference")).toHaveCount(0);
    await expect(menu).toBeVisible();
    expect(sends).toBe(0);
    await input.dispatchEvent("compositionend", { data: "中文" });
  });
}

test("Skill candidate search errors remain visible without menu chrome", async ({ page, request }) => {
  await openMain(page, request);
  await page.route("**/candidates?kind=skill&*", route => route.fulfill({ status: 500, json: { message: "failed" } }));
  await page.getByRole("textbox", { name: "输入消息" }).fill("$failure");
  const menu = page.getByRole("listbox", { name: "输入候选" });
  await expect(menu).toHaveText("候选搜索不可用");
  await expect(menu.locator(".chat-candidates-title")).toHaveCount(0);
});

test("inline file and Skill references survive reload and send together", async ({ page, request }) => {
  const session = await openMain(page, request, "Shortcut test", true);
  const skill = await (await request.post("/api/projects/P-000000000001/agent-resources/skills", { data: { name: "shortcut-review", description: "Review the current change." } })).json();
  await request.post("/api/projects/P-000000000001/agent-resources/roles/main/skills", { data: { skillId: skill.id, selected: true, expectedVersion: skill.selectionVersion } });
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("请看 ");
  await input.pressSequentially("@READ");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText("README.md");
  await input.press("Enter");
  await input.pressSequentially(" 和 $shortcut");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText("shortcut-review");
  await input.press("Enter");
  await expect(input.locator(".chat-reference")).toHaveCount(2);
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(input.locator(".chat-reference")).toHaveCount(2);
  await choose(page, [file("reference.txt")]);
  const posted = page.waitForRequest((event) => event.method() === "POST" && event.url().endsWith(`/sessions/${session.id}/messages`));
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const body = (await posted).postDataJSON();
  expect(body.references).toHaveLength(2);
  expect(body.attachments).toHaveLength(1);
  await expect(input).toHaveJSProperty("textContent", "");
  const messages = await (await request.get(`/api/projects/P-000000000001/sessions/${session.id}/messages`)).json();
  expect(messages.some((message: { content: string }) => message.content.includes("@README.md") && message.content.includes("$shortcut-review"))).toBe(true);
});

test("inline references can be inserted in the middle and removed atomically", async ({ page, request }) => {
  await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("前文 后文");
  const point = await input.evaluate((element) => {
    const range = document.createRange();
    range.setStart(element.firstChild!, 3);
    range.setEnd(element.firstChild!, 4);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + 1, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await input.pressSequentially("@READ");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText("README.md");
  await input.press("Enter");
  await expect(input).toHaveJSProperty("textContent", "前文 @README.md后文");
  await expect(input.locator(".chat-reference")).toHaveCount(1);
  await input.press("Backspace");
  await expect(input.locator(".chat-reference")).toHaveCount(0);
  await expect(input).toHaveJSProperty("textContent", "前文 后文");
});

test("slash shortcuts open existing workbench actions and preserve other input", async ({ page, request }) => {
  const session = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  const sent: string[] = [];
  page.on("request", (event) => { if (event.method() === "POST" && event.url().endsWith(`/sessions/${session.id}/messages`)) sent.push(event.postData()!); });
  await input.fill("/ne");
  await input.press("Tab");
  await expect(input).toHaveJSProperty("textContent", "/new");
  await input.press("Escape");
  await input.fill("/model other text");
  await input.press("Enter");
  await expect(composerAlert(page)).toContainText("单独执行");
  await expect(input).toHaveJSProperty("textContent", "/model other text");
  await input.fill("/resume");
  await input.press("Enter");
  await expect(page.getByRole("complementary", { name: "会话列表" })).toBeVisible();
  expect(sent).toHaveLength(0);
});

test("reference drafts stay with their session through rejection and delayed acceptance", async ({ page, request }) => {
  const first = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("@READ");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText("README.md");
  await input.press("Enter");
  let release!: () => void;
  let gate = new Promise<void>((resolve) => { release = resolve; });
  let reject = true;
  await page.route(`**/api/projects/P-000000000001/sessions/${first.id}/messages`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await gate;
    return reject ? route.fulfill({ status: 400, json: { message: "引用已失效" } }) : route.continue();
  });
  await input.press("Enter");
  await ensureSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }).click();
  await input.fill("第二个草稿");
  release();
  await selectSession(page, first.id, "main");
  await expect(composerAlert(page)).toContainText("引用已失效");
  await expect(input.locator(".chat-reference")).toHaveCount(1);
  reject = false;
  gate = new Promise<void>((resolve) => { release = resolve; });
  await input.press("Enter");
  await input.pressSequentially(" 新内容");
  release();
  await expect(input).toContainText("新内容");
  await expect(input.locator(".chat-reference")).toHaveCount(1);
});

test("shortcut menu supports dismissal, commands, and legacy slash messages", async ({ page, request }) => {
  const session = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("/mo");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toBeVisible();
  await input.press("Escape");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toHaveCount(0);
  await expect(input).toHaveJSProperty("textContent", "/mo");
  await input.fill("/model");
  await input.press("Enter");
  await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "模型", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await input.fill("/thinking");
  await input.press("Enter");
  await expect(page.getByRole("menu", { name: "Main 思考强度" })).toBeVisible();
  await page.keyboard.press("Escape");
  await input.fill("/custom-command");
  const posted = page.waitForRequest((event) => event.method() === "POST" && event.url().endsWith(`/sessions/${session.id}/messages`));
  await input.press("Enter");
  expect((await posted).postDataJSON().content).toBe("/custom-command");
});

for (const layout of ["chat"] as const) {
  test(`shortcut candidates remain usable at 360px in ${layout} layout`, async ({ page, request }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openMain(page, request);
    const input = page.getByRole("textbox", { name: "输入消息" });
    await input.fill("@READ");
    const option = page.getByRole("option", { name: /README.md/ });
    await expect(option).toBeVisible();
    await option.click();
    await expect(input.locator(".chat-reference")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "发送消息", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("Tab completes new and Enter opens a new Main without sending", async ({ page, request }) => {
  const session = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("/ne");
  await input.press("Tab");
  await input.press("Enter");
  await expect.poll(async () => ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot).sessions.filter((item) => item.target === "main").length).toBeGreaterThan(1);
  await expect(input).toHaveJSProperty("textContent", "");
  expect(await (await request.get(`/api/projects/P-000000000001/sessions/${session.id}/messages`)).json()).toEqual([]);
});

for (const target of ["main", "taskLead"] as const) {
  test(`actual ${target} Chat delivers references and attachment to its Agent`, async ({ page, request }) => {
    const skill = await (await request.post("/api/projects/P-000000000001/agent-resources/skills", { data: { name: `acceptance-${target === "main" ? "main" : "lead"}`, description: `Acceptance instruction for ${target}` } })).json();
    await request.post(`/api/projects/P-000000000001/agent-resources/roles/${target}/skills`, { data: { skillId: skill.id, selected: true, expectedVersion: skill.selectionVersion } });
    let session: ChatSession;
    let taskId: string | null = null;
    if (target === "main") session = await openMain(page, request, "Reference acceptance");
    else {
      const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
      session = setup.session; taskId = setup.task.id;
      await page.addInitScript((id) => { if (!localStorage.getItem("pidone-ui:P-000000000001")) localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })); }, session.id);
      await page.goto("/projects/P-000000000001");
      await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
    }
    const input = page.getByRole("textbox", { name: "输入消息" });
    await input.fill("请参考 "); await input.pressSequentially("@READ");
    await expect(page.getByRole("option", { name: /README.md/ })).toBeVisible(); await input.press("Enter");
    await input.pressSequentially(` 和 $acceptance-${target === "main" ? "main" : "lead"}`);
    await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText(skill.name); await input.press("Enter");
    await choose(page, [file(`acceptance-${target}.txt`)]);
    await input.press("Enter");
    await expect.poll(async () => (await (await request.get(`/__test/chat/${session.id}/inputs`)).json()).length).toBe(1);
    const [run] = await (await request.get(`/__test/chat/${session.id}/inputs`)).json();
    expect(run).toMatchObject({ sessionId: session.id, taskId, role: target });
    expect(run.text).toContain(`${run.cwd}/README.md`);
    expect(run.text).toContain(`Acceptance instruction for ${target}`);
    expect(run.text).toContain(`acceptance-${target}.txt`);
    await page.reload();
    await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
    const sent = page.locator(".message.user").filter({ hasText: "@README.md" });
    await expect(sent).toHaveCount(1);
    await expect(sent).toContainText(`$${skill.name}`);
    await expect(sent).toContainText(`acceptance-${target}.txt`);
  });
}

test("multiline typing preserves the caret and supports a reference on the next line", async ({ page, request }) => {
  const session = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.click();
  await input.pressSequentially("first");
  await input.press("Shift+Enter");
  await input.pressSequentially("second ");
  await input.pressSequentially("@READ");
  await expect(page.getByRole("option", { name: /README.md/ }).first()).toBeVisible();
  await input.press("Enter");
  await expect(input.locator(".chat-reference")).toHaveCount(1);
  const draft = await page.evaluate((id) => JSON.parse(localStorage.getItem("pidone-ui:P-000000000001")!).state.drafts[id], session.id);
  expect(draft).toBe("first\nsecond @README.md");
});

test("auto-growing floating Main composer follows wrapping, paste, deletion and send", async ({ page, request }) => {
  await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  const height = () => input.evaluate(element => element.getBoundingClientRect().height);
  const empty = await height();
  await input.fill("短句");
  expect(await height()).toBeCloseTo(empty, 0);
  await input.fill("自然折行内容".repeat(35));
  await expect.poll(height).toBeGreaterThan(empty * 2);
  await expect(page.getByLabel("聊天消息", { exact: true })).toBeVisible();
  await input.fill("");
  await input.click();
  await input.evaluate(element => {
    const data = new DataTransfer();
    data.setData("text/plain", "粘贴第一行\n第二行\n第三行\n第四行");
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect.poll(height).toBeGreaterThan(empty * 2);
  await input.fill("短");
  await expect.poll(height).toBeCloseTo(empty, 0);
  await input.press("Shift+Enter");
  await input.pressSequentially("第二行");
  await expect.poll(height).toBeGreaterThan(empty);
  await page.getByRole("button", { name: "展开多行输入", exact: true }).click();
  await expect(input).toHaveJSProperty("textContent", "短\n第二行");
  await page.getByRole("button", { name: "收起多行输入", exact: true }).click();
  await input.press("Enter");
  await expect(input).toHaveJSProperty("textContent", "");
  await expect.poll(height).toBeCloseTo(empty, 0);
});

test("auto-growing narrow floating Main keeps scrolling and stop controls usable", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("fixture:chat:slow");
  await input.press("Enter");
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
  await input.fill("长文内容\n".repeat(100));
  await expect.poll(() => input.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await input.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect.poll(() => input.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  for (const name of ["选择文件", "展开多行输入", "停止生成", "发送消息"]) {
    const button = page.getByRole("button", { name, exact: true });
    await expect(button).toBeEnabled();
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
  }
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toHaveCount(0);
  await expect(input).toContainText("长文内容");
});

test("auto-growing Task sidebar reflows on resize and keeps narrow toolbar usable", async ({ page, request }) => {
  const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
  await page.addInitScript(id => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({
    state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0,
  })), setup.session.id);
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const input = page.getByRole("textbox", { name: "输入消息" });
  const height = () => input.evaluate(element => element.getBoundingClientRect().height);
  await input.fill("自然折行重排".repeat(25));
  const narrow = await height();
  const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await divider.focus();
  for (let i = 0; i < 8; i++) await divider.press("ArrowRight");
  await expect.poll(height).toBeLessThan(narrow);
  await page.setViewportSize({ width: 360, height: 720 });
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await input.fill("长文内容\n".repeat(100));
  await expect.poll(() => input.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  const metrics = await input.evaluate(element => ({ before: element.scrollTop, max: element.scrollHeight - element.clientHeight }));
  expect(metrics.max).toBeGreaterThan(0);
  await input.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect.poll(() => input.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  for (const name of ["选择文件", "展开多行输入", "发送消息"]) {
    const button = page.getByRole("button", { name, exact: true });
    await expect(button).toBeEnabled();
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
  }
  await choose(page, [file("narrow.txt")]);
  await expect(page.getByRole("button", { name: "移除附件 narrow.txt" })).toBeVisible();
  await input.fill("短");
  await expect.poll(() => input.evaluate(element => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
});

test("narrow running Task sidebar keeps pause usable with a long draft", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const { task } = await (await request.post("/__test/live/setup")).json();
  const session = await (await request.post("/api/projects/P-000000000001/sessions", { data: { taskId: task.id } })).json();
  await openStoredSession(page, session);
  const input = page.getByRole("textbox", { name: "输入消息" });
  const draft = "正在执行的任务补充内容\n".repeat(100);
  await input.fill(draft);
  await expect.poll(() => input.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await choose(page, [file("running-task.txt")]);
  const pause = page.getByRole("button", { name: "暂停任务", exact: true });
  await expect(pause).toBeEnabled();
  const box = (await pause.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  await expect(input).toContainText("正在执行的任务补充内容");
  await expect(page.getByRole("button", { name: "移除附件 running-task.txt" })).toBeVisible();
  await pause.click();
  await expect.poll(async () => (await (await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)).json()).status).toBe("paused");
});

test("pasting multiline text leaves the caret after its final newline", async ({ page, request }) => {
  await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.click();
  await input.evaluate((element) => {
    const data = new DataTransfer();
    data.setData("text/plain", "first\n");
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await input.pressSequentially("second");
  await expect(input).toHaveJSProperty("textContent", "first\nsecond");
});

test("candidate menu stays visible at the top of the viewport and scrolls its keyboard selection", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const session = (await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "菜单位置" } })).json()) as ChatSession;
  await page.addInitScript((id) => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: id, expanded: false, height: 420, drafts: {}, offset: { x: 0, y: -1000 } }, version: 0 })), session.id);
  await page.route("**/candidates?*", (route) => route.fulfill({ json: Array.from({ length: 15 }, (_, i) => ({ name: `file${i}`, path: `dir/file${i}`, workspace: "/tmp" })) }));
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("@");
  const menu = page.getByRole("listbox", { name: "输入候选" });
  await expect(menu.getByRole("option")).toHaveCount(15);
  await expect(menu.getByRole("option").first()).toHaveCSS("border-radius", "7px");
  const bounds = (await menu.boundingBox())!;
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(720);
  for (let n = 0; n < 10; n++) await input.press("ArrowDown");
  const selected = menu.locator('[role="option"][aria-selected="true"]');
  await expect(selected).toHaveCount(1);
  const option = (await selected.boundingBox())!;
  const visible = (await menu.boundingBox())!;
  expect(option.y).toBeGreaterThanOrEqual(visible.y);
  expect(option.y + option.height).toBeLessThanOrEqual(visible.y + visible.height);
});

test("new command keeps its draft after a failed creation", async ({ page, request }) => {
  await openMain(page, request);
  await page.route("**/api/projects/P-000000000001/sessions", (route) => route.request().method() === "POST" ? route.fulfill({ status: 500, json: { message: "创建失败" } }) : route.continue());
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("/new");
  await input.press("Enter");
  await expect(composerAlert(page)).toContainText("创建失败");
  await expect(input).toHaveJSProperty("textContent", "/new");
});

test("IME confirmation does not select an open candidate or send", async ({ page, request }) => {
  await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("@READ");
  const menu = page.getByRole("listbox", { name: "输入候选" });
  await expect(menu.getByRole("option").first()).toBeVisible();
  let sends = 0;
  page.on("request", (event) => { if (event.method() === "POST" && /\/sessions\/[^/]+\/messages$/.test(event.url())) sends++; });
  await input.dispatchEvent("compositionstart", { data: "中文" });
  await input.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true, cancelable: true });
  expect(sends).toBe(0);
  await expect(input.locator(".chat-reference")).toHaveCount(0);
  await expect(input).toHaveJSProperty("textContent", "@READ");
  await expect(menu).toBeVisible();
  await input.dispatchEvent("compositionend", { data: "中文" });
});

test("a draft ending with a newline can continue after reload", async ({ page, request }) => {
  const session = await openMain(page, request, "多行草稿", true);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("first");
  await input.press("Shift+Enter");
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await input.focus();
  await input.evaluate((root) => {
    const selection = window.getSelection()!, range = document.createRange();
    range.selectNodeContents(root); range.collapse(false);
    selection.removeAllRanges(); selection.addRange(range);
  });
  await input.pressSequentially("second");
  await expect.poll(() => page.evaluate((id) => JSON.parse(localStorage.getItem("pidone-ui:P-000000000001")!).state.drafts[id], session.id)).toBe("first\nsecond");
});

test("directory preview renders local styles, scripts and images from a sandbox", async ({ page, request, browserName }) => {
  const session = await openMain(page, request);
  const files = ["style.css", "app.js", "assets/pixel.png"];
  const responses = Promise.all(files.map((file) => page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith(`/details-a-v1/files/${file}`),
  )));
  await sendQuestion(page, request, session, "fixture:visual-preview:script-shell");
  for (const response of await responses) {
    expect(response.status()).toBe(200);
    if (browserName === "firefox") expect(await response.request().headerValue("origin")).toBe("null");
  }
  const card = page.locator(".vp-card");
  await expect(card.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
  const frame = card.frameLocator("iframe");
  await expect(frame.locator("main")).toHaveCSS("color", "rgb(33, 44, 55)");
  await expect.poll(() => frame.getByAltText("示例").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1);
  await frame.getByRole("button", { name: "查看日志" }).click();
  await expect(frame.getByText("测试已通过")).toBeVisible();
});

test("directory preview reaches ready after a browser resize notification", async ({ page, request }) => {
  const session = await openMain(page, request);
  let releaseImage!: () => void;
  const imageGate = new Promise<void>((resolve) => { releaseImage = resolve; });
  await page.addInitScript(() => {
    if (!location.pathname.startsWith("/api/projects/P-000000000001/prototypes/")) return;
    addEventListener("error", (event) => {
      if (event.isTrusted && event.message === "ResizeObserver loop completed with undelivered notifications.")
        console.info("prototype resize notification received");
    });
  });
  // Hold the image until the browser has reported a resize of an observed element.
  await page.route("**/files/assets/pixel.png", async (route) => {
    await imageGate;
    await route.continue();
  });
  await page.route("**/files/app.js", async (route) => {
    const response = await route.fetch();
    const script = await response.text();
    await route.fulfill({ response, body: script + `\n(() => {
      const box = document.createElement("div");
      box.style.width = "20px";
      document.body.append(box);
      const observer = new ResizeObserver(() => {
        if (box.style.width === "20px") box.style.width = "30px";
        else observer.disconnect();
      });
      observer.observe(box);
    })();` });
  });
  try {
    const notification = page.waitForEvent("console", (message) => message.text() === "prototype resize notification received");
    await sendQuestion(page, request, session, "fixture:visual-preview:script-shell");
    await notification;
    releaseImage();
    const card = page.locator(".vp-card");
    await expect(card.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
    const frame = card.frameLocator("iframe");
    await frame.getByRole("button", { name: "查看日志" }).click();
    await expect(frame.getByText("测试已通过")).toBeVisible();
  } finally {
    releaseImage();
  }
});

test("directory preview reports launch failures and refreshes the active iframe", async ({ page, request }) => {
  const session = await openMain(page, request);
  let blockedStyle = true;
  let script: "normal" | "blocked" | "throws" | "empty" | "wait" = "normal";
  let resumeScript!: () => void;
  const gate = new Promise<void>((resolve) => { resumeScript = resolve; });
  await page.route("**/files/style.css", (route) => blockedStyle
    ? route.fulfill({ status: 403, body: "" })
    : route.continue());
  await page.route("**/files/app.js", async (route) => {
    if (script === "blocked") return route.fulfill({ status: 404, body: "" });
    if (script === "throws" || script === "empty") return route.fulfill({
      contentType: "text/javascript",
      body: script === "throws"
        ? 'document.querySelector("main").textContent = "Partial view"; throw new Error("Fixture startup error");'
        : "",
    });
    if (script === "wait") await gate;
    return route.continue();
  });
  try {
    await sendQuestion(page, request, session, "fixture:visual-preview:script-shell");
    const card = page.locator(".vp-card");
    const status = card.getByRole("status");
    const render = card.locator(".prototype-render");
    const refresh = card.getByRole("button", { name: "刷新", exact: true });
    const expectFailed = () => expect(status).toContainText("原型渲染失败，请刷新后重试。");
    await expectFailed();
    await expect(card.getByRole("button", { name: "导出 ZIP" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "只读源码" })).toHaveCount(0);
    blockedStyle = false;
    const previousReady = await page.evaluateHandle(() => {
      const captured: { event?: MessageEvent } = {};
      function remember(event: MessageEvent) {
        const frame = document.querySelector<HTMLIFrameElement>(".vp-card iframe");
        if (event.data?.type !== "pidone-preview-ready" || event.source !== frame?.contentWindow) return;
        captured.event = event;
        window.removeEventListener("message", remember);
      }
      window.addEventListener("message", remember);
      return captured;
    });
    await refresh.click();
    await expect(render).toHaveAttribute("data-state", "ready");
    for (const problem of ["blocked", "throws", "empty"] as const) {
      script = problem;
      await card.getByRole("button", { name: "独立页面" }).click();
      await card.getByRole("button", { name: "右侧抽屉" }).click();
      if (problem === "empty") await expect(status).toHaveText("正在渲染原型…");
      await expectFailed();
    }

    script = "wait";
    await card.getByRole("button", { name: "独立页面" }).click();
    await expect(card.locator("iframe")).toHaveAttribute("src", /details-b-v1/);
    await page.evaluate(({ event }) => {
      if (!event) throw new Error("Missing previous preview's ready event");
      window.dispatchEvent(event);
    }, previousReady);
    await previousReady.dispose();
    await expect(status).toHaveText("正在渲染原型…");
    resumeScript();
    await expect(render).toHaveAttribute("data-state", "ready");
    const frame = card.frameLocator("iframe");
    await frame.getByRole("button", { name: "查看日志" }).click();
    await expect(frame.getByText("测试已通过")).toBeVisible();
  } finally {
    resumeScript();
  }
});

test("directory preview recovers unavailable metadata with nearby refresh", async ({ page, request }) => {
  const session = await openMain(page, request);
  let unavailable = true;
  await page.route("**/details-a-v1/info", route => unavailable
    ? route.fulfill({ status: 404, json: { message: "missing" } })
    : route.continue());
  await sendQuestion(page, request, session, "fixture:visual-preview:script-shell");
  const card = page.locator(".vp-html-card");
  await expect(card.getByRole("status")).toContainText("原型文件不可用");
  unavailable = false;
  await card.getByRole("button", { name: "刷新" }).click();
  await expect(card.frameLocator("iframe").getByRole("button", { name: "查看日志" })).toBeVisible();
});

async function openPreview(link: Locator, page: Page) {
  await expect(link).toHaveAttribute("target", "_blank");
  const opened = page.context().waitForEvent("page");
  await link.click();
  const viewer = await opened;
  await expect(viewer.locator("iframe")).toHaveCount(1);
  expect(await viewer.evaluate(() => window.opener === null)).toBe(true);
  await expect(viewer.locator(".vp-tools, .prototype-file-list, .prototype-actions, .vp-choices, .workbench, pre")).toHaveCount(0);
  await expect(viewer.getByRole("link")).toHaveCount(0);
  return viewer;
}

const windowUnavailable = "此预览不可用。请回到原处打开当前预览。";

test("Main previews hand off a local view and record only the explicit answer", async ({
  page,
  request,
}, testInfo) => {
  const session = await openMain(page, request);
  const questionId = await sendQuestion(
    page,
    request,
    session,
    "fixture:visual-preview",
  );
  const card = page.locator(".vp-card"),
    question = page.locator(`[data-question-id="${questionId}"]`);
  await card.getByRole("button", { name: "独立页面" }).click();
  await expect(question.getByRole("radio").nth(1)).not.toBeChecked();
  await question.getByRole("textbox").fill("默认展示日志");
  const frame = card.frameLocator("iframe");
  await frame.getByRole("button", { name: "查看日志" }).click();
  await expect(frame.getByText("测试已通过")).toBeVisible();
  const expand = card.getByRole("button", { name: "放大预览" });
  const input = page.getByRole("textbox", { name: "输入消息" });
  const draftInput = frame.locator("#reader-input");
  const openLink = card.getByRole("link", { name: "在新窗口打开" });
  await draftInput.fill("留在原画布");
  await input.fill("保留聊天草稿");
  await choose(page, [file("preview-draft.md")]);
  await expect(openLink).toHaveAttribute("href", /logs/);
  const originalHref = (await openLink.getAttribute("href"))!;
  const direct = await openPreview(openLink, page);
  await expect(direct.locator("iframe")).toHaveAttribute("src", /details-b-v1\/files\/index\.html.*logs/);
  await expect(direct.frameLocator("iframe").getByText("测试已通过")).toBeVisible();
  await expect(direct.frameLocator("iframe").locator("#reader-input")).toHaveValue("");
  await direct.frameLocator("iframe").locator("#reader-input").fill("只在独立窗口");
  await direct.close();
  await page.bringToFront();
  await expect(page.getByRole("dialog", { name: "任务详情原型" })).toHaveCount(0);
  await expect(draftInput).toHaveValue("留在原画布");

  await expand.focus();
  await expand.press("Enter");
  const dialog = page.getByRole("dialog", { name: "任务详情原型" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "关闭预览" })).toBeFocused();
  await expect(dialog.frameLocator("iframe").getByText("测试已通过")).toBeVisible();
  const dialogLink = dialog.getByRole("link", { name: "在新窗口打开" });
  await expect(dialogLink).toHaveAttribute("href", originalHref);
  const viewer = await openPreview(dialogLink, page);
  await expect(viewer.locator("iframe")).toHaveAttribute("src", /details-b-v1\/files\/index\.html.*logs/);
  await expect(viewer.frameLocator("iframe").locator("#reader-input")).toHaveValue("");
  await expect(
    viewer.frameLocator("iframe").getByText("测试已通过"),
  ).toBeVisible();
  const content = viewer.locator("iframe");
  await expect(content).toHaveAttribute("sandbox", "allow-scripts");
  const generatedFrame = await (await content.elementHandle())!.contentFrame();
  const isolated = await generatedFrame!.evaluate(async () => {
    function denied(read: () => unknown) {
      try {
        read();
        return false;
      } catch {
        return true;
      }
    }
    return {
      host: denied(() => parent.document),
      storage: denied(() => window.localStorage),
      network: await fetch("/api/health").then(
        () => false,
        () => true,
      ),
    };
  });
  expect(isolated).toEqual({ host: true, storage: true, network: true });
  for (const size of [
    { width: 1280, height: 768 },
    { width: 360, height: 740 },
  ]) {
    await viewer.setViewportSize(size);
    const full = { x: 0, y: 0, ...size };
    await expect.poll(() => content.boundingBox()).toEqual(full);
    await viewer.screenshot({ path: testInfo.outputPath(`detached-${size.width}.png`) });
  }
  await viewer.close();
  await page.bringToFront();
  await expect(dialog).toBeVisible();
  await expect(draftInput).toHaveValue("留在原画布");
  await page.keyboard.press("Escape");
  await expect(card.getByRole("group", { name: "任务详情原型" })).toHaveClass(/vp-embedded/);
  await expect(expand).toBeFocused();
  await expect(input).toHaveJSProperty("textContent", "保留聊天草稿");
  await expect(question.getByRole("textbox")).toHaveValue("默认展示日志");
  await expect(page.getByRole("button", { name: "移除附件 preview-draft.md" })).toBeVisible();
  await expect(question.getByRole("radio", { name: "独立页面" })).not.toBeChecked();
  const snapshot = await (await request.get("/api/projects/P-000000000001/snapshot")).json() as Snapshot;
  expect(snapshot.tasks.some(task => task.originMainSessionId === session.id)).toBe(false);
  await expect(page.locator(".message.user")).toHaveCount(1);
  await question.getByRole("radio", { name: "右侧抽屉" }).check();
  await question.getByRole("button", { name: "确认发送" }).click();
  await expect(card.getByText("已调整的详情")).toBeVisible();
  await expect(card).toHaveCount(1);
  await expect(
    page.locator(".message.user", { hasText: "默认展示日志" }),
  ).toHaveCount(1);
  await expect(question).toHaveAttribute("aria-label", "已回答的问题");
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await expect(page.locator(".vp-card")).toBeVisible();
  const past = await page.context().newPage();
  await past.goto(originalHref);
  await expect(past.locator(".vp-status")).toHaveText(windowUnavailable);
  await expect(past.locator("iframe")).toHaveCount(0);
  await past.close();
});

for (const layout of ["wide", "split", "narrow"] as const) {
  test(`HTML preview dialog preserves selection and layout in ${layout} Chat`, async ({ page, request }, testInfo) => {
    await page.setViewportSize(layout === "narrow" ? { width: 360, height: 800 } : { width: 1440, height: 900 });
    const session = await openMain(page, request);
    if (layout === "split") {
      await page.getByRole("button", { name: "与任务看板并排" }).click();
      await expect(page.locator(".workbench")).toHaveClass(/workbench-split/);
      await expect(page.locator(".task-area")).toBeVisible();
    }
    const longTitle = "并排 Chat 会话中的长标题测试".repeat(9);
    await page.route("**/sessions/*/previews/*", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), title: longTitle } });
    });
    await sendQuestion(page, request, session, "fixture:visual-preview");
    const card = page.locator(".vp-html-card");
    const bar = card.locator(".vp-preview-bar");
    const title = bar.locator("strong"), choices = bar.getByRole("group"), expand = bar.getByRole("button", { name: "放大预览" });
    await expect(card.frameLocator("iframe").getByRole("button", { name: "查看日志" })).toBeVisible();
    await expect(card.getByRole("button", { name: "右侧抽屉" })).toHaveAttribute("aria-pressed", "true");
    const external = bar.getByRole("link", { name: "在新窗口打开" });
    await expect(external).toBeVisible();
    await expect(title).toHaveAttribute("title", longTitle);
    await expect(card.getByRole("button", { name: /源码|导出|刷新|内容比例|更多/ })).toHaveCount(0);
    const titleBox = (await title.boundingBox())!, choicesBox = (await choices.boundingBox())!, expandBox = (await expand.boundingBox())!, externalBox = (await external.boundingBox())!;
    expect(externalBox.x).toBeLessThan(expandBox.x);
    expect(externalBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width);
    expect(externalBox.y).toBe(expandBox.y);
    expect(Math.abs(titleBox.y - expandBox.y)).toBeLessThan(20);
    if (layout === "narrow" || layout === "split") expect(choicesBox.y).toBeGreaterThan(titleBox.y + titleBox.height);
    else expect(Math.abs(choicesBox.y - titleBox.y)).toBeLessThan(20);
    expect(expandBox.width).toBeGreaterThanOrEqual(36);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await card.frameLocator("iframe").locator("#reader-input").fill("未提交的原型输入");
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`${layout}-chat.png`) });
    const messages = page.getByLabel("聊天消息", { exact: true });
    const scroll = await messages.evaluate(el => el.scrollTop);
    await expand.click();
    const dialog = page.getByRole("dialog", { name: longTitle });
    await expect(dialog).toBeVisible();
    const close = dialog.getByRole("button", { name: "关闭预览" });
    const viewport = page.viewportSize()!;
    const width = Math.min(1040, viewport.width - 32), height = Math.min(720, viewport.height - 32);
    expect(await dialog.boundingBox()).toEqual({ x: (viewport.width - width) / 2, y: (viewport.height - height) / 2, width, height });
    expect((await close.boundingBox())!.x).toBeGreaterThan((await dialog.getByRole("link", { name: "在新窗口打开" }).boundingBox())!.x);
    await expect(dialog.getByRole("button", { name: /源码|导出|刷新|内容比例|更多/ })).toHaveCount(0);
    await expect(dialog.frameLocator("iframe").locator("#reader-input")).toHaveValue("未提交的原型输入");
    await testInfo.attach("chat-layout", { body: JSON.stringify({ viewport, dialog: await dialog.boundingBox(), titleBox, choicesBox, expandBox, externalBox }), contentType: "application/json" });
    if (layout === "split") {
      const viewer = await openPreview(dialog.getByRole("link", { name: "在新窗口打开" }), page);
      await expect(viewer.frameLocator("iframe").getByText("任务概览")).toBeVisible();
      await viewer.close();
      await page.bringToFront();
    }
    await dialog.frameLocator("iframe").locator("#reader-input").press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(expand).toBeFocused();
    await expect(card.frameLocator("iframe").locator("#reader-input")).toHaveValue("未提交的原型输入");
    await expand.click();
    await dialog.getByRole("button", { name: "独立页面" }).click();
    await dialog.frameLocator("iframe").getByRole("button", { name: "查看日志" }).click();
    await expect(dialog.frameLocator("iframe").getByText("测试已通过")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`${layout}-dialog.png`) });
    await dialog.getByRole("button", { name: "关闭预览" }).click();
    await expect(expand).toBeFocused();
    await expect(card.getByRole("button", { name: "独立页面" })).toHaveAttribute("aria-pressed", "true");
    await expect(card.frameLocator("iframe").getByText("测试已通过")).toBeVisible();
    expect(await messages.evaluate(el => el.scrollTop)).toBe(scroll);
    if (layout === "split") {
      const viewer = await openPreview(external, page);
      await expect(viewer.frameLocator("iframe").getByText("测试已通过")).toBeVisible();
      await viewer.close();
      await page.bringToFront();
      await expect(dialog).toHaveCount(0);
      await expect(card.getByRole("button", { name: "独立页面" })).toHaveAttribute("aria-pressed", "true");
    }
  });
}

test("historical single-file preview supports native Escape and a new window", async ({ page, request }, testInfo) => {
  const session = await openMain(page, request);
  const questionId = await sendQuestion(page, request, session, "fixture:visual-preview:with-history");
  const card = page.locator(".vp-html-card").filter({ hasText: "早期单文件原型" });
  const group = card.getByRole("group", { name: "早期单文件原型" });
  await expect(group).toBeVisible();
  await expect(card.getByRole("dialog")).toHaveCount(0);
  await expect(group.frameLocator("iframe").getByText("早期方案正文")).toBeVisible();
  const direct = await openPreview(group.getByRole("link", { name: "在新窗口打开" }), page);
  await expect(direct.frameLocator("iframe").getByText("早期方案正文")).toBeVisible();
  await direct.close();
  await page.bringToFront();
  const question = page.locator(`[data-question-id="${questionId}"]`);
  await question.getByRole("textbox").fill("问题草稿");
  const composer = page.getByRole("textbox", { name: "输入消息" });
  await composer.fill("聊天草稿");
  const expand = group.getByRole("button", { name: "放大预览" });
  await expand.click();
  const dialog = page.getByRole("dialog", { name: "早期单文件原型" });
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expect(dialog.getByRole("button")).toHaveCount(1);
  await expect(dialog.getByRole("link")).toHaveCount(1);
  await expect(dialog.getByRole("group")).toHaveCount(0);
  const viewer = await openPreview(dialog.getByRole("link", { name: "在新窗口打开" }), page);
  await expect(viewer.frameLocator("iframe").getByText("早期方案正文")).toBeVisible();
  await viewer.close();
  await page.bringToFront();
  await page.screenshot({ path: testInfo.outputPath("historical-expanded.png") });
  await page.keyboard.press("Escape");
  await expect(group).toBeVisible();
  await expect(expand).toBeFocused();
  await expect(question.getByRole("textbox")).toHaveValue("问题草稿");
  await expect(composer).toHaveJSProperty("textContent", "聊天草稿");
  await expect(question.getByRole("button", { name: "确认发送" })).toBeVisible();
});

test("English 390px preview keeps draft and opens a clean new window", async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const session = await openMain(page, request);
  await sendQuestion(page, request, session, "fixture:visual-preview");
  await page.evaluate(() => localStorage.setItem("pidone.language", "en"));
  const title = "An unusually long interactive preview title for the current conversation ".repeat(2).trim();
  await page.context().route("**/sessions/*/previews/*", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), title } });
  });
  await page.goto(`/projects/P-000000000001?chat=${session.id}`);
  const card = page.locator(".vp-html-card");
  await expect(card.getByRole("button", { name: "Enlarge preview" })).toHaveCSS("border-radius", "7px");
  await expect(card.locator(".vp-preview-bar .vp-choices button").first()).toHaveCSS("border-radius", "7px");
  await card.frameLocator("iframe").locator("#reader-input").fill("private input");
  const titleBar = card.locator(".vp-preview-bar > strong");
  expect(await titleBar.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await expectNoChatOverflow(page);
  const cardLink = card.getByRole("link", { name: "Open in new window" });
  await cardLink.focus();
  await page.mouse.move(0, 0);
  await page.keyboard.press("Tab");
  const expand = card.getByRole("button", { name: "Enlarge preview" });
  await expect(expand).toBeFocused();
  await expect(expand).toHaveAttribute("data-hover-intent", "keyboard");
  await expect(expand.locator(".vp-tooltip")).toBeVisible();
  await expect(expand).toHaveCSS("outline-width", "2px");
  await cardLink.hover();
  await expect(expand.locator(".vp-tooltip")).toBeHidden();
  await expect(cardLink).toHaveAttribute("data-hover-intent", "pointer");
  await expect(cardLink.locator(".vp-tooltip")).toBeVisible();
  await expect(cardLink.locator(".vp-tooltip")).toHaveCSS("opacity", "1");
  const composer = page.getByRole("textbox", { name: "Message" });
  await composer.fill("draft retained");
  await expand.click();
  const dialog = page.getByRole("dialog", { name: title });
  expect(await dialog.boundingBox()).toEqual({ x: 16, y: 40, width: 358, height: 720 });
  await page.screenshot({ path: testInfo.outputPath("en-390-dialog.png") });
  const viewer = await openPreview(dialog.getByRole("link", { name: "Open in new window" }), page);
  await expect(viewer.frameLocator("iframe").locator("#reader-input")).toHaveValue("");
  await viewer.close();
  await page.bringToFront();
  await dialog.getByRole("button", { name: "Close preview" }).click();
  await expect(card.frameLocator("iframe").locator("#reader-input")).toHaveValue("private input");
  await expect(composer).toHaveJSProperty("textContent", "draft retained");
});

test("Main previews reject stale, missing, wrong and mixed-source links without reading a different canvas", async ({ page, request, context }) => {
  const session = await openMain(page, request);
  await sendQuestion(page, request, session, "fixture:visual-preview");
  const card = page.locator(".vp-html-card");
  await expect(card.frameLocator("iframe").getByRole("button", { name: "查看日志" })).toBeVisible();
  const link = await card.getByRole("link", { name: "在新窗口打开" }).getAttribute("href");
  const url = new URL(link!, page.url());
  const viewer = await context.newPage();
  const reads: string[] = [];
  viewer.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.includes("/prototypes/")) reads.push(path);
  });
  for (const mutate of [
    (params: URLSearchParams) => params.set("revision", "999"),
    (params: URLSearchParams) => params.delete("revision"),
    (params: URLSearchParams) => params.set("variant", "unknown"),
    (params: URLSearchParams) => params.delete("variant"),
    (params: URLSearchParams) => params.append("variant", "b"),
    (params: URLSearchParams) => params.set("session", "S-other"),
    (params: URLSearchParams) => params.set("message", "msg-dead"),
    (params: URLSearchParams) => params.set("task", "T-other"),
    (params: URLSearchParams) => params.set("prototype", `sessions/${session.id}/attachments/details-a-v1/`),
  ]) {
    const invalid = new URL(url);
    mutate(invalid.searchParams);
    await viewer.goto(invalid.href);
    await expect(viewer.locator(".vp-status")).toContainText(windowUnavailable);
    await expect(viewer.locator("iframe, .vp-tools")).toHaveCount(0);
  }
  expect(reads).toEqual([]);

  // A bad view position must never leak through to the running sandbox.
  const position = { tab: "logs", draft: "not a legal view" };
  url.hash = encodeURIComponent(JSON.stringify(position));
  await viewer.goto(url.href);
  await expect(viewer.frameLocator("iframe").getByText("任务概览")).toBeVisible();
  await expect(viewer.locator("iframe")).not.toHaveAttribute("src", /#/);

  await page.bringToFront();
  await card.frameLocator("iframe").locator("#logs").click();
  await expect(card.getByRole("link", { name: "在新窗口打开" })).toHaveAttribute("href", /logs/);
  await card.getByRole("button", { name: "独立页面" }).click();
  await expect(card.getByRole("link", { name: "在新窗口打开" })).not.toHaveAttribute("href", /#/);
  await expect(card.frameLocator("iframe").getByText("任务概览")).toBeVisible();
  await viewer.close();
});

test("directory preview recovers from a detached launch failure without bringing back tools", async ({ page, request, context }) => {
  const session = await openMain(page, request);
  await sendQuestion(page, request, session, "fixture:visual-preview");
  const card = page.locator(".vp-html-card");
  await expect(card.frameLocator("iframe").getByRole("button", { name: "查看日志" })).toBeVisible();
  const link = card.getByRole("link", { name: "在新窗口打开" });
  let missing = true;
  await context.route("**/details-a-v1/info", route => missing
    ? route.fulfill({ status: 404, json: { message: "missing" } })
    : route.continue());
  let broken = true;
  await context.route("**/details-a-v1/files/app.js", route => broken
    ? route.fulfill({ status: 404, body: "" })
    : route.continue());
  const opened = context.waitForEvent("page");
  await link.click();
  const viewer = await opened;
  await expect(viewer.getByRole("main").getByRole("status")).toContainText("原型文件不可用");
  await expect(viewer.locator("iframe")).toHaveCount(0);
  missing = false;
  await viewer.getByRole("button", { name: "刷新" }).click();
  await expect(viewer.getByRole("main").getByRole("status")).toContainText("原型渲染失败");
  broken = false;
  await viewer.getByRole("button", { name: "刷新" }).click();
  await expect(viewer.frameLocator("iframe").getByRole("button", { name: "查看日志" })).toBeVisible();
  await expect(viewer.getByRole("button")).toHaveCount(0);
  await expect(viewer.locator(".vp-tools")).toHaveCount(0);
  await viewer.close();
});

test("a single picture opens fitted to the viewport and missing previews report failure", async ({
  page,
  request,
  context,
}) => {
  await openMain(page, request);
  await page
    .getByRole("textbox", { name: "输入消息" })
    .fill("fixture:visual-preview:image");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const card = page.locator(".vp-card");
  await expect(card.getByRole("img")).toBeVisible();
  await expect(card.locator(".vp-choices")).toHaveCount(0);
  const open = context.waitForEvent("page");
  await card.getByRole("link").click();
  const viewer = await open;
  await viewer.setViewportSize({ width: 360, height: 740 });
  const picture = viewer.getByRole("img");
  await expect(picture).toHaveCSS("object-fit", "contain");
  expect(await picture.boundingBox()).toEqual({
    x: 0,
    y: 0,
    width: 360,
    height: 740,
  });
  await expect(viewer.locator(".vp-panel")).toBeVisible();
  await expect(viewer.locator(".vp-choices")).toHaveCount(0);
  const tools = viewer.getByRole("button", { name: "预览工具" });
  await tools.focus();
  await tools.press("Escape");
  await expect(tools).toHaveAttribute("aria-expanded", "false");
  await expect(tools).toBeFocused();
  await expect(viewer.locator(".vp-panel")).toBeHidden();
  await expect(picture).toBeVisible();
  await tools.press("Enter");
  await expect(viewer.getByRole("link", { name: "打开原对话" })).toBeVisible();
  await viewer.reload();
  await expect(tools).toHaveAttribute("aria-expanded", "true");
  await viewer.getByRole("link", { name: "打开原对话" }).click();
  await expect(viewer.locator(".vp-card").getByRole("img")).toBeVisible();
  await viewer.goto("/projects/P-000000000001/preview?session=S-missing&message=msg-dead&revision=1&variant=flow");
  await expect(viewer.locator(".vp-status")).toContainText(windowUnavailable);
});

test("the chosen prototype is readable in its goal card, downloaded folder and task detail", async ({
  page,
  request,
  context,
}, testInfo) => {
  const { writeFile, mkdir } = await import("node:fs/promises");
  const { join, dirname } = await import("node:path");
  const { pathToFileURL } = await import("node:url");
  const { unzipSync } = await import("fflate");
  const session = await openMain(page, request);
  const questionId = await sendQuestion(
    page,
    request,
    session,
    "fixture:visual-preview",
  );
  const question = page.locator(`[data-question-id="${questionId}"]`);
  await question.getByRole("radio", { name: "独立页面" }).check();
  await question.getByRole("button", { name: "确认发送" }).click();
  await expect(
    page.locator(".vp-card").getByText("已调整的详情"),
  ).toBeVisible();
  const draft = page.locator(".vp-card");
  await draft.getByRole("button", { name: "独立页面" }).click();
  await request.post("/__test/prototype-style/" + session.id);
  await draft.getByRole("button", { name: "独立页面" }).click();
  await expect(draft.frameLocator("iframe").locator("main")).toHaveCSS(
    "color",
    "rgb(45, 67, 89)",
  );
  await expect
    .poll(() =>
      draft
        .frameLocator("iframe")
        .getByAltText("示例")
        .evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBe(1);
  await request.post("/api/projects/P-000000000001/sessions/" + session.id + "/messages", {
    data: { content: "fixture:adopt-second" },
  });
  const goalCard = page
    .locator(".goal-question")
    .filter({ hasText: "按第二版实施" })
    .last();
  await goalCard.getByRole("button", { name: "查看提案" }).click();
  const review = page.getByRole("dialog", { name: "按第二版实施" });
  await page.route("**/api/projects/P-000000000001/prototypes/reviews/**/info", route => route.fulfill({
    status: 409, json: { code: "PROPOSAL_CHANGED" },
  }), { times: 1 });
  await review.locator(".proposal-prototypes button").first().click();
  const reviewedFile = review.locator(".prototype-attachment");
  await expect(reviewedFile.getByText("此原型与提案发布时的版本不一致", { exact: false })).toBeVisible();
  await expect(reviewedFile.locator("iframe")).toHaveCount(0);
  await reviewedFile.locator('button[data-tooltip="刷新"]').click();
  await reviewedFile.frameLocator("iframe").getByRole("button", { name: "查看日志" }).press("Escape");
  await expect(reviewedFile).toBeHidden();
  await expect(review).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  await goalCard.getByRole("button", { name: "查看提案" }).click();
  await review.locator(".proposal-prototypes button").first().click();
  await reviewedFile.getByRole("button", { name: "只读源码" }).click();
  await reviewedFile
    .getByRole("group", { name: "源文件" })
    .getByRole("button", { name: "app.js" })
    .click();
  await expect(reviewedFile.locator("pre")).toContainText("function show");
  await review.getByRole("button", { name: "创建并执行" }).click();
  await expect
    .poll(
      async () =>
        (
          (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot
        ).tasks.find((t) => t.originMainSessionId === session.id)
          ?.prototypes?.[0]?.path,
    )
    .toMatch(/^tasks\/T-.*\/details-b-v1\/$/);
  const card = page.locator(".vp-card");
  await card.getByRole("button", { name: "独立页面" }).click();
  const linked = card.getByRole("link", { name: "查看关联 Task" });
  await expect(linked).toBeVisible();
  await card.getByRole("button", { name: "放大预览" }).click();
  const dialog = page.getByRole("dialog", { name: "已调整的详情" });
  await expect(dialog.getByRole("link", { name: "查看关联 Task" })).toHaveCount(0);
  const viewer = await openPreview(dialog.getByRole("link", { name: "在新窗口打开" }), page);
  await expect(viewer.locator("iframe")).toHaveAttribute("src", /prototypes\/tasks\/[^/]+\/details-b-v1\/files\/index\.html/);
  const { tasks } = await (await request.get("/api/projects/P-000000000001/snapshot")).json() as Snapshot;
  const adopted = tasks.find(task => task.originMainSessionId === session.id)!;
  const taskPreview = new URL(viewer.url());
  taskPreview.search = new URLSearchParams({ task: adopted.id, prototype: adopted.prototypes![0]!.path }).toString();
  taskPreview.hash = "";
  await viewer.goto(taskPreview.href);
  await expect(viewer.frameLocator("iframe").getByRole("button", { name: "查看日志" })).toBeVisible();
  const requests: string[] = [];
  viewer.on("request", req => {
    if (new URL(req.url()).pathname.includes("/prototypes/")) requests.push(req.url());
  });
  // The other variant actually exists, but the task did not adopt it.
  taskPreview.searchParams.set("prototype", `sessions/${session.id}/attachments/details-a-v1/`);
  await viewer.goto(taskPreview.href);
  await expect(viewer.locator(".vp-status")).toHaveText(windowUnavailable);
  await expect(viewer.locator("iframe")).toHaveCount(0);
  expect(requests).toEqual([]);
  await viewer.close();
  await page.bringToFront();
  await dialog.getByRole("button", { name: "关闭预览" }).click();
  await page.getByRole("textbox", { name: "输入消息" }).fill("任务关联后的原始草稿");
  await choose(page, [file("linked-draft.md")]);
  const sheet = page.locator(".task-details-sheet");
  await linked.click();
  await expect(sheet).toBeVisible();
  await sheet.locator(".sheet-close").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveText("任务关联后的原始草稿");
  await expect(page.getByRole("button", { name: "移除附件 linked-draft.md" })).toBeVisible();
  await linked.click();
  await expectBrowserZoom(page);
  if (process.env.PIDONE_DETAIL_REAL_ZOOM === "1") {
    await expect(sheet.getByRole("tab", { name: "任务", exact: true })).toHaveAttribute("aria-selected", "true");
  }
  await sheet.getByRole("button", { name: /试用原型/ }).click();
  const detail = sheet.locator(".prototype-attachment");
  await detail.getByRole("button", { name: "更多" }).click();
  await expect(detail.getByText(/details-b-v1/)).toBeVisible();
  await detail.getByRole("button", { name: "更多" }).click();
  await detail
    .frameLocator("iframe")
    .getByRole("button", { name: "查看日志" })
    .press("Enter");
  await expect(
    detail.frameLocator("iframe").getByText("测试已通过"),
  ).toBeVisible();
  await detail.getByRole("button", { name: "更多" }).click();
  const downloading = page.waitForEvent("download");
  await detail.getByRole("button", { name: "导出 ZIP" }).click();
  const dl = await downloading;
  const verifyLeadChat = async () => {
    const openLead = page.waitForResponse(response => response.url().endsWith("/api/projects/P-000000000001/sessions") && response.request().method() === "POST");
    await sheet.getByRole("button", { name: "与 TaskLead 对话" }).click();
    const openedLead = await (await openLead).json();
    const taskId = ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot).tasks.find(task => task.originMainSessionId === session.id)!.id;
    expect(openedLead.taskId).toBe(taskId);
    await expect(sheet).toBeHidden();
  };
  const { readFile } = await import("node:fs/promises");
  const zip = unzipSync(await readFile((await dl.path())!));
  for (const [name, bytes] of Object.entries(zip)) {
    const path = testInfo.outputPath("offline", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
  if (process.env.PIDONE_DETAIL_REAL_ZOOM === "1") return verifyLeadChat(); // Offline extraction is covered by the default run.
  const offline = await context.browser()!.newContext({ offline: true });
  try {
    const standalone = await offline.newPage();
    await standalone.goto(
      pathToFileURL(
        join(testInfo.outputPath("offline"), "details-b-v1", "index.html"),
      ).href,
    );
    await standalone.getByRole("button", { name: "查看日志" }).click();
    await expect(standalone.getByText("测试已通过")).toBeVisible();
    await expect(standalone.locator("main")).toHaveCSS(
      "color",
      "rgb(45, 67, 89)",
    );
    await expect
      .poll(() =>
        standalone
          .getByAltText("示例")
          .evaluate((img) => (img as HTMLImageElement).naturalWidth),
      )
      .toBe(1);
    await standalone.screenshot({ path: testInfo.outputPath("offline-prototype.png") });
  } finally {
    await offline.close();
  }
  await request.post("/__test/prototype-missing/" + session.id);
  await detail.getByRole("button", { name: "刷新" }).click();
  await expect(detail.getByRole("status")).toContainText("不可用");
  await expect(detail.getByRole("button", { name: "渲染效果" })).toBeDisabled();
  await detail.getByRole("button", { name: "更多" }).click();
  await expect(detail.getByRole("button", { name: "导出 ZIP" })).toBeDisabled();
  await verifyLeadChat();
});


test("ordinary task details and confirmation make no prototype requests",async({page,request})=>{
  const resources:string[]=[];
  page.on("request",req=>{if(req.url().includes("/api/projects/P-000000000001/prototypes/")) resources.push(req.url());});
  const session=await openMain(page,request);
  await request.post("/api/projects/P-000000000001/sessions/"+session.id+"/messages",{data:{content:"修正日志排序"}});
  const card=page.locator(".goal-question").last();
  await expect(card).toBeVisible();
  await expect(card.locator(".prototype-list")).toHaveCount(0);
  await card.getByRole("button",{name:"查看提案"}).click();
  await page.getByRole("dialog").getByRole("button",{name:"创建并执行"}).click();
  const task=async()=>((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot).tasks.find(t=>t.originMainSessionId===session.id);
  await expect.poll(async()=>(await task())?.id).toBeTruthy();
  await page.goto("/projects/P-000000000001?task="+(await task())!.id);
  await expect(page.locator(".task-details-sheet h2").filter({hasText:"工作台验收任务"})).toBeVisible();
  await expect(page.locator(".task-details-sheet .prototype-list")).toHaveCount(0);
  expect(resources).toEqual([]);
});

test("opening an unrelated task with expanded history leaves offscreen prototype files unloaded", async ({page, request}) => {
  const session = await openMain(page, request);
  const id = await sendQuestion(page, request, session, "fixture:visual-preview:with-history");
  await page.getByText("早期单文件原型", { exact: true }).scrollIntoViewIfNeeded();
  const legacy = page.getByRole("region", { name: "早期单文件原型" });
  await expect(legacy.frameLocator("iframe").getByText("早期方案正文")).toBeVisible();
  const question = page.locator(`[data-question-id="${id}"]`);
  await question.getByRole("radio", {name:"独立页面"}).check();
  await question.getByRole("button", {name:"确认发送"}).click();
  await expect(page.locator(".vp-card").getByText("已调整的详情")).toBeVisible();

  const send = (content: string) => request.post("/api/projects/P-000000000001/sessions/"+session.id+"/messages", {data:{content}});
  await send("fixture:adopt-second");
  const selected = page.locator(".goal-question").filter({hasText:"按第二版实施"}).last();
  await expect(selected.getByRole("button",{name:"查看提案"})).toBeVisible();
  await send("暂不创建");
  await expect(selected.locator(".selection-hint")).toHaveText("仅供回看");
  await selected.getByRole("button", { name: "查看提案" }).click();
  const past = page.getByRole("dialog", { name: "按第二版实施" });
  await expect(past.getByText("历史提案 · 仅供回看")).toBeVisible();
  await past.locator(".proposal-prototypes button").first().click();
  await expect(past.getByText("历史提案 · 仅供回看")).toBeVisible();
  await expect(past.locator(".proposal-footer")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(past.locator("[data-change-extra]")).toHaveCount(0);
  await expect(past).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(past).toBeHidden();

  // Long ordinary history puts both the old preview and its old goal card
  // above the scrollport when the same conversation is opened again.
  await send(Array.from({length: 45}, (_,i) => "日志排序讨论 " + i).join("\n\n"));
  const ordinary = page.locator(".goal-question").filter({hasText:"工作台验收任务"}).last();
  await ordinary.getByRole("button",{name:"查看提案"}).click();
  await page.getByRole("dialog").getByRole("button",{name:"创建并执行"}).click();
  const findTask = async () => ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot)
    .tasks.find(t => t.originMainSessionId === session.id);
  await expect.poll(async () => (await findTask())?.id).toBeTruthy();

  const requests: string[] = [];
  page.on("request", req => {
    if (/\/api\/projects\/P-000000000001\/(prototypes\/|sessions\/[^/]+\/previews\/)/.test(req.url())) requests.push(req.url());
  });
  await page.goto("/projects/P-000000000001?task="+(await findTask())!.id);
  await expect(page.locator(".task-details-sheet h2").filter({hasText:"工作台验收任务"})).toBeVisible();
  const placeholder = page.locator(".messages .prototype-attachment").filter({hasText:"已调整的详情"}).first();
  await expect(placeholder).toHaveCount(1);
  await expect(placeholder).not.toBeInViewport();
  await page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(requests).toEqual([]);

  await page.keyboard.press("Escape");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await selectSession(page, session.id, "main");
  await placeholder.scrollIntoViewIfNeeded();
  const preview = page.getByRole("region", {name: "已调整的详情", exact: true});
  await expect(preview.frameLocator("iframe").getByRole("button",{name:"查看日志"})).toBeVisible();
  expect(requests.some(url=>url.includes("/files/index.html"))).toBe(true);
});
