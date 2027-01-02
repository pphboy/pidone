import { expect, test } from "@playwright/test";

test("project first save stays in global models, retains draft across scopes and protects keys", async ({ page, request }) => {
  await request.post("/__test/models/reset", { data: { unconfigured: true } });
  try {
    const model = await (await request.get("/__test/models/fixture")).json();
    await page.goto("/projects/P-000000000001");
    await page.getByRole("button", { name: "配置模型", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "设置", exact: true });
    await expect(dialog.getByRole("button", { name: "稍后设置" })).toHaveCount(0);
    await dialog.getByRole("textbox", { name: "API 地址" }).fill(model.baseUrl);
    await dialog.getByLabel("API Key", { exact: true }).fill(model.apiKey);
    await dialog.getByRole("textbox", { name: "模型 ID" }).fill(model.modelId);
    await dialog.getByRole("button", { name: "项目设置", exact: true }).click();
    await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
    await expect(dialog.getByLabel("API Key", { exact: true })).toHaveValue(model.apiKey);
    await dialog.getByRole("button", { name: "保存为默认模型" }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".model-settings-library-list")).toContainText(model.modelId);
    await dialog.locator(".model-settings-library-list button").first().click();
    await expect(dialog.getByLabel("API Key", { exact: true })).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "配置模型", exact: true })).toHaveCount(0);
  } finally { await request.post("/__test/models/reset", { data: {} }); }
});

for (const locale of ["zh", "en"] as const) {
  for (const width of [1280, 360, 390]) test(`scoped settings navigation ${locale} ${width}`, async ({ page }, info) => {
    const narrow = width < 701;
    const exportName = locale === "en" ? "Export tasks" : "导出任务";
    const exportRequests: string[] = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname.endsWith("/tasks/export")) exportRequests.push(request.method());
    });
    await page.setViewportSize({ width, height: 720 });
    if (locale === "en") await page.addInitScript(() => localStorage.setItem("pidone-language", "en"));
    await page.goto("/projects/P-000000000001");
    // Set language through the real control; storage keys are intentionally not assumed.
    let trigger = page.getByRole("button", { name: /^(设置|Settings)$/ });
    await expect(trigger).not.toHaveAttribute("title");
    await expect(trigger.locator("svg")).toHaveCount(1);
    await expect(trigger).toHaveText("");
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    const global = dialog.getByRole("button", { name: /^(全局设置|Global settings)$/ });
    await expect(dialog.getByRole("tab", { name: /^(模型用量|Model usage)$/ })).toHaveAttribute("aria-selected", "true");
    await global.click();
    await dialog.getByRole("tab", { name: /^(语言|Language)$/ }).click();
    await dialog.getByRole("combobox").selectOption(locale === "en" ? "en" : "zh-CN");
    const settingsName = locale === "en" ? "Settings" : "设置";
    const closeName = locale === "en" ? "Close settings" : "关闭设置";
    const close = dialog.getByRole("button", { name: closeName });
    await expect(close).not.toHaveAttribute("title", /.+/);
    await expect(close.locator("svg")).toHaveCount(1);
    await expect(close).toHaveText("");
    const nav = dialog.getByRole("tablist", { name: locale === "en" ? "Settings categories" : "设置分类" });
    const headingBox = await dialog.locator(".model-settings-heading").boundingBox();
    const titleBox = (await dialog.locator(".dialog-heading").boundingBox())!;
    const scopeBox = (await dialog.locator(".settings-scope-control").boundingBox())!;
    const closeBox = (await close.boundingBox())!;
    expect(titleBox.y).toBeLessThan(scopeBox.y + scopeBox.height);
    expect(scopeBox.y).toBeLessThan(closeBox.y + closeBox.height);
    expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(scopeBox.x + 1);
    expect(scopeBox.x + scopeBox.width).toBeLessThanOrEqual(closeBox.x + 1);
    expect(closeBox.width).toBeGreaterThanOrEqual(36);
    await close.hover();
    const hint = dialog.locator(".positioned-tool-hint");
    await expect(hint).toHaveText(closeName);
    await expect(hint).toBeVisible();
    await close.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();
    await expect(close).toHaveCSS('outline-style', /solid|auto/);
    const navBox = await nav.boundingBox();
    await expect(nav.getByRole("tab")).toHaveText(locale === "en" ? ["Models", "Skills", "MCP", "Appearance", "Notifications", "Language", "Service logs", "About"] : ["模型", "Skills", "MCP", "外观", "通知", "语言", "服务日志", "关于"]);
    await dialog.getByRole("button", { name: locale === "en" ? "Project settings" : "项目设置" }).click();
    await expect(nav.getByRole("tab")).toHaveText(locale === "en" ? ["Model usage", "Agent", "Trash", exportName] : ["模型用量", "Agent", "回收站", exportName]);
    const newHeadingBox = await dialog.locator(".model-settings-heading").boundingBox();
    const newNavBox = await nav.boundingBox();
    expect(newHeadingBox?.x).toBe(headingBox?.x); expect(newHeadingBox?.y).toBe(headingBox?.y);
    expect(newNavBox?.x).toBe(navBox?.x); expect(newNavBox?.y).toBe(navBox?.y);
    const usage = nav.getByRole("tab").first(); await usage.focus(); await page.keyboard.press(narrow ? "ArrowRight" : "ArrowDown");
    await expect(nav.getByRole("tab").nth(1)).toBeFocused();
    await page.keyboard.press("End");
    const last = nav.getByRole("tab", { name: exportName, exact: true });
    await expect(last).toBeFocused();
    await expect(last).toHaveCSS("outline-style", /solid|auto/);
    await expect(last).toHaveAttribute("aria-selected", "true");
    const panel = dialog.getByRole("tabpanel", { name: exportName, exact: true });
    await expect(last).toHaveAttribute("aria-controls", "settings-panel-records");
    await expect(panel).toHaveAttribute("aria-labelledby", "settings-tab-records");
    await expect(last.locator("svg.lucide-file-clock")).toHaveCount(1);
    await expect(panel.getByRole("button", { name: locale === "en" ? "Export ZIP" : "导出 ZIP", exact: true })).toBeVisible();
    await expect.poll(() => last.evaluate(el => {
      const box = el.getBoundingClientRect(), navBox = el.parentElement!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el.querySelector("span")!);
      const lines = range.getClientRects(), line = lines[0];
      return lines.length === 1 && !!line && line.left > box.left && line.right < box.right &&
        line.top > box.top && line.bottom < box.bottom && box.left >= navBox.left - 1 && box.right <= navBox.right + 1;
    })).toBe(true);
    await expect(last).toHaveCSS("background-color", await last.evaluate(el => {
      const probe = document.createElement("span");
      probe.style.backgroundColor = "var(--aw-selected)";
      el.append(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    }));
    if (!narrow) {
      const title = dialog.locator(".settings-current");
      await expect(title).toBeVisible();
      await expect(title).toHaveText(locale === "en" ? "Task execution records" : "任务执行记录");
    }
    await page.keyboard.press("Home");
    await expect(usage).toBeFocused();
    await expect(panel).toBeHidden();
    if (narrow) await expect.poll(() => usage.evaluate(el => { const a = el.getBoundingClientRect(), b = el.parentElement!.getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1; })).toBe(true);
    await last.click();
    await expect(last).toHaveAttribute("aria-selected", "true");
    await expect(panel).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath(`export-${locale}-${width}.png`), animations: "disabled" });
    expect(exportRequests).toEqual([]);
    await close.focus();
    await page.keyboard.press("Tab");
    await expect(dialog.locator(":focus-visible")).toHaveCount(1);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.locator(":focus-visible").dispatchEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    trigger = page.getByRole("button", { name: locale === "en" ? "Settings" : "设置", exact: true });
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Space");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: closeName }).click();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(dialog).toBeVisible();
    const backdrop = page.locator(".model-settings-overlay");
    await backdrop.click({ position: { x: 2, y: 2 } });
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  for (const width of [1280, 360]) test(`global model layout ${locale} ${width}`, async ({ page, request }, info) => {
    await request.post("/__test/models/reset", { data: { unconfigured: true } });
    const model = await (await request.get("/__test/models/fixture")).json();
    await page.setViewportSize({ width, height: width === 360 ? 820 : 720 });
    await page.goto("/projects/P-000000000001");
    await page.getByRole("button", { name: "配置模型", exact: true }).click();
    await page.getByRole("textbox", { name: "API 地址" }).fill(model.baseUrl);
    await page.getByLabel("API Key", { exact: true }).fill(model.apiKey);
    await page.getByRole("textbox", { name: "模型 ID" }).fill(model.modelId);
    await page.getByRole("button", { name: "保存为默认模型" }).click();
    await expect(page.locator(".model-settings-library")).toBeVisible();
    const longName = 'shared-super-long-model-identifier-with-many-segments-and-extra-detail';
    const urls = ['https://first-long-connection-address.example.test/very/long/path', 'https://second-long-connection-address.example.test/very/long/path'];
    for (const baseUrl of urls) {
      const current = await (await request.get('/api/model-settings')).json();
      const response = await request.post('/api/models', { data: { ...model, modelId: longName, baseUrl, expectedRevision: current.revision } });
      expect(response.ok()).toBeTruthy();
    }
    const seeded = await (await request.get('/api/model-settings')).json();
    const ids = urls.map(baseUrl => seeded.models.find((entry: {baseUrl:string}) => entry.baseUrl === baseUrl).id);
    expect(ids[0]).not.toBe(ids[1]);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
    if (locale === "en") {
      await dialog.getByRole("tab", { name: "语言" }).click();
      await dialog.getByRole("combobox").selectOption("en");
      await dialog.getByRole("tab", { name: "Models" }).click();
    }
    const library = dialog.locator(".model-settings-library");
    const assignment = dialog.locator(".model-settings-assignment");
    await expect(library).toBeVisible(); await expect(assignment).toBeVisible();
    const a = (await library.boundingBox())!, b = (await assignment.boundingBox())!;
    if (width === 360) expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 1);
    else { expect(b.x).toBeGreaterThanOrEqual(a.x + a.width - 1); expect(Math.abs(a.y - b.y)).toBeLessThan(2); }
    const add = library.getByRole("button", { name: locale === "en" ? "Add model" : "添加模型" });
    const edit = library.locator(".model-library-row button").first();
    await edit.click();
    await dialog.getByRole("button", { name: locale === "en" ? "Cancel" : "取消", exact: true }).click();
    await expect(edit).toBeFocused();
    await add.click();
    await dialog.getByRole("button", { name: locale === "en" ? "Cancel" : "取消", exact: true }).click();
    await expect(add).toBeFocused();
    for (const button of [add, edit]) {
      expect((await button.boundingBox())!.width).toBeGreaterThanOrEqual(36);
      await button.hover();
      await expect.poll(() => button.evaluate(el => getComputedStyle(el, '::after').content)).not.toBe('none');
      await button.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(button).toBeFocused();
      await expect(button).toHaveCSS('outline-style', /solid|auto/);
    }
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await dialog.screenshot({ path: info.outputPath(`model-${locale}-${width}.png`), animations: "disabled" });
    // The model panel must actually scroll while the window chrome remains fixed.
    if (width !== 360) await page.setViewportSize({ width, height: 420 });
    const panel = dialog.locator('#settings-panel-models');
    const fixed = [dialog, dialog.locator('.model-settings-heading'), dialog.locator('.settings-nav'), dialog.getByRole('button', { name: locale === 'en' ? 'Close settings' : '关闭设置' })];
    const before = await Promise.all(fixed.map(el => el.boundingBox()));
    await panel.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect.poll(() => panel.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    const after = await Promise.all(fixed.map(el => el.boundingBox()));
    expect(after).toEqual(before);
    if (width === 360) await dialog.screenshot({ path: info.outputPath(`assignments-${locale}-360.png`), animations: 'disabled' });
    const worker = dialog.getByRole('combobox', { name: locale === 'en' ? 'Worker model' : 'Worker 模型' });
    await worker.scrollIntoViewIfNeeded();
    const baseSelect = await worker.evaluate(() => CSS.supports('appearance: base-select'));
    const options = ids.map(id => worker.locator(`option[value="${id}"]`));
    for (let i = 0; i < options.length; i++) {
      await expect(options[i]!).toContainText(longName);
      await expect(options[i]!).toContainText(urls[i]!);
      await expect(options[i]!).toHaveAttribute('value', ids[i]);
    }
    if (baseSelect) {
      await worker.click();
      await expect(worker).toHaveCSS('appearance', 'base-select');
      await expect.poll(() => worker.evaluate(el => el.matches(':open'))).toBe(true);
      for (const option of options) expect(await option.locator('.model-option-text').evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().height > 28)).toBe(true);
      await options[1]!.click();
    } else {
      await worker.selectOption(ids[1]);
    }
    await expect.poll(async () => (await (await request.get('/api/model-settings')).json()).roles.worker).toBe(ids[1]);
    await expect(worker).toHaveValue(ids[1]);
    if (baseSelect) {
      await expect(worker.locator('selectedcontent .model-option-detail')).toBeHidden();
      await worker.click();
      await expect.poll(() => worker.evaluate(el => el.matches(':open'))).toBe(true);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
      await expect.poll(() => worker.evaluate(el => el.matches(':open'))).toBe(false);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: locale === 'en' ? 'Settings' : '设置', exact: true })).toBeFocused();
    await page.getByRole('button', { name: locale === 'en' ? 'Settings' : '设置', exact: true }).click();
    await dialog.getByRole('button', { name: locale === 'en' ? 'Global settings' : '全局设置', exact: true }).click();
    await expect(worker).toHaveValue(ids[1]);
    if (baseSelect) {
      await worker.click();
      await worker.locator('option[value=""]').click();
    } else await worker.selectOption('');
    await expect.poll(async () => (await (await request.get('/api/model-settings')).json()).roles).toEqual({main:null, taskLead:null, worker:null});
    for (const row of await dialog.locator(".model-settings-assignment-row").all()) {
      expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
  });
}
