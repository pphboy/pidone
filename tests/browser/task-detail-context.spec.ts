import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Snapshot } from "../../src/shared/contracts";

const project = "/projects/P-000000000001";
const tags = ["设计验证", "Accessibility and keyboard", "LongTagWithoutBreaks".repeat(5), "布局", "Review"];
const phase = "Compact header fixture phase";
const pauseReason = "Review and Team must preserve this pause reason.";
const copy = {
  "zh-CN": {
    board: "任务看板", evolution: "任务演进", detail: "Task 详情",
    goal: "查看全文", task: "任务", team: "团队", review: "验收", run: "运行详情", usage: "Token 用量",
    closeRun: "关闭运行详情", close: "关闭详情", filter: "筛选执行成员",
    log: "Task 执行日志", reader: "日志详情", next: "下一条日志", back: "返回团队日志",
    chat: "与 TaskLead 对话", missing: "暂时找不到原 TaskLead 对话。你仍可查看成果。", trash: "删除任务，移入回收站", unrecorded: "未记录",
  },
  en: {
    board: "Task board", evolution: "Task evolution", detail: "Task details",
    goal: "View full goal", task: "Task", team: "Team", review: "Review", run: "Run details", usage: "Token usage",
    closeRun: "Close run details", close: "Close details", filter: "Filter execution members",
    log: "Task execution log", reader: "Log details", next: "Next log", back: "Back to team log",
    chat: "Chat with TaskLead", missing: "The original TaskLead conversation is unavailable. You can still review the evidence.", trash: "Move task to trash", unrecorded: "Not recorded",
  },
} as const;

type Language = keyof typeof copy;
async function expectReachable(control: Locator) {
  await expect(control).toBeVisible();
  await expect.poll(() => control.evaluate((node) => {
    const { left, right, top, bottom } = node.getBoundingClientRect();
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight && node.contains(hit);
  })).toBe(true);
}

async function expectNoHorizontalOverflow(page: Page, detail: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await detail.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
}

for (const { width, height, boardLanguage } of [
  { width: 1440, height: 900, boardLanguage: "zh-CN" },
  { width: 360, height: 780, boardLanguage: "en" },
  { width: 390, height: 844, boardLanguage: "zh-CN" },
] as const) {
  test(`board and evolution keep one task detail context at ${width}px`, async ({ page, request }, info) => {
    const setup = await request.post("/__test/change/setup");
    expect(setup.ok()).toBe(true);
    const { worktree, archive } = await setup.json();
    const id = worktree.task.id as string;
    const archiveId = archive.task.id as string;
    const actor = `${id}-W-0`;
    const actorName = "Developer 1";
    const logLabel = "Reader command for the selected member";
    const otherLabel = "Outside the member filter";
    const title = "任务详情入口：保留管理操作并返回原阅读位置 · " + "ContextPreservation".repeat(8);
    try {
      for (const [path, data] of [
        ["members", { count: 2 }],
        ["logs", { count: 3, label: logLabel, actorIndex: 0 }],
        ["logs", { count: 1, label: otherLabel, actorIndex: 1 }],
      ] as const) {
        expect((await request.post(`/__test/live/${id}/${path}`, { data })).ok()).toBe(true);
      }
      // Reuse the Change/attachment and public log fixtures with a deliberately
      // long heading and a recorded duration. The archive keeps its original data.
      await page.route(`**/api/projects/P-000000000001/tasks/${id}`, async route => {
        const response = await route.fetch();
        await route.fulfill({ response, json: {
          ...await response.json(), title, tags, phase, pauseReason,
          elapsed: { state: "recorded", revision: 1, accumulatedMs: 10_023_000, runningSince: null },
        } });
      });
      await page.setViewportSize({ width, height });

      const enter = async (language: Language, entry: "board" | "evolution") => {
        await page.goto(project);
        await page.evaluate(value => localStorage.setItem("pidone.language", value), language);
        await page.reload();
        await expect(page.locator("html")).toHaveAttribute("lang", language);
        await page.getByRole("button", { name: copy[language][entry], exact: true }).click();
        const card = page.locator(`${entry === "board" ? ".task-card" : ".tree-task"}[data-task-id="${id}"]`);
        const opener = entry === "board" ? card.locator(".card-open") : card;
        await opener.click();
        const text = copy[language];
        const detail = page.getByRole("dialog", { name: text.detail });
        await expect(detail.getByRole("heading", { name: title })).toBeVisible();
        const run = detail.getByRole("button", { name: text.run, exact: true });
        const timing = detail.locator(".drawer-meta .task-detail-timing");
        const duration = timing.locator('[data-role="task-elapsed"]');
        await expect(duration).toHaveAttribute("data-elapsed-state", "recorded");
        await expect(timing.getByRole("button", { name: text.run, exact: true })).toHaveCount(1);
        await expect(run).toHaveCount(1);
        const tabs = detail.getByRole("tablist").getByRole("tab");
        await expect(tabs).toHaveText([text.task, text.team, text.review]);
        await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
        await expectReachable(tabs.nth(2));
        const readout = (await duration.boundingBox())!;
        const trigger = (await run.boundingBox())!;
        expect(readout.x + readout.width).toBeLessThanOrEqual(trigger.x);
        for (const name of [text.run, text.chat, text.trash, text.close]) {
          await expectReachable(detail.getByRole("button", { name, exact: true }));
        }
        const geometry = () => detail.evaluate(node => {
          const box = (element: Element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return [x, y, width, height];
          };
          return {
            drawer: box(node),
            header: [...node.querySelectorAll(".drawer-heading h2, .drawer-heading button, .task-detail-tabs button")].map(box),
            bodyY: node.querySelector(".task-details-panels")!.getBoundingClientRect().y,
          };
        });
        const compact = await geometry();
        expect(compact.drawer[2]).toBe(Math.min(520, width));
        for (const target of [2, 1, 0]) {
          await tabs.nth(target).click();
          expect(await geometry()).toEqual(compact);
          await expect(detail.locator(".identity-row code")).toHaveText(id);
          await expect(detail.locator(".detail-tags [data-tag]")).toHaveText(tags);
          await expect(detail.locator(".task-detail-phase")).toHaveText(phase);
          await expect(detail.locator(".pause-reason")).toHaveText(pauseReason);
          await expectNoHorizontalOverflow(page, detail);
          if (target === 2) {
            await expect(detail.locator(".dr-placeholder")).toBeVisible();
            await expect(detail.locator(".dr-toolbar")).toHaveCount(0);
            await expect(detail.locator(".dr-decision")).toHaveCSS("height", "0px");
          }
        }
        return { card: opener, detail, run, text };
      };

      const board = await enter(boardLanguage, "board");
      const materials = board.detail.locator(".task-materials");
      await expect(materials.getByRole("button")).toHaveCount(2);
      await expect(materials.getByRole("button", { name: /OpenSpec Change/ })).toBeVisible();
      await expect(materials.getByText("v1", { exact: true })).toBeVisible();
      await expectReachable(board.detail.getByRole("button", { name: board.text.goal }));
      await page.screenshot({ path: info.outputPath(`board-${boardLanguage}-${width}.png`), animations: "disabled" });
      await board.detail.getByRole("button", { name: board.text.close }).click();
      await expect(board.card).toBeFocused();

      const evolutionLanguage = boardLanguage === "en" ? "zh-CN" : "en";
      const evolution = await enter(evolutionLanguage, "evolution");
      const { detail, run, text } = evolution;
      await detail.getByRole("tab", { name: text.team, exact: true }).click();
      const filter = detail.getByRole("combobox", { name: text.filter });
      await filter.selectOption(actor);
      const latest = detail.getByRole("log", { name: text.log }).getByRole("button", { name: new RegExp(`${logLabel}-2`) });
      await latest.press("Enter");
      const reader = detail.getByRole("region", { name: text.reader });
      await expect(reader.locator(".task-team-reader-header")).toContainText(actorName);
      expect((await detail.boundingBox())?.width).toBe(Math.min(1120, width));
      await detail.getByRole("tab", { name: text.review, exact: true }).click();
      expect((await detail.boundingBox())?.width).toBe(Math.min(520, width));
      await detail.getByRole("tab", { name: text.team, exact: true }).click();
      await expect(reader).toBeVisible();
      expect((await detail.boundingBox())?.width).toBe(Math.min(1120, width));
      await expect(reader.getByRole("button", { name: text.next })).toBeDisabled();
      await expect(reader).not.toContainText(otherLabel);
      await expect(detail.locator(".task-team-log-heading").getByRole("button", { name: text.run, includeHidden: true })).toHaveCount(0);
      await run.click();
      const modal = page.getByRole("dialog", { name: text.run });
      await expect(modal.getByRole("tab", { name: text.usage })).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Escape");
      await expect(modal).toHaveCount(0);
      await expect(run).toBeFocused();
      await expect(reader).toBeVisible();
      await expect(reader.locator(".task-team-reader-document")).toContainText(`${logLabel}-2`);
      await expect(detail.getByRole("tab", { name: text.team, exact: true })).toHaveAttribute("aria-selected", "true");
      await expectNoHorizontalOverflow(page, detail);
      await page.screenshot({ path: info.outputPath(`evolution-${evolutionLanguage}-${width}.png`), animations: "disabled" });
      await page.keyboard.press("Escape");
      await expect(reader).toHaveCount(0);
      expect((await detail.boundingBox())?.width).toBe(Math.min(520, width));
      await expect(filter).toHaveValue(actor);
      await expect(latest).toBeFocused();
      await detail.getByRole("button", { name: text.close }).click();
      await expect(evolution.card).toBeFocused();

      // The archive has no timing record. Hide its session in the initial
      // snapshot to also represent a legacy task with a missing conversation.
      await page.route(`**/api${project}/snapshot`, async route => {
        const response = await route.fetch();
        const snapshot = await response.json() as Snapshot;
        await route.fulfill({ response, json: { ...snapshot, sessions: snapshot.sessions.filter(row => row.taskId !== archiveId) } });
      });
      await page.reload();
      await page.getByRole("button", { name: text.board, exact: true }).click();
      await page.locator(`.task-card[data-task-id="${archiveId}"]`).click();
      await expect(detail.locator(".task-materials").getByRole("button")).toHaveCount(1);
      await expect(detail.locator("[data-elapsed-value]")).toHaveText(text.unrecorded);
      const sessionPosts: string[] = [];
      page.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/sessions")) sessionPosts.push(req.url()); });
      await detail.getByRole("tab", { name: text.review, exact: true }).click();
      const chat = detail.getByRole("button", { name: text.chat, exact: true });
      await expect(chat).toHaveAttribute("aria-expanded", "false");
      await chat.click();
      await expect(detail.getByText(text.missing, { exact: true })).toBeVisible();
      await expect(detail.getByRole("textbox")).toHaveCount(0);
      expect(sessionPosts).toEqual([]);
      expect((await detail.boundingBox())?.width).toBe(Math.min(520, width));
      await page.keyboard.press("Escape");
      await expect(chat).toBeFocused();
      await expect(detail.locator("[data-task-review-chat]")).toBeHidden();
      await expectReachable(run);
      await run.click();
      await expect(modal.getByRole("tab", { name: text.usage })).toHaveAttribute("aria-selected", "true");
      await modal.getByRole("button", { name: text.closeRun }).click();
      await expect(run).toBeFocused();
    } finally {
      await request.post("/__test/change/cleanup");
    }
  });
}
