import { expect, test as base, type Locator } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const program = realpathSync.native(process.execPath);
const fixture = fileURLToPath(new URL("../fixtures/mcp-native/server.mjs", import.meta.url));
const ledger = (path: string): { event: string; cwd?: string; known?: boolean }[] => existsSync(path) ?
  readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
const methods = (path: string) => ledger(path).map(entry => entry.event);
const handshake = ["start", "initialize", "notifications/initialized", "tools/list"];
const test = base.extend<{ service: { url: string; root: string; data: string; starts: string[] } }>({
  service: async ({}, use) => {
    const { buildServer } = await import("../../src/server/app.js");
    const { serviceConfig } = await import("../../src/server/config.js");
    const { prepareServiceRoot, ProjectRegistry } = await import("../../src/server/project-registry.js");
    const { ProjectRuntimeManager } = await import("../../src/server/project-runtime.js");
    const { Runtime } = await import("../../src/server/runtime.js");
    const { freePort } = await import("../../src/server/preview.js");
    const { tempDir } = await import("../helpers.js");
    const root = await tempDir(), data = join(root, "data"), pi = join(root, "pi"), starts: string[] = [];
    let registry: InstanceType<typeof ProjectRegistry> | undefined, app: Awaited<ReturnType<typeof buildServer>> | undefined;
    try {
      await mkdir(pi);
      const config = prepareServiceRoot(serviceConfig(await freePort(), data, pi));
      registry = new ProjectRegistry(config);
      const manager = new ProjectRuntimeManager(config, registry, (cfg, store) => {
        starts.push(cfg.projectId!);
        return new Runtime(cfg, store);
      });
      app = await buildServer(config, manager, { logger: false });
      await use({ url: await app.listen({ host: config.host, port: config.port }), root, data, starts });
    } finally {
      try { await app?.close(); }
      finally { registry?.close(); await rm(root, { recursive: true, force: true }); }
    }
  },
  baseURL: async ({ service }, use) => use(service.url),
});

const button = (parent: Locator, name: string) => parent.getByRole("button", { name, exact: true });
const noHorizontalOverflow = async (pane: Locator) => {
  await expect.poll(() => pane.evaluate(el => [el, ...el.querySelectorAll(".mcp-toolbar, .mcp-detail-scroll, .mcp-list, .mcp-dialog-content")]
    .filter(node => node.clientWidth > 0).every(node => node.scrollWidth <= node.clientWidth + 1) && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
};

for (const locale of ["en-US", "zh-CN"] as const) for (const width of [360, 1280]) {
  test.describe(`${locale} at ${width}px`, () => {
    test.use({ locale, viewport: { width, height: 720 } });
    test("keeps filters, scroll, focus and form input through keyboard navigation", async ({ page, request, service }, info) => {
      const en = locale === "en-US", narrow = width === 360;
      const n = en ? {
        settings: "Global settings", models: "Models", welcome: "Welcome to PiDone", later: "Set up later", add: "Add server", import: "Import JSON", submitImport: "Import servers",
        source: "mcpServers JSON", untested: "Not tested", search: "Search servers or tools", filter: "Filter by test status", list: "MCP servers",
        back: "Back to server list", details: "Server details", edit: "Edit server", name: "Name", args: "Arguments (JSON string array)", save: "Save server",
        invalid: "Arguments must be a JSON array of strings.", test: "Test connection", confirm: "Confirm and test",
      } : {
        settings: "全局设置", models: "模型", welcome: "欢迎使用 PiDone", later: "稍后设置", add: "添加服务器", import: "导入 JSON", submitImport: "导入服务器",
        source: "mcpServers JSON", untested: "未测试", search: "搜索服务器或工具", filter: "筛选测试状态", list: "MCP 服务器",
        back: "返回服务器列表", details: "服务器详情", edit: "编辑服务器", name: "名称", args: "参数（JSON 字符串数组）", save: "保存服务器",
        invalid: "参数必须是 JSON 字符串数组。", test: "测试连接", confirm: "确认并测试",
      };
      const record = join(service.root, "mobile.jsonl");
      const longName = `group-08-${"long-name-".repeat(5)}`;
      const rows = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i === 8 ? longName : `group-${i.toString().padStart(2, "0")}`, {
        command: program, args: [fixture, "stdio", record, "long-argument-".repeat(35)],
      }]));
      await page.goto("/");
      await button(page.getByRole("dialog", { name: n.welcome }), n.later).click();
      const gear = page.getByRole("button", { name: n.settings, exact: true });
      await expect(gear).toBeFocused();
      await page.keyboard.press("Enter");
      const settings = page.getByRole("dialog", { name: n.settings, exact: true });
      await settings.getByRole("tab", { name: n.models, exact: true }).focus();
      const nextTab = narrow ? "ArrowRight" : "ArrowDown";
      await page.keyboard.press(nextTab);
      await expect(settings.getByRole("tab", { name: "Skills" })).toBeFocused();
      await page.keyboard.press(nextTab);
      await expect(settings.getByRole("tab", { name: "MCP", exact: true })).toBeFocused();
      const pane = settings.getByRole("tabpanel", { name: "MCP", exact: true });
      const add = button(pane, n.add), importButton = button(pane, n.import);
      await expect(add).toBeVisible();
      await add.hover();
      const hint = () => add.evaluate(el => getComputedStyle(el, "::after").content);
      await expect.poll(hint).toBe(JSON.stringify(n.add));
      await expect(add).toHaveText("");
      expect((await add.boundingBox())?.width).toBeGreaterThanOrEqual(narrow ? 40 : 36);
      expect((await add.boundingBox())?.height).toBeGreaterThanOrEqual(narrow ? 40 : 36);
      // The wide layout shows its section title in the shared header.
      await expect(pane.getByRole("heading", { name: "MCP" })).toBeAttached();
      await pane.getByRole("searchbox", { name: n.search }).hover();
      await importButton.focus();
      await page.keyboard.press("Tab");
      await expect(add).toBeFocused();
      await expect.poll(hint).toBe(JSON.stringify(n.add));
      expect(await add.evaluate(el => getComputedStyle(el).outlineStyle)).toBe("solid");
      await page.keyboard.press("Shift+Tab");
      await expect(importButton).toBeFocused();
      await page.keyboard.press("Enter");
      const importer = page.getByRole("dialog", { name: n.import, exact: true });
      const source = importer.getByRole("textbox", { name: n.source });
      await expect(source).toBeFocused();
      await source.fill(JSON.stringify({ mcpServers: rows }));
      await button(importer, n.submitImport).press("Enter");
      await expect(importer).toHaveCount(0);
      await expect(importButton).toBeFocused();
      const search = pane.getByRole("searchbox", { name: n.search }), filter = pane.getByRole("combobox", { name: n.filter });
      await search.fill("group-");
      await filter.selectOption({ label: n.untested });
      const list = pane.getByRole("list", { name: n.list });
      const row = button(list, longName);
      await expect(row).toBeVisible();
      await row.scrollIntoViewIfNeeded();
      const listTop = await list.evaluate(el => el.scrollTop);
      expect(listTop).toBeGreaterThan(0);
      await row.press("Enter");
      const detail = pane.getByRole("region", { name: n.details });
      await expect(detail.getByRole("heading", { name: longName })).toBeVisible();
      const back = button(detail, n.back);
      if (narrow) {
        await expect(back).toBeFocused();
        await expect(list).toBeHidden();
        await noHorizontalOverflow(pane);
        await page.screenshot({ path: info.outputPath("mcp-mobile-detail.png"), animations: "disabled" });
        await page.keyboard.press("Escape");
        await expect(row).toBeFocused();
        await expect(search).toHaveValue("group-");
        await expect(filter).toHaveValue("untested");
        expect(await list.evaluate(el => el.scrollTop)).toBe(listTop);
        await row.click();
      } else {
        await expect(back).toBeHidden();
        await expect(list).toBeVisible();
        const [listBounds, detailBounds] = await Promise.all([list.boundingBox(), detail.boundingBox()]);
        expect(listBounds!.x + listBounds!.width).toBeLessThanOrEqual(detailBounds!.x + 1);
        await expect(row).toBeFocused();
        await noHorizontalOverflow(pane);
        await page.screenshot({ path: info.outputPath("mcp-desktop-detail.png"), animations: "disabled" });
      }
      const edit = button(detail, n.edit);
      await edit.press("Enter");
      const editor = page.getByRole("dialog", { name: new RegExp(longName) });
      await expect(editor.getByRole("textbox", { name: n.name, exact: true })).toBeFocused();
      const args = editor.getByRole("textbox", { name: n.args });
      await args.fill("[oops]");
      await button(editor, n.save).press("Enter");
      await expect(editor.getByRole("alert")).toHaveText(n.invalid);
      await expect(args).toHaveValue("[oops]");
      await noHorizontalOverflow(editor);
      await page.keyboard.press("Escape");
      await expect(edit).toBeFocused();
      await button(detail, n.test).press("Enter");
      const preview = page.getByRole("dialog", { name: new RegExp(longName) });
      await expect(button(preview, n.confirm)).toBeVisible();
      await noHorizontalOverflow(preview);
      expect(existsSync(record)).toBe(false);
      await page.keyboard.press("Escape");
      await expect(preview).toHaveCount(0);
      await expect(button(detail, n.test)).toBeFocused();
      expect(existsSync(record)).toBe(false);
      if (narrow) await button(detail, n.back).click();
      await expect(search).toHaveValue("group-");
      await expect(filter).toHaveValue("untested");
      expect(await list.evaluate(el => el.scrollTop)).toBe(listTop);
      expect(service.starts).toEqual([]);
      expect(await (await request.get("/api/projects")).json()).toEqual([]);
    });
  });
}

test("MCP first read failure does not look empty and can be retried", async ({ page, service }) => {
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void; const pending = new Promise<void>(resolve => { started = resolve; });
  let reads = 0;
  await page.route(`${service.url}/api/mcp`, async route => {
    if (++reads === 1) await route.fulfill({ status: 503, json: { code: "MCP_LIBRARY_UNAVAILABLE" } });
    else { started(); await gate; await route.continue(); }
  });
  await page.goto("/");
  await button(page.getByRole("dialog", { name: "Welcome to PiDone" }), "Set up later").click();
  await page.getByRole("button", { name: "Global settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Global settings", exact: true });
  await settings.getByRole("tab", { name: "MCP", exact: true }).click();
  const panel = settings.getByRole("tabpanel", { name: "MCP" });
  await expect(panel.getByRole("alert")).toContainText("Could not read or save the MCP library");
  await expect(panel.getByText("No servers yet.", { exact: false })).toHaveCount(0);
  await expect(panel.getByText("0 servers")).toHaveCount(0);
  const reload = button(panel, "Reload");
  try {
    await reload.press("Enter"); await pending;
    await expect(reload).toBeDisabled();
    await expect(reload).toBeFocused();
    await page.keyboard.press("Enter");
  } finally { release(); }
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(panel.getByText("No servers yet.", { exact: false })).toBeVisible();
  await expect(panel.getByText("0 servers")).toBeVisible();
  await expect(panel.getByRole("searchbox")).toBeFocused();
  expect(reads).toBe(2);
});

test("keeps filtered MCP state, focus and geometry while applying confirmed writes", async ({ page, request, service }, info) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  const target = { url: "http://127.0.0.1:65530/mcp" };
  const created = await request.post("/api/mcp/import", { data: { source: JSON.stringify({ mcpServers: { "kept-one": target, "kept-two": target } }) } });
  expect(created.ok()).toBe(true);
  const [first, second] = await created.json();
  const enabledPath = (id: string) => `/api/mcp/${id}/enabled`;
  for (const row of [first, second]) expect((await request.post(enabledPath(row.id), { data: { expectedVersion: row.version, enabled: false } })).ok()).toBe(true);
  await page.goto("/");
  await button(page.getByRole("dialog", { name: "Welcome to PiDone" }), "Set up later").click();
  await page.getByRole("button", { name: "Global settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Global settings", exact: true });
  await settings.getByRole("tab", { name: "MCP", exact: true }).click();
  const panel = settings.getByRole("tabpanel", { name: "MCP" });
  const search = panel.getByRole("searchbox"), list = panel.getByRole("list", { name: "MCP servers" });
  const toolbar = panel.locator(".mcp-toolbar"), filter = panel.getByRole("combobox", { name: "Filter by test status" });
  const toast = page.locator(".settings-toast");
  const geometry = () => Promise.all([settings, toolbar, search, list].map(value => value.boundingBox()));
  await search.fill("kept-");
  const before = await geometry();
  const fail = "**" + enabledPath(first.id);
  await page.route(fail, route => route.fulfill({ status: 409, json: { code: "MCP_VERSION_CONFLICT" } }), { times: 1 });
  const power = (label: string) => panel.getByRole("switch", { name: label });
  await button(list, "kept-one").click();
  await power("Enable kept-one").click();
  await expect(panel.getByRole("alert")).toContainText("changed or deleted");
  await expect(power("Enable kept-one")).not.toBeChecked();
  await expect(toast).toBeEmpty();
  await button(list, "kept-two").click();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await button(list, "kept-one").click();
  await button(panel, "Reload").click();
  const enable = power("Enable kept-one");
  await expect(enable).toBeEnabled();
  await expect(enable).toBeFocused();
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void; const pending = new Promise<void>(resolve => { started = resolve; });
  let writes = 0;
  await page.route(fail, async route => { writes++; started(); await gate; await route.continue(); });
  try {
    await enable.press("Enter"); await pending;
    await expect(enable).toBeFocused();
    await expect(enable).toBeDisabled();
    await expect(enable).not.toBeChecked();
    await page.keyboard.press("Enter");
    await expect(toast).toBeEmpty();
    expect(await geometry()).toEqual(before);
    await search.focus();
  } finally { release(); }
  await expect(power("Disable kept-one")).toBeChecked();
  await expect(search).toBeFocused();
  await expect(toast).toBeEmpty();
  expect(await geometry()).toEqual(before);
  expect(writes).toBe(1);

  const importerButton = button(panel, "Import JSON");
  await importerButton.click();
  const importer = page.getByRole("dialog", { name: "Import JSON", exact: true });
  await importer.getByRole("textbox", { name: "mcpServers JSON" }).fill(JSON.stringify({ mcpServers: { "outside-search": target } }));
  await button(importer, "Import servers").press("Enter");
  await expect(importer).toHaveCount(0);
  await expect(importerButton).toBeFocused();
  const message = "Imported 1 server. No server was started.";
  await expect(toast).toHaveText(message);
  await expect(settings.getByRole("status").filter({ hasText: message })).toHaveCount(1);
  await expect(button(list, "outside-search")).toHaveCount(0);
  await expect(search).toHaveValue("kept-");
  expect(await geometry()).toEqual(before);
  await page.screenshot({ path: info.outputPath("mcp-filtered-import-feedback.png"), animations: "disabled" });
  await expect(toast).toBeEmpty({ timeout: 5000 });
  expect(await geometry()).toEqual(before);
  const data = await (await request.get("/api/mcp")).json();
  expect(data).toEqual(expect.arrayContaining([expect.objectContaining({ id: first.id, enabled: true }), expect.objectContaining({ name: "outside-search" })]));

  await filter.selectOption("off");
  await button(list, "kept-two").click();
  await power("Enable kept-two").press("Enter");
  await expect(panel.getByText("No matching servers.")).toBeVisible();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("kept-");
  await expect(filter).toHaveValue("off");
  await expect(toast).toBeEmpty();
  expect(service.starts).toEqual([]);
});

test.describe("English desktop", () => {
  test.use({ locale: "en-US", viewport: { width: 1280, height: 780 } });
  test("tests and maintains shared servers through both real settings entries without a model", async ({ page, request, service }, info) => {
    const good = join(service.root, "good.jsonl"), broken = join(service.root, "broken.jsonl"), slow = join(service.root, "slow.jsonl"), http = join(service.root, "http.jsonl");
    const marker = "fixture-secret-browser-settings";
    const child = spawn(program, [fixture, "http", http], { stdio: ["ignore", "pipe", "ignore"] });
    const exited = once(child, "exit");
    const stdout = createInterface({ input: child.stdout });
    try {
      const url = await Promise.race([once(stdout, "line").then(([line]) => String(line)), exited.then(() => { throw new Error("MCP fixture exited before binding"); })]);
      const stdio = (record: string, startup?: string) => ({ command: program, args: [fixture, "stdio", record],
        env: { ...(startup && { MCP_FIXTURE_STARTUP: startup }), MCP_FIXTURE_SECRET: marker } });
      expect(await (await request.get("/api/projects")).json()).toEqual([]);
      expect(await (await request.get("/api/model-settings")).json()).toMatchObject({ source: "unconfigured" });
      await page.goto("/");
      await button(page.getByRole("dialog", { name: "Welcome to PiDone" }), "Set up later").click();
      await page.getByRole("button", { name: "Global settings", exact: true }).click();
      const home = page.getByRole("dialog", { name: "Global settings", exact: true });
      await expect(home.getByRole("tab")).toHaveText(["Models", "Skills", "MCP", "Appearance", "Notifications", "Language", "Service logs", "About"]);
      await home.getByRole("tab", { name: "Models", exact: true }).focus();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await expect(home.getByRole("tab", { name: "MCP", exact: true })).toBeFocused();
      const panel = home.getByRole("tabpanel", { name: "MCP" });
      await expect(panel.getByText("No servers yet. Add a server or import JSON.")).toBeVisible();
      await button(panel, "Import JSON").click();
      const importer = page.getByRole("dialog", { name: "Import JSON", exact: true });
      await importer.getByRole("textbox", { name: "mcpServers JSON" }).fill(JSON.stringify({ mcpServers: {
        "local-ok": stdio(good), "local-fail": stdio(broken, "fail-init"), "local-slow": stdio(slow, "hang-list"),
      } }));
      await button(importer, "Import servers").click();
      await expect(importer).toHaveCount(0);
      await button(panel, "Add server").click();
      const add = page.getByRole("dialog", { name: "Add server", exact: true });
      await add.getByRole("textbox", { name: "Name", exact: true }).fill("remote-ok");
      await add.getByRole("combobox", { name: "Transport" }).selectOption("http");
      await add.getByRole("textbox", { name: "URL" }).fill(url);
      await add.getByRole("textbox", { name: "Request headers (headers)" }).fill(JSON.stringify({ Authorization: `Bearer ${marker}` }));
      await button(add, "Save server").click();
      await expect(add).toHaveCount(0);
      expect([good, broken, slow].some(existsSync)).toBe(false);
      expect(methods(http)).toEqual(["start"]);

      const select = (pane: Locator, name: string) => button(pane.getByRole("list", { name: "MCP servers" }), name).click();
      const preview = async (pane: Locator, name: string) => {
        await select(pane, name);
        await button(pane, "Test connection").click();
        const dialog = page.getByRole("dialog", { name: `Test connection: ${name}`, exact: true });
        await expect(button(dialog, "Confirm and test")).toBeVisible();
        await expect(dialog).not.toContainText(marker);
        return dialog;
      };
      const local = await preview(panel, "local-ok");
      await expect(local.getByText(program, { exact: true })).toBeVisible();
      await expect(local.getByText(JSON.stringify([fixture, "stdio", good]), { exact: true })).toBeVisible();
      await expect(local.getByText(join(service.data, "mcp", "test-cwd"), { exact: true })).toBeVisible();
      await expect(local.getByText("Continue only if you trust its source and purpose.", { exact: false })).toBeVisible();
      expect(existsSync(good)).toBe(false);
      await button(local, "Confirm and test").click();
      await expect(local.locator('.mcp-feedback[role="status"]')).toHaveText("Test passed. Read 3 tools and closed the connection.");
      await button(local, "View tool list").click();
      const tools = panel.getByRole("list", { name: "3 tools" });
      await expect(tools.getByRole("listitem")).toHaveCount(3);
      await expect(tools).toContainText("fixture_read");
      await tools.getByText("fixture_read", { exact: true }).scrollIntoViewIfNeeded();
      await expect(tools.getByText("fixture_read", { exact: true })).toBeInViewport();
      expect(methods(good)).toEqual([...handshake, "exit"]);
      expect(ledger(good)[0]?.cwd).toBe(join(service.data, "mcp", "test-cwd"));
      await noHorizontalOverflow(panel);
      await page.screenshot({ path: info.outputPath("mcp-home-desktop.png"), animations: "disabled" });

      const failure = await preview(panel, "local-fail");
      expect(existsSync(broken)).toBe(false);
      await button(failure, "Confirm and test").click();
      await expect(failure.getByRole("alert")).toContainText("Test failed: Could not complete the handshake");
      expect(methods(broken)).toEqual(["start", "initialize", "exit"]);
      await button(failure, "Edit server").click();
      const correction = page.getByRole("dialog", { name: "Edit local-fail", exact: true });
      await correction.getByRole("combobox", { name: "Credential handling" }).selectOption("clear");
      await button(correction, "Save server").click();
      await expect(correction).toHaveCount(0);
      await expect(button(panel, "Test connection")).toBeFocused();
      expect(methods(broken)).toEqual(["start", "initialize", "exit"]);
      const corrected = await preview(panel, "local-fail");
      await button(corrected, "Confirm and test").click();
      await expect(corrected.locator('.mcp-feedback[role="status"]')).toContainText("Read 3 tools");
      await button(corrected, "View tool list").click();
      expect(methods(broken)).toEqual(["start", "initialize", "exit", ...handshake, "exit"]);

      const cancel = await preview(panel, "local-slow");
      expect(existsSync(slow)).toBe(false);
      await button(cancel, "Confirm and test").click();
      await expect.poll(() => methods(slow)).toContain("tools/list");
      await button(cancel, "Cancel test").press("Enter");
      await expect(cancel.locator('.mcp-feedback[role="status"]')).toHaveText("Test cancelled and the connection is closed.");
      expect(methods(slow)).toEqual([...handshake, "exit"]);
      await button(cancel, "Done").click();
      await expect(panel.getByRole("region", { name: "Server details" })).toContainText("Test cancelled");
      expect(service.starts).toEqual([]);
      expect(methods(http)).toEqual(["start"]);
      expect(await page.evaluate(() => JSON.stringify({ localStorage, sessionStorage }))).not.toContain(marker);

      const { exec } = await import("../helpers.js");
      const path = join(service.root, "project");
      await mkdir(join(path, "openspec"), { recursive: true });
      await writeFile(join(path, "openspec", "config.yaml"), "schema: spec-driven\n");
      await exec("git", ["init", "--initial-branch=main"], { cwd: path });
      await exec("git", ["add", "."], { cwd: path });
      await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false", "commit", "-m", "fixture"], { cwd: path });
      const project = await request.post("/api/projects", { data: { path } });
      expect(project.status()).toBe(201);
      const { id } = await project.json();
      await page.goto(`/projects/${id}`);
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      const settings = page.getByRole("dialog", { name: "Settings", exact: true });
      await button(settings, "Global settings").click();
      const read = page.waitForResponse(response => new URL(response.url()).pathname === `/api/projects/${id}/mcp` && response.request().method() === "GET");
      await settings.getByRole("tab", { name: "MCP", exact: true }).click();
      const library = await read;
      expect(library.ok()).toBe(true);
      expect(await library.text()).not.toContain(marker);
      const projectPanel = settings.getByRole("tabpanel", { name: "MCP" });
      const search = projectPanel.getByRole("searchbox", { name: "Search servers or tools" });
      await search.fill("fixture_read");
      const shown = projectPanel.getByRole("list", { name: "MCP servers" }).getByRole("button");
      await expect(shown).toHaveCount(2);
      await expect(button(projectPanel, "local-fail")).toBeVisible();
      await expect(button(projectPanel, "local-ok")).toBeVisible();
      await select(projectPanel, "local-ok");
      await expect(projectPanel.getByRole("list", { name: "3 tools" })).toContainText("fixture_read");
      await search.clear();
      const remote = await preview(projectPanel, "remote-ok");
      await expect(remote.getByText(url, { exact: true })).toBeVisible();
      await expect(remote.getByText("Continue only if you trust this destination.", { exact: false })).toBeVisible();
      expect(methods(http)).toEqual(["start"]);
      await page.screenshot({ path: info.outputPath("mcp-project-preview.png"), animations: "disabled" });
      await button(remote, "Confirm and test").click();
      await expect(remote.locator('.mcp-feedback[role="status"]')).toContainText("Read 3 tools");
      await button(remote, "View tool list").click();
      await expect(projectPanel.getByRole("list", { name: "3 tools" })).toContainText("fixture_read");
      expect(methods(http)).toEqual([...handshake, "http-delete"]);
      expect(ledger(http).at(-1)?.known).toBe(true);
      expect(service.starts).toEqual([id]);
      await noHorizontalOverflow(projectPanel);
      await page.screenshot({ path: info.outputPath("mcp-project-tools.png"), animations: "disabled" });
      const power = (name: string) => projectPanel.getByRole("switch", { name, exact: true });
      await power("Disable remote-ok").click();
      await button(page.getByRole("dialog", { name: "Disable remote-ok?" }), "Confirm disabling").click();
      await expect(button(projectPanel, "Test connection")).toBeDisabled();
      await power("Enable remote-ok").click();
      await expect(power("Disable remote-ok")).toBeChecked();
      await button(projectPanel, "Delete server").click();
      const decision = page.getByRole("dialog", { name: "Delete remote-ok?" });
      await expect(button(decision, "Cancel")).toBeFocused();
      await button(decision, "Confirm deletion").click();
      await expect(page.locator(".settings-toast")).toHaveText("Deleted “remote-ok”.");
      await expect(button(projectPanel, "remote-ok")).toHaveCount(0);
      expect(methods(http)).toEqual([...handshake, "http-delete"]);
      await page.goto("/");
      await page.getByRole("button", { name: "Global settings", exact: true }).click();
      await home.getByRole("tab", { name: "MCP", exact: true }).click();
      await expect(button(panel, "local-ok")).toBeVisible();
      await expect(button(panel, "remote-ok")).toHaveCount(0);
    } finally {
      stdout.close();
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
    }
  });
});
