import { test, expect } from "@playwright/test";

test("desktop navigation, split and real readonly project files preserve state", async ({ page }) => {
  let historyReads = 0;
  page.on("request", req => { if (new URL(req.url()).pathname.endsWith("/evolution")) historyReads++; });
  await page.goto("/projects/P-000000000001");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  const board = rail.getByRole("button", { name: "任务看板" });
  const chat = rail.getByRole("button", { name: "Chat" });
  const files = rail.getByRole("button", { name: "项目文件" });
  const memory = rail.getByRole("button", { name: "记忆库", exact: true });
  await expect(board).toHaveAttribute("aria-current", "page");
  await chat.focus();
  await page.keyboard.press("Enter");
  await expect(chat).toHaveAttribute("aria-current", "page");
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("draft retained");
  await page.getByLabel("选择附件", { exact: true }).setInputFiles({ name: "retained.txt", mimeType: "text/plain", buffer: Buffer.from("reference") });
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await separator.focus();
  const before = Number(await separator.getAttribute("aria-valuenow"));
  await page.keyboard.press("ArrowRight");
  expect(Number(await separator.getAttribute("aria-valuenow"))).toBeGreaterThan(before);
  const search = page.getByRole("searchbox", { name: "搜索任务" });
  await search.fill("persistent filter");
  await expect(board).toHaveAttribute("aria-current", "page");
  await expect(input).toHaveText("draft retained");
  await memory.focus();
  await page.keyboard.press("Enter");
  await expect(memory).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".memory-library")).toBeVisible();
  await expect(input).toBeVisible();
  const addMemory = page.getByRole("button", { name: "新建记忆" });
  await addMemory.click();
  const memoryDialog = page.getByRole("dialog", { name: "新建记忆", exact: true });
  await expect(memoryDialog.getByLabel("标题", { exact: true })).toBeFocused();
  await memoryDialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(memoryDialog).toHaveCount(0);
  await expect(addMemory).toBeFocused();
  await memory.click();
  await expect(input).toHaveText("draft retained");
  await files.click();
  await expect(input).toBeVisible();
  await expect(page.getByText("选择一个文件")).toBeVisible();
  await page.getByRole("button", { name: "preview-dir" }).click();
  await page.getByRole("button", { name: "sample.html" }).click();
  const source = page.locator(".cm-content");
  await expect(source).toContainText("window.previewExecuted");
  expect(await page.evaluate(() => (window as any).previewExecuted)).toBeUndefined();
  await source.focus();
  await page.keyboard.type("SHOULD_NOT_EDIT");
  await expect(source).not.toContainText("SHOULD_NOT_EDIT");
  await page.getByRole("button", { name: "binary.bin" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "不支持" })).toBeVisible();
  await expect(page.locator(".cm-content")).toHaveCount(0);
  await page.getByRole("button", { name: "large.txt" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "超过" })).toBeVisible();
  await page.getByRole("button", { name: "sample.html" }).click();
  await board.click();
  await expect(search).toHaveValue("persistent filter");
  await files.click();
  await expect(source).toContainText("Preview source");
  await chat.click();
  await expect(input).toHaveText("draft retained");
  await expect(page.getByRole("button", { name: "移除附件 retained.txt" })).toBeVisible();
  await memory.click();
  await expect(input).toBeHidden();
  await chat.click();
  await page.getByRole("button", { name: "与记忆库并排" }).click();
  await expect(page.locator(".memory-library")).toBeVisible();
  await expect(input).toBeVisible();
  await page.getByRole("button", { name: "退出并排" }).click();
  await expect(page.locator(".memory-library")).toBeVisible();
  await expect(input).toBeHidden();
  await files.click();
  await chat.click();
  await page.getByRole("button", { name: "与项目文件并排" }).click();
  await board.click();
  await expect(input).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(board).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".board")).toBeVisible();
  await expect(input).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await chat.click();
  await expect(input).toHaveText("draft retained");
  await expect(page.getByRole("button", { name: "移除附件 retained.txt" })).toBeVisible();
  expect(historyReads).toBe(0);
});

test("reading position, delayed selection and pending chat content stay isolated", async ({ page }) => {
  await page.goto("/projects/P-000000000001");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  const chat = rail.getByRole("button", { name: "Chat" });
  const files = rail.getByRole("button", { name: "项目文件" });
  await chat.click();
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("unsent reading draft");
  await page.getByLabel("选择附件", { exact: true }).setInputFiles({ name: "pending.txt", mimeType: "text/plain", buffer: Buffer.from("pending") });
  await files.click();
  await page.getByRole("button", { name: "preview-dir" }).click();
  await page.getByRole("button", { name: "long.txt" }).click();
  const scroller = page.locator(".project-files-editor .cm-scroller");
  await expect(page.locator(".cm-content")).toContainText("Reading line 1");
  await scroller.evaluate(el => { el.scrollTop = 10000; });
  await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(5000);
  const position = await scroller.evaluate(el => el.scrollTop);
  await rail.getByRole("button", { name: "任务看板" }).click();
  await files.click();
  await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(position);

  let release!: () => void;
  let intercepted!: () => void;
  const waiting = new Promise<void>(resolve => { intercepted = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let finished!: () => void;
  const completed = new Promise<void>(resolve => { finished = resolve; });
  await page.route("**/api/projects/P-000000000001/project/file?*", async route => {
    if (new URL(route.request().url()).searchParams.get("path") !== "preview-dir/sample.html") return route.continue();
    intercepted();
    await gate;
    await route.continue().catch(() => {}); // Selection may have cancelled the request.
    finished();
  });
  await page.getByRole("button", { name: "sample.html" }).click();
  await waiting;
  await expect(page.getByRole("heading", { name: "preview-dir/sample.html" })).toBeVisible();
  await expect(page.locator(".project-files-reader [role=status]")).toBeVisible();
  await expect(page.locator(".cm-content")).toHaveCount(0);
  await page.getByRole("button", { name: "long.txt" }).click();
  await expect(page.locator(".cm-content")).toContainText("Reading line 1");
  release();
  await completed;
  await expect(page.getByRole("heading", { name: "preview-dir/long.txt" })).toBeVisible();
  await expect(page.locator(".cm-content")).not.toContainText("Preview source");
  await chat.click();
  await expect(input).toHaveText("unsent reading draft");
  await expect(page.getByRole("button", { name: "移除附件 pending.txt" })).toBeVisible();
});

test("file search opens unexpanded paths, keeps tree state and isolates chat in split view", async ({ page }) => {
  await page.goto("/projects/P-000000000001");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await rail.getByRole("button", { name: "Chat" }).click();
  const chat = page.getByRole("textbox", { name: "输入消息" });
  await chat.fill("search draft");
  await page.getByLabel("选择附件", { exact: true }).setInputFiles({ name: "search.txt", mimeType: "text/plain", buffer: Buffer.from("draft") });
  await rail.getByRole("button", { name: "项目文件" }).click();
  await expect(page.getByRole("button", { name: "preview-dir" })).toHaveAttribute("aria-expanded", "false");
  const search = page.getByRole("searchbox", { name: "搜索文件名或路径" });
  await search.fill("PREVIEW-DIR/sample");
  await expect(page.getByRole("button", { name: "preview-dir/sample.html" })).toBeVisible();
  await search.press("ArrowDown");
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: "当前选中: preview-dir/sample.html" })).toHaveCount(1);
  await search.press("Enter");
  await expect(page.locator(".cm-content")).toContainText("Preview source");
  const clear = page.getByRole("button", { name: "清空搜索" });
  await clear.hover();
  const hint = page.locator(".positioned-tool-hint");
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText("清空搜索");
  await clear.click();
  await expect(hint).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(page.getByRole("button", { name: "preview-dir" })).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "preview-dir" }).click();
  await expect(page.getByRole("button", { name: "scroll-40.txt" })).toBeAttached();
  const treeScroll = page.locator(".project-files-tree-scroll");
  await treeScroll.evaluate(el => { el.scrollTop = 600; });
  await expect.poll(() => treeScroll.evaluate(el => el.scrollTop)).toBeGreaterThan(400);
  const treePosition = await treeScroll.evaluate(el => el.scrollTop);
  await search.fill("sample.html");
  await expect(page.getByRole("button", { name: "preview-dir/sample.html" })).toBeVisible();
  await page.getByRole("button", { name: "清空搜索" }).click();
  await expect.poll(() => treeScroll.evaluate(el => el.scrollTop)).toBe(treePosition);
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与项目文件并排" }).click();
  await expect(chat).toHaveText("search draft");
  await expect(page.getByRole("button", { name: "移除附件 search.txt" })).toBeVisible();
  await search.fill("long.txt");
  const longResult = page.getByRole("button", { name: "preview-dir/long.txt" });
  await expect(longResult).toBeVisible();
  await longResult.click();
  await expect(longResult).toBeVisible();
  await expect(page.locator(".cm-content")).toContainText("Reading line 1");
  await expect(chat).toBeVisible();
});

test("search failure retries and stale responses cannot replace a newer query", async ({ page }) => {
  let release!: () => void;
  let intercepted!: () => void;
  const waiting = new Promise<void>(resolve => { intercepted = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let failures = 0;
  await page.route("**/api/projects/P-000000000001/project/search?*", async route => {
    const term = new URL(route.request().url()).searchParams.get("q");
    if (term === "old") { intercepted(); await gate; await route.fulfill({ json: { entries: [{ name: "old.txt", path: "old.txt" }], limited: false } }).catch(() => {}); return; }
    if (term === "retry" && failures++ === 0) { await route.fulfill({ status: 500, body: "failed" }); return; }
    await route.fulfill({ json: { entries: term === "retry" ? [{ name: "new.txt", path: "dir/new.txt" }] : [], limited: term === "retry" } });
  });
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "项目文件", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "搜索文件名或路径" });
  await search.fill("old");
  await waiting;
  await search.fill("retry");
  await expect(page.getByRole("alert").filter({ hasText: "搜索失败" })).toBeVisible();
  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByRole("button", { name: "dir/new.txt" })).toBeVisible();
  await expect(page.getByText("搜索受限，可能未扫描全部文件，无法保证找到所有匹配项。")).toBeVisible();
  release();
  await expect(page.getByRole("button", { name: "old.txt" })).toHaveCount(0);
  await search.fill("nothing");
  await expect(page.getByText("没有匹配的文件。试试更短的文件名或路径。")).toBeVisible();
});

test("cached results cannot be opened while refreshing or after failure, and limited empty is partial", async ({ page }) => {
  let count = 0;
  let release!: () => void;
  let intercepted!: () => void;
  const waiting = new Promise<void>(resolve => { intercepted = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/projects/P-000000000001/project/search?*", async route => {
    const term = new URL(route.request().url()).searchParams.get("q");
    if (term === "cached" && count++ === 0) return route.fulfill({ json: { entries: [{ name: "sample.html", path: "preview-dir/sample.html" }], limited: false } });
    if (term === "cached") { intercepted(); await gate; return route.fulfill({ status: 500, body: "failed" }); }
    return route.fulfill({ json: { entries: [], limited: true } });
  });
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "项目文件", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "搜索文件名或路径" });
  await search.fill("cached");
  await expect(page.getByRole("button", { name: "preview-dir/sample.html" })).toBeVisible();
  await search.fill("partial");
  await expect(page.getByText("搜索受限，可能未扫描全部文件，无法保证找到所有匹配项。")).toBeVisible();
  await expect(page.getByText("没有匹配的文件。试试更短的文件名或路径。")).toHaveCount(0);
  await search.fill("cached");
  await waiting;
  await search.press("Enter");
  await expect(page.locator(".cm-content")).toHaveCount(0);
  release();
  await expect(page.getByRole("alert").filter({ hasText: "搜索失败" })).toBeVisible();
  await search.press("Enter");
  await expect(page.locator(".cm-content")).toHaveCount(0);
});

test("narrow search returns to results and restores focus", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "项目文件", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "搜索文件名或路径" });
  await search.fill("scroll-");
  const result = page.getByRole("button", { name: "preview-dir/scroll-40.txt" });
  await expect(result).toBeVisible();
  const results = page.locator(".project-files-results");
  await result.scrollIntoViewIfNeeded();
  const position = await results.evaluate(el => el.scrollTop);
  expect(position).toBeGreaterThan(500);
  await result.click();
  await expect(page.locator(".cm-content")).toContainText("scroll fixture");
  await page.getByRole("button", { name: "返回搜索结果" }).click();
  await expect(search).toHaveValue("scroll-");
  await expect(result).toBeFocused();
  await expect.poll(() => results.evaluate(el => el.scrollTop)).toBe(position);
});

for (const [locale, navigation, names] of [
  ["zh-CN", "工作区导航", ["Chat", "任务看板", "项目文件", "记忆库"]],
  ["en", "Workspace navigation", ["Chat", "Task board", "Project files", "Memory library"]],
] as const) {
  for (const width of [1440, 360]) {
    test(`${locale} ${width}px rail has only four icon buttons in keyboard order`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.addInitScript(language => localStorage.setItem("pidone.language", language), locale);
      await page.goto("/projects/P-000000000001");
      const rail = page.getByRole("navigation", { name: navigation });
      const buttons = rail.getByRole("button");
      await expect(buttons).toHaveCount(names.length);
      await expect(buttons.nth(1)).toHaveAttribute("aria-current", "page");
      await expect(rail.locator(".workspace-rail-entry")).toHaveCount(4);
      await expect(page.locator(".workspace-evolution")).toHaveCount(0);
      await buttons.first().focus();
      for (const [i, name] of names.entries()) {
        const button = buttons.nth(i);
        await expect(button).toBeFocused();
        await expect(button).toHaveAccessibleName(name);
        await expect(button).toHaveText("");
        await expect(button.locator('svg[aria-hidden="true"]')).toHaveCount(1);
        await expect(button).toHaveAttribute("data-hover-intent", "keyboard");
        const tip = rail.locator(".workspace-rail-entry").nth(i).locator(".workspace-rail-tip");
        await expect(tip).toBeVisible();
        await expect(tip).toHaveText(name);
        await page.keyboard.press("Tab");
      }
      expect(await rail.evaluate(el => el.contains(document.activeElement))).toBe(false);
      for (const [i, name] of names.entries()) {
        const button = buttons.nth(i);
        await button.hover();
        await expect(button).toHaveAttribute("data-hover-intent", "pointer");
        await expect(rail.locator(".workspace-rail-tip").filter({ hasText: name })).toBeVisible();
        await button.click();
        await expect(button).toHaveAttribute("aria-current", "page");
        await expect(rail.locator('[aria-current="page"]')).toHaveCount(1);
        if (i === 0) {
          const split = page.locator(".workspace-chat .split-toggle");
          await expect(split).toHaveCount(width === 360 ? 0 : 1);
          if (width !== 360) await expect(split).toHaveAccessibleName(locale === "en" ? "Split with task board" : "与任务看板并排");
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
}

test("360px uses single view and returns from reading to directory", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/projects/P-000000000001");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".board")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await rail.getByRole("button", { name: "项目文件" }).click();
  await page.getByRole("button", { name: "preview-dir" }).click();
  await page.getByRole("button", { name: "sample.html" }).click();
  await expect(page.locator(".cm-content")).toContainText("Preview source");
  await expect(page.getByRole("heading", { name: "preview-dir/sample.html" })).toBeFocused();
  const back = page.getByRole("button", { name: "返回目录" });
  await page.keyboard.press("Tab");
  await back.focus();
  await expect(page.locator(".positioned-tool-hint")).toHaveText("返回目录");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "sample.html" })).toBeFocused();
  await rail.getByRole("button", { name: "Chat" }).click();
  await expect(page.getByRole("button", { name: /并排/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});


test("English narrow file return is an accessible icon and restores focus", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "Project files", exact: true }).click();
  await page.getByRole("button", { name: "preview-dir" }).click();
  await page.getByRole("button", { name: "sample.html" }).click();
  await expect(page.getByText("Read only", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "preview-dir/sample.html" })).toBeFocused();
  const back = page.getByRole("button", { name: "Back to directory" });
  await page.keyboard.press("Tab");
  await back.focus();
  await expect(page.locator(".positioned-tool-hint")).toHaveText("Back to directory");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "sample.html" })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const layout of ["desktop", "narrow", "split"] as const) {
  test(`real Git ignored directory remains usable and distinct in ${layout}`, async ({ page }) => {
    await page.setViewportSize(layout === "narrow" ? { width: 360, height: 800 } : { width: 1440, height: 900 });
    await page.goto("/projects/P-000000000001");
    const rail = page.getByRole("navigation", { name: "工作区导航" });
    await rail.getByRole("button", { name: "项目文件" }).click();
    if (layout === "split") {
      await rail.getByRole("button", { name: "Chat" }).click();
      await page.getByRole("button", { name: "与项目文件并排" }).click();
      await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
    }
    const ignored = page.getByRole("button", { name: "ignored-fixture", exact: true });
    const normal = page.getByRole("button", { name: "preview-dir", exact: true });
    const gitignore = page.getByRole("button", { name: ".gitignore", exact: true });
    await expect(ignored).toBeVisible();
    await expect(ignored).toBeEnabled();
    await expect(ignored).toHaveAccessibleDescription("Git 忽略目录");
    await expect(normal).not.toHaveAttribute("data-ignored");
    await expect(gitignore).not.toHaveAttribute("data-ignored");
    await expect(page.getByRole("button", { name: "hidden-fixture" })).toHaveCount(0);

    const colors = async () => ignored.evaluate(el => {
      const normal = [...document.querySelectorAll<HTMLButtonElement>(".project-files-row")].find(row => row.querySelector(".project-files-name")?.textContent === "preview-dir")!;
      const file = [...document.querySelectorAll<HTMLButtonElement>(".project-files-row")].find(row => row.querySelector(".project-files-name")?.textContent === ".gitignore")!;
      const color = (node: Element) => getComputedStyle(node).color;
      return { name: color(el.querySelector(".project-files-name")!), icon: color(el.querySelector(".project-files-entry-icon")!), arrow: color(el.querySelector("svg")!), normalName: color(normal.querySelector(".project-files-name")!), normalIcon: color(normal.querySelector(".project-files-entry-icon")!), normalArrow: color(normal.querySelector("svg")!), fileName: color(file.querySelector(".project-files-name")!), fileIcon: color(file.querySelector("svg")!), background: getComputedStyle(el.closest(".project-files-tree")!).backgroundColor };
    });
    const collapsed = await colors();
    expect(collapsed.name).toBe(collapsed.icon);
    expect(collapsed.name).not.toBe(collapsed.normalName);
    expect(collapsed.icon).not.toBe(collapsed.normalIcon);
    expect(collapsed.arrow).toBe(collapsed.normalArrow);
    expect(collapsed.fileName).toBe(collapsed.normalName);
    expect(collapsed.fileIcon).toBe(collapsed.normalIcon);
    const luminance = (color: string) => {
      const channels = color.match(/\d+/g)!.slice(0, 3).map(Number).map(value => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
      return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
    };
    const a = luminance(collapsed.name), b = luminance(collapsed.background);
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
    await ignored.focus();
    await page.keyboard.press("Enter");
    await expect(ignored).toHaveAttribute("aria-expanded", "true");
    expect((await colors()).name).toBe(collapsed.name);
    await expect(page.getByRole("button", { name: "hidden.txt" })).toHaveCount(0);
    const tracked = page.getByRole("button", { name: "tracked.txt" });
    await expect(tracked).toBeVisible();
    await expect(tracked).not.toHaveAttribute("data-ignored");
    await tracked.click();
    const source = page.locator(".cm-content");
    await expect(source).toContainText("Tracked ignored fixture");
    await source.focus();
    await page.keyboard.type("NOT_EDITABLE");
    await expect(source).not.toContainText("NOT_EDITABLE");
    if (layout === "narrow" || layout === "split") await page.getByRole("button", { name: "返回目录" }).click();
    await ignored.click();
    await expect(ignored).toHaveAttribute("aria-expanded", "false");
    expect((await colors()).name).toBe(collapsed.name);
    const search = page.getByRole("searchbox", { name: "搜索文件名或路径" });
    await search.fill("hidden.txt");
    await expect(page.getByText("没有匹配的文件。试试更短的文件名或路径。" )).toBeVisible();
    await search.fill("tracked.txt");
    await expect(page.getByRole("button", { name: "ignored-fixture/tracked.txt" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("ignored directory exposes English accessible description", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "Project files", exact: true }).click();
  const ignored = page.getByRole("button", { name: "ignored-fixture", exact: true });
  await expect(ignored).toHaveAccessibleDescription("Git-ignored directory");
  await ignored.press("Space");
  await expect(ignored).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "tracked.txt" })).toBeVisible();
});
