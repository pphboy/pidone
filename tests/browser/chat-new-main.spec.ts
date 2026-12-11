import { test, expect, type APIRequestContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { ChatSession, Snapshot, Task } from "../../src/shared/contracts.js";
import { trackChatFixtureTasks } from "./chat-task.fixture";

const trackChatTask = trackChatFixtureTasks();

const input = (page: Page) => page.locator("#chat-draft");
const newMainButton = (page: Page) => page.locator(".deck-controls .new-main-button");
const listCreateButton = (page: Page) =>
  page.locator(".session-picker").getByRole("button", { name: "新建 Main 会话" });
const stopButton = (page: Page) =>
  page.getByRole("button", { name: "停止生成", exact: true });
const file = (name: string, value = "reference text") => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(value),
});

async function choose(
  page: Page,
  files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0],
) {
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "选择文件", exact: true }).click();
  await (await picker).setFiles(files);
}

async function createMain(request: APIRequestContext, name?: string) {
  const response = await request.post("/api/projects/P-000000000001/sessions", { data: name ? { name } : {} });
  expect(response.ok()).toBe(true);
  return (await response.json()) as ChatSession;
}

async function openStored(
  page: Page,
  session: ChatSession,
  options: { language?: "zh" | "en"; mac?: boolean; viewport?: { width: number; height: number } } = {},
) {
  if (options.viewport) await page.setViewportSize(options.viewport);
  if (options.language)
    await page.addInitScript(
      (language) => localStorage.setItem("pidone.language", language),
      options.language,
    );
  if (options.mac)
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "platform", {
        configurable: true,
        get: () => "MacIntel",
      });
    });
  await page.addInitScript((id) => {
    localStorage.setItem(
      "pidone-ui:P-000000000001",
      JSON.stringify({
        state: {
          sessionId: id,
          expanded: true,
          height: 520,
          drafts: {},
          offset: { x: 0, y: 0 },
        },
        version: 0,
      }),
    );
  }, session.id);
  await page.goto("/projects/P-000000000001");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Chat", exact: true })
    .click();
  await expect(input(page)).toBeVisible();
}

async function currentSessionId(page: Page) {
  return await page.evaluate(() => {
    const raw = localStorage.getItem("pidone-ui:P-000000000001");
    return raw
      ? (JSON.parse(raw) as { state: { sessionId: string | null } }).state.sessionId
      : null;
  });
}

async function waitForNewSession(page: Page, previous: string) {
  await expect.poll(() => currentSessionId(page)).not.toBe(previous);
  const id = await currentSessionId(page);
  expect(id).not.toBeNull();
  return id!;
}

async function snapshot(request: APIRequestContext) {
  return (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as Snapshot;
}

async function messagesOf(request: APIRequestContext, sessionId: string) {
  const response = await request.get(`/api/projects/P-000000000001/sessions/${sessionId}/messages`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as unknown[];
}

async function assertBlankMain(
  page: Page,
  request: APIRequestContext,
  sessionId: string,
) {
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveJSProperty("textContent", "");
  await expect(page.locator(".empty-chat")).toBeVisible();
  const data = await snapshot(request);
  const created = data.sessions.find((row) => row.id === sessionId);
  expect(created).toMatchObject({ id: sessionId, target: "main", taskId: null });
  expect(await messagesOf(request, sessionId)).toEqual([]);
  const runs = await (
    await request.get(`/__test/chat/${sessionId}/inputs`)
  ).json();
  expect(runs).toEqual([]);
}

function trackWrites(page: Page) {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") writes.push(new URL(request.url()).pathname);
  });
  return writes;
}

async function openSessions(page: Page) {
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
}

async function controlStyle(control: Locator) {
  return control.evaluate((element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return {
      color: style.color,
      backgroundColor: style.backgroundColor,
      borderColor: style.borderColor,
      borderWidth: style.borderWidth,
      borderRadius: style.borderRadius,
      outlineStyle: style.outlineStyle,
      width: box.width,
      height: box.height,
      top: box.top,
      bottom: box.bottom,
    };
  });
}

type ControlStyle = Awaited<ReturnType<typeof controlStyle>>;

const containerStyle = (style: ControlStyle) => ({
  color: style.color,
  backgroundColor: style.backgroundColor,
  borderColor: style.borderColor,
  borderWidth: style.borderWidth,
  borderRadius: style.borderRadius,
  outlineStyle: style.outlineStyle,
  width: style.width,
  height: style.height,
});

async function iconStyle(control: Locator) {
  return control.locator("svg.lucide").evaluate((element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return {
      color: style.color,
      stroke: style.stroke,
      fill: style.fill,
      width: box.width,
      height: box.height,
      widthAttribute: element.getAttribute("width"),
      heightAttribute: element.getAttribute("height"),
      classes: element.getAttribute("class") ?? "",
    };
  });
}

/**
 * Wait for the CSS background transition to settle by watching the computed
 * style, without a fixed sleep.
 */
async function settledControlStyle(control: Locator) {
  let sample = "";
  await expect
    .poll(
      async () => {
        const style = await controlStyle(control);
        const current = `${style.color}|${style.backgroundColor}`;
        const settled = current === sample;
        sample = current;
        return settled;
      },
      { intervals: [100, 150, 200] },
    )
    .toBe(true);
  return controlStyle(control);
}

/**
 * The new Main control must reuse the ghost styling of the visible header
 * controls: transparent default, identical icon color, shape and hit area,
 * matching hover feedback, and a clean restore once the pointer leaves.
 */
async function expectSharedGhostStyling(
  page: Page,
  button: Locator,
  references: Locator[],
  info: TestInfo,
  screenshot: string,
  hoverScreenshot?: string,
) {
  // Park the pointer away from the header and make sure no keyboard focus keeps
  // the control in its hover/focus presentation.
  await page.mouse.move(1, 1);
  await expect(button).not.toBeFocused();

  const base = await controlStyle(button);
  const icon = await iconStyle(button);
  expect(base.backgroundColor).toBe("rgba(0, 0, 0, 0)");
  expect(base.outlineStyle).toBe("none");
  expect(base.width).toBeGreaterThanOrEqual(26);
  expect(base.height).toBeGreaterThanOrEqual(26);
  // Keep the original SquarePen glyph at 16px and inherit the shared icon color.
  expect(icon.classes).toContain("lucide-square-pen");
  expect(icon.widthAttribute).toBe("16");
  expect(icon.heightAttribute).toBe("16");
  expect(icon.width).toBeCloseTo(16, 1);
  expect(icon.height).toBeCloseTo(16, 1);
  expect(icon.fill).toBe("none");

  for (const reference of references) {
    const expected = await controlStyle(reference);
    expect(containerStyle(base)).toEqual(containerStyle(expected));
    expect(base.top).toBeCloseTo(expected.top, 1);
    expect(base.bottom).toBeCloseTo(expected.bottom, 1);
    const referenceIcon = await iconStyle(reference);
    expect(icon.color).toBe(expected.color);
    expect(icon.stroke).toBe(expected.color);
    expect(referenceIcon.color).toBe(expected.color);
    expect(referenceIcon.stroke).toBe(expected.color);
  }

  await page.screenshot({ path: info.outputPath(screenshot) });

  for (const reference of references) {
    await reference.hover();
    const hovered = await settledControlStyle(reference);
    expect(hovered.backgroundColor).not.toBe(base.backgroundColor);
    expect(hovered.color).not.toBe(base.color);
    await button.hover();
    await expect
      .poll(async () => {
        const style = await controlStyle(button);
        return { color: style.color, backgroundColor: style.backgroundColor };
      })
      .toEqual({ color: hovered.color, backgroundColor: hovered.backgroundColor });
    expect((await iconStyle(button)).color).toBe(hovered.color);
  }
  if (hoverScreenshot) await page.screenshot({ path: info.outputPath(hoverScreenshot) });

  // Moving the pointer away without focus restores the transparent default.
  await page.mouse.move(1, 1);
  await expect
    .poll(async () => {
      const style = await controlStyle(button);
      return {
        color: style.color,
        backgroundColor: style.backgroundColor,
        outlineStyle: style.outlineStyle,
      };
    })
    .toEqual({
      color: base.color,
      backgroundColor: base.backgroundColor,
      outlineStyle: base.outlineStyle,
    });
  await expect(button).not.toBeFocused();
}

/** The long identity must stay clear of the header controls in narrow layouts. */
async function expectIdentityClearOf(page: Page, control: Locator) {
  const identity = (await page.locator(".deck-identity").boundingBox())!;
  const box = (await control.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(identity.x + identity.width - 0.5);
}

async function selectFromList(
  page: Page,
  id: string,
  category: "main" | "task" = "main",
) {
  await openSessions(page);
  await page
    .getByRole("tab", {
      name: category === "main" ? "Main 讨论" : "Task 会话",
      exact: true,
    })
    .click();
  await page.locator(`button[data-session-id="${id}"]`).click();
}

async function installShortcutProbe(page: Page) {
  await page.evaluate(() => {
    const holder = window as unknown as {
      __shortcutProbe?: Record<string, unknown>;
      __shortcutPrevented?: boolean;
    };
    holder.__shortcutProbe = undefined;
    holder.__shortcutPrevented = undefined;
    let captured = false;
    const listener = (event: KeyboardEvent) => {
      if (captured || !event.altKey || (event.code !== "KeyN" && event.key.toLowerCase() !== "n"))
        return;
      captured = true;
      holder.__shortcutProbe = {
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        repeat: event.repeat,
      };
      // Microtasks run after the full event dispatch, so this reflects
      // whether any later window listener prevented the shortcut.
      queueMicrotask(() => {
        holder.__shortcutPrevented = event.defaultPrevented;
      });
      window.removeEventListener("keydown", listener);
    };
    window.addEventListener("keydown", listener);
  });
}

async function shortcutProbe(page: Page) {
  return await page.evaluate(() => {
    const holder = window as unknown as {
      __shortcutProbe?: Record<string, unknown>;
      __shortcutPrevented?: boolean;
    };
    return {
      event: holder.__shortcutProbe,
      prevented: holder.__shortcutPrevented,
    };
  });
}

async function boardSearch(page: Page) {
  const search = page.getByRole("searchbox", { name: "搜索任务" });
  if (!(await search.isVisible()))
    await page.getByRole("button", { name: "展开任务搜索" }).click();
  await expect(search).toBeVisible();
  return search;
}

test("header icon opens a blank Main and preserves source draft, references, attachments and background work", async ({
  page,
  request,
}, info) => {
  const original = await createMain(request, "保留原会话与后台回复");
  await openStored(page, original);
  const editor = input(page);
  await editor.fill("原会话草稿");
  await editor.pressSequentially(" @READ");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText(
    "README.md",
  );
  await editor.press("Enter");
  await expect(editor.locator(".chat-reference")).toHaveText("@README.md");
  await choose(page, [file("保留附件.txt")]);
  await expect(page.locator(".draft-file")).toContainText("保留附件.txt");

  const started = await request.post(`/api/projects/P-000000000001/sessions/${original.id}/messages`, {
    data: { content: "fixture:chat:slow" },
  });
  expect(started.ok()).toBe(true);
  await expect(stopButton(page)).toBeVisible();

  const tasksBefore = (await snapshot(request)).tasks.map((task) => task.id);
  const writes = trackWrites(page);
  try {
    await newMainButton(page).click();
    const createdId = await waitForNewSession(page, original.id);
    await assertBlankMain(page, request, createdId);
    expect((await snapshot(request)).tasks.map((task) => task.id)).toEqual(
      tasksBefore,
    );
    expect(writes.filter((path) => /\/sessions\/[^/]+\/messages$/.test(path))).toEqual(
      [],
    );
    expect(writes.filter((path) => path.startsWith("/api/projects/P-000000000001/tasks"))).toEqual([]);

    await selectFromList(page, original.id);
    await expect(editor).toContainText("原会话草稿");
    await expect(editor.locator(".chat-reference")).toHaveText("@README.md");
    await expect(page.locator(".draft-file")).toContainText("保留附件.txt");
    await expect(stopButton(page)).toBeVisible();
    await page.screenshot({ path: info.outputPath("new-main-preserves-source.png") });
  } finally {
    await request.post(`/api/projects/P-000000000001/sessions/${original.id}/stop`);
  }
});

test("header icon keyboard activation and the shortcut both create from Task Chat without changing the Task", async ({
  page,
  request,
}) => {
  const setup = (await (
    await request.post("/__test/chat/task", { data: { status: "paused" } })
  ).json()) as { task: Task; session: ChatSession };
  trackChatTask(setup.task.id);
  await openStored(page, setup.session);
  const editor = input(page);
  await editor.fill("Task 原草稿");
  const before = {
    task: (await (await request.get(`/api/projects/P-000000000001/tasks/${setup.task.id}`)).json()) as Task,
    messages: await messagesOf(request, setup.session.id),
    tasks: (await snapshot(request)).tasks.map((task) => task.id),
  };
  const writes = trackWrites(page);

  await newMainButton(page).focus();
  await expect(newMainButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  const firstId = await waitForNewSession(page, setup.session.id);
  await assertBlankMain(page, request, firstId);

  await selectFromList(page, setup.session.id, "task");
  await expect(editor).toContainText("Task 原草稿");
  await installShortcutProbe(page);
  await page.keyboard.press("Control+Alt+n");
  const probe = await shortcutProbe(page);
  expect(probe.event).toMatchObject({
    key: "n",
    code: "KeyN",
    ctrlKey: true,
    metaKey: false,
    altKey: true,
    shiftKey: false,
  });
  const secondId = await waitForNewSession(page, setup.session.id);
  await assertBlankMain(page, request, secondId);

  const afterTask = (await (
    await request.get(`/api/projects/P-000000000001/tasks/${setup.task.id}`)
  ).json()) as Task;
  expect(afterTask).toMatchObject({
    id: before.task.id,
    status: before.task.status,
    phase: before.task.phase,
    originMainSessionId: before.task.originMainSessionId,
    worktree: before.task.worktree,
    baseSha: before.task.baseSha,
    commitSha: before.task.commitSha,
    mergeSha: before.task.mergeSha,
  });
  expect(await messagesOf(request, setup.session.id)).toEqual(before.messages);
  expect((await snapshot(request)).tasks.map((task) => task.id)).toEqual(
    before.tasks,
  );
  expect(writes.filter((path) => /\/sessions\/[^/]+\/messages$/.test(path))).toEqual(
    [],
  );
  expect(writes.filter((path) => path.startsWith("/api/projects/P-000000000001/tasks"))).toEqual([]);
});

test("shortcut from split Chat keeps 320px width and the focused right-hand view", async ({
  page,
  request,
}, info) => {
  const name = "并排原会话的长标题需要保留完整名称".repeat(5);
  const original = await createMain(request, name);
  await openStored(page, original, { viewport: { width: 1440, height: 900 } });
  const editor = input(page);
  await editor.fill("并排保留的草稿");
  await choose(page, [file("并排保留.txt")]);
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const split = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await expect(split).toBeVisible();
  await split.focus();
  for (let index = 0; index < 3; index++) await split.press("ArrowLeft");
  await expect(split).toHaveAttribute("aria-valuenow", "320");

  const title = page.locator(".deck-context b");
  await expect(title).toHaveText(name);
  await expect(title).toHaveAttribute("title", name);
  const titleMetrics = await title.evaluate((element) => ({
    overflow: element.scrollWidth > element.clientWidth,
    ellipsis: getComputedStyle(element).textOverflow,
    whiteSpace: getComputedStyle(element).whiteSpace,
  }));
  expect(titleMetrics).toEqual({
    overflow: true,
    ellipsis: "ellipsis",
    whiteSpace: "nowrap",
  });

  const search = await boardSearch(page);
  await search.fill("保留的右侧搜索词");
  await expect(search).toHaveValue("保留的右侧搜索词");
  await search.focus();
  await page.keyboard.press("Control+Alt+n");
  const createdId = await waitForNewSession(page, original.id);
  await assertBlankMain(page, request, createdId);

  await expect(page.locator(".workbench")).toHaveClass(/workbench-split/);
  await expect(split).toHaveAttribute("aria-valuenow", "320");
  await expect(page.locator(".board")).toBeVisible();
  await expect(search).toHaveValue("保留的右侧搜索词");
  const deck = (await page.locator(".command-deck").boundingBox())!;
  const button = (await newMainButton(page).boundingBox())!;
  expect(deck.width).toBeCloseTo(320, 0);
  expect(button.x).toBeGreaterThanOrEqual(deck.x);
  expect(button.x + button.width).toBeLessThanOrEqual(deck.x + deck.width + 0.5);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);

  await selectFromList(page, original.id);
  await expect(editor).toBeFocused();
  await expect(editor).toContainText("并排保留的草稿");
  await expect(page.locator(".draft-files")).toContainText("并排保留.txt");
  await expect(split).toHaveAttribute("aria-valuenow", "320");
  await expect(page.locator(".board")).toBeVisible();
  await expect(search).toHaveValue("保留的右侧搜索词");
  const hint = page.locator(".deck-head .new-main-hint");
  await expect(hint).toBeHidden();
  await page.keyboard.press("Tab");
  await newMainButton(page).focus();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText("新建 Main 会话 · Ctrl + Alt + N");
  const focusedDeck = (await page.locator(".command-deck").boundingBox())!;
  const identity = (await page.locator(".deck-identity").boundingBox())!;
  const focusedButton = (await newMainButton(page).boundingBox())!;
  const hintBox = (await hint.boundingBox())!;
  expect(focusedButton.y).toBeGreaterThanOrEqual(identity.y - 0.5);
  expect(focusedButton.y + focusedButton.height).toBeLessThanOrEqual(
    identity.y + identity.height + 0.5,
  );
  expect(hintBox.y).toBeGreaterThanOrEqual(identity.y + identity.height - 0.5);
  expect(focusedButton.x).toBeGreaterThanOrEqual(focusedDeck.x);
  expect(focusedButton.x + focusedButton.width).toBeLessThanOrEqual(
    focusedDeck.x + focusedDeck.width + 0.5,
  );
  expect(hintBox.x).toBeGreaterThanOrEqual(focusedDeck.x - 0.5);
  expect(hintBox.x + hintBox.width).toBeLessThanOrEqual(
    focusedDeck.x + focusedDeck.width + 0.5,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await newMainButton(page).hover();
  await expect(newMainButton(page)).toHaveAttribute(
    "title",
    "新建 Main 会话 · Ctrl + Alt + N",
  );
  await page.screenshot({ path: info.outputPath("new-main-split-320.png") });
});

test("360px standalone Chat keeps the entry reachable, hints visible and the long title truncated", async ({
  page,
  request,
}, info) => {
  const name = "360 窄屏下的长会话标题需要可查看全名".repeat(4);
  const original = await createMain(request, name);
  await openStored(page, original, { viewport: { width: 360, height: 720 } });
  const title = page.locator(".deck-context b");
  await expect(title).toHaveText(name);
  await expect(title).toHaveAttribute("title", name);
  const titleMetrics = await title.evaluate((element) => ({
    overflow: element.scrollWidth > element.clientWidth,
    ellipsis: getComputedStyle(element).textOverflow,
    whiteSpace: getComputedStyle(element).whiteSpace,
  }));
  expect(titleMetrics).toEqual({
    overflow: true,
    ellipsis: "ellipsis",
    whiteSpace: "nowrap",
  });

  const button = newMainButton(page);
  const list = page.locator(".deck-controls .session-list-toggle");
  await expect(button).toHaveAccessibleName("新建 Main 会话");
  await expect(button).toHaveAttribute(
    "title",
    "新建 Main 会话 · Ctrl + Alt + N",
  );
  await expect(button).toHaveAttribute("aria-keyshortcuts", "Control+Alt+N");
  const entryBox = (await button.boundingBox())!;
  const listBox = (await list.boundingBox())!;
  expect(entryBox.x + entryBox.width).toBeLessThanOrEqual(listBox.x + 0.5);
  expect(listBox.x - (entryBox.x + entryBox.width)).toBeLessThanOrEqual(8);
  expect(entryBox.y).toBeGreaterThanOrEqual(0);
  expect(entryBox.y + entryBox.height).toBeLessThanOrEqual(720);

  await page.keyboard.press("Tab");
  await button.focus();
  await expect(button).toBeFocused();
  expect(
    await button.evaluate(
      (element) => getComputedStyle(element).outlineStyle,
    ),
  ).not.toBe("none");
  const hint = page.locator(".deck-head .new-main-hint");
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText("新建 Main 会话 · Ctrl + Alt + N");
  const hintBox = (await hint.boundingBox())!;
  expect(hintBox.x).toBeGreaterThanOrEqual(0);
  expect(hintBox.x + hintBox.width).toBeLessThanOrEqual(360);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);

  await button.hover();
  await expect(button).toHaveAttribute(
    "title",
    "新建 Main 会话 · Ctrl + Alt + N",
  );
  await page.screenshot({ path: info.outputPath("new-main-360.png") });
  await page.keyboard.press("Space");
  const createdId = await waitForNewSession(page, original.id);
  await assertBlankMain(page, request, createdId);
});

test("the new Main header control shares the ghost styling of Split and the session list on desktop for Main and Task Chat", async ({
  page,
  request,
}, info) => {
  const original = await createMain(request, "共享顶栏的 Main 会话");
  await openStored(page, original);
  const controls = [
    page.locator(".deck-controls .split-toggle"),
    page.locator(".deck-controls .session-list-toggle"),
  ];
  await expectSharedGhostStyling(
    page,
    newMainButton(page),
    controls,
    info,
    "new-main-ghost-desktop.png",
    "new-main-ghost-desktop-hover.png",
  );

  const setup = (await (
    await request.post("/__test/chat/task", { data: { status: "paused" } })
  ).json()) as { task: Task; session: ChatSession };
  trackChatTask(setup.task.id);
  await openStored(page, setup.session);
  await expect(page.locator(".deck-recipient")).toHaveText(
    `TaskLead · ${setup.task.id.slice(0, 10)}`,
  );
  await expectSharedGhostStyling(
    page,
    newMainButton(page),
    controls,
    info,
    "new-main-ghost-task-desktop.png",
  );
});

test("the new Main header control keeps the shared ghost styling in a 320px split", async ({
  page,
  request,
}, info) => {
  const name = "并排原会话的长标题需要保留完整名称".repeat(5);
  const original = await createMain(request, name);
  await openStored(page, original, { viewport: { width: 1440, height: 900 } });
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const split = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await split.focus();
  for (let index = 0; index < 3; index++) await split.press("ArrowLeft");
  await expect(split).toHaveAttribute("aria-valuenow", "320");

  const button = newMainButton(page);
  await expectSharedGhostStyling(
    page,
    button,
    [
      page.locator(".deck-controls .split-toggle"),
      page.locator(".deck-controls .session-list-toggle"),
    ],
    info,
    "new-main-ghost-split-320.png",
  );
  await expectIdentityClearOf(page, button);
});

test("the new Main header control matches the visible ghost control at 360px", async ({
  page,
  request,
}, info) => {
  const name = "360 窄屏下的长会话标题需要可查看全名".repeat(4);
  const original = await createMain(request, name);
  await openStored(page, original, { viewport: { width: 360, height: 720 } });
  await expect(page.locator(".deck-controls .split-toggle")).toBeHidden();

  const button = newMainButton(page);
  await expectSharedGhostStyling(
    page,
    button,
    [page.locator(".deck-controls .session-list-toggle")],
    info,
    "new-main-ghost-360.png",
  );
  await expectIdentityClearOf(page, button);
});

test("a delayed failure keeps one request in flight and the source draft, then allows a manual retry", async ({
  page,
  request,
}) => {
  const original = await createMain(request, "创建失败时保留");
  await openStored(page, original);
  const editor = input(page);
  await editor.fill("失败时保留的草稿");
  await choose(page, [file("失败时保留.txt")]);
  const writes = trackWrites(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/api\/projects\/P-000000000001\/sessions$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await gate;
    return route.fulfill({
      status: 500,
      json: { message: "受控创建失败" },
    });
  });

  await newMainButton(page).click();
  await expect(newMainButton(page)).toBeDisabled();
  await page.keyboard.press("Control+Alt+n");
  await page.keyboard.press("Control+Alt+n");
  await openSessions(page);
  await expect(listCreateButton(page)).toBeDisabled();
  await page.keyboard.press("Control+Alt+n");
  expect(writes.filter((path) => path === "/api/projects/P-000000000001/sessions")).toHaveLength(1);

  release();
  await expect(page.getByRole("alert")).toContainText("受控创建失败");
  expect(await currentSessionId(page)).toBe(original.id);
  await expect(editor).toHaveText("失败时保留的草稿");
  await expect(page.locator(".draft-file")).toContainText("失败时保留.txt");
  await expect(newMainButton(page)).toBeEnabled();
  await expect(listCreateButton(page)).toBeEnabled();
  await page.getByRole("button", { name: "关闭会话列表", exact: true }).click();
  await page.unroute(/\/api\/projects\/P-000000000001\/sessions$/);

  await newMainButton(page).click();
  const createdId = await waitForNewSession(page, original.id);
  await assertBlankMain(page, request, createdId);
  expect(writes.filter((path) => path === "/api/projects/P-000000000001/sessions")).toHaveLength(2);
  expect(writes.filter((path) => /\/sessions\/[^/]+\/messages$/.test(path))).toEqual(
    [],
  );
  expect(writes.filter((path) => path.startsWith("/api/projects/P-000000000001/tasks"))).toEqual([]);
});

test("hidden Chat and blocking modals neither create nor intercept the shortcut", async ({
  page,
  request,
}) => {
  const original = await createMain(request, "隐藏与模态边界");
  await openStored(page, original);
  await input(page).fill("隐藏时保留的草稿");
  const writes = trackWrites(page);
  const sessions = () => writes.filter((path) => path === "/api/projects/P-000000000001/sessions");

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "任务看板", exact: true })
    .click();
  await expect(input(page)).toBeHidden();
  await installShortcutProbe(page);
  await page.keyboard.press("Control+Alt+n");
  await page.waitForTimeout(250);
  let probe = await shortcutProbe(page);
  expect(probe.event).toBeTruthy();
  expect(probe.prevented).toBe(false);
  expect(sessions()).toHaveLength(0);
  expect(await currentSessionId(page)).toBe(original.id);

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Chat", exact: true })
    .click();
  await expect(input(page)).toBeVisible();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "设置", exact: true });
  await expect(dialog).toBeVisible();
  await installShortcutProbe(page);
  await page.keyboard.press("Control+Alt+n");
  await page.waitForTimeout(250);
  probe = await shortcutProbe(page);
  expect(probe.event).toBeTruthy();
  expect(probe.prevented).toBe(false);
  expect(sessions()).toHaveLength(0);
  await expect(dialog).toBeVisible();
  expect(await currentSessionId(page)).toBe(original.id);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.evaluate(() => {
    const element = document.createElement("dialog");
    element.id = "fixture-native-modal";
    element.textContent = "受控原生模态";
    document.body.append(element);
    element.showModal();
  });
  await installShortcutProbe(page);
  await page.keyboard.press("Control+Alt+n");
  await page.waitForTimeout(250);
  probe = await shortcutProbe(page);
  expect(probe.event).toBeTruthy();
  expect(probe.prevented).toBe(false);
  expect(sessions()).toHaveLength(0);
  expect(await currentSessionId(page)).toBe(original.id);
  await page.evaluate(() => {
    document.querySelector<HTMLDialogElement>("#fixture-native-modal")?.close();
    document.querySelector("#fixture-native-modal")?.remove();
  });
});

test("IME, AltGraph, key repeat and dead keys do not create while normal search and send still work", async ({
  page,
  request,
}) => {
  const original = await createMain(request, "键盘边界");
  await openStored(page, original);
  const editor = input(page);
  const writes = trackWrites(page);
  const sessions = () => writes.filter((path) => path === "/api/projects/P-000000000001/sessions");

  await editor.focus();
  await page.evaluate(() =>
    document.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })),
  );
  await page.keyboard.press("Control+Alt+n");
  await page.waitForTimeout(100);
  expect(sessions()).toHaveLength(0);
  await page.evaluate(() =>
    document.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })),
  );

  await page.evaluate(() => {
    const event = new KeyboardEvent("keydown", {
      key: "n",
      code: "KeyN",
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "getModifierState", {
      value: (modifier: string) => modifier === "AltGraph",
    });
    window.dispatchEvent(event);
  });
  await page.evaluate(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "n",
        code: "KeyN",
        ctrlKey: true,
        altKey: true,
        repeat: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Dead",
        code: "Backquote",
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page.waitForTimeout(150);
  expect(sessions()).toHaveLength(0);

  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await page.keyboard.press("Control+k");
  const search = page.getByRole("searchbox", { name: "搜索任务" });
  await expect(search).toBeVisible();
  await expect(search).toBeFocused();
  await search.fill("");
  await page.keyboard.type("n 普通搜索");
  await expect(search).toHaveValue("n 普通搜索");
  expect(sessions()).toHaveLength(0);

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Chat", exact: true })
    .click();
  await editor.fill("普通 n 消息");
  await editor.press("Enter");
  await expect(
    page.locator(".message.user").filter({ hasText: "普通 n 消息" }),
  ).toBeVisible();
  await expect.poll(
    () => writes.filter((path) => /\/sessions\/[^/]+\/messages$/.test(path)).length,
  ).toBe(1);
  expect(sessions()).toHaveLength(0);
  expect(await currentSessionId(page)).toBe(original.id);

  await page.evaluate(() => {
    const element = document.createElement("div");
    element.id = "fixture-non-modal-dialog";
    element.setAttribute("role", "dialog");
    element.setAttribute("aria-modal", "false");
    element.setAttribute("aria-label", "受控非模态弹窗");
    element.textContent = "受控非模态弹窗";
    element.style.cssText = "position:fixed;right:0;bottom:0;pointer-events:none;";
    document.body.append(element);
    document.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
  });
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "任务看板", exact: true })
    .click();
  await expect(editor).toBeHidden();
  // The Chat key listener is gone here, so nothing observes this end event.
  await page.evaluate(() =>
    document.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true }),
    ),
  );
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Chat", exact: true })
    .click();
  await expect(editor).toBeVisible();
  await installShortcutProbe(page);
  await page.keyboard.press("Control+Alt+n");
  const probe = await shortcutProbe(page);
  expect(probe.event).toBeTruthy();
  expect(probe.prevented).toBe(true);
  const createdId = await waitForNewSession(page, original.id);
  await assertBlankMain(page, request, createdId);
  await page.evaluate(() =>
    document.querySelector("#fixture-non-modal-dialog")?.remove(),
  );
});

for (const locale of ["zh", "en"] as const) {
  test(`the header entry exposes a ${locale} accessible name, platform hint and visible focus`, async ({
    page,
    request,
  }, info) => {
    const original = await createMain(request, `Hint ${locale}`);
    await openStored(page, original, { language: locale });
    const label = locale === "zh" ? "新建 Main 会话" : "New Main conversation";
    const hint = `${label} · Ctrl + Alt + N`;
    const button = newMainButton(page);
    await expect(button).toHaveAccessibleName(label);
    await expect(button).toHaveAttribute("title", hint);
    await expect(button).toHaveAttribute("aria-keyshortcuts", "Control+Alt+N");
    await page.keyboard.press("Tab");
    await button.focus();
    await expect(button).toBeFocused();
    expect(
      await button.evaluate(
        (element) => getComputedStyle(element).outlineStyle,
      ),
    ).not.toBe("none");
    await expect(page.locator(".deck-head .new-main-hint")).toBeVisible();
    await expect(page.locator(".deck-head .new-main-hint")).toHaveText(hint);
    await button.hover();
    await expect(button).toHaveAttribute("title", hint);
    await page.screenshot({ path: info.outputPath(`new-main-hint-${locale}.png`) });
  });
}

test("macOS simulation uses Meta+Alt+N and rejects the Windows/Linux combination", async ({
  page,
  request,
}, info) => {
  const original = await createMain(request, "Mac 平台模拟");
  await openStored(page, original, { language: "en", mac: true });
  const button = newMainButton(page);
  await expect(button).toHaveAccessibleName("New Main conversation");
  await expect(button).toHaveAttribute(
    "title",
    "New Main conversation · ⌘ + ⌥ + N",
  );
  await expect(button).toHaveAttribute("aria-keyshortcuts", "Meta+Alt+N");
  await page.keyboard.press("Tab");
  await button.focus();
  await expect(page.locator(".deck-head .new-main-hint")).toHaveText(
    "New Main conversation · ⌘ + ⌥ + N",
  );
  const writes = trackWrites(page);
  const sessions = () => writes.filter((path) => path === "/api/projects/P-000000000001/sessions");

  await installShortcutProbe(page);
  await page.keyboard.press("Control+Alt+n");
  await page.waitForTimeout(150);
  let probe = await shortcutProbe(page);
  expect(probe.event).toMatchObject({ ctrlKey: true, metaKey: false });
  expect(sessions()).toHaveLength(0);
  expect(await currentSessionId(page)).toBe(original.id);

  // Same physical N key reporting key="Dead" still creates via code fallback.
  await page.evaluate(() =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Dead",
        code: "KeyN",
        metaKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  const deadKeyId = await waitForNewSession(page, original.id);
  await assertBlankMain(page, request, deadKeyId);

  await installShortcutProbe(page);
  await page.keyboard.press("Meta+Alt+n");
  probe = await shortcutProbe(page);
  expect(probe.event).toMatchObject({
    key: "n",
    code: "KeyN",
    ctrlKey: false,
    metaKey: true,
    altKey: true,
  });
  expect(probe.prevented).toBe(true);
  const createdId = await waitForNewSession(page, original.id);
  await assertBlankMain(page, request, createdId);
  await page.screenshot({ path: info.outputPath("new-main-macos-simulated.png") });
});

test("the session-list plus and Main /new remain usable without sending or creating a Task", async ({
  page,
  request,
}) => {
  const original = await createMain(request, "旧入口回归");
  await openStored(page, original);
  const editor = input(page);
  const writes = trackWrites(page);

  await editor.fill("/new");
  await editor.press("Enter");
  const slashId = await waitForNewSession(page, original.id);
  await assertBlankMain(page, request, slashId);
  await selectFromList(page, original.id);
  await expect(editor).toHaveText("");

  await openSessions(page);
  await expect(listCreateButton(page)).toHaveAccessibleName("新建 Main 会话");
  await listCreateButton(page).click();
  const listId = await waitForNewSession(page, original.id);
  await assertBlankMain(page, request, listId);

  expect(writes.filter((path) => path === "/api/projects/P-000000000001/sessions")).toHaveLength(2);
  expect(writes.filter((path) => /\/sessions\/[^/]+\/messages$/.test(path))).toEqual(
    [],
  );
  expect(writes.filter((path) => path.startsWith("/api/projects/P-000000000001/tasks"))).toEqual([]);
});
