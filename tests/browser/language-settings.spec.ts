import { expect, test } from "@playwright/test";

test.use({ locale: "en-US" });

test("detects preferences, persists overrides and preserves a draft", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "languages", { configurable: true, get: () => ["fr-FR", "zh-TW", "en-US"] });
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  const draft = page.getByRole("textbox", { name: "输入消息", exact: true });
  await draft.fill("draft 草稿");
  await page.getByLabel("选择附件", { exact: true }).setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("attachment") });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "语言 / Language" }).click();
  const language = page.getByRole("combobox", { name: "语言 / Language" });
  await expect(language.locator("option")).toHaveCount(3);
  await language.selectOption("en");
  await expect(page.getByRole("tab", { name: "语言 / Language" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Enter message", exact: true })).toHaveJSProperty("textContent", "draft 草稿");
  await expect(page.getByRole("button", { name: "Remove attachment draft.txt" })).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "语言 / Language" }).click();
  await page.getByRole("combobox", { name: "语言 / Language" }).selectOption("auto");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
});

test("keeps the draft while switching and supports narrow keyboard navigation", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto("/");
  const draft = page.getByRole("textbox").first();
  await draft.fill("unsent draft");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const tab = page.getByRole("tab", { name: "Models", exact: true });
  await tab.focus();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "语言 / Language" })).toBeFocused();
  const select = page.getByRole("combobox", { name: "语言 / Language" });
  await select.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await expect(select).toHaveValue("zh-CN");
  await page.keyboard.press("Escape");
  await expect(draft).toHaveJSProperty("textContent", "unsent draft");
});

test("reports blocked storage without preventing a switch", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("Blocked", "SecurityError"); } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "语言 / Language" }).click();
  await expect(page.getByRole("status").filter({ hasText: "could not be saved" })).toBeVisible();
  await page.getByRole("combobox", { name: "语言 / Language" }).selectOption("zh-CN");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
});

test("falls back to English for unsupported browser languages", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "languages", { configurable: true, get: () => ["fr-FR", "de-DE"] }));
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});
