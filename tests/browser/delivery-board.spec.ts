import { expect, test, type Page } from "@playwright/test";
import type { DeliverySummary, Message, Snapshot, Task } from "../../src/shared/contracts";

const project = "/projects/P-000000000001";
const api = `/api${project}`;

async function seed(page: Page, language: "en" | "zh-CN", sessionId: string, split = false) {
  await page.addInitScript(({ projectId, language, sessionId, split }) => {
    localStorage.setItem("pidone.language", language);
    localStorage.setItem(`pidone-ui:${projectId}`, JSON.stringify({
      version: 0,
      state: { sessionId, ...(split ? { splitWork: "board" } : {}) },
    }));
  }, { projectId: project.split("/").at(-1), language, sessionId, split });
}

const proposalCopy = {
  en: { open: "View proposal", option: "Require human review before merge", details: "Merge and verification details",
    create: "Create and run", back: "Back to chat", web: "Verification: pass tests, run the app, and check browser behavior.",
    modes: "Both options require passing checks and submitting evidence. Leave unchecked to merge automatically, or check to require your approval." },
  "zh-CN": { open: "查看提案", option: "合并前需要人工验收", details: "合并与核验说明", create: "创建并执行", back: "返回聊天",
    web: "核验要求：通过测试，实际运行应用并验证浏览器行为。", modes: "两种方式都要通过核验并提交证据。未勾选时自动合并；勾选后等你批准再合并。" },
} as const;

test("compact proposal footer fits both languages on desktop and 390px and explains Web verification on demand", async ({ browser, request }, info) => {
  const setup = await request.post("/__test/prototype-reader/setup");
  expect(setup.ok(), await setup.text()).toBeTruthy();
  const { session, pending } = await setup.json();
  try {
    for (const language of ["zh-CN", "en"] as const) for (const width of [1440, 390]) {
      const copy = proposalCopy[language];
      const context = await browser.newContext({ baseURL: new URL(setup.url()).origin,
        viewport: { width, height: 844 }, hasTouch: width === 390, ignoreHTTPSErrors: setup.url().startsWith("https:") });
      try {
        const page = await context.newPage();
        const submissions: string[] = [];
        page.on("request", req => {
          if (req.method() === "POST" && req.url().endsWith("/confirm")) submissions.push(req.url());
        });
        await seed(page, language, session.id);
        await page.goto(project);
        await page.getByRole("button", { name: "Chat", exact: true }).click();
        const entry = page.locator(`[data-proposal-id="${pending.proposalId}"]`).getByRole("button", { name: copy.open });
        await entry.click();
        const dialog = page.getByRole("dialog", { name: pending.title });
        await expect(dialog.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
        const footer = dialog.locator(".proposal-footer");
        const panel = footer.locator(".proposal-policy-details");
        const option = footer.getByRole("checkbox", { name: copy.option });
        const trigger = footer.getByRole("button", { name: copy.details, exact: true });
        const tooltip = trigger.locator(".proposal-policy-tooltip");
        for (const name of [copy.back, copy.create]) await expect(footer.getByRole("button", { name, exact: true })).toBeInViewport();
        await expect(footer.getByRole("button", { name: copy.create, exact: true })).toBeEnabled();
        await expect(option).not.toBeChecked();
        await expect(option).toHaveAccessibleDescription(copy.modes);
        await expect(footer.locator("p:visible")).toHaveCount(0);
        await expect(trigger).toHaveAttribute("aria-expanded", "false");
        await expect(panel).toBeHidden();
        const geometry = await footer.evaluate(node => {
          const rect = (selector: string) => node.querySelector(selector)!.getBoundingClientRect().toJSON();
          const dialog = node.closest("[role=dialog]")!;
          const controls = node.querySelectorAll("label span, button");
          return {
            footer: node.getBoundingClientRect().toJSON(), policy: rect(".proposal-policy-inline"),
            actions: rect(".proposal-action-buttons"), trigger: rect(".proposal-policy-info"),
            overflow: document.documentElement.scrollWidth > innerWidth || dialog.scrollWidth > dialog.clientWidth || node.scrollWidth > node.clientWidth,
            clipped: [...controls].some(el => el.scrollWidth > el.clientWidth + 1),
          };
        });
        expect(geometry.overflow).toBe(false);
        expect(geometry.clipped).toBe(false);
        expect(geometry.trigger.width).toBeGreaterThanOrEqual(32);
        expect(geometry.trigger.height).toBeGreaterThanOrEqual(32);
        expect(geometry.trigger.left).toBeGreaterThan(geometry.policy.left);
        expect(geometry.actions.right).toBeLessThan(geometry.footer.right);
        const wraps = geometry.actions.top >= geometry.policy.bottom;
        if (width === 1440) expect(wraps).toBe(false);
        if (!wraps) {
          expect(geometry.actions.left).toBeGreaterThanOrEqual(geometry.policy.right);
          expect(geometry.policy.top + geometry.policy.height / 2).toBeCloseTo(geometry.actions.top + geometry.actions.height / 2, 0);
        }
        await page.mouse.move(0, 0);
        await expect(tooltip).toBeHidden();
        await page.screenshot({ path: info.outputPath(`proposal-${language}-${width}-compact.png`) });
        if (width === 390) await trigger.tap();
        else {
          await trigger.hover();
          await expect(tooltip).toBeVisible();
          await trigger.click();
        }
        await expect(trigger).toHaveAttribute("aria-controls", (await panel.getAttribute("id"))!);
        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        await expect(panel.getByText(copy.modes, { exact: true })).toBeVisible();
        await expect(panel.getByText(copy.web, { exact: true })).toBeVisible();
        expect((await footer.boundingBox())!.height).toBe(geometry.footer.height);
        const detail = (await panel.boundingBox())!;
        const bounds = (await dialog.boundingBox())!;
        expect(detail.y + detail.height).toBeLessThan(geometry.footer.top);
        expect(detail.x).toBeGreaterThanOrEqual(bounds.x);
        expect(detail.x + detail.width).toBeLessThanOrEqual(bounds.x + bounds.width);
        await expect(option).not.toBeChecked();
        await page.screenshot({ path: info.outputPath(`proposal-${language}-${width}-details.png`) });
        await page.keyboard.press("Escape");
        await expect(dialog).toBeVisible();
        await expect(panel).toBeHidden();
        await expect(trigger).toBeFocused();
        await option.focus();
        await page.keyboard.press("Tab");
        await expect(trigger).toBeFocused();
        await expect(trigger).toHaveCSS("outline-width", "2px");
        await expect(tooltip).toBeVisible();
        await page.keyboard.press("Enter");
        await expect(panel).toBeVisible();
        await footer.getByRole("button", { name: copy.back, exact: true }).click();
        await expect(entry).toBeFocused();
        await entry.click();
        await expect(trigger).toHaveAttribute("aria-expanded", "false");
        expect(submissions).toEqual([]);
      } finally { await context.close(); }
    }
  } finally { await request.post("/__test/prototype-reader/cleanup"); }
});

test("review policy is keyboard-selectable, retained on real creation failure and saved on retry", async ({ page, request }) => {
  const setup = await request.post("/__test/prototype-reader/setup");
  expect(setup.ok(), await setup.text()).toBeTruthy();
  const { session, pending, history } = await setup.json();
  const proposalId = pending.proposalId as string;
  const confirmations: unknown[] = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().endsWith(`${api}/sessions/${session.id}/confirm`)) confirmations.push(req.postDataJSON());
  });
  const block = (blocked: boolean) => request.post("/__test/proposal/workspace-conflict", { data: { proposalId, blocked } });
  try {
    await seed(page, "en", session.id);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(project);
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    const proposalCard = (id: string) => page.locator(`[data-proposal-id="${id}"]`);
    const historyEntry = proposalCard(history.proposalId).getByRole("button", { name: "View proposal" });
    await historyEntry.click();
    const old = page.getByRole("dialog", { name: history.title });
    await expect(old.getByText("Past proposal · Read only")).toBeVisible();
    await expect(old.getByRole("checkbox", { name: "Require human review before merge" })).toHaveCount(0);
    await expect(old.getByRole("button", { name: "Create and run" })).toHaveCount(0);
    await expect(old.getByRole("button", { name: proposalCopy.en.details })).toHaveCount(0);
    // Wait for the Sheet's initial focus, not just the absence of policy controls.
    await expect(old.getByRole("button", { name: "Close details" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(old).toBeHidden();
    await expect(historyEntry).toBeFocused();

    const entry = proposalCard(proposalId).getByRole("button", { name: "View proposal" });
    await entry.focus();
    await expect(entry).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: pending.title });
    const option = dialog.getByRole("checkbox", { name: "Require human review before merge" });
    const create = dialog.getByRole("button", { name: "Create and run", exact: true });
    const label = dialog.getByText(proposalCopy.en.option, { exact: true });
    const details = dialog.getByRole("button", { name: proposalCopy.en.details });
    await expect(option).not.toBeChecked();
    await label.click();
    await expect(option).toBeChecked();
    await label.click();
    await expect(option).not.toBeChecked();
    await option.focus();
    await page.keyboard.press("Space");
    await expect(option).toBeChecked();
    await expect(option).toHaveCSS("outline-width", "2px");
    await page.keyboard.press("Space");
    await expect(option).not.toBeChecked();
    await page.keyboard.press("Space");
    await expect(option).toBeChecked();

    await dialog.getByRole("button", { name: "Show file directory" }).click();
    await dialog.locator(".proposal-prototype-button").first().click();
    await expect(dialog.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
    await details.click();
    await expect(details).toHaveAttribute("aria-expanded", "true");
    await dialog.frameLocator(".prototype-render iframe").getByRole("button", { name: "切换阅读状态" }).press("Escape");
    await expect(details).toBeFocused();
    await expect(details).toHaveAttribute("aria-expanded", "false");
    await expect(dialog.locator(".prototype-render")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog.locator(".prototype-render")).toHaveCount(0);
    await expect(option).toBeChecked();
    expect(confirmations).toEqual([]);

    expect((await block(true)).ok()).toBeTruthy();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(`**${api}/sessions/${session.id}/confirm`, async route => {
      await gate;
      await route.continue(); // The conflict response still comes from the real server.
    }, { times: 1 });
    const failed = page.waitForResponse(res => res.url().endsWith(`${api}/sessions/${session.id}/confirm`));
    try {
      await create.click();
      await expect(option).toBeDisabled();
      await label.click({ force: true, timeout: 5_000 });
      await expect(option).toBeChecked();
      // Returning to Chat and reopening must not clear the in-flight lock.
      await dialog.getByRole("button", { name: "Back to chat" }).click();
      await entry.click();
      await expect(option).toBeDisabled();
      const preparing = dialog.getByRole("button", { name: "Preparing task…" });
      await expect(preparing).toBeDisabled();
      await preparing.click({ force: true });
      expect(confirmations).toHaveLength(1);
    } finally { release(); }
    const failure = await failed;
    expect(failure.status()).toBe(409);
    expect((await failure.json()).code).toBe("WORKTREE_PATH");
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(option).toBeChecked();
    await expect(create).toBeEnabled();
    expect((await block(false)).ok()).toBeTruthy();
    const retried = page.waitForResponse(res => res.url().endsWith(`${api}/sessions/${session.id}/confirm`));
    await create.click();
    const saved = await retried;
    expect(saved.ok(), await saved.text()).toBeTruthy();
    await expect(dialog).toBeHidden();
    expect(confirmations[0]).toMatchObject({ proposalId, action: "confirm", approval: "human", team: {
      taskLead: { model: { source: "legacy" }, skillIds: expect.any(Array) },
      worker: { model: { source: "legacy" }, skillIds: expect.any(Array) },
    } });
    expect(confirmations).toEqual(Array(2).fill(confirmations[0]));
    const snapshot: Snapshot = await (await request.get(`${api}/snapshot`)).json();
    expect(snapshot.tasks.find(task => task.originMainSessionId === session.id)?.deliveryPolicy)
      .toEqual({ approval: "human", evidenceRequired: true });
  } finally {
    await block(false);
    // Confirmation also notifies Main asynchronously. Let that turn settle
    // before removing the fixture session it writes to.
    const snapshot = await (await request.get(`${api}/snapshot`)).json() as Snapshot;
    const created = snapshot.tasks.find(task => task.originMainSessionId === session.id);
    if (created) {
      await expect.poll(async () => {
        const snapshot: Snapshot = await (await request.get(`${api}/snapshot`)).json();
        return snapshot.busySessionIds.includes(session.id);
      }).toBe(false);
      expect((await request.post(`${api}/tasks/${created.id}/delete`, { data: {} })).ok()).toBeTruthy();
    }
    await request.post("/__test/prototype-reader/cleanup");
  }
});

test("a replacement proposal resets selection and shows its non-application requirements; goal changes keep their existing controls", async ({ page, request }) => {
  const setup = await request.post("/__test/prototype-reader/setup");
  expect(setup.ok(), await setup.text()).toBeTruthy();
  const { session, pending, task } = await setup.json();
  const pendingPath = `${api}/sessions/${session.id}/messages`;
  const messages: Message[] = await (await request.get(pendingPath)).json();
  const source = messages.find(message => message.role === "assistant" && message.proposal?.id === pending.proposalId)!;
  const replacement: Message = { ...source, id: "msg-ed0101", proposal: {
    ...source.proposal!, id: "P-ed0101", title: "新提案", verification: "non_application",
  } };
  const change: Message = { ...source, id: "msg-ed0102", proposal: {
    ...source.proposal!, review: undefined, id: "P-ed0102", title: "目标修改", taskId: task.id, verification: "non_application",
  } };
  let replaced = false;
  try {
    await page.route(`**${pendingPath}`, async route => {
      await route.fulfill({ json: replaced ? [...messages, replacement, change] : messages });
    });
    const originalConfirm = `${api}/sessions/${session.id}/confirm`;
    await page.route(`**${originalConfirm}`, async route => {
      replaced = true;
      await route.fulfill({ status: 409, json: { code: "PROPOSAL_CHANGED", error: "提案已经更新" } });
    });
    await page.route(`**${api}/snapshot`, async route => {
      const response = await request.get(`${api}/snapshot`);
      const snapshot: Snapshot = await response.json();
      await route.fulfill({ json: replaced ? { ...snapshot, pendingMainActionIds: [replacement.id, change.id] } : snapshot });
    });
    await seed(page, "zh-CN", session.id);
    await page.goto(project);
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    await page.locator(`[data-proposal-id="${pending.proposalId}"]`).getByRole("button", { name: "查看提案" }).click();
    const original = page.getByRole("dialog", { name: pending.title });
    await original.getByRole("checkbox", { name: "合并前需要人工验收" }).check();
    await original.getByRole("button", { name: "创建并执行" }).click();
    await expect(original.getByText("历史提案 · 仅供回看")).toBeVisible();
    await expect(original.getByRole("checkbox", { name: "合并前需要人工验收" })).toHaveCount(0);
    await expect(original.getByRole("button", { name: proposalCopy["zh-CN"].details })).toHaveCount(0);
    await expect(original.locator(".ep-summary")).toHaveCount(0);
    await page.keyboard.press("Escape");
    const goal = page.locator(`[data-proposal-id="${change.proposal!.id}"]`);
    await expect(goal.getByText("核验要求：检查已确认的文件、报告或命令成果。")).toBeVisible();
    await expect(goal.getByRole("checkbox")).toHaveCount(0);
    await expect(goal.getByRole("button", { name: proposalCopy["zh-CN"].details })).toHaveCount(0);
    await page.locator(`[data-proposal-id="${replacement.proposal!.id}"]`).getByRole("button", { name: "查看提案" }).click();
    const revised = page.getByRole("dialog", { name: replacement.proposal!.title });
    await expect(revised.getByRole("checkbox", { name: "合并前需要人工验收" })).not.toBeChecked();
    await revised.getByRole("button", { name: proposalCopy["zh-CN"].details }).click();
    await expect(revised.getByText("核验要求：检查已确认的文件、报告或命令成果。")).toBeVisible();
    await expect(revised.getByText(proposalCopy["zh-CN"].web)).toHaveCount(0);
    const attempt = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith(originalConfirm));
    await revised.getByRole("button", { name: "创建并执行" }).click();
    expect((await attempt).postDataJSON()).toMatchObject({ proposalId: replacement.proposal!.id, action: "confirm", approval: "auto", team: {
      taskLead: { model: { source: "legacy" }, skillIds: expect.any(Array) },
      worker: { model: { source: "legacy" }, skillIds: expect.any(Array) },
    } });
  } finally {
    await request.post("/__test/prototype-reader/cleanup");
  }
});

// Use the real workbench and server fixture with a controlled Snapshot response
// for the new delivery facts. This exercises rendering, not Runtime transitions.
test("four equal columns render real DTO fields and horizontal overflow stays on the board", async ({ page, request }, info) => {
  const setup = await request.post("/__test/elapsed/setup");
  expect(setup.ok(), await setup.text()).toBeTruthy();
  const ids = await setup.json();
  let status: Task["status"] = "pending_review";
  let summary: DeliverySummary = {
    revision: 3, summary: "已核对导出的 3 条记录。", evidenceCount: 2,
    submittedAt: "2026-01-01T12:15:00.000Z", phase: "pending_review",
  };
  try {
    await page.route(`**${api}/snapshot`, async route => {
      const snapshot: Snapshot = await (await request.get(`${api}/snapshot`)).json();
      await route.fulfill({ json: { ...snapshot, tasks: snapshot.tasks.map(task => task.id === ids.timed ? {
        ...task, status, implementationStarted: true, deliverySummary: summary, tags: ["汇总"],
        elapsed: { state: "recorded", revision: 10, accumulatedMs: 12_000, runningSince: null },
      } : task) } });
    });
    await seed(page, "zh-CN", ids.session, true);
    await page.goto(project);
    const board = page.getByRole("region", { name: "任务看板", exact: true });
    const columns = board.locator(":scope > section");
    await expect(columns).toHaveCount(4);
    expect(await columns.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label"))))
      .toEqual(["待开始", "进行中", "待审核", "已完成"]);
    const card = `.task-card[data-task-id="${ids.timed}"]`;
    const target = board.locator(card);
    const review = board.getByRole("region", { name: "待审核" });
    await expect(review.locator(card)).toBeVisible();
    await expect(target.getByText(summary.summary)).toBeVisible();
    await expect(target.getByText("2 份证据")).toBeVisible();
    await expect(target.locator("time")).toHaveAttribute("datetime", summary.submittedAt);
    const elapsed = target.locator("[data-elapsed-seconds]");
    await expect(elapsed).toHaveAttribute("data-elapsed-seconds", "12");
    await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await board.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => board.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
    const layout = await board.evaluate(node => ({
      boardCanScroll: node.scrollWidth > node.clientWidth,
      pageOverflow: document.documentElement.scrollWidth > innerWidth,
      widths: Array.from(node.children, item => item.getBoundingClientRect().width),
    }));
    expect(layout.boardCanScroll).toBe(true);
    expect(layout.pageOverflow).toBe(false);
    expect(new Set(layout.widths).size).toBe(1);
    await target.scrollIntoViewIfNeeded();
    await expect(elapsed).toHaveAttribute("data-elapsed-seconds", "12");
    await page.screenshot({ path: info.outputPath("board-zh-390.png") });
    const openCard = target.locator(".card-open");
    await openCard.focus();
    await page.keyboard.press("Enter");
    const details = page.getByRole("dialog", { name: "Task 详情" });
    await expect(details.locator("[data-initial-tab=review]")).toHaveAttribute("data-initial-review-revision", "3");
    const header = details.locator(".drawer-heading");
    await expect(header.locator(".task-header-chat")).toHaveAttribute("aria-expanded", "false");
    await expect(details.locator("[data-task-review-chat]")).toBeHidden();
    expect((await details.boundingBox())?.width).toBe(390);
    const actions = header.locator(".task-header-chat, .task-delete-trigger, .sheet-close");
    await expect(actions).toHaveCount(3);
    const titleBox = (await header.locator("h2").boundingBox())!;
    for (const action of await actions.all()) {
      const box = (await action.boundingBox())!;
      expect(Math.abs(titleBox.y + titleBox.height / 2 - box.y - box.height / 2)).toBeLessThanOrEqual(2);
    }
    await page.keyboard.press("Escape");
    await expect(openCard).toBeFocused();

    await target.locator("button[data-tag='汇总']").click();
    await expect(target.locator("button[data-tag='汇总']")).toHaveAttribute("aria-pressed", "true");
    await expect(board.locator(".task-card")).toHaveCount(1);
    await target.locator("button[data-tag='汇总']").click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("searchbox", { name: "搜索任务" }).fill("汇总");
    await expect(board.locator(".task-card")).toHaveCount(1);
    await page.screenshot({ path: info.outputPath("board-zh-docked.png") });

    summary = { ...summary, evidenceCount: 4 };
    await page.reload();
    await expect(target.getByText("4 份证据")).toBeVisible();
    for (const [next, phase, column] of [
      ["running", "changes_requested", "进行中"], ["running", "applying", "进行中"],
      ["failed", "blocked", "进行中"], ["completed", "completed", "已完成"],
    ] as const) {
      status = next;
      summary = { ...summary, phase };
      await page.reload();
      await expect(board.getByRole("region", { name: column, exact: true }).locator(card)).toBeVisible();
    }
  } finally {
    await request.post("/__test/elapsed/cleanup");
  }
});
