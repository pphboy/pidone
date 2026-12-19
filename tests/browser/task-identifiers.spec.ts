import { expect, test, type Locator } from "@playwright/test";
import type { Task } from "../../src/shared/contracts";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const project = "/projects/P-000000000001";

async function expectCompactCard(card: Locator, task: Task) {
  await expect(card.locator(".card-open")).toHaveText(task.title);
  await expect(card.locator(".card-identity")).toHaveCount(0);
  await expect(card.locator(".task-tags [data-tag]")).toHaveText(task.tags ?? []);
  const aboveStatus = task.tags?.length ? ".task-tags" : ".card-heading";
  const meta = card.locator(`:scope > ${aboveStatus} + .card-meta`);
  await expect(meta.locator(".badge")).toBeVisible();
  await expect(meta.locator("[data-elapsed-seconds]")).toHaveAttribute("data-elapsed-seconds", "12");
  const gap = await meta.evaluate(node => node.getBoundingClientRect().top - node.previousElementSibling!.getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(8);
  const copy = card.locator(".identity-copy-button");
  await expect(copy).toHaveText("");
  await expect(copy.locator("svg")).toBeVisible();
  // Raw log text may legitimately cite the original ID. Ensure no other part
  // of the card displays an identifier, including the previous legacy prefix.
  const ordinaryText = await card.evaluate(node => {
    const content = node.cloneNode(true) as HTMLElement;
    content.querySelector(".card-log-line")?.remove();
    return content.textContent;
  });
  expect(ordinaryText).not.toContain(task.id.slice(-6));
  expect(ordinaryText).not.toContain(task.id.slice(0, 10));
}

for (const locale of ["zh-CN", "en-US"]) for (const width of [1440, 360, 390]) {
  test.describe(`${locale} ${width}`, () => {
    test.use({ locale, permissions: ["clipboard-read", "clipboard-write"], hasTouch: true });
    test("copies actual identifiers independently and preserves navigation", async ({ page, request }, info) => {
      const response = await request.post("/__test/task-identifiers/setup");
      expect(response.ok(), await response.text()).toBeTruthy();
      const { semantic, legacy, compact, tasks } = await response.json() as { semantic: Task; legacy: Task; compact: Task; tasks: Task[] };
      expect(compact.id).toBe("T-hide-change-name-align-icons-398e9a");
      await page.setViewportSize({ width, height: 800 });
      await page.goto(project);
      const boardUrl = page.url();
      const zh = locale === "zh-CN";
      const board = page.getByRole("region", { name: zh ? "任务看板" : "Task board", exact: true });
      const search = page.getByRole("searchbox", { name: zh ? "搜索任务" : "Search tasks" });
      const copyName = zh ? "复制 Task ID" : "Copy task ID";
      const cardSelector = (task: Task) => `.task-card[data-task-id="${task.id}"]`;
      const cardFor = (task: Task) => board.locator(cardSelector(task));
      const detail = page.getByRole("dialog", { name: zh ? "Task 详情" : "Task details" });
      const card = cardFor(semantic);
      const legacyCard = cardFor(legacy);
      const columns = zh ? ["待开始", "进行中", "待审核", "已完成"] : ["Queued", "In progress", "In review", "Completed"];
      const badges = zh ? ["待开始", "已暂停", "待审核", "已完成"] : ["Not started", "Paused", "In review", "Completed"];
      const statuses = ["queued", "paused", "pending_review", "completed"];
      expect(new Set(tasks.map(task => task.id)).size).toBe(9);
      // Other specs may use the same board in a multi-file run. The four
      // columns must contain these nine fixture cards, wherever that run starts.
      await expect(board.locator(tasks.map(cardSelector).join(","))).toHaveCount(9);
      for (const [index, status] of statuses.entries()) {
        const columnTasks = tasks.filter(task => task.status === status);
        expect(columnTasks.map(task => /^T-[a-f0-9]+$/.test(task.id))).toEqual(status === "queued" ? [false, true, false] : [false, true]);
        const column = board.getByRole("region", { name: columns[index], exact: true });
        for (const task of columnTasks) {
          await expect(column.locator(cardSelector(task))).toBeVisible();
          const target = cardFor(task);
          await target.scrollIntoViewIfNeeded();
          await expect(target).toBeInViewport({ ratio: 0.75 });
          await expectCompactCard(target, task);
          await expect(target.locator(".badge")).toHaveText(badges[index]!);
          if (status === "pending_review") {
            await expect(target.locator(".card-review-summary")).toHaveText(task.deliverySummary!.summary);
            await expect(target.getByText(zh ? "0 份证据" : "Evidence items: 0")).toBeVisible();
            await expect(target.locator("time")).toHaveAttribute("datetime", task.deliverySummary!.submittedAt);
            await expect(target.getByTestId("card-log")).toHaveCount(0);
          } else {
            await expect(target.locator(".card-phase")).toHaveText(task.phase);
            await expect(target.locator(".card-log-text")).toHaveText(`保留原始日志：已核对完整标题、标签和执行记录${status === "paused" ? `（引用 ${task.id}）` : "。"}`);
            await expect(target.locator(".card-log-text")).toHaveCSS("white-space", "nowrap");
            await expect(target.locator(".avatar-stack [title]")).toHaveAttribute("title", /看板核对 · fixture\/model/);
            await expect(target.locator(".todo-count")).toHaveText("0 / 1");
          }
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect(await card.locator(".card-open").evaluate(el => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeGreaterThan(1.5);
      await expect(page.locator(".task-search input")).toHaveValue("");
      await board.evaluate(node => { node.scrollLeft = 0; });
      await card.scrollIntoViewIfNeeded();
      await expect(card).toBeInViewport({ ratio: 0.75 });
      const boardScreenshot = `task-board-${locale}-${width}.png`;
      if (process.env.PIDONE_DELIVERY_OUTPUT_DIR) await mkdir(process.env.PIDONE_DELIVERY_OUTPUT_DIR, { recursive: true });
      await page.screenshot({ path: process.env.PIDONE_DELIVERY_OUTPUT_DIR ? join(process.env.PIDONE_DELIVERY_OUTPUT_DIR, boardScreenshot) : info.outputPath(boardScreenshot), animations: "disabled" });

      const searchToggle = page.getByRole("button", { name: zh ? "展开任务搜索" : "Open task search" });
      if (width < 520) {
        await expect(search).toBeHidden();
        await searchToggle.click();
      }
      await expect(search).toBeVisible();
      const roomyTargets = await page.evaluate(() => matchMedia("(max-width: 430px), (pointer: coarse)").matches);
      const expectedSize = roomyTargets ? 40 : 32;
      for (const task of [semantic, legacy, compact]) {
        const target = cardFor(task);
        await search.fill(task.id.slice(task === compact ? -6 : -8));
        await expect(board.locator(".task-card")).toHaveCount(1);
        await expectCompactCard(target, task);
        const copyCard = target.getByRole("button", { name: copyName, exact: true });
        const copyBox = (await copyCard.boundingBox())!;
        expect(copyBox.width).toBeGreaterThanOrEqual(expectedSize);
        expect(copyBox.height).toBeGreaterThanOrEqual(expectedSize);
        const titleBox = (await target.locator(".card-open").boundingBox())!;
        expect(copyBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width);
        await page.evaluate(() => navigator.clipboard.writeText("before board copy"));
        if (task === semantic) {
          await copyCard.hover();
          await expect(target.locator(".identity-tip")).toHaveText(copyName);
          await expect(target.locator(".identity-tip")).toBeVisible();
          await page.mouse.move(0, 0);
          await target.locator(".card-open").focus();
          await page.keyboard.press("Tab");
          await expect(copyCard).toBeFocused();
          await expect(copyCard).toHaveCSS("outline-width", "2px");
          await expect(copyCard).toHaveCSS("outline-style", "solid");
          await expect(target.locator(".identity-tip")).toBeVisible();
          await page.keyboard.press("Enter");
        } else if (width < 520) await copyCard.tap();
        else await copyCard.click();
        await expect(target.locator('[role="status"]')).toContainText(zh ? "已复制" : "copied");
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(task.id);
        await expect(page.getByRole("dialog")).toHaveCount(0);
        expect(page.url()).toBe(boardUrl);
      }
      await cardFor(compact).locator(".card-open").click();
      await expect(detail.locator(".identity-row")).toHaveCount(1);
      await expect(detail.locator(".identity-row code")).toHaveText([compact.id]);
      await expect(detail.getByRole("button", { name: /复制 Change Name|Copy Change Name/i })).toHaveCount(0);
      const copyCompactDetail = detail.getByRole("button", { name: copyName, exact: true });
      await expect(copyCompactDetail).toHaveText("");
      await expect(copyCompactDetail.locator("svg")).toBeVisible();
      await page.evaluate(() => navigator.clipboard.writeText("before compact detail copy"));
      await copyCompactDetail.tap();
      const copyFeedback = detail.locator('.identity-row [role="status"]');
      await expect(copyFeedback).toContainText(zh ? "已复制" : "copied");
      await expect(copyFeedback).toBeInViewport({ ratio: 0.99 });
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(compact.id);
      await page.keyboard.press("Escape");
      await expect(detail).toBeHidden();
      await search.fill(legacy.id.slice(-8));
      await legacyCard.locator(".card-open").press("Enter");
      await expect(detail.locator(".identity-row code")).toHaveText([legacy.id]);
      await page.keyboard.press("Escape");
      await expect(detail).toBeHidden();
      await search.fill("");
      for (const task of tasks.filter(task => task.status === "pending_review")) {
        await cardFor(task).locator(".card-open").click();
        await expect(detail.locator("[data-initial-tab=review]")).toHaveAttribute("data-initial-review-revision", String(task.deliverySummary!.revision));
        await expect(detail.locator(".dialog-heading h2")).toHaveText(task.title);
        await expect(detail.getByText(task.deliverySummary!.summary, { exact: true })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(detail).toBeHidden();
      }
      await card.locator(".card-open").click();
      await expect(detail.locator(".identity-row code")).toHaveText([semantic.id]);
      await expect(detail.getByRole("button", { name: /复制 Change Name|Copy Change Name/i })).toHaveCount(0);
      await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
      await page.mouse.move(0, 0);
      const heading = detail.locator(".dialog-heading h2");
      const actions = detail.locator(".drawer-heading").locator(".task-header-chat, .task-delete-trigger, .sheet-close");
      await expect(actions).toHaveCount(3);
      const geometry = await actions.evaluateAll(nodes => nodes.map(node => {
        const rect = node.getBoundingClientRect();
        const svg = node.querySelector("svg")!.getBoundingClientRect();
        const style = getComputedStyle(node);
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, svg: svg.width, color: style.color, background: style.backgroundColor, border: style.borderWidth, radius: style.borderRadius };
      }));
      for (const action of geometry) {
        expect(action.width).toBe(expectedSize);
        expect(action.height).toBe(expectedSize);
        expect(action.svg).toBe(roomyTargets ? 17 : 16);
        expect(action.color).toBe(geometry[0]!.color);
        expect(action.background).toBe("rgba(0, 0, 0, 0)");
        expect(action.border).toBe("0px");
      }
      for (let i = 1; i < geometry.length; i++) {
        expect(geometry[i]!.x - geometry[i - 1]!.x - expectedSize).toBe(roomyTargets ? 2 : 4);
        expect(geometry[i]!.y).toBe(geometry[0]!.y);
      }
      const headingBox = (await heading.boundingBox())!;
      expect(headingBox.x + headingBox.width).toBeLessThanOrEqual(geometry[0]!.x);
      expect(Math.abs(headingBox.y + headingBox.height / 2 - geometry[0]!.y - expectedSize / 2)).toBeLessThanOrEqual(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const screenshot = `task-header-${locale}-${width}.png`;
      if (process.env.PIDONE_DELIVERY_OUTPUT_DIR) await mkdir(process.env.PIDONE_DELIVERY_OUTPUT_DIR, { recursive: true });
      await page.screenshot({ path: process.env.PIDONE_DELIVERY_OUTPUT_DIR ? join(process.env.PIDONE_DELIVERY_OUTPUT_DIR, screenshot) : info.outputPath(screenshot), animations: "disabled" });
      await expect(heading).toHaveText(semantic.title);
      expect(await heading.evaluate(el => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeGreaterThan(1.5);
      const idLayout = await detail.locator(".identity-row code").evaluate(el => ({ height: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight), select: getComputedStyle(el).userSelect }));
      if (width < 520) expect(idLayout.height / idLayout.line).toBeGreaterThan(1.5);
      expect(idLayout.select).not.toBe("none");
      await page.evaluate(() => navigator.clipboard.writeText("before old detail copy"));
      await detail.getByRole("button", { name: copyName, exact: true }).tap();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(semantic.id);
      await expect(copyFeedback).toContainText(zh ? "已复制" : "copied");
      await expect(copyFeedback).toBeInViewport({ ratio: 0.99 });
      const box = await detail.getByRole("button", { name: copyName }).boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(expectedSize);
      expect(box!.height).toBeGreaterThanOrEqual(expectedSize);
      await detail.getByRole("button", { name: zh ? "查看 OpenSpec Change" : "View OpenSpec Change" }).click();
      await expect(detail.locator("[data-change-reader]")).toBeVisible();
      await expect(detail.locator("[data-change-reader]")).toContainText("核对任务标识与 Change 材料");
      await page.screenshot({ path: info.outputPath("semantic-detail.png") });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.goto(`${project}?task=${encodeURIComponent(semantic.id)}`);
      await expect(detail.locator(".identity-row code")).toHaveText([semantic.id]);
      await page.goto(`${project}?task=${encodeURIComponent(legacy.id)}`);
      await expect(detail.locator(".identity-row code")).toHaveText([legacy.id]);
      await expect(detail.locator(".dialog-heading h2")).toHaveText(legacy.title);
      if (width === 1440) expect(await detail.locator(".dialog-heading h2").evaluate(el => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThan(1.5);
      await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
      await page.mouse.move(0, 0);
      await page.screenshot({ path: process.env.PIDONE_DELIVERY_OUTPUT_DIR ? join(process.env.PIDONE_DELIVERY_OUTPUT_DIR, `task-header-short-${locale}-${width}.png`) : info.outputPath(`task-header-short-${locale}-${width}.png`), animations: "disabled" });
      for (const action of await detail.locator(".drawer-heading").locator(".task-header-chat, .task-delete-trigger, .sheet-close").all()) {
        await expect(action).not.toHaveAttribute("title", /.+/);
        const tip = await action.getAttribute("data-tooltip");
        expect(tip).toBeTruthy();
        await action.hover();
        expect(await action.evaluate(el => getComputedStyle(el, "::after").content)).toContain(tip);
        const hoverColor = await action.evaluate(el => getComputedStyle(el).color);
        await page.mouse.move(0, 0);
        await action.focus();
        const state = await action.evaluate(el => ({ focus: el.matches(":focus-visible"), outline: getComputedStyle(el).outlineStyle, color: getComputedStyle(el).color, danger: getComputedStyle(el).getPropertyValue("--aw-danger").trim(), tip: getComputedStyle(el, "::after").content }));
        expect(state.focus).toBe(true);
        expect(state.outline).not.toBe("none");
        expect(state.tip).toContain(tip);
        const dangerColor = await action.evaluate(el => { const probe = document.createElement("span"); probe.style.color = "var(--aw-danger)"; el.appendChild(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; });
        if (await action.evaluate(el => el.classList.contains("task-delete-trigger"))) {
          expect(state.color).toBe(dangerColor);
          expect(hoverColor).toBe(dangerColor);
        } else {
          expect(state.color).not.toBe(dangerColor);
          expect(hoverColor).not.toBe(dangerColor);
        }
      }
      await detail.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(legacy.id);
      await expect(copyFeedback).toContainText(zh ? "已复制" : "copied");
      await expect(copyFeedback).toBeInViewport({ ratio: 0.99 });
      const beforeFailureUrl = page.url();
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } }));
      await detail.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" }).click();
      await expect(detail.locator(".identity-row").nth(0).locator('[role="status"]')).toContainText(zh ? "无法复制" : "Could not copy");
      await expect(detail).toBeVisible();
      expect(page.url()).toBe(beforeFailureUrl);
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined }));
      await detail.getByRole("button", { name: zh ? "复制 Task ID" : "Copy task ID" }).click();
      await expect(detail.locator(".identity-row").nth(0).locator('[role="status"]')).toContainText(zh ? "无法复制" : "Could not copy");
      await detail.getByRole("button", { name: zh ? "查看 OpenSpec Change" : "View OpenSpec Change" }).click();
      await expect(detail.locator("[data-change-reader]")).toBeVisible();
      await expect(detail.locator("[data-change-reader]")).toContainText("核对任务标识与 Change 材料");
      await page.goto(project);
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } }));
      await legacyCard.getByRole("button", { name: copyName }).click();
      await expect(legacyCard.locator('[role="status"]')).toContainText(zh ? "无法复制" : "Could not copy");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(page.url()).toBe(boardUrl);
    });
  });
}
