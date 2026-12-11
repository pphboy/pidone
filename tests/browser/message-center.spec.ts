import { test, expect } from "@playwright/test";

for (const width of [1440, 360]) for (const locale of ["zh-CN", "en"]) {
  test(`mark read icon keyboard and tooltip ${locale} ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.addInitScript(language => localStorage.setItem("pidone.language", language), locale);
    await page.route("**/api/projects/P-000000000001/snapshot", async route => {
      const response = await route.fetch();
      const snapshot = await response.json();
      snapshot.pendingMainActionIds = ["controlled-pending"];
      await route.fulfill({ response, json: snapshot });
    });
    await page.goto("/projects/P-000000000001");
    const bell = page.locator(".message-trigger");
    await expect(bell.locator(".message-dot")).toHaveCount(1);
    await bell.click();
    const panel = page.locator("#message-center-panel");
    const mark = panel.getByRole("button", { name: locale === "en" ? "Mark all as read" : "全部标为已读" });
    const hint = panel.locator(".message-read-hint");
    await expect(mark).toHaveText("");
    await expect(mark.locator("svg")).toHaveCount(1);
    await expect(hint).toBeHidden();
    await mark.hover();
    await expect(hint).toHaveText(locale === "en" ? "Mark all as read" : "全部标为已读");
    await expect(hint).toBeVisible();
    await page.mouse.move(0, 0);
    await panel.locator("h2").focus();
    await page.keyboard.press("Tab");
    await expect(mark).toBeFocused();
    await expect(hint).toBeVisible();
    expect(await mark.evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe("none");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press("Enter");
    await expect(bell.locator(".message-dot")).toHaveCount(0);
    await expect(mark).toHaveAttribute("aria-disabled", "true");
    await expect(mark).toBeFocused();
    await expect(hint).toHaveText(locale === "en" ? "No unread messages" : "没有未读消息");
    await page.keyboard.press("Space");
    await expect(bell.locator(".message-dot")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(bell).toBeFocused();
    await page.reload();
    await expect(bell.locator(".message-dot")).toHaveCount(0);
  });
}

for (const width of [1440, 360]) for (const locale of ["zh-CN", "en"]) {
  test(`mixed pending read states ${locale} ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    await page.addInitScript(language => {
      localStorage.setItem("pidone.language", language);
      if (!localStorage.getItem("pidone-message-read-v1:P-000000000001")) localStorage.setItem("pidone-message-read-v1:P-000000000001", JSON.stringify(["read"]));
    }, locale);
    await page.route("**/api/projects/P-000000000001/snapshot", async route => {
      const response = await route.fetch(), snapshot = await response.json();
      snapshot.pendingMainActionIds = ["read", "unread"];
      await route.fulfill({ response, json: snapshot });
    });
    const item = (id: string, summary: string, pending: boolean, kind = "question") => ({ id, summary, pending, kind, sessionId: "missing", sessionName: "Main", createdAt: "2026-01-01T00:00:00Z" });
    await page.route("**/api/projects/P-000000000001/message-center**", route => route.fulfill({ json: { pending: [item("unread", "未读问题", true), item("read", "已读提案", true, "proposal"), item("stale", "快照外问题", true)], history: [item("history", "历史交付", false, "completion")], nextCursor: null } }));
    await page.goto("/projects/P-000000000001");
    const bell = page.locator(".message-trigger"), panel = page.locator("#message-center-panel");
    await bell.click();
    const unread = panel.getByRole("button", { name: /未读问题/ }), read = panel.getByRole("button", { name: /已读提案/ });
    await expect(unread).toHaveAttribute("data-unread", "true");
    await expect(read).not.toHaveAttribute("data-unread");
    await expect(panel.getByRole("button", { name: /快照外问题/ })).not.toHaveAttribute("data-unread");
    await expect(panel.getByRole("button", { name: /历史交付/ })).not.toHaveAttribute("data-unread");
    await expect(unread).toHaveAccessibleName(locale === "en" ? /Pending.*Unread/ : /待处理.*未读/);
    await expect(read).toHaveAccessibleName(locale === "en" ? /Pending.*Read/ : /待处理.*已读/);
    expect(await unread.evaluate(el => getComputedStyle(el).backgroundColor)).toBe("rgb(239, 245, 250)");
    expect(await unread.evaluate(el => getComputedStyle(el, "::before").width)).toBe("2px");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (locale === "zh-CN") await page.screenshot({ path: testInfo.outputPath(`mixed-${width}.png`) });
    const before = await unread.boundingBox();
    const mark = panel.getByRole("button", { name: locale === "en" ? "Mark all as read" : "全部标为已读" });
    await mark.focus();
    await page.keyboard.press("Enter");
    await expect(unread).not.toHaveAttribute("data-unread");
    await expect(unread).toHaveAccessibleName(locale === "en" ? /Pending.*Read/ : /待处理.*已读/);
    expect(await unread.boundingBox()).toEqual(before);
    await expect(bell.locator(".message-dot")).toHaveCount(0);
    await page.reload();
    await bell.click();
    await expect(panel.getByRole("button", { name: /未读问题/ })).not.toHaveAttribute("data-unread");
  });
}

test("read storage failure stays on this page and is reported locally", async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "pidone-message-read-v1:P-000000000001") throw new DOMException("Blocked", "SecurityError");
      return original.call(this, key, value);
    };
  });
  await page.route("**/api/projects/P-000000000001/snapshot", async route => {
    const response = await route.fetch();
    const snapshot = await response.json();
    snapshot.pendingMainActionIds = ["controlled-pending"];
    await route.fulfill({ response, json: snapshot });
  });
  await page.goto("/projects/P-000000000001");
  const bell = page.locator(".message-trigger"), panel = page.locator("#message-center-panel");
  await expect(bell.locator(".message-dot")).toHaveCount(1);
  await bell.click();
  await panel.getByRole("button", { name: "全部标为已读" }).click();
  await expect(bell.locator(".message-dot")).toHaveCount(0);
  await expect(panel.getByRole("status").filter({ hasText: "无法保存已读状态" })).toBeVisible();
  await page.reload();
  await expect(bell.locator(".message-dot")).toHaveCount(1);
});

for (const width of [1440, 360]) {
  test(`message center retry, pending priority and keyboard dismissal at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    let fail = true;
    await page.route("**/api/projects/P-000000000001/message-center**", async route => {
      if (fail) return route.fulfill({ status: 500, body: "error" });
      return route.fulfill({ json: { pending: [{ id: "p", sessionId: "missing", sessionName: "Main", createdAt: "2026-01-01T00:00:00Z", kind: "question", summary: "待回答问题", pending: true }], history: [{ id: "h", sessionId: "missing", sessionName: "Main", createdAt: "2026-01-01T00:00:00Z", kind: "completion", summary: "交付完成", pending: false }], nextCursor: null } });
    });
    await page.goto("/projects/P-000000000001");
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
  await page.route("**/api/projects/P-000000000001/message-center**", route => fail
    ? route.fulfill({ status: 500, body: "error" })
    : route.fulfill({ json: { pending: [], history: [{ id: "h", sessionId: "missing", sessionName: "Main", createdAt: "2026-01-01T00:00:00Z", kind: "completion", summary: "已缓存的交付", pending: false }], nextCursor: null } }));
  await page.goto("/projects/P-000000000001");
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
  const snapshot = await (await request.get("/api/projects/P-000000000001/snapshot")).json();
  const session = snapshot.sessions.find((s: { target: string }) => s.target === "main");
  let updated = false, fetches = 0;
  const item = (id: string, summary: string, pending: boolean) => ({ id, sessionId: session.id, sessionName: "Main", createdAt: "2026-01-01T00:00:00Z", kind: "attention", summary, pending });
  await page.route("**/api/projects/P-000000000001/message-center**", route => {
    fetches++;
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    return route.fulfill({ json: cursor
      ? { pending: [], history: [item("old", "更早的消息", false)], nextCursor: null }
      : { pending: updated ? [] : [item("p", "断线期间变化", true)], history: updated ? [item("p", "断线期间变化", false)] : [], nextCursor: "next" } });
  });
  const connected = page.waitForResponse(response => new URL(response.url()).pathname === "/api/projects/P-000000000001/events");
  await page.goto("/projects/P-000000000001");
  await connected;
  await page.locator(".message-trigger").click();
  const panel = page.locator("#message-center-panel");
  await panel.getByRole("button", { name: "查看更早消息" }).click();
  await expect(panel.getByText("更早的消息")).toBeVisible();
  await request.post("/__test/evolution/connection", { data: { blocked: true } });
  updated = true;
  const before = fetches;
  const reconnected = page.waitForResponse(response => new URL(response.url()).pathname === "/api/projects/P-000000000001/events" && response.status() === 200, { timeout: 30000 });
  await request.post("/__test/evolution/connection", { data: { blocked: false } });
  await reconnected;
  await expect.poll(() => fetches).toBeGreaterThanOrEqual(before + 2);
  await expect(panel.getByText("断线期间变化")).toHaveCount(1);
  await expect(panel.locator(".message-group").first().getByText("断线期间变化")).toHaveCount(0);
  await expect(panel.getByText("更早的消息")).toBeVisible();
});

test("live invalidation refetches loaded history pages and removes pending duplicates", async ({ page, request }) => {
  const snapshot = await (await request.get("/api/projects/P-000000000001/snapshot")).json();
  const session = snapshot.sessions.find((s: { target: string }) => s.target === "main");
  let updated = false, fetches = 0;
  const item = (id: string, summary: string, pending: boolean) => ({ id, sessionId: session.id, sessionName: "Main", createdAt: "2026-01-01T00:00:00Z", kind: "attention", summary, pending });
  await page.route("**/api/projects/P-000000000001/message-center**", route => {
    fetches++;
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    return route.fulfill({ json: cursor
      ? { pending: [], history: [item("old", "更早的消息", false)], nextCursor: null }
      : { pending: updated ? [] : [item("p", "状态变化的消息", true)], history: updated ? [item("p", "状态变化的消息", false)] : [], nextCursor: "next" } });
  });
  const connected = page.waitForResponse(response => new URL(response.url()).pathname === "/api/projects/P-000000000001/events");
  await page.goto("/projects/P-000000000001");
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
