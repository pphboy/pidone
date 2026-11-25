import { expect, test } from "@playwright/test";

for (const locale of ["zh-CN", "en-US"]) {
  for (const width of [1280, 360]) {
    test(`settings layout and navigation ${locale} ${width}`, async ({ page, request }, info) => {
      expect((await request.post("/__test/models/reset", { data: {} })).ok()).toBe(true);
      const model = await (await request.get("/__test/models/fixture")).json();
      const settings = await (await request.get("/api/model-settings")).json();
      expect((await request.post("/api/models", { data: { ...model, expectedRevision: settings.revision } })).ok()).toBe(true);
      await page.setViewportSize({ width, height: 720 });
      await page.goto("/");
      // Set the browser preference before opening settings, without relying on saved state.
      if (locale === "en-US") {
        await page.getByRole("button", { name: "设置", exact: true }).click();
        await page.getByRole("tab", { name: "语言 / Language" }).click();
        await page.getByRole("combobox", { name: "语言 / Language" }).selectOption("en");
        await page.keyboard.press("Escape");
      }
      const trigger = page.getByRole("button", { name: locale === "en-US" ? "Settings" : "设置", exact: true });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: locale === "en-US" ? "Settings" : "设置", exact: true });
      const nav = dialog.getByRole("tablist");
      const tabs = nav.getByRole("tab");
      await expect(tabs).toHaveCount(6);
      await expect(dialog.locator(".model-settings-columns")).toBeVisible();
      await expect(dialog.locator(".model-settings-library-list")).toContainText(model.modelId);
      await expect(dialog.locator(".model-settings-assignment select").first()).toBeVisible();
      const columns = await dialog.locator(".model-settings-columns > section").evaluateAll(nodes => nodes.map(node => {
        const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, bottom: r.bottom };
      }));
      if (width === 360) expect(columns[1]!.y).toBeGreaterThanOrEqual(columns[0]!.bottom - 1);
      else { expect(Math.abs(columns[0]!.y - columns[1]!.y)).toBeLessThan(2); expect(columns[1]!.x).toBeGreaterThan(columns[0]!.x); }
      await page.screenshot({ path: info.outputPath(`settings-${locale}-${width}.png`) });
      const heading = dialog.locator(".model-settings-heading");
      const close = heading.getByRole("button");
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
      for (let i = 0; i < 6; i++) {
        await tabs.nth(i).click();
        expect(await Promise.all([dialog.boundingBox(), heading.boundingBox(), close.boundingBox(), nav.boundingBox()])).toEqual(baseline);
        for (const element of [dialog, dialog.locator(".settings-content")]) {
          const dimensions = await element.evaluate(el => ({ scroll: el.scrollWidth, client: el.clientWidth }));
          expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
        }
      }
      if (width === 360) {
        await tabs.first().focus();
        await page.keyboard.press("End");
        await expect(tabs.last()).toBeFocused();
        const visibility = await tabs.last().evaluate(el => {
          const tab = el.getBoundingClientRect(), nav = el.parentElement!.getBoundingClientRect();
          return tab.left >= nav.left - 1 && tab.right <= nav.right + 1;
        });
        expect(visibility).toBe(true);
      }
      const language = dialog.getByRole("combobox", { name: "语言 / Language" });
      await expect(language).toBeVisible();
      await language.focus();
      await expect(language).toBeFocused();
      await page.screenshot({ path: info.outputPath(`settings-language-${locale}-${width}.png`) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(close).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      expect((await request.post("/__test/models/reset", { data: {} })).ok()).toBe(true);
    });
  }
}
