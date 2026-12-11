import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

for (const width of [1280, 360]) for (const language of ["zh", "en"]) {
  test(`logs settings ${width} ${language}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 720 });
    let reads = 0, heads = 0;
    const tail = Array.from({ length: 100 }, (_, i) => `  line ${i}\n`).join("");
    await page.route("**/api/logs/tail", route => { reads++; return route.fulfill({ contentType: "text/plain", body: tail }); });
    await page.route("**/api/logs/export", route => {
      if (route.request().method() === "HEAD") {
        heads++;
        // A distinct HEAD name proves the download adopts the GET response instead.
        return route.fulfill({ status: 200, headers: { "Content-Disposition": 'attachment; filename="pidone-head.log"' } });
      }
      return route.continue();
    });
    await page.goto("/projects/P-000000000001");
    await page.getByRole("button", { name: "设置", exact: true }).click();
    if (language === "en") {
      await page.getByRole("tab", { name: "语言" }).click();
      await page.getByRole("combobox", { name: "语言" }).selectOption("en");
    }
    expect(reads).toBe(0);
    await page.getByRole("tab", { name: language === "en" ? "Diagnostics" : "诊断", exact: true }).click();
    expect(reads).toBe(0);
    const tab = page.getByRole("tab", { name: language === "en" ? "Service logs" : "服务日志", exact: true });
    await tab.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: language === "en" ? "Refresh" : "刷新", exact: true })).toBeInViewport();
    await expect(page.getByRole("button", { name: language === "en" ? "Export full log" : "导出完整日志" })).toBeInViewport();
    const output = page.locator(".logs-output");
    await expect(output).toHaveText(tail);
    expect(reads).toBe(1);
    expect(await output.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1);
    await output.evaluate(el => { el.scrollTop = 0; });
    expect(await output.evaluate(el => el.scrollTop)).toBe(0);
    expect(await output.evaluate(el => getComputedStyle(el).userSelect)).toBe("text");
    await page.getByRole("button", { name: language === "en" ? "Refresh" : "刷新", exact: true }).click();
    await expect.poll(() => reads).toBe(2);
    await expect.poll(() => output.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1);
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: language === "en" ? "Export full log" : "导出完整日志" }).click();
    const download = await downloadPromise;
    const filename = download.suggestedFilename();
    expect(heads).toBe(1);
    // Browser download navigations bypass request routing, so verify the adopted name's
    // contract and that the distinct HEAD name is not used.
    expect(filename).toMatch(/^pidone-\d{8}T\d{6}Z\.log$/);
    expect(filename).not.toBe("pidone-head.log");
    expect(await readFile((await download.path())!, "utf8")).toBe("browser fixture old output\n");
    await page.screenshot({ path: info.outputPath(`logs-${width}-${language}.png`) });
    await page.getByRole("tab", { name: language === "en" ? "Language" : "语言", exact: true }).click();
    await page.waitForTimeout(300);
    expect(reads).toBe(2);
    await page.keyboard.press("Escape");
  });
}

test("logs empty and failure states", async ({ page }) => {
  let tailStatus = 200, exportStatus = 404, incomplete = false;
  await page.route("**/api/logs/tail", route => route.fulfill({ status: tailStatus, body: "", headers: incomplete ? { "X-Log-Capture-Incomplete": "1" } : {} }));
  await page.route("**/api/logs/export", route => route.fulfill({ status: exportStatus }));
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "诊断", exact: true }).click();
  await page.getByRole("tab", { name: "服务日志", exact: true }).click();
  await expect(page.getByText("暂无日志。" )).toBeVisible();
  await page.getByRole("button", { name: "导出完整日志" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "无法导出日志" })).toBeVisible();
  incomplete = true;
  await page.getByRole("button", { name: "刷新", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "日志采集已中断" })).toBeVisible();
  tailStatus = 503; exportStatus = 503;
  await page.getByRole("button", { name: "刷新", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "无法读取日志" })).toBeVisible();
});
