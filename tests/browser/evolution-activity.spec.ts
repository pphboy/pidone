import { test, expect, type APIRequestContext } from "@playwright/test";

async function setup(request: APIRequestContext) {
  const response = await request.post("/__test/evolution/setup");
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ active: string; b: string; fresh: string; paused: string; queued: string }>;
}
async function output(request: APIRequestContext, id: string, text: string, extra = {}) {
  const response = await request.post(`/__test/evolution/${id}/output`, { data: { text, ...extra } });
  expect(response.ok()).toBeTruthy();
}
test.afterEach(async ({ request }) => { await request.post("/__test/evolution/cleanup"); });

test("Worker availability appears in the existing task log in both languages", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await page.locator(`.tree-task[data-task-id="${f.active}"]`).click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  await detail.getByRole("tab", { name: "团队" }).click();
  const log = detail.getByRole("log", { name: "Task 执行日志" });
  await request.post(`/__test/evolution/${f.active}/availability`, { data: { state: "waiting" } });
  await expect(log).toContainText("模型接口暂不可用（503），等待自动重试");
  await request.post(`/__test/evolution/${f.active}/availability`, { data: { state: "recovered" } });
  await expect(log).toContainText("模型接口已恢复，继续执行");
  await page.evaluate(() => localStorage.setItem("pidone.language", "en"));
  await page.reload();
  await page.getByRole("button", { name: "Task evolution", exact: true }).click();
  await page.locator(`.tree-task[data-task-id="${f.active}"]`).click();
  await page.getByRole("tab", { name: "Team", exact: true }).click();
  await expect(page.locator('[role="log"]')).toContainText("Model API unavailable (503), waiting to retry automatically");
  await expect(page.locator('[role="log"]')).toContainText("Model API recovered, continuing execution");
});

for (const width of [1280, 360]) {
  test(`live worker output stays on its card at ${width}px`, async ({ page, request }) => {
    const f = await setup(request);
    await output(request, f.active, "打开前的公开输出");
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    let graphReads = 0;
    page.on("request", req => { if (new URL(req.url()).pathname === "/api/evolution") graphReads++; });
    await page.getByRole("button", { name: "任务演进", exact: true }).click();
    const sheet = page.locator(".workspace-evolution");
    const card = sheet.locator(`.tree-task[data-task-id="${f.active}"]`);
    const fresh = sheet.locator(`.tree-task[data-task-id="${f.fresh}"]`);
    await expect(card).toBeAttached();
    await expect(card.locator(".evolution-task-log")).toContainText("打开前的公开输出");
    await expect(sheet.locator('.evolution-content')).toHaveAttribute('data-motion', 'on');
    await expect(card).toHaveAttribute("data-active", "true");
    await expect(fresh).toHaveAttribute("data-active", "true");
    await expect(sheet.locator(`.tree-task[data-task-id="${f.paused}"]`)).toHaveAttribute("data-active", "false");
    await expect(sheet.locator(`.tree-task[data-task-id="${f.queued}"]`)).toHaveAttribute("data-active", "false");
    const graph = await (await request.get("/api/evolution")).json();
    const freshHistory = graph.tasks.find((task: { taskId: string }) => task.taskId === f.fresh);
    expect(freshHistory?.updateIds ?? []).toHaveLength(0);
    await page.evaluate(() => {
      const original = Element.prototype.animate;
      Element.prototype.animate = function (...args: Parameters<typeof original>) {
        if (this.classList.contains("evolution-worker-face")) this.setAttribute("data-test-pulses", String(Number(this.getAttribute("data-test-pulses") ?? 0) + 1));
        return original.apply(this, args);
      };
    });
    const reads = graphReads;
    const log = card.locator(".evolution-task-log");
    const before = await card.boundingBox();
    await card.evaluate(el => { (window as any).__breath = el.getAnimations({ subtree: true }).find(a => (a as CSSAnimation).animationName === "evolution-breathe"); });
    expect(await card.evaluate(() => !!(window as any).__breath)).toBe(true);
    const other = await fresh.locator(".evolution-task-log").innerText();
    const canvas = sheet.locator(".evolution-canvas");
    const position = await canvas.evaluate(el => [el.scrollLeft, el.scrollTop]);
    await output(request, f.active, "忽略未知成员", { unknown: true });
    await output(request, f.active, "隐藏输出", { hidden: true });
    await page.waitForTimeout(550);
    await expect(log).not.toContainText(/忽略未知成员|隐藏输出/);
    const text = "最新公开输出" + "很长的日志".repeat(100);
    await output(request, f.active, `旧行\n${text}`);
    await expect(log).toContainText(text);
    await expect(fresh.locator(".evolution-task-log")).toHaveText(other);
    await expect(log.locator(".evolution-worker-face")).toHaveAttribute("data-test-pulses", "1");
    expect(await log.locator(".evolution-task-log-text").evaluate(el => {
      const style = getComputedStyle(el);
      return style.whiteSpace === "nowrap" && style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth;
    })).toBe(true);
    expect(await card.boundingBox()).toEqual(before);
    expect(await card.evaluate(el => el.getAnimations({ subtree: true }).includes((window as any).__breath))).toBe(true);
    expect(await canvas.evaluate(el => [el.scrollLeft, el.scrollTop])).toEqual(position);
    expect(graphReads).toBe(reads);
    // The fresh task has no saved update/track, but still receives real output.
    await output(request, f.fresh, "无轨道输出");
    await expect(fresh.locator(".evolution-task-log")).toContainText("无轨道输出");
    await expect(log).toContainText(text);
    await card.focus(); await page.keyboard.press("Enter");
    await expect(page.locator(".task-details-sheet")).toBeVisible();
    await page.keyboard.press("Escape"); await expect(card).toBeFocused();
    await expect(card.locator(".evolution-task-log")).toContainText(text);
    await output(request, f.active, "重新打开后的新输出");
    await expect(card.locator(".evolution-task-log")).toContainText("重新打开后的新输出");
    await page.getByRole("button", { name: "任务看板", exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(sheet.locator(".evolution-content")).toHaveAttribute("data-motion", "off");
    await page.getByRole("button", { name: "任务演进", exact: true }).click();
    await expect(sheet.locator(".evolution-content")).toHaveAttribute("data-motion", "on");
    await request.post(`/__test/evolution/${f.active}/update`);
    await expect(card).toHaveAttribute("data-active", "false");
    await expect(card.locator(".evolution-task-status i")).toHaveCount(0);
  });
}

test("running cards have staggered border breathing without track flows", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(page.locator(".evolution-flow")).toHaveCount(0);
  const graph = await (await request.get("/api/evolution")).json();
  for (const id of [f.active, f.b]) {
    const history = graph.tasks.find((task: { taskId: string }) => task.taskId === id);
    expect(history.updateIds).toContain(history.tipId);
    await expect(page.locator(`.tree-task[data-task-id="${id}"]`)).toHaveAttribute("data-active", "true");
  }
  const styles = await Promise.all([f.active, f.b].map(id => page.locator(`.tree-task[data-task-id="${id}"]`).evaluate(el => ({ name: getComputedStyle(el, "::after").animationName, delay: getComputedStyle(el, "::after").animationDelay }))));
  expect(styles.every(style => style.name === "evolution-breathe")).toBe(true);
  expect(new Set(styles.map(style => style.delay)).size).toBe(2);
});

test("burst output updates the latest log without replacing the graph or requesting history", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/");
  let reads = 0;
  page.on("request", req => { if (new URL(req.url()).pathname === "/api/evolution") reads++; });
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const card = page.locator(`.tree-task[data-task-id="${f.active}"]`);
  await expect(card).toBeAttached();
  await page.locator(".evolution-world").evaluate(el => { (window as any).__graphNode = el; });
  const initialReads = reads;
  for (let i = 0; i < 50; i++) await output(request, f.active, `burst-${i}`);
  await expect(card.locator(".evolution-task-log")).toContainText("burst-49");
  expect(reads).toBe(initialReads);
  expect(await page.locator(".evolution-world").evaluate(el => el === (window as any).__graphNode)).toBe(true);
});

test("disconnect stops motion and restores a static baseline without replay on reconnect", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/"); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const content = sheet.locator(".evolution-content");
  const card = sheet.locator(`.tree-task[data-task-id="${f.active}"]`);
  await expect(content).toHaveAttribute("data-motion", "on");
  await page.evaluate(() => {
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args: Parameters<typeof original>) {
      if (this.classList.contains("evolution-worker-face")) (window as any).__reconnectPulses = ((window as any).__reconnectPulses ?? 0) + 1;
      return original.apply(this, args);
    };
  });
  await request.post("/__test/evolution/connection", { data: { blocked: true } });
  await expect(content).toHaveAttribute("data-motion", "off");
  await expect(sheet.locator(".evolution-flow")).toHaveCount(0);
  await output(request, f.active, "断线期间输出");
  await request.post("/__test/evolution/connection", { data: { blocked: false } });
  await expect(content).toHaveAttribute("data-motion", "on", { timeout: 20_000 });
  await expect(card.locator(".evolution-task-log")).toContainText("断线期间输出");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as any).__reconnectPulses ?? 0)).toBe(0);
  await output(request, f.active, "连接恢复后输出");
  await expect(card.locator(".evolution-task-log")).toContainText("连接恢复后输出");
  await expect.poll(() => page.evaluate(() => (window as any).__reconnectPulses ?? 0)).toBe(1);
});

test("pausing stops task motion and does not animate subsequent output", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/"); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const card = sheet.locator(`.tree-task[data-task-id="${f.active}"]`);
  await expect(card).toHaveAttribute("data-active", "true");
  await page.evaluate(() => {
    const original = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      return original.call(this, keyframes, this.classList.contains("evolution-worker-face") ? { duration: 10_000 } : options);
    };
  });
  await output(request, f.active, "暂停前输出");
  const face = card.locator(".evolution-worker-face");
  await expect.poll(() => face.evaluate(el => el.getAnimations().length)).toBe(1);
  expect((await request.post(`/__test/evolution/${f.active}/pausing`)).ok()).toBeTruthy();
  await expect(card).toHaveAttribute("data-status", "pausing");
  await expect(card).toHaveAttribute("data-active", "false");
  await expect(card.locator(".evolution-task-status")).toContainText("正在暂停");
  await expect(card.locator(".evolution-task-status i")).toHaveCount(0);
  await expect.poll(() => face.evaluate(el => el.getAnimations().length)).toBe(0);
  // Only the paused task stops; the other running card keeps breathing.
  await expect.poll(() => card.evaluate(el => getComputedStyle(el, "::after").animationName)).toBe("none");
  await expect.poll(() => sheet.locator(`.tree-task[data-task-id="${f.b}"]`).evaluate(el => getComputedStyle(el, "::after").animationName)).toBe("evolution-breathe");
  await output(request, f.active, "暂停期间输出");
  await page.waitForTimeout(600);
  expect(await face.evaluate(el => el.getAnimations().length)).toBe(0);
});

test("enabling reduced motion cancels an in-flight avatar pulse", async ({ page, request }) => {
  const f = await setup(request);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/"); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const card = page.locator(`.tree-task[data-task-id="${f.active}"]`);
  await expect(card).toHaveAttribute("data-active", "true");
  await page.evaluate(() => {
    const original = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      return original.call(this, keyframes, this.classList.contains("evolution-worker-face") ? { duration: 10_000 } : options);
    };
  });
  await output(request, f.active, "切换动效前输出");
  const face = card.locator(".evolution-worker-face");
  await expect.poll(() => face.evaluate(el => el.getAnimations().length)).toBe(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => face.evaluate(el => el.getAnimations().length)).toBe(0);
  await expect(card.locator(".evolution-task-log")).toContainText("切换动效前输出");
});

test("reduced motion keeps status and real log without animation", async ({ page, request }) => {
  const f = await setup(request);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/"); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const card = sheet.locator(`.tree-task[data-task-id="${f.active}"]`);
  await expect(sheet.locator(".evolution-content")).toHaveAttribute("data-motion", "on");
  await expect(card.locator(".evolution-task-status i")).toHaveCSS("animation-name", "none");
  await output(request, f.active, "减少动效仍显示日志");
  await expect(card.locator(".evolution-task-log")).toContainText("减少动效仍显示日志");
  expect(await card.locator(".evolution-worker-face").evaluate(el => el.getAnimations().length)).toBe(0);
  expect(await card.evaluate(el => getComputedStyle(el, "::after").animationName)).toBe("none");
  await expect(sheet.locator(".evolution-flow")).toHaveCount(0);
});
