import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";

type Fixture = {
  session: string;
  timed: string;
  legacy: string;
  fresh: string;
  failed: string;
  done: string;
};

type Locale = "zh-CN" | "en";
type Box = { x: number; y: number; width: number; height: number };

async function setup(request: APIRequestContext): Promise<Fixture> {
  const response = await request.post("/__test/elapsed/setup");
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<Fixture>;
}

test.afterEach(async ({ request }) => {
  await request.post("/__test/elapsed/cleanup");
});

const boardCard = (page: Page, id: string) => page.locator(`.task-card[data-task-id="${id}"]`);
const evolutionCard = (page: Page, id: string) => page.locator(`.tree-task[data-task-id="${id}"]`);
const cardOpen = (card: Locator) => card.locator(".card-open");
const compactReadout = (scope: Locator) => scope.locator('[data-role="task-elapsed"]');
const detailReadout = (detail: Locator) =>
  detail.locator('[data-role="task-elapsed"][data-elapsed-variant="detail"]');

async function bounds(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected a rendered box");
  return box;
}

function overlaps(a: Box, b: Box): boolean {
  return (
    a.x < b.x + b.width - 1 &&
    b.x < a.x + a.width - 1 &&
    a.y < b.y + b.height - 1 &&
    b.y < a.y + a.height - 1
  );
}

async function expectNoOverlap(a: Locator, b: Locator, reason: string) {
  expect(overlaps(await bounds(a), await bounds(b)), reason).toBe(false);
}

async function expectWithin(inner: Locator, outer: Locator, reason: string) {
  const i = await bounds(inner);
  const o = await bounds(outer);
  expect(i.x >= o.x - 1 && i.y >= o.y - 1, reason).toBe(true);
  expect(i.x + i.width <= o.x + o.width + 1, reason).toBe(true);
  expect(i.y + i.height <= o.y + o.height + 1, reason).toBe(true);
}

async function expectUnclipped(locator: Locator) {
  expect(await locator.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
}

async function expectNoDocumentOverflow(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

async function seconds(locator: Locator): Promise<number> {
  await expect(locator).toHaveAttribute("data-elapsed-state", "recorded");
  const value = await locator.getAttribute("data-elapsed-seconds");
  if (value === null) throw new Error("Missing elapsed seconds");
  return Number(value);
}

async function chooseLanguage(page: Page, target: Locale) {
  const current = (await page.locator("html").getAttribute("lang")) === "en" ? "en" : "zh-CN";
  if (current === target) return;
  const english = current === "zh-CN";
  await page.getByRole("button", { name: english ? "设置" : "Settings", exact: true }).click();
  await page.getByRole("button", { name: english ? "全局设置" : "Global settings", exact: true }).click();
  await page.getByRole("tab", { name: english ? "语言" : "Language" }).click();
  await page.getByRole("combobox", { name: english ? "语言" : "Language" }).selectOption(target);
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("lang", target);
}

const detailName = (locale: Locale) => locale === "zh-CN" ? "Task 详情" : "Task details";
const closeDetail = (detail: Locator, locale: Locale) =>
  detail.getByRole("button", { name: locale === "zh-CN" ? "关闭详情" : "Close details" });

async function expectCompactReadout(readout: Locator, locale: Locale) {
  await expect(readout).toBeVisible();
  await expect(readout).toHaveAttribute("data-elapsed-state", "recorded");
  await expect(readout.locator("[data-elapsed-value]")).toHaveText(/^\d{2,}:\d{2}:\d{2}$/);
  const summary = readout.locator(".sr-only");
  await expect(summary).toContainText(locale === "zh-CN" ? "累计执行时长" : "Cumulative run time");
  await expect(summary).toContainText(locale === "zh-CN" ? "暂停不计" : "Pauses excluded");
}

async function expectEmptyDetail(detail: Locator, locale: Locale, state: "not-started" | "not-recorded") {
  const readout = detailReadout(detail);
  await expect(readout).toHaveAttribute("data-elapsed-state", state);
  await expect(readout).toHaveAttribute("data-elapsed-running", "false");
  const copy = locale === "zh-CN"
    ? state === "not-started" ? "尚未开始" : "未记录"
    : state === "not-started" ? "Not started" : "Not recorded";
  await expect(readout.locator("[data-elapsed-value]")).toHaveText(copy);
  await expectTimingExplanation(detail, readout, locale, state === "not-recorded");
}

async function expectRecordedDetail(detail: Locator, locale: Locale) {
  const readout = detailReadout(detail);
  await expect(readout).toHaveAttribute("data-elapsed-state", "recorded");
  await expect(readout).toHaveAccessibleName(locale === "zh-CN" ? /^累计执行时长/ : /^Cumulative run time/);
  await expect(readout.locator("[data-elapsed-value]"))
    .toHaveText(locale === "zh-CN" ? /(小时|分|秒)/ : /(hr|min|sec)/);
  await expectTimingExplanation(detail, readout, locale, false);
  await expectWithin(readout, detail.locator(".drawer-meta"), "the labelled total stays inside the drawer meta");
  await expectNoOverlap(readout, detail.locator(".drawer-meta .badge").first(), "the total clears the status badge");
  await expectUnclipped(readout);
}

async function expectTimingExplanation(detail: Locator, readout: Locator, locale: Locale, historical: boolean) {
  const rule = detail.locator(".task-timing-tooltip");
  await expect(rule).toBeHidden();
  const body = detail.locator(".task-details-panels");
  const box = await bounds(body);
  await readout.hover();
  await expect(rule).toBeVisible();
  await expect(rule).toContainText(locale === "zh-CN"
    ? historical ? "没有可用的计时记录" : "后台开始准备即计时，暂停不计。"
    : historical ? "no timing record" : "Timing starts when background preparation begins; pauses are excluded.");
  expect(await bounds(body)).toEqual(box);
  await detail.locator(".drawer-heading h2").hover();
  await expect(rule).toBeHidden();
}

async function expectRunDetailsHint(page: Page, detail: Locator, locale: Locale, size: number) {
  const label = locale === "zh-CN" ? "运行详情" : "Run details";
  const run = detail.getByRole("button", { name: label, exact: true });
  const hint = detail.locator(".task-monitor-hint");
  const body = detail.locator(".task-details-panels");
  const box = await bounds(body);
  const { width, height } = await bounds(run);
  expect([width, height]).toEqual([size, size]);
  await run.hover();
  await expect(hint).toHaveText(label);
  await expect(hint).toBeVisible();
  // Visibility alone does not account for clipping by an overflow:auto ancestor.
  await expect(hint).toBeInViewport({ ratio: 0.99 });
  expect(await bounds(body)).toEqual(box);
  await page.mouse.move(0, 0);
  await expect(hint).toBeHidden();
  await detailReadout(detail).focus();
  await page.keyboard.press("Tab");
  await expect(run).toBeFocused();
  await expect(hint).toBeVisible();
  await expect(hint).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("Enter");
  const monitor = page.getByRole("dialog", { name: label, exact: true });
  const tokens = locale === "zh-CN" ? "Token 用量" : "Token usage";
  await expect(monitor.getByRole("tab", { name: tokens, exact: true })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(monitor).toBeHidden();
  await expect(run).toBeFocused();
  expect(await bounds(body)).toEqual(box);
}

test("desktop keeps the same total readable on board, evolution and detail in both languages", async ({ page, request }) => {
  const f = await setup(request);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/projects/P-000000000001?chat=${f.session}`);
  await page.getByRole("button", { name: "任务看板", exact: true }).click();

  const card = boardCard(page, f.timed);
  const cardElapsed = compactReadout(card);
  await expect(card).toBeVisible();
  await expectCompactReadout(cardElapsed, "zh-CN");
  await expect(card.locator(".card-heading h2")).toHaveText("准备期计时任务");
  await expect(card.locator(".card-meta .badge")).toHaveText("待开始");
  await expect(card.locator(".card-log-line")).toContainText("准备阶段日志");
  await expectWithin(cardElapsed, card, "the compact total stays inside the card");
  await expectNoOverlap(cardElapsed, card.locator(".card-meta .badge"), "the compact total clears the status");
  await expectNoOverlap(cardElapsed, card.locator(".card-heading h2"), "the compact total clears the title");
  await expectNoOverlap(cardElapsed, card.locator(".card-log-line"), "the compact total clears the log");
  await expectUnclipped(cardElapsed);
  const cardBox = await bounds(card);
  const cardStart = await seconds(cardElapsed);
  await expect.poll(() => seconds(cardElapsed)).toBeGreaterThanOrEqual(cardStart + 2);
  expect(await bounds(card)).toEqual(cardBox);
  await expectNoDocumentOverflow(page, 1440);

  await cardOpen(card).click();
  const detail = page.getByRole("dialog", { name: detailName("zh-CN") });
  await expect(detail.getByRole("heading", { name: "准备期计时任务" })).toBeVisible();
  await expectRecordedDetail(detail, "zh-CN");
  await expectRunDetailsHint(page, detail, "zh-CN", 32);
  expect(Math.abs((await seconds(detailReadout(detail))) - (await seconds(cardElapsed)))).toBeLessThanOrEqual(1);
  await expect(detail.locator(".drawer-meta .badge").first()).toHaveText("执行中");
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(detail.getByRole("log", { name: "Task 执行日志" })).toContainText("准备阶段日志");
  await closeDetail(detail, "zh-CN").click();
  await expect(cardOpen(card)).toBeFocused();

  const zhLegacyCard = boardCard(page, f.legacy);
  await expect(compactReadout(zhLegacyCard)).toHaveCount(0);
  await cardOpen(zhLegacyCard).click();
  const zhLegacyDetail = page.getByRole("dialog", { name: detailName("zh-CN") });
  await expectEmptyDetail(zhLegacyDetail, "zh-CN", "not-recorded");
  const legacyRun = zhLegacyDetail.getByRole("button", { name: "运行详情", exact: true });
  await legacyRun.click();
  await expect(page.getByRole("dialog", { name: "运行详情" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(legacyRun).toBeFocused();
  await closeDetail(zhLegacyDetail, "zh-CN").click();
  await expect(cardOpen(zhLegacyCard)).toBeFocused();

  const zhFreshCard = boardCard(page, f.fresh);
  await expect(compactReadout(zhFreshCard)).toHaveCount(0);
  await cardOpen(zhFreshCard).click();
  const zhFreshDetail = page.getByRole("dialog", { name: detailName("zh-CN") });
  await expectEmptyDetail(zhFreshDetail, "zh-CN", "not-started");
  const freshRun = zhFreshDetail.getByRole("button", { name: "运行详情", exact: true });
  await freshRun.click();
  await expect(page.getByRole("dialog", { name: "运行详情" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(freshRun).toBeFocused();
  await closeDetail(zhFreshDetail, "zh-CN").click();
  await expect(cardOpen(zhFreshCard)).toBeFocused();

  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sign = evolutionCard(page, f.timed);
  const signElapsed = compactReadout(sign);
  await expect(sign).toBeVisible();
  await expectCompactReadout(signElapsed, "zh-CN");
  await expect(sign.locator("strong")).toHaveText("准备期计时任务");
  await expect(sign.locator(".evolution-task-status")).toHaveText("待开始");
  await expectWithin(signElapsed, sign, "the evolution total stays inside the sign");
  await expectNoOverlap(signElapsed, sign.locator(".evolution-task-status"), "the evolution total clears the status");
  await expectNoOverlap(signElapsed, sign.locator("strong"), "the evolution total clears the title");
  await expectUnclipped(signElapsed);
  await expectCompactReadout(compactReadout(evolutionCard(page, f.failed)), "zh-CN");

  const canvas = page.locator(".workspace-evolution .evolution-canvas");
  const zoom = page.locator(".evolution-zoom output");
  const signCount = await page.locator(".tree-task").count();
  const signBox = await bounds(sign);
  const zoomText = await zoom.textContent();
  const scroll = await canvas.evaluate(node => [node.scrollLeft, node.scrollTop]);

  await sign.click();
  const evolutionDetail = page.getByRole("dialog", { name: detailName("zh-CN") });
  await expect(evolutionDetail.getByRole("heading", { name: "准备期计时任务" })).toBeVisible();
  await expectRecordedDetail(evolutionDetail, "zh-CN");
  expect(Math.abs((await seconds(detailReadout(evolutionDetail))) - (await seconds(signElapsed)))).toBeLessThanOrEqual(1);
  const openStart = await seconds(detailReadout(evolutionDetail));
  await expect.poll(() => seconds(detailReadout(evolutionDetail))).toBeGreaterThanOrEqual(openStart + 2);
  expect(await page.locator(".tree-task").count()).toBe(signCount);
  expect(await sign.boundingBox()).toEqual(signBox);
  expect(await zoom.textContent()).toBe(zoomText);
  expect(await canvas.evaluate(node => [node.scrollLeft, node.scrollTop])).toEqual(scroll);
  await closeDetail(evolutionDetail, "zh-CN").click();
  await expect(sign).toBeFocused();

  await chooseLanguage(page, "en");
  await expectCompactReadout(compactReadout(sign), "en");
  await expect(sign.locator(".evolution-task-status")).toHaveText("Not started");
  await expect(compactReadout(evolutionCard(page, f.legacy))).toHaveCount(0);
  await expect(compactReadout(evolutionCard(page, f.fresh))).toHaveCount(0);

  await sign.click();
  const englishDetail = page.getByRole("dialog", { name: detailName("en") });
  await expectRecordedDetail(englishDetail, "en");
  await expect(englishDetail.locator(".drawer-meta .badge").first()).toHaveText("Running");
  await englishDetail.getByRole("tab", { name: "Team", exact: true }).click();
  await expect(englishDetail.getByRole("log", { name: "Task execution log" })).toContainText("准备阶段日志");
  await closeDetail(englishDetail, "en").click();
  await expect(sign).toBeFocused();

  await page.getByRole("button", { name: "Task board", exact: true }).click();
  const englishCard = boardCard(page, f.timed);
  await expectCompactReadout(compactReadout(englishCard), "en");
  await expect(englishCard.locator(".card-meta .badge")).toHaveText("Not started");
  await expectWithin(compactReadout(englishCard), englishCard, "the English total stays inside the card");
  await expectNoOverlap(compactReadout(englishCard), englishCard.locator(".card-meta .badge"), "the English total clears the status");
  await expectUnclipped(compactReadout(englishCard));

  const legacyCard = boardCard(page, f.legacy);
  await expect(legacyCard).toBeVisible();
  await expect(compactReadout(legacyCard)).toHaveCount(0);
  await cardOpen(legacyCard).click();
  const legacyDetail = page.getByRole("dialog", { name: detailName("en") });
  await expectEmptyDetail(legacyDetail, "en", "not-recorded");
  await closeDetail(legacyDetail, "en").click();
  await expect(cardOpen(legacyCard)).toBeFocused();

  const freshCard = boardCard(page, f.fresh);
  await expect(compactReadout(freshCard)).toHaveCount(0);
  await cardOpen(freshCard).click();
  const freshDetail = page.getByRole("dialog", { name: detailName("en") });
  await expectEmptyDetail(freshDetail, "en", "not-started");
  await closeDetail(freshDetail, "en").click();
  await expect(cardOpen(freshCard)).toBeFocused();
});

test("360px keeps the total readable and the board, evolution and detail unclipped in both languages", async ({ page, request }) => {
  const f = await setup(request);
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto(`/projects/P-000000000001?chat=${f.session}`);
  await page.getByRole("button", { name: "任务看板", exact: true }).click();
  await expectNoDocumentOverflow(page, 360);
  await expect(page.locator(".board > .column")).toHaveCount(4);

  const card = boardCard(page, f.timed);
  await card.scrollIntoViewIfNeeded();
  const cardElapsed = compactReadout(card);
  await expect(card).toBeVisible();
  await expectCompactReadout(cardElapsed, "zh-CN");
  await expect(card.locator(".card-heading h2")).toBeVisible();
  await expect(card.locator(".card-meta .badge")).toHaveText("待开始");
  await expect(card.locator(".card-log-line")).toContainText("准备阶段日志");
  await expectWithin(cardElapsed, card, "the 360px total stays inside the card");
  await expectWithin(card, page.locator(".board"), "the 360px card stays inside the board scroller");
  await expectNoOverlap(cardElapsed, card.locator(".card-meta .badge"), "the 360px total clears the status");
  await expectNoOverlap(cardElapsed, card.locator(".card-heading h2"), "the 360px total clears the title");
  await expectNoOverlap(cardElapsed, card.locator(".card-log-line"), "the 360px total clears the log");
  await expectUnclipped(cardElapsed);
  await expectUnclipped(card.locator(".card-meta"));
  await expectNoDocumentOverflow(page, 360);
  const board = page.locator(".board");
  const boardScroll = await board.evaluate(node => [node.scrollLeft, node.scrollTop]);
  const cardBox = await bounds(card);
  const cardStart = await seconds(cardElapsed);
  await expect.poll(() => seconds(cardElapsed)).toBeGreaterThanOrEqual(cardStart + 2);
  expect(await bounds(card)).toEqual(cardBox);
  expect(await board.evaluate(node => [node.scrollLeft, node.scrollTop])).toEqual(boardScroll);

  await cardOpen(card).click();
  const detail = page.getByRole("dialog", { name: detailName("zh-CN") });
  await expect(detail.getByRole("heading", { name: "准备期计时任务" })).toBeVisible();
  await expectRecordedDetail(detail, "zh-CN");
  await expect(detail.locator(".drawer-meta .badge").first()).toHaveText("执行中");
  await expectNoDocumentOverflow(page, 360);
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(detail.getByRole("log", { name: "Task 执行日志" })).toContainText("准备阶段日志");
  await closeDetail(detail, "zh-CN").click();
  await expect(cardOpen(card)).toBeFocused();

  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  const sign = evolutionCard(page, f.timed);
  await sign.scrollIntoViewIfNeeded();
  const signElapsed = compactReadout(sign);
  await expect(sign).toBeVisible();
  await expectCompactReadout(signElapsed, "zh-CN");
  await expect(sign.locator(".evolution-task-status")).toBeVisible();
  await expectWithin(signElapsed, sign, "the 360px evolution total stays inside the sign");
  await expectNoOverlap(signElapsed, sign.locator(".evolution-task-status"), "the 360px evolution total clears the status");
  await expectNoOverlap(signElapsed, sign.locator("strong"), "the 360px evolution total clears the title");
  await expectUnclipped(signElapsed);
  await expectNoDocumentOverflow(page, 360);
  const canvas = page.locator(".workspace-evolution .evolution-canvas");
  const zoom = page.locator(".evolution-zoom output");
  const scroll = await canvas.evaluate(node => [node.scrollLeft, node.scrollTop]);
  const zoomText = await zoom.textContent();
  const signBox = await bounds(sign);
  const signStart = await seconds(signElapsed);
  await expect.poll(() => seconds(signElapsed)).toBeGreaterThanOrEqual(signStart + 2);
  expect(await bounds(sign)).toEqual(signBox);
  expect(await canvas.evaluate(node => [node.scrollLeft, node.scrollTop])).toEqual(scroll);

  await sign.click();
  const evolutionDetail = page.getByRole("dialog", { name: detailName("zh-CN") });
  await expect(evolutionDetail.getByRole("heading", { name: "准备期计时任务" })).toBeVisible();
  await expectRecordedDetail(evolutionDetail, "zh-CN");
  const openStart = await seconds(detailReadout(evolutionDetail));
  await expect.poll(() => seconds(detailReadout(evolutionDetail))).toBeGreaterThanOrEqual(openStart + 2);
  expect(await sign.boundingBox()).toEqual(signBox);
  expect(await zoom.textContent()).toBe(zoomText);
  expect(await canvas.evaluate(node => [node.scrollLeft, node.scrollTop])).toEqual(scroll);
  await expectNoDocumentOverflow(page, 360);
  await closeDetail(evolutionDetail, "zh-CN").click();
  await expect(sign).toBeFocused();

  await chooseLanguage(page, "en");
  await expectCompactReadout(compactReadout(sign), "en");
  await page.getByRole("button", { name: "Task board", exact: true }).click();
  const englishCard = boardCard(page, f.timed);
  await englishCard.scrollIntoViewIfNeeded();
  await expectCompactReadout(compactReadout(englishCard), "en");
  await expect(englishCard.locator(".card-heading h2")).toBeVisible();
  await expect(englishCard.locator(".card-meta .badge")).toHaveText("Not started");
  await expectWithin(compactReadout(englishCard), englishCard, "the English 360px total stays inside the card");
  await expectNoOverlap(compactReadout(englishCard), englishCard.locator(".card-meta .badge"), "the English 360px total clears the status");
  await expectNoOverlap(compactReadout(englishCard), englishCard.locator(".card-heading h2"), "the English 360px total clears the title");
  await expectUnclipped(compactReadout(englishCard));
  await expectUnclipped(englishCard.locator(".card-meta"));
  await expectNoDocumentOverflow(page, 360);

  await cardOpen(englishCard).click();
  const englishDetail = page.getByRole("dialog", { name: detailName("en") });
  await expectRecordedDetail(englishDetail, "en");
  await expectRunDetailsHint(page, englishDetail, "en", 40);
  await expect(englishDetail.locator(".drawer-meta .badge").first()).toHaveText("Running");
  await expectNoDocumentOverflow(page, 360);
  await closeDetail(englishDetail, "en").click();
  await expect(cardOpen(englishCard)).toBeFocused();

  const legacyCard = boardCard(page, f.legacy);
  await legacyCard.scrollIntoViewIfNeeded();
  await expect(compactReadout(legacyCard)).toHaveCount(0);
  await cardOpen(legacyCard).click();
  const legacyDetail = page.getByRole("dialog", { name: detailName("en") });
  await expectEmptyDetail(legacyDetail, "en", "not-recorded");
  await closeDetail(legacyDetail, "en").click();
  await expect(cardOpen(legacyCard)).toBeFocused();

  const freshCard = boardCard(page, f.fresh);
  await freshCard.scrollIntoViewIfNeeded();
  await expect(compactReadout(freshCard)).toHaveCount(0);
  await cardOpen(freshCard).click();
  const freshDetail = page.getByRole("dialog", { name: detailName("en") });
  await expectEmptyDetail(freshDetail, "en", "not-started");
  await closeDetail(freshDetail, "en").click();
  await expect(cardOpen(freshCard)).toBeFocused();
});

test.describe("390px touch timing", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });
  test("taps show a timing note without opening Run details", async ({ page, request }) => {
    const f = await setup(request);
    await page.goto("/projects/P-000000000001");
    await cardOpen(boardCard(page, f.fresh)).tap();
    const detail = page.getByRole("dialog", { name: "Task 详情" });
    const readout = detailReadout(detail);
    const rule = detail.getByRole("tooltip");
    await readout.tap();
    await expect(rule).toContainText("后台开始准备即计时，暂停不计。");
    await expectWithin(rule, detail, "the touch note stays within the viewport");
    const run = detail.getByRole("button", { name: "运行详情", exact: true });
    const { width, height } = await bounds(run);
    expect([width, height]).toEqual([40, 40]);
    const monitor = page.getByRole("dialog", { name: "运行详情" });
    await expect(monitor).toHaveCount(0);
    await readout.tap();
    await expect(rule).toBeHidden();
    await run.tap();
    await expect(monitor.getByRole("tab", { name: "Token 用量" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await expect(run).toBeFocused();
  });
});

test("Chat split keeps the board, evolution and detail readable while seconds tick", async ({ page, request }) => {
  const f = await setup(request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/projects/P-000000000001?chat=${f.session}`);
  await page.getByRole("button", { name: "与任务看板并排", exact: true }).click();
  const split = page.locator(".workbench.workbench-split");
  const chat = page.locator(".workspace-chat");
  await expect(split).toBeVisible();
  await expect(chat).toBeVisible();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  await expect(page.locator(".board > .column")).toHaveCount(4);

  const card = boardCard(page, f.timed);
  const cardElapsed = compactReadout(card);
  await expect(card).toBeVisible();
  await expectCompactReadout(cardElapsed, "zh-CN");
  await expect(card.locator(".card-meta .badge")).toHaveText("待开始");
  await expect(card.locator(".card-log-line")).toContainText("准备阶段日志");
  await expectWithin(cardElapsed, card, "the split total stays inside the card");
  await expectNoOverlap(cardElapsed, card.locator(".card-meta .badge"), "the split total clears the status");
  await expectNoOverlap(cardElapsed, card.locator(".card-heading h2"), "the split total clears the title");
  await expectNoOverlap(cardElapsed, card.locator(".card-log-line"), "the split total clears the log");
  await expectUnclipped(cardElapsed);
  await expectNoDocumentOverflow(page, 1440);
  const chatBox = await bounds(chat);
  const cardBox = await bounds(card);
  const cardStart = await seconds(cardElapsed);
  await expect.poll(() => seconds(cardElapsed)).toBeGreaterThanOrEqual(cardStart + 2);
  expect(await bounds(card)).toEqual(cardBox);
  expect(await bounds(chat)).toEqual(chatBox);

  await cardOpen(card).click();
  const detail = page.getByRole("dialog", { name: detailName("zh-CN") });
  await expect(detail.getByRole("heading", { name: "准备期计时任务" })).toBeVisible();
  await expectRecordedDetail(detail, "zh-CN");
  await expect(detail.locator(".drawer-meta .badge").first()).toHaveText("执行中");
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(detail.getByRole("log", { name: "Task 执行日志" })).toContainText("准备阶段日志");
  await closeDetail(detail, "zh-CN").click();
  await expect(cardOpen(card)).toBeFocused();

  await chooseLanguage(page, "en");
  await expect(split).toBeVisible();
  await expect(chat).toBeVisible();
  await expectCompactReadout(compactReadout(card), "en");
  await expect(card.locator(".card-meta .badge")).toHaveText("Not started");
  await expectWithin(compactReadout(card), card, "the English split total stays inside the card");
  await expectNoOverlap(compactReadout(card), card.locator(".card-meta .badge"), "the English split total clears the status");
  await expectUnclipped(compactReadout(card));

  await page.getByRole("button", { name: "Task evolution", exact: true }).click();
  await expect(split).toBeVisible();
  await expect(chat).toBeVisible();
  const sign = evolutionCard(page, f.timed);
  await sign.scrollIntoViewIfNeeded();
  const signElapsed = compactReadout(sign);
  await expect(sign).toBeVisible();
  await expectCompactReadout(signElapsed, "en");
  await expect(sign.locator(".evolution-task-status")).toHaveText("Not started");
  await expectWithin(signElapsed, sign, "the English split total stays inside the evolution sign");
  await expectNoOverlap(signElapsed, sign.locator(".evolution-task-status"), "the English split total clears the evolution status");
  await expectNoOverlap(signElapsed, sign.locator("strong"), "the English split total clears the evolution title");
  await expectUnclipped(signElapsed);
  await expectNoDocumentOverflow(page, 1440);

  const canvas = page.locator(".workspace-evolution .evolution-canvas");
  const zoom = page.locator(".evolution-zoom output");
  const scroll = await canvas.evaluate(node => [node.scrollLeft, node.scrollTop]);
  const zoomText = await zoom.textContent();
  const signBox = await bounds(sign);
  const signStart = await seconds(signElapsed);
  await expect.poll(() => seconds(signElapsed)).toBeGreaterThanOrEqual(signStart + 2);
  expect(await bounds(sign)).toEqual(signBox);
  expect(await canvas.evaluate(node => [node.scrollLeft, node.scrollTop])).toEqual(scroll);

  await sign.click();
  const evolutionDetail = page.getByRole("dialog", { name: detailName("en") });
  await expect(evolutionDetail.getByRole("heading", { name: "准备期计时任务" })).toBeVisible();
  await expectRecordedDetail(evolutionDetail, "en");
  await expect(evolutionDetail.locator(".drawer-meta .badge").first()).toHaveText("Running");
  await evolutionDetail.getByRole("tab", { name: "Team", exact: true }).click();
  await expect(evolutionDetail.getByRole("log", { name: "Task execution log" })).toContainText("准备阶段日志");
  const openStart = await seconds(detailReadout(evolutionDetail));
  await expect.poll(() => seconds(detailReadout(evolutionDetail))).toBeGreaterThanOrEqual(openStart + 2);
  expect(await sign.boundingBox()).toEqual(signBox);
  expect(await zoom.textContent()).toBe(zoomText);
  expect(await canvas.evaluate(node => [node.scrollLeft, node.scrollTop])).toEqual(scroll);
  expect(await bounds(chat)).toEqual(chatBox);
  await closeDetail(evolutionDetail, "en").click();
  await expect(sign).toBeFocused();
  await expect(split).toBeVisible();
  await expect(chat).toBeVisible();
});

