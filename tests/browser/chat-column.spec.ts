import { test, expect, type Page, type APIRequestContext } from "@playwright/test";

const createdTasks = new Set<string>();
test.afterEach(async ({request}) => {
  for (const id of createdTasks) {
    const removed=await request.post("/api/projects/P-000000000001/tasks/"+id+"/delete");
    expect(removed.ok()).toBeTruthy();
    const purged=await request.post("/api/projects/P-000000000001/tasks/"+id+"/purge",{data:{confirmed:true}});
    expect(purged.ok()).toBeTruthy();
  }
  createdTasks.clear();
});
async function openChat(page: Page, request: APIRequestContext, target: "main" | "task") {
  const session = target === "main"
    ? await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "阅读列验证" } })).json()
    : (await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json()).session;
  if(session.taskId) createdTasks.add(session.taskId);
  await page.addInitScript(id => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })), session.id);
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  return session;
}

async function aligned(page: Page, selector: string) {
  const composer = (await page.locator(".composer").boundingBox())!;
  const message = (await page.locator(selector).first().boundingBox())!;
  const deck = (await page.locator(".command-deck").boundingBox())!;
  expect(composer.width).toBeLessThanOrEqual(769);
  expect(Math.abs(composer.x - message.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(composer.x + composer.width - message.x - message.width)).toBeLessThanOrEqual(1);
  expect(Math.abs((composer.x + composer.width / 2) - (deck.x + deck.width / 2))).toBeLessThanOrEqual(1);
}

for (const target of ["main", "task"] as const) {
  test(`${target} standalone reading column aligns history, cards and streaming`, async ({ page, request }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const session = await openChat(page, request, target);
    const input = page.getByRole("textbox", { name: "输入消息" });
    await input.fill("历史用户消息");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    await expect(page.locator(".message.user").filter({ hasText: "历史用户消息" })).toBeVisible();
    await expect(page.getByRole("button", { name: "停止生成" })).toHaveCount(0);
    await request.post(`/__test/messages/${session.id}`, { data: { type: "normal", content: "历史助手消息" } });
    await expect(page.locator(".message.assistant").filter({ hasText: "历史助手消息" })).toBeVisible();
    const composerBox = (await page.locator(".composer").boundingBox())!;
    const userBox = (await page.locator(".message.user").first().boundingBox())!;
    expect(userBox.x).toBeGreaterThanOrEqual(composerBox.x - 1);
    expect(Math.abs(userBox.x + userBox.width - composerBox.x - composerBox.width)).toBeLessThanOrEqual(1);
    await aligned(page, ".message.assistant:not(.streaming)");
    expect(await page.locator(".message.assistant .markdown").first().evaluate(el => getComputedStyle(el).textAlign)).toBe("left");
    await request.post(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { data: { content: "fixture:question:single" } });
    const card = page.locator(".question-card").last();
    await expect(card).toBeVisible();
    const c = (await page.locator(".composer").boundingBox())!, b = (await card.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(c.x - 1);
    expect(b.x + b.width).toBeLessThanOrEqual(c.x + c.width + 1);
    await page.screenshot({ path: info.outputPath(`${target}-wide.png`) });
    await request.post(`/__test/messages/${session.id}/delta`, { data: { text: "流式回复验证" } });
    await expect(page.locator(".message.streaming")).toContainText("流式回复验证");
    await aligned(page, ".message.streaming");
  });

  test(`${target} narrow reading column confines overflow and keeps input reachable`, async ({ page, request }, info) => {
    await page.setViewportSize({ width: 360, height: 720 });
    const session = await openChat(page, request, target);
    const headers = Array.from({ length: 24 }, (_, i) => `列${i + 1}`);
    const text = `${headers.join(" | ")}\n${headers.map(() => "---").join(" | ")}\n\n\`\`\`\n${"unbroken-code-".repeat(80)}\n\`\`\``;
    for (let i = 0; i < 12; i++) await request.post(`/__test/messages/${session.id}`, { data: { type: "normal", content: i === 11 ? text : `历史消息 ${i}` } });
    const message = page.locator(".message.assistant").filter({ hasText: "列24" });
    await expect(message).toBeVisible();
    const composer = (await page.locator(".composer").boundingBox())!;
    const deck = (await page.locator(".command-deck").boundingBox())!;
    expect(composer.x - deck.x).toBeGreaterThanOrEqual(10);
    expect(composer.x - deck.x).toBeLessThanOrEqual(12);
    const bounds = (await message.boundingBox())!;
    expect(Math.abs(composer.x - bounds.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(composer.x + composer.width - bounds.x - bounds.width)).toBeLessThanOrEqual(1);
    for (const selector of [".markdown-table-scroll", "pre"]) {
      const element = message.locator(selector);
      expect(await element.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
      await element.evaluate(el => { el.scrollLeft = el.scrollWidth; });
      expect(await element.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    }
    const metrics = await page.locator(".messages").evaluate(el => ({ x: el.scrollWidth - el.clientWidth, y: el.scrollHeight - el.clientHeight }));
    expect(metrics.x).toBe(0);
    expect(metrics.y).toBeGreaterThan(0);
    await page.locator(".messages").evaluate(el => { el.scrollTop = 0; });
    await expect(page.locator(".message.assistant").filter({ hasText: "历史消息 0" })).toBeInViewport();
    await page.locator(".messages").evaluate(el => { el.scrollTop = el.scrollHeight; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    const input = page.getByRole("textbox", { name: "输入消息" });
    await input.fill("窄屏输入");
    await expect(input).toBeInViewport();
    await expect(page.getByRole("button", { name: "发送消息" })).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`${target}-360.png`) });
  });

  test(`${target} split resizing and viewport changes preserve draft attachment and generation`, async ({ page, request }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const session = await openChat(page, request, target);
    await request.post(`/api/projects/P-000000000001/sessions/${session.id}/messages`, { data: { content: target === "main" ? "fixture:chat:slow" : "fixture:conversation:slow" } });
    try {
      await expect(page.getByRole("button", { name: "停止生成" })).toBeVisible();
      const input = page.getByRole("textbox", { name: "输入消息" });
      await input.fill("保留的草稿");
      const picker = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "选择文件", exact: true }).click();
      await (await picker).setFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("draft attachment") });
      const check = async () => {
        await expect(input).toHaveJSProperty("innerText", "保留的草稿");
        await expect(page.getByRole("button", { name: "移除附件 draft.txt" })).toBeVisible();
        await expect(page.getByRole("button", { name: "停止生成" })).toBeVisible();
      };
      await page.getByRole("button", { name: "与任务看板并排" }).click();
      const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
      const before = Number(await divider.getAttribute("aria-valuenow"));
      await divider.focus(); await divider.press("ArrowRight");
      expect(Number(await divider.getAttribute("aria-valuenow"))).toBeGreaterThan(before);
      await check();
      const splitWidth = (await page.locator(".command-deck").boundingBox())!.width;
      expect((await page.locator(".composer").boundingBox())!.width).toBeGreaterThan(splitWidth - 40);
      await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "项目文件" }).click();
      await expect(divider).toBeVisible(); await check();
      await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
      await check();
      await page.setViewportSize({ width: 360, height: 720 }); await check();
      await page.setViewportSize({ width: 1440, height: 900 }); await check();
    } finally { await request.post(`/api/projects/P-000000000001/sessions/${session.id}/stop`); }
  });
}
