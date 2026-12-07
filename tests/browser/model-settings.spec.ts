import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { ModelSettings } from "../../src/shared/model-settings";
type Fixture = { protocol: "anthropic"; baseUrl: string; modelId: string; apiKey: string };
async function fixture(request: APIRequestContext) { return await (await request.get("/__test/models/fixture")).json() as Fixture; }
async function readSettings(request: APIRequestContext) { return await (await request.get("/api/model-settings")).json() as ModelSettings; }
async function seed(request: APIRequestContext, model: Fixture) {
  const current = await readSettings(request);
  const result = await request.post("/api/models", { data: { ...model, expectedRevision: current.revision } });
  expect(result.ok()).toBe(true); return await result.json() as ModelSettings;
}
async function fill(page: Page, model: Fixture, name = model.modelId, protocol = "anthropic") {
  await page.getByRole("combobox", { name: "接口类型", exact: true }).selectOption(protocol);
  await page.getByRole("textbox", { name: "API 地址", exact: true }).fill(model.baseUrl + (protocol === "openai" ? "/v1" : ""));
  await page.getByLabel("API Key", { exact: true }).fill(model.apiKey);
  await page.getByRole("textbox", { name: "模型 ID", exact: true }).fill(name);
}
test.beforeEach(async ({ request }) => { await request.post("/__test/models/reset", { data: {} }); });
test.afterEach(async ({ request }) => { await request.post("/__test/models/reset", { data: {} }); });

test("sets up one default from an unsent draft without losing files or sending automatically", async ({ page, request }) => {
  await request.post("/__test/models/reset", { data: { unconfigured: true } });
  const model = await fixture(request);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "配置模型", exact: true })).toBeVisible();
  const snapshot = await (await request.get("/api/snapshot")).json();
  const main = snapshot.sessions.find((session: { target: string }) => session.target === "main");
  const before = await (await request.get(`/api/sessions/${main.id}/messages`)).json();
  const input = page.getByRole("textbox", { name: "输入消息", exact: true });
  await input.fill("配置前保留的草稿");
  await page.getByLabel("选择附件", { exact: true }).setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("draft material") });
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "设置", exact: true });
  await expect(dialog).toBeVisible();
  await fill(page, model);
  await expect(dialog.getByRole("button", { name: "完成", exact: true })).toHaveCount(0);
  await expect(dialog.getByText("高级选项", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(page.getByText("连接测试成功", { exact: true })).toBeVisible();
  expect((await readSettings(request)).models).toHaveLength(0);
  await page.getByRole("button", { name: "保存默认模型", exact: true }).click();
  await expect(dialog).toBeVisible();
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(input).toHaveJSProperty("textContent", "配置前保留的草稿"); await expect(input).toBeFocused();
  await expect(page.locator(".draft-file").filter({ hasText: "note.txt" })).toBeVisible();
  expect(await (await request.get(`/api/sessions/${main.id}/messages`)).json()).toEqual(before);
  expect((await readSettings(request)).roles).toEqual({ main: null, taskLead: null, worker: null });
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(model.apiKey);
});

test("opens model settings from a rejected confirmation and preserves the pending goal", async ({ page, request }) => {
  const model = await fixture(request);
  const settings = await readSettings(request);
  expect(settings.source).toBe("legacy");
  expect(settings.effective.main.configured).toBe(true);
  const snapshot = await (await request.get("/api/snapshot")).json();
  const created = await request.post("/api/sessions", { data: { name: "模型确认验证" } });
  expect(created.ok()).toBe(true);
  const main = await created.json() as { id: string };
  await page.addInitScript((sessionId) => {
    localStorage.setItem("pidone-ui", JSON.stringify({ state: { sessionId }, version: 0 }));
  }, main.id);

  let confirmations = 0;
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith(`/api/sessions/${main.id}/confirm`)) confirmations++;
  });
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  const input = page.getByRole("textbox", { name: "输入消息", exact: true });
  await input.fill("准备一个目标供我确认");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await page.getByRole("button", { name: "查看提案", exact: true }).click();
  const confirm = page.getByRole("button", { name: "创建并执行", exact: true });
  await expect(confirm).toBeEnabled();
  await page.getByRole("button", { name: "返回聊天", exact: true }).click();
  await input.fill("配置过程中保留的草稿");
  await page.getByRole("button", { name: "查看提案", exact: true }).click();
  const messages = await (await request.get(`/api/sessions/${main.id}/messages`)).json();
  // Make model resolution fail in the real confirmation path after the proposal exists.
  await request.post("/__test/models/reset", { data: { unconfigured: true } });
  const response = page.waitForResponse(r => r.url().endsWith(`/api/sessions/${main.id}/confirm`) && r.request().method() === "POST");
  await confirm.click();
  expect((await response).status()).toBe(400);

  const error = page.getByRole("alert").filter({ hasText: "请先配置默认模型" });
  const configure = error.getByRole("button", { name: "配置模型", exact: true });
  const dialog = page.getByRole("dialog", { name: "设置", exact: true });
  await expect(configure).toBeVisible();
  await expect(dialog).toBeHidden();
  await configure.click();
  await expect(dialog.getByRole("tab", { name: "模型", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(configure).toBeFocused();
  await expect(confirm).toBeEnabled();

  await configure.click();
  await fill(page, model);
  await dialog.getByRole("button", { name: "保存默认模型", exact: true }).click();
  await dialog.getByRole("button", { name: "完成", exact: true }).click();
  await expect(confirm).toBeEnabled();
  await page.getByRole("button", { name: "返回聊天", exact: true }).click();
  await expect(input).toHaveJSProperty("textContent", "配置过程中保留的草稿");
  expect(confirmations).toBe(1);
  expect(await (await request.get(`/api/sessions/${main.id}/messages`)).json()).toEqual(messages);
  expect((await (await request.get("/api/snapshot")).json()).tasks).toEqual(snapshot.tasks);
  await page.getByRole("button", { name: "查看提案", exact: true }).click();
  await confirm.click();
  await expect.poll(async () => (await (await request.get("/api/snapshot")).json()).tasks.some((task: { originMainSessionId: string }) => task.originMainSessionId === main.id)).toBe(true);
  expect(confirmations).toBe(2);
});

test("assigns only Worker, preserves pinning, and never reads a saved key into the form", async ({ page, request }) => {
  const model = await fixture(request); await seed(request, model);
  await page.goto("/"); await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("combobox", { name: "Worker 模型", exact: true }).selectOption("__add");
  await fill(page, model, "worker-model", "openai");
  await expect(page.getByRole("button", { name: "完成", exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog").locator(".btn-primary")).toHaveCount(1);
  await page.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(page.getByText("单独指定", { exact: true })).toHaveCount(1);
  const state = await readSettings(request), worker = state.roles.worker!;
  await expect(page.getByRole("combobox", { name: "Main 模型", exact: true })).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "TaskLead 模型", exact: true })).toHaveValue("");
  await page.getByRole("combobox", { name: "默认模型", exact: true }).selectOption(worker);
  await expect.poll(async () => (await readSettings(request)).defaultModelId).toBe(worker);
  await expect(page.getByRole("combobox", { name: "Worker 模型", exact: true })).toHaveValue(worker);
  await page.getByRole("combobox", { name: "Worker 模型", exact: true }).selectOption("");
  await expect(page.getByText("单独指定", { exact: true })).toHaveCount(0);
  await page.locator(".model-settings-library-list button").filter({ hasText: "worker-model" }).click();
  await expect(page.getByLabel("API Key", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("API Key", { exact: true })).toHaveAttribute("placeholder", "已保存，留空保留原 Key");
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(page.getByText("连接测试成功", { exact: true })).toBeVisible();
  const response = await request.get("/api/model-settings");
  expect(await response.text()).not.toContain(model.apiKey);
});

test("keeps failed and stale tests separate from saving, and retains input on a conflicting write", async ({ page, request }) => {
  const model = await fixture(request); await seed(request, model);
  await page.goto("/"); await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "添加模型", exact: true }).click(); await fill(page, model, "draft-model");
  await request.post("/__test/models/mode", { data: { mode: "auth" } });
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("认证失败");
  await expect(page.getByLabel("API Key", { exact: true })).toHaveValue(model.apiKey);
  expect((await readSettings(request)).models).toHaveLength(1);
  await request.post("/__test/models/mode", { data: { mode: "slow" } });
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(page.getByRole("button", { name: "保存模型", exact: true })).toBeDisabled();
  await page.getByRole("textbox", { name: "模型 ID", exact: true }).fill("updated-draft");
  await expect(page.locator(".model-settings-test-result")).toHaveCount(0);
  await request.post("/__test/models/mode", { data: { mode: "success" } });
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(page.getByText("连接测试成功", { exact: true })).toBeVisible();
  const current = await readSettings(request);
  await request.post("/api/models", { data: { ...model, modelId: "another-project-model", expectedRevision: current.revision } });
  await page.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("其他项目已更新");
  await expect(page.getByRole("textbox", { name: "模型 ID", exact: true })).toHaveValue("updated-draft");
  await expect(page.getByLabel("API Key", { exact: true })).toHaveValue(model.apiKey);
  expect((await readSettings(request)).models.some((row) => row.modelId === "updated-draft")).toBe(false);
});

test("retains fields on save failure and cancels a pending Test when leaving the editor", async ({ page, request }) => {
  const model = await fixture(request); await seed(request, model);
  await page.goto("/"); await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "添加模型", exact: true }).click(); await fill(page, model, "failed-save-draft");
  await page.route("**/api/models", async (route) => route.fulfill({ status: 503, json: { code: "MODEL_SETTINGS_UNAVAILABLE", message: "配置写入失败" } }));
  await page.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("配置写入失败");
  await expect(page.getByRole("textbox", { name: "模型 ID", exact: true })).toHaveValue("failed-save-draft");
  await page.unroute("**/api/models");
  await request.post("/__test/models/mode", { data: { mode: "slow" } });
  const failed = page.waitForEvent("requestfailed", { predicate: (request) => request.url().endsWith("/api/models/test") });
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(page.getByRole("button", { name: "测试中…", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await failed;
  await expect(page.getByRole("button", { name: "添加模型", exact: true })).toBeVisible();
  expect((await readSettings(request)).models).toHaveLength(1);
});

test("reads an update from another instance and keeps T2 with B1 model content accessible on desktop and narrow screens", async ({ page, request }, info) => {
  const model = await fixture(request), long = { ...model, modelId: "a-long-model-name-".repeat(8) };
  await seed(request, long);
  const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 720 }); await page.goto("/");
    const trigger = page.getByRole("button", { name: "设置", exact: true }); await trigger.click();
    await expect(page.getByRole("group", { name: "模型分配", exact: true }).locator("select")).toHaveCount(4);
    await page.getByRole("combobox", { name: "Worker 模型", exact: true }).scrollIntoViewIfNeeded();
    const library = await page.locator(".model-settings-library").boundingBox();
    const assignment = await page.locator(".model-settings-assignment").boundingBox();
    if (width === 1280) {
      expect(Math.abs(library!.width - assignment!.width)).toBeLessThan(2);
      expect(assignment!.x).toBeGreaterThan(library!.x);
    } else expect(assignment!.y).toBeGreaterThanOrEqual(library!.y + library!.height - 1);
    const dimension = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
    expect(dimension.scroll).toBeLessThanOrEqual(dimension.client + 1);
    expect(await page.locator(".model-prototype-toolbar").count()).toBe(0);
    await page.screenshot({ path: info.outputPath(`b1-${width}.png`), fullPage: true });
    await page.keyboard.press("Escape"); await expect(page.getByRole("dialog", { name: "设置", exact: true })).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  const current = await readSettings(request);
  await request.post("/__test/models/external", { data: { ...model, modelId: "added-by-other-instance", expectedRevision: current.revision } });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await expect(page.locator(".model-settings-library-list")).toContainText("added-by-other-instance");
  expect(errors).toEqual([]);
});
