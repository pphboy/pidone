import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

async function setup(request: APIRequestContext) {
  const response = await request.post("/__test/evolution/setup");
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ active: string; a: string; b: string; fresh: string; paused: string; queued: string; broken: string }>;
}

// Read the rendered cable and glow together. The glow must share the static
// cable's geometry, end at the card's left port, and travel towards the card.
async function workGeometry(page: Page, id: string) {
  return page.evaluate(taskId => {
    const path = document.querySelector<SVGPathElement>(`.evolution-work-path[data-task-id="${taskId}"]`);
    const light = document.querySelector<SVGPathElement>(`.evolution-work-light[data-task-id="${taskId}"]`);
    const card = document.querySelector<HTMLElement>(`.tree-task[data-task-id="${taskId}"]`);
    const port = document.querySelector<SVGCircleElement>(`.evolution-work-port[data-task-id="${taskId}"]`);
    if (!path || !light || !card || !port) return null;
    const animation = light.getAnimations()[0] as CSSAnimation | undefined;
    const keyframes = (animation?.effect as KeyframeEffect | null)?.getKeyframes() ?? [];
    const opacities = keyframes.map(frame => Number(frame.opacity ?? 0));
    const offsets = keyframes.map(frame => Number.parseFloat(String(frame.strokeDashoffset ?? "0")));
    const length = path.getTotalLength();
    const end = path.getPointAtLength(length);
    const matrix = path.getScreenCTM();
    const endScreen = matrix ? new DOMPoint(end.x, end.y).matrixTransform(matrix) : null;
    const cardBox = card.getBoundingClientRect();
    const portBox = port.getBoundingClientRect();
    const style = getComputedStyle(light);
    const duration = Number.parseFloat(style.animationDuration) * (style.animationDuration.endsWith("ms") ? .001 : 1);
    return {
      samePath: light.getAttribute("d") === path.getAttribute("d"),
      length,
      endScreen: endScreen ? { x: endScreen.x, y: endScreen.y } : null,
      port: { x: portBox.left + portBox.width / 2, y: portBox.top + portBox.height / 2 },
      cardLeft: cardBox.left,
      cardCenterY: cardBox.top + cardBox.height / 2,
      animationName: style.animationName,
      duration,
      delay: style.animationDelay,
      display: style.display,
      peakOpacity: opacities.length ? Math.max(...opacities) : 0,
      firstDashoffset: offsets[0] ?? 0,
      lastDashoffset: offsets[offsets.length - 1] ?? 0,
    };
  }, id);
}
async function output(request: APIRequestContext, id: string, text: string, extra = {}) {
  const response = await request.post(`/__test/evolution/${id}/output`, { data: { text, ...extra } });
  expect(response.ok()).toBeTruthy();
}
test.afterEach(async ({ request }) => { await request.post("/__test/evolution/cleanup"); });

test("Worker availability appears in the existing task log in both languages", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/projects/P-000000000001");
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
    await page.addInitScript(() => {
      const original = Element.prototype.animate;
      Element.prototype.animate = function (...args: Parameters<typeof original>) {
        if (this.classList.contains("evolution-worker-face")) this.setAttribute("data-test-pulses", String(Number(this.getAttribute("data-test-pulses") ?? 0) + 1));
        return original.apply(this, args);
      };
    });
    await page.goto("/projects/P-000000000001");
    let graphReads = 0;
    page.on("request", req => { if (new URL(req.url()).pathname === "/api/projects/P-000000000001/evolution") graphReads++; });
    await page.getByRole("button", { name: "任务演进", exact: true }).click();
    const sheet = page.locator(".workspace-evolution");
    const card = sheet.locator(`.tree-task[data-task-id="${f.active}"]`);
    const fresh = sheet.locator(`.tree-task[data-task-id="${f.fresh}"]`);
    await expect(card).toBeAttached();
    await expect(card.locator(".evolution-task-log")).toContainText("打开前的公开输出");
    // The existing output is a static baseline, not a replay of an old event.
    expect(await card.locator(".evolution-worker-face").getAttribute("data-test-pulses")).toBeNull();
    await expect(sheet.locator('.evolution-content')).toHaveAttribute('data-motion', 'on');
    await expect(card).toHaveAttribute("data-active", "true");
    await expect(fresh).toHaveAttribute("data-active", "true");
    await expect(sheet.locator(`.tree-task[data-task-id="${f.paused}"]`)).toHaveAttribute("data-active", "false");
    await expect(sheet.locator(`.tree-task[data-task-id="${f.queued}"]`)).toHaveAttribute("data-active", "false");
    const graph = await (await request.get("/api/projects/P-000000000001/evolution")).json();
    const freshHistory = graph.tasks.find((task: { taskId: string }) => task.taskId === f.fresh);
    expect(freshHistory?.updateIds ?? []).toHaveLength(0);
    const reads = graphReads;
    const log = card.locator(".evolution-task-log");
    const before = await card.boundingBox();
    const workPath = sheet.locator(`.evolution-work-path[data-task-id="${f.active}"]`);
    const workLight = sheet.locator(`.evolution-work-light[data-task-id="${f.active}"]`);
    await expect(workPath).toHaveAttribute("data-link", "track");
    await expect(workLight).toHaveCount(1);
    await expect(workLight).toHaveCSS("animation-name", "evolution-work-travel");
    expect(await workLight.getAttribute("d")).toBe(await workPath.getAttribute("d"));
    await workLight.evaluate(el => {
      (window as any).__workLight = el;
      const animation = el.getAnimations()[0];
      (window as any).__workAnimation = animation;
      (window as any).__workStart = animation?.startTime;
    });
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
    expect(await workLight.evaluate(el => el === (window as any).__workLight)).toBe(true);
    expect(await workLight.evaluate(el => {
      const animation = el.getAnimations()[0];
      return !!animation && animation === (window as any).__workAnimation && animation.startTime === (window as any).__workStart;
    })).toBe(true);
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
    // Reopening shows the saved output statically; only new output may pulse.
    await page.waitForTimeout(400);
    await expect(log.locator(".evolution-worker-face")).toHaveAttribute("data-test-pulses", "2");
    await request.post(`/__test/evolution/${f.active}/update`);
    await expect(card).toHaveAttribute("data-active", "false");
    await expect(card.locator(".evolution-task-status i")).toHaveCount(0);
    await expect(sheet.locator(`.evolution-work-path[data-task-id="${f.active}"]`)).toHaveCount(0);
    await expect(sheet.locator(`.evolution-work-light[data-task-id="${f.active}"]`)).toHaveCount(0);
  });
}

test("running cards have slow staggered track and execution glows", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const graph = await (await request.get("/api/projects/P-000000000001/evolution")).json();
  for (const id of [f.active, f.b]) {
    const history = graph.tasks.find((task: { taskId: string }) => task.taskId === id);
    expect(history.updateIds).toContain(history.tipId);
    await expect(page.locator(`.tree-task[data-task-id="${id}"]`)).toHaveAttribute("data-active", "true");
  }
  await expect(sheet.locator(".evolution-work-path")).toHaveCount(3);
  await expect(sheet.locator(".evolution-work-light")).toHaveCount(3);
  await expect(sheet.locator(`.evolution-work-path[data-task-id="${f.active}"]`)).toHaveAttribute("data-link", "track");
  await expect(sheet.locator(`.evolution-work-path[data-task-id="${f.b}"]`)).toHaveAttribute("data-link", "track");
  const executionPath = sheet.locator(`.evolution-work-path[data-task-id="${f.fresh}"]`);
  await expect(executionPath).toHaveAttribute("data-link", "execution");
  expect(await sheet.locator(`.evolution-work-path[data-task-id="${f.active}"]`).evaluate(el => getComputedStyle(el).strokeDasharray)).toBe("none");
  expect(await executionPath.evaluate(el => getComputedStyle(el).strokeDasharray)).not.toBe("none");
  const track = await workGeometry(page, f.active);
  const secondTrack = await workGeometry(page, f.b);
  const execution = await workGeometry(page, f.fresh);
  expect(track).not.toBeNull();
  expect(secondTrack).not.toBeNull();
  expect(execution).not.toBeNull();
  for (const geometry of [track!, secondTrack!, execution!]) {
    expect(geometry.samePath).toBe(true);
    expect(geometry.length).toBeGreaterThan(20);
    expect(geometry.endScreen).not.toBeNull();
    expect(Math.abs(geometry.endScreen!.x - geometry.cardLeft)).toBeLessThan(2);
    expect(Math.abs(geometry.endScreen!.y - geometry.cardCenterY)).toBeLessThan(2);
    expect(Math.abs(geometry.port.x - geometry.endScreen!.x)).toBeLessThan(2);
    expect(Math.abs(geometry.port.y - geometry.endScreen!.y)).toBeLessThan(2);
    expect(geometry.animationName).toBe("evolution-work-travel");
    expect(geometry.duration).toBeGreaterThanOrEqual(5);
    expect(geometry.peakOpacity).toBeGreaterThan(0);
    expect(geometry.peakOpacity).toBeLessThanOrEqual(.55);
    expect(geometry.lastDashoffset).toBeLessThan(geometry.firstDashoffset);
  }
  expect(new Set([track!.delay, secondTrack!.delay, execution!.delay]).size).toBe(3);
  // Neither the removed border breathing nor non-running cards keep a continuous animation.
  for (const id of [f.active, f.b, f.fresh]) {
    expect(await page.locator(`.tree-task[data-task-id="${id}"]`).evaluate(el => getComputedStyle(el, "::after").animationName)).toBe("none");
  }
  for (const id of [f.a, f.paused, f.queued, f.broken]) {
    const inactive = page.locator(`.tree-task[data-task-id="${id}"]`);
    await expect(inactive).toBeAttached();
    await expect(inactive).toHaveAttribute("data-active", "false");
    await expect(sheet.locator(`.evolution-work-path[data-task-id="${id}"]`)).toHaveCount(0);
    await expect(sheet.locator(`.evolution-work-light[data-task-id="${id}"]`)).toHaveCount(0);
    expect(await inactive.evaluate(el => getComputedStyle(el, "::after").animationName)).toBe("none");
  }
});

test("burst output updates the latest log without replacing the graph or requesting history", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/projects/P-000000000001");
  let reads = 0;
  page.on("request", req => { if (new URL(req.url()).pathname === "/api/projects/P-000000000001/evolution") reads++; });
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const card = page.locator(`.tree-task[data-task-id="${f.active}"]`);
  await expect(card).toBeAttached();
  await page.locator(".evolution-world").evaluate(el => { (window as any).__graphNode = el; });
  const before = await card.boundingBox();
  const light = page.locator(`.evolution-work-light[data-task-id="${f.active}"]`);
  const path = page.locator(`.evolution-work-path[data-task-id="${f.active}"]`);
  await expect(light).toHaveCount(1);
  expect(await light.getAttribute("d")).toBe(await path.getAttribute("d"));
  await light.evaluate(el => {
    (window as any).__burstLight = el;
    (window as any).__burstAnimation = el.getAnimations()[0];
    (window as any).__burstStart = (window as any).__burstAnimation?.startTime;
  });
  const initialReads = reads;
  for (let i = 0; i < 50; i++) await output(request, f.active, `burst-${i}`);
  await expect(card.locator(".evolution-task-log")).toContainText("burst-49");
  expect(reads).toBe(initialReads);
  expect(await page.locator(".evolution-world").evaluate(el => el === (window as any).__graphNode)).toBe(true);
  expect(await card.boundingBox()).toEqual(before);
  expect(await light.evaluate(el => el === (window as any).__burstLight)).toBe(true);
  expect(await light.evaluate(el => {
    const animation = el.getAnimations()[0];
    return !!animation && animation === (window as any).__burstAnimation && animation.startTime === (window as any).__burstStart;
  })).toBe(true);
});

test("disconnect stops motion and restores a static baseline without replay on reconnect", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/projects/P-000000000001"); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const content = sheet.locator(".evolution-content");
  const card = sheet.locator(`.tree-task[data-task-id="${f.active}"]`);
  const path = sheet.locator(`.evolution-work-path[data-task-id="${f.active}"]`);
  const light = sheet.locator(`.evolution-work-light[data-task-id="${f.active}"]`);
  await expect(content).toHaveAttribute("data-motion", "on");
  await expect(path).toHaveCount(1);
  await expect(light).toHaveCount(1);
  await page.evaluate(() => {
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args: Parameters<typeof original>) {
      if (this.classList.contains("evolution-worker-face")) (window as any).__reconnectPulses = ((window as any).__reconnectPulses ?? 0) + 1;
      return original.apply(this, args);
    };
  });
  await request.post("/__test/evolution/connection", { data: { blocked: true } });
  await expect(content).toHaveAttribute("data-motion", "off");
  await expect(light).toHaveCSS("display", "none");
  await expect(light).toHaveCSS("animation-name", "none");
  await expect(path).toHaveCSS("visibility", "visible");
  await output(request, f.active, "断线期间输出");
  await request.post("/__test/evolution/connection", { data: { blocked: false } });
  await expect(content).toHaveAttribute("data-motion", "on", { timeout: 20_000 });
  await expect(light).not.toHaveCSS("display", "none");
  await expect(light).toHaveCSS("animation-name", "evolution-work-travel");
  await expect(card.locator(".evolution-task-log")).toContainText("断线期间输出");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as any).__reconnectPulses ?? 0)).toBe(0);
  await expect(sheet.locator("[data-growing]")).toHaveCount(0);
  await output(request, f.active, "连接恢复后输出");
  await expect(card.locator(".evolution-task-log")).toContainText("连接恢复后输出");
  await expect.poll(() => page.evaluate(() => (window as any).__reconnectPulses ?? 0)).toBe(1);
});

test("pausing stops task motion and does not animate subsequent output", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/projects/P-000000000001"); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const card = sheet.locator(`.tree-task[data-task-id="${f.active}"]`);
  const path = sheet.locator(`.evolution-work-path[data-task-id="${f.active}"]`);
  const light = sheet.locator(`.evolution-work-light[data-task-id="${f.active}"]`);
  const otherLight = sheet.locator(`.evolution-work-light[data-task-id="${f.b}"]`);
  await expect(card).toHaveAttribute("data-active", "true");
  await expect(path).toHaveCount(1);
  await expect(light).toHaveCount(1);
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
  // Only the paused task stops; the other running card keeps its execution glow.
  await expect(path).toHaveCount(0);
  await expect(light).toHaveCount(0);
  await expect(otherLight).toHaveCount(1);
  await expect(otherLight).toHaveCSS("animation-name", "evolution-work-travel");
  expect(await card.evaluate(el => getComputedStyle(el, "::after").animationName)).toBe("none");
  expect(await sheet.locator(`.tree-task[data-task-id="${f.b}"]`).evaluate(el => getComputedStyle(el, "::after").animationName)).toBe("none");
  await output(request, f.active, "暂停期间输出");
  await page.waitForTimeout(600);
  expect(await face.evaluate(el => el.getAnimations().length)).toBe(0);
});

test("enabling reduced motion cancels an in-flight avatar pulse", async ({ page, request }) => {
  const f = await setup(request);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/projects/P-000000000001"); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const card = page.locator(`.tree-task[data-task-id="${f.active}"]`);
  const sheet = page.locator(".workspace-evolution");
  const light = sheet.locator(`.evolution-work-light[data-task-id="${f.active}"]`);
  const path = sheet.locator(`.evolution-work-path[data-task-id="${f.active}"]`);
  await expect(card).toHaveAttribute("data-active", "true");
  await expect(light).toHaveCount(1);
  await expect(path).toHaveCount(1);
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
  await expect(light).toHaveCSS("display", "none");
  await expect(light).toHaveCSS("animation-name", "none");
  await expect(path).toHaveCSS("visibility", "visible");
  await expect(card.locator(".evolution-task-log")).toContainText("切换动效前输出");
});

test("reduced motion keeps status and real log without animation", async ({ page, request }) => {
  const f = await setup(request);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/projects/P-000000000001"); await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const card = sheet.locator(`.tree-task[data-task-id="${f.active}"]`);
  await expect(sheet.locator(".evolution-content")).toHaveAttribute("data-motion", "on");
  await expect(card.locator(".evolution-task-status i")).toHaveCSS("animation-name", "none");
  await output(request, f.active, "减少动效仍显示日志");
  await expect(card.locator(".evolution-task-log")).toContainText("减少动效仍显示日志");
  expect(await card.locator(".evolution-worker-face").evaluate(el => el.getAnimations().length)).toBe(0);
  expect(await card.evaluate(el => getComputedStyle(el, "::after").animationName)).toBe("none");
  await expect(sheet.locator(`.evolution-work-path[data-task-id="${f.active}"]`)).toHaveCount(1);
  await expect(sheet.locator(`.evolution-work-light[data-task-id="${f.active}"]`)).toHaveCSS("display", "none");
  await expect(sheet.locator(`.evolution-work-light[data-task-id="${f.active}"]`)).toHaveCSS("animation-name", "none");
});

test("page visibility stops the glow and resuming does not replay feedback", async ({ page, request }) => {
  const f = await setup(request);
  await output(request, f.active, "可见性前的公开输出");
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sheet = page.locator(".workspace-evolution");
  const content = sheet.locator(".evolution-content");
  const card = sheet.locator(`.tree-task[data-task-id="${f.active}"]`);
  const path = sheet.locator(`.evolution-work-path[data-task-id="${f.active}"]`);
  const light = sheet.locator(`.evolution-work-light[data-task-id="${f.active}"]`);
  await expect(content).toHaveAttribute("data-motion", "on");
  await expect(path).toHaveCount(1);
  await expect(light).toHaveCSS("animation-name", "evolution-work-travel");
  await expect(sheet.locator("[data-growing]")).toHaveCount(0);
  await page.evaluate(() => {
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args: Parameters<typeof original>) {
      if (this.classList.contains("evolution-worker-face")) (window as any).__visibilityPulses = ((window as any).__visibilityPulses ?? 0) + 1;
      return original.apply(this, args);
    };
    (window as any).__visibilityDescriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(content).toHaveAttribute("data-motion", "off");
  await expect(light).toHaveCSS("display", "none");
  await expect(light).toHaveCSS("animation-name", "none");
  await expect(path).toHaveCSS("visibility", "visible");
  await expect(card).toBeVisible();
  await expect(card.locator(".evolution-task-log")).toContainText("可见性前的公开输出");
  await page.evaluate(() => {
    const descriptor = (window as any).__visibilityDescriptor;
    if (descriptor) Object.defineProperty(document, "visibilityState", descriptor);
    else delete (document as any).visibilityState;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(content).toHaveAttribute("data-motion", "on");
  await expect(light).toHaveCSS("animation-name", "evolution-work-travel");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as any).__visibilityPulses ?? 0)).toBe(0);
  await expect(sheet.locator("[data-growing]")).toHaveCount(0);
  await output(request, f.active, "恢复可见后的输出");
  await expect(card.locator(".evolution-task-log")).toContainText("恢复可见后的输出");
  await expect.poll(() => page.evaluate(() => (window as any).__visibilityPulses ?? 0)).toBe(1);
});
