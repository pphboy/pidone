import { expect, test as base, type Page } from "@playwright/test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { anthropicTextResponse } from "../model-http.js";

// Independent production server: HOME, XDG, Pi config and data never touch the
// developer's resources. Only the model provider is a loopback fixture.
const test = base.extend<{ service: { url: string; root: string; endpoint: string; calls: string[]; recover(): Promise<void> } }>({
  service: async ({}, use, info) => {
    const root = await mkdtemp(join(tmpdir(), "pidone-skills-browser-"));
    const home = join(root, "home");
    const calls: string[] = [];
    let child: ChildProcess | undefined;
    const upstream = createServer(async (req, res) => {
      for await (const _ of req) { /* consume SDK request */ }
      calls.push(req.url ?? "");
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(anthropicTextResponse());
    });
    try {
      const empty = info.title.startsWith("empty discovery");
      for (const [baseDir, name] of (empty ? [] : [[".claude", "alpha-kit"], [".codex", "beta-kit"], [".agents", "shared-kit"]])) {
        const dir = join(home, baseDir!, "skills", name!);
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: Browser ${name}.\n---\n\n# ${name}\n`);
      }
      await mkdir(join(root, "pi"));
      await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
      const address = upstream.address();
      if (!address || typeof address === "string") throw new Error("missing provider port");
      const port = await new Promise<number>((resolve, reject) => {
        const server = createNetServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          if (!address || typeof address === "string") return reject(new Error("missing service port"));
          server.close(() => resolve(address.port));
        });
      });
      const script = `
        import { buildServer } from './src/server/app.ts';
        import { serviceConfig } from './src/server/config.ts';
        import { prepareServiceRoot, ProjectRegistry } from './src/server/project-registry.ts';
        import { ProjectRuntimeManager } from './src/server/project-runtime.ts';
        import { Runtime } from './src/server/runtime.ts';
        // Simulated OS permission error, injected below the real discovery service.
        import { promises as fs } from 'node:fs';
        let failScan = process.env.FAIL_SCAN === '1';
        const lstat = fs.lstat.bind(fs);
        fs.lstat = async (path, ...args) => {
          if (failScan && String(path).startsWith(process.env.HOME)) throw Object.assign(new Error('fixture EACCES'), { code: 'EACCES' });
          return lstat(path, ...args);
        };
        const config = prepareServiceRoot(serviceConfig(Number(process.env.SERVICE_PORT), process.env.ROOT + '/app', process.env.ROOT + '/pi'));
        const registry = new ProjectRegistry(config);
        const projects = new ProjectRuntimeManager(config, registry, (cfg, store) => new Runtime(cfg, store));
        const app = await buildServer(config, projects, { logger: false });
        process.send({ url: await app.listen({ port: Number(process.env.SERVICE_PORT), host: '127.0.0.1' }) });
        process.on('message', async message => { if (message === 'recover') { failScan = false; process.send({ recovered: true }); return; } await app.close(); registry.close(); process.exit(0); });`;
      const env: NodeJS.ProcessEnv = { ...process.env, ROOT: root, SERVICE_PORT: String(port), HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"), FAIL_SCAN: info.title.startsWith("simulated OS") ? "1" : "0" };
      delete env.CLAUDE_CONFIG_DIR; delete env.CODEX_HOME;
      child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", script], { env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
      const url = await new Promise<string>((resolve, reject) => {
        child!.once("error", reject);
        child!.once("exit", code => reject(new Error(`fixture exited ${code}`)));
        child!.on("message", (message: { url?: string }) => { if (message.url) resolve(message.url); });
      });
      await use({ url, root, endpoint: `http://127.0.0.1:${address.port}`, calls, recover: async () => { const response = once(child!, "message"); child!.send!("recover"); await response; } });
    } finally {
      if (child && child.exitCode === null) { const stopped = once(child, "exit"); child.send?.("stop"); await stopped; }
      if (upstream.listening) await new Promise<void>(resolve => { upstream.close(() => resolve()); upstream.closeAllConnections(); });
      await rm(root, { recursive: true, force: true });
    }
  },
  baseURL: async ({ service }, use) => use(service.url),
});

const welcome = (page: Page) => page.getByRole("dialog", { name: "欢迎使用 PiDone" });
const row = (page: Page, name: string) => page.locator(".gsl-row").filter({ hasText: name });

test("first run filters and bulk selection preserve choices across sources without model calls", async ({ page, request, service }, info) => {
  await page.goto("/");
  const dialog = welcome(page);
  await expect(dialog.getByRole("heading", { name: "加载全局 Skills" })).toBeVisible();
  await expect(dialog.getByText("发现 3 项")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "加载所选" })).toBeDisabled();
  await dialog.getByRole("button", { name: "查看 alpha-kit 路径" }).click();
  await expect(row(page, "alpha-kit")).toContainText(join(service.root, "home", ".claude", "skills", "alpha-kit"));
  await dialog.getByRole("combobox", { name: "来源" }).selectOption("claude");
  await dialog.getByRole("checkbox", { name: "全选当前结果" }).check();
  await dialog.getByRole("searchbox", { name: "搜索名称或路径" }).fill("no-such-skill");
  await expect(dialog.getByText("没有匹配的 Skills，请调整搜索或来源筛选。")).toBeVisible();
  await dialog.getByRole("combobox", { name: "来源" }).selectOption("codex");
  await dialog.getByRole("searchbox", { name: "搜索名称或路径" }).fill(".codex");
  await row(page, "beta-kit").getByRole("checkbox").check();
  await expect(dialog.getByText("已选 2 项")).toBeVisible();
  await page.screenshot({ path: info.outputPath("first-run-filter.png") });
  const modelBefore = await (await request.get("/api/model-settings")).json();
  await dialog.getByRole("button", { name: "连接模型", exact: true }).click();
  await dialog.getByRole("textbox", { name: "API 地址" }).fill(service.endpoint);
  await dialog.getByLabel("API Key", { exact: true }).fill("unsaved-fixture-key");
  await dialog.getByRole("textbox", { name: "模型 ID" }).fill("unsaved-model");
  await dialog.getByRole("button", { name: "全局 Skills", exact: true }).click();
  await expect(dialog.getByText("已选 2 项")).toBeVisible();
  await dialog.getByRole("button", { name: "加载所选" }).click();
  await expect(dialog.getByText("已加载 2 个全局 Skills")).toBeVisible();
  await expect(dialog.getByText(/进入项目后可为角色分配/)).toBeVisible();
  await dialog.getByRole("button", { name: "完成" }).click();
  expect((await (await request.get("/api/projects")).json())).toEqual([]);
  expect(await (await request.get("/api/model-settings")).json()).toEqual(modelBefore);
  expect(service.calls).toEqual([]);
  expect(JSON.stringify(await page.context().storageState({ indexedDB: true }))).not.toContain("unsaved-fixture-key");
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("unsaved-fixture-key");
  await page.reload();
  await expect(page.getByRole("banner").getByRole("button", { name: "全局设置" })).toBeEnabled();
  await expect(welcome(page)).toHaveCount(0);
});

test("model and skills drafts survive switching, test and save use the actual model API", async ({ page, service }, info) => {
  await page.goto("/");
  const dialog = welcome(page);
  await row(page, "alpha-kit").getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "连接模型", exact: true }).click();
  await dialog.getByRole("combobox", { name: "接口类型" }).selectOption("anthropic");
  await dialog.getByRole("textbox", { name: "API 地址" }).fill(service.endpoint);
  await dialog.getByLabel("API Key", { exact: true }).fill("offline-skill-key");
  await dialog.getByRole("textbox", { name: "模型 ID" }).fill("fixture-model");
  await dialog.getByRole("button", { name: "全局 Skills", exact: true }).click();
  await expect(row(page, "alpha-kit").getByRole("checkbox")).toBeChecked();
  expect(service.calls).toEqual([]);
  await dialog.getByRole("button", { name: "连接模型", exact: true }).click();
  await expect(dialog.getByLabel("API Key", { exact: true })).toHaveValue("offline-skill-key");
  await dialog.getByRole("button", { name: "测试连接" }).click();
  await expect(dialog.locator(".model-settings-test-result")).toContainText("连接测试成功");
  await dialog.getByRole("button", { name: "保存为默认模型" }).click();
  await expect(row(page, "alpha-kit").getByRole("checkbox")).toBeChecked();
  await expect(dialog.getByRole("status").filter({ hasText: "模型已保存" })).toBeVisible();
  await expect(page.locator(".settings-toast")).toHaveText("模型已保存");
  await expect(dialog.getByRole("status").filter({ hasText: "模型已保存" })).toHaveCount(0, { timeout: 5000 });
  await expect(page.locator(".settings-toast")).toHaveText("");
  await dialog.getByRole("button", { name: "加载所选" }).click();
  await expect(dialog.getByText("已加载 1 个全局 Skills")).toBeVisible();
  await page.screenshot({ path: info.outputPath("first-run-completed.png") });
  expect(service.calls).toHaveLength(1);
  expect(JSON.stringify(await page.context().storageState({ indexedDB: true }))).not.toContain("offline-skill-key");
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("offline-skill-key");
});

test("empty discovery can rescan and skip without blocking project management", async ({ page, service }) => {
  await page.goto("/");
  const dialog = welcome(page);
  await expect(dialog.getByText(/未发现全局 Skills/)).toBeVisible();
  await dialog.getByRole("button", { name: "重新扫描" }).click();
  await expect(dialog.getByText(/未发现全局 Skills/)).toBeVisible();
  await dialog.getByRole("button", { name: "稍后设置" }).click();
  await page.getByRole("button", { name: "添加本地项目", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "添加本地项目" })).toBeVisible();
  expect(service.calls).toEqual([]);
});


test("simulated OS scan failure is recoverable with a real rescan", async ({ page, service }) => {
  await page.goto("/");
  const dialog = welcome(page);
  await expect(dialog.getByText(/无法读取 Skills 目录/)).toBeVisible();
  await service.recover();
  await dialog.getByRole("button", { name: "重新扫描" }).click();
  await expect(dialog.getByText("发现 3 项")).toBeVisible();
  await dialog.getByRole("button", { name: "稍后设置" }).click();
  expect(service.calls).toEqual([]);
});

test("Settings cancels, preserves rejected drafts and reopens the saved global selection", async ({ page, request, service }) => {
  await page.goto("/");
  await row(page, "alpha-kit").getByRole("checkbox").check();
  await welcome(page).getByRole("button", { name: "加载所选" }).click();
  await welcome(page).getByRole("button", { name: "完成" }).click();
  await page.getByRole("banner").getByRole("button", { name: "全局设置" }).click();
  const settings = page.getByRole("dialog", { name: "全局设置" });
  await settings.getByRole("tab", { name: "Skills" }).click();
  const open = () => settings.getByRole("button", { name: "管理全局加载" }).click();
  const read = async () => (await (await request.get("/api/skills/discovered")).json());
  const before = await read();
  const alpha = row(page, "alpha-kit").getByRole("checkbox");
  const beta = row(page, "beta-kit").getByRole("checkbox");
  const manage = settings.getByRole("button", { name: "管理全局加载" });
  const source = settings.locator(".gsl-settings").getByRole("combobox", { name: "来源" });
  const save = settings.getByRole("button", { name: "保存更改" });
  const change = async () => {
    await source.selectOption("codex");
    await settings.getByRole("checkbox", { name: "全选当前结果" }).check();
    await source.selectOption("claude");
    await alpha.uncheck();
    await expect(settings.getByText("匹配 1 / 3")).toBeVisible();
    for (const text of ["已选 1 项", "待加载 1 项", "将取消加载 1 项"]) await expect(settings.getByText(text, { exact: true })).toBeVisible();
    await expect(settings.getByText(/影响所有引用它的项目.*不会移除分配或删除源文件/)).toBeVisible();
  };
  let writes = 0;
  page.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/api/skills/discovered")) writes++; });
  for (const exit of ["取消", "返回 Skills 列表", "Escape"]) {
    await open();
    await change();
    if (exit !== "Escape") await settings.getByRole("button", { name: exit, exact: true }).click();
    else {
      await source.focus();
      if (await source.evaluate(el => getComputedStyle(el).appearance === "base-select")) {
        await page.keyboard.press("Space");
        await expect.poll(() => source.evaluate(el => el.matches(":open"))).toBe(true);
        await page.keyboard.press("Escape");
        await expect.poll(() => source.evaluate(el => el.matches(":open"))).toBe(false);
        await expect(source).toBeFocused();
      }
      await page.keyboard.press("Escape");
    }
    await expect(manage).toBeFocused();
    expect(await read()).toMatchObject({ loadedIds: before.loadedIds, revision: before.revision });
    expect(writes).toBe(0);
  }
  await open();
  await change();
  // A second client's real write makes the pending revision stale.
  expect((await request.post("/api/skills/discovered", { data: { ids: before.loadedIds, expectedRevision: before.revision } })).ok()).toBe(true);
  const stale = page.waitForResponse(response => response.url().endsWith("/api/skills/discovered") && response.status() === 409);
  await save.click();
  await stale;
  await expect(settings.getByRole("alert")).toContainText("草稿已保留");
  await expect(save).toBeDisabled();
  await expect(alpha).not.toBeChecked();
  await source.selectOption("codex");
  await expect(beta).toBeChecked();
  expect(writes).toBe(1);
  expect((await read()).loadedIds).toEqual(before.loadedIds);
  await settings.getByRole("button", { name: "已核对，继续编辑" }).click();
  // Force a real persistence error without intercepting the HTTP response.
  const directory = join(service.root, "app", "agent-resources");
  const selection = join(directory, "external-selection.json");
  const disk = await readFile(selection, "utf8");
  // POSIX permissions require a non-root runner; the 409 scenario above still covers rejected writes elsewhere.
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    await chmod(directory, 0o500);
    try {
      const denied = page.waitForResponse(response => response.url().endsWith("/api/skills/discovered") && response.status() === 500, { timeout: 10000 });
      await save.click();
      await denied;
      await expect(settings.getByRole("alert")).toContainText("操作失败");
      await expect(beta).toBeChecked();
      expect(await readFile(selection, "utf8")).toBe(disk);
      expect(writes).toBe(2);
    } finally { await chmod(directory, 0o700); }
  }
  await save.click();
  await expect(manage).toBeFocused();
  const after = await read();
  expect(after.loadedIds).toEqual([after.skills.find((s: { name: string }) => s.name === "beta-kit").id]);
  await page.reload();
  await page.getByRole("banner").getByRole("button", { name: "全局设置" }).click();
  await settings.getByRole("tab", { name: "Skills" }).click();
  await open();
  await expect(beta).toBeChecked();
  await expect(alpha).not.toBeChecked();
  expect((await read()).loadedIds).toEqual(after.loadedIds);
  await rm(join(service.root, "home", ".codex", "skills", "beta-kit"), { recursive: true });
  await settings.getByRole("button", { name: "重新扫描" }).click();
  await expect(row(page, "beta-kit")).toContainText("不可用");
  const bulk = settings.getByRole("checkbox", { name: "全选当前结果" });
  await bulk.check();
  await bulk.uncheck();
  await expect(beta).toBeChecked(); // A previously loaded but unavailable row is not batch-selectable.
  await expect(settings.getByText("已选 1 项", { exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
});

test("same-name project and global sources switch atomically, retain other roles and recover unavailable references", async ({ page, request, service }) => {
  const repo = join(service.root, "project");
  const projectSkill = join(repo, ".claude", "skills", "alpha-kit");
  await mkdir(projectSkill, { recursive: true });
  await writeFile(join(projectSkill, "SKILL.md"), "---\nname: alpha-kit\ndescription: Project variant.\n---\n\n# Project\n");
  execFileSync("git", ["init", "--initial-branch=main", repo]);
  execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "--allow-empty", "-m", "fixture"]);
  await page.goto("/");
  await row(page, "alpha-kit").getByRole("checkbox").check();
  await welcome(page).getByRole("button", { name: "加载所选" }).click();
  await welcome(page).getByRole("button", { name: "完成" }).click();
  const registration = await request.post("/api/projects", { data: { path: repo } });
  expect(registration.status()).toBe(201);
  const id = (await registration.json()).id;
  await page.goto(`/projects/${id}`);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "设置", exact: true });
  await settings.getByRole("button", { name: "全局设置", exact: true }).click();
  await settings.getByRole("tab", { name: "Skills", exact: true }).click();
  const globalPath = join(service.root, "home", ".claude", "skills", "alpha-kit");
  const globalRow = settings.getByRole("listitem").filter({ has: page.getByRole("button", { name: /^查看 alpha-kit.*全局/ }) });
  const projectRow = settings.getByRole("listitem").filter({ has: page.getByRole("button", { name: /^查看 alpha-kit.*项目/ }) });
  await expect(projectRow).toBeVisible();
  await globalRow.getByRole("checkbox").nth(0).click();
  await expect(globalRow.getByRole("checkbox").nth(0)).toBeChecked();
  await globalRow.getByRole("checkbox").nth(2).click();
  await expect(globalRow.getByRole("checkbox").nth(2)).toBeChecked();
  await settings.getByRole("combobox", { name: "全部范围" }).selectOption("project");
  const target = projectRow.getByRole("checkbox").nth(0);
  await target.click();
  const confirm = page.getByRole("dialog", { name: "为 main 切换来源？" });
  await expect(confirm).toContainText(globalPath);
  await expect(confirm).toContainText(projectSkill);
  await page.keyboard.press("Escape");
  await expect(target).toBeFocused();
  await target.click();
  const viewPath = `/api/projects/${id}/agent-resources`;
  const view = await (await request.get(viewPath)).json();
  const global = view.skills.find((s: { directory: string }) => s.directory === globalPath);
  // Another real write advances the selected item's version while confirmation is open.
  const concurrent = await request.post(`${viewPath}/roles/taskLead/skills`, { data: { skillId: global.id, selected: true, expectedVersion: global.selectionVersion } });
  expect(concurrent.ok()).toBeTruthy();
  const conflict = page.waitForResponse(r => r.url().includes("/roles/main/skills") && r.status() === 409);
  await confirm.getByRole("button", { name: "切换来源" }).click();
  await conflict;
  await expect(target).not.toBeChecked();
  await target.click();
  await confirm.getByRole("button", { name: "切换来源" }).click();
  await expect(target).toBeChecked();
  await settings.getByRole("combobox", { name: "全部范围" }).selectOption("");
  await expect(globalRow.getByRole("checkbox").nth(2)).toBeChecked();
  await settings.getByRole("button", { name: "项目设置", exact: true }).click();
  await settings.getByRole("tab", { name: "Agent", exact: true }).click();
  await expect(settings.getByRole("button", { name: "alpha-kit", exact: true })).toHaveCount(3);
  await settings.getByRole("button", { name: "全局设置", exact: true }).click();
  await settings.getByRole("tab", { name: "Skills", exact: true }).click();
  await writeFile(join(projectSkill, "SKILL.md"), "---\nname: alpha-kit\ndescription: Updated project variant.\n---\n\n# Updated\n");
  await settings.getByRole("button", { name: "刷新", exact: true }).click();
  await expect.poll(async () => {
    const latest = await (await request.get(viewPath)).json();
    return latest.skills.find((s: { directory: string }) => s.directory === projectSkill)?.description;
  }).toBe("Updated project variant.");
  await rm(projectSkill, { recursive: true });
  await settings.getByRole("button", { name: "刷新", exact: true }).click();
  await expect(projectRow).toContainText("不可用");
  await expect(projectRow.getByRole("checkbox").nth(0)).toBeChecked();
  await expect(projectRow.getByRole("checkbox").nth(2)).toBeDisabled();
  await projectRow.getByRole("button", { name: /^查看 alpha-kit/ }).click();
  await expect(settings.getByText("该 Skill 已不可用", { exact: true })).toBeVisible();
  await expect(settings.getByRole("button", { name: "编辑", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(projectRow.getByRole("button", { name: /^查看 alpha-kit/ })).toBeFocused();
  await mkdir(projectSkill, { recursive: true });
  await writeFile(join(projectSkill, "SKILL.md"), "---\nname: alpha-kit\ndescription: Restored.\n---\n\n# Restored\n");
  await settings.getByRole("button", { name: "刷新", exact: true }).click();
  await expect(projectRow).not.toContainText("不可用");
  await expect(projectRow.getByRole("checkbox").nth(0)).toBeChecked();
  await rm(projectSkill, { recursive: true });
  await settings.getByRole("button", { name: "刷新", exact: true }).click();
  await expect(projectRow).toContainText("不可用");
  await projectRow.getByRole("checkbox").nth(0).click();
  await expect(projectRow).toHaveCount(0);
});
