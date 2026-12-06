import { test, expect } from "@playwright/test";

for (const width of [1440, 360]) {
  test(`message center retry, pending priority and keyboard dismissal at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    let fail = true;
    await page.route("**/api/message-center**", async route => {
      if (fail) return route.fulfill({ status: 500, body: "error" });
      return route.fulfill({ json: { pending: [{ id: "p", sessionId: "missing", sessionName: "Main", createdAt: "2026-01-01T00:00:00Z", kind: "question", summary: "待回答问题", pending: true }], history: [{ id: "h", sessionId: "missing", sessionName: "Main", createdAt: "2026-01-01T00:00:00Z", kind: "completion", summary: "交付完成", pending: false }], nextCursor: null } });
    });
    await page.goto("/");
    const bell = page.getByRole("button", { name: /^消息/ });
    await bell.click();
    await expect(page.getByText("消息暂时无法加载")).toBeVisible();
    fail = false;
    await page.getByRole("button", { name: "重新加载消息" }).click();
    const panel = page.locator("#message-center-panel");
    await expect(panel.getByText("待回答问题")).toBeVisible();
    expect(await panel.locator(".message-entry-title").allTextContents()).toEqual(["待回答问题", "交付完成"]);
    await panel.getByRole("button", { name: /待回答问题/ }).click();
    await expect(panel.getByText(/找不到这条原消息/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(bell).toBeFocused();
  });
}


test("notification failure stays local and cached list refetch can be retried", async ({ page }) => {
  let fail = false;
  await page.route("**/api/message-center**", route => fail
    ? route.fulfill({ status: 500, body: "error" })
    : route.fulfill({ json: { pending: [], history: [{ id: "h", sessionId: "missing", sessionName: "Main", createdAt: "2026-01-01T00:00:00Z", kind: "completion", summary: "已缓存的交付", pending: false }], nextCursor: null } }));
  await page.goto("/");
  const bell = page.locator(".message-trigger");
  const panel = page.locator("#message-center-panel");
  await bell.click();
  await expect(panel.getByText("已缓存的交付")).toBeVisible();
  await page.keyboard.press("Escape");
  const focused = await page.evaluate(() => document.activeElement?.outerHTML);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("message-source-unavailable", { detail: "missing" })));
  await expect(panel).toHaveCount(0);
  await expect(page.locator(".message-source-notice")).toContainText("找不到这条原消息");
  expect(await page.evaluate(() => document.activeElement?.outerHTML)).toBe(focused);
  fail = true;
  await bell.click();
  await expect(panel.getByText("已缓存的交付")).toBeVisible();
  await expect(panel.getByText("消息暂时无法加载")).toBeVisible();
  fail = false;
  await panel.getByRole("button", { name: "重新加载消息" }).click();
  await expect(panel.getByText("消息暂时无法加载")).toHaveCount(0);
  await expect(panel.getByText("已缓存的交付")).toBeVisible();
});


test("SSE reconnect reconciles loaded history pages", async ({ page, request }) => {
  const snapshot = await (await request.get("/api/snapshot")).json();
  const session = snapshot.sessions.find((s: { target: string }) => s.target === "main");
  let updated = false, fetches = 0;
  const item = (id: string, summary: string, pending: boolean) => ({ id, sessionId: session.id, sessionName: "Main", createdAt: "2026-01-01T00:00:00Z", kind: "attention", summary, pending });
  await page.route("**/api/message-center**", route => {
    fetches++;
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    return route.fulfill({ json: cursor
      ? { pending: [], history: [item("old", "更早的消息", false)], nextCursor: null }
      : { pending: updated ? [] : [item("p", "断线期间变化", true)], history: updated ? [item("p", "断线期间变化", false)] : [], nextCursor: "next" } });
  });
  const connected = page.waitForResponse(response => new URL(response.url()).pathname === "/api/events");
  await page.goto("/");
  await connected;
  await page.locator(".message-trigger").click();
  const panel = page.locator("#message-center-panel");
  await panel.getByRole("button", { name: "查看更早消息" }).click();
  await expect(panel.getByText("更早的消息")).toBeVisible();
  await request.post("/__test/evolution/connection", { data: { blocked: true } });
  updated = true;
  const before = fetches;
  const reconnected = page.waitForResponse(response => new URL(response.url()).pathname === "/api/events" && response.status() === 200, { timeout: 30000 });
  await request.post("/__test/evolution/connection", { data: { blocked: false } });
  await reconnected;
  await expect.poll(() => fetches).toBeGreaterThanOrEqual(before + 2);
  await expect(panel.getByText("断线期间变化")).toHaveCount(1);
  await expect(panel.locator(".message-group").first().getByText("断线期间变化")).toHaveCount(0);
  await expect(panel.getByText("更早的消息")).toBeVisible();
});

test("live invalidation refetches loaded history pages and removes pending duplicates", async ({ page, request }) => {
  const snapshot = await (await request.get("/api/snapshot")).json();
  const session = snapshot.sessions.find((s: { target: string }) => s.target === "main");
  let updated = false, fetches = 0;
  const item = (id: string, summary: string, pending: boolean) => ({ id, sessionId: session.id, sessionName: "Main", createdAt: "2026-01-01T00:00:00Z", kind: "attention", summary, pending });
  await page.route("**/api/message-center**", route => {
    fetches++;
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    return route.fulfill({ json: cursor
      ? { pending: [], history: [item("old", "更早的消息", false)], nextCursor: null }
      : { pending: updated ? [] : [item("p", "状态变化的消息", true)], history: updated ? [item("p", "状态变化的消息", false)] : [], nextCursor: "next" } });
  });
  const connected = page.waitForResponse(response => new URL(response.url()).pathname === "/api/events");
  await page.goto("/");
  await connected;
  await page.locator(".message-trigger").click();
  const panel = page.locator("#message-center-panel");
  await panel.getByRole("button", { name: "查看更早消息" }).click();
  await expect(panel.getByText("更早的消息")).toBeVisible();
  const before = fetches;
  updated = true;
  await request.post(`/__test/messages/${session.id}`, { data: { type: "normal", content: "触发列表刷新" } });
  await expect.poll(() => fetches).toBeGreaterThanOrEqual(before + 2);
  await expect(panel.getByText("状态变化的消息")).toHaveCount(1);
  await expect(panel.locator(".message-group").first().getByText("状态变化的消息")).toHaveCount(0);
  await expect(panel.getByText("更早的消息")).toBeVisible();
});
