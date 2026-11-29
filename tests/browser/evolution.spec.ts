import { test, expect, type APIRequestContext } from "@playwright/test";
import type { EvolutionView } from "../../src/shared/contracts.js";
import { readFileSync } from "node:fs";

type Fixture = { a: string; b: string; active: string; paused: string; fresh: string; queued: string; broken: string; base: string; a1: string; mergedA: string };
async function setup(request: APIRequestContext): Promise<Fixture> {
  const response = await request.post("/__test/evolution/setup");
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
test.afterEach(async ({ request }) => { await request.post("/__test/evolution/cleanup"); });

test("frozen history opens with both latest sibling badges inside the 360px canvas", async ({ page, request }, testInfo) => {
  await setup(request);
  const fixture = JSON.parse(readFileSync("tests/fixtures/evolution-tree/history-820a580.json", "utf8"));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/snapshot", async route => {
    const response = await route.fetch();
    const snapshot = await response.json();
    await route.fulfill({ response, json: { ...snapshot, tasks: fixture.tasks, busySessionIds: [] } });
  });
  await page.route("**/api/evolution", route => route.fulfill({ json: fixture.evolution }));
  await page.goto("/");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const canvas = page.locator(".evolution-canvas");
  for (const title of ["按原型 A 统一设置弹窗控件与轻导航", "按原型第 3 版修正任务演进整张图"]) {
    const card = canvas.locator(".tree-task").filter({ hasText: title });
    await expect(card).toHaveCount(1);
    await expect.poll(() => card.evaluate(el => {
      const r = el.getBoundingClientRect(), c = el.closest(".evolution-canvas")!.getBoundingClientRect();
      return r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom && r.width >= 200;
    })).toBe(true);
  }
  await page.screenshot({ path: testInfo.outputPath("frozen-history-360.png") });
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 800 }]) {
  test(`unlinked execution is readable on first open at ${viewport.width}px`, async ({ page, request }, testInfo) => {
    const response = await request.post("/__test/evolution/unlinked-first", { data: { active: true } });
    expect(response.ok()).toBeTruthy();
    const fixture: Fixture = await response.json();
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: "任务演进", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "任务演进", exact: true });
    const card = sheet.locator(`.evolution-unlinked .tree-task[data-task-id="${fixture.queued}"]`);
    await expect(card).toContainText("执行中");
    const fullyVisible = await card.evaluate(el => {
      const r = el.getBoundingClientRect(), list = el.closest(".evolution-unlinked")!.getBoundingClientRect();
      return r.top >= list.top && r.bottom <= list.bottom && r.left >= list.left && r.right <= list.right && r.width >= 180 && r.height >= 46;
    });
    expect(fullyVisible).toBe(true);
    await expect(sheet.locator(`.evolution-world .tree-task[data-task-id="${fixture.queued}"]`)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`unlinked-first-${viewport.width}.png`) });
  });

  test(`without execution first view shows a real recent result at ${viewport.width}px`, async ({ page, request }) => {
    const response = await request.post("/__test/evolution/unlinked-first", { data: { active: false } });
    expect(response.ok()).toBeTruthy();
    const fixture: Fixture = await response.json();
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: "任务演进", exact: true }).click();
    const canvas = page.locator(".evolution-canvas");
    const card = canvas.locator(`.tree-task[data-task-id="${fixture.a}"]`);
    await expect(card).toBeAttached();
    await expect.poll(() => card.evaluate(el => {
      const r = el.getBoundingClientRect(), c = el.closest(".evolution-canvas")!.getBoundingClientRect();
      return r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom;
    })).toBe(true);
  });

  test(`initial history waits without temporary cards at ${viewport.width}px`, async ({ page, request }, testInfo) => {
    const fixture = await setup(request);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let reads = 0;
    await page.route("**/api/evolution", async route => {
      reads++;
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    });
    await page.goto("/");
    await expect(page.locator(`.task-card[data-task-id="${fixture.active}"]`)).toBeVisible();
    expect(reads).toBe(0);
    const trigger = page.getByRole("button", { name: "任务演进", exact: true });
    await trigger.click();
    const sheet = page.getByRole("dialog", { name: "任务演进", exact: true });
    const status = sheet.getByRole("status");
    await expect(status).toHaveText("正在读取演进记录…");
    await expect(sheet.locator(".tree-task,.evolution-canvas,.evolution-zoom,.evolution-empty")).toHaveCount(0);
    await expect(status.locator(".evolution-loading-indicator")).toHaveCSS("animation-name", "none");
    const centered = await sheet.locator(".evolution-content").evaluate(el => {
      const body = el.getBoundingClientRect(), status = el.querySelector('[role="status"]')!.getBoundingClientRect();
      return Math.abs(body.x + body.width / 2 - status.x - status.width / 2) < 2 && Math.abs(body.y + body.height / 2 - status.y - status.height / 2) < 4;
    });
    expect(centered).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`loading-${viewport.width}.png`) });
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await trigger.click();
    await expect(sheet.getByRole("status")).toBeVisible();
    await sheet.getByRole("button", { name: "关闭" }).click();
    await expect(sheet).toHaveCount(0);
    await trigger.click();
    release();
    await expect(sheet.locator(".evolution-canvas")).toBeVisible();
    await expect(sheet.locator(`.tree-task[data-task-id="${fixture.active}"]`)).toBeAttached();
    await expect(sheet.locator(`.evolution-unlinked .tree-task[data-task-id="${fixture.queued}"]`)).toBeAttached();
    await expect(sheet.locator(".evolution-loading")).toHaveCount(0);
    const canvas = sheet.locator(".evolution-canvas");
    const box = (await canvas.boundingBox())!;
    const before = await page.getByLabel("演进图缩放").innerText();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -160);
    await expect(page.getByLabel("演进图缩放")).not.toHaveText(before);
  });
}

for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 800 }]) {
  test(`window modes preserve the canvas and detail return at ${viewport.width}px`, async ({ page, request }) => {
    const fixture = await setup(request);
    await page.setViewportSize(viewport);
    await page.goto("/");
    const trigger = page.getByRole("button", { name: "任务演进", exact: true });
    await trigger.click();
    const sheet = page.getByRole("dialog", { name: "任务演进", exact: true });
    const canvas = sheet.locator(".evolution-canvas");
    await expect(canvas).toBeVisible();
    const expand = sheet.getByRole("button", { name: "放大窗口" });
    const full = sheet.getByRole("button", { name: "全屏", exact: true });
    await expect(expand).toHaveAttribute("title", "放大窗口");
    await expect(full).toHaveAttribute("title", "全屏");
    const close = sheet.locator(".sheet-close");
    await expect(sheet.locator(".evolution-heading button")).toHaveCount(3);
    expect(await sheet.locator(".evolution-heading button").evaluateAll(buttons => buttons.map(button => button.getAttribute("title")))).toEqual(["放大窗口", "全屏", "关闭"]);
    const normal = (await sheet.boundingBox())!;
    expect(normal.width).toBeLessThan(viewport.width);
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const position = () => canvas.evaluate(el => ({ x: el.scrollLeft - el.clientWidth, y: el.scrollTop - el.clientHeight }));
    await page.getByRole("button", { name: "放大演进图" }).click();
    const zoom = await page.getByLabel("演进图缩放").innerText();
    const before = await position();
    // Reach the title actions through keyboard navigation, not programmatic focus.
    for (let i = 0; i < 30 && !(await expand.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(expand).toBeFocused();
    await expect(expand).toHaveCSS("outline-style", "solid");
    await expect(expand).toHaveCSS("outline-width", "2px");
    expect(await expand.evaluate(el => el.matches(":focus-visible"))).toBe(true);
    await page.keyboard.press("Enter");
    await expect(sheet).toHaveClass(/evolution-sheet-expanded/);
    const enlarged = (await sheet.boundingBox())!;
    expect(enlarged.width).toBeLessThan(viewport.width);
    expect(enlarged.width).toBeGreaterThanOrEqual(normal.width);
    expect(enlarged.height).toBeGreaterThan(normal.height);
    await expect.poll(position).toEqual(before);
    await expect(page.getByLabel("演进图缩放")).toHaveText(zoom);
    await noOverflow();
    await page.keyboard.press("Tab");
    await expect(full).toBeFocused();
    expect(await full.evaluate(el => el.matches(":focus-visible"))).toBe(true);
    await expect(full).toHaveCSS("outline-width", "2px");
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    expect(await close.evaluate(el => el.matches(":focus-visible"))).toBe(true);
    await expect(close).toHaveCSS("outline-width", "2px");
    await page.keyboard.press("Shift+Tab");
    await expect(full).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(sheet).toHaveClass(/evolution-sheet-fullscreen/);
    await expect(sheet.getByRole("button", { name: "退出全屏" })).toBeFocused();
    await expect(expand).toHaveCount(0);
    const fullscreen = (await sheet.boundingBox())!;
    expect(Math.abs(fullscreen.x)).toBeLessThan(2);
    expect(Math.abs(fullscreen.y)).toBeLessThan(2);
    expect(Math.abs(fullscreen.width - viewport.width)).toBeLessThan(2);
    expect(Math.abs(fullscreen.height - viewport.height)).toBeLessThan(2);
    await expect.poll(position).toEqual(before);
    await noOverflow();
    const card = sheet.locator(`.tree-task[data-task-id="${fixture.active}"]`);
    await card.scrollIntoViewIfNeeded();
    const detailPosition = await canvas.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }));
    await card.focus(); await page.keyboard.press("Enter");
    await expect(page.locator(".task-details-sheet")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveClass(/evolution-sheet-fullscreen/);
    await expect(card).toBeFocused();
    await expect(page.getByLabel("演进图缩放")).toHaveText(zoom);
    await expect.poll(() => canvas.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }))).toEqual(detailPosition);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveClass(/evolution-sheet-expanded/);
    await page.keyboard.press("Escape");
    await expect(sheet).not.toHaveClass(/evolution-sheet-expanded|evolution-sheet-fullscreen/);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await full.click();
    await sheet.getByRole("button", { name: "退出全屏" }).click();
    await expect(sheet).not.toHaveClass(/evolution-sheet-expanded|evolution-sheet-fullscreen/);
    await expand.click(); await full.click();
    await sheet.locator(".sheet-close").click();
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(sheet).not.toHaveClass(/evolution-sheet-expanded|evolution-sheet-fullscreen/);
    await page.getByRole("button", { name: "适应画布" }).click();
    const bounds = (await canvas.boundingBox())!;
    await canvas.evaluate(el => { el.scrollLeft += 100; el.scrollTop += 100; });
    const panBefore = await canvas.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }));
    await page.mouse.move(bounds.x + 12, bounds.y + 12); await page.mouse.down();
    await page.mouse.move(bounds.x + 42, bounds.y + 32); await page.mouse.up();
    await expect.poll(() => canvas.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }))).not.toEqual(panBefore);
    await noOverflow();
  });
}

test("window actions expose English names and tooltips", async ({ page, request }) => {
  await setup(request);
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto("/");
  await page.getByRole("button", { name: "Task evolution", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Task evolution" });
  const expand = sheet.getByRole("button", { name: "Expand window" });
  await expect(expand).toHaveAttribute("title", "Expand window");
  await expand.click();
  await expect(sheet.getByRole("button", { name: "Restore window" })).toHaveAttribute("title", "Restore window");
  const full = sheet.getByRole("button", { name: "Full screen", exact: true });
  await expect(full).toHaveAttribute("title", "Full screen");
  await full.click();
  await expect(sheet.getByRole("button", { name: "Exit full screen" })).toHaveAttribute("title", "Exit full screen");
});

test("background history refresh retains the existing view", async ({ page, request }) => {
  const fixture = await setup(request);
  await page.goto("/");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "任务演进", exact: true });
  const canvas = sheet.locator(".evolution-canvas");
  await expect(canvas).toBeVisible();
  await page.getByRole("button", { name: "放大演进图" }).click();
  await canvas.evaluate(el => { el.scrollLeft = 100; el.scrollTop = 100; });
  const position = await canvas.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }));
  const zoom = await page.getByLabel("演进图缩放").innerText();
  let release!: () => void, requested!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { requested = resolve; });
  await page.route("**/api/evolution", async route => {
    const response = await route.fetch();
    requested();
    await gate;
    await route.fulfill({ response });
  });
  await request.post(`/__test/evolution/${fixture.active}/update`);
  await started;
  await expect(canvas).toBeVisible();
  await expect(sheet.locator(".evolution-loading")).toHaveCount(0);
  await expect(page.getByLabel("演进图缩放")).toHaveText(zoom);
  expect(await canvas.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }))).toEqual(position);
  release();
  await expect(sheet.locator(`.tree-task[data-task-id="${fixture.active}"]`)).toContainText("已暂停");
  await expect(page.getByLabel("演进图缩放")).toHaveText(zoom);
  await expect.poll(() => canvas.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }))).toEqual(position);
});

test("toolbar and wheel share zoom limits and keep the toolbar zoom centered", async ({ page, request }) => {
  await setup(request);
  await page.goto("/");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const canvas = page.locator(".evolution-canvas");
  const world = page.locator(".evolution-world");
  await expect(world).toBeVisible();
  const viewport = (await canvas.boundingBox())!;
  const x = viewport.x + viewport.width / 2, y = viewport.y + viewport.height / 2;
  const before = (await world.boundingBox())!;
  await page.getByRole("button", { name: "放大演进图" }).click();
  const after = (await world.boundingBox())!;
  const ratio = after.width / before.width;
  expect(Math.abs((x - before.x) * ratio - (x - after.x))).toBeLessThan(2);
  expect(Math.abs((y - before.y) * ratio - (y - after.y))).toBeLessThan(2);
  for (let i = 0; i < 16; i++) await page.getByRole("button", { name: "放大演进图" }).click();
  await expect(page.getByLabel("演进图缩放")).toHaveText("250%");
  await page.mouse.move(x, y); await page.mouse.wheel(0, -1000);
  await expect(page.getByLabel("演进图缩放")).toHaveText("250%");
  for (let i = 0; i < 24; i++) await page.getByRole("button", { name: "缩小演进图" }).click();
  await expect(page.getByLabel("演进图缩放")).toHaveText("12%");
  await page.mouse.move(x, y); await page.mouse.wheel(0, 1000);
  await expect(page.getByLabel("演进图缩放")).toHaveText("12%");
});

test("shared tree reads a real repository, hides engineering metadata and reuses board details", async ({ page, request }, testInfo) => {
  const fixture = await setup(request);
  const graph: EvolutionView = await (await request.get("/api/evolution")).json();
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  let graphReads = 0;
  page.on("request", req => { if (new URL(req.url()).pathname === "/api/evolution") graphReads++; });
  await page.goto("/");
  const boardCard = page.locator(`.task-card[data-task-id="${fixture.active}"]`);
  await expect(boardCard).toBeVisible();
  expect(graphReads).toBe(0);
  await boardCard.click();
  const details = page.locator(".task-details-sheet");
  await expect(details.getByText("1 / 2", { exact: true })).toBeVisible();
  const boardText = await details.innerText();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "任务演进", exact: true });
  const knownIds = new Set(graph.updates.map(node => node.id));
  const edgeCount = graph.updates.reduce((count, node) => count + node.parentIds.filter(id => knownIds.has(id)).length, 0);
  await expect(sheet.locator("path[data-from]")).toHaveCount(edgeCount);
  const compactHeader = await sheet.evaluate(element => {
    const header = element.querySelector(".evolution-heading")!.getBoundingClientRect();
    const canvas = element.querySelector(".evolution-canvas")!.getBoundingClientRect();
    return { height: header.height, canvasOffset: canvas.top - element.getBoundingClientRect().top };
  });
  expect(compactHeader.height).toBe(36);
  expect(compactHeader.canvasOffset).toBeLessThanOrEqual(56);
  await expect(sheet.locator(".evolution-direction,.evolution-toolbar")).toHaveCount(0);
  await expect(sheet).not.toContainText(/过去|现在|滚轮缩放|拖动画布/);
  const overlay = await sheet.getByRole("group", { name: "画布缩放" }).boundingBox();
  const viewport = await sheet.locator(".evolution-canvas").boundingBox();
  expect(overlay!.x).toBeGreaterThanOrEqual(viewport!.x);
  expect(overlay!.y).toBeGreaterThanOrEqual(viewport!.y);
  expect(overlay!.x + overlay!.width).toBeLessThanOrEqual(viewport!.x + viewport!.width);
  expect(overlay!.y + overlay!.height).toBeLessThanOrEqual(viewport!.y + viewport!.height);
  await expect(sheet.locator(".evolution-update,.evolution-update-label")).toHaveCount(0);
  await expect(sheet).not.toContainText(/界面改动|进度记录|资料归档|任务成果已交付|当前成果|条记录/);
  expect(graphReads).toBeGreaterThan(0);
  await expect(sheet.locator(`[data-time-id="${fixture.base}"]`)).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("evolution-overview.png") });
  const ids = new Set(graph.updates.map(node => node.id));
  for (const node of graph.updates) for (const parent of node.parentIds) if (ids.has(parent))
    await expect(sheet.locator(`path[data-from="${parent}"][data-to="${node.id}"]`)).toHaveCount(1);
  const occluded = await sheet.evaluate(element => {
    const cards = [...element.querySelectorAll(".evolution-world .tree-task")].map(node => node.getBoundingClientRect());
    return [...element.querySelectorAll<SVGPathElement>("path[data-from]")].some(path => {
      const matrix = path.getScreenCTM()!;
      for (let step = 0; step <= 160; step++) {
        const point = path.getPointAtLength(path.getTotalLength() * step / 160).matrixTransform(matrix);
        if (cards.some(card => point.x > card.left + 1 && point.x < card.right - 1 && point.y > card.top + 1 && point.y < card.bottom - 1)) return true;
      }
      return false;
    });
  });
  expect(occluded).toBe(false);
  await expect(sheet.getByText("更新详情", { exact: true })).toHaveCount(0);
  await expect(sheet.locator("button[data-update-id],button[data-time-id]")).toHaveCount(0);
  const generated = await sheet.locator(".evolution-time").evaluateAll(nodes => nodes.map(node => [node.textContent, node.getAttribute("title"), node.getAttribute("aria-label")].join(" ")).join("\n"));
  expect(generated).not.toMatch(/Git|worktree|commit|HEAD|SHA|[a-f0-9]{40}/i);
  await expect(sheet.locator(`.tree-task[data-task-id="${fixture.b}"] .evolution-task-status`)).toHaveText("执行中");
  await expect(sheet.locator(`.tree-task[data-task-id="${fixture.a}"] .evolution-task-status`)).toHaveText("已交付");
  await expect(sheet.locator(`.tree-task[data-task-id="${fixture.broken}"]`)).toContainText("历史暂不可用");
  await expect(sheet.locator(`.tree-task[data-task-id="${fixture.fresh}"]`)).toBeAttached();
  await expect(sheet.locator(`.tree-task[data-task-id="${fixture.queued}"]`)).toContainText("待开始");
  const card = sheet.locator(`.tree-task[data-task-id="${fixture.active}"]`);
  await expect(card).toContainText("Git 标题保留");
  await expect(card).not.toContainText(/承接|条记录/);
  const textFitsCard = await card.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return [...node.querySelectorAll("strong,.evolution-task-meta,.evolution-related")].every(child => {
      const rect = child.getBoundingClientRect();
      return rect.bottom <= bounds.bottom + 1 && rect.right <= bounds.right + 1;
    });
  });
  expect(textFitsCard).toBe(true);
  const pan = sheet.locator(".evolution-canvas");
  const wheelBox = (await pan.boundingBox())!;
  const wheelX = Math.round(wheelBox.x + wheelBox.width * .61);
  const wheelY = Math.round(wheelBox.y + wheelBox.height * .47);
  const beforeWheel = await sheet.locator(".evolution-world").boundingBox();
  const beforeZoom = Number((await page.getByLabel("演进图缩放").innerText()).replace("%", ""));
  await page.mouse.move(wheelX, wheelY);
  await page.mouse.wheel(0, -160);
  await expect.poll(async () => Number((await page.getByLabel("演进图缩放").innerText()).replace("%", ""))).toBeGreaterThan(beforeZoom);
  const afterWheel = await sheet.locator(".evolution-world").boundingBox();
  const ratio = afterWheel!.width / beforeWheel!.width;
  expect(Math.abs((wheelX - beforeWheel!.x) * ratio - (wheelX - afterWheel!.x))).toBeLessThan(2);
  expect(Math.abs((wheelY - beforeWheel!.y) * ratio - (wheelY - afterWheel!.y))).toBeLessThan(2);
  await pan.evaluate(el => { el.scrollLeft = 100; el.scrollTop = 100; });
  const bounds = (await pan.boundingBox())!;
  await page.mouse.move(bounds.x + 16, bounds.y + 16); await page.mouse.down();
  await page.mouse.move(bounds.x + 56, bounds.y + 46); await page.mouse.up();
  await expect.poll(() => pan.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }))).toEqual({ left: 60, top: 70 });
  const afterPanOverlay = (await sheet.getByRole("group", { name: "画布缩放" }).boundingBox())!;
  expect(afterPanOverlay.x).toBe(overlay!.x);
  expect(afterPanOverlay.y).toBe(overlay!.y);
  await page.getByRole("button", { name: "放大演进图" }).click();
  await card.scrollIntoViewIfNeeded();
  const before = await sheet.locator(".evolution-canvas").evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }));
  const zoom = await page.getByLabel("演进图缩放", { exact: true }).innerText();
  await card.focus(); await page.keyboard.press("Enter");
  await expect(details).toBeVisible();
  expect(await details.innerText()).toBe(boardText);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await details.locator(".team-section > summary").click();
  await expect(details.getByText("演进界面实现", { exact: true }).first()).toBeVisible();
  await details.getByRole("combobox", { name: "筛选执行成员" }).selectOption({ index: 1 });
  expect(await details.locator(".log-entry").count()).toBeGreaterThan(0);
  await expect(details.locator(`.log-entry:not([data-actor-id="${fixture.active}-worker"])`)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeVisible();
  await expect(card).toBeFocused();
  await expect(page.getByLabel("演进图缩放", { exact: true })).toHaveText(zoom);
  await expect.poll(() => sheet.locator(".evolution-canvas").evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }))).toEqual(before);
  const next = await (await request.post(`/__test/evolution/${fixture.active}/update`)).json();
  await expect(sheet.locator(`path[data-to="${next.sha}"]`)).toHaveCount(1);
  await expect(card).not.toContainText("条记录");
  await expect(card).toContainText("已暂停");
  const rectangles = await sheet.locator(".tree-task").evaluateAll(nodes => nodes.flatMap(node => {
    const r = node.getBoundingClientRect(), viewport = node.closest(".evolution-canvas")?.getBoundingClientRect();
    const rect = { x: Math.max(r.x, viewport?.x ?? r.x), y: Math.max(r.y, viewport?.y ?? r.y), right: Math.min(r.right, viewport?.right ?? r.right), bottom: Math.min(r.bottom, viewport?.bottom ?? r.bottom) };
    return rect.x < rect.right && rect.y < rect.bottom ? [rect] : [];
  }));
  for (const [index,a] of rectangles.entries()) for (const b of rectangles.slice(index+1))
    expect(a.right<=b.x||b.right<=a.x||a.bottom<=b.y||b.bottom<=a.y).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("evolution-desktop.png") });
  await card.click();
  await details.getByRole("button", { name: "与 TaskLead 对话" }).click();
  await expect(page.getByRole("dialog", { name: "任务演进", exact: true })).toHaveCount(0);
  await expect(details).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  expect(errors).toEqual([]);
});

for (const viewport of [{width:1280,height:720},{width:360,height:800}]) {
  test(`single real task has a compact readable track at ${viewport.width}px`, async ({ page, request }, testInfo) => {
    const response = await request.post("/__test/evolution/single");
    expect(response.ok(), await response.text()).toBeTruthy();
    const fixture = await response.json();
    await page.setViewportSize(viewport); await page.goto("/");
    const trigger = page.getByRole("button", { name: "任务演进", exact: true });
    await trigger.click();
    const sheet = page.getByRole("dialog", { name: "任务演进", exact: true });
    const card = sheet.locator(`.tree-task[data-task-id="${fixture.task}"]`);
    await expect(card).toBeVisible();
    const box = (await sheet.boundingBox())!;
    expect(Math.abs(box.x * 2 + box.width - viewport.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.y * 2 + box.height - viewport.height)).toBeLessThanOrEqual(1);
    await expect(sheet.locator(".tree-task")).toHaveCount(1);
    await expect(sheet.getByText("项目成果", { exact: true })).toBeVisible();
    await expect(card).toContainText("执行中");
    await expect(sheet.locator(".evolution-project-anchor")).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath(`single-default-${viewport.width}.png`) });
    await page.getByRole("button", { name: "适应画布" }).click();
    await page.screenshot({ path: testInfo.outputPath(`single-${viewport.width}.png`) });
    await card.focus(); await page.keyboard.press("Enter");
    await expect(page.locator(".task-details-sheet")).toBeVisible();
    await page.keyboard.press("Escape"); await expect(card).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  });
  test(`canvas and shared details remain accessible at ${viewport.width}px`, async ({ page, request }, testInfo) => {
    const fixture = await setup(request);
    await page.setViewportSize(viewport); await page.goto("/");
    await page.getByRole("button", { name: "任务演进", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "任务演进", exact: true });
    const card = sheet.locator(`.tree-task[data-task-id="${fixture.paused}"]`);
    await expect(card).toBeAttached();
    // Initial framing must expose a complete executing card without a pan.
    await expect.poll(() => sheet.locator('.evolution-world .tree-task[data-active="true"]').evaluateAll(nodes => nodes.some(el => {
      const r = el.getBoundingClientRect(), canvas = el.closest('.evolution-canvas')!.getBoundingClientRect();
      return r.left >= canvas.left && r.right <= canvas.right && r.top >= canvas.top && r.bottom <= canvas.bottom;
    }))).toBe(true);
    if (viewport.width === 360) await expect(page.getByLabel("演进图缩放")).toHaveText("100%");
    else {
      await expect.poll(async () => parseInt(await page.getByLabel("演进图缩放").innerText(), 10)).toBeGreaterThanOrEqual(82);
    }
    await page.screenshot({ path: testInfo.outputPath(`parallel-default-${viewport.width}.png`) });
    const times = await sheet.locator(".evolution-time time").evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right };
    }));
    for (const [index, a] of times.entries()) for (const b of times.slice(index + 1)) expect(a.right <= b.left || b.right <= a.left).toBe(true);
    await card.scrollIntoViewIfNeeded();
    const canvas = sheet.locator(".evolution-canvas");
    const dimensions = await canvas.evaluate(el => ({ width: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(dimensions.scrollWidth).toBeGreaterThan(dimensions.width);
    await page.getByRole("button", { name: "适应画布", exact: true }).click();
    await expect(sheet.getByText("项目成果", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`parallel-fit-${viewport.width}.png`) });
    await page.getByRole("button", { name: "放大演进图" }).click();
    await page.getByRole("button", { name: "缩小演进图" }).click();
    await card.scrollIntoViewIfNeeded(); await card.focus(); await page.keyboard.press("Space");
    await expect(page.locator(".task-details-sheet")).toBeVisible();
    await page.keyboard.press("Escape"); await expect(sheet).toBeVisible(); await expect(card).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`evolution-${viewport.width}.png`) });
  });
}

test("parallel merged lanes do not cross cards on the way back to the project", async ({ page, request }, testInfo) => {
  const fixture = await setup(request);
  const node = (id: string, parentIds: string[], project = false) => ({ id, parentIds, project, createdAt: "2026-11-10T00:00:00Z" });
  const updates = [node("base", [], true), node("outer", ["base"])];
  for (let i = 1; i <= 16; i++) updates.push(node(`p${i}`, [i === 1 ? "base" : `p${i - 1}`], true));
  updates.push(node("inner", ["p14"]), node("mergeOuter", ["p16", "outer"], true), node("mergeInner", ["mergeOuter", "inner"], true));
  const graph: EvolutionView = { projectTipId: "mergeInner", updates, tasks: [
    { taskId: fixture.a, baseId: "base", tipId: "outer", integrationId: "mergeOuter", updateIds: ["outer"], historyUnavailable: false },
    { taskId: fixture.b, baseId: "p14", tipId: "inner", integrationId: "mergeInner", updateIds: ["inner"], historyUnavailable: false },
  ] };
  await page.route("**/api/evolution", route => route.fulfill({ json: graph }));
  await page.goto("/");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(page.locator(".evolution-world .tree-task")).toHaveCount(2);
  await page.getByRole("button", { name: "适应画布" }).click();
  await page.screenshot({ path: testInfo.outputPath("parallel-merges.png") });
  const hits = await page.locator(".evolution-world").evaluate(element => {
    const cards = [...element.querySelectorAll<HTMLElement>(".tree-task")].map(card => ({ id: card.dataset.taskId, rect: card.getBoundingClientRect() }));
    return [...element.querySelectorAll<SVGPathElement>("path[data-from]")].flatMap(path => {
      const matrix = path.getScreenCTM()!, length = path.getTotalLength(), hit = new Set<string>();
      for (let distance = 0; distance <= length; distance += .5) {
        const point = path.getPointAtLength(distance).matrixTransform(matrix);
        for (const card of cards) if (point.x > card.rect.left + .5 && point.x < card.rect.right - .5 && point.y > card.rect.top + .5 && point.y < card.rect.bottom - .5) hit.add(card.id!);
      }
      return [...hit].map(card => ({ from: path.dataset.from, to: path.dataset.to, card }));
    });
  });
  expect(hits).toEqual([]);
});

test("failed history keeps task entries and empty projects never show demonstration data", async ({ page, request }) => {
  const fixture = await setup(request);
  await page.route("**/api/evolution", route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "unavailable" }) }));
  await page.goto("/"); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "任务演进", exact: true });
  await expect(sheet.getByRole("alert")).toContainText("暂时无法读取");
  await expect(sheet.locator(".evolution-update")).toHaveCount(0);
  await sheet.locator(`.tree-task[data-task-id="${fixture.active}"]`).click();
  await expect(page.locator(".task-details-sheet")).toBeVisible();
  await page.keyboard.press("Escape"); await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await page.route("**/api/snapshot", async route => {
    const response = await route.fetch(); const value = await response.json();
    await route.fulfill({ json: { ...value, tasks: [] } });
  });
  await page.reload(); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(sheet.locator(".evolution-empty")).toContainText("第一个任务");
  await expect(sheet.locator(".tree-task")).toHaveCount(0);
});
