import { expect, test as base, type Locator } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { startSkillsFixture } from "../skills-production.js";
import { freePort } from "../../src/server/preview.js";

const test = base.extend<{ fixture: Awaited<ReturnType<typeof startSkillsFixture>> }>({
  fixture: async ({}, use) => {
    const fixture = await startSkillsFixture(await freePort());
    try { await use(fixture); } finally { await fixture.close(); }
  },
  baseURL: async ({ fixture }, use) => use(fixture.url),
});

const labels = {
  zh: { settings: "设置", global: "全局设置", search: "搜索名称、描述或路径", source: "来源", scope: "全部范围", refresh: "刷新", back: "返回 Skills 列表", info: "来源与路径", read: "文件阅读区", edit: "编辑", open: "打开", pick: "选择", clear: "清除搜索与筛选", retry: "重新读取", clearSearch: "清空搜索", models: "模型", address: "API 地址", manage: "管理全局加载", loadSearch: "搜索名称或路径", scan: "重新扫描", expand: "展开 external-guide 的描述与路径", collapse: "收起 external-guide 的描述与路径", cancel: "取消", save: "保存更改", bulk: "全选当前结果", matches: "匹配", selected: "已选 2 项", added: "待加载 2 项" },
  en: { settings: "Settings", global: "Global settings", search: "Search name, description, or path", source: "Source", scope: "All scopes", refresh: "Refresh", back: "Back to Skills list", info: "Source and path", read: "File reading area", edit: "Edit", open: "Open", pick: "select", clear: "Clear search and filters", retry: "Retry", clearSearch: "Clear search", models: "Models", address: "API address", manage: "Manage global loading", loadSearch: "Search name or path", scan: "Rescan", expand: "Expand description and path for external-guide", collapse: "Collapse description and path for external-guide", cancel: "Cancel", save: "Save changes", bulk: "Select all filtered results", matches: "Matches", selected: "Selected 2", added: "To load: 2" },
};

const horizontallyContained = (node: Locator) => expect(node.evaluate(el => el.scrollWidth - el.clientWidth)).resolves.toBeLessThanOrEqual(1);
async function iconHint(icon: Locator, min = 32) {
  await expect(icon).toBeFocused();
  await expect(icon).toHaveText("");
  const styles = await icon.evaluate(el => {
    const focus = getComputedStyle(el), hint = getComputedStyle(el, "::after"), rect = el.getBoundingClientRect();
    return { outline: focus.outlineWidth, content: hint.content, label: el.getAttribute("aria-label"), width: rect.width, height: rect.height };
  });
  expect(styles.outline).toBe("2px");
  expect(styles.content).toContain(styles.label!);
  expect(Math.min(styles.width, styles.height)).toBeGreaterThanOrEqual(min);
}

const fieldMetrics = (field: Locator, wrapped = false) => field.evaluate((input, wrapped) => {
  const outer = wrapped ? input.parentElement! : input;
  const style = getComputedStyle(outer), text = getComputedStyle(input), placeholder = getComputedStyle(input, "::placeholder");
  return { height: outer.getBoundingClientRect().height, radius: style.borderRadius, left: style.paddingLeft,
    right: style.paddingRight, border: style.borderTop, font: text.fontFamily, fontSize: text.fontSize, lineHeight: text.lineHeight,
    placeholderColor: placeholder.color, placeholderSize: placeholder.fontSize };
}, wrapped);

for (const lang of ["zh", "en"] as const) for (const width of [1280, 360, 390]) {
  test(`production Skills journey ${lang} at ${width}px`, async ({ page, fixture, request }, info) => {
    const l = labels[lang];
    const home = dirname(dirname(dirname(fixture.external)));
    const lengthy = "A long field guide for delivery teams. ".repeat(5).trim() + " Review the final checklist before publishing.";
    await writeFile(join(fixture.external, "SKILL.md"), `---\nname: external-guide\ndescription: ${lengthy}\n---\n\n# External field guide\n`);
    for (let i = 0; i < 11; i++) {
      const dir = join(home, i === 0 ? ".claude" : ".codex", "skills", `helper-${i}-${"long-segment".repeat(7)}`);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "SKILL.md"), `---\nname: helper-${i}\ndescription: Browser candidate ${i}.\n---\n\n# Helper\n`);
    }
    await page.setViewportSize({ width, height: 780 });
    await page.addInitScript(lang => localStorage.setItem("pidone.language", lang === "zh" ? "zh-CN" : lang), lang);
    await page.goto(`/projects/${fixture.id}`);
    const settingsOpener = page.getByRole("button", { name: l.settings, exact: true });
    await settingsOpener.click();
    const dialog = page.getByRole("dialog", { name: l.settings, exact: true });
    await dialog.getByRole("button", { name: l.global, exact: true }).click();
    await dialog.getByRole("tab", { name: l.models, exact: true }).click();
    const modelField = dialog.getByRole("textbox", { name: l.address, exact: true });
    await expect(modelField).toBeVisible();
    const reference = await fieldMetrics(modelField);
    await page.keyboard.press("Tab");
    await modelField.focus();
    const modelFocus = await modelField.evaluate(el => getComputedStyle(el).outline);
    // The first-model form deliberately increases its fields on mobile; export search stays at 32px.
    expect(reference).toMatchObject({ height: width < 700 ? 40 : 32, radius: "7px", left: "10px", right: "10px" });
    await dialog.getByRole("button", { name: lang === "zh" ? "项目设置" : "Project settings", exact: true }).click();
    await dialog.getByRole("tab", { name: lang === "zh" ? "任务执行记录" : "Task execution records", exact: true }).click();
    const exportReference = await fieldMetrics(dialog.locator(".task-export-search input"), true);
    expect(exportReference).toMatchObject({ height: 32, left: "10px", right: "10px" });
    await dialog.getByRole("button", { name: l.global, exact: true }).click();
    await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
    const panel = dialog.getByRole("tabpanel", { name: "Skills" });
    const list = panel.getByRole("list", { name: "Skills" });
    const reader = panel.getByRole("region", { name: l.read });
    const search = panel.getByRole("textbox", { name: l.search });
    const scope = panel.getByRole("combobox", { name: l.scope });
    const source = panel.getByRole("combobox", { name: l.source });
    const name = list.getByRole("button", { name: /field-guide-14/ });
    const checkFields = async (query: Locator, dropdowns: Locator[], stage: string) => {
      await query.focus();
      const metrics = await fieldMetrics(query, true);
      expect(metrics).toEqual({ ...reference, height: exportReference.height });
      const field = query.locator("..");
      expect(await field.evaluate(el => getComputedStyle(el).outline)).toBe(modelFocus);
      await expect(field.locator(":scope > svg.lucide-search")).toHaveCount(1);
      const box = (await field.boundingBox())!;
      const selects = await Promise.all(dropdowns.map(select => select.boundingBox()));
      for (const select of selects) {
        expect(select!.height).toBe(box.height);
        if (width < 700) expect(select!.y).toBeGreaterThanOrEqual(box.y + box.height);
        else expect(Math.abs(select!.y - box.y)).toBeLessThan(1);
      }
      await info.attach(`${stage}-field-metrics`, { contentType: "application/json", body: JSON.stringify({ search: metrics, modelField: reference, exportSearch: exportReference, selectHeights: selects.map(rect => rect!.height), focus: modelFocus }) });
    };
    await checkFields(search, [source, scope], "list");
    await expect(panel.locator(".ar-page-scope")).toContainText("skills-demo");
    await expect(list.getByRole("listitem")).toHaveCount(15);
    await source.selectOption("pidone");
    await scope.selectOption("global");
    await search.fill("no matching query");
    const clearSearch = panel.getByRole("button", { name: l.clearSearch, exact: true });
    await page.keyboard.press("Tab");
    await iconHint(clearSearch, 30);
    await page.keyboard.press("Enter");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(source).toHaveValue("pidone");
    await expect(scope).toHaveValue("global");
    await search.fill("no matching query");
    await panel.getByRole("button", { name: l.clear }).click();
    await expect(search).toBeFocused();
    await expect(source).toHaveValue("");
    await expect(scope).toHaveValue("");
    await search.fill("delivery manual"); // Description, not the name or path.
    await source.selectOption("pidone");
    await scope.selectOption("global");
    await expect(list.getByRole("listitem")).toHaveCount(14);
    await scope.focus();
    if (await scope.evaluate(el => getComputedStyle(el).appearance === "base-select")) {
      await page.keyboard.press("Space");
      await expect.poll(() => scope.evaluate(el => el.matches(":open"))).toBe(true);
      await page.keyboard.press("Escape");
      await expect.poll(() => scope.evaluate(el => el.matches(":open"))).toBe(false);
      await expect(scope).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await iconHint(panel.getByRole("button", { name: l.refresh, exact: true }));
    await expect(panel.locator(".ar-list-actions button")).toHaveCount(4);
    const worker = list.getByRole("checkbox", { name: new RegExp(`worker ${l.pick} field-guide-14`, "i") });
    await worker.focus();
    await page.keyboard.press("Space");
    await expect(worker).toBeChecked();
    await expect(reader).toHaveCount(0);
    await name.focus();
    const before = await list.evaluate(el => el.scrollTop);
    expect(before).toBeGreaterThan(0);
    await horizontallyContained(list);
    await horizontallyContained(panel);
    if (width < 700) for (const role of ["Main", "TaskLead", "Worker"]) await expect(name.locator("..").getByText(role, { exact: true })).toBeInViewport();
    const saveShot = async (stage: string) => {
      const dir = process.env.PIDONE_DELIVERY_OUTPUT_DIR;
      if (dir) await mkdir(dir, { recursive: true });
      const shot = await page.screenshot({ path: dir ? join(dir, `skills-${lang}-${width}-${stage}.png`) : info.outputPath(`${stage}.png`), animations: "disabled" });
      await info.attach(`skills-${lang}-${width}-${stage}`, { body: shot, contentType: "image/png" });
    };
    await expect(panel.locator(".ar-list-head")).toBeInViewport();
    await expect(panel.locator(".ar-list-toolbar")).toBeInViewport();
    const alignLeft = async (...elements: Locator[]) => {
      const lefts = await Promise.all(elements.map(el => el.boundingBox().then(rect => rect!.x)));
      for (const left of lefts) expect(Math.abs(left - lefts[0]!)).toBeLessThan(1);
    };
    await alignLeft(panel.locator(".ar-page-toolbar h3"), panel.locator(".ar-page-scope"), search.locator(".."), panel.locator(".ar-list-head > span").first(), name);
    await saveShot("list");
    const manage = panel.getByRole("button", { name: l.manage });
    await manage.hover();
    await expect.poll(() => manage.evaluate(el => getComputedStyle(el, "::after").content)).toContain(l.manage);
    await manage.click();
    const loading = panel.locator(".gsl-settings");
    const loadSearch = loading.getByRole("textbox", { name: l.loadSearch });
    const loadSource = loading.getByRole("combobox", { name: l.source });
    const loadingList = loading.locator(".gsl-list");
    const bulk = loading.getByRole("checkbox", { name: l.bulk });
    const candidate = loadingList.locator(".gsl-row").filter({ has: page.getByRole("checkbox", { name: "external-guide", exact: true }) });
    const chosen = candidate.getByRole("checkbox");
    const expand = candidate.getByRole("button");
    const rescan = loading.getByRole("button", { name: l.scan });
    await rescan.click();
    await expect(loading.getByText(`${l.matches} 12 / 12`)).toBeVisible();
    await checkFields(loadSearch, [loadSource], "management");
    await alignLeft(loading.getByRole("heading"), loading.locator(".ar-page-scope"), loadSearch.locator(".."), bulk, chosen);
    await expect(loading.getByRole("combobox")).toHaveCount(1);
    await loadSource.selectOption("claude");
    await expect(loading.getByText(`${l.matches} 2 / 12`)).toBeVisible();
    await bulk.check();
    await expect(loading.getByText(l.selected, { exact: true })).toBeVisible();
    await expect(loading.getByText(l.added, { exact: true })).toBeVisible();
    const description = candidate.locator(".gsl-description");
    expect(await description.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).whiteSpace === "nowrap")).toBe(true);
    await chosen.focus();
    await page.keyboard.press("Tab");
    await expect(expand).toHaveAccessibleName(l.expand);
    await iconHint(expand);
    await page.keyboard.press("Enter");
    await expect(expand).toHaveAccessibleName(l.collapse);
    await expect(expand).toHaveAttribute("aria-expanded", "true");
    await expect(description).toHaveText(lengthy);
    expect(await description.evaluate(el => el.getClientRects().length > 0 && el.scrollWidth <= el.clientWidth && getComputedStyle(el).whiteSpace === "normal")).toBe(true);
    await expect(candidate.locator(".gsl-path")).toHaveText(fixture.external);
    await expect(chosen).toBeChecked();
    await loadSearch.fill("no matching query");
    await loading.getByRole("button", { name: l.clearSearch, exact: true }).click();
    await expect(loadSearch).toBeFocused();
    await expect(loadSource).toHaveValue("claude");
    await loadSearch.fill("no matching query");
    await loading.getByRole("button", { name: l.clear }).press("Enter");
    await expect(loadSearch).toBeFocused();
    await expect(loadSource).toHaveValue("");
    await expect(chosen).toBeChecked();
    await expect(bulk).toHaveJSProperty("indeterminate", true);
    await loadingList.evaluate(el => { el.scrollTop = el.scrollHeight; });
    expect(await loadingList.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    for (const fixed of [loading.locator(".gsl-settings-toolbar"), loading.locator(".gsl-summary"), loading.locator("footer")]) await expect(fixed).toBeInViewport();
    await horizontallyContained(loadingList);
    await horizontallyContained(loading);
    await loadSource.selectOption("claude");
    await candidate.scrollIntoViewIfNeeded();
    await expect(candidate.locator(".gsl-path")).toBeInViewport();
    await page.mouse.move(0, 0);
    await saveShot("management-expanded");
    await loading.getByRole("button", { name: l.cancel, exact: true }).click();
    await expect(manage).toBeFocused();
    await expect(search).toHaveValue("delivery manual");
    await expect(scope).toHaveValue("global");
    await expect(source).toHaveValue("pidone");
    expect(await list.evaluate(el => el.scrollTop)).toBe(before);
    await manage.press("Enter");
    await expect(chosen).not.toBeChecked();
    await chosen.check();
    const save = loading.getByRole("button", { name: l.save, exact: true });
    await save.press("Enter");
    await expect(manage).toBeFocused();
    await expect(search).toHaveValue("delivery manual");
    await expect(scope).toHaveValue("global");
    await expect(source).toHaveValue("pidone");
    expect(await list.evaluate(el => el.scrollTop)).toBe(before);
    const persisted = await (await request.get("/api/skills/discovered")).json();
    expect(persisted.skills.filter((skill: { id: string }) => persisted.loadedIds.includes(skill.id)).map((skill: { name: string }) => skill.name)).toEqual(["external-guide"]);
    await name.focus();
    await page.keyboard.press("Enter");
    await expect(reader).toBeVisible();
    await expect(reader.locator(".ar-file-path")).toHaveText("SKILL.md");
    await expect(reader.getByRole("heading", { name: "field-guide-14", level: 1 })).toBeVisible();
    await expect(list).toBeHidden();
    await iconHint(panel.getByRole("button", { name: l.back }));
    await page.keyboard.press("Tab");
    await iconHint(panel.getByRole("button", { name: l.info }));
    await page.keyboard.press("Enter");
    await expect(panel.locator(".ar-origin")).toContainText("field-guide-14");
    await page.keyboard.press("Enter");
    const folder = panel.getByRole("button", { name: "references", exact: true });
    await folder.focus();
    await page.keyboard.press("Space");
    await panel.getByRole("button", { name: `${l.open} references/checklist.md` }).click();
    await expect(reader.getByRole("heading", { name: "Release checklist" })).toBeVisible();
    await horizontallyContained(panel);
    await horizontallyContained(panel.locator(".ar-reader-tree"));
    await horizontallyContained(reader);
    await saveShot("reader");
    await reader.getByRole("button", { name: l.edit, exact: true }).press("Enter");
    await expect(reader.getByRole("textbox")).toHaveValue(/Review the release notes/);
    await page.keyboard.press("Escape");
    await expect(name).toBeFocused();
    await expect(search).toHaveValue("delivery manual");
    await expect(scope).toHaveValue("global");
    await expect(source).toHaveValue("pidone");
    expect(await list.evaluate(el => el.scrollTop)).toBe(before);
    await expect(worker).toBeChecked();
    const roles = await (await request.get(`/api/projects/${fixture.id}/agent-resources`)).json();
    expect(roles.skills.find((skill: { id: string }) => skill.id === fixture.skillId).roles).toEqual(["worker"]);
    await page.keyboard.press("Escape");
    await expect(settingsOpener).toBeFocused();
  });
}

test("production home maintenance works without a model, reading no project assignments", async ({ page, request, fixture }, info) => {
  const requests: string[] = [];
  page.on("request", req => { if (/\/api\/projects\/[^/]+\//.test(new URL(req.url()).pathname)) requests.push(req.url()); });
  const models = await (await request.get("/api/model-settings")).json();
  await page.goto("/");
  await page.getByRole("button", { name: "稍后设置", exact: true }).click();
  await page.getByRole("button", { name: "全局设置", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "全局设置", exact: true });
  await panel.getByRole("tab", { name: "Skills", exact: true }).click();
  const manage = panel.getByRole("button", { name: "管理全局加载" });
  await manage.click();
  const external = panel.getByRole("checkbox", { name: /external-guide/ });
  await external.click();
  await page.keyboard.press("Escape");
  await expect(manage).toBeFocused();
  expect((await (await request.get("/api/skills/discovered")).json()).loadedIds).toEqual([]);
  await manage.click();
  await external.click();
  await panel.getByRole("button", { name: "保存更改" }).click();
  await expect(manage).toBeFocused();
  const source = panel.getByRole("combobox", { name: "来源" });
  await source.selectOption("claude");
  const field = panel.getByRole("button", { name: /external-guide/ });
  await expect(field).toHaveCount(1);
  await expect(field).toContainText("Claude + Shared (.agents)");
  await panel.getByRole("textbox", { name: labels.zh.search }).fill(fixture.external);
  await source.selectOption("shared");
  await expect(field).toHaveCount(1);
  await expect(panel.getByRole("checkbox")).toHaveCount(0);
  await field.click();
  await expect(panel.getByRole("heading", { name: "External field guide" })).toBeVisible();
  await panel.getByRole("button", { name: "来源与路径" }).click();
  await expect(panel.locator(".ar-origin")).toContainText(fixture.external);
  await panel.getByRole("button", { name: "references", exact: true }).click();
  await panel.getByRole("button", { name: "打开 references/notes.md" }).click();
  await expect(panel.getByRole("heading", { name: "External notes" })).toBeVisible();
  await expect(panel.getByRole("button", { name: /编辑|操作 Skill|新建文件/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await source.selectOption("");
  await panel.getByRole("textbox", { name: labels.zh.search }).clear();
  const picker = page.waitForEvent("filechooser");
  await panel.getByRole("button", { name: "选择 Skill 目录导入" }).click();
  await (await picker).setFiles(fixture.importDir);
  await expect(panel.getByText("directory-import 已导入，未分配给角色。")).toBeVisible();
  await panel.getByRole("button", { name: "新建 Skill", exact: true }).click();
  await panel.getByRole("textbox", { name: "Skill 名称" }).fill("created-at-home");
  await panel.getByRole("textbox", { name: "Skill 描述" }).fill("Created without a model.");
  await panel.getByRole("button", { name: "创建", exact: true }).click();
  await expect(panel.getByRole("button", { name: /created-at-home/ })).toBeVisible();
  const dir = process.env.PIDONE_DELIVERY_OUTPUT_DIR;
  if (dir) await mkdir(dir, { recursive: true });
  await page.screenshot({ path: dir ? join(dir, "skills-home-maintenance.png") : info.outputPath("home-maintenance.png") });
  expect(await (await request.get("/api/model-settings")).json()).toEqual(models);
  expect(requests).toEqual([]);
  const project = await (await request.get(`/api/projects/${fixture.id}/agent-resources`)).json();
  expect(project.skills.filter((s: { name: string }) => ["created-at-home", "directory-import"].includes(s.name))
    .map((s: { roles: string[] }) => s.roles)).toEqual([[], []]);
});

test("production reader can return after failure, retry, and recover focus after deletion", async ({ page, fixture }) => {
  await page.goto(`/projects/${fixture.id}`);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "设置", exact: true });
  await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  const url = `**/api/skills/${fixture.skillId}/file?**`;
  const fail = () => page.route(url, route => route.fulfill({ status: 500, json: { message: "fixture read failed" } }));
  await fail();
  const search = dialog.getByRole("textbox", { name: labels.zh.search });
  await search.fill("field-guide-14");
  const row = dialog.getByRole("button", { name: /查看 field-guide-14/ });
  await row.click();
  await expect(dialog.getByRole("alert")).toContainText("fixture read failed");
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
  await row.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("fixture read failed");
  await page.unroute(url);
  await dialog.getByRole("button", { name: labels.zh.retry }).click();
  await expect(dialog.getByRole("region", { name: labels.zh.read }).getByRole("heading", { name: "field-guide-14", level: 1 })).toBeVisible();
  await dialog.getByRole("button", { name: "操作 Skill field-guide-14" }).click();
  await page.getByRole("menuitem", { name: "删除 Skill", exact: true }).click();
  await page.getByRole("dialog", { name: /删除 Skill「field-guide-14」/ }).getByRole("button", { name: "删除 Skill", exact: true }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("field-guide-14");
  await expect(row).toHaveCount(0);
});
