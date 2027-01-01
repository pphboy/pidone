import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import type { MemoryEntry, MemoryProposal, MemoryRecords } from "../../src/shared/memory";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { libraryEvidenceTests, memoryApi, project } from "./memory-library-evidence.fixture";
import { libraryJourneyTests } from "./memory-library-journeys.fixture";

libraryEvidenceTests();
libraryJourneyTests();

test("session memory chrome comparison evidence", async ({ page, request }) => {
  const session = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "Chrome evidence" } })).json();
  await request.post("/__test/memory/setup", { data: { sessionId: session.id } });
  await page.addInitScript(id => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ version: 0, state: { sessionId: id, standaloneChat: true } })), session.id);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "会话记忆", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "会话记忆" });
  await expect(dialog.locator(".task-monitor-resources")).toBeVisible();
  const close = dialog.locator(".dialog-close");
  await page.keyboard.press("Tab");
  for (let i = 0; i < 30 && !(await close.evaluate(el => el.matches(":focus-visible"))); i++) await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  const geometry = await dialog.evaluate(el => {
    const box = el.getBoundingClientRect(), title = el.querySelector("h2")!.getBoundingClientRect(), body = el.querySelector<HTMLElement>(".task-monitor-resources")!, close = el.querySelector<HTMLElement>(".dialog-close")!;
    return { titleInset: title.left - box.left, bodyInset: body.getBoundingClientRect().left + parseFloat(getComputedStyle(body).paddingLeft) - box.left, focusOffset: getComputedStyle(close).outlineOffset, focusVisible: close.matches(":focus-visible") };
  });
  const evidence = process.env.PIDONE_RUN_DETAILS_EVIDENCE;
  if (evidence) { await mkdir(evidence, { recursive: true }); await writeFile(join(evidence, "memory-chrome.json"), JSON.stringify(geometry, null, 2)); await page.screenshot({ path: join(evidence, "memory-chrome.png"), animations: "disabled" }); }
});

async function ensureSessions(page: Page) {
  if (!await page.locator(".session-picker").isVisible()) await page.locator(".session-trigger").click();
}

for (const narrow of [false, true]) for (const en of [false, true]) test(`update decision preserves the historical snapshot (${narrow ? "360px" : "desktop"}, ${en ? "en" : "zh"})`, async ({ page, request }) => {
  if (narrow) await page.setViewportSize({ width: 360, height: 800 });
  if (en) await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  const session = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: `记忆提案 ${Date.now()}` } })).json();
  const other = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: `其他会话 ${Date.now()}` } })).json();
  const setup = await (await request.post("/__test/memory/setup", { data: { sessionId: session.id } })).json();
  await page.addInitScript(id => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })), session.id);
  await page.goto("/projects/P-000000000001");
  const rail = page.getByRole("navigation", { name: en ? "Workspace navigation" : "工作区导航" });
  await rail.getByRole("button", { name: "Chat" }).click();
  const proposal = page.getByRole("region", { name: en ? "Update memory" : "修改记忆" });
  for (const name of en ? ["Confirm change", "Reject"] : ["确认修改", "拒绝"]) {
    const button = proposal.getByRole("button", { name });
    await expect(button).toBeVisible();
    expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(proposal.getByText("Worker", { exact: true })).toBeVisible();
  await expect(proposal.getByText(en ? "Current project" : "当前项目", { exact: true })).toBeVisible();
  await expect(proposal.getByText(en ? "Fact" : "事实", { exact: true })).toBeVisible();
  await expect(proposal.getByRole("heading", { name: setup.entry.title, exact: true })).toHaveCount(1);
  await expect(proposal).toContainText(en ? "Before" : "修改前");
  await expect(proposal).toContainText("读取时的历史正文");
  await expect(proposal).toContainText(en ? "After" : "修改后");
  await expect(proposal).toContainText("提案修改后的正文");
  await ensureSessions(page);
  await page.locator(`button[data-session-id="${other.id}"]`).click();
  await expect(proposal).toHaveCount(0);
  await ensureSessions(page);
  await page.locator(`button[data-session-id="${session.id}"]`).click();
  await expect(proposal).toContainText("提案修改后的正文");
  await proposal.getByRole("button", { name: en ? "Reject" : "拒绝" }).click();
  await expect(proposal).toHaveCount(0);
  expect((await (await request.get(`/api/projects/P-000000000001/memory/${setup.entry.id}`)).json()).content).toBe("读取时的历史正文");
  expect((await request.post("/__test/memory/propose", { data: { sessionId: session.id, id: setup.entry.id } })).ok()).toBeTruthy();
  await expect(proposal).toContainText("确认后的当前正文");
  await proposal.getByRole("button", { name: en ? "Confirm change" : "确认修改" }).click();
  await expect(proposal).toHaveCount(0);
  expect((await (await request.get(`/api/projects/P-000000000001/memory/${setup.entry.id}`)).json()).content).toBe("确认后的当前正文");

  await rail.getByRole("button", { name: en ? "Memory library" : "记忆库" }).click();
  const search = page.getByRole("searchbox", { name: en ? "Search title or content" : "搜索标题或正文" });
  await search.fill("outside-history-list-g7nr");
  await expect(page.getByText(en ? "No matching memories" : "没有匹配的记忆", { exact: true })).toBeVisible();
  await rail.getByRole("button", { name: en ? "Task board" : "任务看板" }).click();
  await page.locator(`.task-card[data-task-id="${setup.task.id}"]`).click();
  await page.getByRole("tab", { name: en ? "Team" : "团队" }).click();
  await page.getByRole("button", { name: en ? "Run details" : "运行详情" }).click();
  const detail = page.getByRole("dialog", { name: en ? "Run details" : "运行详情" });
  await detail.getByRole("tab", { name: en ? "Resources used" : "使用的资料" }).click();
  await expect(detail).toContainText(en ? "Some older snapshots" : "部分历史快照只记录了主动读取");
  await expect(detail.locator("summary").filter({ hasText: "已加载偏好" })).toBeVisible();
  await detail.locator("summary").filter({ hasText: setup.entry.title }).click();
  await expect(detail.getByText("读取时的历史正文")).toBeVisible();
  await expect(detail.getByText("确认后的当前正文")).toHaveCount(0);
  const open = detail.getByRole("button", { name: en ? "Open current entry" : "打开当前条目" });
  expect(await open.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const details: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith(`${memoryApi}/`) && request.method() === "GET") details.push(path);
  });
  await open.click();
  await expect(detail).toHaveCount(0);
  const editor = page.getByRole("dialog", { name: en ? "Edit memory" : "编辑记忆", exact: true });
  await expect(editor.getByLabel(en ? "Title" : "标题", { exact: true })).toHaveValue(setup.entry.title);
  await expect(editor.getByRole("textbox", { name: en ? "Content" : "正文" })).toHaveText("确认后的当前正文");
  expect(details).toEqual([`${memoryApi}/${setup.entry.id}`]);
  await editor.getByRole("button", { name: en ? "Cancel" : "取消", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Worker", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(search).toHaveValue("outside-history-list-g7nr");
  await expect(search).toBeFocused();
  await expect(page.locator(`[data-memory-entry="${setup.entry.id}"]`)).toHaveCount(0);
});

const proposalCard = (page: Page, proposal: MemoryProposal) => page.locator(`[data-memory-proposal="${proposal.id}"]`);
const decisionUrl = ({ id, sessionId }: MemoryProposal) => `/api${project}/sessions/${sessionId}/memory-proposals/${id}/decision`;
const snapshot = (card: Locator, version: "before" | "after") => card.locator(`[data-memory-version="${version}"]`);

async function seedCards<K extends string>(request: APIRequestContext, sample: "decisions" | "comparison", target: { title: string } | { sessionId: string }) {
  let sessionId: string;
  if ("sessionId" in target) sessionId = target.sessionId;
  else {
    const session = await request.post(`/api${project}/sessions`, { data: { name: target.title } });
    expect(session.ok()).toBe(true);
    ({ id: sessionId } = await session.json());
  }
  const response = await request.post("/__test/memory/proposal-cards", { data: { sessionId, sample } });
  expect(response.ok()).toBe(true);
  return { sessionId, proposals: await response.json() as Record<K, MemoryProposal> };
}

async function openChat(page: Page, sessionId: string, en = false) {
  if (en) await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto(`${project}?chat=${sessionId}`);
  await expect(page.locator(".command-deck[data-session-target=main]")).toBeVisible();
}

async function expectNoProposalOverflow(card: Locator) {
  expect(await card.evaluate(el => {
    const chat = el.closest(".messages")!;
    const outer = el.getBoundingClientRect();
    const room = chat.getBoundingClientRect();
    return document.documentElement.scrollWidth <= innerWidth && chat.scrollWidth <= chat.clientWidth
      && outer.left >= room.left && outer.right <= room.right && el.scrollWidth <= el.clientWidth
      && [...el.querySelectorAll("button")].every(button => {
        const box = button.getBoundingClientRect();
        return button.scrollWidth <= button.clientWidth && box.left >= outer.left && box.right <= outer.right;
      });
  })).toBe(true);
}

async function captureProposal(page: Page, name: string, ...cards: Locator[]) {
  const evidence = process.env.PIDONE_MEMORY_PROPOSALS_EVIDENCE;
  if (!evidence) return;
  await cards[Math.floor(cards.length / 2)]!.evaluate(el => el.scrollIntoView({ block: "center" }));
  for (const card of cards) {
    // The chat scroll pane (not just the viewport) must contain the entire card.
    await expect.poll(() => card.evaluate(el => {
      const card = el.getBoundingClientRect();
      const pane = el.closest(".messages")!.getBoundingClientRect();
      return card.top >= pane.top && card.bottom <= pane.bottom && pane.bottom <= innerHeight
        && [...el.querySelectorAll("button")].every(button => {
          const { x, y, width, height } = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        });
    })).toBe(true);
  }
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, `memory-proposals-${name}.png`), animations: "disabled" });
}

for (const accept of [true, false]) test(`${accept ? "confirming" : "rejecting"} add, update and delete only affects the original card and expected library entry`, async ({ page, request }) => {
  const seed = await seedCards<"create" | "update" | "remove">(request, "decisions", { title: accept ? "记忆卡验证 · 确认" : "记忆卡验证 · 拒绝" });
  const { create, update, remove } = seed.proposals;
  await openChat(page, seed.sessionId);
  const [addCard, updateCard, deleteCard] = [create, update, remove].map(proposal => proposalCard(page, proposal));
  await expect(addCard!).toHaveAccessibleName("新增记忆");
  await expect(deleteCard!).toHaveAccessibleName("删除记忆");
  for (const [card, proposal, title, meta] of [
    [addCard!, create, create.after!.title, ["Main", "当前项目", "偏好"]],
    [updateCard!, update, update.before!.title, ["Worker", "当前项目", "事实"]],
    [deleteCard!, remove, remove.before!.title, ["Main", "全局（所有项目）", "决定"]],
  ] as const) {
    await expect(card.getByRole("heading")).toHaveText([title]);
    await expect(card.getByText(title, { exact: true })).toHaveCount(1);
    for (const label of [...meta, "待确认"]) await expect(card.getByText(label, { exact: true })).toBeVisible();
    const expiry = card.locator("time");
    await expect(expiry).toHaveAttribute("datetime", proposal.expiresAt);
    const localDate = await page.evaluate(date => new Date(date).toLocaleString("zh-CN"), proposal.expiresAt);
    await expect(expiry).toHaveText(`有效期至 ${localDate}`);
    await expectNoProposalOverflow(card);
  }
  for (const [card, content] of [[addCard!, create.after!.content], [deleteCard!, remove.before!.content]] as const) {
    await expect(card.getByText(content, { exact: true })).toBeVisible();
    await expect(card.locator("[data-memory-version]")).toHaveCount(0);
    await expect(card.getByText(/修改前|修改后/)).toHaveCount(0);
  }
  if (accept) {
    await captureProposal(page, "desktop-zh", deleteCard!, updateCard!, addCard!);
    const reject = deleteCard!.getByRole("button", { name: "拒绝" });
    const confirm = deleteCard!.getByRole("button", { name: "确认删除" });
    await expect(deleteCard!.getByRole("button")).toHaveText(["拒绝", "确认删除"]);
    expect((await reject.boundingBox())!.x).toBeLessThan((await confirm.boundingBox())!.x);
    const background = (button: Locator) => button.evaluate(el => getComputedStyle(el).backgroundColor);
    const base = await background(reject);
    const danger = await background(confirm);
    const add = addCard!.getByRole("button", { name: "确认新增" });
    const primary = await background(updateCard!.getByRole("button", { name: "确认修改" }));
    expect(danger).not.toBe(primary);
    expect(await background(add)).toBe(primary);
    await add.hover();
    await expect.poll(() => background(add)).not.toBe(primary);
    await reject.hover();
    await expect.poll(() => background(reject)).not.toBe(base);
    await confirm.hover();
    await expect.poll(() => background(confirm)).not.toBe(danger);
    await page.keyboard.press("Tab");
    await reject.focus();
    await page.keyboard.press("Tab");
    await expect(confirm).toBeFocused();
    expect(await confirm.evaluate(el => el.matches(":focus-visible") && parseFloat(getComputedStyle(el).outlineWidth) >= 2)).toBe(true);
    await page.keyboard.press("Shift+Tab");
    await expect(reject).toBeFocused();
  }

  const searchCreate = async () => {
    const response = await request.get(`${memoryApi}?role=main&scope=project&q=${encodeURIComponent(create.after!.title)}`);
    expect(response.ok()).toBe(true);
    return await response.json() as MemoryEntry[];
  };
  const countBefore = (await searchCreate()).length;
  let createdId: string | undefined;
  // The API orders newest first; resolving them in reading order tests next-card focus.
  for (const [proposal, label, next] of [[remove, "确认删除", update], [update, "确认修改", create], [create, "确认新增", null]] as const) {
    const card = proposalCard(page, proposal);
    const submitted = page.waitForResponse(response => new URL(response.url()).pathname === decisionUrl(proposal));
    await card.getByRole("button", { name: accept ? label : "拒绝", exact: true }).press("Enter");
    const response = await submitted;
    expect(response.request().postDataJSON()).toEqual({ accept });
    expect(response.status()).toBe(200);
    if (proposal === create && accept) createdId = (await response.json()).entry.id;
    await expect(card).toHaveCount(0);
    await expect(next ? proposalCard(page, next).locator("[data-memory-confirm]") : page.locator("#chat-draft")).toBeFocused();
    if (accept) expect((await request.post(decisionUrl(proposal), { data: { accept: true } })).status()).toBe(409);
  }
  const creations = await searchCreate();
  expect(creations).toHaveLength(countBefore + Number(accept));
  if (accept) {
    expect(createdId).toBeTruthy();
    expect((await (await request.get(`${memoryApi}/${createdId}`)).json())).toMatchObject({ ...create.after, version: 1 });
  }
  const current = await request.get(`${memoryApi}/${update.before!.id}`);
  expect(await current.json()).toMatchObject(accept ? { ...update.after, version: update.before!.version + 1 } : update.before!);
  const deleted = await request.get(`${memoryApi}/${remove.before!.id}`);
  expect(deleted.status()).toBe(accept ? 404 : 200);
  if (!accept) expect(await deleted.json()).toEqual(remove.before);
});

for (const size of ["desktop", "split", 360, 390] as const) for (const isEnglish of [false, true]) test(`memory comparison reads in order without overflow (${size}-${isEnglish ? "en" : "zh"})`, async ({ page, request }) => {
  const split = size === "split";
  const mobileWidth = typeof size === "number" ? size : undefined;
  if (mobileWidth) await page.setViewportSize({ width: mobileWidth, height: 800 });
  const { sessionId, proposals: { typeOnly, titleOnly, long } } = await seedCards<"typeOnly" | "titleOnly" | "long">(request, "comparison", { title: "记忆卡验证 · 对照 / Memory comparison" });
  const { proposals: { create, update, remove } } = await seedCards<"create" | "update" | "remove">(request, "decisions", { sessionId });
  await openChat(page, sessionId, isEnglish);
  if (split) {
    await page.getByRole("button", { name: isEnglish ? "Split with task board" : "与任务看板并排" }).click();
    const divider = page.getByRole("separator", { name: isEnglish ? "Adjust left chat width" : "调整左侧 Chat 宽度" });
    for (let i = 0; i < 6 && await divider.getAttribute("aria-valuenow") !== "320"; i++) await divider.press("ArrowLeft");
    await expect(divider).toHaveAttribute("aria-valuenow", "320");
    await expect(page.locator(".board")).toBeVisible();
    expect((await page.locator(".command-deck").boundingBox())!.width).toBeCloseTo(320, 0);
  }
  const typeCard = proposalCard(page, typeOnly), titleCard = proposalCard(page, titleOnly), longCard = proposalCard(page, long);
  const typeLabels = isEnglish ? ["Preference", "Decision"] : ["偏好", "决定"];
  const longTypes = isEnglish ? ["Procedure", "Decision"] : ["操作方法", "决定"];
  const versionLabels = isEnglish ? ["Before", "After"] : ["修改前", "修改后"];
  const reject = isEnglish ? "Reject" : "拒绝";
  const confirmChange = isEnglish ? "Confirm change" : "确认修改";
  const currentProject = isEnglish ? "Current project" : "当前项目";
  const global = isEnglish ? "Global (all projects)" : "全局（所有项目）";
  for (const [proposal, entry, confirm, scope, type] of [
    [create, create.after!, isEnglish ? "Add memory" : "确认新增", currentProject, typeLabels[0]!],
    [update, update.after!, confirmChange, currentProject, isEnglish ? "Fact" : "事实"],
    [remove, remove.before!, isEnglish ? "Delete memory" : "确认删除", global, typeLabels[1]!],
  ] as const) {
    const card = proposalCard(page, proposal);
    await expect(card.getByRole("heading")).toHaveText([entry.title]);
    expect(await card.getByText(entry.content, { exact: true }).textContent()).toBe(entry.content);
    for (const label of [entry.role === "worker" ? "Worker" : "Main", scope, type]) {
      await expect(card.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(card.getByRole("button")).toHaveText([reject, confirm]);
    for (const name of [reject, confirm]) {
      const button = card.getByRole("button", { name, exact: true });
      await button.click({ trial: true });
      await expect(button).toBeInViewport({ ratio: 0.99 });
    }
    await expectNoProposalOverflow(card);
  }
  await expect(typeCard.getByRole("heading")).toHaveText([typeOnly.before!.title]);
  await expect(typeCard.getByText("TaskLead", { exact: true })).toBeVisible();
  for (const [index, version] of (["before", "after"] as const).entries()) {
    await expect(snapshot(typeCard, version).getByText(typeLabels[index]!, { exact: true })).toBeVisible();
    await expect(typeCard.getByText(typeLabels[index]!, { exact: true })).toHaveCount(1);
    await expect(snapshot(titleCard, version).getByRole("heading")).toHaveText(titleOnly[version]!.title);
    await expect(snapshot(longCard, version).getByText(versionLabels[index]!, { exact: true })).toBeVisible();
    await expect(snapshot(longCard, version).getByText(longTypes[index]!, { exact: true })).toBeVisible();
  }
  const expiry = longCard.locator("time");
  await expect(expiry).toHaveAttribute("datetime", long.expiresAt);
  const date = await page.evaluate(({ at, en }) => new Date(at).toLocaleString(en ? "en-US" : "zh-CN"), { at: long.expiresAt, en: isEnglish });
  await expect(expiry).toHaveText(`${isEnglish ? "Expires" : "有效期至"} ${date}`);
  await expect(titleCard.getByText(isEnglish ? "Procedure" : "操作方法", { exact: true })).toHaveCount(1);
  await expect(titleCard.getByText(global, { exact: true })).toBeVisible();
  await expect(snapshot(titleCard, "after").getByText(isEnglish ? "No content" : "正文为空", { exact: true })).toBeVisible();
  for (const card of [typeCard, titleCard, longCard]) await expectNoProposalOverflow(card);
  const before = await snapshot(longCard, "before").boundingBox();
  const after = await snapshot(longCard, "after").boundingBox();
  if (split || mobileWidth) {
    expect(after!.x).toBeCloseTo(before!.x, 0);
    expect(after!.y).toBeGreaterThanOrEqual(before!.y + before!.height);
  } else {
    expect(after!.y).toBeCloseTo(before!.y, 0);
    expect(after!.x).toBeGreaterThanOrEqual(before!.x + before!.width);
  }
  const newTitle = snapshot(longCard, "after").getByRole("heading");
  const body = snapshot(longCard, "after").locator(".memory-proposal-text");
  await expect(newTitle).toHaveText(long.after!.title);
  expect(await body.textContent()).toBe(long.after!.content);
  const textLayout = await body.evaluate(el => ({
    whiteSpace: getComputedStyle(el).whiteSpace,
    overflowWrap: getComputedStyle(el).overflowWrap,
    verticallyUnclipped: el.scrollHeight <= el.clientHeight,
  }));
  expect(textLayout).toEqual({ whiteSpace: "pre-wrap", overflowWrap: "anywhere", verticallyUnclipped: true });
  const confirm = longCard.getByRole("button", { name: confirmChange, exact: true });
  await confirm.click({ trial: true });
  await expect(confirm).toBeInViewport({ ratio: 0.99 });
  const layout = `${size}-${isEnglish ? "en" : "zh"}`;
  if (process.env.PIDONE_MEMORY_PROPOSALS_EVIDENCE && ["desktop-en", "split-en", "360-zh", "390-en"].includes(layout)) {
    // Keep the complete long comparison in the optional narrow evidence frame.
    if (mobileWidth) await page.setViewportSize({ width: mobileWidth, height: 960 });
    await captureProposal(page, layout, longCard);
  }
});

test("a delayed rejected proposal decision stays on its card and returns focus on removal", async ({ page, request }) => {
  const path = "/api/projects/P-000000000001";
  const session = await (await request.post(`${path}/sessions`, { data: { name: "Multiple proposal decisions" } })).json();
  const otherSession = await (await request.post(`${path}/sessions`, { data: { name: "Other proposals session" } })).json();
  const setup = await (await request.post("/__test/memory/setup", { data: { sessionId: session.id } })).json();
  const separate = await (await request.post(`${path}/memory`, { data: { title: "Separate pending proposal", role: "worker", scope: "project", type: "fact", content: "independent proposal" } })).json();
  const other = await (await request.post("/__test/memory/propose", { data: { sessionId: session.id, id: separate.id } })).json() as MemoryProposal;
  const independent = await (await request.post("/__test/memory/propose", { data: { sessionId: session.id, id: separate.id } })).json() as MemoryProposal;
  let writes = 0;
  let fail!: () => void;
  let settle!: () => void;
  const failed = new Promise<void>(resolve => { fail = resolve; });
  const settled = new Promise<void>(resolve => { settle = resolve; });
  const decision = `**${path}/sessions/${session.id}/memory-proposals/${setup.proposal.id}/decision`;
  await page.route(decision, async route => {
    if (++writes === 1) {
      await failed;
      return route.fulfill({ status: 409, json: { message: "Controlled card rejection" } });
    }
    await settled;
    await route.continue();
  });
  await page.addInitScript(id => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: id, standaloneChat: true }, version: 0 })), session.id);
  await page.goto("/projects/P-000000000001");
  const first = page.locator(`[data-memory-proposal="${setup.proposal.id}"]`);
  const second = page.locator(`[data-memory-proposal="${other.id}"]`);
  const reject = first.getByRole("button", { name: "拒绝" });
  await reject.press("Enter");
  await expect(reject).toBeDisabled();
  await expect(reject).toHaveAttribute("aria-busy", "true");
  await expect(first.getByRole("button", { name: "确认修改" })).toBeDisabled();
  await expect(first.getByRole("status")).toHaveText("正在处理决定…");
  await expect(reject).toBeFocused();
  await expect(second.getByRole("button", { name: "拒绝" })).toBeEnabled();
  await reject.press("Enter");
  await expect.poll(() => writes).toBe(1);
  const third = proposalCard(page, independent);
  await third.getByRole("button", { name: "拒绝" }).press("Enter");
  await expect(third).toHaveCount(0);
  await expect(reject).toBeDisabled();
  await ensureSessions(page);
  await page.locator(`button[data-session-id="${otherSession.id}"]`).click();
  await expect(first).toHaveCount(0);
  await ensureSessions(page);
  await page.locator(`button[data-session-id="${session.id}"]`).click();
  await expect(reject).toBeDisabled();
  await reject.press("Enter");
  fail();
  await expect(first.getByRole("alert")).toContainText("Controlled card rejection");
  await captureProposal(page, "failure-zh", first);
  expect(writes).toBe(1);
  await expect(second.getByRole("alert")).toHaveCount(0);
  await reject.press("Enter");
  await expect.poll(() => writes).toBe(2);
  settle();
  await expect(first).toHaveCount(0);
  const otherReject = second.getByRole("button", { name: "拒绝" });
  await expect(second.getByRole("button", { name: "确认修改" })).toBeFocused();
  await otherReject.press("Enter");
  await expect(second).toHaveCount(0);
  await expect(page.locator("#chat-draft")).toBeFocused();
  expect((await (await request.get(`${path}/memory/${setup.entry.id}`)).json()).content).toBe("读取时的历史正文");
  await request.delete(`${path}/memory/${separate.id}`, { data: { expectedVersion: separate.version } });
});

test("an unknown decision stays on its original card without resending, and a late success never steals focus", async ({ page, request }) => {
  const { sessionId, proposals: { create, update, remove } } = await seedCards<"create" | "update" | "remove">(request, "decisions", { title: "Memory decisions · receipt check" });
  const other = await request.post(`/api${project}/sessions`, { data: { name: "Memory decisions · other chat" } });
  expect(other.ok()).toBe(true);
  const { id: otherId } = await other.json();
  await openChat(page, sessionId, true);
  const addCard = proposalCard(page, create), updateCard = proposalCard(page, update), deleteCard = proposalCard(page, remove);
  await expect(addCard.getByRole("button")).toHaveText(["Reject", "Add memory"]);
  await expect(deleteCard.getByRole("button")).toHaveText(["Reject", "Delete memory"]);
  let unknownRequests = 0, checks = 0;
  page.on("request", req => {
    if (req.method() === "GET" && new URL(req.url()).pathname === decisionUrl(update).replace(`/${update.id}/decision`, "")) checks++;
  });
  await page.route(`**${decisionUrl(update)}`, route => { unknownRequests++; return route.abort("failed"); });
  const checkBefore = checks;
  await updateCard.getByRole("button", { name: "Confirm change" }).press("Enter");
  await expect(updateCard.getByRole("alert")).toHaveText("Could not confirm the decision. Checking the proposal status.");
  await expect.poll(() => checks).toBeGreaterThan(checkBefore);
  await expect(deleteCard.getByRole("alert")).toHaveCount(0);
  await expect(deleteCard.getByRole("button", { name: "Delete memory" })).toBeEnabled();
  await expect(updateCard.getByRole("button", { name: "Confirm change" })).toBeFocused();
  await expect(page.locator('.settings-toast[data-kind="success"]')).toHaveCount(0);
  await captureProposal(page, "unconfirmed-en", updateCard);
  expect(unknownRequests).toBe(1);
  expect(await (await request.get(`${memoryApi}/${update.before!.id}`)).json()).toEqual(update.before);

  const draft = page.locator("#chat-draft");
  for (const [proposal, switchSession] of [[remove, false], [create, true]] as const) {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(`**${decisionUrl(proposal)}`, async route => { await gate; await route.continue(); });
    const card = proposalCard(page, proposal);
    const reject = card.getByRole("button", { name: "Reject" });
    try {
      await reject.press("Enter");
      await expect(reject).toHaveAttribute("aria-busy", "true");
      if (switchSession) {
        await ensureSessions(page);
        await page.locator(`button[data-session-id="${otherId}"]`).click();
        await expect(page.locator("[data-memory-proposal]")).toHaveCount(0);
        // No focused chat element in the replacement session to mask an erroneous restoration.
        await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
      } else {
        await draft.focus();
        await expect(draft).toBeFocused();
      }
      const result = page.waitForResponse(response => new URL(response.url()).pathname === decisionUrl(proposal));
      release();
      expect((await result).status()).toBe(200);
      await expect(card).toHaveCount(0);
      if (switchSession) {
        await expect(draft).not.toBeFocused();
        await ensureSessions(page);
        await page.locator(`button[data-session-id="${sessionId}"]`).click();
        await expect(updateCard.getByRole("alert")).toBeVisible();
        await expect(card).toHaveCount(0);
      } else await expect(draft).toBeFocused();
    } finally { release(); }
  }
  expect(unknownRequests).toBe(1);
});

for (const en of [true, false])
  test(`session memory is scoped, read-only and keyboard accessible (${en ? "320px dock" : "360px"})`, async ({
    page,
    request,
  }) => {
    const api = "/api/projects/P-000000000001";
    const session = await (await request.post(api + "/sessions", { data: { name: "Main " + Date.now() } })).json();
    const other = await (await request.post(api + "/sessions", { data: { name: "Other Main" } })).json();
    await request.post("/__test/memory/setup", { data: { sessionId: session.id } });
    const path = api + "/sessions/" + session.id + "/memory";
    let requests = 0;
    page.on("request", (r) => {
      if (r.url().endsWith(path)) requests++;
    });
    if (!en) await page.setViewportSize({ width: 360, height: 740 });
    await page.addInitScript(
      ({ en, id }) => {
        if (en) localStorage.setItem("pidone.language", "en");
        localStorage.setItem(
          "pidone-ui:P-000000000001",
          JSON.stringify({
            version: 0,
            state: {
              sessionId: id,
              sidebarWidth: 320,
              splitWork: en ? "board" : null,
              standaloneChat: !en,
            },
          }),
        );
      },
      { en, id: session.id },
    );
    await page.goto("/projects/P-000000000001");
    const title = en ? "Session memory" : "会话记忆";
    const entry = page.getByRole("button", { name: title, exact: true });
    const dialog = page.getByRole("dialog", { name: title, exact: true });
    const editor = page.locator("#chat-draft");
    await editor.fill("保留我的草稿");
    await entry.focus();
    expect(requests).toBe(0);
    expect(await page.locator(".deck-head").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await entry.press("Enter");
    await expect(dialog.getByText(en ? "Index visible" : "索引可见", { exact: true })).toBeVisible();
    await expect(dialog).not.toContainText(en ? "Some older snapshots" : "部分历史快照");
    await expect(dialog.locator("summary").filter({ hasText: session.name })).toContainText(
      en ? "Loaded automatically" : "自动加载",
    );
    await expect(dialog.locator("summary").filter({ hasText: en ? "Read on demand" : "主动读取" })).toHaveCount(1);
    await dialog.locator("summary").filter({ hasText: session.name }).click();
    await expect(dialog.getByText("偏好历史正文")).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(entry).toBeFocused();
    await expect(editor).toHaveText("保留我的草稿");
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**" + path, async (route) => {
      await held;
      await route.continue().catch(() => {});
    });
    const pending = page.waitForRequest((r) => r.url().endsWith(path));
    await entry.click();
    await pending;
    await page.keyboard.press("Escape");
    await ensureSessions(page);
    await page.locator(`button[data-session-id="${other.id}"]`).click();
    release();
    await entry.click();
    await expect(dialog).toContainText(en ? "No automatic load records" : "没有自动加载记录");
    await expect(dialog).not.toContainText(session.name);
    await expect(dialog).not.toContainText("偏好历史正文");
  });

for (const target of ["Main", "Task"] as const) {
  test(`${target} preserves the open snapshot across a failed memory refresh and recovery`, async ({ page, request }) => {
    const main = target === "Main";
    const api = "/api/projects/P-000000000001";
    const session = await (await request.post(api + "/sessions", { data: { name: "Refresh test" } })).json();
    const { task } = await (await request.post("/__test/memory/setup", { data: { sessionId: session.id } })).json();
    const path = main ? api + "/sessions/" + session.id + "/memory" : api + "/tasks/" + task.id + "/memory?view=records";
    const data: MemoryRecords = await (await request.get(path)).json();
    const snapshot = data.records.find(row => row.source === "automatic");
    if (snapshot?.source !== "automatic") throw new Error("Missing automatic snapshot");
    snapshot.entry.content = "Reading position\n".repeat(60);
    let requests = 0;
    await page.route(url => url.pathname + url.search === path, route => {
      if (++requests === 2) return route.fulfill({ status: 500, body: "refresh failed" });
      return route.fulfill({ json: data });
    });
    if (main) {
      await page.setViewportSize({ width: 360, height: 740 });
      await page.addInitScript(id => {
        localStorage.setItem("pidone.language", "en");
        localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ version: 0, state: { sessionId: id, standaloneChat: true } }));
      }, session.id);
    }
    await page.goto("/projects/P-000000000001");
    const name = main ? "Session memory" : "运行详情";
    if (!main) {
      await page.locator(`.task-card[data-task-id="${task.id}"]`).click();
      await page.getByRole("tab", { name: "团队" }).click();
    }
    await page.getByRole("button", { name, exact: true }).click();
    const dialog = page.getByRole("dialog", { name, exact: true });
    if (!main) await dialog.getByRole("tab", { name: "使用的资料" }).click();
    const row = dialog.locator("details").filter({ hasText: "Reading position" });
    await row.locator("summary").click();
    const body = row.locator("pre");
    await expect(body).toBeVisible();
    const scroll = dialog.locator(".task-monitor-scroll");
    await scroll.evaluate((el, offset) => { el.scrollTop = offset; }, main ? 300 : 25);
    const start = await body.evaluate(el => el.getBoundingClientRect().top);
    const alert = dialog.getByRole("alert");
    await expect(alert).toBeVisible();
    expect(await body.isVisible()).toBe(true);
    await expect(alert).toContainText(main ? "Refresh failed" : "刷新失败");
    expect(await body.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(start, 0);
    const retry = alert.getByRole("button", { name: main ? "Retry" : "重试" });
    await expect(retry).toBeEnabled();
    // Main recovers on the next poll. Task exercises an explicit retry.
    if (!main) await retry.click();
    await expect(alert).toHaveCount(0);
    await expect(body).toBeVisible();
    expect(await body.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(start, 0);
    expect(requests).toBeGreaterThanOrEqual(3);
  });
}

test("a late memory request cannot cross projects with identical Main session IDs", async ({ page, request }) => {
  const session = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "Memory project A" } })).json();
  await request.post("/__test/memory/setup", { data: { sessionId: session.id } });
  const { paths } = await (await request.post("/__test/multi-project/repositories")).json();
  const { id } = await (await request.post("/api/projects", { data: { path: paths[0] } })).json();
  await request.post("/__test/multi-project/session", { data: { projectId: id, sessionId: session.id } });
  await page.addInitScript(({ id, sessionId }) => {
    for (const project of ["P-000000000001", id])
      localStorage.setItem("pidone-ui:" + project, JSON.stringify({ version: 0, state: { sessionId, standaloneChat: true } }));
  }, { id, sessionId: session.id });
  const path = "/api/projects/P-000000000001/sessions/" + session.id + "/memory";
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**" + path, async route => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response }).catch(() => {});
  });
  await page.goto("/projects/P-000000000001");
  const pending = page.waitForRequest(r => r.url().endsWith(path));
  const entry = page.getByRole("button", { name: "会话记忆", exact: true });
  await entry.click();
  await pending;
  await page.goto("/projects/" + id);
  release();
  await entry.click();
  const dialog = page.getByRole("dialog", { name: "会话记忆" });
  await expect(dialog).toContainText("没有自动加载记录");
  await expect(dialog).not.toContainText("偏好历史正文");
});
