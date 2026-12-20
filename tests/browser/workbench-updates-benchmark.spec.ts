import { expect, test, type Browser, type CDPSession, type Page, type Request, type TestInfo } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { arch, cpus, platform, release } from "node:os";
import type { Snapshot, TaskView } from "../../src/shared/contracts.js";
import { taskOutput, textPieces, workbenchBench as b, type ReplayFrame, type WorkbenchSeed } from "./workbench-updates.fixture.js";

const enabled = process.env.PIDONE_WORKBENCH_BENCH === "1";
const baseline = process.env.PIDONE_WORKBENCH_BENCH_BASELINE === "1";
const rounds = 3;
const fixturePath = "/__test/workbench-updates";
const api = `/api/projects/${b.projectId}`;
const pagePath = `/projects/${b.projectId}`;
const editorSelector = '.workspace-chat [role="textbox"][contenteditable="true"]';
const coolDownMs = 600;

type LongTask = { start: number; duration: number };
type Work = { rowDates: number; sessionFilters: number; historyFilters: number; logBodySplits: number };
type MeasuredPage = {
  events?: EventSource;
  writes: { same: number; changed: number };
  work: Work;
  longTasks: LongTask[];
  drainLongTasks: () => void;
  replayReceived: Record<string, number>;
  replay: (frames: ReplayFrame[], paceMs: number) => Promise<{ deliveryMs: number }>;
  keys?: { key: string; ms: number }[];
  switchMs?: Promise<number>;
};
declare global { interface Window { __workbenchBench: MeasuredPage } }

test.skip(!enabled, "opt-in isolated workbench performance fixture (PIDONE_WORKBENCH_BENCH=1)");
test.skip(({ browserName }) => browserName !== "chromium", "Chromium CDP and Long Tasks API");

function git(...args: string[]) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function environment(browser: Browser, cpuRate: number, info: TestInfo) {
  return {
    collectedAt: new Date().toISOString(), baseline, cpuRate, rounds,
    revision: git("rev-parse", "HEAD"), srcDirty: !!git("status", "--porcelain", "--", "src"),
    productionAssets: readdirSync("dist/web/assets").filter(name => /\.(js|css)$/.test(name)),
    host: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model, logicalCpus: cpus().length },
    node: process.version, chromium: browser.version(), playwright: info.config.version,
    viewport: b.viewport, locale: "zh-CN", headless: true,
    cache: "new browser context and QueryClient per round; HTTP cache disabled; steady phases follow initial page/SSE sync",
    tailMs: coolDownMs,
    fixture: { main: b.mainCount, task: b.taskCount, history: b.messageCount, publicEvents: b.logCount,
      streamChars: b.text.length, streamUtf8Bytes: Buffer.byteLength(b.text), toolEvents: b.taskOutputCount,
      toolEnds: b.toolEnds, extraWorkerActivity: b.workerUpdates, pacedTargetMs: b.taskOutputPaceMs },
  };
}

async function instrument(page: Page, seed: WorkbenchSeed, probe: boolean) {
  await page.addInitScript(({ current, storageKey, probe }) => {
    localStorage.setItem(storageKey, JSON.stringify({ state: { sessionId: current, standaloneChat: true }, version: 0 }));
    localStorage.setItem("pidone.modelSetupSkipped", "true");
    const writes = { same: 0, changed: 0 };
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key === storageKey) writes[this.getItem(key) === value ? "same" : "changed"]++;
      return set.call(this, key, value);
    };
    const work = { rowDates: 0, sessionFilters: 0, historyFilters: 0, logBodySplits: 0 };
    // Supplemental counters, deliberately disabled in the CDP timing rounds.
    // They count inspected inputs (not DOM mutations); the positive controls
    // check that the chosen probe still sees the actual work after refactors.
    if (probe) {
      const date = Date.prototype.toLocaleString;
      Date.prototype.toLocaleString = function (...args: Parameters<typeof date>) { work.rowDates++; return date.apply(this, args); };
      const filter = Array.prototype.filter;
      Array.prototype.filter = function (...args: Parameters<typeof filter>) {
        if (this[0]?.target === "main" || this[0]?.target === "task") work.sessionFilters += this.length;
        if (this[0]?.sessionId === current && typeof this[0]?.content === "string") work.historyFilters += this.length;
        return filter.apply(this, args);
      };
      const split = String.prototype.split;
      String.prototype.split = function (separator, ...rest) {
        if (this.length > 1000 && this.startsWith("受控日志")) work.logBodySplits++;
        return Reflect.apply(split, this, [separator, ...rest]);
      };
    }
    const longTasks: LongTask[] = [];
    const record = (entries: PerformanceEntry[]) => {
      for (const { startTime: start, duration } of entries) longTasks.push({ start, duration });
    };
    const observer = new PerformanceObserver(list => record(list.getEntries()));
    observer.observe({ type: "longtask" });
    const state: MeasuredPage = window.__workbenchBench = {
      writes, work, longTasks, drainLongTasks: () => record(observer.takeRecords()), replayReceived: {},
      replay: async (frames, paceMs) => {
        const events = state.events;
        if (!events || events.readyState !== EventSource.OPEN) throw new Error("No live SSE connection to dispatch into");
        const start = performance.now();
        const channel = new MessageChannel();
        for (const [i, frame] of frames.entries()) {
          if (i) {
            if (paceMs && (frame.offset === undefined || frame.offset !== frames[i - 1]!.offset)) {
              const offset = (frame.offset ?? i / (frames.length - 1)) * paceMs;
              await new Promise(resolve => setTimeout(resolve, Math.max(0, start + offset - performance.now())));
            } else {
              // Each native SSE frame has its own event-loop task. Post without
              // intentional spacing, rather than making one synchronous DOM loop.
              await new Promise<void>(resolve => {
                channel.port1.onmessage = () => resolve();
                channel.port2.postMessage(null);
              });
            }
          }
          state.replayReceived[frame.kind] = (state.replayReceived[frame.kind] ?? 0) + 1;
          events.dispatchEvent(new MessageEvent(frame.kind, { data: JSON.stringify(frame.data) }));
        }
        channel.port1.close();
        channel.port2.close();
        return { deliveryMs: performance.now() - start };
      },
    };
    // Keep a native connection; concentrated replay calls only the installed
    // application listeners, whereas the SSE test never calls replay().
    const Native = window.EventSource;
    window.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        state.events = this;
      }
    };
  }, { current: seed.current, storageKey: `pidone-ui:${b.projectId}`, probe });
}

type NetworkRow = { request: Request; kind: "detail" | "snapshot"; task?: "large" | "avatar-only" | "other"; ended?: number;
  bytes?: number; status?: number; error?: string; bodySizeUnavailable?: true };
function networkRecorder(page: Page, seed: WorkbenchSeed) {
  const rows = new Map<Request, NetworkRow>();
  let lastRead = performance.now();
  page.on("request", request => {
    if (request.method() !== "GET") return;
    const path = new URL(request.url()).pathname;
    const id = path.startsWith(`${api}/tasks/`) ? path.slice(`${api}/tasks/`.length) : "";
    if (id && !id.includes("/")) rows.set(request, { request, kind: "detail", task: id === seed.largeTask ? "large" : id === seed.avatarOnlyTask ? "avatar-only" : "other" });
    else if (path === `${api}/snapshot`) rows.set(request, { request, kind: "snapshot" });
    else return;
    lastRead = performance.now();
  });
  page.on("response", response => {
    const row = rows.get(response.request());
    if (row) row.status = response.status();
  });
  page.on("requestfinished", async request => {
    const row = rows.get(request);
    if (!row) return;
    try { row.bytes = (await request.sizes()).responseBodySize; }
    catch { row.bodySizeUnavailable = true; }
    finally { row.ended = lastRead = performance.now(); }
  });
  page.on("requestfailed", request => {
    const row = rows.get(request);
    if (!row) return;
    row.error = request.failure()?.errorText ?? "unknown";
    row.ended = lastRead = performance.now();
  });
  return {
    mark: () => rows.size,
    async settle() {
      await expect.poll(() => performance.now() - lastRead >= 150 && [...rows.values()].every(row => row.ended !== undefined),
        { intervals: [50, 100, 150], timeout: 15_000, message: "detail/snapshot requests settle" }).toBe(true);
    },
    report(from: number) {
      const requests = [...rows.values()].slice(from).map(({ request, ended, ...row }) => {
        const timing = request.timing();
        return { ...row, startTime: timing.startTime, responseStartMs: timing.responseStart,
          responseEndMs: timing.responseEnd, pending: ended === undefined };
      });
      const startTime = requests[0]?.startTime ?? 0;
      return { groups: Object.fromEntries((["detail", "snapshot"] as const).map(kind => {
        const group = requests.filter(r => r.kind === kind);
        return [kind, { started: group.length, completed: group.filter(r => !r.error && !r.pending).length,
          canceled: group.filter(r => /aborted|cancel/i.test(r.error ?? "")).length,
          failed: group.filter(r => r.error && !/aborted|cancel/i.test(r.error)).length,
          pending: group.filter(r => r.pending).length, bytes: group.reduce((sum, r) => sum + (r.bytes ?? 0), 0) }];
      })), requests: requests.map(({ startTime: at, ...row }) => ({ ...row, startMs: at - startTime })) };
    },
  };
}

type Network = ReturnType<typeof networkRecorder>;

async function snapshotCounters(page: Page) {
  return page.evaluate(() => {
    const state = window.__workbenchBench as MeasuredPage | undefined;
    state?.drainLongTasks();
    return { time: performance.now(), origin: performance.timeOrigin,
      writes: state ? { ...state.writes } : { same: 0, changed: 0 },
      work: state ? { ...state.work } : { rowDates: 0, sessionFilters: 0, historyFilters: 0, logBodySplits: 0 },
      replay: { ...state?.replayReceived } };
  });
}

async function rendererBusy(cdp: CDPSession) {
  const metrics = await cdp.send("Performance.getMetrics");
  const duration = metrics.metrics.find(metric => metric.name === "TaskDuration")?.value;
  if (duration === undefined) throw new Error("Chromium did not expose TaskDuration");
  return duration * 1000;
}

async function sample<T>(name: string, page: Page, cdp: CDPSession, network: Network, action: () => Promise<T>) {
  const startNetwork = network.mark(), before = await snapshotCounters(page), startBusy = await rendererBusy(cdp);
  const result = await action();
  const actionEnd = await page.evaluate(() => performance.timeOrigin + performance.now());
  // Fixed drain covers queued React work and visible worker animation; wait
  // longer only if monitored HTTP is still pending. Keep wall time as well.
  await page.evaluate(ms => new Promise(resolve => setTimeout(resolve, ms)), coolDownMs);
  await network.settle();
  const endBusy = await rendererBusy(cdp), after = await snapshotCounters(page);
  const start = before.origin + before.time;
  const long = await page.evaluate(({ start, end }) => window.__workbenchBench.longTasks.map(task => ({
    ...task, start: performance.timeOrigin + task.start - start,
  })).filter(task => task.start >= 0 && task.start < end), { start, end: after.origin + after.time - start });
  const difference = <K extends string>(a: Record<K, number>, z: Record<K, number>) =>
    Object.fromEntries(Object.entries<number>(z).map(([key, value]) => [key, value - (a[key as K] ?? 0)])) as Record<K, number>;
  return { name, result, wallMs: after.origin + after.time - start, actionMs: actionEnd - start,
    rendererBusyMs: before.origin === after.origin ? endBusy - startBusy : null,
    longTasks: { count: long.length, longestMs: Math.max(0, ...long.map(row => row.duration)), entries: long },
    storage: difference(before.writes, after.writes), work: difference(before.work, after.work),
    replayReceived: difference(before.replay, after.replay), network: network.report(startNetwork) };
}

const picker = (page: Page) => page.locator(".session-picker");
const row = (page: Page, id: string) => picker(page).locator(`.session-row-open[data-session-id="${id}"]`);
const card = (page: Page, seed: WorkbenchSeed) => page.locator(`.task-card[data-task-id="${seed.largeTask}"]`);
const editor = (page: Page) => page.locator(editorSelector);

async function coldChat(page: Page, seed: WorkbenchSeed) {
  const sse = page.waitForResponse(response => new URL(response.url()).pathname === `${api}/events` && response.ok());
  await page.goto(pagePath);
  await sse;
  await expect(editor(page)).toBeVisible();
  await expect(page.locator(".task-area")).toBeHidden();
  await expect(picker(page)).toBeVisible();
  await expect(row(page, seed.current)).toHaveAttribute("aria-current", "true");
  await expect(picker(page).locator("[data-session-id]")).toHaveCount(b.mainCount);
  await expect(page.locator(".workspace-chat .messages [data-message-id]")).toHaveCount(b.messageCount);
}

async function browseTaskSessions(page: Page, seed: WorkbenchSeed) {
  await picker(page).getByRole("tab", { name: "Task 会话" }).click();
  await expect(picker(page).locator("[data-session-id]")).toHaveCount(b.taskCount);
  const searchBox = picker(page).getByRole("searchbox");
  await searchBox.fill(b.search.toLowerCase());
  await expect(picker(page).locator(".session-result-heading")).toHaveText(["Main 讨论", "Task 会话"]);
  await expect(picker(page).locator("[data-session-id]")).toHaveCount(2);
  await row(page, seed.pairedTaskSession).click();
  await expect(page.locator(".session-trigger")).toContainText(`${b.search} Task`);
  await expect(page.locator(".session-trigger .session-avatar")).toHaveAttribute("title", seed.leadName);
  await expect(row(page, seed.pairedTaskSession).locator(".session-avatar")).toHaveAttribute("title", seed.leadName);
  await row(page, seed.current).click();
  await searchBox.fill("");
  await expect(picker(page).locator("[data-session-id]")).toHaveCount(b.mainCount);
}

function replay(page: Page, frames: ReplayFrame[], paceMs = 0) {
  return page.evaluate(({ frames, paceMs }) => window.__workbenchBench.replay(frames, paceMs), { frames, paceMs });
}

function textFrames(seed: WorkbenchSeed, count: 1 | 90, snapshot = false): ReplayFrame[] {
  return textPieces(count).map((text, i) => ({ kind: "delta", data: {
    actorId: "M-bench", sessionId: seed.background, segment: seed.activity.segment, text,
    ...(snapshot && i === 0 ? { snapshot: true as const } : {}),
  } }));
}

function taskFrames(seed: WorkbenchSeed, seq: number, label: string, workers: boolean): ReplayFrame[] {
  return Array.from({ length: b.taskOutputCount }, (_, i): ReplayFrame[] => {
    const data = { ...taskOutput(seed, i, label), seq: seq + i + 1, createdAt: new Date().toISOString() };
    const offset = i / (b.taskOutputCount - 1);
    return [{ kind: "change", data, offset }, ...(workers && i >= 35 ? [{ kind: "active-workers" as const, offset, data: {
      workers: [seed.actor], outputWorkerId: seed.actor.id,
    } }] : [])];
  }).flat();
}

async function measureKeys(page: Page, text: string) {
  await editor(page).focus();
  await page.evaluate(selector => {
    const input = document.querySelector<HTMLElement>(selector);
    if (!input) throw new Error("editor not found");
    const results: NonNullable<MeasuredPage["keys"]> = window.__workbenchBench.keys = [];
    let previousKey: { key: string; time: number; previous: string } | undefined;
    input.addEventListener("keydown", event => {
      if (event.isTrusted && event.key.length === 1) previousKey = { key: event.key, time: event.timeStamp, previous: input.textContent ?? "" };
    });
    input.addEventListener("input", event => {
      if (!event.isTrusted || !previousKey) return;
      const key = previousKey;
      previousKey = undefined;
      const expected = key.previous + key.key;
      requestAnimationFrame(() => {
        if (!input.textContent?.startsWith(expected)) return;
        // One paint opportunity has elapsed since the first frame could see
        // the inserted character; this is not a physical-display timestamp.
        requestAnimationFrame(() => results.push({ key: key.key, ms: performance.now() - key.time }));
      });
    });
  }, editorSelector);
  await page.keyboard.type(text, { delay: 75 });
  await expect(editor(page)).toHaveText(text);
  await expect.poll(() => page.evaluate(() => window.__workbenchBench.keys?.length)).toBe(text.length);
  const keys = await page.evaluate(() => window.__workbenchBench.keys!);
  expect(keys.map(key => key.key).join("")).toBe(text);
  return keys.map(key => key.ms);
}

async function switchSession(page: Page, id: string, marker: string) {
  await page.evaluate(({ id, marker }) => {
    const item = document.querySelector<HTMLElement>(`.session-row-open[data-session-id="${CSS.escape(id)}"]`);
    if (!item) throw new Error("switch target missing");
    window.__workbenchBench.switchMs = new Promise<number>((resolve, reject) => {
      item.addEventListener("click", event => {
        const start = event.timeStamp;
        const check = () => {
          const msg = Array.from(document.querySelectorAll<HTMLElement>(".workspace-chat .messages [data-message-id]")).find(el =>
            el.textContent?.includes(marker) && el.checkVisibility() && el.getBoundingClientRect().bottom > 0 && el.getBoundingClientRect().top < innerHeight);
          if (item.getAttribute("aria-current") === "true" && msg) requestAnimationFrame(() => resolve(performance.now() - start));
          else if (performance.now() - start > 10_000) reject(new Error("switch did not show target history"));
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }, { once: true, capture: true });
    });
  }, { id, marker });
  // Activate the same session-row button a keyboard user would use.
  await row(page, id).press("Enter");
  return page.evaluate(() => window.__workbenchBench.switchMs!);
}

async function visibleBoard(page: Page, seed: WorkbenchSeed, marker = b.initialLogMarker as string) {
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await expect(card(page, seed).getByTestId("card-log")).toContainText(marker);
  await expect(card(page, seed)).toBeVisible();
  await card(page, seed).locator(".card-open").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.locator("#task-detail-tab-team").click();
  await expect(page.getByRole("log", { name: "Task 执行日志" })).toBeVisible();
}

async function attach(info: TestInfo, name: string, report: unknown) {
  const path = info.outputPath(name);
  await writeFile(path, JSON.stringify(report, null, 2) + "\n");
  await info.attach(name, { path, contentType: "application/json" });
}

async function verifyFixture(request: import("@playwright/test").APIRequestContext) {
  const seeded = await request.post(`${fixturePath}/seed`);
  expect(seeded.ok()).toBeTruthy();
  const seed = await seeded.json() as WorkbenchSeed;
  const snapshot = await (await request.get(`${api}/snapshot`)).json() as Snapshot;
  const history = await (await request.get(`${api}/sessions/${seed.current}/messages`)).json();
  const task = await (await request.get(`${api}/tasks/${seed.largeTask}`)).json() as TaskView;
  expect(snapshot.sessions.filter(session => session.target === "main")).toHaveLength(b.mainCount);
  expect(snapshot.sessions.filter(session => session.target === "task")).toHaveLength(b.taskCount);
  expect(snapshot.tasks).toHaveLength(b.taskCount);
  expect(history).toHaveLength(b.messageCount);
  expect(task.events).toHaveLength(b.logCount);
  expect(task.events.every(event => !event.data.hideFromLog && typeof event.data.output === "string")).toBe(true);
  expect(task.events.at(-1)?.seq).toBe(seed.initialLogSeq);
  return seed;
}

function cpuSession(page: Page, rate: number) {
  return page.context().newCDPSession(page).then(async session => {
    await session.send("Network.enable");
    await session.send("Network.setCacheDisabled", { cacheDisabled: true });
    await session.send("Performance.enable", { timeDomain: "timeTicks" });
    await session.send("Emulation.setCPUThrottlingRate", { rate });
    return session;
  });
}

async function runRound(browser: Browser, baseURL: string | undefined, seed: WorkbenchSeed, rate: number, probe = false) {
  const context = await browser.newContext({ baseURL, viewport: b.viewport, locale: "zh-CN" });
  try {
    const page = await context.newPage();
    await instrument(page, seed, probe);
    const network = networkRecorder(page, seed);
    const cdp = await cpuSession(page, rate);
    const take = <T,>(name: string, action: () => Promise<T>) => sample(name, page, cdp, network, action);
    const cold = await take("cold-standalone-chat", () => coldChat(page, seed));
    if (baseline) {
      // Existing SSE open may refetch completed detail reads; count real
      // request attempts above rather than requiring exactly one per card.
      await expect(page.locator(".task-card")).toHaveCount(6);
      expect(cold.network.requests.some(read => read.kind === "detail" && read.task === "large")).toBe(true);
      expect(cold.network.requests.some(read => read.task === "avatar-only")).toBe(false);
    }
    const taskSessions = await take("task-tab-search-switch", () => browseTaskSessions(page, seed));
    if (baseline) expect(taskSessions.network.requests.some(read => read.task === "avatar-only")).toBe(true);
    await row(page, seed.alternate).click();
    await expect(page.locator(".workspace-chat .messages")).toContainText(b.switchMessage);
    await row(page, seed.current).click();
    await network.settle();
    // Prerequisite only: same active segment in all text samples. Each next
    // replay starts by replacing (not appending to) the previous sample.
    await replay(page, [{ kind: "reply_activity", data: seed.activity }]);
    const quiet = await take("quiet-control", async () => {});
    const single = await take("text-burst-1", () => replay(page, textFrames(seed, 1, true)));
    const burst = await take("text-burst-90", () => replay(page, textFrames(seed, 90, true)));
    const sustained = await take("text-30hz-3s", () => replay(page, textFrames(seed, 90, true), 3000));
    expect(single.replayReceived.delta).toBe(1);
    expect(burst.replayReceived.delta).toBe(90);
    expect(sustained.replayReceived.delta).toBe(90);
    let seq = seed.initialLogSeq + 1000;
    const taskBursts = [];
    for (const pace of [0, b.taskOutputPaceMs]) {
      for (const workers of [false, true]) {
        const label = `BENCH-REPLAY-${pace}-${Number(workers)}`;
        const frames = taskFrames(seed, seq, label, workers);
        seq += b.taskOutputCount;
        const run = await take(`task-${pace ? "paced" : "burst"}-${workers ? "with" : "without"}-workers`, () => replay(page, frames, pace));
        expect(run.replayReceived.change).toBe(b.taskOutputCount);
        expect(run.replayReceived["active-workers"] ?? 0).toBe(workers ? b.workerUpdates : 0);
        taskBursts.push(run);
      }
    }
    const keys = await take("foreground-keys-during-30hz", async () => {
      const [delivery, keyToPaintMs] = await Promise.all([
        replay(page, textFrames(seed, 90, true), 3000), measureKeys(page, "benchmarkdraft"),
      ]);
      return { delivery, keyToPaintMs };
    });
    // A separate draft-only window allows later checks to distinguish typing
    // work from the valid storage writes and notifications in the mixed run.
    await editor(page).fill("");
    const keysOnly = await take("foreground-keys-only", () => measureKeys(page, "draft"));
    const switching = await take("keyboard-switch-during-30hz", async () => {
      // Warm the two histories before the sampled switch phase (this context
      // already validated the cold selected history). Keep the row open.
      const [delivery, switchToHistoryMs] = await Promise.all([
        replay(page, textFrames(seed, 90, true), 3000), switchSession(page, seed.alternate, b.switchMessage),
      ]);
      await row(page, seed.current).click();
      await expect(editor(page)).toHaveText("draft");
      await row(page, seed.background).click();
      await expect(page.locator(".workspace-chat .messages").getByText(b.text, { exact: true })).toHaveCount(1);
      await row(page, seed.current).click();
      return { delivery, switchToHistoryMs };
    });
    // Reload as a fresh document so browser-side task replay cannot warm the
    // visible board or be mistaken for a persistent server log.
    await coldChat(page, seed);
    await network.settle();
    const visible = await take("visible-split-and-team", () => visibleBoard(page, seed));
    const log = page.getByRole("log", { name: "Task 执行日志" });
    const visibleBurst = await take("visible-tool-ends-paced", async () => {
      const delivery = await replay(page, taskFrames(seed, seq, "BENCH-VISIBLE", true), b.taskOutputPaceMs);
      await expect(log.getByRole("button", { name: /BENCH-VISIBLE-40/ })).toBeVisible();
      return delivery;
    });
    const samples = [cold, taskSessions, quiet, single, burst, sustained, ...taskBursts, keys, keysOnly, switching, visible, visibleBurst];
    return { samples };
  } finally { await context.close(); }
}

function networking(phase: Awaited<ReturnType<typeof sample>>, kind: NetworkRow["kind"]) {
  return phase.network.groups[kind]!;
}

function assertOptimized(samples: { samples: Awaited<ReturnType<typeof sample>>[] }) {
  for (const phase of samples.samples) {
    if (phase.name === "cold-standalone-chat" || phase.name === "task-tab-search-switch")
      expect(networking(phase, "detail").started, phase.name).toBe(0);
    const transient = /^(text-|task-(burst|paced)-)/.test(phase.name);
    const typing = phase.name.startsWith("foreground-keys-");
    if (transient || typing) {
      expect(phase.storage.same, phase.name).toBe(0);
      if (transient) expect(phase.storage.changed, phase.name).toBe(0);
      if (typing) expect(phase.storage.changed, phase.name).toBeGreaterThan(0);
      expect(networking(phase, "detail").started, phase.name).toBe(0);
      expect(networking(phase, "snapshot").started, phase.name).toBe(0);
    }
    if (phase.name === "visible-tool-ends-paced") {
      expect(networking(phase, "detail").started, phase.name).toBeGreaterThan(0);
      expect(networking(phase, "detail").started, phase.name).toBeLessThan(b.toolEnds);
      expect(networking(phase, "snapshot").started, phase.name).toBe(0);
    }
  }
}

for (const rate of [1, 4]) {
  test(`workbench production measurement at ${rate}x CPU`, async ({ browser, request, baseURL }, info) => {
    test.setTimeout(240_000);
    const env = environment(browser, rate, info);
    if (baseline) {
      expect(env.revision).toBe("58609ced4b0162fdd5d7720a3e2e38d225e85eb1");
      expect(env.srcDirty).toBe(false);
    }
    const seed = await verifyFixture(request);
    const samples = [];
    for (let round = 1; round <= rounds; round++) {
      const result = await runRound(browser, baseURL, seed, rate);
      samples.push({ round, ...result });
      console.log(`workbench-updates ${rate}x CPU round ${round} recorded`);
    }
    await attach(info, `workbench-updates-${rate}x.json`, { environment: env, rounds: samples });
    if (!baseline) for (const data of samples) assertOptimized(data);
  });
}

test("workbench structural probes (outside timing rounds)", async ({ browser, request, baseURL }, info) => {
  test.setTimeout(120_000);
  const seed = await verifyFixture(request);
  const result = await runRound(browser, baseURL, seed, 1, true);
  await attach(info, "workbench-updates-probes.json", { environment: environment(browser, 1, info), purpose: "diagnostic only; do not compare timings", ...result });
  const byName = Object.fromEntries(result.samples.map(phase => [phase.name, phase.work]));
  expect(byName["cold-standalone-chat"]!.rowDates + byName["cold-standalone-chat"]!.sessionFilters).toBeGreaterThanOrEqual(b.mainCount);
  if (baseline) {
    expect(byName["text-burst-90"]!.historyFilters).toBeGreaterThanOrEqual(b.messageCount);
    expect(byName["text-burst-90"]!.logBodySplits).toBeGreaterThan(0);
  } else {
    assertOptimized(result);
    expect(byName["cold-standalone-chat"]!.historyFilters).toBeGreaterThanOrEqual(b.messageCount);
    expect(byName["visible-split-and-team"]!.logBodySplits).toBeGreaterThan(0);
    const unrelated = result.samples.filter(({ name }) => /^(text-|task-(burst|paced)-|foreground-keys-)/.test(name));
    for (const { name: phase } of unrelated) {
      const work = byName[phase]!;
      expect(work.rowDates + work.sessionFilters, phase).toBeLessThan(b.mainCount);
      expect(work.historyFilters, phase).toBeLessThan(b.messageCount);
      expect(work.logBodySplits, phase).toBe(0);
    }
  }
});

test("fixture sends real SSE and reconnects with standalone Chat before showing the board", async ({ browser, page, request }, info) => {
  test.setTimeout(90_000);
  const seed = await verifyFixture(request);
  await instrument(page, seed, false);
  const network = networkRecorder(page, seed);
  const cdp = await cpuSession(page, 1);
  const send = async (step: string) => expect((await request.post(`${fixturePath}/sse`, { data: { step } })).ok()).toBe(true);
  await coldChat(page, seed);
  await row(page, seed.background).click();
  await expect(page.locator(".messages")).toContainText(b.backgroundMessage);
  const text = await sample("real-sse-text-30hz-3s", page, cdp, network, async () => {
    await send("start");
    await expect(page.getByText("BENCH-LIVE-MID", { exact: true })).toBeVisible();
    await send("thread");
    await expect(page.getByText(`BENCH-LIVE-MID ${b.text}`, { exact: true })).toBeAttached();
    await send("finish");
    await expect(page.locator(".messages [data-message-id]")).toHaveCount(2);
    await expect(page.getByText(`BENCH-LIVE-MID ${b.text}`, { exact: true })).toHaveCount(1);
    await row(page, seed.current).click();
  });
  const reconnect = await sample("real-sse-hidden-reconnect", page, cdp, network, async () => {
    const reconnected = page.waitForResponse(res => new URL(res.url()).pathname === `${api}/events` && res.ok());
    try {
      expect((await request.post("/__test/evolution/connection", { data: { blocked: true } })).ok()).toBe(true);
      await expect.poll(() => page.evaluate(() => window.__workbenchBench.events!.readyState)).toBe(0);
    } finally {
      expect((await request.post("/__test/evolution/connection", { data: { blocked: false } })).ok()).toBe(true);
    }
    await reconnected;
    await expect(picker(page)).toBeVisible();
    await expect(page.locator(".task-area")).toBeHidden();
    await expect(page.locator(".messages [data-message-id]")).toHaveCount(b.messageCount);
  });
  await visibleBoard(page, seed);
  const tools = await sample("real-sse-visible-tools", page, cdp, network, async () => {
    await send("tools");
    const log = page.getByRole("log", { name: "Task 执行日志" });
    await expect(log.getByRole("button", { name: /BENCH-SSE-TOOL-40/ })).toBeVisible();
  });
  await attach(info, "workbench-updates-real-sse.json", { environment: environment(browser, 1, info), transport: "Store → native EventSource", samples: [text, reconnect, tools] });
  if (!baseline) expect(networking(reconnect, "detail").started).toBe(0);
});