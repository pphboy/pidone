import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import type { EvolutionView } from "../../src/shared/contracts.js";
import { readFileSync } from "node:fs";

type Fixture = { a: string; b: string; active: string; paused: string; fresh: string; queued: string; broken: string; base: string; a1: string; mergedA: string };
async function setup(request: APIRequestContext): Promise<Fixture> {
  const response = await request.post("/__test/evolution/setup");
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
test.afterEach(async ({ request }) => { await request.post("/__test/evolution/cleanup"); });

async function expectTitlelessCanvas(sheet: Locator) {
  await expect(sheet).toHaveAccessibleName("任务演进");
  await expect(sheet.getByRole("heading")).toHaveCount(0);
  await expect(sheet.locator(".evolution-canvas")).toBeVisible();
  const gap = await sheet.locator(".evolution-content").evaluate(el => {
    const parent = el.parentElement!;
    return el.getBoundingClientRect().top - parent.getBoundingClientRect().top - parseFloat(getComputedStyle(parent).paddingTop);
  });
  expect(Math.abs(gap)).toBeLessThan(1);
  await expect(sheet.locator(".evolution-content")).toHaveCSS("padding-top", "0px");
}

type FrameProbe = {
  zoom: string;
  scroll: [number, number];
  cards: Array<{ id: string; active: boolean; visible: boolean }>;
  connectors: Array<{ taskId: string; kind: string; cardVisible: boolean; endVisible: boolean; portVisible: boolean; glued: boolean }>;
};

/** Sample the first painted canvas, not the final DOM after arbitrary waits. */
async function armFirstVisibleFrame(page: Page, actionSelector?: string) {
  await page.evaluate((selector) => {
    const state: { armed: boolean; sample: FrameProbe | null } = { armed: true, sample: null };
    (window as any).__evolutionFrameProbe = state;
    // Run the navigation/reset in the same task as arming the probe. A reset
    // can apply its frame before the next paint, so arming and clicking in
    // separate tool calls could sample the view the user just left.
    if (selector) {
      const action = document.querySelector<HTMLElement>(selector);
      if (!action) throw new Error(`missing frame action ${selector}`);
      action.click();
    }
    const capture = () => {
      if (!state.armed) return;
      const sheet = document.querySelector<HTMLElement>(".workspace-evolution");
      const canvas = sheet?.querySelector<HTMLElement>(".evolution-canvas");
      if (!sheet || !canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1 || getComputedStyle(canvas).visibility === "hidden") return;
      const inside = (r: DOMRect) => r.left >= rect.left - 1 && r.right <= rect.right + 1 && r.top >= rect.top - 1 && r.bottom <= rect.bottom + 1;
      const pointInside = (x: number, y: number) => x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1;
      const cards = [...sheet.querySelectorAll<HTMLElement>(".evolution-world .tree-task")].map(el => {
        const r = el.getBoundingClientRect();
        return { id: el.dataset.taskId!, active: el.dataset.active === "true", visible: inside(r) };
      });
      const connectors = [...sheet.querySelectorAll<SVGPathElement>(".evolution-work-path")].map(path => {
        const taskId = path.dataset.taskId!;
        const card = sheet.querySelector<HTMLElement>(`.evolution-world .tree-task[data-task-id="${taskId}"]`);
        const port = sheet.querySelector<SVGCircleElement>(`.evolution-work-port[data-task-id="${taskId}"]`);
        const matrix = path.getScreenCTM()!;
        const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);
        const cr = card?.getBoundingClientRect(), pr = port?.getBoundingClientRect();
        return {
          taskId, kind: path.dataset.link!,
          cardVisible: !!cr && inside(cr),
          endVisible: pointInside(end.x, end.y),
          portVisible: !!pr && pointInside(pr.left + pr.width / 2, pr.top + pr.height / 2),
          glued: !!cr && Math.abs(end.x - cr.left) <= 2 && Math.abs(end.y - (cr.top + cr.height / 2)) <= 2,
        };
      });
      state.sample = {
        zoom: sheet.querySelector<HTMLElement>('[aria-label="演进图缩放"]')?.textContent ?? "",
        scroll: [canvas.scrollLeft, canvas.scrollTop],
        cards, connectors,
      };
      state.armed = false;
    };
    const tick = () => { capture(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }, actionSelector);
}

type CanvasView = { zoom: string; scroll: [number, number] };
async function canvasView(page: Page): Promise<CanvasView> {
  return page.evaluate(() => {
    const sheet = document.querySelector<HTMLElement>(".workspace-evolution")!;
    const canvas = sheet.querySelector<HTMLElement>(".evolution-canvas")!;
    return {
      zoom: sheet.querySelector<HTMLElement>('[aria-label="演进图缩放"]')?.textContent ?? "",
      scroll: [canvas.scrollLeft, canvas.scrollTop],
    };
  });
}
function expectSameView(actual: CanvasView, expected: CanvasView) {
  expect(actual.zoom).toBe(expected.zoom);
  expect(Math.abs(actual.scroll[0] - expected.scroll[0])).toBeLessThanOrEqual(1);
  expect(Math.abs(actual.scroll[1] - expected.scroll[1])).toBeLessThanOrEqual(1);
}

async function firstVisibleFrame(page: Page): Promise<FrameProbe> {
  await expect.poll(() => page.evaluate(() => Boolean((window as any).__evolutionFrameProbe?.sample))).toBe(true);
  return page.evaluate(() => (window as any).__evolutionFrameProbe.sample) as Promise<FrameProbe>;
}

function expectFrameShowsWork(frame: FrameProbe, taskIds?: string[]) {
  const work = frame.cards.filter(card => card.active && card.visible && (!taskIds || taskIds.includes(card.id)));
  expect(work.length).toBeGreaterThan(0);
  for (const card of work) {
    const connector = frame.connectors.find(item => item.taskId === card.id);
    expect(connector, `missing work connector for ${card.id}`).toBeTruthy();
    expect(connector!.cardVisible).toBe(true);
    expect(connector!.endVisible).toBe(true);
    expect(connector!.portVisible).toBe(true);
    expect(connector!.glued).toBe(true);
  }
}

type WorkGeometry = {
  taskId: string; kind: string;
  start: [number, number]; end: [number, number]; port: [number, number];
  cardLeft: number; cardCenterY: number; hits: string[]; dash: string;
};

async function workGeometry(page: Page): Promise<WorkGeometry[]> {
  return page.evaluate(() => {
    const sheet = document.querySelector<HTMLElement>(".workspace-evolution")!;
    const cards = new Map([...sheet.querySelectorAll<HTMLElement>(".evolution-world .tree-task")].map(card => [card.dataset.taskId!, card]));
    const ports = new Map([...sheet.querySelectorAll<SVGCircleElement>(".evolution-work-port")].map(port => [port.dataset.taskId!, port]));
    return [...sheet.querySelectorAll<SVGPathElement>(".evolution-work-path")].map(path => {
      const taskId = path.dataset.taskId!;
      const card = cards.get(taskId), port = ports.get(taskId);
      if (!card || !port) throw new Error(`connector ${taskId} has no card or port`);
      const matrix = path.getScreenCTM()!, length = path.getTotalLength();
      const start = path.getPointAtLength(0).matrixTransform(matrix);
      const end = path.getPointAtLength(length).matrixTransform(matrix);
      const pr = port.getBoundingClientRect(), cr = card.getBoundingClientRect();
      const hits = new Set<string>();
      for (let step = 0; step <= 240; step++) {
        const point = path.getPointAtLength(length * step / 240).matrixTransform(matrix);
        for (const [id, node] of cards) {
          const r = node.getBoundingClientRect();
          if (point.x > r.left + 1.5 && point.x < r.right - 1.5 && point.y > r.top + 1.5 && point.y < r.bottom - 1.5) hits.add(id);
        }
      }
      return {
        taskId, kind: path.dataset.link!,
        start: [start.x, start.y], end: [end.x, end.y],
        port: [pr.left + pr.width / 2, pr.top + pr.height / 2],
        cardLeft: cr.left, cardCenterY: cr.top + cr.height / 2,
        hits: [...hits], dash: getComputedStyle(path).strokeDasharray,
      };
    });
  });
}

async function expectWorkGeometry(page: Page) {
  const geometry = await workGeometry(page);
  const sheet = page.locator(".workspace-evolution");
  expect(geometry.length).toBeGreaterThan(0);
  await expect(sheet.locator(".evolution-work-port")).toHaveCount(geometry.length);
  for (const item of geometry) {
    expect(Math.abs(item.end[0] - item.cardLeft), `${item.taskId} endpoint x`).toBeLessThanOrEqual(2);
    expect(Math.abs(item.end[1] - item.cardCenterY), `${item.taskId} endpoint y`).toBeLessThanOrEqual(2);
    expect(Math.hypot(item.port[0] - item.end[0], item.port[1] - item.end[1]), `${item.taskId} port`).toBeLessThanOrEqual(2);
    expect(item.hits, `${item.taskId} crosses a card`).toEqual([]);
    const path = sheet.locator(`.evolution-work-path[data-task-id="${item.taskId}"]`);
    await expect(path).not.toHaveAttribute("data-from");
    await expect(path).not.toHaveAttribute("data-to");
    if (item.kind === "track") expect(item.dash, `${item.taskId} solid`).toBe("none");
    else { expect(item.kind).toBe("execution"); expect(item.dash, `${item.taskId} dashed`).not.toBe("none"); }
  }
  return geometry;
}

test("frozen history opens with both latest sibling badges inside the 360px canvas", async ({ page, request }, testInfo) => {
  await setup(request);
  const fixture = JSON.parse(readFileSync("tests/fixtures/evolution-tree/history-820a580.json", "utf8"));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/projects/P-000000000001/snapshot", async route => {
    const response = await route.fetch();
    const snapshot = await response.json();
    await route.fulfill({ response, json: { ...snapshot, tasks: fixture.tasks, busySessionIds: [] } });
  });
  await page.route("**/api/projects/P-000000000001/evolution", route => route.fulfill({ json: fixture.evolution }));
  await page.goto("/projects/P-000000000001");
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
    await page.goto("/projects/P-000000000001");
    await armFirstVisibleFrame(page);
    await page.getByRole("button", { name: "任务演进", exact: true }).click();
    const sheet = page.locator(".workspace-evolution");
    const card = sheet.locator(`.evolution-world .tree-task[data-task-id="${fixture.queued}"]`);
    await expect(card).toContainText("执行中");
    const frame = await firstVisibleFrame(page);
    expectFrameShowsWork(frame, [fixture.queued]);
    await expect(page.getByLabel("演进图缩放")).toHaveText(frame.zoom);
    await expectWorkGeometry(page);
    const fullyVisible = await card.evaluate(el => {
      const r = el.getBoundingClientRect(), list = el.closest(".evolution-canvas")!.getBoundingClientRect();
      return r.top >= list.top && r.bottom <= list.bottom && r.left >= list.left && r.right <= list.right && r.width >= 180 && r.height >= 46;
    });
    expect(fullyVisible).toBe(true);
    await expect(sheet.locator('.evolution-unlinked')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`unlinked-first-${viewport.width}.png`) });
  });

  test(`without execution first view shows a real recent result at ${viewport.width}px`, async ({ page, request }) => {
    const response = await request.post("/__test/evolution/unlinked-first", { data: { active: false } });
    expect(response.ok()).toBeTruthy();
    const fixture: Fixture = await response.json();
    await page.setViewportSize(viewport);
    await page.goto("/projects/P-000000000001");
    await armFirstVisibleFrame(page);
    await page.getByRole("button", { name: "任务演进", exact: true }).click();
    const canvas = page.locator(".evolution-canvas");
    const card = canvas.locator(`.tree-task[data-task-id="${fixture.a}"]`);
    await expect(card).toBeAttached();
    const frame = await firstVisibleFrame(page);
    expect(frame.cards.find(item => item.id === fixture.a)?.visible).toBe(true);
    expect(frame.cards.some(item => item.active)).toBe(false);
    expect(frame.connectors).toHaveLength(0);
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
    await page.route("**/api/projects/P-000000000001/evolution", async route => {
      reads++;
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    });
    await page.goto("/projects/P-000000000001");
    await expect(page.locator(`.task-card[data-task-id="${fixture.active}"]`)).toBeVisible();
    expect(reads).toBe(0);
    const trigger = page.getByRole("button", { name: "任务演进", exact: true });
    await armFirstVisibleFrame(page);
    await trigger.click();
    const sheet = page.locator(".workspace-evolution");
    const status = sheet.getByRole("status");
    await expect(status).toHaveText("正在读取演进记录…");
    await expect(sheet.locator(".tree-task,.evolution-canvas,.evolution-zoom,.evolution-empty")).toHaveCount(0);
    await expect(status.locator(".evolution-loading-indicator")).toHaveCSS("animation-name", "none");
    const centered = await sheet.locator(".evolution-content").evaluate(el => {
      const body = el.getBoundingClientRect(), status = el.querySelector('[role="status"]')!.getBoundingClientRect();
      const style = getComputedStyle(el);
      const left = parseFloat(style.paddingLeft), right = parseFloat(style.paddingRight);
      const top = parseFloat(style.paddingTop), bottom = parseFloat(style.paddingBottom);
      // Flex children are centered in the content box, excluding padding.
      return Math.abs(body.x + (body.width + left - right) / 2 - status.x - status.width / 2) < 2 && Math.abs(body.y + (body.height + top - bottom) / 2 - status.y - status.height / 2) < 4;
    });
    expect(centered).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`loading-${viewport.width}.png`) });
    await page.getByRole("button", { name: "任务看板", exact: true }).click();
    await expect(sheet).toBeHidden();
    await trigger.click();
    await expect(sheet.getByRole("status")).toBeVisible();
    release();
    await expect(sheet.locator(".evolution-canvas")).toBeVisible();
    await expect(sheet.locator(`.tree-task[data-task-id="${fixture.active}"]`)).toBeAttached();
    await expect(sheet.locator(`.evolution-world .tree-task[data-task-id="${fixture.queued}"]`)).toBeAttached();
    await expect(sheet.locator(".evolution-loading")).toHaveCount(0);
    const frame = await firstVisibleFrame(page);
    expectFrameShowsWork(frame);
    await expect(page.getByLabel("演进图缩放")).toHaveText(frame.zoom);
    await expectWorkGeometry(page);
    const canvas = sheet.locator(".evolution-canvas");
    const box = (await canvas.boundingBox())!;
    const before = await page.getByLabel("演进图缩放").innerText();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -160);
    await expect(page.getByLabel("演进图缩放")).not.toHaveText(before);
  });
}

test("first confirmed branch and integration grow once without replay", async ({ page, request }) => {
  const f = await setup(request);
  const graph: EvolutionView = await (await request.get("/api/projects/P-000000000001/evolution")).json();
  const row = graph.tasks.find(task => task.taskId === f.fresh)!;
  const node = (id: string, parentIds: string[], project = false) => ({ id, parentIds, project, createdAt: "2026-11-10T00:00:00Z" });
  await page.route("**/api/projects/P-000000000001/evolution", route => route.fulfill({ json: graph }));
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  await expect(sheet.locator(`.tree-task[data-task-id="${f.fresh}"]`)).toBeAttached();
  await expect(sheet.locator("path[data-growing]")).toHaveCount(0);
  graph.updates.push(node("first-fixture-update", [row.baseId!]));
  row.tipId = "first-fixture-update"; row.updateIds = ["first-fixture-update"];
  await request.post(`/__test/evolution/${f.active}/update`);
  const branch = sheet.locator('path[data-to="first-fixture-update"]');
  await expect(branch).toHaveAttribute("data-growing", "true");
  await expect(branch).not.toHaveAttribute("data-growing", "true");
  graph.updates.push(node("confirmed-fixture-merge", [f.mergedA, "first-fixture-update"], true));
  graph.projectTipId = "confirmed-fixture-merge";
  row.integrationId = "confirmed-fixture-merge"; row.tipId = "confirmed-fixture-merge";
  await request.post(`/__test/evolution/${f.active}/pausing`);
  const merge = sheet.locator('path[data-from="first-fixture-update"][data-to="confirmed-fixture-merge"]');
  await expect(merge).toHaveAttribute("data-growing", "true");
  await expect(sheet.locator(`.tree-task[data-task-id="${f.fresh}"]`)).toContainText("执行中");
  await expect(merge).not.toHaveAttribute("data-growing", "true");
  await page.getByRole("button", { name: "任务看板", exact: true }).click();
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(sheet.locator("path[data-growing]")).toHaveCount(0);
});

test("confirmed integration grows with a later unmerged tip and never replays after compression or motion changes", async ({ page, request }) => {
  const f = await setup(request);
  const graph: EvolutionView = await (await request.get("/api/projects/P-000000000001/evolution")).json();
  const row = graph.tasks.find(task => task.taskId === f.fresh)!;
  const node = (id: string, parentIds: string[], project = false) => ({ id, parentIds, project, createdAt: "2026-11-10T00:00:00Z" });
  await page.route("**/api/projects/P-000000000001/evolution", route => route.fulfill({ json: graph }));
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  await expect(sheet.locator(`.tree-task[data-task-id="${f.fresh}"]`)).toBeAttached();
  graph.updates.push(node("growth-update", [row.baseId!]), node("growth-merge", [f.mergedA, "growth-update"], true), node("growth-later", ["growth-update"]));
  row.updateIds = ["growth-update", "growth-later"]; row.integrationId = "growth-merge"; row.tipId = "growth-later";
  await request.post(`/__test/evolution/${f.active}/pausing`);
  const merge = sheet.locator('path[data-from="growth-update"][data-to="growth-merge"]');
  await expect(merge).toHaveAttribute("data-growing", "true");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(merge).not.toHaveAttribute("data-growing", "true");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(merge).not.toHaveAttribute("data-growing", "true");
  const updates = graph.updates;
  graph.updates = updates.filter(update => !["growth-update", "growth-merge", "growth-later"].includes(update.id));
  await request.post(`/__test/evolution/${f.active}/update`);
  await expect(merge).toHaveCount(0);
  graph.updates = updates;
  await request.post(`/__test/evolution/${f.active}/pausing`);
  await expect(merge).toBeAttached();
  await expect(merge).not.toHaveAttribute("data-growing", "true");
});

test("background history refresh retains the existing view", async ({ page, request }) => {
  const fixture = await setup(request);
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const canvas = sheet.locator(".evolution-canvas");
  await expect(canvas).toBeVisible();
  await expect(page.getByRole("dialog", { name: "任务演进" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /放大窗口|全屏|关闭窗口/ })).toHaveCount(0);
  await page.getByRole("button", { name: "放大演进图" }).click();
  const repeatedZoom = await page.getByLabel("演进图缩放").innerText();
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(page.getByLabel("演进图缩放")).toHaveText(repeatedZoom);
  await canvas.evaluate(el => { el.scrollLeft = 100; el.scrollTop = 100; });
  const position = await canvas.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }));
  const zoom = await page.getByLabel("演进图缩放").innerText();
  let release!: () => void, requested!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { requested = resolve; });
  await page.route("**/api/projects/P-000000000001/evolution", async route => {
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

test("split chat opens on work and keeps the card anchor while the divider moves", async ({ page, request }) => {
  await setup(request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(page.locator(".evolution-canvas")).toBeVisible();
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  // Reopen at split width after visiting at full width: the prior canvas
  // measurements must not leak into the first visible frame.
  await armFirstVisibleFrame(page);
  await page.getByRole("button", { name: "与任务演进并排" }).click();
  const sheet = page.locator(".workspace-evolution");
  await expectTitlelessCanvas(sheet);
  const frame = await firstVisibleFrame(page);
  expectFrameShowsWork(frame);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  await expectWorkGeometry(page);
  const taskId = frame.cards.find(card => card.active && card.visible)!.id;
  const anchor = () => sheet.evaluate((element, id) => {
    const canvas = element.querySelector<HTMLElement>(".evolution-canvas")!;
    const card = element.querySelector<HTMLElement>(`.evolution-world .tree-task[data-task-id="${id}"]`)!;
    const viewport = canvas.getBoundingClientRect(), rect = card.getBoundingClientRect();
    return {
      width: viewport.width,
      dx: rect.left + rect.width / 2 - (viewport.left + viewport.width / 2),
      dy: rect.top + rect.height / 2 - (viewport.top + viewport.height / 2),
    };
  }, taskId);
  const before = await anchor();
  const zoom = sheet.getByLabel("演进图缩放");
  const zoomBefore = await zoom.innerText();
  const handle = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 96, y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await anchor()).width).not.toBe(before.width);
  const after = await anchor();
  expect(before.width - after.width).toBeGreaterThan(40);
  expect(Math.abs(after.dx - before.dx)).toBeLessThan(3);
  expect(Math.abs(after.dy - before.dy)).toBeLessThan(3);
  await expect(zoom).toHaveText(zoomBefore);
  await expectWorkGeometry(page);
  const beforeZoom = await zoom.innerText();
  await sheet.getByRole("button", { name: "放大演进图" }).click();
  await expect(zoom).not.toHaveText(beforeZoom);
  await expectWorkGeometry(page);
});

test("reopen frames cached history while the refresh request is still pending", async ({ page, request }) => {
  await setup(request);
  await page.goto("/projects/P-000000000001");
  const trigger = page.getByRole("button", { name: "任务演进", exact: true });
  await trigger.click();
  const sheet = page.locator(".workspace-evolution");
  const canvas = sheet.locator(".evolution-canvas");
  await expect(canvas).toBeVisible();
  await expectWorkGeometry(page);
  const initial = await canvasView(page);
  await page.getByRole("button", { name: "缩小演进图" }).click();
  const moved = await canvasView(page);
  expect(moved.zoom).not.toBe(initial.zoom);
  await page.getByRole("button", { name: "任务看板", exact: true }).click();
  await expect(canvas).toBeHidden();
  let release!: () => void, requested = false, finished = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/projects/P-000000000001/evolution", async route => {
    const response = await route.fetch();
    requested = true;
    await gate;
    await route.fulfill({ response });
    finished = true;
  });
  await armFirstVisibleFrame(page);
  await trigger.click();
  await expect.poll(() => requested).toBe(true);
  const frame = await firstVisibleFrame(page);
  expectFrameShowsWork(frame);
  expect(frame.zoom).toBe(initial.zoom);
  expect(Math.abs(frame.scroll[0] - initial.scroll[0])).toBeLessThanOrEqual(1);
  expect(Math.abs(frame.scroll[1] - initial.scroll[1])).toBeLessThanOrEqual(1);
  await expect(sheet.locator(".evolution-loading")).toHaveCount(0);
  await expectWorkGeometry(page);
  expectSameView(await canvasView(page), initial);
  release();
  await expect.poll(() => finished).toBe(true);
  expectSameView(await canvasView(page), initial);
});

test("back to latest explicitly reframes the same work endpoint", async ({ page, request }) => {
  await setup(request);
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const canvas = sheet.locator(".evolution-canvas");
  await expect(canvas).toBeVisible();
  await expectWorkGeometry(page);
  const initial = await canvasView(page);
  await canvas.evaluate(el => { el.scrollLeft = 0; el.scrollTop = 0; });
  await page.getByRole("button", { name: "缩小演进图" }).click();
  const moved = await canvasView(page);
  expect(moved.zoom).not.toBe(initial.zoom);
  await armFirstVisibleFrame(page, '[aria-label="回到最新"]');
  const frame = await firstVisibleFrame(page);
  expectFrameShowsWork(frame);
  expect(frame.zoom).toBe(initial.zoom);
  expect(Math.abs(frame.scroll[0] - initial.scroll[0])).toBeLessThanOrEqual(1);
  expect(Math.abs(frame.scroll[1] - initial.scroll[1])).toBeLessThanOrEqual(1);
  await expectWorkGeometry(page);
  expectSameView(await canvasView(page), initial);
});

test("pan and zoom keep work cables glued to their cards", async ({ page, request }) => {
  await setup(request);
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const canvas = sheet.locator(".evolution-canvas");
  const zoom = sheet.getByLabel("演进图缩放");
  await expect(canvas).toBeVisible();
  await expectWorkGeometry(page);
  const initialZoom = await zoom.innerText();
  await sheet.getByRole("button", { name: "放大演进图" }).click();
  await expect(zoom).not.toHaveText(initialZoom);
  await expectWorkGeometry(page);
  const before = await canvas.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }));
  await canvas.evaluate(el => { el.scrollLeft += 80; el.scrollTop += 45; });
  await expect.poll(() => canvas.evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }))).not.toEqual(before);
  await expectWorkGeometry(page);
  await sheet.getByRole("button", { name: "缩小演进图" }).click();
  await expect(zoom).toHaveText(initialZoom);
  await expectWorkGeometry(page);
});

test("toolbar and wheel share zoom limits and keep the toolbar zoom centered", async ({ page, request }) => {
  await setup(request);
  await page.goto("/projects/P-000000000001");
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
  const graph: EvolutionView = await (await request.get("/api/projects/P-000000000001/evolution")).json();
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  let graphReads = 0;
  page.on("request", req => { if (new URL(req.url()).pathname === "/api/projects/P-000000000001/evolution") graphReads++; });
  await page.goto("/projects/P-000000000001");
  const boardCard = page.locator(`.task-card[data-task-id="${fixture.active}"]`);
  await expect(boardCard).toBeVisible();
  expect(graphReads).toBe(0);
  await boardCard.click();
  const details = page.locator(".task-details-sheet");
  await expect(details.getByText("1 / 2", { exact: true })).toBeVisible();
  const boardText = await details.innerText();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const knownIds = new Set(graph.updates.map(node => node.id));
  const edgeCount = graph.updates.reduce((count, node) => count + node.parentIds.filter(id => knownIds.has(id)).length, 0);
  await expect(sheet.locator("path[data-from]")).toHaveCount(edgeCount);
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
  await expectWorkGeometry(page);
  let checkedTrackStarts = 0;
  for (const row of graph.tasks) {
    if (!row.tipId) continue;
    const link = sheet.locator(`.evolution-work-path[data-task-id="${row.taskId}"][data-link="track"]`);
    if (await link.count() === 0) continue;
    const incoming = sheet.locator(`path[data-to="${row.tipId}"]`);
    if (await incoming.count() !== 1) continue;
    const [start, tip] = await Promise.all([
      link.evaluate(path => { const p = path as SVGPathElement; return [p.getPointAtLength(0).x, p.getPointAtLength(0).y]; }),
      incoming.evaluate(path => { const p = path as SVGPathElement; return [p.getPointAtLength(p.getTotalLength()).x, p.getPointAtLength(p.getTotalLength()).y]; }),
    ]);
    expect(Math.hypot(start[0]! - tip[0]!, start[1]! - tip[1]!)).toBeLessThan(2);
    checkedTrackStarts++;
  }
  expect(checkedTrackStarts).toBeGreaterThan(0);
  const freshRow = graph.tasks.find(task => task.taskId === fixture.fresh)!;
  expect(freshRow.updateIds).toHaveLength(0);
  await expect(sheet.locator(`.evolution-work-path[data-task-id="${fixture.fresh}"][data-link="execution"]`)).toHaveCount(1);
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
  await details.getByRole("tab", { name: "团队" }).click();
  await expect(details.getByText("演进界面实现", { exact: true }).first()).toBeVisible();
  await details.getByRole("combobox", { name: "筛选执行成员" }).selectOption(`${fixture.active}-worker`);
  await expect(details.locator(".log-entry").first()).toBeVisible();
  await expect(details.locator(`.log-entry:not([data-actor-id="${fixture.active}-worker"])`)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeVisible();
  await expect(card).toBeFocused();
  await expect(page.getByLabel("演进图缩放", { exact: true })).toHaveText(zoom);
  await expect.poll(() => sheet.locator(".evolution-canvas").evaluate(el => ({ left: el.scrollLeft, top: el.scrollTop }))).toEqual(before);
  await expectWorkGeometry(page);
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
  await expect(page.locator(".workspace-evolution")).toBeHidden();
  await expect(details).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  expect(errors).toEqual([]);
});

for (const viewport of [{width:1280,height:720},{width:360,height:800}]) {
  test(`single real task has a compact readable track at ${viewport.width}px`, async ({ page, request }, testInfo) => {
    const response = await request.post("/__test/evolution/single");
    expect(response.ok(), await response.text()).toBeTruthy();
    const fixture = await response.json();
    await page.setViewportSize(viewport); await page.goto("/projects/P-000000000001");
    const trigger = page.getByRole("button", { name: "任务演进", exact: true });
    await trigger.click();
    const sheet = page.locator(".workspace-evolution");
    const card = sheet.locator(`.tree-task[data-task-id="${fixture.task}"]`);
    await expect(card).toBeVisible();
    await expectTitlelessCanvas(sheet);
    await expect(trigger).toHaveAttribute("aria-current", "page");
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
  });
  test(`canvas and shared details remain accessible at ${viewport.width}px`, async ({ page, request }, testInfo) => {
    const fixture = await setup(request);
    await page.setViewportSize(viewport); await page.goto("/projects/P-000000000001");
    await page.getByRole("button", { name: "任务演进", exact: true }).click();
    const sheet = page.locator(".workspace-evolution");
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
  await page.route("**/api/projects/P-000000000001/evolution", route => route.fulfill({ json: graph }));
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(page.locator(".evolution-world .tree-task")).toHaveCount(7);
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

test("history failure leaves a usable standalone canvas without invented rails", async ({ page, request }) => {
  const f = await setup(request);
  await page.route("**/api/projects/P-000000000001/evolution", route => route.fulfill({ status: 503, json: { message: "unavailable" } }));
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution"), canvas = sheet.locator(".evolution-canvas");
  await expect(sheet.getByRole("alert")).toBeVisible();
  await expect(sheet.locator(".evolution-world .tree-task")).toHaveCount(7);
  // No trustworthy history: execution hints may exist, but no invented
  // version edge, project line or fake origin.
  await expect(sheet.locator(".evolution-lines path[data-from]")).toHaveCount(0);
  await expect(sheet.locator(".evolution-project-anchor,.evolution-project-line")).toHaveCount(0);
  const kinds = await sheet.locator(".evolution-work-path").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-link")));
  expect(kinds.length).toBeGreaterThan(0);
  expect(kinds.every(kind => kind === "execution")).toBe(true);
  await page.getByRole("button", { name: "适应画布" }).click();
  const zoom = await page.getByLabel("演进图缩放").innerText();
  await page.getByRole("button", { name: "放大演进图" }).click();
  await expect(page.getByLabel("演进图缩放")).not.toHaveText(zoom);
  const box = (await canvas.boundingBox())!;
  const before = await canvas.evaluate(el => el.scrollLeft);
  await page.mouse.move(box.x + 10, box.y + 10); await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 10); await page.mouse.up();
  await expect.poll(() => canvas.evaluate(el => el.scrollLeft)).not.toBe(before);
  const card = sheet.locator(`.tree-task[data-task-id="${f.active}"]`);
  await card.focus(); await page.keyboard.press("Enter");
  await expect(page.locator(".task-details-sheet")).toBeVisible();
  await page.keyboard.press("Escape"); await expect(card).toBeFocused();
});

test("failed history keeps task entries and empty projects never show demonstration data", async ({ page, request }) => {
  const fixture = await setup(request);
  await page.route("**/api/projects/P-000000000001/evolution", route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "unavailable" }) }));
  await page.goto("/projects/P-000000000001"); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  await expect(sheet.getByRole("alert")).toContainText("暂时无法读取");
  await expect(sheet.locator(".evolution-update")).toHaveCount(0);
  await sheet.locator(`.tree-task[data-task-id="${fixture.active}"]`).click();
  await expect(page.locator(".task-details-sheet")).toBeVisible();
  await page.keyboard.press("Escape"); await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await page.route("**/api/projects/P-000000000001/snapshot", async route => {
    const response = await route.fetch(); const value = await response.json();
    await route.fulfill({ json: { ...value, tasks: [] } });
  });
  await page.reload(); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(sheet.locator(".evolution-empty")).toContainText("第一个任务");
  await expect(sheet.locator(".tree-task")).toHaveCount(0);
});
