import { expect, test } from "@playwright/test";
import type { Task } from "../../src/shared/contracts";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

for (const locale of ["zh-CN", "en-US"]) for (const width of [1440, 360]) {
  test.describe(`${locale} ${width}`, () => {
    test.use({ locale, permissions: ["clipboard-read", "clipboard-write"], hasTouch: true });
    test("copies actual identifiers independently and preserves navigation", async ({ page, request }, info) => {
      const response = await request.post("/__test/task-identifiers/setup");
      expect(response.ok()).toBeTruthy();
      const { semantic, legacy } = await response.json() as { semantic: Task; legacy: Task };
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/projects/P-000000000001");
      const zh = locale === "zh-CN";
      const card = page.locator(`[data-task-id="${semantic.id}"]`);
      await expect(card.locator(".card-identity")).toHaveText(semantic.id);
      await page.screenshot({ path: info.outputPath("semantic-board.png") });
      const copyCard = card.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" });
      await copyCard.hover();
      await expect(card.locator(".identity-tip")).toBeVisible();
      await page.mouse.move(0, 0);
      await page.keyboard.press("Tab");
      await copyCard.focus();
      expect(await copyCard.evaluate(el => el.matches(":focus-visible"))).toBe(true);
      await expect(card.locator(".identity-tip")).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(card.locator('[role="status"]')).toContainText(zh ? "已复制" : "copied");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(semantic.id);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.goto(`/projects/P-000000000001?task=${encodeURIComponent(semantic.id)}`);
      const detail = page.getByRole("dialog", { name: zh ? "Task 详情" : "Task details" });
      await expect(detail.locator(".identity-row code")).toHaveText([semantic.id]);
      await expect(detail.getByRole("button", { name: /复制 Change Name|Copy Change Name/i })).toHaveCount(0);
      await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
      await page.mouse.move(0, 0);
      const heading = detail.locator(".dialog-heading h2");
      const actions = detail.locator(".drawer-heading").locator(".task-header-chat, .task-delete-trigger, .sheet-close");
      await expect(actions).toHaveCount(3);
      const geometry = await actions.evaluateAll(nodes => nodes.map(node => {
        const rect = node.getBoundingClientRect();
        const svg = node.querySelector("svg")!.getBoundingClientRect();
        const style = getComputedStyle(node);
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, svg: svg.width, color: style.color, background: style.backgroundColor, border: style.borderWidth, radius: style.borderRadius };
      }));
      const expectedSize = width === 360 ? 40 : 32;
      for (const action of geometry) {
        expect(action.width).toBe(expectedSize);
        expect(action.height).toBe(expectedSize);
        expect(action.svg).toBe(width === 360 ? 17 : 16);
        expect(action.color).toBe(geometry[0]!.color);
        expect(action.background).toBe("rgba(0, 0, 0, 0)");
        expect(action.border).toBe("0px");
      }
      for (let i = 1; i < geometry.length; i++) {
        expect(geometry[i]!.x - geometry[i - 1]!.x - expectedSize).toBe(width === 360 ? 2 : 4);
        expect(geometry[i]!.y).toBe(geometry[0]!.y);
      }
      const headingBox = (await heading.boundingBox())!;
      expect(headingBox.x + headingBox.width).toBeLessThanOrEqual(geometry[0]!.x);
      expect(Math.abs(headingBox.y + headingBox.height / 2 - geometry[0]!.y - expectedSize / 2)).toBeLessThanOrEqual(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const screenshot = `task-header-${locale}-${width}.png`;
      if (process.env.PIDONE_DELIVERY_OUTPUT_DIR) await mkdir(process.env.PIDONE_DELIVERY_OUTPUT_DIR, { recursive: true });
      await page.screenshot({ path: process.env.PIDONE_DELIVERY_OUTPUT_DIR ? join(process.env.PIDONE_DELIVERY_OUTPUT_DIR, screenshot) : info.outputPath(screenshot), animations: "disabled" });
      await expect(heading).toHaveText(semantic.title);
      expect(await heading.evaluate(el => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeGreaterThan(1.5);
      const idLayout = await detail.locator(".identity-row code").evaluate(el => ({ height: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight), select: getComputedStyle(el).userSelect }));
      if (width === 360) expect(idLayout.height / idLayout.line).toBeGreaterThan(1.5);
      expect(idLayout.select).not.toBe("none");
      await detail.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" }).tap();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(semantic.id);
      await expect(detail.locator(".identity-row").nth(0).locator('[role="status"]')).toContainText(zh ? "已复制" : "copied");
      const box = await detail.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" }).boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(width === 360 ? 40 : 32);
      expect(box!.height).toBeGreaterThanOrEqual(width === 360 ? 40 : 32);
      await detail.getByRole("button", { name: zh ? "查看 OpenSpec Change" : "View OpenSpec Change" }).click();
      await expect(detail.locator("[data-change-reader]")).toBeVisible();
      await page.screenshot({ path: info.outputPath("semantic-detail.png") });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.goto("/projects/P-000000000001");
      const legacyCard = page.locator(`[data-task-id="${legacy.id}"]`);
      await legacyCard.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(legacy.id);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.goto(`/projects/P-000000000001?task=${encodeURIComponent(legacy.id)}`);
      await expect(detail.locator(".identity-row code")).toHaveText([legacy.id]);
      await expect(detail.locator(".dialog-heading h2")).toHaveText(legacy.title);
      if (width === 1440) expect(await detail.locator(".dialog-heading h2").evaluate(el => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThan(1.5);
      await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
      await page.mouse.move(0, 0);
      await page.screenshot({ path: process.env.PIDONE_DELIVERY_OUTPUT_DIR ? join(process.env.PIDONE_DELIVERY_OUTPUT_DIR, `task-header-short-${locale}-${width}.png`) : info.outputPath(`task-header-short-${locale}-${width}.png`), animations: "disabled" });
      for (const action of await detail.locator(".drawer-heading").locator(".task-header-chat, .task-delete-trigger, .sheet-close").all()) {
        await expect(action).not.toHaveAttribute("title", /.+/);
        const tip = await action.getAttribute("data-tooltip");
        expect(tip).toBeTruthy();
        await action.hover();
        expect(await action.evaluate(el => getComputedStyle(el, "::after").content)).toContain(tip);
        const hoverColor = await action.evaluate(el => getComputedStyle(el).color);
        await page.mouse.move(0, 0);
        await action.focus();
        const state = await action.evaluate(el => ({ focus: el.matches(":focus-visible"), outline: getComputedStyle(el).outlineStyle, color: getComputedStyle(el).color, danger: getComputedStyle(el).getPropertyValue("--aw-danger").trim(), tip: getComputedStyle(el, "::after").content }));
        expect(state.focus).toBe(true);
        expect(state.outline).not.toBe("none");
        expect(state.tip).toContain(tip);
        const dangerColor = await action.evaluate(el => { const probe = document.createElement("span"); probe.style.color = "var(--aw-danger)"; el.appendChild(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; });
        if (await action.evaluate(el => el.classList.contains("task-delete-trigger"))) {
          expect(state.color).toBe(dangerColor);
          expect(hoverColor).toBe(dangerColor);
        } else {
          expect(state.color).not.toBe(dangerColor);
          expect(hoverColor).not.toBe(dangerColor);
        }
      }
      await detail.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(legacy.id);
      const beforeFailureUrl = page.url();
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } }));
      await detail.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" }).click();
      await expect(detail.locator(".identity-row").nth(0).locator('[role="status"]')).toContainText(zh ? "无法复制" : "Could not copy");
      await expect(detail).toBeVisible();
      expect(page.url()).toBe(beforeFailureUrl);
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined }));
      await detail.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" }).click();
      await expect(detail.locator(".identity-row").nth(0).locator('[role="status"]')).toContainText(zh ? "无法复制" : "Could not copy");
      await detail.getByRole("button", { name: zh ? "查看 OpenSpec Change" : "View OpenSpec Change" }).click();
      await expect(detail.locator("[data-change-reader]")).toBeVisible();
      await expect(detail.locator("[data-change-reader]")).toContainText("核对任务标识与 Change 材料");
      await page.goto("/projects/P-000000000001");
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } }));
      await legacyCard.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" }).click();
      await expect(legacyCard.locator('[role="status"]')).toContainText(zh ? "无法复制" : "Could not copy");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  });
}
