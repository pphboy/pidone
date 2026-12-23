import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { ModelSettings } from "../../src/shared/model-settings";

const providerPath = "/api/models/list";
const statsPath = "/__test/models/list-stats";
const primary = "catalog/Primary", mini = "catalog/Mini-42";
type Provider = { protocol: "anthropic" | "openai"; baseUrl: string; apiKey: string };
type Fixture = { project: string; modelIds: string[]; openai: Provider; anthropic: Provider; slow: string; once: string; empty: string; unavailable: string; network: string;
  references: Record<"openai" | "anthropic" | "missing", string> };
type Stats = { calls: { path: string; authenticated: boolean }[]; cancelled: number; tests: number };
const fixture = async (request: APIRequestContext): Promise<Fixture> => (await request.get("/__test/models/list-fixture")).json();
const stats = async (request: APIRequestContext): Promise<Stats> => (await request.get(statsPath)).json();
const settings = async (request: APIRequestContext): Promise<ModelSettings> => (await request.get("/api/model-settings")).json();
const name = (value: string) => ({ name: value, exact: true });
const button = (scope: Page | Locator, label: string) => scope.getByRole("button", name(label));
const id = (dialog: Locator, label = "模型 ID") => dialog.getByLabel(label, { exact: true });
const key = (dialog: Locator) => dialog.getByLabel("API Key", { exact: true });
const address = (dialog: Locator, en = false) => dialog.getByLabel(en ? "API address" : "API 地址", { exact: true });
const listbox = (dialog: Locator) => dialog.getByRole("listbox");
const popup = (dialog: Locator) => dialog.locator(".model-list-popover");
const entry = (dialog: Locator, model: string) => dialog.locator(".model-library-row").filter({ hasText: model }).locator("button[data-model-edit]");

async function connectFields(dialog: Locator, input: Provider, en = false) {
  await dialog.getByRole("combobox", name(en ? "API type" : "接口类型")).selectOption(input.protocol);
  await address(dialog, en).fill(input.baseUrl);
  await key(dialog).fill(input.apiKey);
}

async function seed(request: APIRequestContext, provider: Provider) {
  const before = await settings(request);
  const response = await request.post("/api/models", { data: { ...provider, modelId: primary, expectedRevision: before.revision, assignTo: "default" } });
  expect(response.ok()).toBe(true);
  return await response.json() as ModelSettings;
}

async function capture(page: Page, file: string) {
  const output = process.env.PIDONE_DELIVERY_OUTPUT_DIR;
  if (output) {
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: join(output, `model-list-${file}.png`), animations: "disabled" });
  }
}

async function expectNoStoredCredentials(page: Page, ...credentials: string[]) {
  const storage = JSON.stringify(await page.context().storageState({ indexedDB: true }));
  const session = await page.evaluate(() => JSON.stringify(sessionStorage));
  for (const credential of credentials) {
    expect(storage).not.toContain(credential);
    expect(session).not.toContain(credential);
  }
}

test.beforeEach(async ({ request }) => {
  expect((await request.post("/__test/models/reset", { data: { unconfigured: true } })).ok()).toBe(true);
  expect((await request.post(`${statsPath}/reset`)).ok()).toBe(true);
});
test.afterEach(async ({ request }) => {
  await request.post("/__test/models/reset", { data: {} });
  await request.post(`${statsPath}/reset`);
});

test("first run fetches only on request, filters the live input and separates choice from test and save", async ({ page, request }) => {
  const { openai, modelIds, references } = await fixture(request);
  const before = await settings(request);
  expect(before.source).toBe("unconfigured");
  const requests: string[] = [];
  page.on("request", req => { if (/\/api\/models(?:\/|$)/.test(req.url())) requests.push(new URL(req.url()).pathname); });
  await page.goto("/");
  const dialog = page.getByRole("dialog", name("欢迎使用 PiDone"));
  await button(dialog, "连接模型").click();
  await expect(key(dialog)).toHaveAccessibleDescription(/\$\{OPENAI_API_KEY\}/);
  const hint = dialog.getByText("填写普通 Key 或完整环境变量引用，如 ${OPENAI_API_KEY}。", { exact: true });
  await hint.scrollIntoViewIfNeeded();
  await expect(hint).toBeInViewport({ ratio: 0.99 });
  await capture(page, "key-first-run-zh-desktop");
  const input = id(dialog), open = button(dialog, "获取模型列表");
  await input.fill("manual");
  await input.clear();
  await open.focus();
  await expect(open).toHaveText("");
  await expect(open.locator("svg")).toBeVisible();
  expect(await open.evaluate(el => getComputedStyle(el, "::after").content)).toContain("获取模型列表");
  expect(await open.evaluate(el => getComputedStyle(el).outlineWidth)).toBe("2px");
  await open.press("Enter");
  await expect(address(dialog)).toBeFocused();
  await expect(dialog.getByRole("alert")).toContainText("HTTP(S) API 地址");
  await address(dialog).fill("ftp://provider.invalid");
  await open.click();
  await expect(address(dialog)).toHaveAttribute("aria-invalid", "true");
  await address(dialog).fill(openai.baseUrl);
  await open.click();
  await expect(key(dialog)).toBeFocused();
  await expect(dialog.getByRole("alert")).toContainText("请填写 API Key");
  expect(requests).toEqual([]);
  expect((await stats(request)).calls).toEqual([]);
  await connectFields(dialog, { ...openai, apiKey: references.openai });
  await expectNoStoredCredentials(page, openai.apiKey, references.openai);
  await dialog.getByRole("combobox", name("上下文窗口")).selectOption("custom");
  await expect(dialog.getByLabel("自定义窗口（tokens）")).toHaveValue("");

  let release!: () => void;
  const gate = new Promise<void>(done => { release = done; });
  // Defer only delivery to the page; the real local route and loopback GET still execute.
  await page.route(`**${providerPath}`, async route => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await open.click();
    await expect(popup(dialog).getByRole("status")).toHaveText("正在获取模型列表…");
    await expect(input).toBeFocused();
    await input.fill("MINI");
  } finally { release(); }
  await expect(listbox(dialog).getByRole("option")).toHaveText([mini]);
  await page.mouse.move(5, 5);
  await capture(page, "first-run-zh-desktop");
  await input.fill("not-in-catalog");
  await expect(popup(dialog).getByRole("status")).toContainText("没有匹配的模型");
  await input.clear();
  await expect(listbox(dialog).getByRole("option")).toHaveCount(modelIds.length);
  await input.press("ArrowDown");
  await expect(input).toHaveAttribute("aria-activedescendant", await listbox(dialog).getByRole("option", name(primary)).getAttribute("id") ?? "missing");
  await input.press("ArrowDown");
  await input.press("ArrowUp");
  await input.dispatchEvent("compositionstart");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(listbox(dialog)).toBeVisible();
  await input.dispatchEvent("compositionend");
  await input.press("Enter");
  await expect(input).toHaveValue(primary);
  await expect(input).toBeFocused();
  await expect(popup(dialog)).toHaveCount(0);
  expect(requests).toEqual([providerPath]);
  expect(await stats(request)).toEqual({ calls: [{ path: "/model-list/openai/v1/models", authenticated: true }], cancelled: 0, tests: 0 });
  expect(await settings(request)).toEqual(before);

  await dialog.getByRole("combobox", name("上下文窗口")).selectOption("auto");
  await button(dialog, "测试连接").click();
  await expect(dialog.locator(".model-settings-test-result")).toContainText("连接测试成功");
  await open.click();
  await expect(listbox(dialog).getByRole("option", name(primary))).toHaveAttribute("aria-selected", "true");
  await input.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(input).toHaveValue(primary);
  await expect(dialog.locator(".model-settings-test-result")).toContainText("连接测试成功");
  await open.click();
  await expect(listbox(dialog).getByRole("option", name(primary))).toBeVisible();
  await button(dialog, "全局 Skills").click();
  await button(dialog, "连接模型").click();
  await expect(input).toHaveValue(primary);
  await expect(dialog.locator(".model-settings-test-result")).toContainText("连接测试成功");
  await expect(popup(dialog)).toHaveCount(0);
  expect((await stats(request)).tests).toBe(1);
  await input.fill("outside-catalog/manual");
  await expect(dialog.locator(".model-settings-test-result")).toHaveCount(0);
  await button(dialog, "测试连接").click();
  await expect(dialog.locator(".model-settings-test-result")).toContainText("连接测试成功");
  await button(dialog, "保存为默认模型").click();
  await expect(button(dialog, "连接模型")).toHaveAttribute("aria-pressed", "false");
  const saved = await settings(request);
  expect(saved.revision).toBe(before.revision + 1);
  expect(saved.models).toMatchObject([{ modelId: "outside-catalog/manual", hasApiKey: true, effectiveWindow: before.context.defaultWindow }]);
  expect(saved.roles).toEqual(before.roles);
  await button(dialog, "稍后设置").click();
  await button(page.getByRole("banner"), "全局设置").click();
  const home = page.getByRole("dialog", name("全局设置"));
  await entry(home, "outside-catalog/manual").click();
  await expect(key(home)).toHaveValue("");
  await expect(key(home)).toHaveAttribute("placeholder", "已保存，留空保留原 Key");
  await expect(key(home)).toHaveAccessibleDescription(/\$\{OPENAI_API_KEY\}/);
  await button(home, "测试连接").click();
  await expect(home.locator(".model-settings-test-result")).toHaveText("连接测试成功");
  await expectNoStoredCredentials(page, openai.apiKey, references.openai);
  const publicSettings = JSON.stringify(saved);
  expect(publicSettings).not.toContain(openai.apiKey);
  expect(publicSettings).not.toContain(references.openai);
});

for (const host of ["first run", "home settings"] as const) {
  test(`${host} backdrop dismisses only an open model list`, async ({ page, request }) => {
    const { anthropic, openai, slow } = await fixture(request);
    const firstRun = host === "first run";
    const before = firstRun ? await settings(request) : await seed(request, openai);
    await page.goto("/");
    if (!firstRun) await button(page.getByRole("banner"), "全局设置").click();
    const dialog = page.getByRole("dialog", name(firstRun ? "欢迎使用 PiDone" : "全局设置"));
    await button(dialog, firstRun ? "连接模型" : "添加模型").click();
    const input = id(dialog), open = button(dialog, "获取模型列表");
    const backdrop = page.locator(".model-settings-overlay");
    const clickBackdrop = () => backdrop.click({ position: { x: 5, y: 5 } });
    await connectFields(dialog, firstRun ? openai : { ...anthropic, baseUrl: slow });
    await input.fill("catalog");
    await open.click();
    if (firstRun) await expect(listbox(dialog).getByRole("option", name(mini))).toBeVisible();
    else await expect(popup(dialog).getByRole("status")).toContainText("正在获取");
    await expect.poll(async () => (await stats(request)).calls.length).toBe(1);
    await input.fill("latest unsaved ID");
    await clickBackdrop();
    await expect(popup(dialog)).toHaveCount(0);
    await expect(dialog).toBeVisible({ timeout: 2000 });
    await expect(input).toHaveValue("latest unsaved ID");
    await expect(input).toBeFocused();
    if (!firstRun) await expect.poll(async () => (await stats(request)).cancelled).toBe(1);
    expect((await stats(request)).tests).toBe(0);
    expect(await settings(request)).toEqual(before);
    await clickBackdrop();
    await expect(dialog).toBeHidden();
  });
}

test("home settings recover from real HTTP failures and preserve the draft through cancellation", async ({ page, request }) => {
  const options = await fixture(request);
  const { anthropic } = options;
  const original = await seed(request, anthropic);
  await page.goto("/");
  await button(page.getByRole("banner"), "全局设置").click();
  const dialog = page.getByRole("dialog", name("全局设置"));
  await button(dialog, "添加模型").click();
  const input = id(dialog), open = button(dialog, "获取模型列表"), retry = button(dialog, "重新获取模型列表");
  await connectFields(dialog, { ...anthropic, baseUrl: options.once });
  await input.fill("MINI");
  await open.click();
  await expect(popup(dialog).getByRole("status")).toContainText("认证失败或权限不足");
  await expect(retry).toHaveText("");
  await page.keyboard.press("Tab"); // From the field to the fold button, then to retry.
  await page.keyboard.press("Tab");
  await expect(retry).toBeFocused();
  await page.mouse.move(5, 5);
  expect(await retry.evaluate(el => getComputedStyle(el, "::after").content)).toContain("重新获取模型列表");
  await capture(page, "retry-zh-desktop");
  expect((await stats(request)).calls).toHaveLength(1);
  await retry.press("Space");
  await expect(listbox(dialog).getByRole("option", name(mini))).toBeVisible();
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(input).toHaveValue("MINI");
  for (const [mode, message] of [["empty", "供应商未返回模型"], ["unavailable", "模型列表不可用"], ["network", "无法建立网络连接"]] as const) {
    await address(dialog).fill(options[mode]);
    await open.click();
    await expect(popup(dialog).getByRole("status")).toContainText(message);
    await expect(retry).toBeVisible();
    await expect(input).toHaveValue("MINI");
  }

  // Check actual browser abort + upstream socket closure for all dismissal paths.
  await address(dialog).fill(options.slow);
  const openSlow = async (calls: number) => {
    await open.click();
    await expect(popup(dialog).getByRole("status")).toContainText("正在获取");
    await expect.poll(async () => (await stats(request)).calls.length).toBe(calls);
  };
  await openSlow(6);
  await input.fill("latest");
  await input.press("Escape");
  await expect.poll(async () => (await stats(request)).cancelled).toBe(1);
  await expect(input).toHaveValue("latest");
  await openSlow(7);
  await key(dialog).fill("temporary-draft-key");
  await expect.poll(async () => (await stats(request)).cancelled).toBe(2);
  await key(dialog).fill(anthropic.apiKey);
  await openSlow(8);
  await dialog.getByRole("tab", name("通知")).click();
  await expect.poll(async () => (await stats(request)).cancelled).toBe(3);
  await dialog.getByRole("tab", name("模型")).click();
  await expect(input).toHaveValue("latest");
  await expect(address(dialog)).toHaveValue(options.slow);
  await expect(key(dialog)).toHaveValue(anthropic.apiKey);
  await expect(popup(dialog)).toHaveCount(0);
  await openSlow(9);
  await button(dialog, "取消").click();
  await expect.poll(async () => (await stats(request)).cancelled).toBe(4);
  await expect(button(dialog, "添加模型")).toBeFocused();

  await entry(dialog, primary).click();
  await expect(key(dialog)).toHaveValue("");
  const read = page.waitForRequest(req => new URL(req.url()).pathname === providerPath);
  await open.click();
  expect((await read).postDataJSON()).toEqual({ id: original.models[0]!.id, protocol: "anthropic", baseUrl: anthropic.baseUrl });
  await expect(listbox(dialog).getByRole("option", name(primary))).toBeVisible();
  await input.fill("min");
  await dialog.getByRole("heading", name("编辑模型")).click();
  await expect(input).toHaveValue("min");
  await expect(popup(dialog)).toHaveCount(0);
  await address(dialog).fill(options.once);
  await open.click();
  await expect(key(dialog)).toBeFocused();
  await expect(dialog.getByRole("alert")).toContainText("请为此 API 地址填写新的 Key");
  expect((await stats(request)).calls).toHaveLength(10);
  expect((await stats(request)).calls.at(-1)).toEqual({ path: "/model-list/anthropic/v1/models", authenticated: true });
  await expect(popup(dialog)).toHaveCount(0);
  expect(await settings(request)).toEqual(original);
});

test("project settings keep a long ID readable at 360px, with a saved reference and no assignment changes", async ({ page, request }) => {
  const { project, anthropic, modelIds, references } = await fixture(request);
  const before = await seed(request, { ...anthropic, apiKey: references.anthropic });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto(project);
  await button(page, "Settings").click();
  const dialog = page.getByRole("dialog", name("Settings"));
  await button(dialog, "Global settings").click();
  await entry(dialog, primary).click();
  const input = id(dialog, "Model ID"), open = button(dialog, "Fetch model list");
  await expect(key(dialog)).toHaveValue("");
  await expect(key(dialog)).toHaveAttribute("placeholder", "Saved; leave blank to keep the existing key");
  await expect(key(dialog)).toHaveAccessibleDescription(/\$\{OPENAI_API_KEY\}/);
  const hint = dialog.getByText("Enter a key or a whole environment reference, e.g. ${OPENAI_API_KEY}.", { exact: true });
  await hint.scrollIntoViewIfNeeded();
  await expect(hint).toBeInViewport({ ratio: 0.99 });
  expect(await hint.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await capture(page, "key-project-en-360");
  await input.clear();
  await open.click();
  const list = listbox(dialog), longId = modelIds.at(-1)!;
  await expect(list).toHaveAccessibleName("Provider model IDs");
  await expect(list.getByRole("option")).toHaveCount(modelIds.length);
  const anchorGap = async () => Number(await popup(dialog).evaluate(el => {
    const field = el.parentElement!.getBoundingClientRect(), pop = el.getBoundingClientRect();
    return Math.min(Math.abs(pop.top - field.bottom), Math.abs(field.top - pop.bottom));
  }));
  expect(await anchorGap()).toBeLessThanOrEqual(6);
  await page.locator("#settings-panel-models").evaluate(el => { el.scrollTop += 32; });
  await expect(list).toBeVisible();
  expect(await anchorGap()).toBeLessThanOrEqual(6);
  await input.press("ArrowUp");
  const longOption = list.getByRole("option", name(longId));
  await expect(longOption).toBeInViewport({ ratio: 0.98 });
  expect(await list.evaluate(el => ({ scrolls: el.scrollTop > 0, fits: el.scrollWidth <= el.clientWidth }))).toEqual({ scrolls: true, fits: true });
  expect(await longOption.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThan(40);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await capture(page, "project-en-360");
  await longOption.click();
  await expect(input).toHaveValue(longId);
  await expect(input).toBeFocused();
  await expect(popup(dialog)).toHaveCount(0);
  await expect(dialog.getByRole("combobox", name("Worker model"))).toBeDisabled();
  expect(await settings(request)).toEqual(before);
  await button(dialog, "Test connection").click();
  await expect(dialog.locator(".model-settings-test-result")).toHaveText("Connection test passed");
  await button(dialog, "Save model").click();
  await expect(entry(dialog, longId)).toBeVisible();
  await expect(dialog.getByRole("combobox", name("Default model"))).toHaveValue(before.defaultModelId!);
  await expect(dialog.getByRole("combobox", name("Worker model"))).toBeEnabled();
  const after = await settings(request);
  expect(after).toMatchObject({ revision: before.revision + 1, context: before.context, roles: before.roles, models: [{ id: before.defaultModelId, modelId: longId }] });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button(page, "Settings")).toBeFocused();
  await page.reload();
  await button(page, "Settings").click();
  await button(dialog, "Global settings").click();
  await entry(dialog, longId).click();
  await expect(key(dialog)).toHaveValue("");
  await open.click();
  await expect(list.getByRole("option", name(longId))).toBeVisible();
  expect((await stats(request)).calls.every(call => call.authenticated)).toBe(true);
  await expectNoStoredCredentials(page, anthropic.apiKey, references.anthropic);
  await button(dialog, "Close settings").click();
  await expect(dialog).toBeHidden();
  await expect(button(page, "Settings")).toBeFocused();
});

test("home settings explain malformed and missing references and let a plain key repair the draft", async ({ page, request }) => {
  const { anthropic, references } = await fixture(request);
  const before = await seed(request, anthropic);
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto("/");
  await button(page.getByRole("banner"), "Global settings").click();
  const dialog = page.getByRole("dialog", name("Global settings"));
  await button(dialog, "Add model").click();
  const malformed = "$PIDONE_E2E_MODEL_KEY_ANTHROPIC";
  await connectFields(dialog, { ...anthropic, apiKey: malformed }, true);
  await id(dialog, "Model ID").fill("catalog");
  await button(dialog, "Save model").click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("Invalid API key format");
  await expect(key(dialog)).toHaveValue(malformed);
  expect(await settings(request)).toEqual(before);
  await button(dialog, "Fetch model list").click();
  await expect(key(dialog)).toBeFocused();
  await expect(key(dialog)).toHaveAccessibleDescription(/Invalid API key format/);

  await key(dialog).fill(references.missing);
  await button(dialog, "Fetch model list").click();
  await expect(key(dialog)).toBeFocused();
  await expect(key(dialog)).toHaveAttribute("aria-invalid", "true");
  const missing = /environment variable is unset or empty.+restart PiDone/;
  await expect(alert).toHaveText(missing);
  await button(dialog, "Test connection").click();
  await expect(dialog.locator(".model-settings-test-result")).toHaveText(missing);
  await expect(key(dialog)).toHaveValue(references.missing);
  await expect(id(dialog, "Model ID")).toHaveValue("catalog");
  expect(await stats(request)).toEqual({ calls: [], cancelled: 0, tests: 0 });
  await expectNoStoredCredentials(page, malformed, references.missing, anthropic.apiKey);

  await key(dialog).fill(anthropic.apiKey);
  await expect(alert).toHaveCount(0);
  await button(dialog, "Fetch model list").click();
  await listbox(dialog).getByRole("option", name(mini)).click();
  await button(dialog, "Test connection").click();
  await expect(dialog.locator(".model-settings-test-result")).toHaveText("Connection test passed");
  await button(dialog, "Save model").click();
  await entry(dialog, mini).click();
  await expect(key(dialog)).toHaveValue("");
  await button(dialog, "Test connection").click();
  await expect(dialog.locator(".model-settings-test-result")).toHaveText("Connection test passed");
  await expectNoStoredCredentials(page, malformed, references.missing, anthropic.apiKey);
});

test("a late provider failure and a timeout cannot overwrite a newer or closed list", async ({ page, request }) => {
  const { anthropic, once } = await fixture(request);
  await seed(request, anthropic);
  await page.goto("/");
  await button(page.getByRole("banner"), "全局设置").click();
  const dialog = page.getByRole("dialog", name("全局设置"));
  await button(dialog, "添加模型").click();
  await connectFields(dialog, { ...anthropic, baseUrl: once });
  const input = id(dialog), open = button(dialog, "获取模型列表");
  // Fault injection checks the localized timeout path without waiting for the real 30s server deadline.
  await page.route(`**${providerPath}`, route => route.fulfill({ status: 504, json: { code: "MODEL_LIST_TIMEOUT", message: "raw fixture diagnostic" } }), { times: 1 });
  await open.click();
  await expect(popup(dialog).getByRole("status")).toContainText("获取模型列表超时");
  await expect(popup(dialog)).not.toContainText("raw fixture diagnostic");
  expect((await stats(request)).calls).toHaveLength(0);
  // A real 403 deliberately survives AbortController in the page; defer it until after a newer query succeeds.
  await page.evaluate(path => {
    const original = window.fetch;
    let hold = true;
    Object.assign(window, { releaseModelListFixture: () => {} });
    window.fetch = async (input, init) => {
      if (input !== path || !hold) return original(input, init);
      hold = false;
      const gate = new Promise<void>(done => { Object.assign(window, { releaseModelListFixture: done }); });
      const response = await original(input, { ...init, signal: undefined });
      await gate;
      return response;
    };
  }, providerPath);
  await button(dialog, "重新获取模型列表").click();
  await expect.poll(async () => (await stats(request)).calls.length).toBe(1);
  await page.keyboard.press("Escape");
  await address(dialog).fill(anthropic.baseUrl);
  await input.fill("mini");
  await open.click();
  await expect(listbox(dialog).getByRole("option", name(mini))).toBeVisible();
  await page.evaluate(async () => {
    (window as Window & { releaseModelListFixture?: () => void }).releaseModelListFixture?.();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect(listbox(dialog).getByRole("option")).toHaveText([mini]);
  await expect(input).toHaveValue("mini");
  expect((await stats(request)).calls).toHaveLength(2);
});
