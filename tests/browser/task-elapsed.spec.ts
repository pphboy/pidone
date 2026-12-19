import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import type { TaskView } from "../../src/shared/contracts.js";

type Fixture = {
  base: string;
  session: string;
  timed: string;
  legacy: string;
  fresh: string;
  failed: string;
  done: string;
};

async function setup(request: APIRequestContext): Promise<Fixture> {
  const response = await request.post("/__test/elapsed/setup");
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<Fixture>;
}

test.afterEach(async ({ request }) => {
  await request.post("/__test/evolution/connection", { data: { blocked: false } }).catch(() => {});
  await request.post("/__test/elapsed/cleanup");
});

const boardCard = (page: Page, id: string) => page.locator(`.task-card[data-task-id="${id}"]`);
const evolutionCard = (page: Page, id: string) => page.locator(`.tree-task[data-task-id="${id}"]`);
const readout = (scope: Locator) => scope.locator('[data-role="task-elapsed"]');
const detailReadout = (detail: Locator) =>
  detail.locator('[data-role="task-elapsed"][data-elapsed-variant="detail"]');

async function seconds(locator: Locator): Promise<number> {
  await expect(locator).toHaveAttribute("data-elapsed-state", "recorded");
  const value = await locator.getAttribute("data-elapsed-seconds");
  if (value === null) throw new Error("Missing elapsed seconds");
  return Number(value);
}

async function serverTask(request: APIRequestContext, id: string): Promise<TaskView> {
  const response = await request.get(`/api/projects/P-000000000001/tasks/${id}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<TaskView>;
}

function serverSeconds(task: TaskView): number {
  const elapsed = task.elapsed;
  if (!elapsed || elapsed.state !== "recorded") throw new Error("Missing recorded elapsed");
  const since = elapsed.runningSince ? Date.parse(elapsed.runningSince) : 0;
  const tail = since ? Math.max(0, Date.now() - since) : 0;
  return Math.floor((elapsed.accumulatedMs + tail) / 1000);
}

function countApiReads(page: Page) {
  const state = { count: 0, paths: [] as string[] };
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/") && url.pathname !== "/api/projects/P-000000000001/events") {
      state.count++;
      state.paths.push(url.pathname);
    }
  });
  return state;
}

// The initial snapshot, per-card detail reads and the SSE-open refresh settle
// independently. Wait for that established lifecycle to stop before measuring
// whether local ticks issue new reads.
async function waitForApiQuiet(page: Page, state: { count: number }) {
  let last = -1;
  let stable = 0;
  for (let index = 0; index < 80 && stable < 8; index++) {
    if (state.count === last) stable++;
    else {
      last = state.count;
      stable = 0;
    }
    await page.waitForTimeout(100);
  }
}

async function watchEventSource(page: Page) {
  await page.addInitScript(() => {
    const Native = window.EventSource;
    class ObservedEvents extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        (window as any).__elapsedEvents = this;
      }
    }
    window.EventSource = ObservedEvents;
  });
}

const eventSourceReady = (page: Page) =>
  page.evaluate(() => {
    const source = (window as any).__elapsedEvents;
    return source?.readyState === 1;
  });

test("preparing tasks tick on the board, evolution sign and shared detail without extra API reads", async ({ page, request }) => {
  const f = await setup(request);
  await watchEventSource(page);
  // Use the fixture Task Chat so the existing Main-chat memory-proposal poll
  // does not add unrelated background reads to the tick measurement.
  await page.goto(`/projects/P-000000000001?chat=${f.session}`);
  const apiReads = countApiReads(page);
  await page.getByRole("button", { name: "任务看板", exact: true }).click();
  const card = boardCard(page, f.timed);
  await expect(card).toBeVisible();
  const cardElapsed = readout(card);
  await expect(cardElapsed).toHaveAttribute("data-elapsed-running", "true");
  // The initial SSE open refreshes the snapshot once; let that established
  // lifecycle read finish before measuring the local tick window.
  await expect.poll(() => eventSourceReady(page)).toBe(true);
  await waitForApiQuiet(page, apiReads);
  const start = await seconds(cardElapsed);

  // Two local ticks must not refetch the snapshot, detail or evolution graph.
  apiReads.count = 0;
  apiReads.paths.length = 0;
  await expect.poll(() => seconds(cardElapsed)).toBeGreaterThanOrEqual(start + 2);
  expect(apiReads.count, apiReads.paths.join(", ")).toBe(0);

  // The same Task opens from the board and keeps its status and log.
  await card.locator(".card-open").click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  await expect(detail.getByRole("heading", { name: "准备期计时任务" })).toBeVisible();
  const detailValue = detailReadout(detail);
  await expect(detailValue).toHaveAttribute("data-elapsed-running", "true");
  await expect(detail.locator(".drawer-meta .badge").first()).toHaveText("执行中");
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(detail.getByRole("log", { name: "Task 执行日志" })).toContainText("准备阶段日志");
  const detailStart = await seconds(detailValue);
  const cardAtDetail = await seconds(cardElapsed);
  expect(Math.abs(detailStart - cardAtDetail)).toBeLessThanOrEqual(1);
  await detail.getByRole("button", { name: "关闭详情" }).click();
  await expect(card.locator(".card-open")).toBeFocused();

  // The evolution sign shows the same server projection as the board card.
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sign = evolutionCard(page, f.timed);
  await expect(sign).toBeVisible();
  const signElapsed = readout(sign);
  const signStart = await seconds(signElapsed);
  expect(Math.abs(signStart - (await seconds(cardElapsed)))).toBeLessThanOrEqual(1);

  const canvas = page.locator(".workspace-evolution .evolution-canvas");
  const box = await sign.boundingBox();
  expect(box).not.toBeNull();
  const scroll = await canvas.evaluate((node) => [node.scrollLeft, node.scrollTop]);
  await waitForApiQuiet(page, apiReads);
  apiReads.count = 0;
  apiReads.paths.length = 0;
  await expect.poll(() => seconds(signElapsed)).toBeGreaterThanOrEqual(signStart + 2);
  expect(apiReads.count, apiReads.paths.join(", ")).toBe(0);
  expect(await sign.boundingBox()).toEqual(box);
  expect(await canvas.evaluate((node) => [node.scrollLeft, node.scrollTop])).toEqual(scroll);

  // The evolution entry opens the same shared detail, then restores its focus.
  await sign.click();
  const evolutionDetail = page.getByRole("dialog", { name: "Task 详情" });
  await expect(evolutionDetail.getByRole("heading", { name: "准备期计时任务" })).toBeVisible();
  const evolutionDetailValue = detailReadout(evolutionDetail);
  const fromEvolution = await seconds(evolutionDetailValue);
  expect(Math.abs(fromEvolution - (await seconds(signElapsed)))).toBeLessThanOrEqual(1);
  await evolutionDetail.getByRole("button", { name: "关闭详情" }).click();
  await expect(sign).toBeFocused();
});

test("pausing stops immediately, queue keeps the total, resume continues, refresh and SSE reconnect read server facts", async ({ page, request }) => {
  const f = await setup(request);
  await watchEventSource(page);
  await page.goto("/projects/P-000000000001");
  await expect.poll(() => eventSourceReady(page)).toBe(true);

  const card = boardCard(page, f.timed);
  const cardElapsed = readout(card);
  await expect(cardElapsed).toHaveAttribute("data-elapsed-running", "true");

  // Entering pausing settles the server interval at once.
  await request.post(`/__test/elapsed/${f.timed}/pausing`);
  const pausing = await serverTask(request, f.timed);
  expect(pausing.status).toBe("pausing");
  expect(pausing.elapsed).toMatchObject({ state: "recorded", runningSince: null });
  const stoppedAt = serverSeconds(pausing);
  await expect(card.locator(".badge")).toHaveText("正在暂停");
  await expect(cardElapsed).toHaveAttribute("data-elapsed-running", "false");
  await expect.poll(() => seconds(cardElapsed)).toBe(stoppedAt);
  await page.waitForTimeout(1200);
  expect(await seconds(cardElapsed)).toBe(stoppedAt);

  // Cleanup and requeue do not add time.
  await request.post(`/__test/elapsed/${f.timed}/paused`);
  await expect(card.locator(".badge")).toHaveText("已暂停");
  await page.waitForTimeout(1200);
  expect(await seconds(cardElapsed)).toBe(stoppedAt);
  await request.post(`/__test/elapsed/${f.timed}/queue`);
  await expect(card.locator(".badge")).toHaveText("待开始");
  await page.waitForTimeout(1200);
  expect(await seconds(cardElapsed)).toBe(stoppedAt);

  // Resuming appends a new interval to the retained total.
  await request.post(`/__test/elapsed/${f.timed}/resume`);
  await expect(cardElapsed).toHaveAttribute("data-elapsed-running", "true");
  const resumedAt = await seconds(cardElapsed);
  expect(resumedAt).toBeGreaterThanOrEqual(stoppedAt);
  await expect.poll(() => seconds(cardElapsed)).toBeGreaterThanOrEqual(resumedAt + 2);

  // A full refresh reads the same server record rather than restarting at zero.
  const beforeReload = await serverTask(request, f.timed);
  const beforeReloadSeconds = serverSeconds(beforeReload);
  await page.reload();
  await expect(card).toBeVisible();
  await expect(cardElapsed).toHaveAttribute("data-elapsed-running", "true");
  const afterReload = await seconds(cardElapsed);
  expect(afterReload).toBeGreaterThanOrEqual(beforeReloadSeconds - 1);
  expect(afterReload).toBeGreaterThanOrEqual(stoppedAt + 1);
  await expect.poll(() => eventSourceReady(page)).toBe(true);

  // Lose the real SSE transport. The client freezes at its last estimate while
  // the server keeps running; the stop happens unseen.
  await request.post("/__test/evolution/connection", { data: { blocked: true } });
  await expect.poll(async () => !(await eventSourceReady(page))).toBe(true);
  await page.waitForTimeout(150);
  const frozen = await seconds(cardElapsed);
  await page.waitForTimeout(1200);
  expect(await seconds(cardElapsed)).toBe(frozen);
  await request.post(`/__test/elapsed/${f.timed}/pausing`);
  const reconnectedFact = await serverTask(request, f.timed);
  expect(reconnectedFact.status).toBe("pausing");
  expect(reconnectedFact.elapsed).toMatchObject({ state: "recorded", runningSince: null });
  const reconnectedSeconds = serverSeconds(reconnectedFact);
  expect(reconnectedSeconds).toBeGreaterThanOrEqual(frozen);

  await request.post("/__test/evolution/connection", { data: { blocked: false } });
  await expect.poll(() => eventSourceReady(page)).toBe(true);
  await expect(card.locator(".badge")).toHaveText("正在暂停");
  await expect.poll(() => seconds(cardElapsed)).toBe(reconnectedSeconds);
  await page.waitForTimeout(1200);
  expect(await seconds(cardElapsed)).toBe(reconnectedSeconds);
});

test("failed and completed tasks keep their settled totals", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/projects/P-000000000001");

  const failedCard = boardCard(page, f.failed);
  const failedElapsed = readout(failedCard);
  await expect(failedElapsed).toHaveAttribute("data-elapsed-running", "true");
  await request.post(`/__test/elapsed/${f.failed}/fail`);
  const failedTask = await serverTask(request, f.failed);
  expect(failedTask.status).toBe("failed");
  expect(failedTask.elapsed).toMatchObject({ state: "recorded", runningSince: null });
  const failedSeconds = serverSeconds(failedTask);
  await expect(failedCard.locator(".badge")).toHaveText("需处理");
  await expect(failedElapsed).toHaveAttribute("data-elapsed-running", "false");
  await expect.poll(() => seconds(failedElapsed)).toBe(failedSeconds);
  await page.waitForTimeout(1200);
  expect(await seconds(failedElapsed)).toBe(failedSeconds);

  await failedCard.locator(".card-open").click();
  const failedDetail = page.getByRole("dialog", { name: "Task 详情" });
  await expect(failedDetail.locator(".drawer-meta .badge").first()).toHaveText("需处理");
  await expect.poll(() => seconds(detailReadout(failedDetail))).toBe(failedSeconds);
  await failedDetail.getByRole("button", { name: "关闭详情" }).click();
  await expect(failedCard.locator(".card-open")).toBeFocused();

  const doneCard = boardCard(page, f.done);
  const doneElapsed = readout(doneCard);
  await expect(doneElapsed).toHaveAttribute("data-elapsed-running", "true");
  await request.post(`/__test/elapsed/${f.done}/complete`);
  const doneTask = await serverTask(request, f.done);
  expect(doneTask.status).toBe("completed");
  expect(doneTask.result?.summary).toContain("Controlled elapsed fixture");
  expect(doneTask.elapsed).toMatchObject({ state: "recorded", runningSince: null });
  const doneSeconds = serverSeconds(doneTask);
  await expect(doneCard.locator(".badge")).toHaveText("已完成");
  await expect(doneElapsed).toHaveAttribute("data-elapsed-running", "false");
  await expect.poll(() => seconds(doneElapsed)).toBe(doneSeconds);
  await page.waitForTimeout(1200);
  expect(await seconds(doneElapsed)).toBe(doneSeconds);
});

test("historical and never-started tasks stay empty and the detail distinguishes their reasons", async ({ page, request }) => {
  const f = await setup(request);
  await page.goto("/projects/P-000000000001");

  const legacyCard = boardCard(page, f.legacy);
  await expect(legacyCard).toBeVisible();
  await expect(readout(legacyCard)).toHaveCount(0);
  await legacyCard.locator(".card-open").click();
  const legacyDetail = page.getByRole("dialog", { name: "Task 详情" });
  const legacyElapsed = detailReadout(legacyDetail);
  await expect(legacyElapsed).toHaveAttribute("data-elapsed-state", "not-recorded");
  await expect(legacyElapsed).toHaveAttribute("data-elapsed-running", "false");
  await expect(legacyElapsed).toContainText("未记录");
  const elapsedHelp = legacyDetail.getByRole("button", { name: /累计执行时长/ });
  await page.keyboard.press("Tab");
  await elapsedHelp.focus();
  await expect(legacyDetail.getByRole("tooltip")).toContainText("没有可用的计时记录");
  await page.keyboard.press("Escape");
  await expect(legacyDetail.getByRole("tooltip")).toBeHidden();
  await expect(legacyDetail).toBeVisible();
  await expect(legacyDetail.locator(".drawer-meta .badge").first()).toHaveText("需处理");
  await legacyDetail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(legacyDetail.getByRole("log", { name: "Task 执行日志" })).toContainText("历史任务执行日志");
  await legacyDetail.getByRole("button", { name: "关闭详情" }).click();
  await expect(legacyCard.locator(".card-open")).toBeFocused();

  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(evolutionCard(page, f.legacy)).toHaveCount(1);
  await expect(readout(evolutionCard(page, f.legacy))).toHaveCount(0);
  await expect(readout(evolutionCard(page, f.fresh))).toHaveCount(0);

  await page.getByRole("button", { name: "任务看板", exact: true }).click();
  const freshCard = boardCard(page, f.fresh);
  await expect(readout(freshCard)).toHaveCount(0);
  await freshCard.locator(".card-open").click();
  const freshDetail = page.getByRole("dialog", { name: "Task 详情" });
  const freshElapsed = detailReadout(freshDetail);
  await expect(freshElapsed).toHaveAttribute("data-elapsed-state", "not-started");
  await expect(freshElapsed).toHaveAttribute("data-elapsed-running", "false");
  await expect(freshElapsed).toContainText("尚未开始");
  await freshDetail.getByRole("button", { name: "关闭详情" }).click();
  await expect(freshCard.locator(".card-open")).toBeFocused();
});
