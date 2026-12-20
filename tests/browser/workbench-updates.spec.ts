import { expect, test, type APIRequestContext, type Page, type Request } from "@playwright/test";
import type { Snapshot, TaskView } from "../../src/shared/contracts.js";
import { workbenchBench as b, type WorkbenchSeed } from "./workbench-updates.fixture.js";

const fixture = "/__test/workbench-updates";
const api = `/api/projects/${b.projectId}`;
const project = `/projects/${b.projectId}`;
const picker = (page: Page) => page.locator(".session-picker");
const row = (page: Page, id: string) => picker(page).locator(`[data-session-id="${id}"]`);
const toolbarAvatar = (page: Page) => page.locator(".session-trigger .session-avatar");
const card = (page: Page, id: string) => page.locator(`.task-card[data-task-id="${id}"]`);
const tab = (page: Page, name: string) => page.getByRole("dialog", { name: "Task 详情" }).getByRole("tab", { name, exact: true });
const board = (page: Page) => page.getByRole("region", { name: "任务看板", exact: true });

// Isolate these mutations from both the measurement rounds and other fixtures.
test.skip(process.env.PIDONE_WORKBENCH_REGRESSION !== "1", "run the isolated workbench regression fixture explicitly");

async function seed(request: APIRequestContext) {
  const response = await request.post(`${fixture}/seed`);
  expect(response.ok()).toBeTruthy();
  return await response.json() as WorkbenchSeed;
}

function watchReads(page: Page) {
  const reads: { request: Request; path: string; state: "pending" | "finished" | "failed" }[] = [];
  let latest = performance.now();
  page.on("request", request => {
    const pathname = new URL(request.url()).pathname;
    if (request.method() !== "GET" || !pathname.startsWith(`${api}/`) || pathname === `${api}/events`) return;
    latest = performance.now();
    reads.push({ request, path: pathname.slice(api.length), state: "pending" });
  });
  const finish = (request: Request, state: "finished" | "failed") => {
    const row = reads.find(read => read.request === request);
    if (row) { row.state = state; latest = performance.now(); }
  };
  page.on("requestfinished", request => finish(request, "finished"));
  page.on("requestfailed", request => finish(request, "failed"));
  return {
    reads,
    detail: (from = 0) => reads.slice(from).filter(({ path }) => /^\/tasks\/T-[^/]+$/.test(path)),
    async settle() {
      // Wait past the event coalescing window after the last observed start/end,
      // not just until an initial response arrives or the DOM already looks right.
      await expect.poll(() => reads.every(row => row.state !== "pending") && performance.now() - latest >= 350,
        { message: "scoped GETs have completed and remained idle" }).toBe(true);
    },
  };
}

function connectionResponse(page: Page) {
  return page.waitForResponse(response => new URL(response.url()).pathname === `${api}/events` && response.ok());
}

async function coldChat(page: Page, id: string) {
  await page.addInitScript(({ key, id }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ state: { sessionId: id, standaloneChat: true }, version: 0 }));
    localStorage.setItem("pidone.modelSetupSkipped", "true");
    // Observe the native transport (no synthetic dispatch or replacement).
    const native = window.EventSource;
    window.EventSource = class extends native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        this.addEventListener("open", () => { document.documentElement.dataset.fixtureConnection = "open"; });
        this.addEventListener("error", () => { document.documentElement.dataset.fixtureConnection = "lost"; });
        this.addEventListener("change", (event: MessageEvent<string>) => {
          const { data, summary } = JSON.parse(event.data);
          const observed = document.documentElement.dataset;
          if (data.check?.name === "Bench overlap check")
            observed.fixtureCheckDeliveries = String(Number(observed.fixtureCheckDeliveries ?? 0) + 1);
          if (summary === "BENCH-HIDDEN-4") observed.fixtureHiddenEvent = event.lastEventId;
        });
      }
    };
  }, { key: `pidone-ui:${b.projectId}`, id });
  const connected = connectionResponse(page);
  await page.goto(project);
  await connected;
  await expect(picker(page)).toBeVisible();
  await expect(page.locator(".task-area")).toBeHidden();
  await expect(row(page, id)).toHaveAttribute("aria-current", "true");
  await expect(picker(page).locator("[data-session-id]")).toHaveCount(b.mainCount);
  await expect(page.locator(".workspace-chat .messages [data-message-id]")).toHaveCount(b.messageCount);
}

async function reconnect(page: Page, request: APIRequestContext, offline: () => Promise<void> = async () => {}) {
  const toggle = async (blocked: boolean) => expect((await request.post("/__test/evolution/connection", { data: { blocked } })).ok()).toBe(true);
  await toggle(true);
  try {
    await expect(page.locator("html")).toHaveAttribute("data-fixture-connection", "lost");
    await offline();
  } finally { await toggle(false); }
  await expect(page.locator("html")).toHaveAttribute("data-fixture-connection", "open");
}

function gate() {
  let isOpen = false;
  let resolve!: () => void;
  const wait = new Promise<void>(done => { resolve = done; });
  const open = () => { isOpen = true; resolve(); };
  return { open, wait, reached: (message: string) => expect.poll(() => isOpen, { message }).toBe(true) };
}

function assertChatReads(paths: string[]) {
  const ordinary = new Set(["/snapshot", "/message-center", "/main/settings", "/tasklead/settings", "/agent-resources", "/model-settings", "/memory"]);
  expect(paths.filter(path => !ordinary.has(path) && !/^\/sessions\/[^/]+\/(messages|memory-proposals)$/.test(path)), "no detail, identity fan-out or replacement endpoint in Chat").toEqual([]);
}

test("cold standalone Chat uses one snapshot identity source across rows, search and a real reconnect", async ({ page, request }) => {
  const data = await seed(request);
  const snapshot = await (await request.get(`${api}/snapshot`)).json() as Snapshot;
  const lateSession = snapshot.sessions.find(session => session.taskId === data.avatarOnlyTask)!;
  const reads = watchReads(page);
  await coldChat(page, data.current);
  await reads.settle();
  expect(reads.detail()).toHaveLength(0);

  function identity(id: string, name: string, status: "running" | "completed", second: number, sessionId = lateSession.id) {
    return request.post(`/__test/live/${data.avatarOnlyTask}/identity`, { data: {
      id, name, role: "taskLead", status, sessionId, createdAt: `2026-01-01T00:00:${String(second).padStart(2, "0")}Z`,
    } });
  }
  await picker(page).getByRole("tab", { name: "Task 会话" }).click();
  await expect(picker(page).locator("[data-session-id]")).toHaveCount(b.taskCount);
  await expect(row(page, data.pairedTaskSession).locator(".session-avatar")).toHaveAttribute("title", data.leadName);
  const search = picker(page).getByRole("searchbox");
  await search.fill(b.search.toLowerCase());
  await expect(picker(page).locator(".session-result-heading")).toHaveText(["Main 讨论", "Task 会话"]);
  await expect(picker(page).locator("[data-session-id]")).toHaveCount(2);
  await row(page, data.pairedTaskSession).click();
  await expect(toolbarAvatar(page)).toHaveAttribute("title", data.leadName);
  await expect(row(page, data.pairedTaskSession).locator(".session-avatar .pixel-avatar")).toHaveAttribute("style", (await toolbarAvatar(page).locator(".pixel-avatar").getAttribute("style"))!);
  await row(page, data.current).click();
  await expect(toolbarAvatar(page)).toHaveAttribute("title", "Main");

  await search.fill(lateSession.name);
  await row(page, lateSession.id).click();
  const lateAvatar = row(page, lateSession.id).locator(".session-avatar");
  for (const avatar of [lateAvatar, toolbarAvatar(page)]) await expect(avatar).toHaveAttribute("title", "TaskLead 身份未记录");
  await reconnect(page, request, async () => {
    for (const result of [
      await identity(`${data.avatarOnlyTask}-latest`, "Bench recent historical lead", "completed", 3),
      await identity(`${data.avatarOnlyTask}-older`, "Bench older historical lead", "completed", 2),
      await identity(`${data.avatarOnlyTask}-mismatch`, "Wrong session lead", "running", 4, data.pairedTaskSession),
    ]) expect(result.ok()).toBe(true);
    await expect(toolbarAvatar(page)).toHaveAttribute("title", "TaskLead 身份未记录");
  });
  for (const avatar of [lateAvatar, toolbarAvatar(page)]) await expect(avatar).toHaveAttribute("title", "Bench recent historical lead");
  expect((await identity(`${data.avatarOnlyTask}-running`, "Bench running replacement", "running", 1)).ok()).toBe(true);
  for (const avatar of [lateAvatar, toolbarAvatar(page)]) await expect(avatar).toHaveAttribute("title", "Bench running replacement");
  await expect(page.locator(".task-area")).toBeHidden();
  await expect(search).toHaveValue(lateSession.name);
  await expect(row(page, lateSession.id)).toHaveAttribute("aria-current", "true");
  await reads.settle();
  assertChatReads(reads.reads.map(read => read.path));
});

test("visible board and explicit detail share one in-flight read and one necessary tail; real reconnect rejects the old read", async ({ page, request }) => {
  const data = await seed(request);
  const reads = watchReads(page);
  const task = card(page, data.largeTask);
  const drawer = page.getByRole("dialog", { name: "Task 详情" });
  const log = drawer.getByRole("log", { name: "Task 执行日志" });
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  const search = page.getByRole("searchbox", { name: "搜索任务" });
  const progress = drawer.getByRole("progressbar", { name: "进度 / Todos" });
  const member = drawer.locator(`[data-execution-id="${data.actor.id}"]`);
  const path = `/tasks/${data.largeTask}`;
  const send = async (step: string) => expect((await request.post(`${fixture}/sse`, { data: { step } })).ok()).toBe(true);
  await coldChat(page, data.current);
  await reads.settle();
  const boardRead = gate(), showBoard = gate();
  const pattern = `**${api}${path}`;
  await page.route(pattern, async route => {
    const response = await route.fetch();
    boardRead.open();
    await showBoard.wait;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await page.getByRole("button", { name: "与任务看板并排" }).click();
    await boardRead.reached("initial board detail response is held");
    await expect(board(page)).toBeVisible();
    await expect(page.locator(".workspace-chat")).toBeVisible();
    await search.fill(b.search);
    await expect(board(page).locator(".task-card")).toHaveCount(1);
    await task.locator(".card-open").click();
    await expect(drawer).toBeVisible();
    showBoard.open();
  } finally { showBoard.open(); }
  await expect(progress).toHaveAttribute("value", "0");
  await expect(task.getByTestId("card-log")).toContainText(b.initialLogMarker);
  await tab(page, "团队").click();
  await expect(member).toContainText(data.actor.name);
  await reads.settle();
  expect(reads.detail().filter(read => read.path === path)).toHaveLength(1);

  const start = reads.reads.length;
  await send("overlap-start");
  const live = log.getByRole("button", { name: /BENCH-OVERLAP-0/ });
  await expect(live).toContainText("BENCH-OVERLAP-1 public output");
  await reads.settle();
  expect(reads.reads.slice(start).filter(read => read.path === path || read.path === "/snapshot")).toEqual([]);

  const firstCaptured = gate(), firstReleased = gate(), tailCaptured = gate(), tailReleased = gate();
  let initial: TaskView | undefined, final: TaskView | undefined, requestNo = 0;
  await page.route(pattern, async route => {
    const n = ++requestNo;
    if (n > 2) return route.continue();
    const response = await route.fetch();
    if (n === 1) { initial = await response.json(); firstCaptured.open(); await firstReleased.wait; }
    else { final = await response.json(); tailCaptured.open(); await tailReleased.wait; }
    await route.fulfill({ response });
  });
  const check = log.getByRole("button", { name: /Bench overlap check/ });
  try {
    await send("overlap-first-end");
    await firstCaptured.reached("first tool end starts a read before the rest of the batch");
    expect(initial?.todos.map(todo => todo.done)).toEqual([false]);
    expect(initial?.checks).toEqual([]);
    expect(initial?.executions.find(row => row.id === data.actor.id)?.status).toBe("running");
    await send("overlap-rest");
    await expect(check).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-fixture-check-deliveries", "1");
    await expect(member).toContainText("Bench settled worker");
    await expect(member).toContainText("已完成");
    expect(reads.detail(start).map(read => [read.path, read.state])).toEqual([[path, "pending"]]);
    firstReleased.open();
    await tailCaptured.reached("one follow-up reads facts missed by the held response");
    expect(final?.todos.map(todo => todo.done)).toEqual([true]);
    expect(final?.checks.map(row => row.name)).toContain("Bench overlap check");
    // The first response is stale while the tail is deliberately still blocked.
    await expect(check).toHaveCount(1);
    await expect(member).toContainText("Bench settled worker");
    await expect.poll(() => reads.detail(start).map(read => read.state)).toEqual(["finished", "pending"]);
    await tab(page, "任务").click();
    await expect(progress).toHaveAttribute("value", "0");
    tailReleased.open();
    await expect(progress).toHaveAttribute("value", "1");
    await reads.settle();
    expect(reads.detail(start).map(read => [read.path, read.state])).toEqual([[path, "finished"], [path, "finished"]]);
    expect(reads.reads.slice(start).filter(read => read.path === "/snapshot")).toHaveLength(0);
  } finally {
    firstReleased.open();
    tailReleased.open();
    await page.unroute(pattern);
  }

  await tab(page, "团队").click();
  await expect(check).toHaveCount(1);
  await check.click();
  const reader = drawer.getByRole("region", { name: "日志详情" });
  await expect(reader).toContainText("Bench overlap check");
  const oldCaptured = gate(), oldReleased = gate();
  const reconnectStart = reads.reads.length;
  await page.route(pattern, async route => {
    const response = await route.fetch();
    oldCaptured.open();
    await oldReleased.wait;
    await route.fulfill({ response }).catch(error => {
      if (!/aborted|canceled|already handled|Invalid InterceptionId/i.test(String(error))) throw error;
    });
  }, { times: 1 });
  try {
    await send("overlap-first-end");
    await oldCaptured.reached("an old HTTP response is held before disconnect");
    await reconnect(page, request, async () => {
      await send("overlap-offline");
      await expect(drawer).not.toContainText("Bench phase from reconnect");
    });
    await expect.poll(() => reads.detail(reconnectStart).map(read => [read.path, read.state])).toEqual([[path, "failed"], [path, "finished"]]);
    oldReleased.open();
    await reads.settle();
    expect(reads.detail(reconnectStart).map(read => read.path)).toEqual([path, path]);
    await expect(drawer).toContainText("Bench phase from reconnect");
    await expect(page.locator("html")).toHaveAttribute("data-fixture-check-deliveries", "2");
    await expect(reader).toContainText("Bench overlap check");
    await expect(member).toContainText("Bench settled worker");
    await drawer.getByRole("button", { name: "返回团队日志" }).click();
    await expect(check).toHaveCount(1);
    await tab(page, "任务").click();
    await expect(progress).toHaveAttribute("value", "1");
  } finally {
    oldReleased.open();
    await page.unroute(pattern);
  }

  await drawer.getByRole("button", { name: "关闭详情" }).click();
  await expect(board(page).locator(".task-card")).toHaveCount(1);
  await rail.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(page.locator(".task-area")).toBeHidden();
  await reads.settle();
  const hidden = reads.reads.length;
  await send("hidden-update");
  await expect(page.locator("html")).toHaveAttribute("data-fixture-hidden-event", /^\d+$/);
  await reads.settle();
  expect(reads.detail(hidden)).toHaveLength(0);
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await expect(search).toHaveValue(b.search);
  await expect(board(page).locator(".task-card")).toHaveCount(1);
  await expect(task.getByTestId("card-log")).toContainText("BENCH-HIDDEN");
  await search.fill("");
  await page.getByRole("button", { name: /展开更早的/ }).click();
  await expect(board(page).locator(".task-card")).toHaveCount(b.taskCount);
  const position = await board(page).evaluate(node => { node.scrollTop = 480; return node.scrollTop; });
  expect(position).toBeGreaterThan(0);
  await rail.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(page.locator(".task-area")).toBeHidden();
  await rail.getByRole("button", { name: "任务看板", exact: true }).click();
  await expect(board(page).locator(".task-card")).toHaveCount(b.taskCount);
  expect(await board(page).evaluate(node => node.scrollTop)).toBe(position);
  await reads.settle();

  // A direct task entry performs its own read from a fresh query cache. SSE
  // open may also calibrate that visible detail, but no hidden card can read.
  await rail.getByRole("button", { name: "Chat", exact: true }).click();
  const linked = reads.reads.length;
  await page.goto(`${project}?task=${data.avatarOnlyTask}`);
  await expect(page.locator(".task-area")).toBeHidden();
  await expect(drawer.getByRole("heading", { name: "Bench Task 001", exact: true })).toBeVisible();
  await reads.settle();
  expect([...new Set(reads.detail(linked).map(read => read.path))]).toEqual([`/tasks/${data.avatarOnlyTask}`]);
  expect(reads.detail(linked).length).toBeLessThanOrEqual(2);
  await expect(drawer).not.toContainText("Bench settled worker");
});
