import { expect, test, type Locator, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";

const project = "/projects/P-000000000001";
const api = "/api/projects/P-000000000001";
test.skip(process.env.PIDONE_PROTOTYPE_READER_PREVIEW !== "1", "Requires the isolated prototype reader preview seed");

function observeMutations(page: Page) {
  const writes: string[] = [];
  page.on("request", request => {
    if (request.url().includes(api) && ["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) writes.push(request.url());
  });
  return writes;
}

async function measureBar(bar: Locator) {
  return bar.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    const centerY = (rect: DOMRect) => rect.y + rect.height / 2;
    const controls = Array.from(node.querySelectorAll<HTMLElement>("button[aria-label], a[aria-label], select"))
      .filter(control => !!control.getClientRects().length)
      .map(control => {
        const rect = control.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(control);
        const mark = control.querySelector("svg")?.getBoundingClientRect() ?? range.getBoundingClientRect();
        return { label: control.getAttribute("aria-label"), width: rect.width, height: rect.height,
          left: rect.left, right: rect.right, centerError: centerY(rect) - centerY(bounds),
          markCenterError: mark.height ? centerY(mark) - centerY(bounds) : null };
      });
    return { height: bounds.height, left: bounds.left, right: bounds.right, controls, width: innerWidth,
      documentWidth: document.documentElement.scrollWidth };
  });
}

async function pointerHint(control: Locator, label: string) {
  const visibility = () => control.evaluate(node => getComputedStyle(node, "::after").visibility);
  expect(await visibility()).toBe("hidden");
  await control.hover();
  await expect.poll(() => control.evaluate(node => {
    const hint = getComputedStyle(node, "::after");
    return { text: hint.content, visible: hint.visibility, opacity: hint.opacity, intent: node.getAttribute("data-hover-intent") };
  })).toEqual({ text: JSON.stringify(label), visible: "visible", opacity: "1", intent: "pointer" });
}

function assertBar(metrics: Awaited<ReturnType<typeof measureBar>>, height: number, minTarget: number) {
  expect(metrics.height).toBe(height);
  expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.width);
  let right = metrics.left;
  for (const control of metrics.controls) {
    expect(control.left).toBeGreaterThanOrEqual(right - 1);
    expect(control.right, JSON.stringify(metrics)).toBeLessThanOrEqual(metrics.right + 1);
    expect(control.height).toBeGreaterThanOrEqual(minTarget);
    expect(control.width).toBeGreaterThanOrEqual(minTarget);
    expect(Math.abs(control.centerError)).toBeLessThan(1.5);
    if (control.markCenterError !== null) expect(Math.abs(control.markCenterError)).toBeLessThan(2);
    right = control.right;
  }
}

for (const language of ["zh", "en"]) test(`seeded task materials, desktop ${language}`, async ({ page, request }, info) => {
  const response = await request.get("/__test/prototype-reader/preview");
  expect(response.ok()).toBeTruthy();
  const fixture = await response.json();
  const zh = language === "zh";
  if (!zh) await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${project}?task=${fixture.task.id}`);
  const detail = page.getByRole("dialog", { name: zh ? "Task 详情" : "Task details" });
  await detail.locator(".task-material-row-prototype .task-material-button").first().click();
  const attachment = detail.locator(".prototype-attachment");
  await expect(attachment.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
  const frame = attachment.frameLocator("iframe");
  const writes = observeMutations(page);
  await frame.locator("#reader-input").fill("走查中的未提交输入");
  await frame.locator("#reader-toggle").click();
  await expect(frame.locator("#reader-view")).toHaveAttribute("data-view", "details");
  await page.mouse.move(0, 0);
  const tools = await measureBar(attachment.locator(".prototype-detail-bar"));
  assertBar(tools, 38, 32);
  expect(tools.controls.map(control => control.label)).toEqual(zh
    ? ["渲染效果", "只读源码", "内容比例", "刷新", "更多", "在新窗口打开", "放大阅读"]
    : ["Preview", "Read-only source", "Content zoom", "Refresh", "More", "Open in new window", "Expand reader"]);
  const modeGap = tools.controls[2]!.left - tools.controls[1]!.right;
  expect(modeGap).toBeGreaterThan(150);
  await page.screenshot({ path: info.outputPath("task-prototype-toolbar.png") });
  await pointerHint(attachment.getByRole("button", { name: zh ? "内容比例" : "Content zoom" }), zh ? "内容比例" : "Content zoom");
  await attachment.getByRole("button", { name: zh ? "只读源码" : "Read-only source" }).click();
  await attachment.getByRole("button", { name: "style.css" }).click();
  const pre = attachment.locator("pre");
  await expect(pre).toContainText("reader-section-120");
  const runLabel = zh ? "在新窗口运行原型" : "Run prototype in new window";
  await pointerHint(attachment.getByRole("link", { name: runLabel }), runLabel);
  const originalSize = await pre.evaluate(node => getComputedStyle(node).fontSize);
  const zoom = attachment.getByRole("button", { name: zh ? "内容比例" : "Content zoom" });
  await zoom.click();
  await attachment.getByRole("button", { name: "125%", exact: true }).click();
  await pre.evaluate(node => { node.scrollTop = 1900; });
  await attachment.locator("[data-reader-expand]").click();
  const modal = page.locator(".task-material-reader:modal");
  await expect(modal).toBeVisible();
  const modalTools = await measureBar(modal.locator(".prototype-detail-bar"));
  assertBar(modalTools, 38, 32);
  await expect(pre).toHaveCSS("font-size", originalSize);
  await expect(pre.locator("code")).toHaveCSS("zoom", "1.25");
  expect(await pre.evaluate(node => node.scrollTop)).toBe(1900);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath("task-source-centered.png") });
  await modal.getByRole("combobox", { name: zh ? "阅读资料" : "Reading material" }).selectOption("change");
  const file = modal.locator("button[data-change-file-path='notes/long-body.md']");
  await file.click();
  const body = modal.locator("[data-change-reader-body] .proposal-markdown");
  await expect(body).toContainText("WORKTREE-LONG-MARKDOWN");
  await expect(modal.locator("[data-reader-external]")).toHaveCount(0);
  const changeTools = await measureBar(modal.locator(".change-reader-head"));
  assertBar(changeTools, 38, 32);
  const fileMetrics = await file.evaluate(node => {
    const row = node.getBoundingClientRect(), icon = node.querySelector("svg")!.getBoundingClientRect();
    return { height: row.height, centerError: icon.y + icon.height / 2 - row.y - row.height / 2 };
  });
  expect(fileMetrics.height).toBe(26);
  expect(Math.abs(fileMetrics.centerError)).toBeLessThan(1);
  const textSize = await body.evaluate(node => getComputedStyle(node).fontSize);
  expect(parseFloat(textSize)).toBeGreaterThanOrEqual(14);
  const chapters = modal.getByRole("button", { name: zh ? "章节目录" : "Chapters" });
  await chapters.click();
  const chapterMenu = modal.locator(".change-reader-chapters:popover-open");
  await expect(chapterMenu).toBeVisible();
  const chapterHeights = await chapterMenu.getByRole("button").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height));
  expect(chapterHeights).toEqual(chapterHeights.map(() => 28));
  await page.screenshot({ path: info.outputPath("task-openspec-chapters.png") });
  await page.keyboard.press("Escape");
  await expect(chapters).toBeFocused();
  await expect(modal).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(detail.locator("[data-reader-expand]")).toBeFocused();
  await writeFile(info.outputPath("task-reader-measurements.json"), JSON.stringify({ language, tools, modalTools, changeTools, fileMetrics, chapterHeights, textSize, originalSize }, null, 2));
  expect(writes).toEqual([]);
});

test("seeded task long title and both opening actions at 360px and 390px touch sizes", async ({ browser, request }, info) => {
  const response = await request.get("/__test/prototype-reader/preview");
  expect(response.ok()).toBeTruthy();
  const fixture = await response.json();
  const contexts = [{ width: 360, locale: "zh-CN" }, { width: 390, locale: "en-US" }];
  for (const { width, locale } of contexts) {
    const zh = locale === "zh-CN";
    const long = fixture.task.prototypes.at(zh ? -2 : -1);
    const context = await browser.newContext({ viewport: { width, height: 800 }, locale, hasTouch: true });
    try {
      const page = await context.newPage();
      await page.goto(`${new URL(response.url()).origin}${project}?task=${fixture.task.id}`);
      const detail = page.getByRole("dialog", { name: zh ? "Task 详情" : "Task details" });
      const row = detail.locator(`[data-material-path="${long.path}"]`);
      await row.tap();
      const attachment = detail.locator(".prototype-attachment");
      const touchTarget = width === 360 ? 38 : 40;
      const tools = await measureBar(attachment.locator(".prototype-detail-bar"));
      assertBar(tools, 44, touchTarget);
      const expand = attachment.locator("[data-reader-expand]");
      await expand.tap();
      const modal = page.getByRole("dialog", { name: long.title });
      await expect(modal).toBeVisible();
      const bounds = (await modal.boundingBox())!;
      expect(bounds.width).toBe(width - 32);
      const switcher = modal.getByRole("combobox", { name: zh ? "阅读资料" : "Reading material" });
      await expect(switcher).toHaveAttribute("title", `${long.title} · v1`);
      const prototypeBar = await measureBar(modal.locator(".prototype-detail-bar"));
      assertBar(prototypeBar, 44, touchTarget);
      const external = modal.getByRole("link", { name: zh ? "在新窗口打开" : "Open in new window" });
      await expect(expand).toBeFocused();
      await expect(expand).not.toHaveAttribute("data-hover-intent", "pointer");
      await page.keyboard.press("Shift+Tab");
      await expect(external).toBeFocused();
      await expect(external).toHaveAttribute("data-hover-intent", "keyboard");
      const focus = await external.evaluate(node => ({
        hint: getComputedStyle(node, "::after").visibility,
        ring: getComputedStyle(node).outlineWidth,
      }));
      expect(focus).toEqual({ hint: "visible", ring: "2px" });
      expect(await expand.evaluate(node => getComputedStyle(node, "::after").visibility)).toBe("hidden");
      await page.screenshot({ path: info.outputPath(`task-prototype-touch-${width}.png`) });
      await switcher.tap();
      // When using the browser's customizable picker, Esc closes only the picker.
      if (await switcher.evaluate(node => node.matches(":open"))) {
        await page.keyboard.press("Escape");
        await expect.poll(() => switcher.evaluate(node => node.matches(":open"))).toBe(false);
        await expect(modal).toBeVisible();
      }
      await switcher.selectOption("change");
      const change = page.getByRole("dialog", { name: "OpenSpec Change" });
      await expect(change.locator("[data-change-reader-body]")).toContainText("WORKTREE-TODO-ONE");
      const changeBar = await measureBar(change.locator(".change-reader-head"));
      assertBar(changeBar, 44, touchTarget);
      const directory = change.locator("[data-change-directory-toggle]");
      await directory.tap();
      const file = change.locator("button[data-change-file-path='notes/long-body.md']");
      expect((await file.boundingBox())!.height).toBeGreaterThanOrEqual(36);
      await file.tap();
      await expect(change.locator("[data-change-reader-body]")).toContainText("WORKTREE-LONG-MARKDOWN");
      await expect(change.locator("[data-reader-external]")).toHaveCount(0);
      await writeFile(info.outputPath(`task-reader-touch-${width}.json`), JSON.stringify({ locale, focus, bounds, tools, prototypeBar, changeBar }, null, 2));
      await change.locator("[data-reader-expand]").tap();
      await expect(change).toHaveCount(0);
      await expect(detail.locator("[data-change-reader-body]")).toContainText("WORKTREE-LONG-MARKDOWN");
    } finally {
      await context.close();
    }
  }
});

test("seeded pending proposal, independent English Chat at 390px", async ({ page, request }, info) => {
  const response = await request.get("/__test/prototype-reader/preview");
  expect(response.ok()).toBeTruthy();
  const fixture = await response.json();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto(`${project}?chat=${fixture.session.id}`);
  const card = page.locator(`.question-card.goal-question[data-proposal-id="${fixture.pending.proposalId}"]`);
  await card.getByRole("button", { name: "View proposal", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: fixture.pending.title });
  const row = dialog.locator(".proposal-prototype-button").first();
  if (!await row.isVisible()) await dialog.locator("[data-change-directory-toggle]").click();
  await row.click();
  const attachment = dialog.locator(".prototype-attachment");
  await expect(attachment.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
  const frame = attachment.frameLocator("iframe");
  const writes = observeMutations(page);
  await frame.locator("#reader-input").fill("Unsubmitted walkthrough input");
  await frame.locator("#reader-toggle").click();
  await expect(frame.locator("#reader-view")).toHaveAttribute("data-view", "details");
  await expect(dialog.locator(".proposal-footer")).toBeVisible();
  await page.screenshot({ path: info.outputPath("proposal.png") });
  expect(writes).toEqual([]);
});

test("new Main message card in split Chat", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const created = await request.post(`${api}/sessions`, { data: { name: "隔离原型走查" } });
  expect(created.ok()).toBeTruthy();
  const session = await created.json();
  await page.goto(`${project}?chat=${session.id}`);
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("fixture:visual-preview");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const card = page.locator(".vp-html-card");
  const frame = card.frameLocator("iframe");
  await expect(frame.locator("#reader-input")).toBeVisible();
  const writes = observeMutations(page);
  await frame.locator("#reader-input").fill("未提交的原型输入");
  await frame.getByRole("button", { name: "查看日志" }).click();
  await expect(frame.getByText("测试已通过")).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await expect(separator).toBeVisible();
  await card.getByRole("button", { name: "放大预览" }).click();
  const modal = card.getByRole("dialog");
  const bounds = (await modal.boundingBox())!;
  expect(bounds).toMatchObject({ x: 200, y: 90, width: 1040, height: 720 });
  await page.screenshot({ path: info.outputPath("chat-dialog-split.png") });
  const popup = await Promise.all([page.waitForEvent("popup"), modal.getByRole("link", { name: "在新窗口打开" }).click()]).then(([popup]) => popup);
  await expect(popup.frameLocator("iframe").getByText("测试已通过")).toBeVisible();
  await expect(popup.frameLocator("iframe").locator("#reader-input")).toHaveValue("");
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await expect(popup.locator(".vp-toolbar, .vp-choices, .prototype-detail-bar")).toHaveCount(0);
  await popup.screenshot({ path: info.outputPath("chat-real-external-window.png") });
  await popup.close();
  await expect(modal).toBeVisible();
  await expect(frame.locator("#reader-input")).toHaveValue("未提交的原型输入");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(page.locator('.question-card[aria-label="待回答的问题"]')).toBeVisible();
  await expect(page.locator('.message.user', { hasText: "fixture:visual-preview" })).toHaveCount(1);
  expect(writes).toEqual([]);
});
