import { writeFile } from "node:fs/promises";
import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import type { ChatSession, Message, Snapshot, Task, TaskView } from "../../src/shared/contracts.js";
import { expectCardLanding, expectNoLanding, expectTextLanding, landingCard } from "./message-landing.fixture.js";


async function ensureSessions(page: import("@playwright/test").Page) {
  if (!await page.locator(".session-picker").isVisible()) await page.locator(".session-trigger").click();
}

type AlertFixtureOptions = {
  permission: "default" | "granted" | "denied";
  soundFails: boolean;
  deferPermission?: boolean;
  unsupported?: boolean;
  audioState?: "running" | "suspended";
};

async function installAlertFixture(
  page: Page,
  options: AlertFixtureOptions = { permission: "default", soundFails: false },
) {
  await page.addInitScript((settings: AlertFixtureOptions) => {
    type Note = {
      title: string;
      options?: { body?: string; silent?: boolean };
      onclick: (() => void) | null;
      close(): void;
    };
    const fixture = {
      permissionRequests: 0,
      notifications: [] as Note[],
      beeps: 0,
      resumes: 0,
      contexts: 0,
      allowPermission: () => {},
      allowSound: () => { settings.soundFails = false; },
      setPermission: (value: NotificationPermission) => { FakeNotification.permission = value; },
    };
    class FakeNotification {
      static permission: NotificationPermission = settings.permission;
      static requestPermission() {
        fixture.permissionRequests++;
        if (settings.deferPermission) return new Promise<NotificationPermission>((resolve) => {
          fixture.allowPermission = () => { FakeNotification.permission = "granted"; resolve("granted"); };
        });
        FakeNotification.permission = "granted";
        return Promise.resolve("granted" as NotificationPermission);
      }
      title: string;
      options?: { body?: string; silent?: boolean };
      onclick: (() => void) | null = null;
      constructor(title: string, options?: { body?: string; silent?: boolean }) {
        this.title = title;
        this.options = options;
        fixture.notifications.push(this);
      }
      close() {}
    }
    class FakeAudioContext {
      state: AudioContextState = settings.audioState ?? "suspended";
      currentTime = 0;
      destination = {};
      constructor() {
        fixture.contexts++;
      }
      resume() {
        fixture.resumes++;
        if (settings.soundFails) return Promise.reject(new Error("Sound blocked"));
        this.state = "running";
        return Promise.resolve();
      }
      close() {
        this.state = "closed";
        return Promise.resolve();
      }
      createOscillator() {
        return {
          type: "sine",
          frequency: { setValueAtTime() {} },
          connect() {},
          start() {
            fixture.beeps++;
          },
          stop() {},
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
        };
      }
    }
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: settings.unsupported ? undefined : FakeNotification,
    });
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: settings.unsupported ? undefined : FakeAudioContext,
    });
    (window as unknown as { __alertFixture: typeof fixture }).__alertFixture =
      fixture;
  }, options);
}

async function readFixture(page: Page) {
  return page.evaluate(() => {
    type Note = {
      title: string;
      options?: { body?: string; silent?: boolean };
    };
    const fixture = (
      window as unknown as {
        __alertFixture: {
          permissionRequests: number;
          beeps: number;
          resumes: number;
          contexts: number;
          notifications: Note[];
        };
      }
    ).__alertFixture;
    return {
      permissionRequests: fixture.permissionRequests,
      beeps: fixture.beeps,
      resumes: fixture.resumes,
      contexts: fixture.contexts,
      notifications: fixture.notifications.map((note) => ({
        title: note.title,
        body: note.options?.body,
        silent: note.options?.silent,
      })),
    };
  });
}

async function clickNotification(page: Page, index = 0) {
  await page.evaluate(index => {
    const { notifications } = (window as unknown as { __alertFixture: { notifications: Array<{ onclick: (() => void) | null }> } }).__alertFixture;
    const click = notifications[index]?.onclick;
    if (!click) throw new Error(`Notification ${index} has no click handler`);
    click();
  }, index);
}

async function openReminders(page: Page) {
  if (!await page.getByRole("dialog", { name: "设置", exact: true }).isVisible()) {
    await page.getByRole("button", { name: "设置", exact: true }).click();
  }
  await page.getByRole("button", { name: "全局设置", exact: true }).click();
  await page.getByRole("tab", { name: "通知", exact: true }).click();
}

const alertsSwitch = (page: Page) =>
  page.getByRole("switch", { name: "任务提醒", exact: true });

async function storePreference(page: Page, raw: string | null) {
  await page.evaluate((value) => {
    if (value === null) localStorage.removeItem("pidone-alerts");
    else localStorage.setItem("pidone-alerts", value);
  }, raw);
}

const enabledRecord = '{"state":{"enabled":true},"version":0}';

test("alerts once for typed Main messages and returns to the source conversation", async ({
  page,
  request,
}) => {
  await installAlertFixture(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = (await (await request.post("/api/projects/P-000000000001/sessions", {
    data: { name: "通知原会话 A" },
  })).json()) as ChatSession;
  await page.goto(`/projects/P-000000000001?chat=${a.id}`);
  await openReminders(page);
  await expect(
    page.getByRole("switch", { name: "任务提醒", exact: true }),
  ).toBeVisible();
  expect((await readFixture(page)).permissionRequests).toBe(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".session-trigger")).toContainText(a.name);
  const textbox = page.getByRole("textbox", { name: "输入消息" });
  await textbox.fill("A 草稿");
  await ensureSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(textbox).toHaveJSProperty("textContent", "");
  await textbox.fill("B 草稿");
  const current = (await (
    await request.get("/api/projects/P-000000000001/snapshot")
  ).json()) as Snapshot;
  const b = current.sessions.filter((session) => session.target === "main").at(-1)!;
  expect(b.id).not.toBe(a.id);
  await openReminders(page);
  await page.getByRole("switch", { name: "任务提醒", exact: true }).click();
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  expect(await page.evaluate(() => localStorage.getItem("pidone-alerts"))).toBe(enabledRecord);
  await expect(page.locator(".notification-channel-state.is-ready").last()).toBeVisible();
  expect((await readFixture(page)).beeps).toBe(1);
  await page.keyboard.press("Escape");
  const normal = (await (
    await request.post(`/__test/messages/${a.id}`, {
      data: { type: "normal", content: "普通进展" },
    })
  ).json()) as Message;
  expect(normal.type).toBe("normal");
  await page.waitForTimeout(350);
  expect((await readFixture(page)).notifications).toHaveLength(0);
  expect((await readFixture(page)).beeps).toBe(1);
  const attention = (await (
    await request.post(`/__test/messages/${a.id}`, {
      data: { type: "attention", content: "需要处理的事项" },
    })
  ).json()) as Message;
  await expect.poll(async () => (await readFixture(page)).notifications.length).toBe(1);
  let fixture = await readFixture(page);
  expect(fixture.beeps).toBe(2);
  expect(fixture.notifications[0]?.title).toContain("需关注");
  expect(fixture.notifications[0]?.title).toContain(a.name);
  expect(fixture.notifications[0]?.body).toContain("需要处理的事项");
  expect(fixture.notifications[0]?.silent).toBe(true);
  await expect(textbox).toHaveJSProperty("textContent", "B 草稿");
  await expect(page.getByText("需要处理的事项")).toHaveCount(0);
  await expect(page.locator(".message-type")).toHaveCount(0);
  await request.post("/__test/messages/replay", {
    data: { messageId: attention.id },
  });
  await page.waitForTimeout(350);
  expect((await readFixture(page)).notifications).toHaveLength(1);
  expect((await readFixture(page)).beeps).toBe(2);
  await request.post("/__test/events/delivery", {
    data: { sessionId: a.id },
  });
  await page.waitForTimeout(300);
  expect((await readFixture(page)).notifications).toHaveLength(1);
  await request.post(`/__test/messages/${a.id}`, {
    data: { type: "completion", content: "交付已完成" },
  });
  await expect.poll(async () => (await readFixture(page)).notifications.length).toBe(2);
  fixture = await readFixture(page);
  expect(fixture.notifications[1]?.title).toContain("已完成");
  expect(fixture.beeps).toBe(3);
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板", exact: true }).click();
  await expect(textbox).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("pidone-alerts"))).toBe(enabledRecord);
  await clickNotification(page);
  await expect(textbox).toHaveJSProperty("textContent", "A 草稿");
  await expect(page.locator(".command-deck.docked-chat")).toBeVisible();
  await expect(page.getByText("需要处理的事项")).toBeVisible();
  const landing = page.locator(`[data-message-id="${attention.id}"]`);
  await expectTextLanding(landing);
  await textbox.click();
  await expectNoLanding(landing);
  await landing.click();
  await expectNoLanding(landing);
  await clickNotification(page);
  await expectTextLanding(landing);
  await expect(page.locator(".message-type.attention")).toHaveText("需关注");
  await expect(page.getByText("交付已完成")).toBeVisible();
  await expect(page.locator(".message-type.completion")).toHaveText("已完成");
  if (
    !(await page.locator(`button[data-session-id="${b.id}"]`).isVisible())
  )
    await ensureSessions(page);
  await page.locator(`button[data-session-id="${b.id}"]`).click();
  await expect(textbox).toHaveJSProperty("textContent", "B 草稿");
  await openReminders(page);
  await page.getByRole("switch", { name: "任务提醒", exact: true }).click();
  await expect(page.locator(".notification-summary")).toHaveText("关闭");
  expect(await page.evaluate(() => localStorage.getItem("pidone-alerts")))
    .toBe('{"state":{"enabled":false},"version":0}');
  const quiet = await readFixture(page);
  await request.post(`/__test/messages/${a.id}`, {
    data: { type: "attention", content: "关闭后的提醒" },
  });
  await page.waitForTimeout(350);
  fixture = await readFixture(page);
  expect(fixture.notifications).toHaveLength(quiet.notifications.length);
  expect(fixture.beeps).toBe(quiet.beeps);
  await page.reload();
  await expect(page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true })).toHaveAttribute("aria-current", "page");
  expect(await page.evaluate(() => localStorage.getItem("pidone-alerts")))
    .toBe('{"state":{"enabled":false},"version":0}');
  await openReminders(page);
  await expect(
    page.getByRole("switch", { name: "任务提醒", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".notification-summary")).toHaveText("关闭");
  expect((await readFixture(page)).permissionRequests).toBe(0);
  await page.keyboard.press("Escape");
  await page.locator(".message-trigger").click();
  const panel = page.locator("#message-center-panel");
  await expect(panel.getByText("关闭后的提醒")).toBeVisible();
  expect((await readFixture(page)).notifications).toHaveLength(0);
  await panel.getByRole("button").filter({ hasText: "关闭后的提醒" }).click();
  await expect(page.getByText("关闭后的提醒")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a controlled Notification callback lands on the scope card edge only", async ({ page, request }, info) => {
  await installAlertFixture(page, { permission: "granted", soundFails: false });
  const source = (await (await request.post("/api/projects/P-000000000001/sessions", {
    data: { name: "受控范围通知原会话" },
  })).json()) as ChatSession;
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  await ensureSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }).click();
  await openReminders(page);
  await alertsSwitch(page).click();
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  await page.keyboard.press("Escape");
  const sent = await request.post(`/api/projects/P-000000000001/sessions/${source.id}/messages`, {
    data: { content: "fixture:scoped-proposal:long" },
  });
  expect(sent.ok()).toBe(true);
  await expect.poll(async () => (await readFixture(page)).notifications[0]?.body).toContain("为既有工作台审阅计划");
  expect((await readFixture(page)).notifications).toHaveLength(1);

  const card = page.locator(".question-card.scope-review").filter({ hasText: "为既有工作台审阅计划" });
  const message = card.locator("..");
  const composer = page.getByRole("textbox", { name: "输入消息" });
  await expect(card).toHaveCount(0);
  await clickNotification(page);
  await expectCardLanding(message);
  await page.screenshot({ path: info.outputPath("notification-scope-focus.png") });
  await composer.click();
  await expectNoLanding(message);
  await expect(card).toHaveCSS("border-top", "1px solid rgb(223, 228, 233)");
  await message.locator(".message-by").click();
  await expectNoLanding(message);
  await expect(card).toHaveCSS("border-top", "1px solid rgb(223, 228, 233)");
  await clickNotification(page);
  await expectCardLanding(message);
  await page.keyboard.press("Tab");
  const action = card.getByRole("button", { name: "按此范围拟提案" });
  await expect(action).toBeFocused();
  await expect(action).toHaveCSS("outline-width", "2px");
  await expectNoLanding(message);
  await expect(card).toHaveCSS("border-top", "1px solid rgb(223, 228, 233)");
});

test("a completion entry with a delivery card only marks the card", async ({ page, request }) => {
  const seeded = await request.post("/__test/live/delivery-board", { data: { legacy: true } });
  expect(seeded.ok()).toBe(true);
  const task = await seeded.json() as Task;
  const fixture = `/__test/live/delivery-board/${task.id}`;
  expect((await request.post(fixture, { data: { action: "submit" } })).ok()).toBe(true);
  const forwarded = await request.post(fixture, { data: { action: "forward" } });
  expect(forwarded.ok()).toBe(true);
  const message = await forwarded.json() as Message;
  await page.goto(`/projects/P-000000000001?chat=${task.originMainSessionId}`);
  const target = page.locator(`[data-message-id="${message.id}"]`);
  const card = landingCard(target);
  const originalBorder = await card.evaluate(el => getComputedStyle(el).borderTop);
  const originalBackground = await card.evaluate(el => getComputedStyle(el).backgroundColor);
  await page.locator(".message-trigger").click();
  await page.locator("#message-center-panel").getByRole("button").filter({ hasText: task.title }).click();
  await expectCardLanding(target);
  await expect(card).toHaveCSS("background-color", originalBackground);
  await page.getByRole("textbox", { name: "输入消息" }).click();
  await expectNoLanding(target);
  await expect(card).toHaveCSS("border-top", originalBorder);
});

test("keeps sound working when notification permission is denied", async ({
  page,
  request,
}) => {
  await installAlertFixture(page, { permission: "denied", soundFails: false });
  await page.goto("/projects/P-000000000001");
  await openReminders(page);
  const session = ((await (
    await request.get("/api/projects/P-000000000001/snapshot")
  ).json()) as Snapshot).sessions.find((row) => row.target === "main")!;
  await openReminders(page);
  await page.getByRole("switch", { name: "任务提醒", exact: true }).click();
  await expect(
    page.getByText("请在浏览器网站权限中允许通知。", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".notification-channel-state.is-ready").last()).toBeVisible();
  await expect(page.locator(".notification-summary")).toHaveText("仅提示音");
  expect((await readFixture(page)).beeps).toBe(1);
  await request.post(`/__test/messages/${session.id}`, {
    data: { type: "attention", content: "仅声音提醒" },
  });
  await expect.poll(async () => (await readFixture(page)).beeps).toBe(2);
  expect((await readFixture(page)).notifications).toHaveLength(0);
});

test("keeps notifications working when sound is unavailable", async ({
  page,
  request,
}) => {
  await installAlertFixture(page, { permission: "granted", soundFails: true });
  await page.goto("/projects/P-000000000001");
  await openReminders(page);
  const session = ((await (
    await request.get("/api/projects/P-000000000001/snapshot")
  ).json()) as Snapshot).sessions.find((row) => row.target === "main")!;
  await openReminders(page);
  await page.getByRole("switch", { name: "任务提醒", exact: true }).click();
  await expect(page.locator(".notification-summary")).toHaveText("仅系统通知");
  await expect(page.locator(".notification-channel-state.is-problem")).toBeVisible();
  await request.post(`/__test/messages/${session.id}`, {
    data: { type: "attention", content: "仅通知提醒" },
  });
  await expect.poll(async () => (await readFixture(page)).notifications.length).toBe(1);
  expect((await readFixture(page)).beeps).toBe(0);
});
test("unified settings keep a model draft while reminders change independently", async ({ page, request }) => {
  await installAlertFixture(page);
  await request.post("/__test/models/reset", { data: {} });
  try {
    const model = await (await request.get("/__test/models/fixture")).json();
    const current = await (await request.get("/api/projects/P-000000000001/model-settings")).json();
    expect((await request.post("/api/projects/P-000000000001/models", { data: { ...model, expectedRevision: current.revision } })).ok()).toBe(true);
    await page.goto("/projects/P-000000000001");
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "设置", exact: true });
    const before = await dialog.boundingBox();
    const navigation = page.getByRole("tablist", { name: "设置分类" });
    await expect(navigation.getByRole("tab")).toHaveText(["模型用量", "Agent", "回收站", "导出任务"]);
    await page.getByRole("button", { name: "全局设置", exact: true }).click();
    await expect(navigation.getByRole("tab")).toHaveText(["模型", "Skills", "MCP", "外观", "通知", "语言", "服务日志", "关于"]);
    await expect(page.getByRole("button", { name: "提醒设置", exact: true })).toHaveCount(0);
    await expect(page.locator(".model-settings-trigger")).toHaveText("");
    await page.getByRole("button", { name: "添加模型", exact: true }).click();
    await page.getByLabel("API 地址", { exact: true }).fill(model.baseUrl);
    await page.getByLabel("API Key", { exact: true }).fill(model.apiKey);
    await page.getByLabel("模型 ID", { exact: true }).fill("retained-draft-model");
    await page.getByRole("button", { name: "测试连接", exact: true }).click();
    await expect(page.getByText("连接测试成功", { exact: true })).toBeVisible();
    const settings = await (await request.get("/api/projects/P-000000000001/model-settings")).json();
    const writes: string[] = [];
    page.on("request", r => { if (r.method() === "POST") writes.push(r.url()); });
    await navigation.getByRole("tab", { name: "模型", exact: true }).focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("tab", { name: "MCP", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("tab", { name: "外观", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("tab", { name: "通知", exact: true })).toHaveAttribute("aria-selected", "true");
    expect((await readFixture(page)).permissionRequests).toBe(0);
    expect((await readFixture(page)).beeps).toBe(0);
    await page.getByRole("switch", { name: "任务提醒", exact: true }).click();
    await expect(page.locator(".notification-summary")).toHaveText("已开启");
    expect(await dialog.boundingBox()).toEqual(before);
    expect(await (await request.get("/api/projects/P-000000000001/model-settings")).json()).toEqual(settings);
    expect(writes).toEqual([]);
    await expect(page.getByText("模型表单已保留。", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "返回模型表单", exact: true })).toHaveCount(0);
    await navigation.getByRole("tab", { name: "模型", exact: true }).click();
    await expect(page.getByLabel("模型 ID", { exact: true })).toHaveValue("retained-draft-model");
    await expect(page.getByLabel("API Key", { exact: true })).toHaveValue(model.apiKey);
    await expect(page.getByText("连接测试成功", { exact: true })).toBeVisible();
    await expect(navigation.getByRole("tab")).toHaveText(["模型", "Skills", "MCP", "外观", "通知", "语言", "服务日志", "关于"]);
    await page.getByRole("button", { name: "保存模型", exact: true }).click();
    await expect(page.locator(".model-settings-library-list")).toContainText("retained-draft-model");
    await expect(dialog).toBeVisible();
    await navigation.getByRole("tab", { name: "通知", exact: true }).click();
    await expect(page.locator(".notification-summary")).toHaveText("已开启");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "全局设置", exact: true }).click();
    await page.getByRole("button", { name: "添加模型", exact: true }).click();
    await page.getByLabel("API Key", { exact: true }).fill("discard-on-close");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "全局设置", exact: true }).click();
    await page.getByRole("button", { name: "添加模型", exact: true }).click();
    await expect(page.getByLabel("API Key", { exact: true })).toHaveValue("");
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(model.apiKey);
    expect((await readFixture(page)).beeps).toBe(1);
  } finally { await request.post("/__test/models/reset", { data: {} }); }
});

test("notification preparation survives closing settings without repeating permission or sound", async ({ page }) => {
  await installAlertFixture(page, { permission: "default", soundFails: false, deferPermission: true });
  await page.goto("/projects/P-000000000001");
  await openReminders(page);
  const toggle = page.getByRole("switch", { name: "任务提醒", exact: true });
  await toggle.hover();
  const hint = page.getByRole("dialog").locator(".positioned-tool-hint");
  await expect(hint).toHaveText("开启提醒");
  await expect(hint).toBeVisible();
  await toggle.click();
  await expect(hint).toHaveCount(0);
  await expect(toggle).toBeDisabled();
  await expect(page.locator(".notification-summary")).toHaveText("正在开启…");
  expect((await readFixture(page)).permissionRequests).toBe(1);
  expect((await readFixture(page)).beeps).toBe(1);
  await page.keyboard.press("Escape");
  await openReminders(page);
  await expect(toggle).toBeDisabled();
  expect((await readFixture(page)).permissionRequests).toBe(1);
  await page.evaluate(() => (window as unknown as { __alertFixture: { allowPermission(): void } }).__alertFixture.allowPermission());
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  await expect(toggle).toBeEnabled();
  expect((await readFixture(page)).beeps).toBe(1);
});

test("notification recovery works despite a model read failure and fits desktop and mobile", async ({ page }, info) => {
  await installAlertFixture(page, { permission: "denied", soundFails: true });
  await page.route("**/api/model-settings", route => route.fulfill({ status: 503, json: { message: "模型配置暂不可读" } }));
  const writes: string[] = [];
  page.on("request", r => { if (r.method() === "POST") writes.push(r.url()); });
  await page.goto("/projects/P-000000000001");
  await openReminders(page);
  await page.getByRole("switch", { name: "任务提醒", exact: true }).click();
  await expect(page.locator(".notification-summary")).toHaveText("暂不可用");
  await expect(page.getByText("当前没有可用的提醒方式。", { exact: true })).toBeVisible();
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 720 });
    const recovery = page.getByRole("button", { name: "重新尝试", exact: true });
    await recovery.scrollIntoViewIfNeeded();
    await expect(recovery).toBeInViewport();
    await recovery.hover();
    const hint = page.getByRole("dialog").locator(".positioned-tool-hint");
    await expect(hint).toHaveText("重新尝试当前浏览器授权，并试听提示音");
    await expect(hint).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "关闭设置", exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByRole("tablist", { name: "设置分类" }).getByRole("tab")).toHaveText(["模型", "Skills", "MCP", "外观", "通知", "语言", "服务日志", "关于"]);
    await page.screenshot({ path: info.outputPath(`t2-notifications-${width}.png`) });
  }
  const models = page.getByRole("tab", { name: "模型", exact: true });
  await models.focus(); await page.keyboard.press("End");
  const about = page.getByRole("tab", { name: "关于", exact: true });
  await expect(about).toBeFocused();
  await page.keyboard.press("Home");
  for (let index = 0; index < 2; index += 1) await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "MCP", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "外观", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "通知", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "语言", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "服务日志", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(about).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(models).toBeFocused();
  for (let index = 0; index < 4; index += 1) await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "通知", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.evaluate(() => (window as unknown as { __alertFixture: { allowSound(): void } }).__alertFixture.allowSound());
  await page.getByRole("button", { name: "重新尝试", exact: true }).click();
  await expect(page.locator(".notification-summary")).toHaveText("仅提示音");
  expect((await readFixture(page)).beeps).toBe(1);
  expect((await readFixture(page)).permissionRequests).toBe(0);
  await page.reload(); await openReminders(page);
  await expect(page.locator(".notification-summary")).toHaveText("暂不可用");
  await expect(alertsSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".notification-channel-state")).toHaveText(["未授权", "待启用"]);
  expect((await readFixture(page)).beeps).toBe(0);
  expect((await readFixture(page)).permissionRequests).toBe(0);
  expect(writes).toEqual([]);
});

test("existing browser authorization alone does not enable reminders", async ({ page }) => {
  await installAlertFixture(page, { permission: "granted", soundFails: false, audioState: "running" });
  await page.goto("/projects/P-000000000001"); await openReminders(page);
  await expect(page.locator(".notification-summary")).toHaveText("关闭");
  await expect(page.getByText("浏览器已允许通知，开启提醒后生效。", { exact: true })).toBeVisible();
  expect((await readFixture(page)).permissionRequests).toBe(0);
  expect((await readFixture(page)).beeps).toBe(0);
  await alertsSwitch(page).click();
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  await page.reload(); await openReminders(page);
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  await expect(alertsSwitch(page)).toHaveAttribute("aria-checked", "true");
  const restored = await readFixture(page);
  expect(restored.permissionRequests).toBe(0);
  expect(restored.beeps).toBe(0);
  expect(restored.resumes).toBe(0);
});

test("unsupported reminder capabilities offer no futile retry", async ({ page }) => {
  await installAlertFixture(page, { permission: "default", soundFails: false, unsupported: true });
  await page.goto("/projects/P-000000000001"); await openReminders(page);
  await page.getByRole("switch", { name: "任务提醒", exact: true }).click();
  await expect(page.locator(".notification-summary")).toHaveText("暂不可用");
  await expect(page.locator(".notification-channel-state")).toHaveText(["不支持", "不支持"]);
  await expect(page.getByRole("button", { name: "重新尝试", exact: true })).toHaveCount(0);
  await page.getByRole("switch", { name: "任务提醒", exact: true }).click();
  await expect(page.locator(".notification-summary")).toHaveText("关闭");
});

test("reminder preference stays in this browser and origin", async ({ page, browser }) => {
  const fixture = { permission: "granted" as const, soundFails: false, audioState: "running" as const };
  await installAlertFixture(page, fixture);
  await page.goto("/projects/P-000000000001"); await openReminders(page);
  await expect(page.locator(".notification-summary")).toHaveText("关闭");
  await alertsSwitch(page).click();
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  expect(await page.evaluate(() => localStorage.getItem("pidone-alerts"))).toBe(enabledRecord);
  expect((await readFixture(page)).permissionRequests).toBe(0);

  await page.reload(); await openReminders(page);
  await expect(alertsSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  const restored = await readFixture(page);
  expect(restored.permissionRequests).toBe(0);
  expect(restored.beeps).toBe(0);
  expect(restored.resumes).toBe(0);

  const sameOrigin = await page.context().newPage();
  await installAlertFixture(sameOrigin, fixture);
  await sameOrigin.goto("/projects/P-000000000001"); await openReminders(sameOrigin);
  await expect(sameOrigin.locator(".notification-summary")).toHaveText("已开启");
  expect((await readFixture(sameOrigin)).beeps).toBe(0);

  const otherContext = await browser.newContext();
  try {
    const other = await otherContext.newPage();
    await installAlertFixture(other, fixture);
    await other.goto("/projects/P-000000000001"); await openReminders(other);
    await expect(other.locator(".notification-summary")).toHaveText("关闭");
  } finally {
    await otherContext.close();
  }

  const port = new URL(page.url()).port;
  const otherOrigin = await page.context().newPage();
  await installAlertFixture(otherOrigin, fixture);
  await otherOrigin.goto(`http://localhost:${port}/projects/P-000000000001`);
  await openReminders(otherOrigin);
  await expect(otherOrigin.locator(".notification-summary")).toHaveText("关闭");
  expect(await otherOrigin.evaluate(() => localStorage.getItem("pidone-alerts"))).toBeNull();

  await openReminders(page);
  await alertsSwitch(page).click();
  await expect(page.locator(".notification-summary")).toHaveText("关闭");
  expect(await page.evaluate(() => localStorage.getItem("pidone-alerts")))
    .toBe('{"state":{"enabled":false},"version":0}');
  await page.reload(); await openReminders(page);
  await expect(alertsSwitch(page)).toHaveAttribute("aria-checked", "false");
  await expect(page.locator(".notification-summary")).toHaveText("关闭");
  expect((await readFixture(page)).permissionRequests).toBe(0);

  const disabledPage = await page.context().newPage();
  await installAlertFixture(disabledPage, fixture);
  await disabledPage.goto("/projects/P-000000000001"); await openReminders(disabledPage);
  await expect(disabledPage.locator(".notification-summary")).toHaveText("关闭");
  await expect(alertsSwitch(disabledPage)).toHaveAttribute("aria-checked", "false");
});

test("a restored reminder alerts only for new Main messages", async ({ page, request }) => {
  await installAlertFixture(page, { permission: "granted", soundFails: false, audioState: "running" });
  await page.goto("/projects/P-000000000001");
  await storePreference(page, enabledRecord);
  await page.reload(); await openReminders(page);
  await expect(alertsSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  let runtime = await readFixture(page);
  expect(runtime).toMatchObject({ permissionRequests: 0, beeps: 0, resumes: 0 });
  await page.keyboard.press("Escape");

  const session = ((await (
    await request.get("/api/projects/P-000000000001/snapshot")
  ).json()) as Snapshot).sessions.find((row) => row.target === "main")!;
  const attention = (await (
    await request.post(`/__test/messages/${session.id}`, {
      data: { type: "attention", content: "恢复后的新提醒" },
    })
  ).json()) as Message;
  await expect.poll(async () => (await readFixture(page)).notifications.length).toBe(1);
  runtime = await readFixture(page);
  expect(runtime.beeps).toBe(1);
  await request.post("/__test/messages/replay", { data: { messageId: attention.id } });
  await page.waitForTimeout(350);
  expect((await readFixture(page)).notifications).toHaveLength(1);
  expect((await readFixture(page)).beeps).toBe(1);

  // A new load reads history without backfilling or replaying old alerts.
  await page.reload(); await openReminders(page);
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  runtime = await readFixture(page);
  expect(runtime.notifications).toHaveLength(0);
  expect(runtime.beeps).toBe(0);
  expect(runtime.permissionRequests).toBe(0);
  expect(runtime.resumes).toBe(0);
  await page.keyboard.press("Escape");
  await request.post(`/__test/messages/${session.id}`, {
    data: { type: "completion", content: "恢复后的完成提醒" },
  });
  await expect.poll(async () => (await readFixture(page)).notifications.length).toBe(1);
  expect((await readFixture(page)).beeps).toBe(1);

  // Changed permission is shown as-is; only the user's retry requests again.
  await page.addInitScript(() => {
    (window as unknown as { __alertFixture?: { setPermission(value: NotificationPermission): void } })
      .__alertFixture?.setPermission("default");
  });
  await page.reload(); await openReminders(page);
  await expect(alertsSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".notification-summary")).toHaveText("仅提示音");
  await expect(page.getByText("可重新尝试申请通知权限。", { exact: true })).toBeVisible();
  expect((await readFixture(page)).permissionRequests).toBe(0);
  await page.getByRole("button", { name: "重新尝试", exact: true }).click();
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  expect((await readFixture(page)).permissionRequests).toBe(1);
});

test("restoring a saved reminder leaves gesture-bound sound pending", async ({ page, request }, info) => {
  await installAlertFixture(page, { permission: "granted", soundFails: false, audioState: "suspended" });
  await page.goto("/projects/P-000000000001");
  await storePreference(page, enabledRecord);
  await page.reload(); await openReminders(page);
  await expect(alertsSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".notification-summary")).toHaveText("仅系统通知");
  await expect(page.locator(".notification-channel-state")).toHaveText(["可用", "待启用"]);
  await expect(page.getByText("浏览器需要你的操作才能启用声音，可点击“重新尝试”。", { exact: true })).toBeVisible();
  await expect(page.locator(".notification-pending")).toHaveCount(0);
  await expect(page.locator(".notification-summary")).not.toHaveText("正在开启…");
  let runtime = await readFixture(page);
  expect(runtime.permissionRequests).toBe(0);
  expect(runtime.resumes).toBe(0);
  expect(runtime.beeps).toBe(0);
  expect(runtime.contexts).toBe(1);

  const session = ((await (
    await request.get("/api/projects/P-000000000001/snapshot")
  ).json()) as Snapshot).sessions.find((row) => row.target === "main")!;
  await page.keyboard.press("Escape");
  await request.post(`/__test/messages/${session.id}`, {
    data: { type: "attention", content: "仅系统通知恢复" },
  });
  await expect.poll(async () => (await readFixture(page)).notifications.length).toBe(1);
  expect((await readFixture(page)).beeps).toBe(0);

  for (const width of [1280, 360]) {
    await openReminders(page);
    await page.setViewportSize({ width, height: 720 });
    const retry = page.getByRole("button", { name: "重新尝试", exact: true });
    await retry.scrollIntoViewIfNeeded();
    await expect(retry).toBeInViewport();
    await expect(alertsSwitch(page)).toBeInViewport();
    await expect(page.getByText("选择保存在此浏览器和访问地址中，清除网站数据后恢复默认关闭；实际提醒仅在页面打开时生效。", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath(`restored-alerts-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "重新尝试", exact: true }).click();
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  runtime = await readFixture(page);
  expect(runtime.permissionRequests).toBe(0);
  expect(runtime.resumes).toBe(1);
  expect(runtime.beeps).toBe(1);
  expect(runtime.contexts).toBe(2);

  await page.reload(); await openReminders(page);
  await expect(alertsSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".notification-summary")).toHaveText("仅系统通知");
  runtime = await readFixture(page);
  expect(runtime.resumes).toBe(0);
  expect(runtime.beeps).toBe(0);
  expect(runtime.permissionRequests).toBe(0);
});

test("invalid or missing reminder records fall back to off", async ({ page }) => {
  await installAlertFixture(page, { permission: "granted", soundFails: false, audioState: "running" });
  await page.goto("/projects/P-000000000001");
  const invalid = [
    "not json",
    "{}",
    "null",
    '"true"',
    '{"state":{"enabled":"yes"},"version":0}',
    '{"state":{},"version":0}',
    '{"state":{"enabled":true},"version":1}',
    '{"state":{"enabled":true}}',
  ];
  for (const raw of invalid) {
    await storePreference(page, raw);
    await page.reload(); await openReminders(page);
    await expect(page.locator(".notification-summary")).toHaveText("关闭");
    await expect(alertsSwitch(page)).toHaveAttribute("aria-checked", "false");
    await expect(page.locator(".notification-storage")).toHaveCount(0);
    expect((await readFixture(page)).permissionRequests).toBe(0);
    expect((await readFixture(page)).beeps).toBe(0);
    await page.keyboard.press("Escape");
  }
  await storePreference(page, null);
  await page.reload(); await openReminders(page);
  await expect(page.locator(".notification-summary")).toHaveText("关闭");
  await expect(page.locator(".notification-storage")).toHaveCount(0);
  await expect(page.getByText("浏览器已允许通知，开启提醒后生效。", { exact: true })).toBeVisible();
});

test("a blocked preference read keeps the page usable", async ({ page }) => {
  await installAlertFixture(page, { permission: "granted", soundFails: false, audioState: "running" });
  await page.addInitScript(() => {
    const original = Storage.prototype.getItem;
    (window as unknown as { __blockAlertsRead: boolean }).__blockAlertsRead = true;
    Storage.prototype.getItem = function (key: string) {
      if ((window as unknown as { __blockAlertsRead: boolean }).__blockAlertsRead && key === "pidone-alerts")
        throw new DOMException("blocked", "SecurityError");
      return original.call(this, key);
    };
  });
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  await ensureSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话", exact: true }).click();
  await openReminders(page);
  await expect(page.locator(".notification-summary")).toHaveText("关闭");
  const notice = page.getByRole("status").filter({ hasText: "无法读取保存的任务提醒选择，本次默认关闭。" });
  await expect(notice).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __blockAlertsRead: boolean }).__blockAlertsRead = false;
  });
  await alertsSwitch(page).click();
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  await expect(notice).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("pidone-alerts"))).toBe(enabledRecord);
  await page.keyboard.press("Escape");
  await page.getByRole("textbox", { name: "输入消息" }).fill("fixture:chat");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByText("已收到。可以继续补充需求和参考材料。")).toBeVisible();
});

test("a failed reminder save stays on the current page", async ({ page }, info) => {
  await installAlertFixture(page, { permission: "granted", soundFails: false, audioState: "running" });
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "pidone-alerts") throw new DOMException("blocked", "SecurityError");
      return original.call(this, key, value);
    };
  });
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  await ensureSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话", exact: true }).click();
  const writes: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST") writes.push(r.url()); });
  await openReminders(page);
  await alertsSwitch(page).click();
  await expect(page.locator(".notification-summary")).toHaveText("已开启");
  const notice = page.getByRole("status").filter({ hasText: "此次选择未保存，刷新后可能恢复此前选择。" });
  await expect(notice).toBeVisible();
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("pidone-alerts"))).toBeNull();
  await expect(page.getByText("选择保存在此浏览器和访问地址中，清除网站数据后恢复默认关闭；实际提醒仅在页面打开时生效。", { exact: true })).toBeVisible();
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 720 });
    await notice.scrollIntoViewIfNeeded();
    await expect(notice).toBeInViewport();
    await expect(alertsSwitch(page)).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath(`alert-storage-error-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.keyboard.press("Escape");
  await page.getByRole("textbox", { name: "输入消息" }).fill("fixture:chat");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByText("已收到。可以继续补充需求和参考材料。")).toBeVisible();
  await page.reload(); await openReminders(page);
  await expect(page.locator(".notification-summary")).toHaveText("关闭");
  await expect(alertsSwitch(page)).toHaveAttribute("aria-checked", "false");
});

test("workbench routes real commands, stops the right unit and shows origin-scoped delivery", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const initialTaskIds = ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot).tasks.map((task) => task.id).sort();
  await page.goto("/projects/P-000000000001");
  await expect(
    page.getByRole("heading", { name: "任务看板", exact: true }),
  ).toBeVisible();
  expect(((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot).tasks.map((task) => task.id).sort()).toEqual(initialTaskIds);
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("textbox", { name: "输入消息" }).fill("工作台验收任务");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await page.getByRole("button", { name: "查看提案", exact: true }).last().click();
  await page.getByRole("dialog").getByRole("button", { name: "创建并执行", exact: true }).click();
  await expect
    .poll(
      async () =>
        ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot)
          .tasks.find((task) => !initialTaskIds.includes(task.id))?.status,
    )
    .toBe("running");
  const snapshot = (await (
      await request.get("/api/projects/P-000000000001/snapshot")
    ).json()) as Snapshot,
    task = snapshot.tasks.find((task) => !initialTaskIds.includes(task.id))!,
    a = task.originMainSessionId;
  await expect
    .poll(
      async () =>
        (
          (await (
            await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)
          ).json()) as TaskView
        ).executions.filter((e) => e.role === "worker").length,
    )
    .toBe(1);
  await page.getByRole("textbox", { name: "输入消息" }).fill("慢速回复");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "停止生成", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  expect(
    ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot).tasks.find((item) => item.id === task.id)
      ?.status,
  ).toBe("running");
  await page.getByRole("textbox", { name: "输入消息" }).fill("A 未发送的草稿");
  await ensureSessions(page);
  await page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent", "");
  const b = (
    (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot
  ).sessions.filter((s) => s.target === "main").at(-1)!;
  expect(b.id).not.toBe(a);
  await page.getByRole("textbox", { name: "输入消息" }).fill("只讨论B");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByText("这是 B 的独立讨论。")).toBeVisible();
  await page.getByRole("button", { name: "与任务看板并排", exact: true }).click();
  await page
    .getByRole("button", { name: "查看任务 工作台验收任务", exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: "Task 详情" })).toBeVisible();
  await page.getByRole("tab", { name: "团队" }).click();
  await expect(
    page.locator(".task-team-roster").getByText("Fixture Coder", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "与 TaskLead 对话" }).click();
  await page.getByRole("button", { name: "与任务看板并排", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "暂停任务", exact: true }),
  ).toBeVisible();
  const pauseWrites: string[] = [];
  page.on("request", req => { if (req.method() === "POST" && new URL(req.url()).pathname.endsWith("/pause")) pauseWrites.push(new URL(req.url()).pathname); });
  await page.getByRole("button", { name: "暂停任务", exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          (await (
            await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)
          ).json()) as TaskView
        ).status,
    )
    .toBe("paused");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent", "A 未发送的草稿");
  // The fixture may answer more than one pause event with the same model text.
  // Check the visible origin discussion and independently pin the browser write.
  await expect(page.locator(".workspace-chat .messages").getByText(/Task 已暂停，原因是用户请求/).last()).toBeVisible();
  expect(pauseWrites).toEqual([`/api/projects/P-000000000001/tasks/${task.id}/pause`]);
  const paused = (await (
    await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)
  ).json()) as TaskView;
  expect(
    paused.executions
      .filter((e) => e.role === "worker")
      .every((e) => e.status === "paused"),
  ).toBe(true);
  if (!(await page.locator(`button[data-session-id="${b.id}"]`).isVisible()))
    await ensureSessions(page);
  await page.locator(`button[data-session-id="${b.id}"]`).click();
  await request.post(`/api/projects/P-000000000001/sessions/${a}/messages`, {
    data: { content: "fixture:deliver" },
  });
  await expect
    .poll(
      async () =>
        (
          (await (
            await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)
          ).json()) as TaskView
        ).status,
    )
    .toBe("completed");
  await expect(
    page.getByRole("link", { name: "打开运行中的应用" }),
  ).toHaveCount(0);
  if (!(await page.locator(`button[data-session-id="${a}"]`).isVisible()))
    await ensureSessions(page);
  await page.locator(`button[data-session-id="${a}"]`).click();
  await expect(
    page.getByRole("link", { name: "打开运行中的应用" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "任务看板", exact: true }).click();
  const completed = page.getByRole("region", { name: "已完成", exact: true });
  const deliveredCard = completed.locator(`.task-card[data-task-id="${task.id}"]`);
  await expect(deliveredCard.locator(".badge")).toHaveText("已完成");
  expect(errors).toEqual([]);
});

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 1280, height: 720 },
]) {
  test(`live logs follow actual updates and home workers refresh at ${viewport.width}x${viewport.height}`, async ({
    page,
    request,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    const { task, other } = await (
      await request.post("/__test/live/setup")
    ).json();
    let navigations = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) navigations++;
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/projects/P-000000000001");
    const card = page.locator(`[data-task-id="${task.id}"]`),
      otherCard = page.locator(`[data-task-id="${other.id}"]`);
    await expect(card.getByText("等待团队就绪")).toBeVisible();
    await expect(card.getByTestId("card-log")).toContainText("未知执行者");
    await expect(otherCard.getByTestId("card-log")).toHaveText("暂无执行输出");
    expect(await page.getByRole("dialog", { name: "Task 详情" }).count()).toBe(
      0,
    );
    await request.post(`/__test/live/${task.id}/members`, {
      data: { count: 5 },
    });
    await expect(card.locator(".avatar-stack > span")).toHaveCount(4);
    await expect(card.getByText("+2", { exact: true })).toBeVisible();
    const avatars = card.locator(".avatar-stack");
    const first = avatars.getByRole("img", { name: "Developer 1 · fixture/model · 思考强度：high", exact: true });
    const hint = page.locator(".positioned-tool-hint");
    await first.hover();
    await expect(first).not.toHaveAttribute("title");
    await expect(hint).toHaveText("Developer 1 · fixture/model · 思考强度：high");
    await expect(otherCard.getByText("等待团队就绪")).toBeVisible();
    await expect(avatars.getByRole("img", { name: "Developer 2 · fixture/model · 思考强度：off", exact: true })).toBeVisible();
    await expect(avatars.getByRole("img", { name: "Developer 3 · fixture/model · 思考强度：未记录", exact: true })).toBeVisible();
    await request.post(`/__test/live/${task.id}/members`, {
      data: { count: 5, update: true },
    });
    const updated = avatars.getByRole("img", { name: "Updated Developer · fixture/updated · 思考强度：high", exact: true });
    await expect(updated).toBeVisible();
    await expect(hint).toHaveText("Updated Developer · fixture/updated · 思考强度：high");
    await card.getByText("+2", { exact: true }).hover();
    await expect(hint).toHaveCount(0);
    await updated.hover();
    await expect(hint).toHaveText("Updated Developer · fixture/updated · 思考强度：high");
    await expect(card.getByText("+2", { exact: true })).toBeVisible();

    // The home card follows the newest public event without opening details.
    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 45, label: "initial-log" },
    });
    const initial = (await (
      await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)
    ).json()) as TaskView;
    const initialSeq = initial.events.at(-1)!.seq;
    await expect(card.getByTestId("card-log")).toHaveAttribute(
      "data-preview-key",
      `seq-${initialSeq}`,
    );
    await expect(card.locator(".card-log b")).toHaveText("Updated Developer");
    await expect(card.locator(".card-log-text")).toHaveText("实际输出示例");
    const still = await card.locator(".card-log-text").innerText();
    await page.waitForTimeout(600);
    await expect(card.locator(".card-log-text")).toHaveText(still);
    await expect(card.getByTestId("card-log")).not.toHaveClass(/entering/);
    await request.post(`/__test/live/${task.id}/action`, {
      data: { role: "worker", actorIndex: 1, label: "switch-log" },
    });
    await expect(card.locator(".card-log b")).toHaveText("Developer 2");
    await expect(card.locator(".card-log-text")).toContainText("switch-log");
    await request.post(`/__test/live/${task.id}/action`, {
      data: { role: "taskLead", label: "lead-action" },
    });
    await expect(card.locator(".card-log b")).toHaveText("Fixture Lead");
    await expect(card.locator(".card-log-text")).toContainText("lead-action");

    await card.click();
    await page.getByRole("tab", { name: "团队" }).click();
    const logs = page.getByRole("log", { name: "Task 执行日志" });
    await expect(logs).toBeVisible();
    // Identity rules are checked on records that now sit above the initial
    // virtual range, so scroll to the oldest end of the current window first.
    await expect.poll(async () => {
      await logs.evaluate((el) => { el.scrollTop = 0; });
      return logs.locator(".log-actor").filter({ hasText: /^未知执行者$/ }).count();
    }).toBe(1);
    await expect(logs.locator(".log-avatar-unknown").first()).toBeVisible();
    await page.getByLabel("筛选执行成员").selectOption("runtime");
    await expect(logs.locator(".log-actor").filter({ hasText: /^Runtime$/ }).first()).toBeVisible();
    await expect(logs.locator(".log-avatar-runtime").first()).toBeVisible();
    await page.getByLabel("筛选执行成员").selectOption("all");
    // Return to the newest records for the live-follow checks below.
    await logs.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const workerEntry = logs
      .locator(".log-entry")
      .filter({ hasText: "initial-log-44" })
      .last();
    await expect(workerEntry.locator(".log-actor")).toHaveText(
      "Updated Developer",
    );
    await expect(workerEntry.locator(".pixel-avatar")).toHaveCount(1);
    await expect(workerEntry.locator(".log-text")).toHaveText("initial-log-44");
    await expect(page.getByRole("region", { name: "日志详情" })).toHaveCount(0);
    // Collapsed virtual rows never mount the full public body.
    await expect(logs.locator(".log-full-output")).toHaveCount(0);
    await expect(logs.locator(".log-message")).toHaveCount(0);
    await expect(logs.locator(".log-command")).toHaveCount(0);
    const assertBottom = async () => {
      await expect
        .poll(() =>
          logs.evaluate(
            (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
          ),
        )
        .toBeLessThan(3);
      const box = await logs.boundingBox();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
      expect(box!.height).toBeGreaterThan(70);
    };
    // Closing a reader restores focus to the record that opened it, which may
    // sit above newly arrived records. Wait for that restoration, then use the
    // product's newest-record control or a direct tail scroll before the
    // original bottom-follow assertion.
    const settleAtBottom = async (opener: Locator) => {
      await expect(opener).toBeFocused();
      await expect
        .poll(async () => {
          const jump = page.getByRole("button", { name: "跳到最新记录" });
          if (await jump.isVisible()) await jump.click();
          else
            await logs.evaluate((el) => {
              el.scrollTop = el.scrollHeight;
            });
          return logs.evaluate(
            (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
          );
        })
        .toBeLessThan(3);
      await assertBottom();
    };
    await assertBottom();
    await assertBottom();
    const roster = page.locator(".task-team-roster");
    const rows = roster.locator(".task-team-member");
    await expect(rows).toHaveCount(6);
    const firstRow = rows.filter({ hasText: "Updated Developer" });
    await expect(firstRow).toBeVisible();
    await expect(firstRow).toHaveAttribute("data-team-hint", /Updated Developer/);
    await expect(firstRow.getByText("high", { exact: true })).toBeVisible();
    await expect(firstRow.locator(".pixel-avatar")).toHaveCount(1);
    await firstRow.hover();
    const memberFilter = roster.getByRole("button", { name: /筛选.*Updated Developer/ });
    await memberFilter.click();
    await page.getByRole("button", { name: "复制成员 ID" }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(`${task.id}-W-0`);
    await memberFilter.click();
    await page.screenshot({
      path: testInfo.outputPath(`team-${viewport.width}.png`),
      fullPage: true,
    });
    await assertBottom();

    const withActions = (await (
      await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)
    ).json()) as TaskView;
    const leadEvent = withActions.events.findLast((event) =>
      event.summary.includes("lead-action"),
    )!;
    const leadEntry = logs.locator(`[data-seq="${leadEvent.seq}"]`);
    const header = leadEntry.locator(".log-meta");
    await expect(header.locator("time")).toBeVisible();
    await expect(header.locator("strong")).toHaveText("Fixture Lead");
    await expect(header.locator(".pixel-avatar")).toHaveCount(1);
    await expect(leadEntry.locator("details.log-details")).toHaveCount(0);
    await leadEntry.locator(".task-team-log-open").click();
    const reader = page.getByRole("region", { name: "日志详情" });
    await expect(reader).toBeVisible();
    await expect(reader.locator(".log-tag")).toHaveText("CMD");
    const leadPosition = reader.locator(".task-team-reader-sequence span");
    const leadSelected = (await leadPosition.innerText()).split(" / ")[0];

    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 3, label: "latest-log" },
    });
    await expect(
      logs
        .locator(".log-entry")
        .filter({ hasText: "latest-log-2" })
        .last()
        .locator(".log-text"),
    ).toHaveText("latest-log-2");
    const latest = (await (
      await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)
    ).json()) as TaskView;
    await expect(card.locator(".card-log b")).toHaveText("Updated Developer");
    await expect(card.getByTestId("card-log")).toHaveAttribute(
      "data-preview-key",
      `seq-${latest.events.at(-1)!.seq}`,
    );
    // New public records do not steal a historical reader's selection.
    await expect(reader).toBeVisible();
    expect((await leadPosition.innerText()).split(" / ")[0]).toBe(leadSelected);
    await reader.getByRole("button", { name: "返回团队日志" }).click();
    await expect(reader).toHaveCount(0);
    await settleAtBottom(leadEntry.locator(".task-team-log-open"));

    const before = await page.evaluate(() => window.scrollY);
    await request.post(`/__test/live/${task.id}/command`);
    await expect(card.locator(".card-log-text")).toHaveText("live-first");
    await expect(card.locator(".card-log b")).toHaveText("Updated Developer");
    await expect(
      logs.locator(".log-output").filter({ hasText: /^live-first\s*$/ }),
    ).toBeVisible();
    expect((await request.post(`/__test/live/${task.id}/second`)).ok()).toBeTruthy();
    await expect(card.locator(".card-log-text")).toHaveText("live-second");
    await expect(
      logs.locator(".log-output").filter({ hasText: /^live-second\s*$/ }),
    ).toBeVisible();
    const running = (await (
      await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)
    ).json()) as TaskView;
    const second = running.events.findLast((event) =>
      event.data.output?.includes("live-second"),
    )!;
    const commandActivity = second.data.activityId!;
    expect(
      running.events
        .filter((event) => event.data.activityId === commandActivity)
        .some((event) => event.data.phase === "end"),
    ).toBe(false);
    const commandStart = running.events.find(
      (event) =>
        event.data.activityId === commandActivity &&
        event.data.phase === "start",
    )!;
    const commandOpener = logs.locator(
      `[data-key="${commandActivity}"] .task-team-log-open`,
    );
    await commandOpener.click();
    await expect(reader).toBeVisible();
    await expect(reader.locator(".log-command")).toContainText("$ ");
    await expect(reader.locator(".task-team-reader-meta")).toContainText("worker");
    await expect(reader.locator(".task-team-reader-meta")).toContainText(
      second.actorId!,
    );
    const commandPosition = reader.locator(".task-team-reader-sequence span");
    const commandSelected = (await commandPosition.innerText()).split(" / ")[0];
    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 3, label: "open-details" },
    });
    // Updating other records while the reader is open keeps its record.
    await expect(reader).toBeVisible();
    await expect(reader.locator(".log-command")).toContainText("$ ");
    expect((await commandPosition.innerText()).split(" / ")[0]).toBe(
      commandSelected,
    );
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: "Task 详情" }),
    ).toBeVisible();
    await settleAtBottom(commandOpener);

    await request.post(`/__test/live/${task.id}/release`);
    await expect(
      logs.locator(".log-status").filter({ hasText: /^命令退出 0$/ }),
    ).toBeVisible();
    await expect(card.locator(".card-log-text")).toHaveText("live-second");
    await page.waitForTimeout(500);
    await expect(card.locator(".card-log-text")).toHaveText("live-second");
    const finished = (await (
      await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)
    ).json()) as TaskView;
    const endEvent = finished.events.find(
      (event) =>
        event.data.activityId === commandActivity &&
        event.data.phase === "end",
    )!;
    const endEntry = logs.locator(`[data-seq="${endEvent.seq}"]`);
    const endOpener = endEntry.locator(".task-team-log-open");
    await endOpener.click();
    await expect(reader).toBeVisible();
    await expect(reader.locator(".log-full-output")).toContainText(
      "live-first",
    );
    await expect(reader.locator(".log-full-output")).toContainText(
      "live-second",
    );
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: "Task 详情" }),
    ).toBeVisible();
    await settleAtBottom(endOpener);
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    await page.getByRole("tab", { name: "任务", exact: true }).click();
    await expect(logs).not.toBeVisible();
    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 2, label: "while-folded" },
    });
    await page.getByRole("tab", { name: "团队" }).click();
    await expect(
      logs.locator(".log-text").filter({ hasText: /^while-folded-1$/ }),
    ).toBeVisible();
    await assertBottom();
    // A paused Task keeps the last real preview and does not start rotating.
    const pausedPreviewText = await card.locator(".card-log-text").innerText();
    const pausedPreviewKey = await card
      .getByTestId("card-log")
      .getAttribute("data-preview-key");
    await request.post(`/api/projects/P-000000000001/tasks/${task.id}/pause`, { data: {} });
    await expect
      .poll(
        async () =>
          (
            (await (
              await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)
            ).json()) as TaskView
          ).status,
      )
      .toBe("paused");
    await expect(card.locator(".card-log-text")).toHaveText(
      pausedPreviewText,
    );
    await expect(card.getByTestId("card-log")).toHaveAttribute(
      "data-preview-key",
      pausedPreviewKey!,
    );
    await page.waitForTimeout(600);
    await expect(card.locator(".card-log-text")).toHaveText(
      pausedPreviewText,
    );
    await expect(card.getByTestId("card-log")).not.toHaveClass(/entering/);
    await page.getByRole("button", { name: "关闭详情", exact: true }).click();
    await otherCard.click();
    await page.getByRole("tab", { name: "团队" }).click();
    await expect(page.getByRole("log").getByText("latest-log-2")).toHaveCount(
      0,
    );
    // A task without records still renders its real empty state.
    await expect(
      page.getByRole("log").getByText("暂无执行记录"),
    ).toBeVisible();
    // A different task never inherits the previous view's reader.
    await expect(
      page.getByRole("region", { name: "日志详情" }),
    ).toHaveCount(0);
    expect(navigations).toBe(1);
    expect(errors).toEqual([]);
  });
}

type LargeOpenSample = { elapsedMs: number; rows: number; nodes: number };

// Bring a record from the bounded window into the virtual range before
// asserting on it; row heights are close enough for a proportional seek.
async function scrollLogToSeq(logs: Locator, view: TaskView, seq: number) {
  const visible = view.events.filter((event) => !event.data.hideFromLog);
  const index = visible.findIndex((event) => event.seq === seq);
  expect(index).toBeGreaterThanOrEqual(0);
  await logs.evaluate(
    (element, { index, count }) => {
      const max = element.scrollHeight - element.clientHeight;
      element.scrollTop = count <= 1 ? 0 : (max * index) / (count - 1);
    },
    { index, count: visible.length },
  );
  await expect(logs.locator(`[data-seq="${seq}"]`)).toBeAttached();
}

// Measure from the browser receiving the card activation to two paint
// opportunities after the task header, the close control and the newest log
// record are all inside the viewport. Playwright element waiting is excluded.
async function measureLargeDetailsOpen(
  page: Page,
  taskId: string,
  latestSeq: number,
): Promise<LargeOpenSample> {
  await page.evaluate(
    ({ taskId, latestSeq }) => {
      const scope = window as unknown as {
        __pidoneLargeSample?: Promise<number>;
        __pidoneLargeRows?: number;
        __pidoneLargeNodes?: number;
      };
      scope.__pidoneLargeSample = new Promise<number>((resolve) => {
        const card = document.querySelector<HTMLElement>(
          `[data-task-id="${taskId}"]`,
        );
        if (!card) throw new Error("Large log card is missing");
        card.addEventListener(
          "click",
          () => {
            const start = performance.now();
            const inViewport = (element: Element | null) => {
              if (!element) return false;
              const rect = element.getBoundingClientRect();
              return (
                rect.width > 0 &&
                rect.height > 0 &&
                rect.bottom > 0 &&
                rect.top < window.innerHeight
              );
            };
            const check = () => {
              const dialog = document.querySelector('[role="dialog"]');
              const header =
                dialog?.querySelector(".drawer-heading h2") ?? null;
              const close = dialog?.querySelector(".sheet-close") ?? null;
              const latest =
                dialog?.querySelector(`.log-entry[data-seq="${latestSeq}"]`) ??
                null;
              const logsOpen = dialog?.querySelector(".task-team-panel")?.hasAttribute("hidden") === false;
              if (
                header &&
                close &&
                latest &&
                logsOpen &&
                inViewport(header) &&
                inViewport(close) &&
                inViewport(latest)
              ) {
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => {
                    scope.__pidoneLargeRows = document.querySelectorAll(
                      '[role="dialog"] .log-entry',
                    ).length;
                    scope.__pidoneLargeNodes = document.querySelectorAll(
                      '[role="dialog"] *',
                    ).length;
                    resolve(performance.now() - start);
                  }),
                );
              } else requestAnimationFrame(check);
            };
            requestAnimationFrame(check);
          },
          { capture: true, once: true },
        );
      });
    },
    { taskId, latestSeq },
  );
  await page.locator(`[data-task-id="${taskId}"]`).click();
  await page.getByRole("tab", { name: "团队" }).click();
  return page.evaluate(() => {
    const scope = window as unknown as {
      __pidoneLargeSample: Promise<number>;
      __pidoneLargeRows: number;
      __pidoneLargeNodes: number;
    };
    return scope.__pidoneLargeSample.then((elapsedMs) => ({
      elapsedMs,
      rows: scope.__pidoneLargeRows,
      nodes: scope.__pidoneLargeNodes,
    }));
  });
}

const medianOf = (samples: LargeOpenSample[]) =>
  [...samples]
    .map((sample) => sample.elapsedMs)
    .sort((a, b) => a - b)[Math.floor(samples.length / 2)]!;

test("large cached task details retain bounded and filterable logs", async ({
  page,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const setup = (await (await request.post("/__test/live/large")).json()) as {
    task: Task;
    workers: { id: string; name: string }[];
    expected: {
      logCount: number;
      totalOutputChars: number;
      earliestSeq: number;
      middleSeq: number;
      latestSeq: number;
      markers: { earliest: string; middle: string; latest: string };
    };
  };
  try {
    // Fixture facts come back through the formal task query, not test-only
    // counters: the bounded window, its total output and actor ownership.
    const view = (await (
      await request.get(`/api/projects/P-000000000001/tasks/${setup.task.id}`)
    ).json()) as TaskView;
    expect(view.events).toHaveLength(setup.expected.logCount);
    expect(
      view.events.reduce(
        (sum, event) =>
          sum +
          (typeof event.data.output === "string"
            ? event.data.output.length
            : 0),
        0,
      ),
    ).toBe(setup.expected.totalOutputChars);
    expect(new Set(view.events.map((event) => event.actorId)).size).toBe(3);
    for (const event of view.events) {
      expect(event.taskId).toBe(setup.task.id);
      expect(
        setup.workers.some((worker) => worker.id === event.actorId),
      ).toBe(true);
    }
    expect(view.events[0]!.summary).toContain(setup.expected.markers.earliest);
    expect(view.events[250]!.summary).toContain(setup.expected.markers.middle);
    expect(view.events.at(-1)!.summary).toContain(setup.expected.markers.latest);

    await page.goto("/projects/P-000000000001");
    const card = page.locator(`.task-card[data-task-id="${setup.task.id}"]`);
    await expect(card).toBeVisible();
    // Warm-cache boundary: the card's own TaskView request has completed, so
    // the measured open never waits for this task's network response.
    await expect(card.getByTestId("card-log")).toHaveAttribute(
      "data-preview-key",
      `seq-${setup.expected.latestSeq}`,
    );

    const openAndClose = async (samples: LargeOpenSample[]) => {
      samples.push(
        await measureLargeDetailsOpen(
          page,
          setup.task.id,
          setup.expected.latestSeq,
        ),
      );
      await page.getByRole("button", { name: "关闭详情", exact: true }).click();
      await expect(
        page.getByRole("dialog", { name: "Task 详情" }),
      ).toHaveCount(0);
    };
    const normal: LargeOpenSample[] = [];
    for (let index = 0; index < 5; index++) await openAndClose(normal);

    // The latest record is real public content, and the close control stays
    // operable at the point where the sample stops.
    await measureLargeDetailsOpen(
      page,
      setup.task.id,
      setup.expected.latestSeq,
    );
    const logs = page.getByRole("log", { name: "Task 执行日志" });
    const latestEntry = logs.locator(
      `[data-seq="${setup.expected.latestSeq}"]`,
    );
    await expect(latestEntry).toBeVisible();
    await expect(latestEntry.locator(".log-text")).toContainText(
      setup.expected.markers.latest,
    );
    // First open keeps the mounted rows bounded.
    await expect(logs.locator(".log-entry")).not.toHaveCount(0);
    expect(Math.max(...normal.map((sample) => sample.rows))).toBeLessThanOrEqual(
      40,
    );
    // Earlier and middle records stay reachable in the same window by
    // scrolling; the newest record is not the only readable one.
    const scrollTo = (fraction: number) =>
      logs.evaluate(
        (element, value) => {
          element.scrollTop = (element.scrollHeight - element.clientHeight) * value;
        },
        fraction,
      );
    await scrollTo(0);
    await expect(
      logs.locator(`[data-seq="${setup.expected.earliestSeq}"] .log-text`),
    ).toContainText(setup.expected.markers.earliest);
    await scrollTo(0.5);
    await expect(
      logs.locator(`[data-seq="${setup.expected.middleSeq}"] .log-text`),
    ).toContainText(setup.expected.markers.middle);
    // Member filtering selects records from the entire current window.
    const filteredCount = view.events.filter(
      (event) => event.actorId === setup.workers[0]!.id,
    ).length;
    await page.getByLabel("筛选执行成员").selectOption(setup.workers[0]!.id);
    expect(filteredCount).toBeGreaterThan(0);
    await expect(logs.locator(".log-entry").first()).toHaveAttribute(
      "data-actor-id",
      setup.workers[0]!.id,
    );
    await page.getByLabel("筛选执行成员").selectOption("all");
    await expect(logs.locator(".log-entry")).not.toHaveCount(0);
    await expect(
      logs.locator(`[data-seq="${setup.expected.latestSeq}"]`),
    ).toBeVisible();
    await page.getByRole("button", { name: "关闭详情", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Task 详情" })).toHaveCount(0);

    const cdp = await page.context().newCDPSession(page);
    let throttled: LargeOpenSample[];
    try {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      throttled = [];
      for (let index = 0; index < 5; index++) await openAndClose(throttled);
    } finally {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => {});
      await cdp.detach().catch(() => {});
    }

    const report = {
      fixture: {
        logCount: setup.expected.logCount,
        totalOutputChars: setup.expected.totalOutputChars,
        viewport: "1440x1000",
        productionBuild: true,
        warmCache: true,
      },
      normalCpu: { samples: normal, medianMs: medianOf(normal) },
      throttled4x: { samples: throttled, medianMs: medianOf(throttled) },
    };
    await testInfo.attach("large-cached-task-details.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.log(`large cached task details ${JSON.stringify(report)}`);

    // The dedicated task-detail benchmark measures the team-entry budget.
  } finally {
    await request.post("/__test/live/large/cleanup");
  }
});

test("virtualized log keeps keyboard focus and announcements across range changes", async ({
  page,
  request,
}) => {
  const setup = (await (await request.post("/__test/live/large")).json()) as {
    task: Task;
    workers: { id: string; name: string }[];
    expected: {
      logCount: number;
      latestSeq: number;
      earliestSeq: number;
      markers: { earliest: string; middle: string; latest: string };
    };
  };
  try {
    await page.goto("/projects/P-000000000001");
    const card = page.locator(`.task-card[data-task-id="${setup.task.id}"]`);
    await expect(card).toBeVisible();
    await expect(card.getByTestId("card-log")).toHaveAttribute(
      "data-preview-key",
      `seq-${setup.expected.latestSeq}`,
    );
    await card.click();
    await page.getByRole("tab", { name: "团队" }).click();
    const logs = page.getByRole("log", { name: "Task 执行日志" });
    await expect(logs).toBeVisible();

    // The log container keeps its native keyboard scrolling.
    await logs.focus();
    await expect(logs).toBeFocused();
    const bottom = await logs.evaluate((element) => element.scrollTop);
    await page.keyboard.press("PageUp");
    await expect
      .poll(() => logs.evaluate((element) => element.scrollTop))
      .toBeLessThan(bottom);
    // Manual scrolling with no new content is never pulled back to the tail.
    // The first frames may settle measured row heights; then the position is
    // stable and still away from the end.
    await page.waitForTimeout(400);
    const manualTop = await logs.evaluate((element) => element.scrollTop);
    const manualDistance = await logs.evaluate(
      (element) => element.scrollHeight - element.scrollTop - element.clientHeight,
    );
    expect(manualDistance).toBeGreaterThan(50);
    await page.waitForTimeout(400);
    expect(await logs.evaluate((element) => element.scrollTop)).toBe(manualTop);

    // Collapsed records carry no command/message/output nodes.
    await expect(logs.locator(".log-full-output")).toHaveCount(0);
    await expect(logs.locator(".log-message")).toHaveCount(0);
    await expect(logs.locator(".log-command")).toHaveCount(0);

    const view = (await (
      await request.get(`/api/projects/P-000000000001/tasks/${setup.task.id}`)
    ).json()) as TaskView;
    const earliestEvent = view.events.find(
      (event) => event.seq === setup.expected.earliestSeq,
    )!;
    const output = earliestEvent.data.output as string;
    await scrollLogToSeq(logs, view, setup.expected.earliestSeq);
    const earliest = logs.locator(
      `[data-seq="${setup.expected.earliestSeq}"]`,
    );
    const earliestOpen = earliest.locator(".task-team-log-open");
    await earliestOpen.focus();
    await expect(earliestOpen).toBeFocused();
    // The list opener is a real button; Enter reads the independent body.
    await earliestOpen.press("Enter");
    const reader = page.getByRole("region", { name: "日志详情" });
    await expect(reader).toBeVisible();
    const fullOutput = reader.locator(".log-full-output");
    await expect(fullOutput).toContainText(setup.expected.markers.earliest);
    expect(
      await fullOutput.evaluate((element) => element.textContent?.length),
    ).toBe(output.length);
    // Escape returns one level to the record that opened the reader.
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    await expect(earliestOpen).toBeFocused();

    // Moving the range to the tail keeps the focused row mounted; returning
    // reopens the same record and body.
    await logs.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(earliest).toBeAttached();
    expect(
      await page.evaluate(() =>
        document.activeElement?.closest("[data-seq]")?.getAttribute("data-seq"),
      ),
    ).toBe(String(setup.expected.earliestSeq));
    await scrollLogToSeq(logs, view, setup.expected.earliestSeq);
    await earliestOpen.press("Enter");
    await expect(reader).toBeVisible();
    await expect(reader.locator(".log-full-output")).toContainText(
      setup.expected.markers.earliest,
    );
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);

    // Only real new public events reach the live region; scrolling a record
    // out and back in does not re-announce it.
    const announcer = page.locator(".logs-section [role=status]");
    await expect(announcer).toHaveText("");
    await request.post(`/__test/live/${setup.task.id}/logs`, {
      data: { count: 1, label: "announce-log" },
    });
    await expect(announcer).toContainText("announce-log-0");
    const announced = await announcer.innerText();
    await logs.evaluate((element) => {
      element.scrollTop = 0;
    });
    await logs.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(announcer).toHaveText(announced);

    // When the focused record leaves the 500-event window, focus returns to
    // the log container instead of falling to the page.
    const beforeEviction = (await (
      await request.get(`/api/projects/P-000000000001/tasks/${setup.task.id}`)
    ).json()) as TaskView;
    const jump = page.getByRole("button", { name: "跳到最新记录" });
    if (await jump.isVisible()) await jump.click();
    await logs.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect
      .poll(() => logs.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight))
      .toBeLessThan(3);
    const lastRow = logs.locator(".log-entry").last();
    await expect(lastRow).toBeVisible();
    const focusedSeq = (await lastRow.getAttribute("data-seq"))!;
    const focusedOpen = logs.locator(
      `[data-seq="${focusedSeq}"] .task-team-log-open`,
    );
    await expect(focusedOpen).toBeVisible();
    await focusedOpen.focus();
    await expect(focusedOpen).toBeFocused();
    // One full window replaces the tail record without creating an old
    // window, so the focused row leaves and focus falls back to the log.
    await request.post(`/__test/live/${setup.task.id}/logs`, {
      data: { count: 500, label: "evict-log" },
    });
    await expect(logs.locator(`[data-seq="${focusedSeq}"]`)).toHaveCount(0);
    await expect(logs).toBeFocused();

    // Reopening the task starts collapsed; Escape still closes the detail
    // and restores focus to the board's card opener.
    await page.getByRole("button", { name: "关闭详情", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Task 详情" })).toHaveCount(0);
    await card.click();
    await page.getByRole("tab", { name: "团队" }).click();
    await expect(logs).toBeVisible();
    await expect(page.getByRole("region", { name: "日志详情" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Task 详情" })).toHaveCount(0);
    await expect(card.locator(".card-open")).toBeFocused();
  } finally {
    await request.post("/__test/live/large/cleanup");
  }
});

test("cached details stay responsive while refreshes are slow and missing reads keep real feedback", async ({
  page,
  request,
}) => {
  const { tasks: [cached] } = await (await request.post("/__test/completed-board/hit-samples")).json() as { tasks: Task[] };
  const delayed = await (
    await request.post("/__test/chat/task", { data: { status: "paused" } })
  ).json();
  const failed = await (
    await request.post("/__test/chat/task", { data: { status: "paused" } })
  ).json();
  let releaseDelayed!: () => void;
  const delayedGate = new Promise<void>((resolve) => {
    releaseDelayed = resolve;
  });
  let slowRequests = 0;
  await page.route(`**/api/projects/P-000000000001/tasks/${delayed.task.id}`, async (route) => {
    await delayedGate;
    await route.continue();
  });
  await page.route(`**/api/projects/P-000000000001/tasks/${failed.task.id}`, (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ message: "读取失败" }),
    }),
  );
  const card = (task: Task) =>
    page.locator(`.task-card[data-task-id="${task.id}"]`);
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  const close = page.getByRole("button", { name: "关闭详情", exact: true });

  // A task without cached data keeps the real loading feedback and is filled
  // with the requested task once its own read completes.
  await page.goto("/projects/P-000000000001");
  await expect(card(delayed.task)).toBeVisible();
  await card(delayed.task).click();
  await expect(detail.getByText("正在读取 Task…")).toBeVisible();
  await expect(detail.locator("#task-goal-text")).toHaveCount(0);
  await expect(close).toBeEnabled();
  releaseDelayed();
  await expect(detail.locator(".drawer-heading h2")).toHaveText(delayed.task.title);
  await expect(detail.locator(".task-identifiers code")).toHaveText(delayed.task.id);
  await expect(detail.locator("#task-goal-text")).toHaveText(delayed.task.confirmedGoal);
  await close.click();
  await expect(detail).toHaveCount(0);

  // A failed read keeps the real error instead of fabricating content.
  await card(failed.task).click();
  await expect(detail.locator(".drawer-loading")).toHaveText("读取失败");
  await expect(detail.locator("#task-goal-text")).toHaveCount(0);
  await close.click();
  await expect(detail).toHaveCount(0);

  const opener = card(cached!).locator(".card-open");
  const api = `/api/projects/P-000000000001/tasks/${cached!.id}`;
  const isCachedRead = (url: string) => new URL(url).pathname === api;
  const progress = detail.locator(".todos-section .task-section-heading span");
  await expect(card(cached!).locator(".todo-count")).toHaveText("1 / 1");
  const proveCachedBeforeRefresh = async () => {
    await expect(detail.locator(".drawer-heading h2")).toHaveText(cached!.title);
    await expect(detail.locator("#task-goal-text")).toHaveText(cached!.confirmedGoal);
    await expect(detail.locator("#task-goal-text")).toBeVisible();
    await expect(progress).toHaveText("1 / 1");
    await expect(progress).toBeVisible();
    await expect(detail.getByText("正在读取 Task…")).toHaveCount(0);
    await expect(detail.locator("#task-detail-panel-team .log-entry")).toHaveCount(0);
    await expect(close).toBeEnabled();
  };
  try {
    for (const closeWhilePending of [true, false]) {
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const before = slowRequests;
      await page.route(`**${api}`, async route => { slowRequests++; await gate; await route.continue(); });
      try {
        await opener.click();
        await expect.poll(() => slowRequests).toBe(before + 1);
        await proveCachedBeforeRefresh();
        if (!closeWhilePending) {
          // Change the fixture's real checklist without SSE; only the pending
          // GET returning can supply the new progress count.
          await writeFile(cached!.artifacts.tasks![0]!, "# Tasks\n\n- [x] 已完成\n- [ ] 刷新后可见的待办\n");
          const response = page.waitForResponse(res => isCachedRead(res.url()));
          release();
          expect((await response).ok()).toBe(true);
          await expect(progress).toHaveText("1 / 2");
          await expect(detail.getByText("刷新后可见的待办", { exact: true })).toBeVisible();
          await expect(detail.locator(".task-identifiers code")).toHaveText(cached!.id);
        }
        await close.click();
        await expect(detail).toHaveCount(0);
        await expect(opener).toBeFocused();
      } finally {
        release();
        await page.unroute(`**${api}`);
      }
    }
  } finally {
    await request.post("/__test/completed-board/cleanup");
  }
});

const boardColumnNames = ["待开始", "进行中", "待审核", "已完成"] as const;

test("compact header keeps search contextual and reminder details passive", async ({ page, request }, info) => {
  await installAlertFixture(page);
  const { task } = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
  await page.goto("/projects/P-000000000001");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("任务看板");
  await expect(page.locator(".title-row, .eyebrow")).toHaveCount(0);
  const columns = page.getByRole("region", { name: "任务看板", exact: true }).getByRole("region");
  await expect(columns).toHaveCount(boardColumnNames.length);
  for (const [index, name] of boardColumnNames.entries()) {
    await expect(columns.nth(index)).toHaveAccessibleName(name);
    await expect(columns.nth(index).locator(".column-head svg.status-dot")).toHaveCount(1);
  }
  const statusIcons = columns.locator(".column-head svg.status-dot");
  expect(await statusIcons.evaluateAll(icons => icons.every(icon => {
    const { width, height } = icon.getBoundingClientRect();
    return width > 0 && width === height;
  }))).toBe(true);
  const writes: string[] = [];
  page.on("request", request => { if (request.method() === "POST") writes.push(request.url()); });
  await openReminders(page);
  expect((await readFixture(page)).permissionRequests).toBe(0);
  expect((await readFixture(page)).beeps).toBe(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "设置", exact: true })).toBeFocused();
  await expect(page.getByRole("dialog", { name: "设置", exact: true })).toBeHidden();
  await openReminders(page);
  await page.locator(".model-settings-overlay").click({ position: { x: 5, y: 5 } });
  await expect(page.getByRole("dialog", { name: "设置", exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: "设置", exact: true })).toBeFocused();

  const settings = page.getByRole("button", { name: "设置", exact: true });
  await settings.dispatchEvent("compositionstart", { data: "测试" });
  await page.keyboard.press("Control+k");
  await expect(settings).toBeFocused();
  await settings.dispatchEvent("compositionend", { data: "测试" });
  await page.keyboard.press("Control+k");
  const search = page.getByRole("searchbox", { name: "搜索任务" });
  await expect(search).toBeFocused();
  await search.fill(task.id);
  await expect(page.locator(".task-card")).toHaveCount(1);
  await page.getByRole("button", { name: "清空搜索", exact: true }).click();
  await search.press("Escape");
  const card = page.locator(`.task-card[data-task-id="${task.id}"]`);
  const opener = card.locator(".card-open");
  await opener.click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  await expect(detail.getByRole("tab", { name: "任务", exact: true })).toBeVisible();
  await expect(detail.getByRole("tab", { name: "团队" })).toBeVisible();
  await page.keyboard.press("Control+k");
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  await expect(opener).toBeFocused();
  await page.getByRole("button", { name: "项目文件", exact: true }).click();
  await expect(page.locator(".project-files")).toBeVisible();
  await expect(search).toBeHidden();
  await page.getByRole("button", { name: "任务看板", exact: true }).click();

  await page.setViewportSize({ width: 360, height: 720 });
  const trigger = page.getByRole("button", { name: "展开任务搜索", exact: true });
  await expect(trigger).toBeVisible();
  await trigger.click();
  await expect(search).toBeFocused();
  await search.fill(task.id);
  await expect(page.locator(".task-card")).toHaveCount(1);
  const clear = page.getByRole("button", { name: "清空搜索", exact: true });
  await expect(clear).toHaveCount(1);
  await search.dispatchEvent("compositionstart", { data: "搜索" });
  await search.press("Escape");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue(task.id);
  await search.dispatchEvent("compositionend", { data: "搜索" });
  await clear.click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await search.fill(task.id);
  await search.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(search).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect((await readFixture(page)).permissionRequests).toBe(0);
  expect((await readFixture(page)).beeps).toBe(0);
  expect(writes).toEqual([]);
  await page.screenshot({ path: info.outputPath("compact-header-360.png") });
});

test("compact cards retain long titles, real members and live log previews", async ({ page, request }, info) => {
  const { task, other } = await (await request.post("/__test/live/setup")).json();
  const title = "紧凑看板应完整展示这个较长的任务标题，同时保留真实执行记录、成员归属和检查项进度";
  for (const pattern of ["**/api/projects/P-000000000001/snapshot", `**/api/projects/P-000000000001/tasks/${task.id}`]) {
    await page.route(pattern, async route => {
      const response = await route.fetch();
      const value = await response.json();
      if (value.tasks) value.tasks = value.tasks.map((row: { id: string }) => row.id === task.id ? { ...row, title } : row);
      else value.title = title;
      await route.fulfill({ response, json: value });
    });
  }
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 6 } });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/projects/P-000000000001");
  const card = page.locator(`.task-card[data-task-id="${task.id}"]`);
  await expect(card.getByRole("heading")).toHaveText(title);
  await expect(card.getByText("+3", { exact: true })).toBeVisible();
  await expect(card.getByText("执行中", { exact: true })).toBeVisible();
  await expect(page.locator(`.task-card[data-task-id="${other.id}"]`).getByText("已暂停", { exact: true })).toBeVisible();
  await expect(card.locator(".todo-count")).toHaveText("0 / 60");
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "compact-log" } });
  await expect(card.getByTestId("card-log")).toContainText("Developer 1");
  const height = (await card.boundingBox())!.height;
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 31, label: "compact-long-log" } });
  const latest = (await (await request.get(`/api/projects/P-000000000001/tasks/${task.id}`)).json()) as TaskView;
  await expect(card.getByTestId("card-log")).toHaveAttribute("data-preview-key", `seq-${latest.events.at(-1)!.seq}`);
  await expect(card.locator(".card-log-text")).toHaveText("实际输出示例");
  expect((await card.boundingBox())!.height).toBe(height);
  await card.getByRole("button", { name: "复制 Task ID", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const opener = card.locator(".card-open");
  await opener.press("Enter");
  await expect(page.getByRole("dialog", { name: "Task 详情" }).getByText(title, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  await page.screenshot({ path: info.outputPath("compact-card-1440.png") });
  await page.setViewportSize({ width: 360, height: 720 });
  // The same virtualized log keeps readable space, wrapping and row spacing
  // at 360px without widening the page.
  await opener.press("Enter");
  const narrowDetails = page.getByRole("dialog", { name: "Task 详情" });
  await expect(narrowDetails).toBeVisible();
  await narrowDetails.getByRole("tab", { name: "团队" }).click();
  const narrowLogs = narrowDetails.getByRole("log", {
    name: "Task 执行日志",
  });
  await expect(narrowLogs).toBeVisible();
  const narrowLogBox = await narrowLogs.boundingBox();
  expect(narrowLogBox!.height).toBeGreaterThan(40);
  expect(
    await narrowLogs.evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  const rowsDoNotOverlap = await narrowDetails
    .locator(".log-entry")
    .evaluateAll((nodes) =>
      nodes.every((node, index) => {
        if (!index) return true;
        const previous = nodes[index - 1]!.getBoundingClientRect();
        return previous.bottom <= node.getBoundingClientRect().top + 1;
      }),
    );
  expect(rowsDoNotOverlap).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await page.locator(".board").evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
});

type TagSetup = {
  five: Task;
  repair: Task;
  plan: Task;
  upper: Task;
  lower: Task;
  long: Task;
  none: Task;
  suffix: string;
  total: number;
};
const setupTags = async (request: APIRequestContext): Promise<TagSetup> =>
  (
    await request.post("/__test/tags/setup", {
      data: { suffix: String(Date.now()) },
    })
  ).json();
const toneOf = (className: string | null) =>
  className?.split(/\s+/).find((name) => name.startsWith("tag-tone-"));

test("task tags keep stable colors, collapse and read-only surfaces", async ({ page, request }, info) => {
  const setup: TagSetup = await setupTags(request),
    name = (tag: string) => `${tag}${setup.suffix}`;
  await page.goto("/projects/P-000000000001");
  const five = page.locator(`.task-card[data-task-id="${setup.five.id}"]`),
    tags = five.locator(".task-tags");
  await expect(tags.locator(".task-tag")).toHaveCount(2);
  await expect(tags.locator(`.task-tag[data-tag="${name("回归验证")}"]`)).toHaveCount(0);
  await tags.getByRole("button", { name: "展开其余 3 个标签" }).click();
  await expect(tags.locator(".task-tag")).toHaveCount(5);
  await expect(tags.locator(`.task-tag[data-tag="${name("回归验证")}"]`)).toBeVisible();
  await tags.getByRole("button", { name: "收起其余标签" }).click();
  await expect(tags.locator(".task-tag")).toHaveCount(2);

  const upperTone = toneOf(
      await page
        .locator(`.task-card[data-task-id="${setup.upper.id}"] .task-tag[data-tag="${name("UX")}"]`)
        .getAttribute("class"),
    ),
    lowerTone = toneOf(
      await page
        .locator(`.task-card[data-task-id="${setup.lower.id}"] .task-tag[data-tag="${name("ux")}"]`)
        .getAttribute("class"),
    );
  expect(upperTone).toBeTruthy();
  expect(upperTone).toBe(lowerTone);

  await expect(
    page.locator(`.task-card[data-task-id="${setup.none.id}"] .task-tags`),
  ).toHaveCount(0);
  const longTag = page.locator(
    `.task-card[data-task-id="${setup.long.id}"] .task-tag`,
  );
  const longName = `这是一个非常长的标签名称用于验证卡片在窄屏下的截断和完整提示可读性${setup.suffix}`;
  await expect(longTag).toHaveAttribute("data-action-hint", longName);
  await page
    .locator(`.task-card[data-task-id="${setup.long.id}"] .card-heading h2`)
    .click();
  const longDialog = page.getByRole("dialog", { name: "Task 详情" });
  await expect(longDialog.locator(".detail-tags .task-tag")).toHaveText([
    longName,
  ]);
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();

  await five.locator(".card-heading h2").click();
  const dialog = page.getByRole("dialog", { name: "Task 详情" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".detail-tags .task-tag")).toHaveText([
    name("UX"),
    name("聊天"),
    name("回归验证"),
    name("修复计划"),
    name("文档"),
  ]);
  await expect(dialog.locator(".detail-tags button")).toHaveCount(0);
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();

  const tagged = await (
    await request.post("/__test/proposal", { data: { tags: [" 聊天 ", "UX"] } })
  ).json();
  const taggedProposal = page.locator(`[data-proposal-id="${tagged.id}"]`);
  const snapshot = await (await request.get("/api/projects/P-000000000001/snapshot")).json() as Snapshot;
  const session = snapshot.sessions.find(row => row.pendingProposal?.id === tagged.id)!;
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await ensureSessions(page);
  await page.getByRole("tab", { name: "Main 讨论", exact: true }).click();
  await page.locator(`.session-row-open[data-session-id="${session.id}"]`).click();
  await expect(taggedProposal.locator(".goal-tags .task-tag")).toHaveText([
    "聊天",
    "UX",
  ]);
  const legacy = await (
    await request.post("/__test/proposal", { data: {} })
  ).json();
  const legacyProposal = page.locator(`[data-proposal-id="${legacy.id}"]`);
  await expect(legacyProposal).toBeVisible();
  await expect(legacyProposal.locator(".goal-tags")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("task-tags-1440.png") });
  // This fixture skips review, so the UI keeps its actions disabled. Clear
  // the pending proposal through the API before the next test.
  await expect(legacyProposal.getByRole("button", { name: "暂不创建任务" })).toBeDisabled();
  const rejected = await request.post(`/api/projects/P-000000000001/sessions/${session.id}/confirm`, {
    data: { proposalId: legacy.id, action: "reject" },
  });
  expect(rejected.ok()).toBeTruthy();
  await expect.poll(async () => ((await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot).sessions.some(session => session.pendingProposal?.id === legacy.id)).toBe(false);
});

test("tag filtering composes with text search and clears independently", async ({ page, request }) => {
  const setup: TagSetup = await setupTags(request),
    name = (tag: string) => `${tag}${setup.suffix}`;
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "搜索任务" }),
    card = (task: Task) =>
      page.locator(`.task-card[data-task-id="${task.id}"]`);
  await search.fill(name("ux"));
  await expect(page.locator(".task-card")).toHaveCount(3);
  await expect(page.locator(".task-filter-count")).toContainText(
    `3 / ${setup.total} 个任务`,
  );
  await search.fill(name("回归验证"));
  await expect(page.locator(".task-card")).toHaveCount(1);
  await expect(
    card(setup.five).locator(`.task-tag[data-tag="${name("回归验证")}"]`),
  ).toBeVisible();
  const clearQuery = page.getByRole("button", { name: "清空搜索", exact: true });
  await expect(clearQuery).toHaveCount(1);
  await expect(page.locator(".task-filter-chip")).toHaveCount(0);
  await clearQuery.click();
  await expect(page.locator(".task-card")).toHaveCount(setup.total);
  await expect(search).toBeFocused();

  await search.fill("没有这个任务");
  await expect(page.locator(".task-card")).toHaveCount(0);
  await expect(page.locator(".task-filter-count")).toContainText(
    "没有符合条件的任务",
  );
  const board = page.getByRole("region", { name: "任务看板", exact: true });
  for (const name of boardColumnNames) {
    await expect(board.getByRole("region", { name, exact: true })
      .getByText("当前筛选下没有任务。", { exact: true })).toBeVisible();
  }
  await expect(board.getByText("当前筛选下没有任务。", { exact: true })).toHaveCount(boardColumnNames.length);
  await page.getByRole("button", { name: "清除全部" }).click();
  await expect(page.locator(".task-card")).toHaveCount(setup.total);
  await expect(search).toBeFocused();

  await card(setup.repair)
    .getByRole("button", { name: `按标签筛选：${name("修复")}` })
    .click();
  await expect(page.locator(".task-card")).toHaveCount(1);
  await expect(card(setup.plan)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".task-filter-chip")).toContainText(
    `标签 · ${name("修复")}`,
  );

  const selected = card(setup.repair).getByRole("button", {
    name: `取消标签筛选：${name("修复")}`,
  });
  await selected.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".task-card")).toHaveCount(setup.total);
  await card(setup.repair)
    .getByRole("button", { name: `按标签筛选：${name("修复")}` })
    .focus();
  await page.keyboard.press("Space");
  await expect(page.locator(".task-filter-chip")).toContainText(
    `标签 · ${name("修复")}`,
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: `移除标签筛选：${name("修复")}` }).click();
  await card(setup.upper).getByRole("button", { name: `按标签筛选：${name("UX")}` }).click();
  const matchingTags = page.locator('.task-tag-filter.selected');
  await expect(matchingTags).toHaveCount(3);
  for (const tag of await matchingTags.all()) {
    await expect(tag).toHaveAttribute('aria-pressed', 'true');
    await expect(tag).toHaveCSS('box-shadow', 'none');
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole("button", { name: `移除标签筛选：${name("UX")}` }).click();
  await card(setup.repair).getByRole("button", { name: `按标签筛选：${name("修复")}` }).click();
  await search.fill(name("聊天"));
  await expect(page.locator(".task-card")).toHaveCount(0);
  await page
    .getByRole("button", { name: `移除标签筛选：${name("修复")}` })
    .click();
  await expect(card(setup.five)).toBeVisible();
  await expect(page.locator(".task-card")).toHaveCount(1);
  await expect(search).toHaveValue(name("聊天"));
  await expect(search).toBeFocused();

  await card(setup.five)
    .getByRole("button", { name: `按标签筛选：${name("聊天")}` })
    .click();
  await clearQuery.click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(page.locator(".task-card")).toHaveCount(1);
  await expect(page.locator(".task-filter-chip")).toContainText(
    `标签 · ${name("聊天")}`,
  );
  await expect(page.locator(".task-counts b").first()).toHaveText(
    String(setup.total),
  );

  await page.getByRole("button", { name: "清除全部" }).click();
  await expect(page.locator(".task-card")).toHaveCount(setup.total);
  await search.fill(name("ux"));
  await expect(page.locator(".task-card")).toHaveCount(3);
  await page.reload();
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板", exact: true }).click();
  await expect(page.locator(".task-card")).toHaveCount(setup.total);
  await expect(page.getByRole("searchbox", { name: "搜索任务" })).toHaveValue(
    "",
  );
});

test("tag cards hold their hierarchy at desktop, narrow and left-chat layouts", async ({ page, request }, info) => {
  const setup: TagSetup = await setupTags(request),
    name = (tag: string) => `${tag}${setup.suffix}`,
    five = () =>
      page.locator(`.task-card[data-task-id="${setup.five.id}"]`);
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/projects/P-000000000001");
    await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板", exact: true }).click();
    await expect(five().locator(".task-tags .task-tag")).toHaveCount(2);
    await expect(five().getByTestId("card-log")).toBeVisible();
    await expect(five().locator(".card-progress")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(viewport.width);
    await page.screenshot({
      path: info.outputPath(`tag-card-${viewport.width}.png`),
    });
  }

  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板", exact: true }).click();
  const trigger = page.getByRole("button", {
      name: "展开任务搜索",
      exact: true,
    }),
    search = page.getByRole("searchbox", { name: "搜索任务" });
  await trigger.click();
  await expect(search).toBeFocused();
  await search.fill(name("回归验证"));
  await expect(page.locator(".task-card")).toHaveCount(1);
  await expect(
    five().locator(`.task-tag[data-tag="${name("回归验证")}"]`),
  ).toBeVisible();
  await search.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(search).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await five()
    .getByRole("button", { name: `按标签筛选：${name("聊天")}` })
    .click();
  await expect(page.locator(".task-filterbar")).toBeVisible();
  await expect(page.locator(".task-filter-chip")).toContainText(
    `标签 · ${name("聊天")}`,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page
    .getByRole("button", { name: `移除标签筛选：${name("聊天")}` })
    .click();
  await expect(trigger).toBeFocused();
  await expect(five().locator(".avatar-stack")).toBeVisible();
  await page.screenshot({ path: info.outputPath("tag-card-360.png") });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("button", { name: "与任务看板并排", exact: true }).click();
  await expect(page.locator(".workbench.workbench-split")).toBeVisible();
  await expect(five().locator(".task-tags .task-tag")).toHaveCount(2);
  await five().getByRole("button", { name: "展开其余 3 个标签" }).click();
  await expect(five().locator(".task-tags .task-tag")).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
  await page.screenshot({ path: info.outputPath("tag-card-left-chat.png") });
});

test("keeps planning in waiting and moves only on implementation and verified delivery", async ({ page, request }) => {
  const task = await (await request.post("/__test/plan")).json() as Task;
  const selector = `.task-card[data-task-id="${task.id}"]`;
  const cardIn = (name: string) => page.getByRole("region", {name, exact:true}).locator(selector);
  const checkStatus = async (column: string, label: string, detailLabel: string) => {
    const card = cardIn(column);
    await expect(card.locator(".badge")).toHaveText(label);
    const opener = card.locator(".card-open");
    await opener.click();
    const detail = page.getByRole("dialog", { name: "Task 详情" });
    await expect(detail.locator(".identity-row code")).toHaveText(task.id);
    await expect(detail.locator(".drawer-meta .badge").first()).toHaveText(detailLabel);
    await detail.getByRole("button", { name: "关闭详情", exact: true }).click();
    await expect(opener).toBeFocused();
  };
  const stage = async (value: string) => {
    expect((await request.post(`/__test/plan/${task.id}/stage`, {data:{stage:value}})).ok()).toBe(true);
  };
  await page.goto("/projects/P-000000000001");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "任务看板", exact: true }).click();
  await expect(cardIn("待开始")).toContainText("制定计划中");
  await checkStatus("待开始", "待开始", "执行中");
  await cardIn("待开始").click();
  await page.getByRole("dialog", {name:"Task 详情"}).getByRole("tab", { name: "团队" }).click();
  await expect(page.getByRole("dialog", {name:"Task 详情"}).getByText("执行日志", {exact:false}).first()).toBeVisible();
  await page.getByRole("button", {name:"与 TaskLead 对话"}).click();
  await page.getByRole("button", {name:"与任务看板并排",exact:true}).click();
  await page.getByRole("button", {name:"暂停任务",exact:true}).click();
  await expect(cardIn("待开始")).toContainText("已暂停");
  await stage("plan");
  await expect(cardIn("待开始").locator(".todo-count")).toHaveText("0 / 1");
  await stage("failed");
  await expect(cardIn("待开始")).toContainText("需处理");
  await stage("plan");
  await request.post(`/__test/live/${task.id}/members`, {data:{count:1}});
  await checkStatus("进行中", "执行中", "执行中");
  await page.reload();
  await expect(cardIn("进行中")).toBeVisible();
  await stage("update");
  await expect(cardIn("进行中")).toContainText("正在更新计划");
  await stage("failed");
  await expect(cardIn("进行中")).toContainText("需处理");
  await stage("verified");
  await expect(cardIn("进行中").locator(".todo-count")).toHaveText("1 / 1");
  await stage("deliver");
  await checkStatus("已完成", "已完成", "已完成");
  await expect(page.locator(selector)).toHaveCount(1);
});
