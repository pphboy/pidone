import { expect, test, type APIRequestContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { repo, test as emptyRegistry } from "./settings-scope.fixture";
import { chatApi, editor, messages, paint, project, seedScroll } from "./chat-scroll.fixture";
import type { Task } from "../../src/shared/contracts";
import type { MemoryProposal } from "../../src/shared/memory";
import { addMemory, entryRow, memoryApi } from "./memory-library-evidence.fixture";

const storageKey = "pidone.theme";
const copy = {
  zh: {
    settings: "设置", global: "全局设置", usage: "模型用量", models: "模型", appearance: "外观", theme: "主题",
    auto: "跟随系统", light: "浅色", dark: "暗色", about: "关于", close: "关闭设置", welcome: "欢迎使用 PiDone", later: "稍后设置",
    split: "与任务看板并排", board: "任务看板", search: "搜索任务", send: "发送消息", attach: "选择附件", remove: "移除附件",
  },
  en: {
    settings: "Settings", global: "Global settings", usage: "Model usage", models: "Models", appearance: "Appearance", theme: "Theme",
    auto: "Follow system", light: "Light", dark: "Dark", about: "About", close: "Close settings", welcome: "Welcome to PiDone", later: "Set up later",
    split: "Split with task board", board: "Task board", search: "Search tasks", send: "Send message", attach: "Select attachments", remove: "Remove attachment",
  },
} as const;
type Copy = (typeof copy)[keyof typeof copy];
type Mode = "auto" | "light" | "dark";
type Scheme = Exclude<Mode, "auto">;
const zh = copy.zh;
const html = (page: Page) => page.locator("html");
const tab = (dialog: Locator, name: string) => dialog.getByRole("tab", { name, exact: true });
const panel = (dialog: Locator, names: Copy) => dialog.getByRole("tabpanel", { name: names.appearance, exact: true });
const radio = (dialog: Locator, names: Copy, option: Mode) =>
  panel(dialog, names).getByRole("group", { name: names.theme, exact: true }).getByRole("radio", { name: names[option], exact: true });
const gear = (page: Page, names: Copy, home = false) => page.getByRole("button", { name: home ? names.global : names.settings, exact: true });
const stored = (page: Page) => page.evaluate(key => localStorage.getItem(key), storageKey);
const background = (locator: Locator) => locator.evaluate(el => getComputedStyle(el).backgroundColor);

async function read<T>(request: APIRequestContext, path: string, data?: object): Promise<T> {
  const response = data ? await request.post(path, { data }) : await request.get(path);
  expect(response.ok(), `${response.status()} ${path}`).toBe(true);
  return response.json() as Promise<T>;
}

async function settings(page: Page, names: Copy = zh, home = false) {
  const trigger = gear(page, names, home);
  // A top-level theme button or native select would bypass the chosen entry.
  await expect(page.locator(".project-header-actions").getByRole("button", { name: /主题|外观|Theme|Appearance/ })).toHaveCount(0);
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: home ? names.global : names.settings, exact: true });
  if (!home) {
    await expect(tab(dialog, names.usage)).toHaveAttribute("aria-selected", "true");
    await expect(tab(dialog, names.appearance)).toHaveCount(0);
    await dialog.getByRole("button", { name: names.global, exact: true }).click();
  }
  await expect(tab(dialog, names.models)).toHaveAttribute("aria-selected", "true");
  return dialog;
}

async function appearance(page: Page, names: Copy = zh, home = false) {
  const dialog = await settings(page, names, home);
  await tab(dialog, names.appearance).click();
  return dialog;
}

function optionLabel(dialog: Locator, names: Copy, mode: Mode) {
  // The miniature and caption share the same native label/hit target.
  return panel(dialog, names).locator("label").filter({ has: dialog.page().getByRole("radio", { name: names[mode], exact: true }) });
}

async function pick(dialog: Locator, names: Copy, mode: Mode) {
  await optionLabel(dialog, names, mode).getByText(names[mode], { exact: true }).click();
  await expect(radio(dialog, names, mode)).toBeChecked();
}

async function applied(page: Page, scheme: Scheme) {
  await expect(html(page)).toHaveAttribute("data-theme", scheme);
  await expect(html(page)).toHaveCSS("color-scheme", scheme);
}

async function dismiss(page: Page, dialog: Locator, names: Copy = zh, home = false) {
  await dialog.getByRole("button", { name: names.close, exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(gear(page, names, home)).toBeFocused();
}

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  const bitmap = await page.screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
  return bitmap;
}

async function measurements(info: TestInfo, name: string, data: unknown) {
  const path = info.outputPath(`${name}.json`);
  await writeFile(path, JSON.stringify(data, null, 2) + "\n");
  await info.attach(name, { path, contentType: "application/json" });
}

function expectCanvas(color: string, scheme: Scheme) {
  expect(color, `${scheme} canvas is opaque`).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  const rgb = color.match(/\d+/g)!.map(Number);
  if (scheme === "dark") expect(Math.max(...rgb), color).toBeLessThan(100);
  else expect(Math.min(...rgb), color).toBeGreaterThan(200);
}

emptyRegistry("empty home: default, fixed overrides, same-source navigation and reopening", async ({ page, context, request, service }, info) => {
  const preferences = await read<{ source: string }>(request, "/api/model-settings");
  expect(preferences.source).toBe("unconfigured");
  expect(await read(request, "/api/projects")).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const welcome = page.getByRole("dialog", { name: zh.welcome, exact: true });
  await expect(welcome).toBeVisible();
  await applied(page, "dark");
  expectCanvas(await background(welcome), "dark");
  await capture(page, info, "onboarding-dark");
  await welcome.getByRole("button", { name: zh.later, exact: true }).click();
  await expect(gear(page, zh, true)).toBeFocused();
  const initially = await appearance(page, zh, true);
  await expect(radio(initially, zh, "auto")).toBeChecked();
  await expect(panel(initially, zh).getByRole("status").filter({ hasText: /暗色.*随系统/ })).toBeVisible();
  expect(await stored(page)).toBeNull();
  await pick(initially, zh, "light");
  await applied(page, "light");
  await expect(panel(initially, zh).getByRole("status").filter({ hasText: /固定.*浅色/ })).toBeVisible();
  await initially.getByRole("tab", { name: "语言", exact: true }).click();
  await initially.getByRole("combobox", { name: "语言", exact: true }).selectOption("en");
  const en = copy.en;
  const dialog = page.getByRole("dialog", { name: en.global, exact: true });
  await tab(dialog, en.appearance).click();
  await expect(radio(dialog, en, "light")).toBeChecked();
  await pick(dialog, en, "auto");
  await applied(page, "dark");
  await dismiss(page, dialog, en, true);
  await page.emulateMedia({ colorScheme: "light" });
  await applied(page, "light");
  expect(await stored(page)).toBe("auto");
  const reopened = await appearance(page, en, true);
  await expect(radio(reopened, en, "auto")).toBeChecked();
  await pick(reopened, en, "dark");
  await applied(page, "dark");
  await dismiss(page, reopened, en, true);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await applied(page, "dark");
  expect(await stored(page)).toBe("dark");
  expect(service.starts).toEqual([]);
  expect(await read(request, "/api/projects")).toEqual([]);

  // The menu and its cancellation dialog should follow the current document.
  const ids: string[] = [];
  for (const name of ["theme-alpha", "theme-beta"]) ids.push((await read<{ id: string }>(request, "/api/projects", { path: await repo(service.root, name) })).id);
  const [alpha, beta] = ids;
  // Start the controlled repos through the normal home action before entering.
  for (const id of ids) {
    await page.locator(`[data-project-id="${id}"]`).getByRole("button", { name: "Start project", exact: true }).click();
    await expect.poll(async () => (await read<{ status: string }>(request, `/api/projects/${id}`)).status).toBe("running");
  }
  const link = (id: string | undefined) => page.locator(`[data-project-id="${id}"]`).getByRole("link", { name: "Open in this tab", exact: true });
  await link(alpha).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${alpha}`));
  await applied(page, "dark");
  const alphaDialog = await appearance(page, en);
  await expect(radio(alphaDialog, en, "dark")).toBeChecked();
  await pick(alphaDialog, en, "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await applied(page, "light");
  await dismiss(page, alphaDialog, en);
  await page.getByRole("button", { name: /^Open project control panel/ }).click();
  await link(beta).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${beta}`));
  await applied(page, "light");
  await page.reload();
  await applied(page, "light");
  const betaDialog = await appearance(page, en);
  await expect(radio(betaDialog, en, "light")).toBeChecked();
  await dismiss(page, betaDialog, en);
  await page.getByRole("link", { name: "PiDone — Back to project home", exact: true }).click();
  await expect(page).toHaveURL(`${service.url}/`);
  await applied(page, "light");
  const homeAgain = await appearance(page, en, true);
  await expect(radio(homeAgain, en, "light")).toBeChecked();
  await pick(homeAgain, en, "dark");
  await dismiss(page, homeAgain, en, true);
  const more = page.locator(`[data-project-id="${alpha}"]`).getByRole("button", { name: "More actions", exact: true });
  await more.click();
  const menu = page.getByRole("menu");
  expectCanvas(await background(menu), "dark");
  await menu.getByRole("menuitem", { name: "Remove from list", exact: true }).click();
  const removal = page.getByRole("dialog", { name: "Remove this project from the list?", exact: true });
  await expect(removal).toBeVisible();
  expectCanvas(await background(removal), "dark");
  await removal.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(more).toBeFocused();
  await page.close();
  const newPage = await context.newPage();
  await newPage.emulateMedia({ colorScheme: "light" });
  await newPage.goto(service.url);
  await applied(newPage, "dark");
  await expect(gear(newPage, en, true)).toBeVisible();
  expect(await stored(newPage)).toBe("dark");
  expect(await newPage.evaluate(() => localStorage.getItem("pidone.language"))).toBe("en");
  await newPage.evaluate(() => localStorage.clear());
  await newPage.emulateMedia({ colorScheme: "dark" });
  await newPage.reload();
  await applied(newPage, "dark");
  expect(await stored(newPage)).toBeNull();
  expect(service.calls).toEqual([]);
  expect(await read(request, "/api/model-settings")).toEqual(preferences);
});

for (const [system, fixed, scheme] of [["dark", null, "dark"], ["light", "dark", "dark"], ["dark", "light", "light"]] as const) {
  test(`built first frames: ${system} system, ${fixed ?? "no saved preference"}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: system });
    if (fixed) {
      await page.goto(project);
      const dialog = await appearance(page);
      await pick(dialog, zh, fixed);
      expect(await stored(page)).toBe(fixed);
    }

    // Keep the production module in-flight long enough to observe the painted
    // canvas with no React content. The document and stylesheet are unmodified.
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let moduleRequested = false;
    await page.route(/\/assets\/[^/]+\.js(?:\?.*)?$/, async route => {
      moduleRequested = true;
      await gate;
      await route.continue();
    });
    type Frame = { at: number; theme: string | null; colorScheme: string; canvas: string; header: string | null };
    await page.addInitScript(() => {
      const frames: Frame[] = [];
      Object.assign(window, { pidoneThemeFrames: frames });
      let contentFrames = 0;
      const sample = (at: number) => {
        const root = document.documentElement;
        const header = document.querySelector<HTMLElement>(".project-header");
        const visible = header?.getBoundingClientRect().height ? header : null;
        if (root) {
          const style = getComputedStyle(root);
          frames.push({ at, theme: root.getAttribute("data-theme"), colorScheme: style.colorScheme,
            canvas: style.backgroundColor, header: visible ? getComputedStyle(visible).backgroundColor : null });
        }
        if (visible) contentFrames++;
        if (contentFrames < 6) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    const samples = () => page.evaluate(() => (window as unknown as { pidoneThemeFrames: Frame[] }).pidoneThemeFrames);
    let painted: string[] = [];
    try {
      const response = await page.goto(project, { waitUntil: "commit" });
      expect(response?.ok(), `navigation returned ${response?.status()}`).toBe(true);
      await expect.poll(() => moduleRequested).toBe(true);
      await expect.poll(async () => (await samples()).length).toBeGreaterThanOrEqual(2);
      await expect(page.locator(".project-header")).toHaveCount(0);
      const bitmap = await capture(page, info, "initial-canvas");
      // Sample pixels of the compositor's screenshot, not just declarations.
      painted = await page.evaluate(async base64 => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), s => s.charCodeAt(0))], { type: "image/png" }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        return [0.1, 0.5, 0.9].map(fraction => {
          const pixel = ctx.getImageData(Math.floor(bitmap.width * fraction), Math.floor(bitmap.height * fraction), 1, 1).data;
          return `rgb(${[...pixel].slice(0, 3).join(", ")})`;
        });
      }, bitmap.toString("base64"));
    } finally {
      release();
    }
    await expect(page.locator(".project-header")).toBeVisible();
    await expect.poll(async () => (await samples()).filter(frame => frame.header !== null).length).toBe(6);
    const frames = await samples();
    const firstContent = frames.findIndex(frame => frame.header !== null);
    await measurements(info, "first-frames", { system, saved: await stored(page), scheme,
      paint: await page.evaluate(() => performance.getEntriesByType("paint").map(({ name, startTime }) => ({ name, startTime }))),
      assets: await page.locator('script[src^="/assets/"],link[href^="/assets/"]').evaluateAll(items => items.map(el => el.getAttribute("src") ?? el.getAttribute("href"))),
      painted, firstContent, frames,
    });
    expect(firstContent).toBeGreaterThan(0);
    expect(await stored(page)).toBe(fixed);
    for (const pixel of painted) expectCanvas(pixel, scheme);
    for (const frame of frames) {
      expect(frame.theme).toBe(scheme);
      expect(frame.colorScheme).toBe(scheme);
      expectCanvas(frame.canvas, scheme);
      if (frame.header !== null) expectCanvas(frame.header, scheme);
    }
    await capture(page, info, "loaded-content-reference");
  });
}

for (const failure of ["getItem", "setItem"] as const) {
  test(`storage ${failure} failure keeps a usable document-local selection`, async ({ page }) => {
    await page.addInitScript(({ key, method }) => {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function (name: string, value?: string) {
        if (this === localStorage && key === name) throw new DOMException("Controlled theme storage failure", "SecurityError");
        return Reflect.apply(original, this, value === undefined ? [name] : [name, value]);
      };
    }, { key: storageKey, method: failure });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(project);
    await applied(page, "light");
    const dialog = await appearance(page);
    await expect(radio(dialog, zh, "auto")).toBeChecked();
    await pick(dialog, zh, "dark");
    await applied(page, "dark");
    const warning = panel(dialog, zh).getByRole("status").filter({ hasText: /仅在当前页面有效/ });
    await expect(warning).toBeVisible();
    await dismiss(page, dialog);
    const reopened = await appearance(page);
    await expect(radio(reopened, zh, "dark")).toBeChecked();
    await expect(warning).toBeVisible();
    await page.reload();
    await applied(page, "light");
    await expect(radio(await appearance(page), zh, "auto")).toBeChecked();
  });
}

// For the representative WCAG AA samples, composite actual translucent CSS
// layers over the nearest opaque ancestor rather than comparing raw tokens.
async function contrast(sample: Locator, edge?: "outlineColor" | "borderTopColor") {
  return sample.evaluate((el, edge) => {
    function rgb(value: string) {
      // Convert all CSS colors (including color-mix/oklab) to sRGB without
      // inserting an element or altering the tested style.
      const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    }
    const over = (top: number[], base: number[]) => base.map((channel, i) =>
      (top[3]! / 255) * top[i]! + (1 - top[3]! / 255) * channel);
    const luminance = (color: number[]) => color.slice(0, 3).map(channel => {
      const s = channel / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i]!, 0);
    const layers: number[][] = [];
    for (let parent: Element | null = edge ? el.parentElement : el; parent; parent = parent.parentElement) {
      const layer = rgb(getComputedStyle(parent).backgroundColor);
      layers.push(layer);
      if (layer[3] === 255) break;
    }
    if (layers.at(-1)?.[3] !== 255) throw new Error("No opaque workbench paint underneath contrast sample");
    const bg = layers.reduceRight((base, top) => over(top, base), [0, 0, 0, 255]).slice(0, 3);
    const style = getComputedStyle(el);
    const fg = over(rgb(style[edge ?? "color"]), bg);
    const [low, high] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
    return { ratio: (high! + 0.05) / (low! + 0.05), fg, bg };
  }, edge);
}

async function assertContrast(sample: Locator, edge?: "outlineColor" | "borderTopColor") {
  const measured = await contrast(sample, edge);
  expect(measured.ratio, JSON.stringify(measured)).toBeGreaterThanOrEqual(edge ? 3 : 4.5);
  return measured;
}

async function noOverflow(surface: Locator) {
  expect(await surface.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await surface.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}

function sample(dialog: Locator, names: Copy, mode: Mode) {
  return optionLabel(dialog, names, mode).locator(".appearance-sample");
}

for (const language of ["zh", "en"] as const) for (const width of [360, 390]) {
  test.describe(`appearance on ${language} ${width}px touch`, () => {
    test.use({ locale: language === "en" ? "en-US" : "zh-CN", viewport: { width, height: 800 }, hasTouch: true });
    test("touch thumbnails, keyboard selection and category strip stay reachable", async ({ page }, info) => {
      const names = copy[language];
      await page.emulateMedia({ colorScheme: "light" });
      await page.goto(project);
      const dialog = await settings(page, names);
      const strip = dialog.getByRole("tablist");
      await expect(strip).toHaveAttribute("aria-orientation", "horizontal");
      const models = tab(dialog, names.models), about = tab(dialog, names.about), theme = tab(dialog, names.appearance);
      await models.press("End");
      await expect(about).toBeFocused();
      await expect(about).toBeInViewport({ ratio: .98 });
      await expect.poll(() => strip.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
      await page.keyboard.press("Home");
      await expect(models).toBeInViewport({ ratio: .98 });
      await expect.poll(() => strip.evaluate(el => el.scrollLeft)).toBeLessThanOrEqual(1);
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
      await expect(theme).toBeFocused();
      await expect(theme).toBeInViewport({ ratio: .98 });
      await expect(theme).toHaveAttribute("aria-selected", "true");
      const content = panel(dialog, names);
      await expect(content.getByRole("group", { name: names.theme, exact: true })).toHaveAccessibleDescription(/首页.*项目|home page.*all projects/);
      await expect(content.getByRole("radio")).toHaveCount(3);
      await expect(sample(dialog, names, "auto").locator("svg")).toHaveCount(2);
      const boxes = await Promise.all((["auto", "light", "dark"] as const).map(mode => sample(dialog, names, mode).boundingBox()));
      await expect(radio(dialog, names, "auto")).toBeChecked();
      await expect(content.getByRole("status").filter({ hasText: /浅色.*随系统|Light.*with your system/ })).toBeInViewport();
      await noOverflow(content);
      await noOverflow(dialog);
      await capture(page, info, "appearance-light");
      await sample(dialog, names, "dark").tap();
      await applied(page, "dark");
      await expect(radio(dialog, names, "dark")).toBeChecked();
      await expect(content.getByRole("status").filter({ hasText: /固定.*暗色|Dark.*Does not change/ })).toBeInViewport();
      await capture(page, info, "appearance-dark");
      expect(await Promise.all((["auto", "light", "dark"] as const).map(mode => sample(dialog, names, mode).boundingBox()))).toEqual(boxes);
      await optionLabel(dialog, names, "light").getByText(names.light, { exact: true }).tap();
      await applied(page, "light");
      await radio(dialog, names, "light").press("ArrowRight");
      await expect(radio(dialog, names, "dark")).toBeFocused();
      await expect(radio(dialog, names, "dark")).toBeChecked();
      await expect(sample(dialog, names, "dark")).toHaveCSS("outline-style", "solid");
      await applied(page, "dark");
      await page.keyboard.press("ArrowLeft");
      await applied(page, "light");
      await expect(radio(dialog, names, "light")).toBeChecked();
      await noOverflow(content);
      await noOverflow(dialog);
      await dismiss(page, dialog, names);
    });
  });
}

async function scrollToReadingPosition(page: Page, pane: Locator, top: number) {
  await pane.evaluate((el, top) => { el.scrollTop = top; }, top);
  await paint(page); // let the real scroll event update the pane's reading state
  const actual = await pane.evaluate(el => el.scrollTop);
  expect(actual).toBeGreaterThan(0);
  return actual;
}

for (const language of ["zh", "en"] as const) {
  test.describe(`${language} desktop split`, () => {
    test.use({ locale: language === "en" ? "en-US" : "zh-CN", viewport: { width: 1440, height: 900 } });
    test("switching in flight keeps both panes, draft, filters, attachments and live updates", async ({ page, request }, info) => {
      const names = copy[language];
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      const { main } = await seedScroll(request);
      const { tasks } = await read<{ tasks: Task[] }>(request, "/__test/completed-board/inline-fill", {});
      const { task: activeTask } = await read<{ task: Task }>(request, "/__test/live/setup", {});
      const active = `${chatApi}/tasks/${activeTask.id}`;
      const activity = `/__test/activity/${main}`;
      const fixtureCommand = `fixture:activity:${main}`;
      const draft = "Unsent theme continuity draft";
      const liveBefore = "Theme live before switch · ";
      const liveAfter = "Theme live after switch";
      await read(request, "/__test/activity/enable", { sessionId: main });
      const sends: string[] = [], cancellations: string[] = [];
      let documents = 0, eventConnections = 0;
      page.on("request", req => {
        const path = new URL(req.url()).pathname;
        if (req.resourceType() === "document") documents++;
        if (path === `${chatApi}/events`) eventConnections++;
        if (req.method() === "POST" && path === `${chatApi}/sessions/${main}/messages`) sends.push(path);
        if (req.method() === "POST" && /\/(stop|abort|cancel)$/.test(path)) cancellations.push(path);
      });
      try {
        const connected = page.waitForResponse(res => new URL(res.url()).pathname === `${chatApi}/events` && res.ok());
        await page.goto(`${project}?chat=${main}`);
        await connected;
        const chat = page.locator(".workspace-chat");
        const board = page.getByRole("region", { name: names.board, exact: true });
        await expect(messages(page)).toContainText("Scroll A 44");
        await page.getByRole("button", { name: names.split, exact: true }).click();
        await expect(board).toBeVisible();
        await expect(chat).toBeVisible();
        const search = page.getByRole("searchbox", { name: names.search, exact: true });
        await search.fill("board-history");
        await expect(board.locator(".task-card")).toHaveCount(tasks.length - 5);
        await editor(page).fill(fixtureCommand);
        await page.getByRole("button", { name: names.send, exact: true }).click();
        await expect.poll(async () => (await read<{ ready: boolean }>(request, activity)).ready).toBe(true);
        await read(request, activity, { kind: "delta", text: liveBefore });
        await expect(messages(page).locator(".streaming")).toContainText(liveBefore.trim());
        await editor(page).fill(draft);
        await page.getByLabel(names.attach, { exact: true }).setInputFiles({ name: "theme-pending.txt", mimeType: "text/plain", buffer: Buffer.from("Unsent synthetic attachment") });
        const pending = page.getByRole("button", { name: `${names.remove} theme-pending.txt`, exact: true });
        await expect(pending).toBeVisible();
        const chatTop = await scrollToReadingPosition(page, messages(page), 420);
        const boardTop = await scrollToReadingPosition(page, board, 280);
        const layout = await Promise.all([chat.boundingBox(), board.boundingBox()]);
        const session = await chat.locator(".session-trigger").innerText();
        const messageIDs = await messages(page).locator("[data-message-id]").evaluateAll(rows => rows.map(row => row.getAttribute("data-message-id")));
        const timeOrigin = await page.evaluate(() => performance.timeOrigin);
        const connections = eventConnections;
        const beforeTask = await read<Task>(request, active);
        await page.mouse.move(0, 0);
        await capture(page, info, "split-light");

        const body = messages(page).getByText(/Scroll A 03/);
        const runningState = chat.locator('.reply-activity[data-status="running"] .reply-activity-slot span').first();
        const card = board.locator(".task-card").first();
        const title = card.locator(".card-open");
        const tag = card.getByRole("button", { name: /board-history/ });
        const badge = card.locator(".badge");
        const badgeText = await badge.innerText();
        const tagTone = (await tag.getAttribute("class"))?.match(/tag-tone-\d+/)?.[0];
        expect(tagTone).toBeDefined();
        const light = { body: await assertContrast(body), state: await assertContrast(runningState), title: await assertContrast(title), tag: await assertContrast(tag), badge: await assertContrast(badge) };
        const dialog = await appearance(page, names);
        const current = panel(dialog, names).locator(".appearance-current");
        const auto = sample(dialog, names, "auto");
        await expect(auto).toHaveCSS("outline-style", "none");
        const surface = await background(dialog);
        const miniature = await auto.locator(".mini-workspace").evaluateAll(items => items.map(item => getComputedStyle(item).fill));
        const settingsLight = { body: await assertContrast(panel(dialog, names).locator(".appearance-scope")), state: await assertContrast(current), selected: await assertContrast(auto, "borderTopColor") };
        const darkPreview = sample(dialog, names, "dark");
        const restBorder = await darkPreview.evaluate(el => getComputedStyle(el).borderColor);
        await darkPreview.hover();
        await expect.poll(() => darkPreview.evaluate(el => getComputedStyle(el).borderColor)).not.toBe(restBorder);
        await page.mouse.move(0, 0);
        await capture(page, info, "appearance-light");
        await darkPreview.click();
        await applied(page, "dark");
        await expect(radio(dialog, names, "dark")).toBeChecked();
        await expect(radio(dialog, names, "auto")).not.toBeChecked();
        await expect(dialog).not.toHaveCSS("background-color", surface);
        expectCanvas(await background(dialog), "dark");
        await expect(tab(dialog, names.appearance)).toHaveAttribute("aria-selected", "true");
        expect(await auto.locator(".mini-workspace").evaluateAll(items => items.map(item => getComputedStyle(item).fill))).toEqual(miniature);
        await page.mouse.move(0, 0);
        await capture(page, info, "appearance-dark");
        // A selected card has a border even with pointer input; the separate
        // focus outline is demonstrated with real keyboard navigation.
        await expect(darkPreview).toHaveCSS("outline-style", "none");
        await radio(dialog, names, "dark").press("ArrowLeft");
        await page.keyboard.press("ArrowRight");
        await expect(radio(dialog, names, "dark")).toBeFocused();
        await expect(darkPreview).toHaveCSS("outline-style", "solid");
        const settingsDark = { body: await assertContrast(panel(dialog, names).locator(".appearance-scope")), state: await assertContrast(current), selected: await assertContrast(darkPreview, "borderTopColor"), focus: await assertContrast(darkPreview, "outlineColor") };
        await dismiss(page, dialog, names);
        await page.mouse.move(0, 0);
        await paint(page);
        await expect(pending).toBeVisible();
        await expect(editor(page)).toHaveText(draft);
        await expect(search).toHaveValue("board-history");
        await expect(board.locator(".task-card")).toHaveCount(tasks.length - 5);
        expect(await chat.locator(".session-trigger").innerText()).toBe(session);
        expect(await messages(page).locator("[data-message-id]").evaluateAll(rows => rows.map(row => row.getAttribute("data-message-id")))).toEqual(messageIDs);
        expect(await Promise.all([chat.boundingBox(), board.boundingBox()])).toEqual(layout);
        expect(await messages(page).evaluate(el => el.scrollTop)).toBeCloseTo(chatTop, 0);
        expect(await board.evaluate(el => el.scrollTop)).toBeCloseTo(boardTop, 0);
        expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
        expect(documents).toBe(1);
        expect(eventConnections).toBe(connections);
        expect(sends).toHaveLength(1);
        expect(cancellations).toEqual([]);
        expect(beforeTask.status).toBe("running");
        expect(await read<Task>(request, active)).toMatchObject({ status: "running", goalRevision: beforeTask.goalRevision });
        await expect(badge).toHaveText(badgeText);
        await expect(tag).toHaveClass(new RegExp(`\\b${tagTone}\\b`));
        const dark = { body: await assertContrast(body), state: await assertContrast(runningState), title: await assertContrast(title), tag: await assertContrast(tag), badge: await assertContrast(badge) };
        expect(light.body.bg).not.toEqual(dark.body.bg);
        await noOverflow(chat); // The board may have its own legitimate horizontal scroller.
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
        await capture(page, info, "split-dark");
        await measurements(info, "contrast", { light, dark, settingsLight, settingsDark });

        // Exercise the real broadcaster with a Task update while Main is
        // still active, then observe it through the already connected page.
        const label = "Theme task update after switch";
        await read(request, `/__test/live/${activeTask.id}/event`, { label });
        await expect(search).toHaveValue("board-history");
        await search.fill(activeTask.title);
        await expect(board.locator(`[data-task-id="${activeTask.id}"]`).getByTestId("card-log")).toContainText(label);
        await read(request, activity, { kind: "text", text: liveAfter });
        await expect(messages(page)).toContainText(liveAfter);
        await read(request, activity, { kind: "completed" });
        await expect(chat.locator('.reply-activity[data-status="completed"]')).toBeAttached();
        await expect(editor(page)).toHaveText(draft);
      } finally {
        if ((await read<{ ready: boolean }>(request, activity)).ready) await read(request, activity, { kind: "paused" });
        await read(request, "/__test/activity/disable", { sessionId: main });
        await request.post("/__test/completed-board/cleanup");
      }
    });
  });
}

test("model drafts, focused log and CodeMirror reader survive live system changes", async ({ page, request }, info) => {
  const writes: string[] = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (req.method() !== "GET" && /\/models(?:\/|$)|\/model-settings$/.test(path)) writes.push(path);
  });
  try {
    await read(request, "/__test/models/reset", { unconfigured: true });
    const before = await read<{ source: string; models: unknown[] }>(request, "/api/model-settings");
    expect(before).toMatchObject({ source: "unconfigured", models: [] });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(project);
    const dialog = await settings(page);
    const model = dialog.getByRole("textbox", { name: "模型 ID", exact: true });
    const key = dialog.getByLabel("API Key", { exact: true });
    await key.fill("theme-fixture-key-only");
    await model.fill("unsaved-theme-model");
    await tab(dialog, zh.appearance).click();
    await pick(dialog, zh, "dark");
    await applied(page, "dark");
    await pick(dialog, zh, "auto");
    await applied(page, "light");
    await tab(dialog, zh.models).click();
    await expect(key).toHaveValue("theme-fixture-key-only");
    await expect(model).toHaveValue("unsaved-theme-model");
    await model.evaluate((el: HTMLInputElement) => { el.focus(); el.setSelectionRange(2, 11); });
    await page.emulateMedia({ colorScheme: "dark" });
    await applied(page, "dark");
    await expect(model).toBeFocused();
    expect(await model.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([2, 11]);
    await expect(model).toHaveValue("unsaved-theme-model");
    await expect(key).toHaveValue("theme-fixture-key-only");

    // Compare the real fixture's service log tail, not any task log seeded by earlier tests.
    const tail = await request.get("/api/logs/tail");
    await expect(tail).toBeOK();
    const originalLog = await tail.text();
    expect(originalLog).toContain("browser fixture old output\n");
    await tab(dialog, "服务日志").click();
    const log = dialog.locator(".logs-output");
    await expect.poll(() => log.textContent()).toBe(originalLog);
    const logDark = await assertContrast(log);
    await log.focus();
    await page.emulateMedia({ colorScheme: "light" });
    await applied(page, "light");
    await expect(log).toBeFocused();
    expect(await log.textContent()).toBe(originalLog);
    expect((await assertContrast(log)).bg).not.toEqual(logDark.bg);
    await dismiss(page, dialog);
    const reopened = await settings(page);
    await expect(key).toHaveValue("");
    await expect(model).toHaveValue("");
    await dismiss(page, reopened);
    expect(writes).toEqual([]);
    expect(await read(request, "/api/model-settings")).toEqual(before);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("theme-fixture-key-only");
  } finally {
    await read(request, "/__test/models/reset", {});
  }

  await page.getByRole("button", { name: "项目文件", exact: true }).click();
  await page.getByRole("button", { name: "preview-dir", exact: true }).click();
  await page.getByRole("button", { name: "long.txt", exact: true }).click();
  const source = page.locator(".project-files-editor .cm-content");
  const scroller = page.locator(".project-files-editor .cm-scroller");
  await expect(source).toContainText("Reading line 1");
  await source.focus();
  const beforeReading = await scrollToReadingPosition(page, scroller, 10000);
  const visibleLine = () => source.locator(".cm-line").evaluateAll(lines => {
    const boundary = lines[0]?.closest(".cm-scroller")?.getBoundingClientRect();
    return lines.find(line => {
      const r = line.getBoundingClientRect();
      return !!boundary && r.top >= boundary.top + 16 && r.bottom <= boundary.bottom - 16;
    })?.textContent;
  });
  const marker = await visibleLine();
  expect(marker).toMatch(/^Reading line \d+$/);
  const readingLine = source.getByText(marker!, { exact: true });
  const lineNumber = page.locator(".project-files-editor .cm-lineNumbers").getByText(marker!.split(" ").at(-1)!, { exact: true });
  await expect(source).toHaveAttribute("contenteditable", "false");
  await expect(lineNumber).toBeInViewport();
  await expect(source).toBeFocused();
  await readingLine.dblclick({ position: { x: 15, y: 7 } });
  const selection = () => page.evaluate(() => {
    const selection = document.getSelection();
    return { text: selection?.toString(), anchor: selection?.anchorOffset, focus: selection?.focusOffset };
  });
  expect((await selection()).text).toBe("Reading");
  const selectedText = await selection();
  const codeLight = await assertContrast(readingLine);
  const gutterLight = await assertContrast(lineNumber);
  await page.emulateMedia({ colorScheme: "dark" });
  await applied(page, "dark");
  await expect(source).toBeFocused();
  await expect(readingLine).toBeInViewport();
  expect(await visibleLine()).toBe(marker);
  expect(await scroller.evaluate(el => el.scrollTop)).toBe(beforeReading);
  expect(await selection()).toEqual(selectedText);
  expect((await assertContrast(readingLine)).bg).not.toEqual(codeLight.bg);
  expect((await assertContrast(lineNumber)).bg).not.toEqual(gutterLight.bg);
  await page.keyboard.type("do not edit this file");
  await expect(readingLine).toHaveText(marker!);
  await capture(page, info, "project-file-reader-dark");
});

test("memory decisions, editable drafts and sandbox media are not changed by the theme", async ({ page, request }, info) => {
  const { id: sessionId } = await read<{ id: string }>(request, `${chatApi}/sessions`, { name: "Theme materials fixture" });
  const { remove } = await read<{ remove: MemoryProposal }>(request, "/__test/memory/proposal-cards", { sessionId, sample: "decisions" });
  const entry = await addMemory(request, { title: "Theme reading fixture", content: "Unchanged memory text" });
  const mutations: string[] = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (req.method() !== "GET" && /\/decision$|\/memory(?:\/|$)|\/questions\/[^/]+\/answer$/.test(path)) mutations.push(path);
  });
  try {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(`${project}?chat=${sessionId}`);
    const card = page.locator(`[data-memory-proposal="${remove.id}"]`);
    await expect(card.getByText("待确认", { exact: true })).toBeVisible();
    const button = card.getByRole("button", { name: "确认删除", exact: true });
    const dangerLight = await assertContrast(button);
    await button.focus();
    await page.emulateMedia({ colorScheme: "dark" });
    await applied(page, "dark");
    await expect(button).toBeFocused();
    await expect(card.getByText("待确认", { exact: true })).toBeVisible();
    expect((await assertContrast(button)).bg).not.toEqual(dangerLight.bg);
    await assertContrast(card.getByText("待确认", { exact: true }));
    await capture(page, info, "memory-proposal-dark");

    const input = editor(page);
    await input.fill("fixture:visual-preview");
    await page.getByRole("button", { name: zh.send, exact: true }).click();
    await page.getByRole("button", { name: "渲染效果", exact: true }).click();
    const preview = page.locator(".vp-html-card");
    const iframe = preview.locator("iframe");
    const frame = iframe.contentFrame();
    const draft = frame.locator("#reader-input");
    await draft.fill("Unsaved sandbox draft");
    await frame.getByRole("button", { name: "查看日志", exact: true }).click();
    await expect(frame.getByText("测试已通过", { exact: true })).toBeVisible();
    const image = frame.getByRole("img", { name: "示例", exact: true });
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    const media = () => image.evaluate((el: HTMLImageElement) => ({ url: el.currentSrc, filter: getComputedStyle(el).filter, width: el.naturalWidth }));
    const source = await iframe.getAttribute("src");
    const frameBefore = await media();
    const hostSurface = await background(preview.locator(".vp-dialog"));
    const question = page.locator('.question-card[aria-label="待回答的问题"]');
    await expect(question).toBeAttached();
    await draft.focus();
    await page.emulateMedia({ colorScheme: "light" });
    await applied(page, "light");
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("Unsaved sandbox draft");
    await expect(frame.locator("main")).toHaveCSS("color", "rgb(33, 44, 55)");
    await expect(frame.getByText("测试已通过", { exact: true })).toBeVisible();
    await expect(iframe).toHaveAttribute("src", source!);
    expect(await media()).toEqual(frameBefore);
    await expect(preview.locator(".vp-dialog")).not.toHaveCSS("background-color", hostSurface);
    const answer = question.getByRole("radio", { name: "右侧抽屉", exact: true });
    const supplement = question.getByRole("textbox", { name: "补充说明或文字回答", exact: true });
    await answer.check();
    await supplement.fill("Unsubmitted clarification");
    await page.emulateMedia({ colorScheme: "dark" });
    await applied(page, "dark");
    await expect(answer).toBeChecked();
    await expect(supplement).toBeFocused();
    await expect(supplement).toHaveValue("Unsubmitted clarification");

    await page.getByRole("button", { name: "记忆库", exact: true }).click();
    await entryRow(page, entry.id).click();
    const memory = page.getByRole("dialog", { name: "编辑记忆", exact: true });
    const memoryTitle = memory.getByRole("textbox", { name: "标题", exact: true });
    await memoryTitle.fill("Unpersisted memory title");
    await page.emulateMedia({ colorScheme: "light" });
    await applied(page, "light");
    await expect(memoryTitle).toBeFocused();
    await expect(memoryTitle).toHaveValue("Unpersisted memory title");
    await expect(memory.getByRole("textbox", { name: "正文", exact: true })).toHaveText("Unchanged memory text");
    expect(mutations).toEqual([]);
  } finally {
    expect((await request.delete(`${memoryApi}/${entry.id}`, { data: { expectedVersion: entry.version } })).status()).toBe(204);
  }
});

test("the task review keeps the selected version, focus and evidence during system changes", async ({ page, request }, info) => {
  const { tasks } = await read<{ tasks: Task[] }>(request, "/__test/task-identifiers/setup", {});
  const task = tasks.find(task => task.status === "pending_review")!;
  const writes: string[] = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (req.method() !== "GET" && path.startsWith(`${chatApi}/tasks/${task.id}/`)) writes.push(path);
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(project);
  await page.locator(`.task-card[data-task-id="${task.id}"] .card-open`).click();
  const detail = page.getByRole("dialog", { name: "Task 详情", exact: true });
  const review = detail.getByRole("tab", { name: "验收", exact: true });
  const summary = detail.getByText(task.deliverySummary!.summary, { exact: true });
  await expect(summary).toBeVisible();
  const initialVersion = detail.locator("[data-initial-review-revision]");
  const revision = await initialVersion.getAttribute("data-initial-review-revision");
  expect(revision).toBe(String(task.deliverySummary!.revision));
  const light = await assertContrast(summary);
  await review.focus();
  await page.emulateMedia({ colorScheme: "dark" });
  await applied(page, "dark");
  await expect(review).toBeFocused();
  await expect(review).toHaveAttribute("aria-selected", "true");
  await expect(initialVersion).toHaveAttribute("data-initial-review-revision", revision!);
  await expect(summary).toBeVisible();
  expect((await assertContrast(summary)).bg).not.toEqual(light.bg);
  expect(writes).toEqual([]);
  await noOverflow(detail);
  await capture(page, info, "task-review-dark");
});
