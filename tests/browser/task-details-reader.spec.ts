import { expect, test } from "@playwright/test";

for (const width of [1440, 360, 390]) {
  test(`Task materials read the registered sources and return at ${width}px`, async ({ page, request }) => {
    const setup = await request.post("/__test/change/setup");
    expect(setup.ok()).toBeTruthy();
    const { worktree, archive, empty, markers, removablePath } = await setup.json();
    try {
      await page.setViewportSize({ width, height: 800 });
      const prototypeRequests: string[] = [];
      page.on("request", req => { if (req.url().includes("/api/projects/P-000000000001/prototypes/")) prototypeRequests.push(req.url()); });
      await page.goto("/projects/P-000000000001");
      const detail = page.getByRole("dialog", { name: "Task 详情" });
      const body = detail.locator("[data-change-reader-body]");
      const reader = detail.locator("[data-change-reader]");
      const directory = detail.getByRole("navigation", { name: "Change 文件目录" });
      const toggle = detail.locator("[data-change-directory-toggle]");
      const openChange = detail.getByRole("button", { name: "查看 OpenSpec Change" });
      const todoList = detail.locator("#task-todo-list");
      const run = detail.getByRole("button", { name: "运行详情", exact: true });
      const roundTrip = async () => {
        await expect(run).toHaveCount(1);
        await run.click();
        const modal = page.getByRole("dialog", { name: "运行详情" });
        await expect(modal.getByRole("tab", { name: "Token 用量" })).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("Escape");
        await expect(modal).toHaveCount(0);
        await expect(run).toBeFocused();
      };
      const showDirectory = async () => {
        if (width < 740) {
          await toggle.click();
          await expect(body).toBeHidden();
        }
        await expect(directory).toBeVisible();
      };
      const select = async (path: string) => {
        await showDirectory();
        const entry = directory.locator(`[data-change-file-path="${path}"]`);
        if (path.includes("/") && !await entry.isVisible()) {
          for (const folder of path.split("/").slice(0, -1)) {
            const label = directory.getByText(folder, { exact: true });
            if ((await label.locator("xpath=ancestor::details[1]").getAttribute("open")) === null) await label.click();
          }
        }
        await entry.click();
        await expect(body).toBeVisible();
      };
      const card = page.locator(`.task-card[data-task-id="${worktree.task.id}"]`);
      await card.click();
      await expect(todoList.locator(".todo span")).toHaveText(markers.worktree.todos);
      await expect(todoList.locator(".todo.done")).toHaveCount(2);
      expect(prototypeRequests).toEqual([]);
      const openGoal = detail.getByRole("button", { name: "查看全文" });
      await openGoal.click();
      const goal = detail.locator("[data-task-goal-full]");
      await expect(goal).toBeVisible();
      await roundTrip();
      await expect(goal).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(goal).toHaveCount(0);
      await expect(openGoal).toBeFocused();
      if (width === 1440) {
        await page.setViewportSize({ width, height: 350 });
        const source = detail.locator(".task-content-panel");
        await source.evaluate(node => { node.scrollTop = 30; });
        const sourceScroll = await source.evaluate(node => node.scrollTop);
        expect(sourceScroll).toBeGreaterThan(0);
        for (const target of [openChange.locator("svg").first(), openChange.locator("span")]) {
          await target.click();
          const activatedScroll = await source.evaluate(node => node.scrollTop);
          await expect(reader).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(openChange).toBeFocused();
          expect(await source.evaluate(node => node.scrollTop)).toBe(activatedScroll);
        }
        const box = await openChange.boundingBox();
        expect(box).not.toBeNull();
        await openChange.click({ position: { x: box!.width - 45, y: box!.height / 2 } });
        const activatedScroll = await source.evaluate(node => node.scrollTop);
        await expect(reader).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(openChange).toBeFocused();
        expect(await source.evaluate(node => node.scrollTop)).toBe(activatedScroll);
        await page.setViewportSize({ width, height: 800 });
      }
      await openChange.focus();
      await page.keyboard.press("Enter");
      if (width === 1440) await expect(openChange).toHaveAttribute("aria-current", "true");
      await expect(reader).toHaveAttribute("data-layout", width < 740 ? "focus" : "split");
      await expect(body).toContainText(markers.worktree.todos[0]);
      await showDirectory();
      await expect(directory.locator('[data-change-file-path=".openspec.yaml"]')).toBeVisible();
      await roundTrip();
      await expect(directory).toBeVisible();
      if (width < 740) {
        await page.keyboard.press("Escape");
        await expect(toggle).toBeFocused();
        await expect(body).toBeVisible();
      }
      await select("notes/long-body.md");
      await expect(body).toContainText(markers.worktree.long);
      await body.evaluate(node => { node.scrollTop = 700; });
      if (width < 740) {
        await showDirectory();
        await page.keyboard.press("Escape");
        await expect.poll(() => body.evaluate(node => node.scrollTop)).toBeGreaterThan(650);
      }
      if (width === 1440) {
        await select("notes/nested/context.md");
        await expect(body).toContainText(markers.worktree.nested);
        await select("src/reader-notes.ts");
        await expect(body.locator("pre")).toContainText(markers.worktree.source);
        await select("assets/pixel.png");
        await expect.poll(() => body.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
        await select("assets/binary.dat");
        await expect(body).toContainText("不支持预览");
        await select("assets/oversized.md");
        await expect(body).toContainText("超过预览大小限制");
        await request.post("/__test/change/file", { data: { taskId: worktree.task.id, path: removablePath, action: "remove" } });
        await select(removablePath);
        await expect(body).toContainText("无法读取此文件");
      }
      await page.keyboard.press("Escape");
      await expect(openChange).toBeFocused();
      const prototype = detail.getByRole("button", { name: `试用原型：${markers.prototype.title}` });
      await expect(prototype).toHaveAccessibleDescription("v1");
      await expect(prototype.locator("button")).toHaveCount(0);
      await prototype.focus();
      await page.keyboard.press("Space");
      if (width === 1440) {
        await expect(prototype).toHaveAttribute("aria-current", "true");
        await expect(openChange).not.toHaveAttribute("aria-current", "true");
      }
      const attachment = detail.locator(".prototype-attachment");
      await expect(attachment.locator(".prototype-path")).toHaveText("v1");
      await expect(attachment.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");
      const frame = attachment.frameLocator("iframe");
      await frame.getByRole("button", { name: markers.prototype.interaction }).click();
      await expect(frame.getByText(markers.prototype.details)).toBeVisible();
      await attachment.getByRole("button", { name: "只读源码" }).click();
      await attachment.getByRole("button", { name: "app.js" }).click();
      await expect(attachment.locator("pre")).toContainText("reader-toggle");
      await roundTrip();
      await expect(attachment.locator("pre")).toContainText("reader-toggle");
      const download = page.waitForEvent("download");
      await attachment.getByRole("button", { name: "导出 ZIP" }).click();
      expect((await download).suggestedFilename()).toBe("task-reader-v1.zip");
      await page.keyboard.press("Escape");
      await expect(prototype).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(card.locator(".card-open")).toBeFocused();
      if (width === 1440) {
        await page.getByRole("button", { name: "任务演进", exact: true }).click();
        await page.locator(`.tree-task[data-task-id="${archive.task.id}"]`).click();
      } else await page.locator(`.task-card[data-task-id="${archive.task.id}"]`).click();
      await expect(todoList.locator(".todo.done span")).toHaveText(markers.archive.todos);
      await expect(detail.getByRole("button", { name: /试用原型/ })).toHaveCount(0);
      await openChange.click();
      await expect(body).toContainText(markers.archive.todos[0]);
      await select("proposal.md");
      await expect(body).toContainText(markers.archive.proposal);
      await expect(body).not.toContainText(markers.archive.projectSameName);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "任务看板", exact: true }).click();
      await page.locator(`.task-card[data-task-id="${empty.task.id}"]`).click();
      await expect(detail.locator(".todos-section")).toContainText("尚无可追踪检查项");
    } finally {
      await request.post("/__test/change/cleanup");
    }
  });
}
