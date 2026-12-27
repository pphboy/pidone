import { expect, test } from "@playwright/test";

for (const width of [1440, 360, 390]) {
  test(`Task materials read the registered sources and return at ${width}px`, async ({ page, request }, info) => {
    const setup = await request.post("/__test/change/setup");
    expect(setup.ok()).toBeTruthy();
    const { worktree, archive, empty, markers, removablePath } = await setup.json();
    try {
      const versionOf = async (id: string) => {
        const source = await request.get(`/api/projects/P-000000000001/tasks/${id}/change`);
        expect(source.ok()).toBeTruthy();
        return (await source.json()).version as string;
      };
      const worktreeVersion = await versionOf(worktree.task.id);
      const archiveVersion = await versionOf(archive.task.id);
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
      expect((await detail.boundingBox())!.width).toBe(Math.min(520, width));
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
      if (width === 1440) {
        for (const activation of ["click", "Enter", "Space"] as const) {
          await openChange.click();
          await expect(reader).toBeVisible();
          expect((await detail.boundingBox())!.width).toBe(1120);
          await expect(reader.locator("[data-change-reader-back]")).toHaveCount(0);
          const source = detail.locator(".task-content-panel");
          const scroll = await source.evaluate(node => node.scrollTop);
          if (activation === "click") await openChange.click();
          else { await openChange.focus(); await page.keyboard.press(activation); }
          await expect(reader).toHaveCount(0);
          await expect(detail).toBeVisible();
          await expect(openChange).toBeFocused();
          expect(await source.evaluate(node => node.scrollTop)).toBe(scroll);
          expect((await detail.boundingBox())!.width).toBe(520);
        }
      }
      await openChange.focus();
      await page.keyboard.press("Enter");
      if (width === 1440) await expect(openChange).toHaveAttribute("aria-current", "true");
      await expect(reader).toHaveAttribute("data-layout", width < 740 ? "focus" : "split");
      if (width < 740) await expect(reader.locator("[data-change-reader-back]")).toBeVisible();
      if (width === 1440) {
        await detail.getByRole("button", { name: "放大阅读" }).click();
        const modal = page.getByRole("dialog", { name: "OpenSpec Change" });
        await expect(modal).toBeVisible();
        expect(await modal.evaluate(node => node.matches(":modal"))).toBe(true);
        expect((await modal.boundingBox())!.width).toBe(1040);
        expect((await detail.boundingBox())!.width).toBe(1120);
        await expect(modal.getByRole("link", { name: /新窗口/ })).toHaveCount(0);
        const materials = modal.getByRole("combobox", { name: "阅读资料" });
        await expect(materials.locator("option")).toHaveCount(2);
        await materials.selectOption({ label: `${markers.prototype.title} · v1` });
        const expandedPrototype = detail.locator(".prototype-attachment");
        await page.screenshot({ path: info.outputPath("task-material-expanded.png") });
        await expandedPrototype.getByRole("button", { name: "只读源码" }).click({ timeout: 10000 });
        await expandedPrototype.getByRole("button", { name: "app.js" }).click();
        await expect(expandedPrototype.locator("pre")).toContainText("reader-toggle");
        await detail.getByRole("button", { name: "还原阅读" }).click();
        await expect(detail.getByRole("button", { name: "放大阅读" })).toBeFocused();
        await expect(expandedPrototype.locator("pre")).toContainText("reader-toggle");
        await expect(detail.getByRole("button", { name: `试用原型：${markers.prototype.title}` })).toHaveAttribute("aria-current", "true");
        await expect(openChange).not.toHaveAttribute("aria-current", "true");
        await page.screenshot({ path: info.outputPath("task-material-restore.png") });
        await openChange.click();
      }
      await expect(body).toContainText(markers.worktree.todos[0]);
      await expect(reader).toHaveAttribute("data-change-source", "worktree");
      await expect(reader).toHaveAttribute("data-change-version", worktreeVersion);
      const sourceInfo = reader.getByRole("button", { name: "来源和版本" });
      await sourceInfo.click();
      await expect(reader.locator(".change-reader-source-details")).toContainText("任务工作区 · 只读");
      await expect(reader.locator(".change-reader-source-details")).toContainText(worktreeVersion);
      await page.keyboard.press("Escape");
      await expect(sourceInfo).toBeFocused();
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
        await detail.getByRole("button", { name: "放大阅读" }).click();
        const modal = page.locator(".task-material-reader:modal");
        await expect(modal).toBeVisible();
        expect((await modal.boundingBox())!.width).toBe(width - 32);
        await expect(modal.getByRole("link", { name: /新窗口/ })).toHaveCount(0);
        await showDirectory();
        await page.keyboard.press("Escape");
        await expect(toggle).toBeFocused();
        await expect(modal).toBeVisible();
        await expect.poll(() => body.evaluate(node => node.scrollTop)).toBeGreaterThan(650);
        await page.keyboard.press("Escape");
        await expect(modal).toHaveCount(0);
        await expect(detail.getByRole("button", { name: "放大阅读" })).toBeFocused();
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
      await attachment.getByRole("button", { name: "更多" }).click();
      await expect(attachment.locator(".prototype-more-panel code")).toBeVisible();
      await expect(attachment.locator(".prototype-more-panel time")).toBeVisible();
      await attachment.getByRole("button", { name: "更多" }).click();
      await expect(attachment.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");
      const frame = attachment.frameLocator("iframe");
      await frame.getByRole("button", { name: markers.prototype.interaction }).click();
      await expect(frame.getByText(markers.prototype.details)).toBeVisible();
      await attachment.getByRole("button", { name: "只读源码" }).click();
      await attachment.getByRole("button", { name: "app.js" }).click();
      await expect(attachment.locator("pre")).toContainText("reader-toggle");
      await roundTrip();
      await expect(attachment.locator("pre")).toContainText("reader-toggle");
      await attachment.getByRole("button", { name: "更多" }).click();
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
      await detail.getByRole("button", { name: "放大阅读" }).click();
      const archiveModal = page.getByRole("dialog", { name: "OpenSpec Change" });
      await expect(archiveModal).toBeVisible();
      await expect(archiveModal.getByRole("combobox", { name: "阅读资料" })).toHaveCount(0);
      await expect(archiveModal.getByRole("link", { name: /新窗口/ })).toHaveCount(0);
      await expect(reader).toHaveAttribute("data-change-source", "archive");
      await expect(reader).toHaveAttribute("data-change-version", archiveVersion);
      await archiveModal.getByRole("button", { name: "还原阅读" }).click();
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

test("narrow reader returns to an available control without replacing newer focus", async ({ page, request }) => {
  const setup = await request.post("/__test/change/setup");
  expect(setup.ok()).toBeTruthy();
  const { worktree } = await setup.json();
  try {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/projects/P-000000000001");
    await page.locator(`.task-card[data-task-id="${worktree.task.id}"]`).click();
    const detail = page.getByRole("dialog", { name: "Task 详情" });
    const opener = detail.getByRole("button", { name: "查看全文", includeHidden: true });
    const back = detail.getByRole("button", { name: "返回任务" });
    await opener.click();
    await opener.evaluate((button: HTMLButtonElement) => { button.disabled = true; });
    await back.click();
    await expect(detail.locator(".task-content-panel")).toBeFocused();

    await opener.evaluate((button: HTMLButtonElement) => { button.disabled = false; });
    await opener.click();
    const taskTab = detail.getByRole("tab", { selected: true });
    const handoff = await taskTab.evaluateHandle(tab => ({
      returned: new Promise<void>(resolve => {
        const dialog = tab.closest("[role=dialog]")!;
        const observer = new MutationObserver(() => {
          if (dialog.querySelector("[data-task-goal-full]")) return;
          observer.disconnect();
          // Move focus after the reader commits its close, but before its return frame.
          tab.focus({ preventScroll: true });
          requestAnimationFrame(() => resolve());
        });
        observer.observe(dialog, { childList: true, subtree: true });
      }),
    }));
    await back.click();
    await expect(back).toHaveCount(0);
    await handoff.evaluate(({ returned }) => returned);
    await expect(taskTab).toBeFocused();
    await handoff.dispose();
  } finally {
    await request.post("/__test/change/cleanup");
  }
});
