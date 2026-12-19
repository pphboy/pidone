import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import type { ChatSession, Snapshot } from "../../src/shared/contracts.js";
import type { ProjectModelUsage } from "../../src/shared/model-usage.js";
import { sessionNamingFixture as fixture } from "../model-http.js";

const fixturePage = "/projects/P-000000000001";
const fixtureApi = `/api${fixturePage}`;

type BrowserMarks = {
  send?: number;
  autoTitleVisible?: number;
  firstPublicTextVisible?: number;
  mainIdleVisible?: number;
  busyAtTitle?: boolean;
};

type FixtureStats = {
  main: { received: number; successHeadersFlushed?: number; firstTextWritten?: number; streamEnded?: number; matchedPrompt: boolean }[];
  titles: { received: number; streamEnded?: number; userOnly: boolean; legacyAssistant: boolean; toolsPresent: boolean; maxTokens: number }[];
};

const optIn = process.env.PIDONE_NAMING_PREVIEW === "1";
const capture = process.env.PIDONE_NAMING_CAPTURE === "1";
const temporaryTitle = Array.from(fixture.prompt).slice(0, 28).join("");

test("Main first-send naming follows successful headers without waiting for the reply", async ({ page, request, browser, browserName }, info) => {
  test.skip(!optIn, "Run with PIDONE_NAMING_PREVIEW=1 for the isolated real-SDK upstream");
  const stats = async () => {
    const response = await request.get("/__test/session-naming/stats");
    expect(response.ok()).toBe(true);
    return await response.json() as FixtureStats;
  };
  const snapshot = async () => {
    const response = await request.get(`${fixtureApi}/snapshot`);
    expect(response.ok()).toBe(true);
    return await response.json() as Snapshot;
  };
  const usage = async () => {
    const response = await request.get(`${fixtureApi}/model-usage`);
    expect(response.ok()).toBe(true);
    return await response.json() as ProjectModelUsage;
  };
  await page.addInitScript(() => localStorage.setItem("pidone.language", "zh"));
  await page.goto(fixturePage);
  await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  const created = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(`${fixtureApi}/sessions`) && response.status() === 201);
  await page.locator(".deck-controls .new-main-button").click();
  const { id } = await (await created).json() as ChatSession;
  const sessionRow = page.locator(`.session-row:has(.session-row-open[data-session-id="${id}"])`);
  const header = page.locator(".deck-context b");
  const stop = page.getByRole("button", { name: "停止生成", exact: true });
  const publicText = page.locator(".messages .assistant").getByText(fixture.firstText, { exact: true });
  await page.getByRole("textbox", { name: "输入消息", exact: true }).fill(fixture.prompt);
  const send = page.getByRole("button", { name: "发送消息", exact: true });
  // Use button click, rendered frames and the stop/busy indicator. Wall-clock
  // milliseconds can be paired with the loopback upstream on this same host.
  const readMarks = () => page.evaluate(() => (window as Window & { namingMarks?: BrowserMarks }).namingMarks!);
  await send.evaluate((element, { title, firstText }) => {
    element.addEventListener("click", () => {
      const marks: BrowserMarks = { send: Date.now() };
      (window as Window & { namingMarks?: BrowserMarks }).namingMarks = marks;
      let sawBusy = false;
      const visible = (node: Element | null) => !!node?.getClientRects().length && getComputedStyle(node).visibility !== "hidden";
      function frame() {
        const now = Date.now();
        const heading = document.querySelector(".deck-context b");
        const busy = visible(document.querySelector(".deck-activity"));
        if (busy) sawBusy = true;
        if (!marks.autoTitleVisible && heading?.textContent === title && visible(heading)) {
          marks.autoTitleVisible = now;
          marks.busyAtTitle = busy;
        }
        if (!marks.firstPublicTextVisible && Array.from(document.querySelectorAll(".messages .assistant p"))
          .some(node => node.textContent?.includes(firstText) && visible(node))) marks.firstPublicTextVisible = now;
        if (!marks.mainIdleVisible && sawBusy && !busy) marks.mainIdleVisible = now;
        if (!marks.autoTitleVisible || !marks.firstPublicTextVisible || !marks.mainIdleVisible) requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }, { once: true });
  }, { title: fixture.title, firstText: fixture.firstText });

  await send.click();
  await expect.poll(async () => (await stats()).main.length).toBe(1);
  const beforeHeaders = await stats();
  expect(beforeHeaders.main[0]).toMatchObject({ matchedPrompt: true });
  expect(beforeHeaders.main[0]!.successHeadersFlushed).toBeUndefined();
  expect(beforeHeaders.titles).toHaveLength(0);
  await expect(header).toHaveText(temporaryTitle);
  await expect(stop).toBeVisible();

  if (!await page.locator(".session-picker").isVisible()) await page.locator(".session-trigger").click();
  const search = page.getByLabel("搜索会话");
  await search.fill(temporaryTitle);
  await sessionRow.hover();
  await sessionRow.locator(".session-row-open").hover();
  await sessionRow.locator(".session-row-rename").click();
  const editor = page.getByLabel("会话名称");
  await editor.fill("尚未保存的编辑内容");
  await expect(editor).toBeFocused();

  // SDK startup (including after the 2xx headers) can legitimately touch
  // updatedAt. Sample during the independent title response delay, before any
  // Main text, and insert a newer row so a rename timestamp would be visible.
  if (!capture) await expect.poll(async () => (await stats()).titles.length, { intervals: [50, 100] }).toBe(1);
  const beforeName = (await snapshot()).sessions.find(row => row.id === id)!;
  expect(beforeName.name).toBe(temporaryTitle);
  const neighborResponse = await request.post(`${fixtureApi}/sessions`, { data: { name: "Ordering reference" } });
  expect(neighborResponse.status()).toBe(201);
  const neighbor = await neighborResponse.json() as ChatSession;
  expect(neighbor.updatedAt > beforeName.updatedAt).toBe(true);
  const rowIds = () => page.locator(".session-picker .session-row-open").evaluateAll(rows => rows.map(row => row.getAttribute("data-session-id")));

  await expect(header).toHaveText(fixture.title);
  await expect.poll(async () => (await readMarks()).autoTitleVisible).toBeGreaterThan(0);
  await expect(editor).toHaveValue("尚未保存的编辑内容");
  await expect(editor).toBeFocused();
  if (!capture) {
    expect((await readMarks()).busyAtTitle).toBe(true);
    const whenNamed = await stats();
    expect(whenNamed.main[0]!.firstTextWritten).toBeUndefined();
    expect(whenNamed.main[0]!.streamEnded).toBeUndefined();
    await expect(publicText).toHaveCount(0);
    await expect(stop).toBeVisible();
    const current = await snapshot();
    expect(current.busySessionIds).toContain(id);
    expect(current.sessions.find(row => row.id === id)).toMatchObject({ name: fixture.title, updatedAt: beforeName.updatedAt });
    expect(await usage()).toMatchObject({ total: 10, models: [{ modelId: fixture.model, historical: false, main: { total: 10 }, tasks: [] }] });
  }
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(search).toHaveValue(temporaryTitle);
  await expect(search).toBeFocused();
  await expect(page.locator(".session-row")).toHaveCount(0);
  await search.fill(fixture.title);
  await expect(sessionRow.locator(".session-row-name")).toHaveText(fixture.title);
  if (!capture) {
    await expect(sessionRow.locator(".thinking-dot")).toBeVisible();
    await expect(stop).toBeVisible();
    await page.screenshot({ path: info.outputPath("automatic-title-while-main-busy.png") });
  }
  await search.fill("");
  if (!capture) await expect.poll(async () => (await rowIds()).slice(0, 2)).toEqual([neighbor.id, id]);

  await expect.poll(async () => (await readMarks()).firstPublicTextVisible).toBeGreaterThan(0);
  await expect.poll(async () => (await readMarks()).mainIdleVisible).toBeGreaterThan(0);
  await expect(stop).toBeHidden();
  await expect.poll(async () => (await snapshot()).busySessionIds.includes(id)).toBe(false);
  const marks = await readMarks();
  const upstream = await stats();
  expect(upstream.main).toHaveLength(1);
  expect(upstream.titles).toHaveLength(1);
  const main = upstream.main[0]!;
  const title = upstream.titles[0]!;
  expect(title).toMatchObject({ maxTokens: 80, toolsPresent: false });
  if (capture) expect(title.userOnly || title.legacyAssistant).toBe(true);
  else expect(title).toMatchObject({ userOnly: true, legacyAssistant: false });
  expect(title.received).toBeGreaterThanOrEqual(main.successHeadersFlushed!);
  expect(marks.firstPublicTextVisible!).toBeGreaterThanOrEqual(main.firstTextWritten!);
  expect(marks.mainIdleVisible!).toBeGreaterThanOrEqual(main.streamEnded!);
  expect(marks.autoTitleVisible!).toBeGreaterThanOrEqual(title.streamEnded!);
  expect(marks.firstPublicTextVisible!).toBeLessThan(marks.mainIdleVisible!);
  if (!capture) {
    expect(marks.autoTitleVisible!).toBeLessThan(marks.firstPublicTextVisible!);
    expect(title.received).toBeLessThan(main.firstTextWritten!);
  }
  const elapsed = (stamp: number | undefined) => stamp === undefined ? null : stamp - marks.send!;
  const evidence = {
    kind: "headless browser with real Pi SDK and fixed loopback HTTP responses (not real-model latency)",
    mode: capture ? "capture" : "verify",
    sourceRevision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    sourceModified: !!execFileSync("git", ["status", "--porcelain", "--", "src"], { encoding: "utf8" }).trim(),
    browser: { name: browserName, version: browser.version(), viewport: page.viewportSize(), language: "zh", headless: true },
    node: process.version,
    platform: process.platform,
    prompt: fixture.prompt,
    title: fixture.title,
    delayPlanMs: fixture.delays,
    elapsedFromSendMs: {
      mainRequestReceived: elapsed(main.received),
      mainSuccessHeadersFlushed: elapsed(main.successHeadersFlushed),
      titleRequestReceived: elapsed(title.received),
      titleResponseEnded: elapsed(title.streamEnded),
      autoTitleVisible: elapsed(marks.autoTitleVisible),
      firstPublicTextWritten: elapsed(main.firstTextWritten),
      firstPublicTextVisible: elapsed(marks.firstPublicTextVisible),
      mainResponseEnded: elapsed(main.streamEnded),
      mainIdleVisible: elapsed(marks.mainIdleVisible),
    },
    busyAtTitle: marks.busyAtTitle,
    titleInput: title.userOnly ? "user-only" : "legacy-user-and-assistant",
    requestCounts: { main: upstream.main.length, titles: upstream.titles.length },
  };
  const evidencePath = info.outputPath("session-naming-timing.json");
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2) + "\n");
  await info.attach("naming timing", { path: evidencePath, contentType: "application/json" });
  const expectedTotal = fixture.mainUsage.input + fixture.mainUsage.output + fixture.titleUsage.input + fixture.titleUsage.output;
  await expect.poll(usage).toMatchObject({ total: expectedTotal, models: [{ modelId: fixture.model, historical: false, main: { total: expectedTotal }, tasks: [] }] });
  await page.reload();
  await expect(header).toHaveText(fixture.title);
  if (!await page.locator(".session-picker").isVisible()) await page.locator(".session-trigger").click();
  await expect(sessionRow.locator(".session-row-name")).toHaveText(fixture.title);
  expect((await stats()).titles).toHaveLength(1);
});
