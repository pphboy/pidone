import { test, expect, type Locator } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const fact = (dialog: Locator, label: string) => dialog.getByText(label, { exact: true }).locator("..").locator("dd");

for (const { width, language, colorScheme } of [
  { width: 360, language: "zh", colorScheme: "light" },
  { width: 520, language: "en", colorScheme: "dark" },
  { width: 1200, language: "zh", colorScheme: "dark" },
] as const) test(`member detail at ${width}px ${language} ${colorScheme}, reduced motion`, async ({ page, request }, info) => {
  await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
  if (language === "en") await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  const setup = await request.post("/__test/monitor/setup", { data: { state: "full" } });
  expect(setup.ok()).toBeTruthy();
  const { task, worker } = await setup.json();
  let monitorRequests = 0;
  const model = `test/${"long-model".repeat(20)}`;
  await page.route(`**/tasks/${task.id}/monitor`, async route => { monitorRequests++; await route.continue(); });
  await page.route(`**/tasks/${task.id}/monitor/executions/${worker.id}`, route => route.fulfill({ json: {
    execution: { id: worker.id, name: "Detail worker", model, thinkingLevel: "medium", status: "completed", elapsedMs: 1200, context: { tokens: 0, window: 256000, percent: 0, sampledAt: "2026-01-01T00:00:00Z" }, compactions: 0, usage: { input: 12, inputTotal: 12, output: 4, cacheRead: 0, cacheWrite: 0, total: 16, hitRate: 0, reasoning: 0 } },
    activity: { current: null, lastActivityAt: "2026-01-01T00:00:00Z" }, work: { taskId: task.id, goalRevision: 1, workItemId: "item", name: "Detail worker", objective: "Objective", assignment: "Complete assignment ".repeat(100), ownedPaths: ["src/example.ts"], dependencies: [], acceptanceCriteria: ["A criterion"], expectedArtifacts: ["An artifact"] }, settlement: { status: "completed", result: "Settled", reason: null }, result: "Actual result", events: []
  } }));
  await page.setViewportSize({ width, height: 800 });
  await page.goto("/projects/P-000000000001");
  await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
  await page.locator(`.task-card[data-task-id="${task.id}"]`).click();
  await page.getByRole("tab", { name: language === "en" ? "Team" : "团队" }).click();
  const card = page.locator(`.task-team-member[data-execution-id="${worker.id}"]`);
  await card.click();
  await expect(page.getByText("Actual result")).toBeVisible();
  await expect(page.getByText("src/example.ts")).toBeVisible();
  const dialog = page.locator(".task-monitor-dialog");
  await expect(fact(dialog, language === "en" ? "Model" : "模型")).toHaveText(model);
  await expect(fact(dialog, language === "en" ? "Uncached input" : "未缓存输入")).toContainText("12");
  await expect(fact(dialog, language === "en" ? "Successful compactions" : "成功压缩次数")).toHaveText("0");
  await expect(fact(dialog, language === "en" ? "Cache hit rate" : "缓存命中率")).toHaveText("0%");
  const context = fact(dialog, language === "en" ? "Context" : "上下文");
  await expect(context.locator('[data-compact="0"]')).toBeVisible();
  const fullWindow = context.locator('[data-compact="256K"]');
  await expect(fullWindow.locator(".sr-only")).toHaveText("256,000");
  await expect(fullWindow).not.toHaveAttribute("title");
  await fullWindow.hover();
  await expect(dialog.locator(".positioned-tool-hint")).toHaveText("256,000");
  await page.mouse.move(0, 0);
  await expect(context.getByText(language === "en" ? "0% · Normal" : "0% · 正常", { exact: true })).toBeVisible();
  await expect(dialog.getByText(language === "en" ? "No execution records" : "暂无执行记录", { exact: true })).toBeVisible();
  await expect(dialog.locator(".worker-execution-detail")).toContainText("Complete assignment ".repeat(100).trim());
  expect(monitorRequests).toBe(0);
  const overflow = await dialog.locator(".task-monitor-scroll").evaluate(el => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const surface = await dialog.evaluate(el => {
    const { backgroundColor, color } = getComputedStyle(el);
    const channelMean = (rgb: string) => [...rgb.matchAll(/\d+(?:\.\d+)?/g)].slice(0, 3).reduce((sum, value) => sum + Number(value[0]), 0) / 3;
    return { background: channelMean(backgroundColor), text: channelMean(color) };
  });
  if (colorScheme === "dark") {
    expect(surface.background).toBeLessThan(90);
    expect(surface.text).toBeGreaterThan(170);
  } else {
    expect(surface.background).toBeGreaterThan(200);
    expect(surface.text).toBeLessThan(100);
  }
  const screenshot = info.outputPath(`execution-${width}-${language}-${colorScheme}.png`);
  await page.screenshot({ path: screenshot, animations: "disabled" });
  await info.attach("execution detail", { path: screenshot, contentType: "image/png" });
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
});

test("completed member shows compact facts and assignment on the first screen", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const setup = await request.post("/__test/run-details/setup");
  expect(setup.ok()).toBeTruthy();
  const { taskId, completedId } = await setup.json();
  const model = "pidone-MC-e692ff29e4f2/gpt-6.2-sol";
  await page.goto("/projects/P-000000000001");
  await page.locator(`.task-card[data-task-id="${taskId}"]`).click();
  await page.getByRole("tab", { name: "团队" }).click();
  await page.locator(`.task-team-member[data-execution-id="${completedId}"]`).click();
  const dialog = page.getByRole("dialog", { name: "运行详情" });
  const scroll = dialog.locator(".task-monitor-scroll");
  await expect(fact(dialog, "模型")).toHaveText(model);
  const geometry = await dialog.evaluate(el => {
    const box = (node: Element) => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom }; };
    const scroll = el.querySelector(".task-monitor-scroll")!;
    const model = [...el.querySelectorAll("dd")].find(node => node.textContent === "pidone-MC-e692ff29e4f2/gpt-6.2-sol")!;
    const assignment = [...el.querySelectorAll("dd")].find(node => node.textContent === "统一预览与只读源码的操作位置。")!;
    const firstLine = (node: Element) => { const r = document.createRange(); r.selectNodeContents(node); const line = r.getClientRects()[0]!; return { y: line.y, bottom: line.bottom }; };
    const objective = [...el.querySelectorAll("dd")].find(node => node.textContent === "保留当前方案、文件与阅读位置。")!;
    return { dialog: box(el), header: box(el.querySelector(".dialog-header")!), scroll: box(scroll), modelRects: (() => { const r = document.createRange(); r.selectNodeContents(model); return r.getClientRects().length; })(), assignment: firstLine(assignment), objective: firstLine(objective), top: scroll.scrollTop };
  });
  const evidence = process.env.PIDONE_RUN_DETAILS_EVIDENCE;
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    await writeFile(join(evidence, "completed-geometry.json"), JSON.stringify(geometry, null, 2));
    await page.screenshot({ path: join(evidence, "completed.png"), animations: "disabled" });
  }
  if (process.env.PIDONE_RUN_DETAILS_BASELINE !== "1") {
    expect(geometry.dialog.width).toBe(1000);
    expect(geometry.dialog.height).toBe(486);
    expect(geometry.header.height).toBe(36);
    expect(geometry.modelRects).toBe(1);
    expect(geometry.top).toBe(0);
    for (const line of [geometry.objective, geometry.assignment]) {
      expect(line.y).toBeGreaterThanOrEqual(geometry.scroll.y);
      expect(line.bottom).toBeLessThanOrEqual(geometry.scroll.bottom);
    }
  }
  await page.screenshot({ path: info.outputPath("compact-completed.png"), animations: "disabled" });
});

for (const [width, language, member] of [[360, "zh", "running"], [390, "en", "running"], [360, "en", "completed"], [390, "zh", "completed"]] as const) {
  test(`persisted ${member} detail stays reachable at ${width}px ${language}`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 800 });
    if (language === "en") await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
    const { taskId, completedId, runningId } = await (await request.post("/__test/run-details/setup")).json();
    await page.goto("/projects/P-000000000001");
    await page.locator(`.task-card[data-task-id="${taskId}"]`).click();
    await page.getByRole("tab", { name: language === "en" ? "Team" : "团队" }).click();
    await page.locator(`.task-team-member[data-execution-id="${member === "running" ? runningId : completedId}"]`).click();
    const baseline = process.env.PIDONE_RUN_DETAILS_BASELINE === "1";
    const dialog = page.locator(baseline ? ".task-monitor-dialog" : ".run-details-dialog");
    const scroll = dialog.locator(".task-monitor-scroll");
    await expect(dialog.locator(".worker-execution-detail")).toContainText("统一预览与只读源码的操作位置。");
    await expect(fact(dialog, language === "en" ? "Model" : "模型")).not.toBeEmpty();
    const evidence = process.env.PIDONE_RUN_DETAILS_EVIDENCE;
    const first = await dialog.evaluate(el => {
      const rect = (node: Element) => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom }; };
      const scroll = el.querySelector(".task-monitor-scroll")!;
      return { dialog: rect(el), scroll: rect(scroll), scrollTop: scroll.scrollTop, pageOverflow: document.documentElement.scrollWidth - innerWidth, dialogOverflow: el.scrollWidth - el.clientWidth, scrollOverflow: scroll.scrollWidth - scroll.clientWidth };
    });
    expect(first.scrollTop).toBe(0);
    if (evidence) {
      await mkdir(evidence, { recursive: true });
      await writeFile(join(evidence, `${member}-${width}-${language}-first.json`), JSON.stringify(first, null, 2));
      await page.screenshot({ path: join(evidence, `${member}-${width}-${language}-first.png`), animations: "disabled" });
    }
    if (baseline) return;
    if (member === "running") {
      const activity = fact(dialog, language === "en" ? "Current activity" : "当前动作");
      await expect(activity).toContainText("ACTIVITY-END.ts");
      await activity.scrollIntoViewIfNeeded();
      const rects = await activity.evaluate(el => {
        const range = document.createRange(); range.selectNodeContents(el);
        const bounds = el.closest(".task-monitor-scroll")!.getBoundingClientRect();
        return [...range.getClientRects()].filter(r => r.width > 0).map(r => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, boundLeft: bounds.left, boundRight: bounds.right, boundBottom: bounds.bottom }));
      });
      expect(rects.length).toBeGreaterThan(1);
      for (const r of rects) { expect(r.left).toBeGreaterThanOrEqual(r.boundLeft); expect(r.right).toBeLessThanOrEqual(r.boundRight); }
      expect(rects.at(-1)!.bottom).toBeLessThanOrEqual(rects.at(-1)!.boundBottom);
      if (evidence) { await mkdir(evidence, { recursive: true }); await page.screenshot({ path: join(evidence, `${member}-${width}-${language}-activity.png`), animations: "disabled" }); }
    }
    const assignment = dialog.getByText(/统一预览与只读源码的操作位置/).last();
    if (member === "running") {
      const model = fact(dialog, language === "en" ? "Model" : "模型");
      for (const target of [model, assignment]) {
        const metrics = await target.evaluate(el => {
          const range = document.createRange(); range.selectNodeContents(el);
          const parent = el.closest(".task-monitor-scroll")!.getBoundingClientRect();
          return [...range.getClientRects()].filter(r => r.width > 0).map(r => ({ left: r.left, right: r.right, min: parent.left, max: parent.right }));
        });
        expect(metrics.length).toBeGreaterThan(1);
        for (const r of metrics) { expect(r.left).toBeGreaterThanOrEqual(r.min); expect(r.right).toBeLessThanOrEqual(r.max); }
      }
    }
    await assignment.scrollIntoViewIfNeeded();
    await expect(assignment).toBeVisible();
    const dimensions = await page.evaluate(() => {
      const dialog = document.querySelector(".run-details-dialog")!;
      const scroll = dialog.querySelector(".task-monitor-scroll")!;
      const rect = dialog.getBoundingClientRect();
      return { pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        dialogOverflow: dialog.scrollWidth - dialog.clientWidth, scrollOverflow: scroll.scrollWidth - scroll.clientWidth,
        left: rect.left, right: innerWidth - rect.right };
    });
    expect(dimensions.pageOverflow).toBeLessThanOrEqual(1);
    expect(dimensions.dialogOverflow).toBeLessThanOrEqual(1);
    expect(dimensions.scrollOverflow).toBeLessThanOrEqual(1);
    expect(dimensions.left).toBeGreaterThanOrEqual(16);
    expect(dimensions.right).toBeGreaterThanOrEqual(16);
    if (evidence) {
      await mkdir(evidence, { recursive: true });
      await writeFile(join(evidence, `${member}-${width}-${language}.json`), JSON.stringify(dimensions, null, 2));
      await page.screenshot({ path: join(evidence, `${member}-${width}-${language}.png`), animations: "disabled" });
    }
    if (member === "running") {
      await assignment.evaluate(el => { const scroll = el.closest(".task-monitor-scroll")!; const range = document.createRange(); range.selectNodeContents(el); const end = range.getClientRects(); scroll.scrollTop += end[end.length - 1]!.bottom - scroll.getBoundingClientRect().bottom + 5; });
      const endVisible = await assignment.evaluate(el => { const r = document.createRange(); r.selectNodeContents(el); const rects = r.getClientRects(), end = rects[rects.length - 1]!, viewport = el.closest(".task-monitor-scroll")!.getBoundingClientRect(); return end.bottom <= viewport.bottom && end.top >= viewport.top; });
      expect(endVisible).toBe(true);
    }
  });
}

// Only the execution-detail GET is mocked; fixture logs, monitor and resources
// use the controlled test server, not production SDK/backend evidence.
test("member close preserves filtered old log; task entry and resources stay lazy", async ({ page, request }) => {
  const setup = await request.post("/__test/monitor/setup", { data: { state: "full" } });
  expect(setup.ok()).toBeTruthy();
  const { task, worker, lead } = await setup.json();
  expect((await request.post(`/__test/live/${task.id}/logs`, { data: { count: 40, label: "member-reading" } })).ok()).toBeTruthy();
  const monitorGets: string[] = [], resourceGets: string[] = [], executionGets: string[] = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (req.method() !== "GET") return;
    if (path.endsWith(`/tasks/${task.id}/monitor`)) monitorGets.push(path);
    if (path.includes(`/tasks/${task.id}/monitor/executions/`)) executionGets.push(path.split("/").at(-1)!);
    if (path.includes(`/tasks/${task.id}/`) && /\/(memory|skill-usage)$/.test(path)) resourceGets.push(path);
  });
  await page.route(`**/tasks/${task.id}/monitor/executions/${worker.id}`, route => route.fulfill({ json: {
    execution: { id: worker.id, name: "Detail worker", model: "test/model", thinkingLevel: "medium", status: "completed", elapsedMs: 1200, context: null, compactions: 0, usage: { input: 12, inputTotal: 19, output: 4, cacheRead: 5, cacheWrite: 2, total: 23, hitRate: 26.3, reasoning: 3 } },
    activity: { current: { kind: "sdk_retry", startedAt: "2026-01-01T00:00:00Z" }, lastActivityAt: null }, work: { taskId: task.id, goalRevision: 1, workItemId: "item", name: "Detail worker", objective: "Objective", assignment: "Assignment", ownedPaths: [], dependencies: [], acceptanceCriteria: [], expectedArtifacts: [] }, settlement: { status: "completed", result: "Settled", reason: null }, result: "Actual result", events: []
  } }));
  await page.goto("/projects/P-000000000001");
  await page.locator(`.task-card[data-task-id="${task.id}"]`).click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  await detail.getByRole("tab", { name: "团队" }).click();
  const card = detail.locator(`.task-team-member[data-execution-id="${worker.id}"]`);
  const filter = detail.getByRole("combobox", { name: "筛选执行成员" });
  await card.hover();
  await card.locator("..").getByRole("button", { name: /筛选日志/ }).click();
  await expect(filter).toHaveValue(worker.id);
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  await expect(logs.locator(".log-entry").first()).toBeVisible();
  expect(executionGets).toEqual([]);
  await logs.evaluate(el => { el.scrollTop = (el.scrollHeight - el.clientHeight) * .5; });
  await page.waitForTimeout(300);
  const top = await logs.evaluate(el => Math.round(el.scrollTop));
  expect(top).toBeGreaterThan(0);
  await card.focus();
  await page.keyboard.press("Enter");
  const monitor = page.getByRole("dialog", { name: "运行详情" });
  await expect(monitor.getByText("Actual result")).toBeVisible();
  await expect(fact(monitor, "当前动作")).toContainText("等待重试");
  await expect(monitor.getByRole("tab", { name: "执行与交付" })).toHaveAttribute("aria-selected", "true");
  expect(executionGets).toEqual([worker.id]);
  expect(monitorGets).toHaveLength(0);
  expect(resourceGets).toHaveLength(0);
  await monitor.getByRole("button", { name: "关闭运行详情" }).click();
  await expect(card).toBeFocused();
  await expect(filter).toHaveValue(worker.id);
  await expect.poll(() => logs.evaluate(el => Math.round(el.scrollTop))).toBe(top);
  const leadRow = detail.locator(`.task-team-member[data-execution-id="${lead.id}"]`);
  await leadRow.press("Space");
  await expect(monitor.getByRole("tab", { name: "执行与交付" })).toHaveAttribute("aria-selected", "true");
  await expect(monitor.getByText(lead.id, { exact: true })).toBeVisible();
  await expect(monitor.getByText("Actual result")).toHaveCount(0);
  expect(executionGets).toEqual([worker.id, lead.id]);
  expect(monitorGets).toEqual([]);
  expect(resourceGets).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(leadRow).toBeFocused();
  await expect(filter).toHaveValue(worker.id);
  await detail.getByRole("button", { name: "运行详情" }).click();
  await expect(monitor.getByRole("tab", { name: "Token 用量" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => monitorGets.length).toBeGreaterThan(0);
  expect(resourceGets).toHaveLength(0);
  await monitor.getByRole("tab", { name: "使用的资料" }).click();
  await expect.poll(() => resourceGets.length).toBeGreaterThan(0);
});

test("member detail distinguishes loading, failed, unavailable and unrecorded history", async ({ page, request }) => {
  const setup = await request.post("/__test/monitor/setup", { data: { state: "empty" } });
  expect(setup.ok()).toBeTruthy();
  const { task, worker, lead } = await setup.json();
  let releaseFailure!: () => void;
  const loading = new Promise<void>(resolve => { releaseFailure = resolve; });
  let attempts = 0;
  await page.route(`**/tasks/${task.id}/monitor/executions/${worker.id}`, async route => {
    if (++attempts !== 1) return route.continue();
    await loading;
    await route.fulfill({ status: 500, json: { message: "Controlled failure" } });
  });
  await page.route(`**/tasks/${task.id}/monitor/executions/${lead.id}`, route =>
    route.fulfill({ status: 404, json: { code: "EXECUTION_NOT_FOUND", message: "找不到该执行" } }));

  await page.goto("/projects/P-000000000001");
  await page.locator(`.task-card[data-task-id="${task.id}"]`).click();
  const drawer = page.getByRole("dialog", { name: "Task 详情" });
  await drawer.getByRole("tab", { name: "团队" }).click();
  const workerRow = drawer.locator(`.task-team-member[data-execution-id="${worker.id}"]`);
  await workerRow.click();
  const dialog = page.getByRole("dialog", { name: "运行详情" });
  try {
    await expect(dialog.getByRole("status")).toHaveText("正在读取执行详情…");
  } finally {
    releaseFailure();
  }
  await expect(dialog.getByRole("alert")).toHaveText(/无法读取执行详情.*Controlled failure/);
  expect(attempts).toBe(1);
  await dialog.getByRole("button", { name: "重试" }).click();
  await expect(dialog.getByText(worker.id, { exact: true })).toBeVisible();
  await expect(dialog.getByText("历史记录未提供", { exact: true })).toBeVisible();
  await expect(fact(dialog, "成功压缩次数")).toHaveText("—");
  await expect(fact(dialog, "缓存命中率")).toHaveText("—");
  await expect(fact(dialog, "当前动作")).toHaveText("—");
  await expect(fact(dialog, "最近活动")).toHaveText("—");
  await expect(fact(dialog, "上下文")).toContainText("— / —");
  await expect(dialog.getByText("— · 未知", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(workerRow).toBeFocused();

  await drawer.locator(`.task-team-member[data-execution-id="${lead.id}"]`).press("Enter");
  await expect(dialog.getByRole("status")).toHaveText("未找到该执行记录。");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByText(worker.id, { exact: true })).toHaveCount(0);
});

test("member detail distinguishes long tools, recorded inactivity and a lost live connection", async ({ page, request }) => {
  const seed = await request.post("/__test/live/team-observability");
  expect(seed.ok()).toBe(true);
  const { taskId, activeId } = await seed.json();
  const started = new Date();
  const activeSince = started.toISOString();
  let toolInProgress = true;
  let reads = 0;
  await page.clock.install({ time: started });
  await page.route(`**/tasks/${taskId}/monitor/executions/${activeId}`, async route => {
    reads++;
    const response = await route.fetch();
    const json = await response.json();
    json.activity = {
      current: toolInProgress ? { kind: "read", target: "src/example.ts", startedAt: activeSince } : null,
      lastActivityAt: activeSince,
    };
    await route.fulfill({ response, json });
  });

  await page.goto("/projects/P-000000000001");
  await page.locator(`[data-task-id="${taskId}"]`).click();
  const drawer = page.getByRole("dialog", { name: "Task 详情" });
  await drawer.getByRole("tab", { name: "团队" }).click();
  await drawer.locator(`.task-team-member[data-execution-id="${activeId}"]`).click();
  const dialog = page.getByRole("dialog", { name: "运行详情" });
  const current = fact(dialog, "当前动作");
  await expect(current).toHaveText("正在读取 · src/example.ts");
  await expect(fact(dialog, "最近活动").locator("time")).toHaveAttribute("datetime", activeSince);
  const readsBeforeHint = reads;
  await page.clock.fastForward(61_000);
  await expect(current.getByText("长时间工具调用", { exact: true })).toBeVisible();
  expect(reads).toBe(readsBeforeHint);
  await expect(fact(dialog, "执行状态")).toHaveText("执行中");

  toolInProgress = false;
  expect((await request.post(`/__test/live/${taskId}/identity`, { data: {
    id: activeId, name: "日志校验", role: "worker", status: "running", createdAt: activeSince, thinkingLevel: "medium",
  } })).ok()).toBe(true);
  await expect(current.getByText("近期无活动", { exact: true })).toBeVisible();
  await expect(current).toContainText("暂无进行中的动作");
  await expect(current.getByText("长时间工具调用", { exact: true })).toHaveCount(0);

  expect((await request.post("/__test/events/connection", { data: { blocked: true } })).ok()).toBe(true);
  try {
    await expect(current).toHaveText("上次记录: 暂无进行中的动作");
    await expect(fact(dialog, "最近活动").locator("time")).toHaveAttribute("datetime", activeSince);
    await expect(fact(dialog, "执行状态")).toHaveText("执行中");
  } finally {
    expect((await request.post("/__test/events/connection", { data: { blocked: false } })).ok()).toBe(true);
  }
  await expect(current.getByText("近期无活动", { exact: true })).toBeVisible();
});
