import { chromium, expect, test as base } from "@playwright/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Opt-in: full Chromium supports extensions in new headless mode. This uses
// Chromium's own per-tab browser zoom, not CSS zoom or a resized CSS viewport.
export const test = process.env.PIDONE_DETAIL_REAL_ZOOM === "1" ? base.extend({
  context: async ({ baseURL }, use) => {
    const dir = await mkdtemp(join(tmpdir(), "pidone-detail-zoom-"));
    try {
      await writeFile(join(dir, "manifest.json"), JSON.stringify({
        manifest_version: 3, name: "PiDone detail zoom test", version: "1.0", permissions: ["tabs"],
        background: { service_worker: "zoom.js" },
      }));
      await writeFile(join(dir, "zoom.js"), `chrome.tabs.onUpdated.addListener((id, change, tab) => {
        if (change.status === "loading" && tab.url?.startsWith(${JSON.stringify(`${baseURL}/`)})) chrome.tabs.setZoom(id, 1.5);
      });`);
      const context = await chromium.launchPersistentContext(join(dir, "profile"), {
        channel: "chromium", baseURL, locale: "zh-CN", viewport: null,
        args: ["--window-size=1440,1000", `--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
      });
      try {
        if (!context.serviceWorkers().length) await context.waitForEvent("serviceworker", { timeout: 10_000 });
        await use(context);
      } finally { await context.close(); }
    } finally { await rm(dir, { recursive: true, force: true }); }
  },
}) : base;

export async function expectBrowserZoom(page: import("@playwright/test").Page) {
  if (process.env.PIDONE_DETAIL_REAL_ZOOM === "1") {
    await expect.poll(() => page.evaluate(() => ({ dpr: devicePixelRatio, width: innerWidth, scale: visualViewport?.scale })))
      .toEqual({ dpr: 1.5, width: 960, scale: 1 });
  }
}
