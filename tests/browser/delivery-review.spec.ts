import { readFile, writeFile } from "node:fs/promises";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import type { DeliveryDetail } from "../../src/shared/delivery";
import type { MessageCenterPage, Snapshot, TaskView } from "../../src/shared/contracts";
import { fixtureProjectId } from "../project-server";
import { openDeliveryFixture, reviewAnswer, reviewFeedback, reviewQuestion, reviewTitle, sample, summary } from "./delivery-review.fixture";

const ui = {
  en: { dialog: "Task details", review: "Review", chat: "Original TaskLead conversation", version: "Delivery version", input: "Enter message",
    openChat: "Chat with TaskLead", hideChat: "Hide TaskLead conversation", back: "Back to evidence", scroll: "Read delivery evidence", approve: "Approve and merge" },
  "zh-CN": { dialog: "Task 详情", review: "验收", chat: "原 TaskLead 对话", version: "交付版本", input: "输入消息",
    openChat: "与 TaskLead 对话", hideChat: "收起 TaskLead 对话", back: "返回成果", scroll: "阅读交付证据", approve: "验收通过并合并" },
} as const;
type Language = keyof typeof ui;
type Fixture = Awaited<ReturnType<typeof openDeliveryFixture>>;
const projectSnapshotKey = `pidone-ui:${fixtureProjectId}`;

async function closeReview(page: Page, fixture: Fixture, info: TestInfo) {
  try {
    if (fixture.diagnostics.length) await info.attach("controlled-tasklead-diagnostics", { body: fixture.diagnostics.join("\n\n"), contentType: "text/plain" });
  } finally {
    try { await page.context().close(); }
    finally { await test.step("Close delivery fixture", () => fixture.close()); }
  }
}

async function screenshot(page: Page, info: TestInfo, taskId: string, revision: number, language: Language, stage: string) {
  await page.screenshot({ path: info.outputPath(`${taskId}-v${revision}-${language}-${page.viewportSize()!.width}-${stage}.png`) });
}

async function setBrowserPreferences(page: Page, fixture: Fixture) {
  await page.addInitScript(({ sessionId, stateKey }) => {
    if (!localStorage.getItem("pidone.language")) localStorage.setItem("pidone.language", "en");
    if (!localStorage.getItem(stateKey)) localStorage.setItem(stateKey, JSON.stringify({ version: 0, state: { sessionId, splitWork: "board" } }));
    localStorage.setItem("pidone-alerts", JSON.stringify({ version: 0, state: { enabled: true } }));
    // Intercept only the OS boundary, not HTTP, SSE, Runtime or navigation.
    // Headless Chromium has no native notification tray to click.
    const notifications: BrowserNotification[] = [];
    class BrowserNotification {
      static permission = "granted";
      onclick: (() => void) | null = null;
      constructor(readonly title: string, readonly options: NotificationOptions) { notifications.push(this); }
      close() {}
    }
    Object.defineProperties(window, {
      Notification: { configurable: true, value: BrowserNotification },
      capturedReviewNotifications: { value: notifications },
    });
  }, { sessionId: fixture.session.id, stateKey: projectSnapshotKey });
}

test("a real Web delivery is reviewed, revised, and approved through version-bound workbench actions", async ({ browser, page, request }, info) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(12_000);
  const f = await openDeliveryFixture(browser);
  const decisions: { url: string; kind: string }[] = [];
  const requests: { url: string; body: unknown }[] = [];
  page.on("request", req => {
    if (req.method() === "POST" && /\/deliveries\/\d+\/decision$/.test(req.url()))
      decisions.push({ url: req.url(), kind: req.postDataJSON().decision });
    if (req.method() === "POST" && /\/deliveries\/\d+\/request$/.test(req.url()))
      requests.push({ url: req.url(), body: req.postDataJSON() });
  });
  const dialog = (lang: Language) => page.getByRole("dialog", { name: ui[lang].dialog, exact: true });
  const review = (lang: Language) => dialog(lang).getByRole("region", { name: ui[lang].review, exact: true });
  const showChat = (lang: Language) => dialog(lang).getByRole("button", { name: ui[lang].openChat, exact: true });
  const hideChat = (lang: Language) => dialog(lang).getByRole("button", { name: ui[lang].hideChat, exact: true });
  const chatPane = (lang: Language) => dialog(lang).getByRole("complementary", { name: ui[lang].chat });
  const expectCompactReview = async (lang: Language) => {
    await expect(showChat(lang)).toHaveAttribute("aria-expanded", "false");
    await expect(chatPane(lang)).toBeHidden();
    expect((await dialog(lang).boundingBox())?.width).toBe(Math.min(520, page.viewportSize()!.width));
  };
  const version = (lang: Language) => review(lang).getByLabel(ui[lang].version, { exact: true });
  const approve = (lang: Language) => review(lang).getByRole("button", { name: ui[lang].approve, exact: true });
  const readJson = async <T>(path: string): Promise<T> => {
    const response = await request.get(f.api + path);
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const ready = async (lang: Language, revision: number) => {
    await expect(dialog(lang).getByRole("tab", { name: ui[lang].review })).toHaveAttribute("aria-selected", "true");
    await expect(version(lang)).toHaveValue(String(revision));
    await expect(review(lang).getByText(summary(revision), { exact: true })).toBeVisible();
  };
  const noOverflow = async () => {
    expect(await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth))).toBeLessThanOrEqual(page.viewportSize()!.width);
  };
  const showApp = async (link: ReturnType<Page["getByRole"]>, label: string) => {
    const popup = page.waitForEvent("popup", { timeout: 12_000 });
    await link.click();
    const app = await popup;
    try {
      await expect(app.getByRole("heading", { name: "Delivery Review Counter" })).toBeVisible();
      await expect(app.locator("#count")).toHaveText(`${label}: 0`);
      await app.getByRole("button", { name: "Increase" }).click();
      await expect(app.locator("#count")).toHaveText(`${label}: 1`);
      await app.reload();
      await expect(app.locator("#count")).toHaveText(`${label}: 0`);
    } finally { await app.close(); }
  };
  try {
    await setBrowserPreferences(page, f);
    await page.goto(f.page);
    const attention = (revision: number) => page.locator(`[data-review-attention="${revision}"]`);
    const mainDraft = page.locator(".workspace-chat").getByRole("textbox", { name: ui.en.input });
    await mainDraft.fill("Main draft must stay in the docked conversation.");
    await page.locator(`[data-proposal-id="${f.proposalId}"]`).getByRole("button", { name: "View proposal" }).click();
    const proposed = page.getByRole("dialog", { name: reviewTitle });
    await proposed.getByRole("checkbox", { name: "Require human review before merge" }).check();
    const confirmed = page.waitForResponse(res => res.url() === `${f.api}/sessions/${f.session.id}/confirm` && res.request().method() === "POST");
    await proposed.getByRole("button", { name: "Create and run", exact: true }).click();
    const response = await confirmed;
    expect(response.ok(), await response.text()).toBeTruthy();
    const { id: taskId, deliveryPolicy } = await response.json() as TaskView;
    expect(deliveryPolicy).toEqual({ approval: "human", evidenceRequired: true });
    await expect(proposed).toBeHidden();
    const task = () => readJson<TaskView>(`/tasks/${taskId}`);
    const detail = (revision: number) => readJson<DeliveryDetail>(`/tasks/${taskId}/deliveries/${revision}`);
    const frozen = async (revision: number, evidenceId: string, contentType: string) => {
      const result = await request.get(`${f.api}/tasks/${taskId}/deliveries/${revision}/evidence/${evidenceId}`);
      expect(result.ok()).toBeTruthy();
      expect(result.headers()["content-type"]).toBe(contentType);
      return result.body();
    };
    const messageCenter = () => readJson<MessageCenterPage>("/message-center");
    const snapshot = () => readJson<Snapshot>("/snapshot");
    async function waitTask(status: string, revision?: number) {
      await expect.poll(async () => {
        const current = await task();
        if (current.status === "failed" || f.diagnostics.length) throw new Error([current.phase, current.pauseReason, ...f.diagnostics].join("\n"));
        return [current.status, current.deliverySummary?.revision, current.elapsed?.state === "recorded" && current.elapsed.runningSince];
      }, { timeout: 30_000 }).toEqual([status, revision, null]);
    }
    const card = (column: string) => page.getByRole("region", { name: column, exact: true }).locator(`.task-card[data-task-id="${taskId}"]`);
    const mainReview = (revision: number) => attention(revision).getByRole("button", { name: `Review v${revision}`, exact: true });
    const messageEntry = async (revision: number, lang: Language) => {
      await page.locator(".message-trigger").click();
      return page.locator("#message-center-panel").getByRole("button", { name: new RegExp(`${reviewTitle} · ${ui[lang].review} v${revision}`) });
    };
    f.start.resolve();
    await waitTask("pending_review", 1);
    const first = await detail(1);
    expect(await f.head()).toBe(f.base);
    expect(first.version).toMatchObject({ revision: 1, application: null, decision: null });
    expect((await messageCenter()).pending.filter(item => item.reviewAttention?.taskId === taskId).map(item => item.reviewAttention?.revision)).toEqual([1]);
    const taskSession = (await snapshot()).sessions.find(session => session.taskId === taskId)!;
    expect(taskSession.id).toBeTruthy();
    const pending = card("In review");
    await expect(pending.getByText(summary(1), { exact: true })).toBeVisible();
    await expect(pending.getByText("Evidence items: 7", { exact: true })).toBeVisible();
    await expect(pending.locator("time")).toHaveAttribute("datetime", first.version.submittedAt);
    const opener = pending.locator(".card-open");
    await opener.press("Enter");
    await ready("en", 1);
    await expectCompactReview("en");
    await screenshot(page, info, taskId, 1, "en", "compact");
    const desktopScroll = review("en").getByRole("region", { name: ui.en.scroll });
    const scrollTo = (scroll: ReturnType<Page["getByRole"]>, top: number) => scroll.evaluate((el, target) => new Promise<void>(resolve => {
      el.addEventListener("scroll", () => requestAnimationFrame(() => resolve()), { once: true });
      el.scrollTop = target;
    }), top);
    await scrollTo(desktopScroll, 170);
    await showChat("en").click();
    const chat = chatPane("en");
    await expect(chat).toBeVisible();
    expect((await dialog("en").boundingBox())?.width).toBe(Math.min(1120, page.viewportSize()!.width));
    const evidenceRect = (await review("en").boundingBox())!;
    const chatRect = (await chat.boundingBox())!;
    expect(evidenceRect.x + evidenceRect.width).toBeLessThanOrEqual(chatRect.x + 1);
    expect(Math.abs(evidenceRect.y - chatRect.y)).toBeLessThanOrEqual(1);
    await expect(approve("en")).toBeEnabled();
    expect(evidenceRect.width / chatRect.width).toBeCloseTo(1.6, 1);
    await screenshot(page, info, taskId, 1, "en", "wide");
    const reviewInput = chat.getByRole("textbox", { name: ui.en.input });
    await reviewInput.fill(reviewQuestion);
    await hideChat("en").click();
    await expectCompactReview("en");
    await expect(showChat("en")).toBeFocused();
    await expect.poll(() => desktopScroll.evaluate(el => el.scrollTop)).toBe(170);
    await showChat("en").press("Enter");
    await expect(reviewInput).toHaveValue(reviewQuestion);

    const zoom = review("en").getByRole("button", { name: "Enlarge: Counter screenshot v1" });
    await zoom.click();
    const imageDialog = page.getByRole("dialog", { name: "Counter screenshot v1" });
    const image = imageDialog.getByRole("img", { name: "Counter screenshot v1" });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(200);
    await page.keyboard.press("Escape");
    await expect(zoom).toBeFocused();

    await review("en").getByRole("button", { name: "Read: Counter guide v1" }).click();
    const markdown = page.getByRole("dialog", { name: "Counter guide v1" });
    await expect(markdown.getByRole("heading", { name: "Counter operation v1" })).toBeVisible();
    await expect(markdown.locator("strong")).toHaveText("Increase");
    await page.keyboard.press("Escape");
    const downloading = page.waitForEvent("download");
    await review("en").getByRole("link", { name: "Download: Counter sample v1" }).click();
    const downloaded = await downloading;
    expect(downloaded.suggestedFilename()).toBe("sample.csv");
    expect(await readFile((await downloaded.path())!, "utf8")).toBe(sample(1));

    const recording = first.version.evidence.find(item => item.kind === "video")!;
    const video = review("en").locator('video[aria-label="Counter recording v1"]');
    await expect(video).toBeVisible();
    await expect(video).toHaveJSProperty("controls", true);
    await video.evaluate(async (el: HTMLVideoElement) => { await el.play(); });
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(0.25);
    await video.evaluate((el: HTMLVideoElement) => el.pause());
    const recordedBytes = await frozen(1, recording.id, "video/webm");
    const recordingPath = info.outputPath(`${taskId}-v1-counter.webm`);
    await writeFile(recordingPath, recordedBytes);
    await info.attach("counter-v1-frozen-webm", { path: recordingPath, contentType: "video/webm" });

    for (const name of ["Candidate counter checks", "Candidate command transcript"]) {
      const row = review("en").locator("details").filter({ has: page.getByText(name, { exact: true }) });
      await row.locator("summary").click();
      await expect(row.getByText("Exit code: 0", { exact: true })).toBeVisible();
      await expect(row.getByLabel("Command run")).toHaveText("node check.cjs");
      await expect(row.getByLabel("Output")).toContainText("Counter files and initial value verified");
    }
    await showApp(review("en").getByRole("link", { name: "Open preview" }).first(), "Count");

    const sent = page.waitForResponse(res => res.url() === `${f.api}/tasks/${taskId}/deliveries/1/request` && res.request().method() === "POST");
    await chat.locator("form").getByRole("button", { name: "Send message" }).click();
    expect((await sent).status()).toBe(202);
    await expect(chat.getByText(reviewAnswer, { exact: true })).toBeVisible();
    expect(requests).toEqual([{ url: `${f.api}/tasks/${taskId}/deliveries/1/request`, body: { kind: "message", content: reviewQuestion } }]);
    await expect(approve("en")).toBeEnabled();
    expect(decisions).toEqual([]);
    expect((await detail(1)).version.decision).toBeNull();

    await f.stopCandidate(taskId);
    await expect(review("en").getByRole("link", { name: "Open preview" })).toHaveCount(0);
    await review("en").getByRole("button", { name: "Run this version" }).click();
    await expect(approve("en")).toBeEnabled({ timeout: 25_000 });
    await expect(review("en").getByRole("button", { name: "See new evidence" })).toBeVisible();
    await showApp(review("en").getByRole("link", { name: "Open preview" }).first(), "Count");
    expect((await detail(1)).version.evidenceCount).toBe(9);
    expect(await f.head()).toBe(f.base);

    await page.keyboard.press("Escape");
    await expectCompactReview("en");
    await expect(showChat("en")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
    await expect(mainDraft).toHaveJSProperty("textContent", "Main draft must stay in the docked conversation.");
    await expect(attention(1)).toHaveCount(1);
    await expect(attention(1)).toContainText(summary(1));
    await mainReview(1).click();
    await ready("en", 1);
    await expectCompactReview("en");
    await page.keyboard.press("Escape");
    await (await messageEntry(1, "en")).click();
    await ready("en", 1);
    await expectCompactReview("en");
    await page.keyboard.press("Escape");
    await expect(dialog("en")).toBeHidden();

    for (const [width, lang] of [[360, "en"], [390, "zh-CN"], [1440, "zh-CN"]] as const) {
      await page.setViewportSize({ width, height: 800 });
      if (lang === "zh-CN" && width === 390) {
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Settings", exact: true }).click();
        await page.getByRole("button", { name: "Global settings", exact: true }).click();
        await page.getByRole("tab", { name: "Language", exact: true }).click();
        await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
        await page.keyboard.press("Escape");
        await (await messageEntry(1, lang)).click();
      }
      if (width === 360) await (await messageEntry(1, lang)).click();
      await ready(lang, 1);
      await expectCompactReview(lang);
      await noOverflow();
      if (width < 840) {
        const aside = chatPane(lang);
        const scroll = review(lang).getByRole("region", { name: ui[lang].scroll });
        await showChat(lang).focus();
        await scrollTo(scroll, 170);
        await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(170);
        await page.keyboard.press("Enter");
        const back = aside.getByRole("button", { name: ui[lang].back });
        await expect(back).toBeFocused();
        await expect(aside.locator('.session-trigger')).toHaveCount(0);
        await expect(review(lang)).toBeHidden();
        const composer = aside.getByRole("textbox", { name: ui[lang].input });
        await composer.fill(`Unsent TaskLead draft (${lang}, ${width}).`);
        await noOverflow();
        await screenshot(page, info, taskId, 1, lang, "narrow-chat");
        await back.focus();
        await page.keyboard.press("Enter");
        await expect(showChat(lang)).toBeFocused();
        await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(170);
        await noOverflow();
        await screenshot(page, info, taskId, 1, lang, "narrow-evidence");
        await page.keyboard.press("Enter");
        await expect(composer).toHaveValue(`Unsent TaskLead draft (${lang}, ${width}).`);
        await page.keyboard.press("Escape");
        await expectCompactReview(lang);
      } else {
        await showChat(lang).click();
        await expect(chatPane(lang)).toBeVisible();
        await expect(chatPane(lang).getByRole("textbox", { name: ui[lang].input })).toHaveValue("Unsent TaskLead draft (zh-CN, 390).");
        await page.setViewportSize({ width: 839, height: 800 });
        await expect(chatPane(lang).getByRole("button", { name: ui[lang].back })).toBeVisible();
        await expect(review(lang)).toBeHidden();
        expect((await dialog(lang).boundingBox())?.width).toBe(520);
        await page.setViewportSize({ width: 840, height: 800 });
        await expect(review(lang)).toBeVisible();
        expect((await dialog(lang).boundingBox())?.width).toBe(840);
        await page.setViewportSize({ width, height: 800 });
        await screenshot(page, info, taskId, 1, lang, "wide");
        await hideChat(lang).click();
        await expectCompactReview(lang);
      }
    }
    expect((await detail(1)).version.decision).toBeNull();
    const zh = review("zh-CN");
    await zh.getByRole("button", { name: "要求修改", exact: true }).click();
    const feedback = zh.getByRole("textbox", { name: "要求修改 v1" });
    await expect(feedback).toBeFocused();
    await feedback.fill(reviewFeedback);
    const changed = page.waitForResponse(res => res.url() === `${f.api}/tasks/${taskId}/deliveries/1/decision`);
    await zh.getByRole("button", { name: "提交修改意见" }).click();
    expect((await changed).status()).toBe(202);
    await expect.poll(async () => (await detail(1)).version.decision).toMatchObject({ kind: "changes_requested", feedback: reviewFeedback, source: "workbench" });
    await expect(zh.getByText(reviewFeedback, { exact: true })).toBeVisible();
    expect(await f.head()).toBe(f.base);
    await page.keyboard.press("Escape");
    await expect(card("进行中")).toBeVisible();
    f.revise.resolve();
    await waitTask("pending_review", 2);
    expect((await snapshot()).sessions.find(session => session.taskId === taskId)?.id).toBe(taskSession.id);
    expect((await messageCenter()).pending.filter(item => item.reviewAttention?.taskId === taskId).map(item => item.reviewAttention?.revision)).toEqual([2]);

    await (await messageEntry(1, "zh-CN")).click();
    await ready("zh-CN", 1);
    const assertHistorical = async () => {
      await expect(zh.getByText("历史版本，仅供回看。", { exact: true })).toBeVisible();
      await expect(zh.getByText(reviewFeedback, { exact: true })).toBeVisible();
      await expect(approve("zh-CN")).toHaveCount(0);
      await expect(zh.getByRole("button", { name: "要求修改", exact: true })).toHaveCount(0);
      await expect(zh.getByRole("link", { name: "打开预览" })).toHaveCount(0);
    };
    await assertHistorical();
    await expectCompactReview("zh-CN");
    await showChat("zh-CN").click();
    await expect(chatPane("zh-CN").getByText("此版本的对话只供阅读。", { exact: true })).toBeVisible();
    await expect(chatPane("zh-CN").getByRole("textbox")).toHaveCount(0);
    await hideChat("zh-CN").click();
    await screenshot(page, info, taskId, 1, "zh-CN", "history");
    await page.keyboard.press("Escape");
    // Click the original v1 callback, emitted through real SSE before v2
    // existed. It must not select or enable decisions against the newer v2.
    await page.evaluate(({ title, taskId }) => {
      const alerts = (window as unknown as {
        capturedReviewNotifications: { title: string; options: NotificationOptions; onclick: (() => void) | null }[];
      }).capturedReviewNotifications.filter(alert => alert.title.includes(`Review v1 · ${title}`));
      if (alerts.length !== 1 || !alerts[0]?.onclick || !alerts[0].options.tag?.startsWith("P-")) throw new Error(`Missing unique v1 browser notification for ${taskId}`);
      if (!alerts[0].options.body?.includes("Counter verified on candidate 1")) throw new Error("Notification is missing the v1 summary");
      alerts[0].onclick();
    }, { title: reviewTitle, taskId });
    await ready("zh-CN", 1);
    await assertHistorical();
    await page.keyboard.press("Escape");
    await expect(dialog("zh-CN")).toBeHidden();
    await attention(1).getByRole("button", { name: "查看验收 v1" }).click();
    await ready("zh-CN", 1);
    await assertHistorical();
    await page.keyboard.press("Escape");
    await (await messageEntry(2, "zh-CN")).click();
    await ready("zh-CN", 2);
    const second = await detail(2);
    const comparison = second.version.evidence.find(item => item.kind === "comparison")!;
    const comparisonPanel = zh.locator(".dr-comparison");
    await expect(comparisonPanel.getByText("Counter guide comparison", { exact: true })).toBeVisible();
    for (const [side, original, revision, label, title] of [
      [comparison.before, first, 1, "修改前", "Count"],
      [comparison.after, second, 2, "修改后", "Clicks"],
    ] as const) {
      expect(side).toMatchObject({ deliveryRevision: revision, codeSha: original.version.candidateSha });
      const guide = original.version.evidence.find(item => item.kind === "document")!;
      const originalBytes = await frozen(revision, guide.id, "text/plain; charset=utf-8");
      expect(await frozen(2, side.evidenceId, "text/plain; charset=utf-8")).toEqual(originalBytes);
      const row = comparisonPanel.locator(".dr-comparison-side").filter({ hasText: label });
      await expect(row.getByText(`v${revision}`, { exact: true })).toBeVisible();
      await row.getByRole("button", { name: `阅读：${side.title}` }).click();
      const reader = page.getByRole("dialog", { name: side.title, exact: true });
      await expect(reader.getByRole("heading", { name: `Counter operation v${revision}` })).toBeVisible();
      await expect(reader.getByText(`The counter shows ${title}: 1.`, { exact: true })).toBeVisible();
      await screenshot(page, info, taskId, 2, "zh-CN", `comparison-${revision}`);
      await page.keyboard.press("Escape");
    }
    await expect(approve("zh-CN")).toBeEnabled();
    expect(await f.head()).toBe(f.base);
    expect(decisions.map(item => item.kind)).toEqual(["request_changes"]);

    const approved = page.waitForResponse(res => res.url() === `${f.api}/tasks/${taskId}/deliveries/2/decision`);
    await approve("zh-CN").click();
    expect((await approved).status()).toBe(202);
    await expect.poll(async () => (await detail(2)).version.phase, { timeout: 30_000 }).toBe("verifying");
    expect((await detail(2)).version).toMatchObject({ decision: { kind: "approved", source: "workbench" }, completedAt: null });
    await expect(zh.getByText("已合并，正在验证正式成果。", { exact: true }).first()).toBeVisible();
    expect((await task()).result).toBeNull();
    expect(await f.head()).not.toBe(f.base);
    await screenshot(page, info, taskId, 2, "zh-CN", "approved-not-completed");
    f.verifyMerged.resolve();
    await waitTask("completed", 2);
    await expect(zh.getByText("已合并并通过最终验证。", { exact: true }).first()).toBeVisible();
    await expect(approve("zh-CN")).toHaveCount(0);
    await showApp(zh.getByRole("link", { name: "打开正式成果" }).first(), "Clicks");
    await screenshot(page, info, taskId, 2, "zh-CN", "completed");
    await page.keyboard.press("Escape");
    await expect(card("已完成")).toBeVisible();
    await expect(page.locator(".workspace-chat").getByRole("textbox", { name: ui["zh-CN"].input }))
      .toHaveJSProperty("textContent", "Main draft must stay in the docked conversation.");
    await card("已完成").locator(".card-open").click();
    await dialog("zh-CN").getByRole("tab", { name: "验收" }).click();
    await ready("zh-CN", 2);
    await version("zh-CN").selectOption("1");
    await ready("zh-CN", 1);
    await assertHistorical();
    await expect(zh.locator('video[aria-label="Counter recording v1"]')).toBeVisible();
    expect(await frozen(1, recording.id, "video/webm")).toEqual(recordedBytes);
    await zh.getByRole("button", { name: "阅读：Counter guide v1" }).click();
    await expect(page.getByRole("dialog", { name: "Counter guide v1" }).getByRole("heading", { name: "Counter operation v1" })).toBeVisible();
    expect(decisions).toEqual([
      { url: `${f.api}/tasks/${taskId}/deliveries/1/decision`, kind: "request_changes" },
      { url: `${f.api}/tasks/${taskId}/deliveries/2/decision`, kind: "approve" },
    ]);
  } finally {
    await closeReview(page, f, info);
  }
});

test("a failed post-merge command leaves a real delivery in progress, not completed", async ({ browser, page, request }, info) => {
  test.setTimeout(90_000);
  const f = await openDeliveryFixture(browser, { failMergedCheck: true });
  try {
    await setBrowserPreferences(page, f);
    await page.goto(f.page);
    await page.locator(`[data-proposal-id="${f.proposalId}"]`).getByRole("button", { name: "View proposal" }).click();
    const proposed = page.getByRole("dialog", { name: reviewTitle });
    await proposed.getByRole("checkbox", { name: "Require human review before merge" }).check();
    const confirmed = page.waitForResponse(res => res.url() === `${f.api}/sessions/${f.session.id}/confirm` && res.request().method() === "POST");
    await proposed.getByRole("button", { name: "Create and run", exact: true }).click();
    const response = await confirmed;
    expect(response.ok(), await response.text()).toBeTruthy();
    const { id: taskId } = await response.json() as TaskView;
    const taskUrl = `${f.api}/tasks/${taskId}`;
    const deliveryUrl = `${taskUrl}/deliveries/1`;
    const card = (column: string) => page.getByRole("region", { name: column, exact: true }).locator(`.task-card[data-task-id="${taskId}"]`);
    const dialog = page.getByRole("dialog", { name: ui.en.dialog, exact: true });
    const review = dialog.getByRole("region", { name: ui.en.review, exact: true });
    const approve = review.getByRole("button", { name: ui.en.approve, exact: true });

    f.start.resolve();
    await card("In review").locator(".card-open").click();
    await expect(approve).toBeEnabled();
    const before = (await (await request.get(deliveryUrl)).json() as DeliveryDetail).version;
    expect(await f.head()).toBe(f.base);
    expect(before.application).toBeNull();
    const approved = page.waitForResponse(res => res.url() === `${deliveryUrl}/decision` && res.request().method() === "POST");
    await approve.click();
    expect((await approved).status()).toBe(202);
    f.verifyMerged.resolve();

    await expect(review.getByText("Merged, but final verification hasn’t passed. Delivery is not complete.", { exact: true }).first()).toBeVisible();
    await expect(approve).toHaveCount(0);
    await expect(review.getByRole("link", { name: "Open delivered app" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(card("In progress")).toContainText("Needs attention");
    await expect(card("Completed")).toHaveCount(0);
    await expect(card("In review")).toHaveCount(0);

    const task = await (await request.get(taskUrl)).json() as TaskView;
    const detail = await (await request.get(deliveryUrl)).json() as DeliveryDetail;
    const mergeSha = await f.head();
    expect(mergeSha).not.toBe(f.base);
    expect(mergeSha).toBe(before.candidateSha);
    expect(detail.current).toBe(true);
    expect(detail.version).toMatchObject({ phase: "blocked", completedAt: null,
      decision: { kind: "approved", source: "workbench" }, application: { status: "applied", mergeSha },
      synchronization: { syncedAt: expect.any(String) } });
    expect(task).toMatchObject({ status: "failed", mergeSha, result: null });
    const candidate = task.checks.find(check => check.phase === "candidate" && check.kind === "test");
    expect(candidate).toMatchObject({ codeSha: mergeSha, deliveryRevision: 1, exitCode: 0 });
    const official = task.checks.filter(check => check.phase === "integrated");
    expect(official).toEqual([expect.objectContaining({ codeSha: mergeSha, deliveryRevision: 1, kind: "test",
      command: "node check.cjs Clicks", exitCode: 1, output: expect.stringContaining("Official counter label did not match the expected value") })]);
    expect(official[0]?.id).not.toBe(candidate?.id);
    expect(f.diagnostics).toEqual([]);
    const proofPath = info.outputPath(`${taskId}-post-merge-failure.json`);
    await writeFile(proofPath, JSON.stringify({ taskId, base: f.base, mergeSha, version: detail.version.phase, result: task.result, candidate, official: official[0] }, null, 2));
    await info.attach("post-merge-failure-proof", { path: proofPath, contentType: "application/json" });
  } finally {
    await closeReview(page, f, info);
  }
});
