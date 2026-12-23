import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { AgentResourcesView, DiscoveredSkillsView } from "../../src/shared/agent-resources.js";
import type { MainSkillActionCard } from "../../src/shared/main-skill-actions.js";
import type { ModelSettings } from "../../src/shared/model-settings.js";

const preview = "/__test/main-skill-actions";
const draft = (page: Page) => page.locator("#chat-draft");
const actions = (page: Page) => page.locator("[data-skill-action-id]");
const labels = {
  "zh-CN": { newMain: "新建 Main 会话", confirm: "确认 Skill 操作", reject: "取消 Skill 操作", enable: "为本项目 Main 启用", split: "与任务看板并排", files: "选择文件", settings: "设置", global: "全局设置", select: "选择", cancelled: "已取消，未执行变更。" },
  en: { newMain: "New Main conversation", confirm: "Confirm Skill action", reject: "Cancel Skill action", enable: "Enable for this project’s Main", split: "Split with task board", files: "Choose files", settings: "Settings", global: "Global settings", select: "select", cancelled: "Cancelled. No changes made." },
};

test.skip(process.env.PIDONE_MAIN_SKILL_ACTIONS_PREVIEW !== "1", "Enable the isolated Main Skill actions preview");

async function shot(page: Page, info: TestInfo, name: string) {
  const dir = process.env.PIDONE_DELIVERY_OUTPUT_DIR;
  if (dir) await mkdir(dir, { recursive: true });
  const body = await page.screenshot({ path: dir ? join(dir, `${name}.png`) : info.outputPath(`${name}.png`), animations: "disabled" });
  await info.attach(name, { body, contentType: "image/png" });
}
async function start(page: Page, locale: keyof typeof labels, width: number) {
  const l = labels[locale];
  await page.setViewportSize({ width, height: 850 });
  await page.addInitScript(lang => {
    if (!localStorage.getItem("pidone.language")) localStorage.setItem("pidone.language", lang);
  }, locale);
  await page.goto(`${preview}/preview`);
  await expect(draft(page)).toBeVisible();
  await page.locator(".deck-controls").getByRole("button", { name: l.newMain, exact: true }).click();
  await expect(draft(page)).toBeFocused();
  return l;
}
async function propose(page: Page, prompt: string, name: string) {
  await draft(page).fill(`fixture:skill:${prompt}`);
  await draft(page).press("Enter");
  const card = page.getByRole("region", { name: new RegExp(name) });
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("data-status", "pending");
  await expect(page.getByText("Review the source and decide in the Skill card.", { exact: true }).last()).toBeVisible();
  return card;
}
async function proposalCounts(page: Page) {
  return (await (await page.request.get(`${preview}/info`)).json()).counts as { proposalCalls: number; continuationCalls: number; mainRequests: number };
}
async function checkFocus(button: Locator) {
  await expect(button).toBeFocused();
  await expect(button).toHaveText("");
  const style = await button.evaluate(el => ({ width: el.clientWidth, height: el.clientHeight, outline: getComputedStyle(el).outlineWidth }));
  expect(style.width).toBeGreaterThanOrEqual(36);
  expect(style.height).toBeGreaterThanOrEqual(36);
  expect(style.outline).toBe("2px");
}

for (const locale of ["zh-CN", "en"] as const) {
  test(`${locale} desktop confirms real selection and sees it in Settings`, async ({ page }, info) => {
    const l = await start(page, locale, 1280);
    const prompt = locale === "zh-CN" ? "choose" : "replace";
    const name = locale === "zh-CN" ? "preview-project-guide" : "preview-same-guide";
    const card = await propose(page, prompt, name);
    const confirm = card.getByRole("button", { name: l.confirm });
    if (prompt === "choose") {
      await expect(confirm).toBeDisabled();
      await expect(card.getByRole("radio", { checked: true })).toHaveCount(0);
      await card.getByRole("radio", { name: l.enable }).check();
    } else {
      await expect(card.getByText(/Current source:/)).toBeVisible();
      await expect(card.locator(".skill-action-source code").nth(2)).not.toHaveText(await card.locator(".skill-action-source code").first().innerText());
    }
    await draft(page).fill(`Unsaved draft ${locale}`);
    const choose = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: l.files, exact: true }).click();
    await (await choose).setFiles({ name: "keep.txt", mimeType: "text/plain", buffer: Buffer.from("Retain me") });
    await expect(page.getByText("keep.txt", { exact: true })).toBeVisible();
    await card.getByRole("button", { name: l.reject }).focus();
    await page.keyboard.press("Shift+Tab");
    await checkFocus(confirm);
    await expect(card.locator(".skill-action-hint.confirm")).toBeVisible();
    await shot(page, info, `skill-actions-${locale}-desktop`);
    const before = await proposalCounts(page);
    let posts = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/skill-actions/*/decision", async route => { posts += 1; await gate; await route.continue(); });
    try {
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await expect.poll(() => posts).toBe(1);
      await expect(confirm).toHaveCount(0);
    } finally { release(); }
    await expect(card.locator('[data-step="enable_main"]')).toHaveAttribute("data-status", "succeeded");
    expect(posts).toBe(1);
    expect(await proposalCounts(page)).toEqual(before);
    await expect(draft(page)).toHaveText(`Unsaved draft ${locale}`);
    await expect(page.getByText("keep.txt", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: l.settings, exact: true }).click();
    const settings = page.getByRole("dialog", { name: l.settings });
    await settings.getByRole("button", { name: l.global, exact: true }).click();
    await settings.getByRole("tab", { name: "Skills", exact: true }).click();
    const selection = (source: "shared" | "pidone") => settings.getByRole("checkbox", { name: new RegExp(`^main ${l.select} ${name} \\(${source},`) });
    await expect(selection("shared")).toBeChecked();
    if (prompt === "replace") await expect(selection("pidone")).not.toBeChecked();
    await shot(page, info, `skill-actions-${locale}-settings`);
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(card.locator('[data-step="enable_main"]')).toHaveAttribute("data-status", "succeeded");
  });
}

test("360px rejects an action using a visible keyboard hint and preserves composer", async ({ page }, info) => {
  const l = await start(page, "zh-CN", 360);
  const card = await propose(page, "reject", "preview-reject-guide");
  await draft(page).fill("未发送的草稿");
  const cancel = card.getByRole("button", { name: l.reject });
  await card.getByRole("button", { name: l.confirm }).focus();
  await page.keyboard.press("Tab");
  await checkFocus(cancel);
  await expect(card.locator(".skill-action-hint.reject")).toBeVisible();
  for (const node of [card, page.locator(".messages:visible"), page.locator("body")])
    expect(await node.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await shot(page, info, "skill-actions-zh-360");
  const before = await proposalCounts(page);
  await page.keyboard.press("Space");
  await expect(card).toContainText(l.cancelled);
  expect(await proposalCounts(page)).toEqual(before);
  await expect(draft(page)).toHaveText("未发送的草稿");
  await shot(page, info, "skill-actions-zh-360-rejected");
  await page.locator(".deck-controls").getByRole("button", { name: l.newMain, exact: true }).click();
  await expect(actions(page)).toHaveCount(0);
});

test("split view shows a real source conflict and the disconnected response is only read back", async ({ page }, info) => {
  const l = await start(page, "en", 1280);
  await page.getByRole("button", { name: l.split, exact: true }).click();
  const card = await propose(page, "conflict", "preview-conflict-guide");
  await draft(page).fill("Draft in split view");
  const confirm = card.getByRole("button", { name: l.confirm });
  await confirm.hover();
  await expect(card.locator(".skill-action-hint.confirm")).toBeVisible();
  expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect((await page.request.post(`${preview}/change-source`)).ok()).toBeTruthy();
  await confirm.click();
  await expect(card.locator('[data-step="enable_main"]')).toHaveAttribute("data-status", "failed");
  await expect(card).toContainText(/source or selection changed|source is no longer available/i);
  await expect(confirm).toHaveCount(0);
  await shot(page, info, "skill-actions-en-split-conflict");
  await expect(draft(page)).toHaveText("Draft in split view");
  const other = await propose(page, "disconnect", "preview-disconnect-guide");
  let posts = 0;
  const decisionPath = /\/skill-actions\/[^/]+\/decision$/;
  page.on("request", request => { if (request.method() === "POST" && decisionPath.test(request.url())) posts += 1; });
  // Let Chromium send a genuine same-origin request; discard the committed
  // response at the browser's fetch boundary before the app can consume it.
  await page.evaluate(pattern => {
    const send = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await send(...args);
      if (new RegExp(pattern).test(response.url)) throw new TypeError("Fixture dropped the decision response");
      return response;
    };
  }, decisionPath.source);
  const committed = page.waitForResponse(response => response.request().method() === "POST" && decisionPath.test(response.url()));
  await other.getByRole("button", { name: l.confirm }).click();
  expect((await committed).ok()).toBeTruthy();
  await expect(other.locator('[data-step="enable_main"]')).toHaveAttribute("data-status", "succeeded");
  await expect(other.getByRole("button", { name: l.confirm })).toHaveCount(0);
  await shot(page, info, "skill-actions-en-split-readback");
  expect(posts).toBe(1);
});

test("an unverified decision stays read-only when the server still reports pending", async ({ page }) => {
  const l = await start(page, "en", 1280);
  const card = await propose(page, "reject", "preview-reject-guide");
  let posts = 0;
  let reads = 0;
  await page.route("**/skill-actions", async route => { reads += 1; await route.continue(); });
  await page.route("**/skill-actions/*/decision", async route => { posts += 1; await route.abort("connectionreset"); });
  const priorReads = reads;
  await card.getByRole("button", { name: l.confirm }).click();
  await expect(card).toContainText("This page will not submit another decision for this card.");
  expect(reads).toBeGreaterThan(priorReads);
  await expect(card.getByRole("button", { name: l.confirm })).toHaveCount(0);
  await expect(card.getByRole("button", { name: l.reject })).toHaveCount(0);
  const currentReads = reads;
  await card.getByRole("button", { name: "Recheck Skill action status" }).click();
  await expect.poll(() => reads).toBeGreaterThan(currentReads);
  expect(posts).toBe(1);
});

test("global load and enable shows both committed steps without removing other selections", async ({ page }, info) => {
  const l = await start(page, "en", 1280);
  const card = await propose(page, "global", "preview-global-guide");
  const infoResponse = await (await page.request.get(`${preview}/info`)).json() as { projectId: string };
  const resources = async () => (await (await page.request.get(`/api/projects/${infoResponse.projectId}/agent-resources`)).json()) as AgentResourcesView;
  const library = async () => (await (await page.request.get("/api/skills/discovered")).json()) as DiscoveredSkillsView;
  const globalBefore = await library();
  const target = globalBefore.skills.find(skill => skill.name === "preview-global-guide")!;
  expect(globalBefore.loadedIds).not.toContain(target.id);
  await expect(card.getByRole("radio")).toHaveCount(2);
  await card.getByRole("radio", { name: "Load and enable" }).check();
  await expect(card).toContainText("Existing references to this Skill may become active again.");
  await card.getByRole("button", { name: l.confirm }).click();
  for (const step of ["load_global", "enable_main"]) await expect(card.locator(`[data-step="${step}"]`)).toHaveAttribute("data-status", "succeeded");
  expect(new Set((await library()).loadedIds)).toEqual(new Set([...globalBefore.loadedIds, target.id]));
  expect((await resources()).roles.find(role => role.role === "main")?.skillIds).toContain(target.id);
  await shot(page, info, "skill-actions-en-combined");
});

test("a partial commit shows which setting was saved and does not resume", async ({ page }, info) => {
  const l = await start(page, "en", 1280);
  const name = "preview-partial-guide";
  const card = await propose(page, "partial", name);
  const before = await proposalCounts(page);
  const { projectId } = await (await page.request.get(`${preview}/info`)).json() as { projectId: string };
  const library = async () => (await (await page.request.get("/api/skills/discovered")).json()) as DiscoveredSkillsView;
  const globalBefore = await library();
  const target = globalBefore.skills.find(skill => skill.name === name)!;
  expect(globalBefore.loadedIds).not.toContain(target.id);
  await card.getByRole("button", { name: l.confirm }).click();
  await expect(card.getByText("Only some steps succeeded", { exact: true })).toBeVisible();
  await expect(card.locator('[data-step="load_global"]')).toHaveAttribute("data-status", "succeeded");
  await expect(card.locator('[data-step="enable_main"]')).toHaveAttribute("data-status", "failed");
  await expect(card.getByRole("button", { name: l.confirm })).toHaveCount(0);
  await expect(card.locator(".skill-action-continuation")).toHaveCount(0);
  const resources = await (await page.request.get(`/api/projects/${projectId}/agent-resources`)).json() as AgentResourcesView;
  expect(resources.roles.find(role => role.role === "main")?.skillIds).not.toContain(target.id);
  expect(new Set((await library()).loadedIds)).toEqual(new Set([...globalBefore.loadedIds, target.id]));
  expect(await proposalCounts(page)).toEqual(before);
  await shot(page, info, "skill-actions-en-partial-commit");
});

test("one-time material resumes the original chat and its result is separate", async ({ page }, info) => {
  const l = await start(page, "en", 1280);
  const before = await proposalCounts(page);
  const card = await propose(page, "resume", "preview-resume-guide");
  await card.getByRole("button", { name: l.confirm }).click();
  await expect(card.locator('[data-step="use_once"]')).toHaveAttribute("data-status", "succeeded");
  await expect(card.getByText("Resume original request:")).toBeVisible();
  await expect(card.locator(".skill-action-continuation")).toHaveText("Resume original request: Resumed");
  await expect(page.getByText("Fixture resumed with the selected Skill material.")).toBeVisible();
  await expect.poll(() => proposalCounts(page)).toEqual({ proposalCalls: before.proposalCalls + 1, continuationCalls: before.continuationCalls + 1, mainRequests: before.mainRequests + 4 });
  await shot(page, info, "skill-actions-en-resumed");
});

test("an applied Skill reports an unavailable credential without calling upstream", async ({ page }, info) => {
  const l = await start(page, "en", 1280);
  const card = await propose(page, "resume-without-key", "preview-resume-key-guide");
  await expect(page.locator(".deck-activity")).toHaveCount(0);
  const { upstreamRequests: before } = await (await page.request.get(`${preview}/info`)).json() as { upstreamRequests: number };
  expect(before).toBeGreaterThan(0);
  const settings = await (await page.request.get("/api/model-settings")).json() as ModelSettings;
  const { id, modelId, protocol, baseUrl } = settings.models.find(model => model.id === settings.defaultModelId)!;
  const saveKey = (apiKey: string, expectedRevision: number) => page.request.post("/api/models", {
    data: { id, modelId, protocol, baseUrl, apiKey, expectedRevision },
  });
  const saved = await saveKey("${PIDONE_E2E_SKILL_UNSET_KEY}", settings.revision);
  expect(saved.ok()).toBeTruthy();
  const { revision } = await saved.json() as ModelSettings;
  try {
    await card.getByRole("button", { name: l.confirm }).click();
    await expect(card.locator('[data-step="enable_main"]')).toHaveAttribute("data-status", "succeeded");
    const status = card.locator(".skill-action-continuation");
    await expect(status).toContainText("Give it a non-empty value in the environment that launches PiDone, then restart PiDone.");
    await expect(status).toContainText("Saved settings are unaffected.");
    await expect(status).not.toContainText("PIDONE_E2E_SKILL_UNSET_KEY");
    expect((await (await page.request.get(`${preview}/info`)).json()).upstreamRequests).toBe(before);
    await shot(page, info, "skill-actions-en-missing-credential");
    await page.evaluate(() => localStorage.setItem("pidone.language", "zh"));
    await page.reload();
    await expect(status).toContainText("请在启动 PiDone 的环境中将该变量设为非空，再重启 PiDone。");

    // Invalid stored syntax cannot be saved via the production API. Exercise
    // the real card's rendering with only the persisted error code substituted.
    let code = "API_KEY_INVALID_SYNTAX";
    const cardId = await card.getAttribute("data-skill-action-id");
    await page.route("**/skill-actions", async route => {
      const response = await route.fetch();
      const cards = await response.json() as MainSkillActionCard[];
      await route.fulfill({ response, json: cards.map(item => item.id === cardId ? { ...item, continuation: { status: "failed", code } } : item) });
    });
    await page.reload();
    await expect(status).toContainText("请填写普通 Key 或完整引用（如 ${OPENAI_API_KEY}）。");
    code = "PRIVATE_FIXTURE_OTHER_ERROR";
    await page.reload();
    await expect(status).toHaveText("继续原请求: 续接失败，未重试。 已保存的设置不受影响。");
  } finally {
    expect((await saveKey("synthetic-offline-key", revision)).ok()).toBeTruthy();
  }
});
