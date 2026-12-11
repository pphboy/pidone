import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.EventSource;
    class ControlledEvents extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        (window as any).__events = this;
      }
    }
    window.EventSource = ControlledEvents;
  });
  await page.goto("/projects/P-000000000001");
  await expect(page.getByTestId("active-workers")).toHaveAttribute("aria-label", "0 个 Worker 正在工作");
});

test("worker snapshots, filtering, output feedback and disconnection", async ({ page }) => {
  const crew = page.getByTestId("active-workers");
  const send = async (workers: { id: string; name: string }[], outputWorkerId?: string) => page.evaluate(({ workers, outputWorkerId }) => {
    (window as any).__events.dispatchEvent(new MessageEvent("active-workers", { data: JSON.stringify({ workers, outputWorkerId }) }));
  }, { workers, outputWorkerId });
  const workers = Array.from({ length: 100 }, (_, i) => ({ id: `W-${i}`, name: `Worker ${i}` }));
  await send(workers);
  await expect(crew).toHaveAttribute("aria-label", "100 个 Worker 正在工作");
  const faces = crew.locator("[data-worker-id]");
  await expect(faces.first()).toHaveAttribute("data-worker-id", "W-0");
  const count = await faces.count();
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(100);
  await page.getByRole("searchbox", { name: "搜索任务" }).fill("不存在的任务");
  await expect(crew).toHaveAttribute("aria-label", "100 个 Worker 正在工作");
  await send(workers, "W-1");
  await expect(faces.first()).toHaveAttribute("data-worker-id", "W-0");
  await expect.poll(() => faces.nth(1).evaluate(el => el.getAnimations().length)).toBeGreaterThan(0);
  await send(workers, "W-99");
  await expect(faces.first()).toHaveAttribute("data-worker-id", "W-99");
  await expect(crew).toHaveAttribute("aria-label", "100 个 Worker 正在工作");
  await page.evaluate(() => (window as any).__events.dispatchEvent(new Event("error")));
  await expect(crew).toHaveAttribute("aria-label", "Worker 状态不可用");
  await expect(crew.locator(".active-worker-count")).toHaveText("—");
  await send(workers.slice(0, 2));
  await expect(crew).toHaveAttribute("aria-label", "2 个 Worker 正在工作");
  await send([]);
  await expect(crew).toHaveAttribute("aria-label", "0 个 Worker 正在工作");
});

test("reduced motion and responsive layout retain controls and total", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const workers = Array.from({ length: 100 }, (_, i) => ({ id: `W-${i}`, name: `Worker ${i}` }));
  const send = async (outputWorkerId?: string) => page.evaluate(({ workers, outputWorkerId }) => (window as any).__events.dispatchEvent(new MessageEvent("active-workers", { data: JSON.stringify({ workers, outputWorkerId }) })), { workers, outputWorkerId });
  await send();
  const crew = page.getByTestId("active-workers"), faces = crew.locator("[data-worker-id]");
  await expect(faces.first()).toHaveAttribute("data-worker-id", "W-0");
  await send("W-99");
  await expect(faces.first()).toHaveAttribute("data-worker-id", "W-99");
  expect(await faces.first().evaluate(el => el.getAnimations().length)).toBe(0);
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await expect(separator).toBeVisible();
  await separator.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
  await expect(separator).toHaveAttribute("aria-valuenow", "780");
  const capacities: number[] = [];
  for (const width of [1440, 900, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const workbench=page.locator(".workbench");
    if(width>=970) await expect(workbench).toHaveClass(/workbench-split/);
    else await expect(workbench).not.toHaveClass(/workbench-split/);
    await expect(crew).toHaveAttribute("aria-label", "100 个 Worker 正在工作");
    await expect(page.getByRole("button", { name: "任务演进" })).toBeVisible();
    const search = page.getByRole("searchbox", { name: "搜索任务" });
    if (!await search.isVisible()) await page.getByRole("button", { name: "展开任务搜索" }).click();
    await search.fill(`宽度 ${width}`);
    await expect(search).toHaveValue(`宽度 ${width}`);
    const closeSearch = page.getByRole("button", { name: "收起搜索" });
    if (await closeSearch.isVisible()) await closeSearch.click();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Wait for the ResizeObserver-driven face layout after a viewport/split change.
    await expect.poll(() => faces.count()).toBeGreaterThan(width>360?3:0);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    capacities.push(await faces.count());
    const rects = await page.locator(".task-toolbar").evaluate(el => {
      const toolbar = el.getBoundingClientRect();
      return [...el.querySelectorAll(".active-worker-face, .active-worker-count, .task-toolbar-actions")].map(node => {
        const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, toolbarLeft: toolbar.left, toolbarRight: toolbar.right };
      });
    });
    for (const rect of rects) { expect(rect.left).toBeGreaterThanOrEqual(rect.toolbarLeft - 1); expect(rect.right).toBeLessThanOrEqual(rect.toolbarRight + 1); }
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]!, b = rects[j]!;
      expect(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1).toBe(true);
    }
  }
  expect(capacities[0]).toBeGreaterThan(capacities[2]!);
  expect(capacities[1]).toBeGreaterThan(capacities[2]!);
});
