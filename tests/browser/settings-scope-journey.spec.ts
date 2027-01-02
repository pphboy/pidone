import { expect, type Locator } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import pkg from "../../package.json" with { type: "json" };
import { repo, test } from "./settings-scope.fixture";

const key = "journey-fake-key-never-return";

for (const locale of ["zh-CN", "en-US"]) for (const width of [1280, 360]) {
  test.describe(`About ${locale} ${width}px`, () => {
    test.use({ locale, viewport: { width, height: 720 } });

    test("reads the running version from both settings entries without a model", async ({ page, context, request, service }, info) => {
      const en = locale === "en-US";
      const names = en ? {
        home: "Global settings", settings: "Settings", models: "Models", usage: "Model usage", about: "About", close: "Close settings",
        welcome: "Welcome to PiDone", later: "Set up later", guide: "User guide", repository: "GitHub repository", input: "Enter message", modelId: "Model ID",
        intro: "PiDone is a local workbench for developing and delivering tasks with AI.", version: `Version ${pkg.version}`,
        tabs: ["Models", "Skills", "MCP", "Appearance", "Notifications", "Language", "Service logs", "About"],
      } : {
        home: "全局设置", settings: "设置", models: "模型", usage: "模型用量", about: "关于", close: "关闭设置",
        welcome: "欢迎使用 PiDone", later: "稍后设置", guide: "使用指南", repository: "GitHub 仓库", input: "输入消息", modelId: "模型 ID",
        intro: "PiDone 是在本机与 AI 协作开发和交付任务的工作台。", version: `版本 ${pkg.version}`,
        tabs: ["模型", "Skills", "MCP", "外观", "通知", "语言", "服务日志", "关于"],
      };
      const external: string[] = [];
      // Keep the real new-tab navigation, but never contact GitHub or another host from CI.
      await context.route(/^https?:\/\//, async route => {
        const url = route.request().url();
        if (new URL(url).origin === service.url) return route.continue();
        external.push(url);
        await route.fulfill({ status: 200, contentType: "text/plain", body: "External navigation intercepted" });
      });
      expect(await (await request.get("/api/projects")).json()).toEqual([]);
      expect(await (await request.get("/api/model-settings")).json()).toMatchObject({ source: "unconfigured" });
      await page.goto("/");
      await page.getByRole("dialog", { name: names.welcome, exact: true }).getByRole("button", { name: names.later, exact: true }).click();
      const homeGear = page.getByRole("button", { name: names.home, exact: true });
      await expect(homeGear).toBeFocused();
      await page.keyboard.press("Enter");
      const home = page.getByRole("dialog", { name: names.home, exact: true });
      const models = home.getByRole("tab", { name: names.models, exact: true });
      const about = home.getByRole("tab", { name: names.about, exact: true });
      await expect(models).toHaveAttribute("aria-selected", "true");
      await expect(home.getByRole("tab")).toHaveText(names.tabs);
      // A draft must survive switching to About and back without a save.
      await home.getByRole("textbox", { name: names.modelId, exact: true }).fill("unsaved-local-model");
      await models.focus();
      if (width === 360) await expect(about).not.toBeInViewport();
      await page.keyboard.press("End");
      await expect(about).toBeFocused();
      await expect(about).toHaveAttribute("aria-selected", "true");
      await expect.poll(() => about.evaluate(el => {
        const item = el.getBoundingClientRect(), nav = el.parentElement!.getBoundingClientRect();
        return item.left >= nav.left - 1 && item.right <= nav.right + 1;
      })).toBe(true);

      const panel = home.getByRole("tabpanel", { name: names.about, exact: true });
      await expect(panel.getByRole("heading", { name: "PiDone", exact: true })).toBeVisible();
      await expect(panel.getByText(names.version, { exact: true })).toBeVisible();
      await expect(panel.getByText(names.intro, { exact: true })).toBeVisible();
      const mark = panel.locator("img");
      await expect(mark).toBeVisible();
      await expect(mark).toHaveAttribute("src", await page.locator(".brand-logo").getAttribute("src") ?? "(missing brand asset)");
      await expect.poll(() => mark.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath("about-home.png"), animations: "disabled" });
      expect(service.starts).toEqual([]);
      expect(external).toEqual([]);
      expect(await (await request.get("/api/projects")).json()).toEqual([]);

      const homeText = await panel.innerText();
      await page.keyboard.press("Home");
      await expect(home.getByRole("textbox", { name: names.modelId, exact: true })).toHaveValue("unsaved-local-model");
      await page.keyboard.press("Escape");
      await expect(homeGear).toBeFocused();
      expect(service.starts).toEqual([]);

      // Use a real project with a deliberately different manifest version.
      const path = await repo(service.root, "about-project");
      await writeFile(join(path, "package.json"), JSON.stringify({ name: "about-project", version: "98.76.54" }));
      const response = await request.post("/api/projects", { data: { path } });
      expect(response.status()).toBe(201);
      const { id } = await response.json();
      const projectUrl = `${service.url}/projects/${id}`;
      await page.goto(projectUrl);
      await page.getByRole("button", { name: "Chat", exact: true }).click();
      const chat = page.getByRole("textbox", { name: names.input, exact: true });
      await chat.fill("Unsent About draft");
      const projectGear = page.getByRole("button", { name: names.settings, exact: true });
      await projectGear.click();
      const settings = page.getByRole("dialog", { name: names.settings, exact: true });
      await expect(settings.getByRole("tab", { name: names.usage, exact: true })).toHaveAttribute("aria-selected", "true");
      await settings.getByRole("button", { name: names.home, exact: true }).click();
      await expect(settings.getByRole("tab")).toHaveText(names.tabs);
      const projectAbout = settings.getByRole("tab", { name: names.about, exact: true });
      await projectAbout.click();
      const projectPanel = settings.getByRole("tabpanel", { name: names.about, exact: true });
      await expect(projectPanel).toHaveText(homeText, { useInnerText: true });
      expect(await projectPanel.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath("about-project.png"), animations: "disabled" });
      expect(service.starts).toEqual([id]);
      expect(external).toEqual([]);
      expect(service.calls).toEqual([]);

      const links = [
        [names.guide, "https://github.com/pphboy/pidone/blob/main/docs/usage.md"],
        [names.repository, "https://github.com/pphboy/pidone"],
      ] as const;
      await projectAbout.focus();
      for (const [name, url] of links) {
        const link = projectPanel.getByRole("link", { name, exact: true });
        await expect(link).toHaveAttribute("href", url);
        await page.keyboard.press("Tab");
        await expect(link).toBeFocused();
        const opened = context.waitForEvent("page");
        await page.keyboard.press("Enter");
        const tab = await opened;
        await expect(tab).toHaveURL(url);
        expect(await tab.evaluate(() => window.opener)).toBeNull();
        await tab.close();
        await page.bringToFront();
        await expect(page).toHaveURL(projectUrl);
        await expect(projectPanel).toBeVisible();
        await expect(link).toBeFocused();
      }
      expect(external).toEqual(links.map(([, url]) => url));
      await settings.getByRole("button", { name: names.close, exact: true }).click();
      await expect(projectGear).toBeFocused();
      await expect(chat).toHaveJSProperty("textContent", "Unsent About draft");
    });
  });
}

test("one service: empty home, shared library, and isolated project settings", async ({ page, request, service }, info) => {
  test.setTimeout(120_000);
  await page.context().route(/^https?:\/\//, route => new URL(route.request().url()).origin === service.url ? route.continue() : route.abort());
  await page.goto("/");
  const home = page.getByRole("dialog", { name: "全局设置", exact: true });
  await page.getByRole("dialog", { name: "欢迎使用 PiDone", exact: true }).getByRole("button", { name: "稍后设置", exact: true }).click({ timeout: 15_000 });
  await page.getByRole("button", { name: "全局设置", exact: true }).click();
  await home.getByRole("tab", { name: "服务日志", exact: true }).click();
  await expect(home.locator(".logs-output")).toHaveText("scope journey process output\n");
  const downloading = page.waitForEvent("download");
  await home.getByRole("button", { name: "导出完整日志" }).click();
  const log = await downloading;
  expect(log.suggestedFilename()).toMatch(/^pidone-\d{8}T\d{6}Z\.log$/);
  expect(await readFile((await log.path())!, "utf8")).toBe("scope journey process output\n");
  expect(await (await request.get("/api/projects")).json()).toEqual([]);
  expect(service.starts).toEqual([]);
  await home.getByRole("tab", { name: "模型", exact: true }).click();
  await home.getByRole("textbox", { name: "API 地址", exact: true }).fill(service.endpoint);
  await home.getByLabel("API Key", { exact: true }).fill(key);
  await home.getByRole("textbox", { name: "模型 ID", exact: true }).fill("journey-model");
  await home.getByRole("button", { name: "保存为默认模型", exact: true }).click();
  await expect(home).toHaveCount(0);
  await page.getByRole("button", { name: "全局设置", exact: true }).click();
  await home.getByRole("tab", { name: "Skills", exact: true }).click();
  await home.getByRole("button", { name: "新建 Skill", exact: true }).click();
  await home.getByRole("textbox", { name: "Skill 名称" }).fill("journey-kit");
  await home.getByRole("textbox", { name: "Skill 描述" }).fill("A test skill.");
  await home.getByRole("button", { name: "创建", exact: true }).click();
  await expect(home.locator(".ar-directory-name").filter({ hasText: "journey-kit" })).toBeVisible();
  for (const [language, width] of [["zh", 1280], ["zh", 360], ["en", 1280], ["en", 360]] as const) {
    if (language === "en" && width === 1280) {
      await home.getByRole("tab", { name: /语言|Language/ }).click();
      await home.getByRole("combobox", { name: /语言|Language/ }).selectOption("en");
    }
    if (language === "zh" && width === 1280) await home.getByRole("tab", { name: "语言", exact: true }).click();
    await page.setViewportSize({ width, height: 780 });
    await page.screenshot({ path: info.outputPath(`home-${language}-${width}.png`), animations: "disabled" });
  }
  expect(await (await request.get("/api/projects")).json()).toEqual([]);
  expect(service.starts).toEqual([]);
  await page.getByRole("button", { name: "Close settings", exact: true }).click();
  await page.evaluate(() => localStorage.setItem("pidone.language", "zh-CN"));
  const paths = await Promise.all([repo(service.root, "alpha"), repo(service.root, "beta")]);
  const ids: string[] = [];
  for (const path of paths) {
    const response = await request.post("/api/projects", { data: { path } });
    expect(response.status()).toBe(201); ids.push((await response.json()).id);
  }
  const [a, b] = ids as [string, string];
  await page.goto(`/projects/${a}`);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "设置", exact: true });
  await expect(settings.getByRole("tab", { name: "模型用量", exact: true })).toHaveAttribute("aria-selected", "true");
  await settings.getByRole("button", { name: "全局设置", exact: true }).click();
  await settings.getByRole("tab", { name: "模型", exact: true }).click();
  await settings.getByRole("button", { name: "编辑上下文设置" }).click();
  await settings.getByLabel("默认上下文窗口", { exact: true }).selectOption("512000");
  await settings.getByRole("button", { name: "保存上下文设置" }).click();
  const expectGlobalWindow = async (dialog: Locator, editModel: RegExp) => {
    const row = dialog.locator(".model-library-row").filter({ has: page.getByRole("button", { name: editModel }) });
    const summary = row.locator("small").filter({ hasText: "· 全局默认" });
    await expect(summary).toBeVisible();
    const compact = summary.locator('[aria-hidden="true"]');
    await expect(compact).toBeVisible();
    await expect(compact).toHaveText("512K");
    await expect.poll(() => summary.ariaSnapshot()).toContain("512,000 tokens · 全局默认");
  };
  await expectGlobalWindow(settings, /^编辑 journey-model（/);
  await settings.getByRole("button", { name: /^编辑 journey-model（/ }).click();
  await expect(settings.getByLabel("API Key", { exact: true })).toHaveValue("");
  expect(await (await request.get("/api/model-settings")).text()).not.toContain(key);
  await settings.getByRole("textbox", { name: "模型 ID", exact: true }).fill("journey-model-edited");
  await settings.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(settings.getByRole("button", { name: /^编辑 journey-model-edited（/ })).toBeVisible();
  await settings.getByRole("tab", { name: "Skills", exact: true }).click();
  await settings.locator(".ar-directory-name").filter({ hasText: "journey-kit" }).click();
  await settings.getByRole("button", { name: "打开 SKILL.md", exact: true }).click();
  await settings.getByRole("button", { name: "编辑", exact: true }).click();
  await settings.getByRole("textbox", { name: "journey-kit/SKILL.md 内容" }).fill("---\nname: journey-kit\ndescription: A test skill.\n---\n\n# Updated across entries\n");
  await settings.getByRole("button", { name: "保存", exact: true }).click();
  await expect(settings.getByText("Updated across entries")).toBeVisible();
  await settings.getByRole("button", { name: "项目设置", exact: true }).click();
  await settings.getByRole("tab", { name: "Agent", exact: true }).click();
  await settings.getByRole("button", { name: "为 Worker 选择 Skills" }).click();
  const select = page.getByRole("dialog", { name: /Worker · Skills/ });
  const journeyCheckbox = select.getByRole("checkbox", { name: "Worker 选择 journey-kit" });
  await journeyCheckbox.click();
  await expect(journeyCheckbox).toBeChecked();
  await select.getByRole("button", { name: "完成" }).click();
  await settings.getByRole("button", { name: "编辑 Worker 角色指令" }).click();
  const instruction = page.getByRole("dialog", { name: /Worker · 角色指令/ });
  await instruction.getByRole("button", { name: "编辑", exact: true }).click();
  await instruction.getByRole("textbox", { name: "Worker 角色指令" }).fill("alpha-only-instruction");
  await instruction.getByRole("button", { name: "保存", exact: true }).click();
  await instruction.getByRole("button", { name: "关闭", exact: true }).click();
  const alphaRoles = await (await request.get(`/api/projects/${a}/agent-resources`)).json();
  const worker = alphaRoles.roles.find((r: { role: string }) => r.role === "worker");
  expect(worker.instruction).toBe("alpha-only-instruction");
  expect(worker.skillIds).toHaveLength(1);
  const trigger = settings.locator('[data-role="tasklead-thinking-setting"] [data-action="open-thinking"]');
  await trigger.click();
  await page.locator('[data-role="thinking-menu"] [data-level="max"]').click();
  await expect(trigger).toContainText("最高");
  expect((await (await request.get(`/api/projects/${a}/tasklead/settings`)).json()).thinkingLevel).toBe("max");
  for (const [language, width] of [["zh", 1280], ["zh", 360], ["en", 1280], ["en", 360]] as const) {
    if (language === "en" && width === 1280) {
      await settings.getByRole("button", { name: "全局设置", exact: true }).click();
      await settings.getByRole("tab", { name: "语言", exact: true }).click();
      await settings.getByRole("combobox", { name: "语言", exact: true }).selectOption("en");
      await page.getByRole("button", { name: "Project settings", exact: true }).click();
      await page.getByRole("tab", { name: "Agent", exact: true }).click();
    }
    await page.setViewportSize({ width, height: 780 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`project-${language}-${width}.png`), animations: "disabled" });
  }
  await page.evaluate(() => localStorage.setItem("pidone.language", "zh-CN"));
  const { taskFixture } = await import("../helpers.js");
  const { recordModelUsage } = await import("../../src/server/model-usage.js");
  const runtime = service.runtimes.get(a)!;
  const kept = runtime.store.insertTask(taskFixture(runtime.store, { title: "alpha export" }));
  const deleted = runtime.store.insertTask(taskFixture(runtime.store, { title: "alpha trash" }));
  runtime.store.setTaskDeleted(deleted.id, new Date().toISOString());
  recordModelUsage(runtime.store, { provider: "journey", modelId: "journey-model", api: "anthropic-messages", baseUrl: service.endpoint, sessionId: "journey", entryId: "1", executionId: "journey", taskId: null, input: 17, output: 3, cacheRead: 0, cacheWrite: 0 });
  await page.reload(); await page.getByRole("button", { name: "设置", exact: true }).click();
  await expect(settings.getByRole("list", { name: "各模型用量" })).toContainText("journey-model");
  await settings.getByRole("tab", { name: "回收站" }).click();
  await expect(settings.getByText("alpha trash")).toBeVisible();
  await settings.getByRole("tab", { name: "导出任务", exact: true }).click();
  await expect(settings.getByText("alpha export")).toBeVisible();
  const zipPromise = page.waitForEvent("download");
  await settings.getByRole("button", { name: "导出 ZIP" }).click();
  const download = await zipPromise;
  expect(download.suggestedFilename()).toMatch(/^pidone-tasks-\d{8}T\d{6}Z\.zip$/);
  const zip = unzipSync(await readFile((await download.path())!));
  expect([...new Set(Object.keys(zip).map(p => p.split("/")[0]))]).toEqual([kept.id]);
  expect(JSON.parse(strFromU8(zip[`${kept.id}/task.json`]!)).title).toBe("alpha export");
  for (const content of Object.values(zip)) expect(strFromU8(content)).not.toContain(key);
  await page.goto(`/projects/${b}`);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await expect(settings.getByText(/当前项目还没有用量记录/)).toBeVisible();
  await settings.getByRole("tab", { name: "回收站" }).click();
  await expect(settings.getByText("alpha trash")).toHaveCount(0);
  await settings.getByRole("tab", { name: "导出任务", exact: true }).click();
  await expect(settings.getByText("alpha export")).toHaveCount(0);
  const roles = await (await request.get(`/api/projects/${b}/agent-resources`)).json();
  expect(roles.roles.find((r: { role: string }) => r.role === "worker")).toMatchObject({ instruction: "", skillIds: [] });
  expect((await (await request.get(`/api/projects/${b}/tasklead/settings`)).json()).thinkingLevel).not.toBe("max");
  await settings.getByRole("tab", { name: "Agent", exact: true }).click();
  await expect(settings.locator('[data-role="tasklead-thinking-setting"] [data-action="open-thinking"]')).not.toContainText("最高");
  await settings.getByRole("button", { name: "全局设置", exact: true }).click();
  await settings.getByRole("tab", { name: "模型", exact: true }).click();
  await expect(settings.getByRole("button", { name: /^编辑 journey-model-edited（/ })).toBeVisible();
  await expectGlobalWindow(settings, /^编辑 journey-model-edited（/);
  await settings.getByRole("tab", { name: "Skills", exact: true }).click();
  await settings.locator(".ar-directory-name").filter({ hasText: "journey-kit" }).click();
  await settings.getByRole("button", { name: "打开 SKILL.md", exact: true }).click();
  await expect(settings.getByText("Updated across entries")).toBeVisible();
  await page.goto("/");
  await page.getByRole("button", { name: "全局设置", exact: true }).click();
  await home.getByRole("tab", { name: "模型", exact: true }).click();
  await expect(home.getByRole("button", { name: /^编辑 journey-model-edited（/ })).toBeVisible();
  await expectGlobalWindow(home, /^编辑 journey-model-edited（/);
  await home.getByRole("tab", { name: "Skills", exact: true }).click();
  await home.locator(".ar-directory-name").filter({ hasText: "journey-kit" }).click();
  await home.getByRole("button", { name: "打开 SKILL.md", exact: true }).click();
  await expect(home.getByText("Updated across entries")).toBeVisible();
  const privateReads: string[] = [];
  page.on("request", req => { if (/\/api\/projects\/[^/]+\//.test(new URL(req.url()).pathname)) privateReads.push(req.url()); });
  await home.getByRole("button", { name: "操作 Skill journey-kit", exact: true }).click();
  await page.getByRole("menuitem", { name: "删除 Skill", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: /删除 Skill「journey-kit」/ });
  await expect(confirm.getByText(/所有项目都将无法列出或使用它/)).toBeVisible();
  expect(privateReads).toEqual([]);
  await confirm.getByRole("button", { name: "取消", exact: true }).click();
  expect(service.calls).toEqual([]);
});
