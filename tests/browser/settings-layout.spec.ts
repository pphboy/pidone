import { expect, test } from "@playwright/test";

for (const locale of ["zh-CN", "en-US"]) {
  for (const width of [1280, 360]) {
    test(`settings layout and navigation ${locale} ${width}`, async ({ page, request }, info) => {
      expect((await request.post("/__test/models/reset", { data: {} })).ok()).toBe(true);
      const model = await (await request.get("/__test/models/fixture")).json();
      model.modelId = "fixture-model-with-a-long-name-to-exercise-select-alignment";
      const settings = await (await request.get("/api/projects/P-000000000001/model-settings")).json();
      expect((await request.post("/api/projects/P-000000000001/models", { data: { ...model, expectedRevision: settings.revision } })).ok()).toBe(true);
      await page.setViewportSize({ width, height: 720 });
      await page.goto("/projects/P-000000000001");
      // Set the browser preference before opening settings, without relying on saved state.
      if (locale === "en-US") {
        await page.getByRole("button", { name: "设置", exact: true }).click();
        await page.getByRole("tab", { name: "语言", exact: true }).click();
        await page.getByRole("combobox", { name: "语言", exact: true }).selectOption("en");
        await page.keyboard.press("Escape");
      }
      const trigger = page.getByRole("button", { name: locale === "en-US" ? "Settings" : "设置", exact: true });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: locale === "en-US" ? "Settings" : "设置", exact: true });
      const nav = dialog.getByRole("tablist", { name: locale === "en-US" ? "Settings categories" : "设置分类", exact: true });
      const tabs = nav.getByRole("tab");
      const supportsCustomPicker = await page.evaluate(() => CSS.supports("appearance: base-select") && CSS.supports("selector(::picker(select))"));
      await expect(tabs).toHaveText(locale === "en-US"
        ? ["Models", "Skills", "Agent", "Notifications", "Trash", "Language", "Diagnostics"]
        : ["模型", "Skills", "Agent", "通知", "回收站", "语言", "诊断"]);
      await expect(dialog.locator(".model-settings-columns")).toBeVisible();
      await expect(dialog.locator(".model-settings-library-list")).toContainText(model.modelId);
      await expect(dialog.locator(".model-settings-assignment select").first()).toBeVisible();
      const assignments = await dialog.locator(".model-settings-assignment select").evaluateAll(nodes => nodes.map(node => {
        const { left, right, height } = node.getBoundingClientRect();
        return { left, right, height };
      }));
      expect(assignments).toHaveLength(4);
      expect(new Set(assignments.map(item => item.left)).size).toBe(1);
      expect(new Set(assignments.map(item => item.right)).size).toBe(1);
      expect(new Set(assignments.map(item => item.height)).size).toBe(1);
      const columns = await dialog.locator(".model-settings-columns > section").evaluateAll(nodes => nodes.map(node => {
        const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, bottom: r.bottom };
      }));
      if (width === 360) expect(columns[1]!.y).toBeGreaterThanOrEqual(columns[0]!.bottom - 1);
      else { expect(Math.abs(columns[0]!.y - columns[1]!.y)).toBeLessThan(2); expect(columns[1]!.x).toBeGreaterThan(columns[0]!.x); }
      await page.screenshot({ path: info.outputPath(`settings-${locale}-${width}.png`) });
      if (supportsCustomPicker) {
        const defaultModel = dialog.getByRole("combobox", { name: locale === "en-US" ? "Default model" : "默认模型", exact: true });
        await defaultModel.click();
        const selectedOption = dialog.locator("select:open option:checked");
        await expect(selectedOption).toContainText(model.modelId);
        const layout = await selectedOption.evaluate(option => {
          const bounds = option.getBoundingClientRect();
          const text = document.createRange();
          text.selectNodeContents(option);
          const lines = Array.from(text.getClientRects()).filter(rect => rect.width > 0);
          const select = option.closest("select")!;
          const optionTextStarts = Array.from(select.options).map(item => {
            const label = document.createRange();
            label.selectNodeContents(item);
            return label.getBoundingClientRect().left;
          });
          const icons = [
            getComputedStyle(select, "::picker-icon"),
            getComputedStyle(option, "::checkmark"),
          ].map(icon => ({
            square: icon.width === icon.height && parseFloat(icon.width) > 0,
            svg: icon.maskImage.includes("data:image/svg+xml"),
          }));
          return {
            lineCount: lines.length,
            fits: lines.every(line => line.left >= bounds.left - 1 && line.right <= bounds.right + 1),
            textAlignment: Math.max(...optionTextStarts) - Math.min(...optionTextStarts),
            icons,
          };
        });
        expect(layout.lineCount).toBeGreaterThan(1);
        expect(layout.fits).toBe(true);
        expect(layout.textAlignment).toBeLessThanOrEqual(1);
        expect(layout.icons).toEqual([{ square: true, svg: true }, { square: true, svg: true }]);
        await page.keyboard.press("Escape");
        await expect(defaultModel).toBeFocused();
      }
      const heading = dialog.locator(".model-settings-heading");
      const close = heading.getByRole("button");
      await expect(heading).toHaveCSS("height", "36px");
      await expect(heading).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await expect(heading).toHaveCSS("border-bottom-width", "0px");
      const baseline = await Promise.all([dialog.boundingBox(), heading.boundingBox(), close.boundingBox(), nav.boundingBox()]);
      const geometry = await tabs.evaluateAll(nodes => nodes.map(node => {
        const button = node.getBoundingClientRect(), icon = node.querySelector("svg")!.getBoundingClientRect(), label = node.querySelector("span")!;
        return { y: button.y, icon: icon.width, labelWidth: label.getBoundingClientRect().width, labelScroll: label.scrollWidth, height: label.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(label).lineHeight) };
      }));
      for (const item of geometry) {
        expect(item.icon).toBeCloseTo(15, 0);
        expect(item.labelScroll).toBeLessThanOrEqual(item.labelWidth + 1);
        expect(item.height).toBeLessThanOrEqual(item.lineHeight + 1);
      }
      if (width === 360) {
        expect(new Set(geometry.map(item => item.y)).size).toBe(1);
        expect(await nav.evaluate(el => el.scrollWidth)).toBeGreaterThan(await nav.evaluate(el => el.clientWidth));
        await nav.hover();
        await page.mouse.wheel(500, 0);
        await expect.poll(() => nav.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
        await page.mouse.wheel(-500, 0);
        await expect.poll(() => nav.evaluate(el => el.scrollLeft)).toBe(0);
      }
      await tabs.nth(3).click();
      await page.screenshot({ path: info.outputPath(`settings-notifications-${locale}-${width}.png`) });
      for (let i = 0; i < 7; i++) {
        await tabs.nth(i).click();
        expect(await Promise.all([dialog.boundingBox(), heading.boundingBox(), close.boundingBox(), nav.boundingBox()])).toEqual(baseline);
        for (const element of [dialog, dialog.locator(".settings-content")]) {
          const dimensions = await element.evaluate(el => ({ scroll: el.scrollWidth, client: el.clientWidth }));
          expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
        }
      }
      await tabs.first().focus();
      await page.keyboard.press("End");
      await expect(tabs.last()).toBeFocused();
      await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
      if (width === 360) {
        const visibility = await tabs.last().evaluate(el => {
          const tab = el.getBoundingClientRect(), nav = el.parentElement!.getBoundingClientRect();
          return tab.left >= nav.left - 1 && tab.right <= nav.right + 1;
        });
        expect(visibility).toBe(true);
      }
      await expect(dialog.getByRole("heading", { name: locale === "en-US" ? "Diagnostics" : "诊断", exact: true })).toBeVisible();
      await expect(dialog.getByText(locale === "en-US"
        ? "View PiDone process logs or export task execution records for this project."
        : "查看 PiDone 进程服务日志，或导出当前项目任务执行记录。", { exact: true })).toBeVisible();
      const taskTab = dialog.getByRole("tab", { name: locale === "en-US" ? "Task execution records" : "任务执行记录", exact: true });
      const logTab = dialog.getByRole("tab", { name: locale === "en-US" ? "Service logs" : "服务日志", exact: true });
      await expect(taskTab).toHaveAttribute("aria-selected", "true");
      await taskTab.focus();
      await page.keyboard.press("ArrowRight");
      await expect(logTab).toBeFocused();
      await expect(logTab).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Home");
      await expect(taskTab).toBeFocused();
      await page.keyboard.press("End");
      await expect(logTab).toBeFocused();
      await page.keyboard.press("ArrowLeft");
      await expect(taskTab).toBeFocused();
      await dialog.getByRole("tab", { name: locale === "en-US" ? "Language" : "语言", exact: true }).click();
      const language = dialog.getByRole("combobox", { name: locale === "en-US" ? "Language" : "语言", exact: true });
      await expect(language).toBeVisible();
      await expect(dialog.getByRole("heading", { name: locale === "en-US" ? "Language" : "语言", exact: true })).toBeVisible();
      await expect(language.locator("option")).toHaveText(locale === "en-US"
        ? ["Follow browser", "简体中文", "English"] : ["跟随浏览器", "简体中文", "English"]);
      await language.focus();
      await expect(language).toBeFocused();
      await page.screenshot({ path: info.outputPath(`settings-language-${locale}-${width}.png`) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(close).toBeInViewport();
      if (supportsCustomPicker) {
        await language.click();
        await expect(dialog.locator("select:open")).toHaveCount(1);
        const alignment = await language.evaluate(control => {
          const option = control.querySelector("option:checked")!;
          const text = document.createRange();
          text.selectNodeContents(option);
          const triggerStyle = getComputedStyle(control);
          return text.getBoundingClientRect().left - control.getBoundingClientRect().left
            - parseFloat(triggerStyle.borderLeftWidth) - parseFloat(triggerStyle.paddingLeft);
        });
        expect(Math.abs(alignment)).toBeLessThanOrEqual(1);
        await page.keyboard.press("Escape");
        await expect(dialog).toBeVisible();
        await expect(dialog.locator("select:open")).toHaveCount(0);
        await expect(language).toBeFocused();
      }
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      expect((await request.post("/__test/models/reset", { data: {} })).ok()).toBe(true);
    });
  }
}
