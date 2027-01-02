import { expect, test as base, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

import type { ModelSettings } from "../../src/shared/model-settings.js";
import type { ProjectModelUsage } from "../../src/shared/model-usage.js";
import type { ProjectSummary } from "../../src/shared/projects.js";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
const exec = promisify(execFile);
const tempDir = async () => realpath(await mkdtemp(join(tmpdir(), "pidone-test-")));
import { anthropicTextResponse } from "../model-http.js";

const settingsPath = "/api/model-settings";
const savePath = "/api/models";
const usagePath = "/model-usage";
const apiKey = "offline-browser-fixture-key";
const otherKey = "offline-browser-fixture-other-key";
const firstModel = "fixture-sonnet";
const secondModel = "fixture-openai";
const skipKey = "pidone.modelSetupSkipped";
const roles = ["main", "taskLead", "worker"] as const;
const roleNames = ["Main", "TaskLead", "Worker"] as const;
const projectPath = (id: string) => `/api/projects/${id}`;
const projectSettingsPath = (id: string) => `${projectPath(id)}/model-settings`;

// The suite's existing pre-seeded project has a different model store. Use
// the actual server and lifecycle manager with one shared, initially empty root.
type ModelCall = { path: string | undefined; key: string | undefined; body: { model: string; max_tokens: number; messages: { role: string; content: { type: string; text: string }[] }[]; system: { text: string }[] } };
const test = base.extend<{
  service: {
    url: string; root: string; piDir: string; endpoint: string;
    calls: ModelCall[]; starts: string[];
    holdModelResponse(): { started: Promise<void>; isDisconnected(): boolean };
  };
}>({
  service: async ({}, use) => {
    const root = await tempDir();
    const piDir = join(root, "pi");
    const calls: ModelCall[] = [];
    const starts: string[] = [];
    let held: { start(): void; disconnect(): void } | undefined;
    const holdModelResponse = () => {
      let start!: () => void;
      let disconnected = false;
      const started = new Promise<void>(resolve => { start = resolve; });
      held = { start, disconnect: () => { disconnected = true; } };
      return { started, isDisconnected: () => disconnected };
    };
    const upstream = createServer(async (request, reply) => {
      try {
        let raw = "";
        for await (const chunk of request) raw += chunk;
        const key = request.headers["x-api-key"] as string | undefined;
        calls.push({ path: request.url, key, body: JSON.parse(raw) });
        if (held) {
          const active = held;
          held = undefined;
          reply.once("close", active.disconnect);
          active.start();
          return;
        }
        if (key !== apiKey) {
          reply.writeHead(401, { "Content-Type": "application/json" });
          reply.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: `Invalid ${key}` } }));
          return;
        }
        reply.writeHead(200, { "Content-Type": "text/event-stream" });
        reply.end(anthropicTextResponse());
      } catch (error) { reply.destroy(error as Error); }
    });
    let child: ReturnType<typeof spawn> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        upstream.once("error", reject);
        upstream.listen(0, "127.0.0.1", resolve);
      });
      const address = upstream.address();
      if (!address || typeof address === "string") throw new Error("Expected a loopback model address");
      await mkdir(piDir);
      const probe = createServer();
      await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve));
      const probeAddress = probe.address();
      if (!probeAddress || typeof probeAddress === "string") throw new Error("Expected free port");
      const port = probeAddress.port;
      await new Promise<void>(resolve => probe.close(() => resolve()));
      const script = `
        import { buildServer } from "./src/server/app.ts";
        import { serviceConfig } from "./src/server/config.ts";
        import { prepareServiceRoot, ProjectRegistry } from "./src/server/project-registry.ts";
        import { ProjectRuntimeManager } from "./src/server/project-runtime.ts";
        import { Runtime } from "./src/server/runtime.ts";
        const config = prepareServiceRoot(serviceConfig(Number(process.env.PORT), process.env.ROOT + "/app", process.env.ROOT + "/pi"));
        const registry = new ProjectRegistry(config);
        const projects = new ProjectRuntimeManager(config, registry, (cfg, store) => {
          process.send({ start: cfg.projectId }); return new Runtime(cfg, store);
        });
        const app = await buildServer(config, projects, { logger: false });
        const url = await app.listen({ port: config.port, host: config.host });
        process.send({ url });
        process.on("message", async () => { await app.close(); registry.close(); process.exit(0); });
      `;
      child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", script], { env: { ...process.env, ROOT: root, PORT: String(port) }, stdio: ["ignore", "inherit", "inherit", "ipc"] });
      const url = await new Promise<string>((resolve, reject) => {
        child!.on("error", reject);
        child!.on("exit", code => reject(new Error(`Fixture exited: ${code}`)));
        child!.on("message", (message: { url?: string; start?: string }) => {
          if (message.start) starts.push(message.start);
          if (message.url) resolve(message.url);
        });
      });
      await use({ url, root, piDir, endpoint: `http://127.0.0.1:${address.port}`, calls, starts, holdModelResponse });
    } finally {
      try {
        if (child && child.exitCode === null) { const stopped = once(child, "exit"); child.send("stop"); await stopped; }
      }
      finally {
        if (upstream.listening) await new Promise<void>(resolve => {
          upstream.close(() => resolve());
          upstream.closeAllConnections();
        });
        await rm(root, { recursive: true, force: true });
      }
    }
  },
  baseURL: async ({ service }, use) => { await use(service.url); },
});

const homeDialog = (page: Page, name = "全局设置") => page.getByRole("dialog", { name, exact: true });
const gear = (page: Page, name = "全局设置") => page.getByRole("banner").getByRole("button", { name, exact: true });
const modelId = (dialog: Locator) => dialog.getByRole("textbox", { name: "模型 ID", exact: true });
const keyInput = (dialog: Locator) => dialog.getByLabel("API Key", { exact: true });
const saveDefault = (dialog: Locator) => dialog.getByRole("button", { name: "保存为默认模型", exact: true });
const defaultPicker = (dialog: Locator) => dialog.getByRole("combobox", { name: "默认模型", exact: true });
const rolePicker = (dialog: Locator, role: string) => dialog.getByRole("combobox", { name: `${role} 模型`, exact: true });
const modelEntry = (dialog: Locator, model: string) => dialog.locator(".model-library-row").filter({ hasText: model }).locator("[data-model-edit]");
const connect = (page: Page) => page.getByRole("button", { name: "连接模型", exact: true });
const setup = (dialog: Locator) => dialog.getByRole("heading", { name: "连接第一个模型", exact: true });
const testConnection = (dialog: Locator) => dialog.getByRole("button", { name: "测试连接", exact: true });
const later = (dialog: Locator) => dialog.getByRole("button", { name: "稍后设置", exact: true });
const modelRead = (page: Page, status = 200) => page.waitForResponse(response =>
  new URL(response.url()).pathname === settingsPath && response.request().method() === "GET" && response.status() === status);

async function readModelSettings(request: APIRequestContext, path = settingsPath): Promise<ModelSettings> {
  const response = await request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  const text = await response.text();
  expect(text).not.toContain(apiKey);
  expect(text).not.toContain(otherKey);
  return JSON.parse(text) as ModelSettings;
}

async function fill(dialog: Locator, baseUrl: string, model = firstModel, key = apiKey, protocol = "anthropic") {
  await dialog.getByRole("combobox", { name: "接口类型", exact: true }).selectOption(protocol);
  await dialog.getByRole("textbox", { name: "API 地址", exact: true }).fill(baseUrl);
  await keyInput(dialog).fill(key);
  await modelId(dialog).fill(model);
}

async function expectNoStoredKeys(page: Page) {
  const storage = JSON.stringify(await page.context().storageState({ indexedDB: true }));
  const session = await page.evaluate(() => JSON.stringify(sessionStorage));
  for (const key of [apiKey, otherKey]) {
    expect(storage).not.toContain(key);
    expect(session).not.toContain(key);
  }
}

async function openHome(page: Page) {
  const read = modelRead(page);
  await page.goto("/");
  const settings = await (await read).json() as ModelSettings;
  await expect(page.getByRole("heading", { name: "项目", includeHidden: true })).toBeVisible();
  return settings;
}

async function firstRunModel(page: Page) {
  const dialog = homeDialog(page, "欢迎使用 PiDone");
  await expect(dialog.getByRole("heading", { name: "加载全局 Skills" })).toBeVisible();
  await dialog.getByRole("button", { name: "连接模型", exact: true }).click();
  await expect(setup(dialog)).toBeVisible();
  return dialog;
}

async function finishFirstRun(dialog: Locator) {
  await expect(dialog.getByRole("heading", { name: "加载全局 Skills" })).toBeVisible();
  await later(dialog).click();
  await expect(dialog).toHaveCount(0);
}

async function createRepo(root: string, name: string) {
  const path = join(root, name);
  await mkdir(join(path, "openspec"), { recursive: true });
  await writeFile(join(path, "openspec", "config.yaml"), "schema: spec-driven\n");
  await exec("git", ["init", "--initial-branch=main"], { cwd: path });
  await exec("git", ["add", "."], { cwd: path });
  await exec("git", ["-c", "user.name=PiDone Test", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false", "commit", "-m", "Prepare browser fixture"], { cwd: path });
  return path;
}

async function openProjectSettings(page: Page) {
  await expect(page.getByRole("navigation", { name: "工作区导航" })).toBeVisible();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "设置", exact: true });
  await expect(settings.getByRole("tab", { name: "模型用量", exact: true })).toBeVisible();
  await settings.getByRole("button", { name: "全局设置", exact: true }).click();
  return settings;
}

// Keep the browser local, even if a fixture/template ever introduces an external resource.
test.beforeEach(async ({ context, service }) => {
  await context.route(/^https?:\/\//, route =>
    new URL(route.request().url()).origin === service.url ? route.continue() : route.abort());
  // Keep the add dialog's default directory listing inside the test tree.
  await context.route(`${service.url}/api/project-directories`, route =>
    route.continue({ url: `${service.url}/api/project-directories?path=${encodeURIComponent(service.root)}` }));
});

test("first confirmed empty read opens Skills before Models; Test is optional, skip persists, and the gear works by keyboard", async ({ page, request, service }, info) => {
  const paths: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/")) paths.push(`${request.method()} ${path}`);
  });
  await openHome(page);
  const dialog = await firstRunModel(page);
  await expect(keyInput(dialog)).toHaveAttribute("type", "password");
  await page.screenshot({ path: info.outputPath("01-first-setup-zh.png"), animations: "disabled" });

  const before = await readModelSettings(request);
  expect(before).toMatchObject({ source: "unconfigured", revision: 0, models: [] });
  await fill(dialog, service.endpoint, firstModel, otherKey);
  await testConnection(dialog).click();
  await expect(dialog.getByRole("alert")).toContainText("连接测试认证失败");
  await expect(dialog.getByRole("alert")).not.toContainText(otherKey);
  await expect(keyInput(dialog)).toHaveValue(otherKey);
  await keyInput(dialog).fill(apiKey);
  await testConnection(dialog).click();
  await expect(dialog.locator(".model-settings-test-result")).toHaveText("连接测试成功。当前输入尚未保存。");
  expect(service.calls.map(({ path, key }) => ({ path, key }))).toEqual([
    { path: expect.stringMatching(/^\/v1\/messages/), key: otherKey },
    { path: expect.stringMatching(/^\/v1\/messages/), key: apiKey },
  ]);
  expect(await readModelSettings(request)).toEqual(before);
  await expectNoStoredKeys(page);

  const pending = service.holdModelResponse();
  await testConnection(dialog).click();
  await pending.started;
  await expect(saveDefault(dialog)).toBeDisabled();
  await later(dialog).click();
  await finishFirstRun(dialog);
  await expect.poll(pending.isDisconnected, { timeout: 5_000 }).toBe(true);
  expect(await readModelSettings(request)).toEqual(before);
  const trigger = gear(page);
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveText("");
  await expect(trigger.locator("svg")).toBeVisible();
  await expect(trigger).not.toHaveAttribute("title");
  await page.mouse.move(0, 0);
  await trigger.hover();
  const hint = page.locator(".positioned-tool-hint");
  await expect(hint).toHaveText("全局设置");
  await expect(hint).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(connect(page)).toBeVisible();
  await expect(page.getByText(/还没有项目/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("02-skipped-home-zh.png"), animations: "disabled" });

  const read = modelRead(page);
  await page.reload();
  await read;
  await expect(connect(page)).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await trigger.focus();
  await page.keyboard.press("Enter");
  const settingsDialog = homeDialog(page);
  await expect(setup(settingsDialog)).toBeVisible();
  await expect(keyInput(settingsDialog)).toHaveValue("");
  await expect(modelId(settingsDialog)).toHaveValue("");
  await expect(settingsDialog.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(settingsDialog.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(settingsDialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await connect(page).click();
  await expect(setup(settingsDialog)).toBeVisible();
  await settingsDialog.getByRole("button", { name: "关闭设置", exact: true }).click();
  await expect(connect(page)).toBeFocused();
  expect(paths.filter(path => !["GET /api/projects", "GET /api/skills/discovered", `GET ${settingsPath}`, `POST ${savePath}/test`].includes(path))).toEqual([]);
  expect(await (await request.get("/api/projects")).json()).toEqual([]);
  expect(service.starts).toEqual([]);

  await page.getByRole("button", { name: "添加本地项目", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "添加本地项目" })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("can dismiss and manage projects when writing the skip preference is unavailable", async ({ page, service }) => {
  await page.addInitScript(skipKey => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === skipKey) throw new DOMException("disabled for the fixture", "SecurityError");
      write.call(this, key, value);
    };
  }, skipKey);
  await openHome(page);
  const first = await firstRunModel(page);
  const close = first.locator(".dialog-close");
  await expect(close).not.toHaveAttribute("title");
  await close.hover();
  const closeHint = first.locator(".positioned-tool-hint");
  await expect(closeHint).toHaveText("关闭");
  await expect(closeHint).toBeVisible();
  await close.click();
  const dialog = homeDialog(page);
  await expect(first).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  await expect(gear(page)).toBeFocused();
  expect(await page.evaluate(key => localStorage.getItem(key), skipKey)).toBeNull();
  await page.getByRole("button", { name: "添加本地项目", exact: true }).click();
  const add = page.getByRole("dialog", { name: "添加本地项目" });
  await expect(add).toBeVisible();
  await add.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await connect(page).click();
  await expect(setup(dialog)).toBeVisible();
  await later(dialog).click();
  await expect(connect(page)).toBeFocused();
  await page.reload();
  await firstRunModel(page);
  expect(service.starts).toEqual([]);
});

test("pending and failed reads do not open setup; manually retry after repairing the isolated Pi configuration", async ({ page, service }) => {
  const file = join(service.piDir, "settings.json");
  await writeFile(file, "not JSON");
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${settingsPath}`, async route => { await gate; await route.continue(); }, { times: 1 });
  const requested = page.waitForRequest(request => new URL(request.url()).pathname === settingsPath);
  const failed = modelRead(page, 503);
  const dialog = homeDialog(page);
  try {
    await page.goto("/");
    await requested;
    await expect(page.getByRole("button", { name: "添加本地项目", exact: true })).toBeEnabled();
    await expect(dialog).toHaveCount(0);
    await expect(connect(page)).toHaveCount(0);
  } finally { release(); }
  await failed;
  await expect(dialog).toHaveCount(0);
  await expect(connect(page)).toHaveCount(0);
  await gear(page).click();
  await expect(dialog.getByRole("alert")).toContainText("读取失败");
  await expect(setup(dialog)).toHaveCount(0);
  await rm(file);
  const retry = dialog.getByRole("button", { name: "重新读取", exact: true });
  await expect(retry).toHaveAttribute("data-tooltip", "重新读取");
  await expect(retry).not.toHaveAttribute("title");
  await expect(retry).toHaveText("");
  await retry.hover();
  await expect.poll(() => retry.evaluate(el => getComputedStyle(el, "::after").content)).toBe('"重新读取"');
  expect(await retry.boundingBox()).toMatchObject({ width: 36, height: 36 });
  await page.setViewportSize({ width: 390, height: 720 });
  await dialog.getByRole("tab", { name: "模型", exact: true }).hover();
  await dialog.getByRole("tab", { name: "模型", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(retry).toBeFocused();
  await expect.poll(() => retry.evaluate(el => getComputedStyle(el, "::after").content)).toBe('"重新读取"');
  const before = await retry.boundingBox();
  expect(before).toMatchObject({ width: 40, height: 40 });
  let releaseRetry!: () => void;
  const retryGate = new Promise<void>(resolve => { releaseRetry = resolve; });
  let reads = 0;
  await page.route(`**${settingsPath}`, async route => { reads++; await retryGate; await route.continue(); });
  try {
    await page.keyboard.press("Enter");
    await expect(retry).toHaveAttribute("aria-busy", "true");
    await expect(retry).toBeFocused();
    expect(await retry.boundingBox()).toEqual(before);
    await page.keyboard.press("Enter");
  } finally { releaseRetry(); }
  await expect(setup(dialog)).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "接口类型" })).toBeFocused();
  expect(reads).toBe(1);
  await later(dialog).click();
  await expect(connect(page)).toBeVisible();
  expect(service.starts).toEqual([]);
  expect(service.calls).toEqual([]);
});

test("an existing local Pi model suppresses setup without a prior skip", async ({ page, service }) => {
  const provider = "local-legacy-fixture";
  await writeFile(join(service.piDir, "settings.json"), JSON.stringify({ defaultProvider: provider, defaultModel: firstModel }));
  await writeFile(join(service.piDir, "models.json"), JSON.stringify({ providers: {
    [provider]: { api: "anthropic-messages", baseUrl: service.endpoint, models: [{ id: firstModel }] },
  } }));
  await writeFile(join(service.piDir, "auth.json"), JSON.stringify({ [provider]: { type: "api_key", key: apiKey } }));
  const settings = await openHome(page);
  expect(settings).toMatchObject({ source: "legacy", effective: { main: { model: `${provider}/${firstModel}` } } });
  const dialog = homeDialog(page);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".global-model-notice")).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), skipKey)).toBeNull();
  await gear(page).click();
  await expect(dialog.getByRole("heading", { name: "模型库", exact: true })).toBeVisible();
  await expect(setup(dialog)).toHaveCount(0);
  await expect(dialog.getByText(/当前沿用既有 Pi 配置/)).toBeVisible();
  expect(service.starts).toEqual([]);
  expect(service.calls).toEqual([]);
  await expectNoStoredKeys(page);
});

test("saves without testing or opening a project, then shares edits, defaults and role overrides across entries", async ({ page, context, request, service }, info) => {
  await openHome(page);
  const first = await firstRunModel(page);
  await fill(first, service.endpoint);
  // Simulate a single transient save failure, without replacing the real write on retry.
  await page.route(`**${savePath}`, route => route.fulfill({ status: 503, json: { code: "MODEL_SETTINGS_UNAVAILABLE" } }), { times: 1 });
  await saveDefault(first).click();
  await expect(first.getByRole("alert")).toContainText("无法读取或保存模型配置");
  await expect(modelId(first)).toHaveValue(firstModel);
  await expect(keyInput(first)).toHaveValue(apiKey);
  expect((await readModelSettings(request)).revision).toBe(0);
  await saveDefault(first).click();
  await expect(first.getByRole("heading", { name: "加载全局 Skills" })).toBeVisible();
  await expect(first.getByRole("status").filter({ hasText: "模型已保存" })).toBeVisible();
  await expect(page.locator(".settings-toast")).toHaveText("模型已保存");
  await finishFirstRun(first);
  await expect(page.locator(".settings-toast")).toBeEmpty({ timeout: 5000 });
  const dialog = homeDialog(page);
  await expect(gear(page)).toBeFocused();
  const saved = await readModelSettings(request);
  expect(saved).toMatchObject({ revision: 1, source: "global", models: [{ modelId: firstModel, hasApiKey: true }], roles: { main: null, taskLead: null, worker: null } });
  expect(saved.defaultModelId).toBe(saved.models[0]!.id);
  for (const role of roles) expect(saved.effective[role]).toMatchObject({ configured: true, model: `anthropic/${firstModel}` });
  expect(await (await request.get("/api/projects")).json()).toEqual([]);
  expect(service.starts).toEqual([]);
  expect(service.calls).toEqual([]);
  await expectNoStoredKeys(page);

  // Assert removal of the complete row (not just hidden text in a spacer).
  await expect(page.locator(".global-model-notice")).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(firstModel);
  await expect(page.getByRole("main").getByRole("status")).toHaveCount(0);
  await expect(page.getByText(/还没有项目/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("03-configured-home-zh.png"), animations: "disabled" });
  expect(await page.evaluate(key => localStorage.getItem(key), skipKey)).toBe("true");
  await openHome(page);
  await expect(dialog).toHaveCount(0);
  await expect(connect(page)).toHaveCount(0);

  const aRepo = await createRepo(service.root, "alpha");
  const aPage = await context.newPage();
  await openHome(aPage);
  await aPage.getByRole("button", { name: "添加本地项目", exact: true }).click();
  const add = aPage.getByRole("dialog", { name: "添加本地项目" });
  await add.getByRole("textbox", { name: "仓库目录" }).fill(aRepo);
  await add.getByRole("button", { name: "添加并打开" }).click();
  await expect(aPage).toHaveURL(/\/projects\/P-[a-f0-9]{12}$/);
  const a = new URL(aPage.url()).pathname.split("/")[2]!;
  const aSettings = await openProjectSettings(aPage);
  expect(await readModelSettings(request, projectSettingsPath(a))).toEqual(saved);
  const selected = defaultPicker(aSettings);
  await expect(selected).toHaveValue(saved.defaultModelId!);
  await expect(selected).toHaveAccessibleDescription(`${firstModel} · Anthropic`);
  await selected.hover();
  await expect(aSettings.locator(".positioned-tool-hint")).toHaveText(`${firstModel} · Anthropic`);
  await expect(selected).not.toHaveAttribute("title");
  await aSettings.getByText(new URL(service.endpoint).host, { exact: true }).hover();
  await expect(aSettings.locator(".positioned-tool-hint")).toHaveText(saved.models[0]!.baseUrl);
  for (const role of roleNames) await expect(rolePicker(aSettings, role)).toHaveValue("");
  await aSettings.getByRole("button", { name: "项目设置", exact: true }).click();
  await expect(aSettings.getByText(/当前项目还没有用量记录/)).toBeVisible();
  await aPage.keyboard.press("Escape");
  await aPage.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  const messagePosts: string[] = [];
  aPage.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (req.method() === "POST" && /\/sessions\/[^/]+\/messages$/.test(path)) messagePosts.push(path);
  });
  await aPage.getByRole("textbox", { name: "输入消息", exact: true }).fill("Check the inherited model and its project usage");
  await aPage.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(aPage.locator(".messages").getByText("OK", { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const response = await request.get(projectPath(a) + usagePath);
    expect(response.status()).toBe(200);
    return (await response.json() as ProjectModelUsage).total;
  }).toBe(4); // One input and one output token for each of chat and automatic title generation.
  expect(messagePosts).toHaveLength(1);
  expect(service.calls).toHaveLength(2);
  expect(service.calls[0]!.body.messages).toMatchObject([{ role: "user", content: [{ type: "text", text: "Check the inherited model and its project usage" }] }]);
  expect(service.calls[1]!.body).toMatchObject({ max_tokens: 80, messages: [{ role: "user", content: [{ type: "text", text: "User:\nCheck the inherited model and its project usage" }] }], system: [{ text: expect.stringMatching(/^Name the conversation/) }] });
  await openProjectSettings(aPage);
  await aSettings.getByRole("button", { name: "项目设置", exact: true }).click();
  await expect(aSettings.getByRole("list", { name: "各模型用量" })).toContainText(firstModel);
  await aSettings.getByRole("button", { name: "全局设置", exact: true }).click();
  await modelEntry(aSettings, firstModel).click();
  await expect(keyInput(aSettings)).toHaveValue("");
  await expect(keyInput(aSettings)).toHaveAttribute("placeholder", "已保存，留空保留原 Key");
  const edited = "edited-in-project";
  await modelId(aSettings).fill(edited);
  await aSettings.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(modelEntry(aSettings, edited)).toBeVisible();
  await expect(aPage.locator(".settings-toast")).toBeEmpty();

  // The initial home document explicitly re-reads the project edit on reopening.
  const reread = modelRead(page);
  await gear(page).click();
  expect((await (await reread).json() as ModelSettings).models[0]?.modelId).toBe(edited);
  await expect(modelEntry(dialog, edited)).toBeVisible();
  await dialog.getByRole("button", { name: "添加模型", exact: true }).click();
  await fill(dialog, `${service.endpoint}/v1`, secondModel, otherKey, "openai");
  await dialog.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(modelEntry(dialog, secondModel)).toBeVisible();
  const nextDefault = (await readModelSettings(request)).models.find(model => model.modelId === secondModel)!.id;
  await rolePicker(dialog, "Worker").selectOption(saved.defaultModelId!);
  await expect(dialog.getByText("单独指定", { exact: true })).toBeVisible();
  await defaultPicker(dialog).selectOption(nextDefault);
  await expect(defaultPicker(dialog)).toHaveValue(nextDefault);
  await expect(defaultPicker(dialog)).toBeEnabled();
  await expect(rolePicker(dialog, "Worker")).toHaveValue(saved.defaultModelId!);
  await expect(rolePicker(dialog, "Main")).toHaveValue("");
  await expect(rolePicker(dialog, "TaskLead")).toHaveValue("");
  await expect(page.locator(".settings-toast")).toBeEmpty();
  await expect(dialog.getByRole("tab")).toHaveText(["模型", "Skills", "MCP", "外观", "通知", "语言", "服务日志", "关于"]);
  await page.screenshot({ path: info.outputPath("04-model-library-zh.png"), animations: "disabled" });

  const shared = await readModelSettings(request);
  expect(shared.roles.worker).toBe(saved.defaultModelId);
  expect(shared.defaultModelId).toBe(nextDefault);
  expect(shared.effective.main.model).toBe(`openai/${secondModel}`);
  expect(shared.effective.taskLead.model).toBe(`openai/${secondModel}`);
  expect(shared.effective.worker.model).toBe(`anthropic/${edited}`);
  expect(await readModelSettings(request, projectSettingsPath(a))).toEqual(shared);
  await aPage.keyboard.press("Escape");
  await openProjectSettings(aPage);
  await expect(defaultPicker(aSettings)).toHaveValue(nextDefault);
  await aSettings.getByRole("button", { name: "项目设置", exact: true }).click();
  await expect(aSettings.getByRole("list", { name: "各模型用量" })).toContainText(firstModel);
  const bRepo = await createRepo(service.root, "beta");
  const registration = await request.post("/api/projects", { data: { path: bRepo } });
  expect(registration.status()).toBe(201);
  const b = (await registration.json() as ProjectSummary).id;
  await aPage.goto(`/projects/${b}`);
  const bSettings = await openProjectSettings(aPage);
  expect(await readModelSettings(request, projectSettingsPath(b))).toEqual(shared);
  await expect(defaultPicker(bSettings)).toHaveValue(nextDefault);
  await expect(rolePicker(bSettings, "Worker")).toHaveValue(saved.defaultModelId!);
  await bSettings.getByRole("button", { name: "项目设置", exact: true }).click();
  await expect(bSettings.getByText(/当前项目还没有用量记录/)).toBeVisible();
  await bSettings.getByRole("button", { name: "全局设置", exact: true }).click();
  await rolePicker(bSettings, "Worker").selectOption("");
  await expect(bSettings.getByText("单独指定", { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "关闭设置", exact: true }).click();
  await gear(page).click();
  await expect(defaultPicker(dialog)).toHaveValue(nextDefault);
  await expect(rolePicker(dialog, "Worker")).toHaveValue("");
  expect(service.starts).toEqual([a, b]);
  expect(messagePosts).toHaveLength(1);
  expect(service.calls).toHaveLength(2);
  for (const { path, key } of service.calls) expect({ path, key }).toEqual({ path: expect.stringMatching(/^\/v1\/messages/), key: apiKey });
  await expectNoStoredKeys(page);
  await expectNoStoredKeys(aPage);
});

test("a conflicting first save keeps the draft until explicitly discarded and preserves the valid configuration", async ({ page, request, service }) => {
  await openHome(page);
  const dialog = await firstRunModel(page);
  await fill(dialog, service.endpoint, "stale-draft", otherKey);
  const concurrent = await request.post(savePath, { data: {
    protocol: "anthropic", modelId: firstModel, baseUrl: service.endpoint, apiKey, expectedRevision: 0,
  } });
  expect(concurrent.ok()).toBe(true);
  const committed = await readModelSettings(request);
  const conflict = page.waitForResponse(response => new URL(response.url()).pathname === savePath && response.status() === 409);
  await saveDefault(dialog).click();
  expect(await (await conflict).text()).not.toContain(otherKey);
  await expect(dialog.getByRole("alert")).toContainText("模型配置已更新");
  await expect(modelId(dialog)).toHaveValue("stale-draft");
  await expect(keyInput(dialog)).toHaveValue(otherKey);
  await expect(saveDefault(dialog)).toBeDisabled();
  expect(await readModelSettings(request)).toEqual(committed);
  await expectNoStoredKeys(page);

  await dialog.getByRole("button", { name: "放弃草稿并重新读取", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await modelEntry(dialog, firstModel).click();
  await expect(keyInput(dialog)).toHaveValue("");
  await testConnection(dialog).click();
  await expect(dialog.getByText("连接测试成功", { exact: true })).toBeVisible();
  expect(service.calls.map(call => call.key)).toEqual([apiKey]);
  expect(await readModelSettings(request)).toEqual(committed);
  expect(service.starts).toEqual([]);
});

for (const [locale, title, category, heading, save, skip, connectLabel, library, worker] of [
  ["zh-CN", "全局设置", "模型", "连接第一个模型", "保存为默认模型", "稍后设置", "连接模型", "模型库", "Worker 模型"],
  ["en", "Global settings", "Models", "Connect your first model", "Save as default model", "Set up later", "Connect model", "Model library", "Worker model"],
] as const) {
  test(`360px setup and management remain usable in ${locale}`, async ({ page, request, service }, info) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.addInitScript(locale => localStorage.setItem("pidone.language", locale), locale);
    await page.goto("/");
    const dialog = homeDialog(page, locale === "en" ? "Welcome to PiDone" : "欢迎使用 PiDone");
    await expect(dialog.getByRole("heading", { name: locale === "en" ? "Load global Skills" : "加载全局 Skills" })).toBeVisible();
    await dialog.getByRole("button", { name: connectLabel, exact: true }).click();
    await expect(dialog.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    const saveButton = dialog.getByRole("button", { name: save, exact: true });
    await saveButton.scrollIntoViewIfNeeded();
    await expect(saveButton).toBeInViewport({ ratio: 0.99 });
    const expectNoHorizontalOverflow = async (target = dialog) => {
      await expect.poll(() => target.evaluate(element => ({
        page: document.documentElement.scrollWidth - innerWidth,
        dialog: element.scrollWidth - element.clientWidth,
        body: (element.querySelector(".first-run-body, [role=tabpanel]") as HTMLElement).scrollWidth - (element.querySelector(".first-run-body, [role=tabpanel]") as HTMLElement).clientWidth,
      }))).toEqual({ page: 0, dialog: 0, body: 0 });
    };
    await expectNoHorizontalOverflow();
    await page.screenshot({ path: info.outputPath(`05-first-setup-${locale}-360.png`), animations: "disabled" });
    await dialog.getByRole("button", { name: skip, exact: true }).click();
    await dialog.getByRole("button", { name: skip, exact: true }).click();
    await expect(page.getByRole("button", { name: connectLabel, exact: true })).toBeVisible();
    const seed = await request.post(savePath, { data: {
      protocol: "anthropic", modelId: "long-fixture-model-name-".repeat(4), baseUrl: service.endpoint, apiKey, expectedRevision: 0,
    } });
    expect(seed.ok()).toBe(true);
    await gear(page, title).press("Space");
    const settingsDialog = homeDialog(page, title);
    await expect(settingsDialog.getByRole("heading", { name: library, exact: true })).toBeVisible();
    await expect(settingsDialog.getByRole("combobox", { name: worker, exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(settingsDialog);
    await page.screenshot({ path: info.outputPath(`06-model-library-${locale}-360.png`), animations: "disabled" });
    await page.keyboard.press("Escape");
    await expect(gear(page, title)).toBeFocused();
    await expect(page.getByRole("button", { name: connectLabel, exact: true })).toHaveCount(0);
  });
}

test("edits only the shared window and compaction policy without activating any project", async ({ page, request, service }, info) => {
  await openHome(page);
  const first = await firstRunModel(page);
  await fill(first, service.endpoint);
  await saveDefault(first).click();
  await finishFirstRun(first);
  const dialog = homeDialog(page);
  await gear(page).click();
  const edit = dialog.getByRole("button", { name: "编辑上下文设置" });
  await edit.click();
  const window = dialog.getByRole("combobox", { name: "默认上下文窗口" });
  const percent = dialog.getByRole("combobox", { name: "压缩触发比例" });
  const toggle = dialog.getByRole("switch", { name: "自动压缩上下文" });
  const save = dialog.getByRole("button", { name: "保存上下文设置" });
  expect(await window.locator("option").allTextContents()).toEqual(["128K", "256K", "512K", "1M", "自定义"]);
  expect(await percent.locator("option").allTextContents()).toEqual(["80%", "90%", "自定义"]);
  await expect(window).toHaveValue("256000");
  await expect(percent).toHaveValue("80");
  await expect(toggle).toBeChecked();
  const preview = dialog.locator(".context-preview");
  await expect(preview.getByText(/预计在 204.8K/)).toBeVisible();
  await expect(preview.locator(".sr-only")).toHaveText("预计在 204,800 tokens 时压缩");
  await preview.hover();
  await expect(dialog.locator(".positioned-tool-hint")).toHaveText("204,800 tokens");
  await expect(preview).not.toHaveAttribute("title");
  await window.selectOption("custom");
  await dialog.getByLabel("自定义窗口（tokens）").fill("350000");
  await percent.selectOption("custom");
  const custom = dialog.getByLabel("自定义比例（%）");
  await custom.fill("100");
  await expect(save).toBeDisabled();
  await expect(dialog.getByRole("alert")).toContainText("1 至 99");
  await custom.fill("85");
  await expect(dialog.getByText(/预计在 297.5K/)).toBeVisible();
  await toggle.click();
  await expect(percent).toHaveCount(0);
  await expect(dialog.locator(".context-preview")).toHaveCount(0);
  await save.click();
  await expect(edit).toBeFocused();
  expect((await readModelSettings(request)).context).toEqual({ defaultWindow: 350000, thresholdPercent: 85, autoCompact: false });
  await edit.click();
  await toggle.click();
  await expect(custom).toHaveValue("85");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog.getByText(/自动压缩已关闭/)).toBeVisible();
  await page.setViewportSize({ width: 360, height: 720 });
  await edit.click();
  await toggle.click();
  await percent.selectOption("90");
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport();
  await page.screenshot({ path: info.outputPath("context-360.png"), animations: "disabled" });
  const revision = (await readModelSettings(request)).revision;
  expect((await request.post(settingsPath, { data: { expectedRevision: revision, context: { defaultWindow: 512000 } } })).ok()).toBeTruthy();
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("配置已更新");
  await expect(percent).toHaveValue("90");
  await dialog.getByRole("button", { name: "放弃草稿并重新读取" }).click();
  await expect(dialog.getByText(/默认上下文窗口 512K/)).toBeVisible();
  expect(service.starts).toEqual([]);
  expect(service.calls).toEqual([]);
});


test("assignment conflict reread returns focus to the selector unless the user has moved on", async ({ page, request, service }) => {
  for (const model of [firstModel, secondModel]) {
    const { revision } = await readModelSettings(request);
    expect((await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint, modelId: model, apiKey, expectedRevision: revision } })).ok()).toBe(true);
  }
  await openHome(page);
  await gear(page).click();
  const dialog = homeDialog(page);
  const worker = rolePicker(dialog, "Worker");
  const retry = dialog.getByRole("button", { name: "重新读取", exact: true });
  const { models } = await readModelSettings(request);
  const conflictAssignment = async (defaultWindow: number) => {
    const { revision } = await readModelSettings(request);
    expect((await request.post(settingsPath, { data: { expectedRevision: revision, context: { defaultWindow } } })).ok()).toBe(true);
    const conflict = page.waitForResponse(response => new URL(response.url()).pathname === settingsPath && response.status() === 409);
    await worker.selectOption(models[1]!.id);
    await conflict;
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(worker).toHaveValue("");
    await expect(retry).toHaveAttribute("data-tooltip", "重新读取");
    await expect(retry).toHaveText("");
  };

  await conflictAssignment(512000);
  await page.route(`**${settingsPath}`, route => route.fulfill({ status: 503, json: { code: "MODEL_SETTINGS_UNAVAILABLE" } }), { times: 1 });
  await retry.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("读取失败");
  await expect(retry).toHaveCount(1);
  await expect(retry).toBeFocused();
  await retry.press("Enter");
  await expect(retry).toHaveCount(0);
  await expect(worker).toBeFocused();

  await conflictAssignment(1024000);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${settingsPath}`, async route => { await gate; await route.continue(); }, { times: 1 });
  const language = dialog.getByRole("tab", { name: "语言" });
  const english = homeDialog(page, "Global settings");
  const received = modelRead(page);
  try {
    await retry.click();
    await expect(retry).toHaveAttribute("aria-busy", "true");
    await language.click();
    const preference = dialog.getByRole("combobox", { name: "语言" });
    await preference.selectOption("en");
    await english.getByRole("combobox", { name: "Language" }).focus();
  } finally { release(); }
  await received;
  // The re-read resolves the old conflict, not the new category, value or focus.
  await expect(english.locator(".model-settings-assignment .model-settings-error")).toHaveCount(0);
  await expect(english.getByRole("combobox", { name: "Language" })).toBeFocused();
  await expect(english.getByRole("combobox", { name: "Language" })).toHaveValue("en");
  await expect(english.getByRole("tab", { name: "Language" })).toHaveAttribute("aria-selected", "true");
  await english.getByRole("tab", { name: "Models", exact: true }).click();
  await english.getByRole("combobox", { name: /Worker/ }).selectOption(models[1]!.id);
  await expect.poll(async () => (await readModelSettings(request)).roles.worker).toBe(models[1]!.id);
  await expect(page.locator(".settings-toast")).toBeEmpty();
  expect(service.calls).toEqual([]);
});

test("delete dialog protects assignments, cancels by keyboard, and deletes only confirmed connection", async ({ page, request, service }, info) => {
  let response = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint, modelId: firstModel, apiKey, expectedRevision: 0, assignTo: "default" } });
  expect(response.ok()).toBeTruthy();
  let data = await response.json() as ModelSettings;
  response = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint + "/other", modelId: firstModel, apiKey, expectedRevision: data.revision } });
  expect(response.ok()).toBeTruthy(); data = await response.json() as ModelSettings;
  await openHome(page); await gear(page).click();
  const dialog = homeDialog(page);
  const first = dialog.getByRole("button", { name: `删除 ${firstModel}（${service.endpoint}）` });
  const second = dialog.getByRole("button", { name: `删除 ${firstModel}（${service.endpoint}/other）` });
  await first.click(); await expect(dialog.locator("[data-confirm=model]")).toContainText("默认模型");
  await page.keyboard.press("Escape"); await expect(first).toBeFocused();
  await second.click(); await expect(dialog.locator("[data-confirm=model]")).toContainText(service.endpoint + "/other");
  await page.screenshot({ path: info.outputPath("delete-confirm-zh-desktop.png") });
  await page.keyboard.press("Escape"); await expect(second).toBeFocused();
  await second.click();
  await page.mouse.click(2, 2);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-confirm=model]")).toHaveCount(0);
  await second.click(); await dialog.getByRole("button", { name: "确认删除" }).click();
  await expect(second).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: `编辑 ${firstModel}（${service.endpoint}）` })).toBeFocused();
  await expect(page.locator(".settings-toast")).toContainText("已删除");
  expect((await readModelSettings(request)).models.map(model => model.id)).toEqual([data.models[0]!.id]);
});

for (const locale of ["zh", "en"] as const) for (const width of [1280, 360]) {
  test(`delete evidence ${locale} ${width}`, async ({ browser, request, service }, info) => {
    const model = "long-model-name-".repeat(4);
    const address = service.endpoint + "/long-address-to-review/complete";
    let response = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint, modelId: firstModel, apiKey, expectedRevision: 0 } });
    expect(response.ok()).toBeTruthy();
    const initial = await response.json() as ModelSettings;
    response = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: address, modelId: model, apiKey, expectedRevision: initial.revision } });
    expect(response.ok()).toBeTruthy();
    const context = await browser.newContext({ viewport: { width, height: 780 }, hasTouch: width === 360, isMobile: width === 360 });
    try {
      await context.addInitScript(language => localStorage.setItem("pidone.language", language), locale === "en" ? "en" : "zh-CN");
      const page = await context.newPage(); await page.goto(service.url);
      const title = locale === "en" ? "Global settings" : "全局设置";
      await gear(page, title).click(); const dialog = homeDialog(page, title);
      const trigger = dialog.getByRole("button", { name: locale === "en" ? `Delete ${model} (${address})` : `删除 ${model}（${address}）` });
      if (width === 360) await trigger.tap(); else await trigger.click();
      const panel = dialog.locator("[data-confirm=model]");
      await expect(panel).toContainText(model); await expect(panel).toContainText(address);
      const box = await panel.boundingBox(); expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(`delete-confirm-${locale}-${width === 360 ? "360" : "desktop"}.png`), animations: "disabled" });
      if (width === 360) {
        await page.locator("body").tap({ position: { x: 2, y: 2 }, force: true });
        await expect(panel).toHaveCount(0);
        await trigger.tap();
        await expect(panel).toBeVisible();
      }
      await panel.getByRole("button", { name: locale === "en" ? "Cancel deletion" : "取消删除" }).click();
      await expect(panel).toHaveCount(0); await expect(trigger).toBeFocused();
      expect((await readModelSettings(request)).models).toHaveLength(2);
    } finally { await context.close(); }
  });
}

test("delete conflict reload and duplicate prevention evidence", async ({ page, request, service }) => {
  let response = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint, modelId: firstModel, apiKey, expectedRevision: 0 } });
  let settings = await response.json() as ModelSettings;
  response = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint + "/other", modelId: secondModel, apiKey, expectedRevision: settings.revision } });
  settings = await response.json() as ModelSettings;
  await openHome(page); await gear(page).click(); const dialog = homeDialog(page);
  const trigger = dialog.getByRole("button", { name: `删除 ${secondModel}（${service.endpoint}/other）` });
  await trigger.click();
  response = await request.post(settingsPath, { data: { expectedRevision: settings.revision, context: { defaultWindow: 512000 } } });
  expect(response.ok()).toBeTruthy();
  let posts = 0;
  page.on("request", req => { if (new URL(req.url()).pathname === "/api/models/delete" && req.method() === "POST") posts++; });
  await dialog.getByRole("button", { name: "确认删除" }).click();
  await expect(dialog.locator("[data-confirm=model] [role=alert]")).toBeVisible();
  await expect(page.locator(".settings-toast")).toBeEmpty();
  await page.route(`**${settingsPath}`, route => route.fulfill({ status: 503, json: { code: "MODEL_SETTINGS_UNAVAILABLE" } }), { times: 1 });
  await dialog.getByRole("button", { name: "重新读取后再次核对" }).click();
  await expect(dialog.locator("[data-confirm=model] [role=alert]")).toContainText("无法读取");
  await dialog.getByRole("button", { name: "重新读取后再次核对" }).click();
  await expect(dialog.locator("[data-confirm=model]")).toHaveCount(0);
  expect(posts).toBe(1);
  await trigger.click();
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void; const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route("**/api/models/delete", async route => { started(); await gate; await route.continue(); }, { times: 1 });
  try {
    await dialog.getByRole("button", { name: "确认删除" }).click(); await pending;
    const confirm = dialog.getByRole("button", { name: "确认删除" });
    await expect(confirm).toBeDisabled();
    await expect(confirm).toBeFocused();
    await expect(confirm).toHaveAttribute("aria-busy", "true");
    await page.keyboard.press("Enter");
    expect(posts).toBe(2);
  } finally { release(); }
  await expect(trigger).toHaveCount(0);
  await expect(page.locator(".settings-toast")).toContainText("已删除");
  expect(posts).toBe(2);
});

test("delete protections and global receipts do not shift settings", async ({ page, request, service }) => {
  let response = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint, modelId: firstModel, apiKey, expectedRevision: 0 } });
  let settings = await response.json() as ModelSettings;
  response = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint + "/other", modelId: secondModel, apiKey, expectedRevision: settings.revision } });
  settings = await response.json() as ModelSettings;
  await openHome(page); await gear(page).click(); const dialog = homeDialog(page);
  const first = dialog.getByRole("button", { name: `删除 ${firstModel}（${service.endpoint}）` });
  for (const role of roleNames) { await rolePicker(dialog, role).selectOption(settings.models[0]!.id); await expect(rolePicker(dialog, role)).toBeEnabled(); }
  await first.click(); const panel = dialog.locator("[data-confirm=model]");
  for (const name of ["默认模型", ...roleNames]) await expect(panel).toContainText(name);
  await panel.getByRole("button", { name: "前往调整分配" }).click(); await expect(defaultPicker(dialog)).toBeFocused();
  for (const role of roleNames) { await rolePicker(dialog, role).selectOption(""); await expect(rolePicker(dialog, role)).toBeEnabled(); }
  await defaultPicker(dialog).selectOption(settings.models[1]!.id);
  await expect(defaultPicker(dialog)).toBeEnabled();
  expect((await readModelSettings(request)).models).toHaveLength(2);
  await first.click();
  await expect(panel.getByRole("button", { name: "确认删除" })).toBeEnabled();
  await panel.getByRole("button", { name: "取消删除" }).click();
  expect((await readModelSettings(request)).models).toHaveLength(2);
  const rectangles = async () => Promise.all([dialog, dialog.locator(".model-settings-heading"), dialog.locator(".model-settings-add"), dialog.locator(".model-settings-assignment")].map(item => item.boundingBox()));
  const before = await rectangles();
  const second = dialog.getByRole("button", { name: `删除 ${secondModel}（${service.endpoint}/other）` });
  await first.click(); await dialog.getByRole("button", { name: "确认删除" }).click();
  await expect(first).toHaveCount(0);
  await expect(page.locator(".settings-toast")).toContainText("已删除");
  await expect(modelEntry(dialog, secondModel)).toBeFocused();
  expect(await rectangles()).toEqual(before);
  await second.click(); await expect(panel).toContainText("最后一条");
  await panel.getByRole("button", { name: "添加替代模型" }).click();
  await expect(modelId(dialog)).toBeVisible();
});

test("confirms a Key-only save once, without moving the library or focus", async ({ page, request, service }, info) => {
  const seeded = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint, modelId: firstModel, apiKey, expectedRevision: 0 } });
  expect(seeded.ok()).toBeTruthy();
  const baseline = await seeded.json() as ModelSettings;
  await openHome(page); await gear(page).click();
  const dialog = homeDialog(page), entry = modelEntry(dialog, firstModel);
  await expect(entry).toBeVisible();
  const rectangles = () => Promise.all([dialog, dialog.locator(".model-settings-heading"), dialog.locator(".model-settings-add"), dialog.locator(".model-settings-assignment"), entry].map(item => item.boundingBox()));
  const before = await rectangles();
  await entry.press("Enter");
  await expect(keyInput(dialog)).toBeEmpty();
  await keyInput(dialog).fill(otherKey);
  const save = dialog.getByRole("button", { name: "保存模型", exact: true });
  let writes = 0;
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void; const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route(`**${savePath}`, async route => { writes++; started(); await gate; await route.continue(); });
  const toast = page.locator(".settings-toast"), status = dialog.getByRole("status").filter({ hasText: `已保存 ${firstModel} 的 API Key` });
  try {
    await save.press("Enter"); await pending;
    const busy = dialog.getByRole("button", { name: "保存中…", exact: true });
    await expect(busy).toBeFocused();
    await expect(busy).toBeDisabled();
    const close = dialog.locator('.dialog-close');
    await expect(close).toBeDisabled();
    await close.hover();
    await page.waitForTimeout(500);
    await expect(dialog.locator('.positioned-tool-hint')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(toast).toBeEmpty();
    expect((await readModelSettings(request)).revision).toBe(baseline.revision);
  } finally { release(); }
  await expect(status).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: `已保存 ${firstModel} 的 API Key` })).toHaveCount(1);
  await expect(toast).toHaveText(`已保存 ${firstModel} 的 API Key`);
  const box = (await toast.boundingBox())!, bounds = (await dialog.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - page.viewportSize()!.width / 2)).toBeLessThan(2);
  expect(box.y).toBeGreaterThanOrEqual(bounds.y + bounds.height);
  await expect(entry).toBeFocused();
  expect(await rectangles()).toEqual(before);
  const changed = await readModelSettings(request);
  expect(changed.revision).toBe(baseline.revision + 1);
  expect(changed.models).toMatchObject(baseline.models);
  expect(changed.roles).toEqual(baseline.roles);
  expect(changed.defaultModelId).toBe(baseline.defaultModelId);
  expect(writes).toBe(1);
  expect(service.calls).toEqual([]);
  await page.screenshot({ path: info.outputPath("key-only-save-feedback.png"), animations: "disabled" });
  await expect(toast).toBeEmpty({ timeout: 5000 });
  await expect(status).toHaveCount(0);
  expect(await rectangles()).toEqual(before);
  await entry.click(); await expect(keyInput(dialog)).toBeEmpty();
  await expectNoStoredKeys(page);
});

test("delete in project is reflected at home", async ({ page, context, request, service }) => {
  let response = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint, modelId: firstModel, apiKey, expectedRevision: 0 } });
  const initial = await response.json() as ModelSettings;
  response = await request.post(savePath, { data: { protocol: "anthropic", baseUrl: service.endpoint + "/other", modelId: secondModel, apiKey, expectedRevision: initial.revision } });
  expect(response.ok()).toBeTruthy();
  const repo = await createRepo(service.root, "delete-project");
  const registration = await request.post("/api/projects", { data: { path: repo } }); expect(registration.status()).toBe(201);
  const id = (await registration.json() as ProjectSummary).id;
  await openHome(page); const project = await context.newPage(); await project.goto(`/projects/${id}`);
  const dialog = await openProjectSettings(project);
  await dialog.getByRole("button", { name: `删除 ${secondModel}（${service.endpoint}/other）` }).click();
  await dialog.getByRole("button", { name: "确认删除" }).click();
  await expect(modelEntry(dialog, secondModel)).toHaveCount(0);
  await expect(project.locator(".settings-toast")).toContainText("已删除");
  await gear(page).click(); await expect(modelEntry(homeDialog(page), secondModel)).toHaveCount(0);
  expect(await readModelSettings(request, projectSettingsPath(id))).toEqual(await readModelSettings(request));
});
