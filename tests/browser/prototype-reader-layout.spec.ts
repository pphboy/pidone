import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
// Matches tests/project-server.ts without loading server dependencies into Playwright.
const fixtureProjectId = "P-000000000001";
const fixtureApi = `/api/projects/${fixtureProjectId}`;
const fixturePage = `/projects/${fixtureProjectId}`;

/**
 * Post-change assertions for the prototype reader layout.
 *
 * The recorded pre-change canvas/source height is the 220px constant below;
 * this spec does not read baseline files. It reuses the controlled production
 * fixture, viewports and Chinese locale for the original nine cases, asserts
 * that the real canvas/source now fill the bounded reader, and writes screenshots
 * and measurements to the isolated Playwright output directory by default
 * (overridable with PIDONE_PROTOTYPE_EVIDENCE_DIR for the nine-case comparison).
 *
 * Run after `pnpm build` with Chromium installed:
 *   pnpm exec playwright test tests/browser/prototype-reader-layout.spec.ts
 */

const evidenceOverride = process.env.PIDONE_PROTOTYPE_EVIDENCE_DIR;
// All nine captured pre-change cases measured 220px for canvas and source.
const baselineHeight = 220;

type PrototypeRef = { title: string; path: string };

type Fixture = {
  session: { id: string; name: string };
  task: {
    id: string;
    title: string;
    prototypes?: PrototypeRef[];
  };
  pending: {
    proposalId: string;
    title: string;
    prototype: PrototypeRef;
    prototypes: PrototypeRef[];
  };
  history: {
    proposalId: string;
    title: string;
    prototype: PrototypeRef;
    prototypes: PrototypeRef[];
  };
  markers: {
    pending: { title: string; prototypeTitle: string };
    history: { title: string; prototypeTitle: string };
    task: { title: string; interaction: string; details: string };
    extras?: {
      zh: { title: string; slug: string };
      en: { title: string; slug: string };
      task: { title: string; slug: string };
    };
  };
};

type Case = {
  id: string;
  scenario: "pending" | "history" | "task";
  width: number;
  height: number;
  docked: boolean;
  language: "zh" | "en";
  note: string;
};

const cases: Case[] = [
  {
    id: "pending-desktop",
    scenario: "pending",
    width: 1440,
    height: 1000,
    docked: false,
    language: "zh",
    note: "待确认提案 · 桌面",
  },
  {
    id: "pending-narrow",
    scenario: "pending",
    width: 390,
    height: 844,
    docked: false,
    language: "zh",
    note: "待确认提案 · 390px",
  },
  {
    id: "pending-docked",
    scenario: "pending",
    width: 1440,
    height: 900,
    docked: true,
    language: "zh",
    note: "待确认提案 · 与任务看板并排",
  },
  {
    id: "history-desktop",
    scenario: "history",
    width: 1440,
    height: 1000,
    docked: false,
    language: "zh",
    note: "历史提案 · 桌面",
  },
  {
    id: "history-narrow",
    scenario: "history",
    width: 390,
    height: 844,
    docked: false,
    language: "zh",
    note: "历史提案 · 390px",
  },
  {
    id: "history-docked",
    scenario: "history",
    width: 1440,
    height: 900,
    docked: true,
    language: "zh",
    note: "历史提案 · 与任务看板并排",
  },
  {
    id: "task-desktop",
    scenario: "task",
    width: 1440,
    height: 1000,
    docked: false,
    language: "zh",
    note: "Task Details 已采用原型 · 桌面",
  },
  {
    id: "task-narrow",
    scenario: "task",
    width: 360,
    height: 800,
    docked: false,
    language: "zh",
    note: "Task Details 已采用原型 · 360px",
  },
  {
    id: "task-docked",
    scenario: "task",
    width: 1440,
    height: 900,
    docked: true,
    language: "zh",
    note: "Task Details 已采用原型 · 与任务看板并排",
  },
];

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
};

type ScrollBox = {
  clientWidth: number;
  clientHeight: number;
  scrollWidth: number;
  scrollHeight: number;
};

type Layout = {
  viewport: { width: number; height: number };
  language: string;
  document: ScrollBox;
  dialog: Rect | null;
  readPane: Rect | null;
  attachment: Rect | null;
  attachmentStrongCount: number;
  heading: string | null;
  version: { text: string; visible: boolean } | null;
  updated: { text: string; visible: boolean } | null;
  path: {
    text: string;
    title: string | null;
    visible: boolean;
    whiteSpace: string;
  } | null;
  bar: Rect | null;
  toolbar: {
    rect: Rect | null;
    visible: boolean;
    buttons: { name: string; visible: boolean; rect: Rect | null }[];
  };
  modeButtons: { name: string; pressed: boolean; disabled: boolean; rect: Rect | null }[];
  render: { rect: Rect | null; state: string | null; visible: boolean };
  iframe: Rect | null;
  source: {
    rect: Rect | null;
    visible: boolean;
    scroll: ScrollBox | null;
    fileList: { count: number; scroll: ScrollBox | null };
  };
  currentFiles: {
    path: string | null;
    background: string;
    color: string;
    boxShadow: string;
    borderLeftWidth: string;
    borderRadius: string;
    fontWeight: string;
    codeFontWeight: string;
  }[];
  trackedFiles: { path: string | null; count: number };
  proposalRow: { rect: Rect | null; visible: boolean } | null;
  proposalButton: {
    rect: Rect | null;
    text: string;
    name: string | null;
    current: boolean;
    span: Rect | null;
    icon: Rect | null;
  } | null;
  taskMaterialRow: { rect: Rect | null; visible: boolean } | null;
  taskMaterialButton: {
    rect: Rect | null;
    text: string;
    name: string | null;
    current: boolean;
    span: Rect | null;
    icon: Rect | null;
  } | null;
  historyNotice: string | null;
  footer: { rect: Rect | null; visible: boolean } | null;
  body: { rect: Rect | null; hidden: boolean } | null;
};

async function seedSession(
  page: Page,
  fixture: Fixture,
  docked: boolean,
  language: "zh" | "en" = "zh",
) {
  await page.addInitScript(
    ({ sessionId, split, language, projectId }) => {
      localStorage.setItem(
        `pidone-ui:${projectId}`,
        JSON.stringify({
          state: {
            sessionId,
            expanded: true,
            height: 520,
            drafts: {},
            offset: { x: 0, y: 0 },
            ...(split ? { splitWork: "board" } : {}),
          },
          version: 0,
        }),
      );
      if (language === "en") localStorage.setItem("pidone.language", "en");
    },
    { sessionId: fixture.session.id, split: docked, language, projectId: fixtureProjectId },
  );
}

async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
}

async function openProposal(
  page: Page,
  fixture: Fixture,
  scenario: "pending" | "history",
  docked: boolean,
) {
  await page.goto(fixturePage);
  if (docked) {
    await expect(
      page.getByRole("separator", { name: "调整左侧 Chat 宽度" }),
    ).toBeVisible();
  }
  await page
    .getByRole("navigation", { name: "工作区导航" })
    .getByRole("button", { name: "Chat" })
    .click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  const target = scenario === "pending" ? fixture.pending : fixture.history;
  const card = page.locator(
    `.question-card.goal-question[data-proposal-id="${target.proposalId}"]`,
  );
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "查看提案", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: target.title });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-change-reader-body]")).toBeVisible();
  return { dialog, target };
}

async function openPrototypeInProposal(
  page: Page,
  dialog: Locator,
  title: string,
  index = 0,
) {
  const row = dialog.locator(".proposal-prototype-button").nth(index);
  if (!(await row.isVisible())) {
    const toggle = dialog.locator("[data-change-directory-toggle]");
    if (await toggle.isVisible()) await toggle.click();
  }
  await expect(row).toBeVisible();
  await expect(row).toContainText(title);
  await row.click();
  await expect(row).toHaveAttribute("aria-current", "true");
  return dialog.locator(".prototype-attachment");
}

async function openTask(page: Page, fixture: Fixture, docked: boolean) {
  if (docked) {
    await page.goto(fixturePage);
    await expect(
      page.getByRole("separator", { name: "调整左侧 Chat 宽度" }),
    ).toBeVisible();
    await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
    await page.locator(`.task-card[data-task-id="${fixture.task.id}"]`).click();
  } else {
    await page.goto(`${fixturePage}?task=${fixture.task.id}`);
  }
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  await expect(detail).toBeVisible();
  return detail;
}

async function openTaskPrototype(
  page: Page,
  detail: Locator,
  fixture: Fixture,
  index = 0,
) {
  const rows = detail.locator(".task-material-row-prototype .task-material-button");
  await expect(rows.nth(index)).toBeVisible();
  await rows.nth(index).click();
  const expected = fixture.task.prototypes?.[index]?.title;
  if (expected)
    await expect(detail.locator(".task-reading-header h3")).toHaveText(expected);
  return detail.locator(".prototype-attachment");
}

async function readLayout(page: Page): Promise<Layout> {
  await settle(page);
  return page.evaluate(() => {
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const root: ParentNode = dialog ?? document;
    const round = (value: number) => Math.round(value * 10) / 10;
    const rect = (element: Element | null): Rect | null => {
      if (!element) return null;
      const value = element.getBoundingClientRect();
      return {
        x: round(value.x),
        y: round(value.y),
        width: round(value.width),
        height: round(value.height),
        right: round(value.right),
        bottom: round(value.bottom),
      };
    };
    const scroll = (element: Element | null): ScrollBox | null => {
      const node = element as HTMLElement | null;
      if (!node) return null;
      return {
        clientWidth: node.clientWidth,
        clientHeight: node.clientHeight,
        scrollWidth: node.scrollWidth,
        scrollHeight: node.scrollHeight,
      };
    };
    const visible = (element: Element | null) =>
      !!element && !!(element as HTMLElement).getClientRects().length;
    const readPane =
      root.querySelector(".task-reading-document-prototype") ??
      root.querySelector(".task-reading-document") ??
      root.querySelector("[data-change-reader-body]");
    const attachment = root.querySelector(".prototype-attachment");
    const render = root.querySelector(".prototype-render");
    const iframe = root.querySelector(".prototype-render iframe");
    const pre = root.querySelector(".prototype-attachment pre");
    const bar = root.querySelector(".prototype-detail-bar");
    const toolbar = root.querySelector(".prototype-detail-tools");
    const version = root.querySelector(".prototype-detail-meta .prototype-version");
    const updated = root.querySelector(".prototype-more-panel time");
    const path = root.querySelector<HTMLElement>(".prototype-more-panel code");
    const pathStyle = path ? getComputedStyle(path) : null;
    const heading =
      root.querySelector(".change-reader-heading h2") ??
      root.querySelector(".task-reading-header h3");
    const currentFile = root.querySelector<HTMLElement>(
      '.change-reader-file[aria-current="true"]',
    );
    const currentStyle = currentFile ? getComputedStyle(currentFile) : null;
    const currentCodeStyle = currentFile?.querySelector("code")
      ? getComputedStyle(currentFile.querySelector("code")!)
      : null;
    const fileList = root.querySelector(".prototype-file-list");
    const body = root.querySelector<HTMLElement>("[data-change-reader-body]");
    const proposalRow = root.querySelector(".proposal-prototype-row");
    const proposalButton =
      root.querySelector<HTMLElement>(
        '.proposal-prototype-button[aria-current="true"]',
      ) ??
      root.querySelector<HTMLElement>(".proposal-prototype-button");
    const taskMaterialRow = root.querySelector(".task-material-row-prototype");
    const taskMaterialButton =
      root.querySelector<HTMLElement>(
        '.task-material-row-prototype .task-material-button[aria-current="true"]',
      ) ??
      root.querySelector<HTMLElement>(
        ".task-material-row-prototype .task-material-button",
      );
    const toolbarButtons = [
      ...root.querySelectorAll<HTMLElement>(
        ".prototype-mode-toggle button, .prototype-detail-tools button, .prototype-detail-tools a",
      ),
    ];
    const modeButtons = [
      ...root.querySelectorAll<HTMLButtonElement>(".prototype-mode-toggle button"),
    ];
    const tracked = root.querySelectorAll(".change-reader-file[data-tracked]");
    const footer = root.querySelector(".proposal-footer");
    const text = (element: Element | null) =>
      element?.textContent?.replace(/\s+/g, " ").trim() ?? null;
    const buttonDetails = (button: HTMLElement | null) =>
      button
        ? {
            rect: rect(button),
            text: text(button) ?? "",
            name: button.getAttribute("aria-label"),
            current: button.getAttribute("aria-current") === "true",
            span: rect(button.querySelector("span")),
            icon: rect(button.querySelector("svg")),
          }
        : null;
    return {
      viewport: { width: innerWidth, height: innerHeight },
      language: document.documentElement.lang,
      document: {
        clientWidth: document.documentElement.clientWidth,
        clientHeight: document.documentElement.clientHeight,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
      },
      dialog: rect(dialog),
      readPane: rect(readPane),
      attachment: rect(attachment),
      attachmentStrongCount: root.querySelectorAll(
        ".prototype-attachment > strong",
      ).length,
      heading: text(heading),
      version: version
        ? { text: text(version) ?? "", visible: visible(version) }
        : null,
      updated: updated
        ? { text: text(updated) ?? "", visible: visible(updated) }
        : null,
      path: path
        ? {
            text: path.textContent ?? "",
            title: path.getAttribute("title"),
            visible: visible(path),
            whiteSpace: pathStyle?.whiteSpace ?? "",
          }
        : null,
      bar: rect(bar),
      toolbar: {
        rect: rect(toolbar),
        visible: visible(toolbar),
        buttons: toolbarButtons.map((button) => ({
          name: button.getAttribute("aria-label") ?? text(button) ?? "",
          visible: visible(button),
          rect: rect(button),
        })),
      },
      modeButtons: modeButtons.map((button) => ({
        name: button.getAttribute("aria-label") ?? text(button) ?? "",
        pressed: button.getAttribute("aria-pressed") === "true",
        disabled: button.disabled,
        rect: rect(button),
      })),
      render: {
        rect: rect(render),
        state: render?.getAttribute("data-state") ?? null,
        visible: visible(render),
      },
      iframe: rect(iframe),
      source: {
        rect: rect(pre),
        visible: visible(pre),
        scroll: scroll(pre),
        fileList: {
          count: fileList?.querySelectorAll("button").length ?? 0,
          scroll: scroll(fileList),
        },
      },
      currentFiles: currentFile && currentStyle
        ? [
            {
              path: currentFile.getAttribute("data-change-file-path"),
              background: currentStyle.backgroundColor,
              color: currentStyle.color,
              boxShadow: currentStyle.boxShadow,
              borderLeftWidth: currentStyle.borderLeftWidth,
              borderRadius: currentStyle.borderRadius,
              fontWeight: currentStyle.fontWeight,
              codeFontWeight: currentCodeStyle?.fontWeight ?? "",
            },
          ]
        : [],
      trackedFiles: {
        count: tracked.length,
        path:
          tracked[0]?.getAttribute("data-change-file-path") ??
          tracked[0]?.getAttribute("title") ??
          null,
      },
      proposalRow: proposalRow
        ? { rect: rect(proposalRow), visible: visible(proposalRow) }
        : null,
      proposalButton: buttonDetails(proposalButton),
      taskMaterialRow: taskMaterialRow
        ? { rect: rect(taskMaterialRow), visible: visible(taskMaterialRow) }
        : null,
      taskMaterialButton: buttonDetails(taskMaterialButton),
      historyNotice:
        text(root.querySelector(".proposal-history")) ??
        text(root.querySelector(".change-reader-notice")),
      footer: footer
        ? { rect: rect(footer), visible: visible(footer) }
        : null,
      body: body
        ? { rect: rect(body), hidden: body.hidden }
        : null,
    };
  });
}

async function expectCenteredTaskDialog(page: Page) {
  const modal = page.locator(".task-material-reader:modal");
  await expect(modal).toBeVisible();
  const { width, height, x, y } = (await modal.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(width).toBe(Math.min(1040, viewport.width - 32));
  expect(height).toBe(Math.min(720, viewport.height - 32));
  expect(x).toBeCloseTo((viewport.width - width) / 2, 0);
  expect(y).toBeCloseTo((viewport.height - height) / 2, 0);
  return modal;
}

function bottomGap(pane: Rect | null, content: Rect | null) {
  if (!pane || !content) return null;
  return Math.round(Math.max(0, pane.bottom - content.bottom) * 10) / 10;
}

function assertWithinPane(layout: Layout, mode: "preview" | "source") {
  expect(layout.readPane).not.toBeNull();
  const content = mode === "preview" ? layout.render.rect : layout.source.rect;
  expect(content).not.toBeNull();
  expect(bottomGap(layout.readPane, content)).toBeLessThanOrEqual(2);
  expect(layout.toolbar.visible).toBe(true);
  expect(layout.toolbar.rect).not.toBeNull();
  expect(layout.toolbar.rect!.right).toBeLessThanOrEqual(
    layout.readPane!.right + 1,
  );
  expect(layout.toolbar.rect!.bottom).toBeLessThanOrEqual(
    layout.readPane!.bottom + 1,
  );
  expect(layout.document.scrollWidth).toBeLessThanOrEqual(
    layout.viewport.width + 1,
  );
}

for (const scenario of ["task", "pending", "history"] as const) {
  test(`${scenario} prototype retains its live page through expanded 125% reading`, async ({ page, request }, testInfo) => {
    const setup = await request.post("/__test/prototype-reader/setup");
    expect(setup.ok()).toBeTruthy();
    const fixture = (await setup.json()) as Fixture;
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await seedSession(page, fixture, false);
      const dialog = scenario === "task"
        ? await openTask(page, fixture, false)
        : (await openProposal(page, fixture, scenario, false)).dialog;
      const attachment = scenario === "task"
        ? await openTaskPrototype(page, dialog, fixture)
        : await openPrototypeInProposal(page, dialog, scenario === "pending" ? fixture.pending.prototype.title : fixture.history.prototype.title);
      await expect(attachment.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
      const frame = attachment.frameLocator("iframe");
      await frame.locator("#reader-input").fill("未提交的原型输入");
      const initial = await attachment.boundingBox();
      await dialog.locator("[data-reader-expand]").click();
      await attachment.getByRole("button", { name: "内容比例" }).click();
      await page.getByRole("button", { name: "125%", exact: true }).click();
      await expect(frame.locator("#reader-input")).toHaveValue("未提交的原型输入");
      await frame.locator("#reader-toggle").click();
      await expect(frame.locator("#reader-view")).toHaveAttribute("data-view", "details");
      const expanded = await attachment.boundingBox();
      expect(expanded!.width).toBeGreaterThan(initial!.width);
      if (scenario === "task") await expectCenteredTaskDialog(page);
      await page.screenshot({ path: testInfo.outputPath(`${scenario}-expanded.png`) });
      await page.getByRole("button", { name: "还原阅读" }).click();
      await expect(frame.locator("#reader-input")).toHaveValue("未提交的原型输入");
      await expect(frame.locator("#reader-view")).toHaveAttribute("data-view", "details");
      if (scenario === "history") {
        await expect(dialog.getByText("历史提案 · 仅供回看")).toBeVisible();
        await expect(dialog.locator(".proposal-footer")).toHaveCount(0);
      }
      if (scenario === "pending") await expect(dialog.locator(".proposal-footer")).toBeVisible();
    } finally {
      await request.post("/__test/prototype-reader/cleanup");
    }
  });
}

test("task opens the exact running prototype from preview and source in both reader layers", async ({ page, request }, info) => {
  test.setTimeout(100_000);
  page.setDefaultTimeout(15_000);
  const setup = await request.post("/__test/prototype-reader/setup", { data: { windowVersions: true } });
  expect(setup.ok()).toBeTruthy();
  const fixture = await setup.json() as Fixture;
  const [first, second, missing] = fixture.task.prototypes!;
  expect(first!.title).toBe(second!.title);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    const detail = await openTask(page, fixture, false);
    const attachment = await openTaskPrototype(page, detail, fixture);
    const frame = attachment.frameLocator("iframe");
    const originInput = frame.locator("#reader-input");
    const view = frame.locator("#reader-view");
    const link = attachment.locator("[data-reader-external]");
    const zoom = attachment.getByRole("button", { name: "内容比例" });
    const source = attachment.getByRole("button", { name: "只读源码" });
    const preview = attachment.getByRole("button", { name: "渲染效果" });
    const expand = attachment.locator("[data-reader-expand]");
    const changeZoom = async (label: string) => {
      await zoom.click();
      await attachment.getByRole("button", { name: label, exact: true }).click();
    };
    const openWindow = async (path: string, expectedView?: "details" | "overview", screenshot?: string) => {
      const popup = await Promise.all([page.waitForEvent("popup"), link.click()]).then(([popup]) => popup);
      await popup.waitForLoadState("domcontentloaded");
      const url = new URL(popup.url());
      expect(url.pathname).toBe(`${fixturePage}/preview`);
      expect(Object.fromEntries(url.searchParams)).toEqual({ task: fixture.task.id, prototype: path });
      expect(await popup.evaluate(() => window.opener === null)).toBe(true);
      await expect(popup.locator(".task-details-sheet, .prototype-detail-bar, .prototype-file-list, pre, .vp-choices, .vp-toolbar")).toHaveCount(0);
      if (!expectedView) {
        await expect(popup.getByText(/原型文件不可用/)).toBeVisible();
        await expect(popup.getByRole("button", { name: "刷新" })).toBeVisible();
        await expect(popup.locator("iframe")).toHaveCount(0);
      } else {
        await expect(popup.locator("iframe")).toHaveCount(1);
        await expect(popup.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");
        const running = popup.frameLocator("iframe");
        await expect(running.locator("#reader-view")).toHaveAttribute("data-view", expectedView);
        const input = running.locator("#reader-input");
        await expect(input).toHaveValue("");
        if (screenshot) await popup.screenshot({ path: info.outputPath(screenshot) });
        await input.fill("只在新窗口输入");
        await running.locator("#reader-toggle").click();
      }
      await popup.close();
      return url;
    };
    await expect(attachment.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
    await changeZoom("75%");
    await changeZoom("150%");
    await changeZoom("恢复 100%");
    await changeZoom("90%");
    await originInput.fill("原窗口未提交输入");
    await frame.locator("#reader-toggle").click();
    await expect(link).toHaveAccessibleName("在新窗口打开");
    await expect(link).toHaveAttribute("href", /details/);
    await openWindow(first!.path, "details", "task-real-external-window.png");
    await expect(preview).toHaveAttribute("aria-pressed", "true");

    await expand.click();
    const modal = await expectCenteredTaskDialog(page);
    await expect(modal).toHaveAccessibleName(first!.title);
    await expect(expand).toBeFocused();
    await openWindow(first!.path, "details");
    await expect(modal).toBeVisible();
    await expect(originInput).toHaveValue("原窗口未提交输入");
    await expect(view).toHaveAttribute("data-view", "details");
    const more = attachment.getByRole("button", { name: "更多" });
    await more.click();
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
    await expect(modal).toBeVisible();
    await frame.locator("body").press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(expand).toBeFocused();
    await expect(originInput).toHaveValue("原窗口未提交输入");
    await expect(view).toHaveAttribute("data-view", "details");

    await source.click();
    await expect(link).toHaveAccessibleName("在新窗口运行原型");
    await expect(zoom).toHaveText("100%");
    const css = attachment.getByRole("button", { name: "style.css" });
    await css.click();
    const pre = attachment.locator("pre");
    await expect(pre).toContainText(".reader-section-120");
    await changeZoom("75%");
    await changeZoom("150%");
    await changeZoom("恢复 100%");
    await changeZoom("125%");
    const position = () => pre.evaluate(node => node.scrollTop);
    await pre.evaluate(node => { node.scrollTop = Math.round((node.scrollHeight - node.clientHeight) / 2); });
    const middle = await position();
    expect(middle).toBeGreaterThan(800);
    await openWindow(first!.path, "details");
    expect(await position()).toBe(middle);
    await expand.click();
    await expectCenteredTaskDialog(page);
    expect(await position()).toBe(middle);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath("task-source-125-centered.png") });
    await openWindow(first!.path, "details");
    await expect(modal).toBeVisible();
    await expect(source).toHaveAttribute("aria-pressed", "true");
    await expect(css).toHaveAttribute("aria-pressed", "true");
    await expect(zoom).toHaveText("125%");
    expect(await position()).toBe(middle);
    await expand.click();
    await expect(expand).toBeFocused();
    expect(await position()).toBe(middle);
    await expect(css).toHaveAttribute("aria-pressed", "true");
    await expect(zoom).toHaveText("125%");

    await more.click();
    const downloadPromise = page.waitForEvent("download");
    await attachment.getByRole("button", { name: "导出 ZIP" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("task-reader-v1.zip");
    const zip = unzipSync(await readFile((await download.path())!));
    const names = ["app.js", "index.html", "style.css"];
    expect(Object.keys(zip).sort()).toEqual(names.map(name => `task-reader-v1/${name}`));
    expect(strFromU8(zip["task-reader-v1/style.css"]!)).toContain(".reader-section-120");
    const offline = await page.context().newPage();
    for (const name of names) await writeFile(info.outputPath(name), zip[`task-reader-v1/${name}`]!);
    await offline.goto(new URL(`file://${info.outputPath("index.html")}`).href);
    await offline.locator("#reader-toggle").click();
    await expect(offline.locator("#reader-view")).toHaveAttribute("data-view", "details");
    await offline.close();
    await preview.click();
    await expect(zoom).toHaveText("90%");
    await expect(originInput).toHaveValue("原窗口未提交输入");
    await expect(attachment.locator("iframe")).not.toHaveAttribute("src", /reload=1/);
    await attachment.getByRole("button", { name: "刷新", exact: true }).click();
    await expect(link).not.toHaveAttribute("href", /#/);
    await expect(attachment.locator("iframe")).toHaveAttribute("src", /reload=1/);
    await expect(originInput).toHaveValue("");
    await expect(view).toHaveAttribute("data-view", "overview");
    await frame.locator("#reader-toggle").click();
    await expect(link).toHaveAttribute("href", /details/);

    await expand.click();
    const materials = modal.getByRole("combobox", { name: "阅读资料" });
    await expect(materials.locator("option").filter({ hasText: first!.title })).toHaveText([`${first!.title} · v1`, `${first!.title} · v2`, `${first!.title} · v3`]);
    await materials.selectOption(second!.path);
    await expect(modal.getByRole("combobox", { name: "阅读资料" })).toBeFocused();
    // v2 is a real same-name reference, and deliberately never declares a view.
    await expect(frame.locator("#reader-view")).toHaveAttribute("data-view", "overview");
    await frame.locator("#reader-toggle").click();
    expect((await openWindow(second!.path, "overview")).hash).toBe("");
    await materials.selectOption(missing!.path);
    await openWindow(missing!.path);
    await expect(modal).toBeVisible();
    await materials.selectOption("change");
    await expect(modal.locator("[data-reader-external]")).toHaveCount(0);
    await expect(modal.getByRole("button", { name: "还原阅读" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(detail.locator("[data-reader-expand]")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(detail.getByRole("button", { name: "查看 OpenSpec Change" })).toBeFocused();

    const task = fixture.task.id;
    const other = `tasks/T-wrong-owner/attachments/task-reader-v1/`;
    const existingUnregistered = second!.path.replace(/-v2\/$/, "-v4/");
    const rejectedWindow = await page.context().newPage();
    for (const path of [other, existingUnregistered, second!.path.replace(/-v2\/$/, "-v9/")]) {
      await rejectedWindow.goto(`${fixturePage}/preview?${new URLSearchParams({ task, prototype: path })}`);
      await expect(rejectedWindow.getByText(/此预览不可用/)).toBeVisible();
      await expect(rejectedWindow.locator("iframe")).toHaveCount(0);
    }
    await rejectedWindow.close();
  } finally {
    await request.post("/__test/prototype-reader/cleanup");
  }
});

test("nine production reader cases fill the bounded canvas and source with after evidence", async ({
  context,
  request,
}, testInfo) => {
  test.setTimeout(300_000);
  const setup = await request.post("/__test/prototype-reader/setup");
  expect(setup.ok()).toBeTruthy();
  const fixture = (await setup.json()) as Fixture;
  const evidenceDir = evidenceOverride ?? testInfo.outputPath("nine-reader-layouts");
  await mkdir(evidenceDir, { recursive: true });
  const results: unknown[] = [];
  try {
    for (const item of cases) {
      const page = await context.newPage();
      try {
        await seedSession(page, fixture, item.docked);
        await page.setViewportSize({ width: item.width, height: item.height });
        let dialog: Locator;
        let attachment: Locator;
        let selected: PrototypeRef;
        if (item.scenario === "task") {
          dialog = await openTask(page, fixture, item.docked);
          attachment = await openTaskPrototype(page, dialog, fixture);
          selected = fixture.task.prototypes![0]!;
        } else {
          const opened = await openProposal(
            page,
            fixture,
            item.scenario,
            item.docked,
          );
          dialog = opened.dialog;
          selected =
            item.scenario === "pending"
              ? fixture.pending.prototype
              : fixture.history.prototype;
          attachment = await openPrototypeInProposal(
            page,
            dialog,
            selected.title,
          );
        }
        await expect(attachment.locator(".prototype-render")).toHaveAttribute(
          "data-state",
          "ready",
          { timeout: 20_000 },
        );
        await expect(attachment.locator("iframe")).toBeVisible();
        await settle(page);

        const preview = await readLayout(page);
        const beforePreview = baselineHeight;
        const beforeSource = baselineHeight;

        expect(preview.language).toBe("zh-CN");
        if (item.scenario === "task") expect(preview.heading).toBe(selected.title);
        else await expect(dialog.locator('.proposal-prototype-button[aria-current="true"]')).toContainText(selected.title);
        expect(preview.attachmentStrongCount).toBe(0);
        await attachment.getByRole("button", { name: "更多" }).click();
        await expect(attachment.locator(".prototype-more-panel code")).toHaveText(selected.path);
        await expect(attachment.locator(".prototype-more-panel time")).toBeVisible();
        await attachment.getByRole("button", { name: "更多" }).click();
        expect(preview.modeButtons.map((button) => button.name)).toEqual([
          "渲染效果",
          "只读源码",
        ]);
        expect(preview.modeButtons[0]).toMatchObject({
          pressed: true,
          disabled: false,
        });
        expect(preview.toolbar.buttons.map((button) => button.name)).toEqual(
          expect.arrayContaining(["渲染效果", "只读源码", "内容比例", "刷新", "更多"]),
        );
        // The tracked file is not marked as read while the prototype extra is
        // open; the task host unmounts ChangeReader entirely for its prototype.
        expect(preview.currentFiles).toEqual([]);
        if (item.scenario === "pending") {
          expect(preview.footer).not.toBeNull();
          expect(preview.footer?.visible).toBe(true);
        } else if (item.scenario === "history") {
          expect(preview.footer).toBeNull();
          expect(preview.historyNotice).toContain("历史提案 · 仅供回看");
        } else {
          expect(preview.footer).toBeNull();
        }
        // The entry row is hidden while a narrow reader owns the pane. Its
        // geometry is asserted separately when the host's content is shown.
        if (item.scenario === "task") {
          expect(preview.taskMaterialButton?.current).toBe(true);
          if ((preview.taskMaterialButton?.rect?.width ?? 0) > 0) {
            expect(
              preview.taskMaterialButton?.rect?.width,
            ).toBeGreaterThan(200);
            expect(
              preview.taskMaterialButton?.rect?.height,
            ).toBeGreaterThanOrEqual(40);
          }
        } else {
          expect(preview.proposalButton?.current).toBe(true);
          if ((preview.proposalButton?.rect?.width ?? 0) > 0) {
            expect(preview.proposalButton?.rect?.width).toBeGreaterThanOrEqual(40);
            expect(
              preview.proposalButton?.rect?.height,
            ).toBeGreaterThanOrEqual(40);
          }
        }

        expect(preview.render.rect?.height).toBeGreaterThan(beforePreview + 60);
        expect(preview.render.rect?.height).toBeGreaterThan(260);
        assertWithinPane(preview, "preview");
        expect(preview.iframe?.height).toBeGreaterThan(beforePreview + 60);
        expect(
          Math.abs((preview.iframe?.height ?? 0) - (preview.render.rect?.height ?? 0)),
        ).toBeLessThanOrEqual(1);
        if (item.scenario !== "task") {
          const frame = await attachment
            .frameLocator("iframe")
            .locator("html")
            .evaluate((html) => ({
              clientHeight: html.clientHeight,
              scrollHeight: html.scrollHeight,
              clientWidth: html.clientWidth,
              scrollWidth: html.scrollWidth,
            }));
          expect(frame.scrollHeight).toBeGreaterThan(frame.clientHeight);
          expect(frame.scrollWidth).toBeLessThanOrEqual(frame.clientWidth);
        }
        const previewShot = join(evidenceDir, `${item.id}-preview.png`);
        await page.screenshot({ path: previewShot });

        await attachment
          .getByRole("button", { name: "只读源码", exact: true })
          .click();
        await expect(attachment.locator("pre")).toBeVisible();
        await settle(page);
        const source = await readLayout(page);
        expect(source.modeButtons[1]).toMatchObject({
          pressed: true,
          disabled: false,
        });
        expect(source.source.fileList.count).toBeGreaterThanOrEqual(3);
        // Narrow history keeps its read-only notice and source file list, so
        // the remaining pre is smaller than the preview canvas. The substantive
        // contract is that it still exceeds the old 220px cap and leaves no
        // unused height below it (asserted by assertWithinPane).
        expect(source.source.rect?.height).toBeGreaterThan(beforeSource + 20);
        expect(source.source.rect?.height).toBeGreaterThan(240);
        assertWithinPane(source, "source");
        expect(source.source.scroll).not.toBeNull();
        const sourceShot = join(evidenceDir, `${item.id}-source.png`);
        await page.screenshot({ path: sourceShot });

        // The refresh action reloads the same real directory document.
        await attachment
          .getByRole("button", { name: "渲染效果", exact: true })
          .click();
        const iframe = attachment.locator("iframe");
        const beforeSrc = await iframe.getAttribute("src");
        await attachment
          .getByRole("button", { name: "刷新", exact: true })
          .click();
        await expect(attachment.locator(".prototype-render")).toHaveAttribute(
          "data-state",
          "ready",
          { timeout: 20_000 },
        );
        await expect(iframe).not.toHaveAttribute("src", beforeSrc ?? "");
        const refreshed = await readLayout(page);
        expect(refreshed.render.rect?.height).toBeGreaterThan(260);
        assertWithinPane(refreshed, "preview");

        // One Escape closes the prototype reading layer, not the host sheet.
        await page.keyboard.press("Escape");
        await expect(attachment).toHaveCount(0);
        await expect(dialog).toBeVisible();

        results.push({
          case: item,
          selection: {
            prototype: selected,
            proposalOrTask:
              item.scenario === "pending"
                ? fixture.pending.proposalId
                : item.scenario === "history"
                  ? fixture.history.proposalId
                  : fixture.task.id,
          },
          before: {
            previewHeight: beforePreview,
            sourceHeight: beforeSource,
          },
          preview,
          source,
          refreshed,
          screenshots: { preview: previewShot, source: sourceShot },
        });
      } finally {
        await page.close();
      }
    }

    const observations = results.map((row) => {
      const entry = row as {
        case: Case;
        before: { previewHeight: number; sourceHeight: number };
        preview: Layout;
        source: Layout;
      };
      return {
        id: entry.case.id,
        scenario: entry.case.scenario,
        beforePreviewHeight: entry.before.previewHeight,
        afterPreviewHeight: entry.preview.render.rect?.height ?? null,
        previewBottomGap: bottomGap(
          entry.preview.readPane,
          entry.preview.render.rect,
        ),
        beforeSourceHeight: entry.before.sourceHeight,
        afterSourceHeight: entry.source.source.rect?.height ?? null,
        sourceBottomGap: bottomGap(
          entry.source.readPane,
          entry.source.source.rect,
        ),
        documentWidth: entry.preview.document.scrollWidth,
        viewportWidth: entry.preview.viewport.width,
        toolbarVisible: entry.preview.toolbar.visible,
        currentFilesWhilePrototype: entry.preview.currentFiles.length,
      };
    });
    const document = {
      generatedAt: new Date().toISOString(),
      taskId: fixture.task.id,
      sessionId: fixture.session.id,
      baseline: "Recorded nine-case baseline: canvas and source 220px",
      fixture: {
        pending: fixture.pending,
        history: fixture.history,
        task: fixture.task,
      },
      note:
        "Same controlled fixture, viewports and Chinese locale as the recorded baseline. No local baseline file is required.",
      observations,
      cases: results,
    };
    await writeFile(
      join(evidenceDir, "measurements.json"),
      JSON.stringify(document, null, 2),
    );
    testInfo.annotations.push({
      type: "after",
      description: `${results.length} cases measured under ${evidenceDir}`,
    });
    await testInfo.attach("prototype-reader-after", {
      body: Buffer.from(JSON.stringify({ observations }, null, 2)),
      contentType: "application/json",
    });
    expect(results).toHaveLength(cases.length);
    for (const observation of observations) {
      expect(observation.afterPreviewHeight!).toBeGreaterThan(
        observation.beforePreviewHeight + 60,
      );
      expect(observation.previewBottomGap!).toBeLessThanOrEqual(2);
    }
  } finally {
    await request.post("/__test/prototype-reader/cleanup");
  }
});


test("legacy review with empty saved files exposes only its real prototype", async ({ page, request }) => {
  const setup = await request.post("/__test/prototype-reader/setup");
  expect(setup.ok()).toBeTruthy();
  const fixture = await setup.json() as Fixture;
  try {
    const downgrade = await request.post("/__test/proposal/legacy", { data: {
      sessionId: fixture.session.id, proposalId: fixture.history.proposalId, emptyFiles: true,
    } });
    expect(downgrade.ok()).toBeTruthy();
    const saved = await downgrade.json();
    expect(saved.proposal.review.changeName).toBeTruthy();
    expect(saved.proposal.review.files).toEqual([]);
    expect(saved.change.files).toEqual([]);
    const file = await request.get(`${fixtureApi}/sessions/${fixture.session.id}/proposals/${fixture.history.proposalId}/file?path=proposal.md`);
    expect(file.status()).toBe(404);
    await seedSession(page, fixture, false);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { dialog } = await openProposal(page, fixture, "history", false);
    await expect(dialog.locator(".change-reader-file")).toHaveCount(0);
    const attachment = await openPrototypeInProposal(page, dialog, fixture.history.prototype.title);
    await expect(attachment.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
    await dialog.locator("[data-reader-expand]").click();
    await expect(dialog.getByRole("combobox", { name: "阅读资料" })).toHaveCount(0);
    await expect(dialog.locator(".proposal-footer")).toHaveCount(0);
    await expect(dialog.getByText("历史提案 · 仅供回看")).toBeVisible();
    const frame = attachment.frameLocator("iframe");
    await frame.locator("#reader-input").fill("历史原型可操作");
    await frame.locator("#reader-toggle").click();
    await expect(frame.locator("#reader-view")).toHaveAttribute("data-view", "details");
    await expect(frame.locator("#reader-input")).toHaveValue("历史原型可操作");
  } finally {
    await request.post("/__test/prototype-reader/cleanup");
  }
});

test("proposal expanded material switch preserves selection and layered exits", async ({ page, request }, testInfo) => {
  const setup = await request.post("/__test/prototype-reader/setup", { data: { extended: true } });
  expect(setup.ok()).toBeTruthy();
  const fixture = await setup.json() as Fixture;
  const mutations: string[] = [];
  page.on("request", event => {
    if (event.method() === "POST" && /\/confirm(?:\?|$)/.test(event.url())) mutations.push(event.url());
  });
  try {
    await seedSession(page, fixture, false);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { dialog } = await openProposal(page, fixture, "pending", false);
    const approval = dialog.getByRole("checkbox", { name: "合并前需要人工验收" });
    await approval.check();
    const team = dialog.locator(".ep-summary");
    await expect(team).toBeVisible();
    const teamValue = await team.innerText();
    const file = dialog.locator('.change-reader-file[data-change-file-path="long-notes.md"]');
    await file.click();
    await expect(dialog.locator("[data-change-reader-body]")).toContainText("LONG-NOTES-READER-SCROLL");
    const attachment = await openPrototypeInProposal(page, dialog, fixture.pending.prototypes[0]!.title);
    await expect(attachment.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
    await dialog.locator("[data-reader-expand]").click();
    const material = dialog.getByRole("combobox", { name: "阅读资料" });
    const options = await material.locator("option").allTextContents();
    expect(options).toHaveLength(fixture.pending.prototypes.length + 1);
    expect(options[0]).toBe("OpenSpec");
    for (const prototype of fixture.pending.prototypes) expect(options.some(label => label.includes(prototype.title))).toBe(true);
    expect(new Set(options).size).toBe(options.length);
    await material.selectOption("1");
    await expect(attachment).toHaveAttribute("aria-label", fixture.pending.prototypes[1]!.title);
    await expect(attachment.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
    const more = attachment.getByRole("button", { name: "更多" });
    await more.click();
    await expect(attachment.locator(".prototype-more-panel")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(attachment.locator(".prototype-more-panel")).toBeHidden();
    await expect(more).toBeFocused();
    await material.selectOption("change");
    await expect(file).toHaveAttribute("aria-current", "true");
    await expect(dialog.locator("[data-change-reader-body]")).toContainText("LONG-NOTES-READER-SCROLL");
    await page.screenshot({ path: testInfo.outputPath("proposal-expanded-change.png") });
    await page.keyboard.press("Escape");
    await expect(dialog.getByRole("button", { name: "放大阅读" })).toBeFocused();
    await expect(file).toHaveAttribute("aria-current", "true");
    await expect(approval).toBeChecked();
    expect(await team.innerText()).toBe(teamValue);
    await expect(dialog.locator(".proposal-footer")).toBeVisible();
    await openPrototypeInProposal(page, dialog, fixture.pending.prototypes[1]!.title, 1);
    await expect(attachment.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
    await dialog.locator("[data-reader-expand]").click();
    await attachment.frameLocator("iframe").locator("body").press("Escape");
    await expect(dialog.getByRole("button", { name: "放大阅读" })).toBeFocused();
    await expect(attachment).toBeVisible();
    await attachment.frameLocator("iframe").locator("body").press("Escape");
    await expect(attachment).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(approval).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const historyCard = page.locator(`.question-card.goal-question[data-proposal-id="${fixture.history.proposalId}"]`);
    await historyCard.getByRole("button", { name: "查看提案", exact: true }).click();
    const history = page.getByRole("dialog", { name: fixture.history.title });
    await openPrototypeInProposal(page, history, fixture.history.prototype.title);
    await history.locator("[data-reader-expand]").click();
    await expect(history.getByRole("combobox", { name: "阅读资料" }).locator("option")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(history.locator(".proposal-footer")).toHaveCount(0);
    await expect(history.getByText("历史提案 · 仅供回看")).toBeVisible();
    expect(mutations).toEqual([]);
  } finally {
    await request.post("/__test/prototype-reader/cleanup");
  }
});

test("proposal browsing keeps the real file selection, scroll and layered returns", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(120_000);
  const setup = await request.post("/__test/prototype-reader/setup", {
    data: { extended: true },
  });
  expect(setup.ok()).toBeTruthy();
  const fixture = (await setup.json()) as Fixture;
  try {
    await seedSession(page, fixture, false);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const opened = await openProposal(page, fixture, "pending", false);
    const { dialog } = opened;
    const body = dialog.locator("[data-change-reader-body]");
    const directory = dialog.locator("[data-change-directory]");
    const toggle = dialog.locator("[data-change-directory-toggle]");
    const longFile = dialog.locator(
      '.change-reader-file[data-change-file-path="long-notes.md"]',
    );
    await expect(longFile).toBeVisible();
    await longFile.click();
    await expect(body).toContainText("LONG-NOTES-READER-SCROLL");

    const selectedLayout = await readLayout(page);
    expect(selectedLayout.currentFiles).toHaveLength(1);
    const selectedStyle = selectedLayout.currentFiles[0]!;
    expect(selectedStyle.path).toBe("long-notes.md");
    expect(selectedStyle.background).toBe("rgb(234, 240, 245)");
    expect(selectedStyle.color).toBe("rgb(52, 90, 116)");
    expect(selectedStyle.boxShadow).toBe("none");
    expect(selectedStyle.borderLeftWidth).toBe("0px");
    expect(selectedStyle.borderRadius).toBe("7px");
    expect(Number(selectedStyle.codeFontWeight)).toBeGreaterThanOrEqual(600);

    // Hovering another row never replaces the selected background.
    await dialog
      .locator('.change-reader-file[data-change-file-path="tasks.md"]')
      .hover();
    const hovered = await readLayout(page);
    expect(hovered.currentFiles[0]).toMatchObject({
      path: "long-notes.md",
      background: "rgb(234, 240, 245)",
      color: "rgb(52, 90, 116)",
    });

    // Keyboard modality reaches the selected row with a visible focus ring.
    await page.keyboard.press("Tab");
    let focusedPath: string | null = null;
    for (let index = 0; index < 16; index++) {
      focusedPath =
        (await page.evaluate(() =>
          document.activeElement?.getAttribute("data-change-file-path"),
        )) ?? null;
      if (focusedPath === "long-notes.md") break;
      await page.keyboard.press("Tab");
    }
    expect(focusedPath).toBe("long-notes.md");
    const focusRing = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement;
      const style = getComputedStyle(element);
      return {
        focusVisible: element.matches(":focus-visible"),
        outlineWidth: parseFloat(style.outlineWidth),
      };
    });
    expect(focusRing.focusVisible).toBe(true);
    expect(focusRing.outlineWidth).toBeGreaterThanOrEqual(2);

    await body.evaluate((node) => {
      node.scrollTop = 420;
      node.dispatchEvent(new Event("scroll"));
    });
    await expect
      .poll(() => body.evaluate((node) => node.scrollTop))
      .toBeGreaterThan(350);
    const savedScroll = await body.evaluate((node) => node.scrollTop);

    const zh = fixture.pending.prototypes[1]!;
    const zhRow = dialog.locator(".proposal-prototype-button").nth(1);
    await zhRow.click();
    let attachment = dialog.locator(".prototype-attachment");
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    await expect(zhRow).toHaveAttribute("aria-current", "true");
    await expect(zhRow).toContainText(zh.title);
    let reading = await readLayout(page);
    expect(reading.currentFiles).toEqual([]);

    // Long source keeps the bar, one-row file list and its own two-axis
    // scroller without moving the page.
    await attachment
      .getByRole("button", { name: "只读源码", exact: true })
      .click();
    await attachment
      .getByRole("group", { name: "源文件" })
      .getByRole("button", { name: "app.js" })
      .click();
    const sourcePre = attachment.locator("pre");
    await expect(sourcePre).toContainText("LONG-READER-SOURCE");
    const sourceScroll = await sourcePre.evaluate((node) => ({
      clientWidth: node.clientWidth,
      clientHeight: node.clientHeight,
      scrollWidth: node.scrollWidth,
      scrollHeight: node.scrollHeight,
    }));
    expect(sourceScroll.scrollWidth).toBeGreaterThan(
      sourceScroll.clientWidth + 100,
    );
    expect(sourceScroll.scrollHeight).toBeGreaterThan(
      sourceScroll.clientHeight + 100,
    );
    await sourcePre.evaluate(node => { node.scrollLeft = 100; });
    await expect.poll(() => sourcePre.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
    expect(sourceScroll.clientHeight).toBeGreaterThan(240);
    await expect(
      attachment.locator(".prototype-file-list button"),
    ).toHaveCount(17);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(1440);
    await attachment
      .getByRole("button", { name: "渲染效果", exact: true })
      .click();

    await page.keyboard.press("Escape");
    await expect(attachment).toHaveCount(0);
    await expect(body).toContainText("LONG-NOTES-READER-SCROLL");
    reading = await readLayout(page);
    expect(reading.currentFiles[0]?.path).toBe("long-notes.md");
    expect(await body.evaluate((node) => node.scrollTop)).toBeGreaterThan(
      savedScroll - 20,
    );

    // Selecting a real file while the extra is open closes the canvas and
    // marks only the file that is actually being read.
    await zhRow.click();
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    await dialog
      .locator('.change-reader-file[data-change-file-path="tasks.md"]')
      .click();
    await expect(attachment).toHaveCount(0);
    reading = await readLayout(page);
    expect(reading.currentFiles[0]?.path).toBe("tasks.md");

    // Re-open and shrink to the focused layout.
    await zhRow.click();
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dialog.locator("[data-change-reader]")).toHaveAttribute(
      "data-layout",
      "focus",
    );
    await expect(attachment).toHaveAttribute("aria-label", zh.title);
    await expect(attachment).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth),
      )
      .toBeLessThanOrEqual(390);

    // The directory hides the body even though the body owns the extra fill.
    await toggle.click();
    await expect(directory).toBeVisible();
    await expect(body).toBeHidden();
    // Re-selecting the current prototype returns from the directory to the
    // already-open canvas instead of leaving the directory in front.
    await zhRow.click();
    await expect(directory).toBeHidden();
    await expect(body).toBeVisible();
    await expect(attachment).toBeVisible();
    await expect(attachment).toHaveAttribute("aria-label", zh.title);

    // Escape closes the directory, then the prototype, then the host sheet.
    await toggle.click();
    await expect(body).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(directory).toBeHidden();
    await expect(body).toBeVisible();
    await expect(attachment).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(attachment).toHaveCount(0);
    await expect(dialog).toBeVisible();
    const focusAfterPrototype = await page.evaluate(() => ({
      label: document.activeElement?.getAttribute("aria-label"),
    }));
    // The origin row is inside the closed narrow directory, so the existing
    // fallback focuses the visible directory toggle instead.
    expect(
      focusAfterPrototype.label?.includes(zh.title) ||
        focusAfterPrototype.label === "显示文件目录",
    ).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // The prototype iframe's own Escape follows the same single reading layer.
    const card = page.locator(
      `.question-card.goal-question[data-proposal-id="${fixture.pending.proposalId}"]`,
    );
    await card.getByRole("button", { name: "查看提案", exact: true }).click();
    const reopened = page.getByRole("dialog", {
      name: fixture.pending.title,
    });
    await expect(reopened).toBeVisible();
    // The viewport is still in the focused layout, so the prototype entry is
    // inside the directory that starts closed after reopening the sheet.
    await reopened.locator("[data-change-directory-toggle]").click();
    await expect(reopened.locator("[data-change-directory]")).toBeVisible();
    await reopened.locator(".proposal-prototype-button").nth(1).click();
    attachment = reopened.locator(".prototype-attachment");
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    await attachment
      .frameLocator("iframe")
      .locator("body")
      .press("Escape");
    await expect(attachment).toHaveCount(0);
    await expect(reopened).toBeVisible();

    await page.screenshot({
      path: testInfo.outputPath("proposal-return-narrow.png"),
    });
    await testInfo.attach("proposal-return", {
      body: Buffer.from(
        JSON.stringify(
          {
            selected: selectedStyle,
            focusRing,
            savedScroll,
            restoredScroll: await body.evaluate((node) => node.scrollTop),
          },
          null,
          2,
        ),
      ),
      contentType: "application/json",
    });
  } finally {
    await request.post("/__test/prototype-reader/cleanup");
  }
});

test("task details rows, change selection and nested Escape keep the real reading target", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(120_000);
  const setup = await request.post("/__test/prototype-reader/setup", {
    data: { extended: true },
  });
  expect(setup.ok()).toBeTruthy();
  const fixture = (await setup.json()) as Fixture;
  try {
    await seedSession(page, fixture, false);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const detail = await openTask(page, fixture, false);
    const rows = detail.locator(
      ".task-material-row-prototype .task-material-button",
    );
    const first = rows.nth(0);
    const second = rows.nth(1);
    await expect(rows).toHaveCount(2);

    const entryMetrics = await rows.evaluateAll((buttons) =>
      buttons.map((button) => {
        const bounds = button.getBoundingClientRect();
        const title = button.querySelector("span")!.getBoundingClientRect();
        const icon = button.querySelector("svg")!.getBoundingClientRect();
        return {
          width: Math.round(bounds.width * 10) / 10,
          height: Math.round(bounds.height * 10) / 10,
          titleInside:
            title.left >= bounds.left &&
            title.right <= bounds.right &&
            title.top >= bounds.top &&
            title.bottom <= bounds.bottom,
          iconInside:
            icon.left >= bounds.left &&
            icon.right <= bounds.right &&
            icon.top >= bounds.top &&
            icon.bottom <= bounds.bottom,
          text: button.textContent?.replace(/\s+/g, " ").trim(),
        };
      }),
    );
    for (const metric of entryMetrics) {
      expect(metric.width).toBeGreaterThan(200);
      expect(metric.height).toBeGreaterThanOrEqual(40);
      expect(metric.titleInside).toBe(true);
      expect(metric.iconInside).toBe(true);
      expect(metric.text).toContain("v1");
    }

    // Keyboard activation on the title/version row opens the second reference.
    await second.focus();
    await page.keyboard.press("Enter");
    const longTaskPrototype = fixture.task.prototypes![1]!;
    await expect(detail.locator(".task-reading-header h3")).toHaveText(
      longTaskPrototype.title,
    );
    let attachment = detail.locator(".prototype-attachment");
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    let layout = await readLayout(page);
    expect(layout.taskMaterialButton?.current).toBe(true);
    expect(layout.render.rect?.height).toBeGreaterThan(400);
    assertWithinPane(layout, "preview");
    await page.keyboard.press("Escape");
    await expect(attachment).toHaveCount(0);
    await expect(second).toBeFocused();
    await expect(detail).toBeVisible();

    // Change reader: the selected file owns the soft style and tracked dot.
    const openChange = detail.getByRole("button", {
      name: "查看 OpenSpec Change",
    });
    await openChange.click();
    await expect(openChange).toHaveAttribute("aria-current", "true");
    await expect(first).not.toHaveAttribute("aria-current", "true");
    const body = detail.locator("[data-change-reader-body]");
    await expect(body).toContainText("WORKTREE-TODO-ONE");
    const longFile = detail.locator(
      '.change-reader-file[data-change-file-path="notes/long-body.md"]',
    );
    await expect(longFile).toBeVisible();
    await longFile.click();
    await expect(body).toContainText("WORKTREE-LONG-MARKDOWN");
    layout = await readLayout(page);
    expect(layout.currentFiles[0]?.path).toBe("notes/long-body.md");
    expect(layout.currentFiles[0]?.background).toBe("rgb(234, 240, 245)");
    expect(layout.currentFiles[0]?.color).toBe("rgb(52, 90, 116)");
    expect(layout.currentFiles[0]?.boxShadow).toBe("none");
    expect(layout.currentFiles[0]?.borderLeftWidth).toBe("0px");
    expect(Number(layout.currentFiles[0]?.codeFontWeight)).toBeGreaterThanOrEqual(
      600,
    );
    expect(layout.trackedFiles.count).toBeGreaterThan(0);
    expect(layout.trackedFiles.path).toBe("tasks.md");
    await body.evaluate((node) => {
      node.scrollTop = 300;
      node.dispatchEvent(new Event("scroll"));
    });
    await expect
      .poll(() => body.evaluate((node) => node.scrollTop))
      .toBeGreaterThan(250);
    const savedScroll = await body.evaluate((node) => node.scrollTop);

    // Opening a prototype unmounts the change reader, then Escape returns to
    // the row and reopening Change restores file and scroll state.
    await first.click();
    attachment = detail.locator(".prototype-attachment");
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    layout = await readLayout(page);
    expect(layout.currentFiles).toEqual([]);
    expect(layout.trackedFiles.count).toBe(0);
    await page.keyboard.press("Escape");
    await expect(attachment).toHaveCount(0);
    await expect(first).toBeFocused();
    await openChange.click();
    await expect(body).toContainText("WORKTREE-LONG-MARKDOWN");
    layout = await readLayout(page);
    expect(layout.currentFiles[0]?.path).toBe("notes/long-body.md");
    expect(await body.evaluate((node) => node.scrollTop)).toBeGreaterThan(
      savedScroll - 20,
    );

    // Escape inside the task prototype iframe closes only the prototype.
    await second.click();
    attachment = detail.locator(".prototype-attachment");
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    await attachment.frameLocator("iframe").locator("body").press("Escape");
    await expect(attachment).toHaveCount(0);
    await expect(second).toBeFocused();
    await expect(detail).toBeVisible();

    // Narrow: directory, Change reading and the parent sheet return in layers.
    await page.setViewportSize({ width: 360, height: 800 });
    await openChange.click();
    const toggle = detail.locator("[data-change-directory-toggle]");
    const directory = detail.locator("[data-change-directory]");
    await toggle.click();
    await expect(directory).toBeVisible();
    await expect(body).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(directory).toBeHidden();
    await expect(body).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(openChange).toBeFocused();
    await expect(body).toHaveCount(0);

    // The Task material row/heading relationship remains one title on narrow.
    await second.click();
    attachment = detail.locator(".prototype-attachment");
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    await expect(attachment.locator("strong")).toHaveCount(0);
    await expect(detail.locator(".task-reading-header h3")).toHaveText(
      longTaskPrototype.title,
    );
    layout = await readLayout(page);
    expect(layout.render.rect?.height).toBeGreaterThan(260);
    assertWithinPane(layout, "preview");
    await page.keyboard.press("Escape");
    await expect(attachment).toHaveCount(0);
    await expect(second).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();

    await testInfo.attach("task-reader-layers", {
      body: Buffer.from(
        JSON.stringify({ entryMetrics, savedScroll, longTaskPrototype }, null, 2),
      ),
      contentType: "application/json",
    });
  } finally {
    await request.post("/__test/prototype-reader/cleanup");
  }
});

test("Task reader reserves room for real content under a long shared header", async ({ page, request }, testInfo) => {
  const setup = await request.post("/__test/prototype-reader/setup", { data: { extended: true } });
  expect(setup.ok()).toBeTruthy();
  const fixture = await setup.json() as Fixture;
  const title = "Keep the task context while reading a reference with a narrow viewport and many tags ".repeat(2).slice(0, 120);
  const tags = Array.from({ length: 10 }, (_, index) => `Interface and accessibility check ${index + 1}`);
  const phase = "Checking the real project materials, preserving the active task, and verifying scroll and keyboard navigation. ".repeat(3).trim();
  const pauseReason = "Continue reviewing the original goal and attachments before resuming.";
  try {
    await seedSession(page, fixture, false, "en");
    await page.route(`**${fixtureApi}/tasks/${fixture.task.id}`, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), title, tags, phase, pauseReason } });
    });
    for (const { width, height } of [{ width: 390, height: 844 }, { width: 360, height: 640 }]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${fixturePage}?task=${fixture.task.id}`);
      const detail = page.getByRole("dialog", { name: "Task details" });
      const prototype = detail.locator(".task-material-row-prototype button").last();
      await expect(detail.getByRole("heading", { name: title, exact: true })).toBeVisible();
      await expect(detail.locator(".identity-row code")).toHaveText(fixture.task.id);
      await expect(detail.locator(".detail-tags [data-tag]")).toHaveText(tags);
      await expect(detail.locator(".task-detail-phase")).toHaveText(phase);
      await expect(detail.locator(".pause-reason")).toHaveText(pauseReason);
      const run = detail.getByRole("button", { name: "Run details", exact: true });
      await run.click();
      await expect(page.getByRole("dialog", { name: "Run details" }).getByRole("tab", { name: "Token usage" })).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Escape");
      await expect(run).toBeFocused();

      await prototype.click();
      const attachment = detail.locator(".prototype-attachment");
      await expect(attachment.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
      const layout = await readLayout(page);
      expect(layout.render.rect?.height, `prototype canvas at ${width}×${height}`).toBeGreaterThan(260);
      assertWithinPane(layout, "preview");
      const frame = attachment.frameLocator("iframe");
      await frame.getByRole("button", { name: "切换阅读状态" }).click();
      await expect(frame.locator("#reader-view")).toHaveText("详细阅读状态");
      await testInfo.attach(`task-reader-layout-${width}`, { body: JSON.stringify({ viewport: layout.viewport, canvas: layout.render.rect }), contentType: "application/json" });
      expect(await detail.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`task-long-context-${width}.png`) });

      // Scroll the existing metadata region with the keyboard, without
      // replacing the attached prototype or moving the reader itself.
      const context = detail.locator(".drawer-context");
      await context.focus();
      await expect(context).toBeFocused();
      await page.keyboard.press("End");
      await expect(detail.locator(".pause-reason")).toBeInViewport({ ratio: 1 });
      await run.focus();
      await expect(run).toBeInViewport({ ratio: 1 });
      expect((await attachment.locator(".prototype-render").boundingBox())?.height).toBeCloseTo(layout.render.rect!.height, 0);
      await page.keyboard.press("Escape");
      await expect(attachment).toHaveCount(0);
      await expect(prototype).toBeFocused();

      const change = detail.getByRole("button", { name: "View OpenSpec Change" });
      await change.click();
      const body = detail.locator("[data-change-reader-body]");
      await expect(body).toContainText("WORKTREE-TODO-ONE");
      expect((await body.boundingBox())?.height).toBeGreaterThan(260);
      await page.keyboard.press("Escape");
      await expect(change).toBeFocused();
    }
  } finally {
    await request.post("/__test/prototype-reader/cleanup");
  }
});

test("English narrow reader keeps long titles, paths, tools and failure recovery usable", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(120_000);
  const setup = await request.post("/__test/prototype-reader/setup", {
    data: { extended: true },
  });
  expect(setup.ok()).toBeTruthy();
  const fixture = (await setup.json()) as Fixture;
  const mutations: string[] = [];
  page.on("request", (requestEvent) => {
    if (
      requestEvent.url().includes("/confirm") ||
      (requestEvent.method() === "POST" &&
        new URL(requestEvent.url()).pathname === `${fixtureApi}/tasks`)
    )
      mutations.push(requestEvent.url());
  });
  try {
    await seedSession(page, fixture, false, "en");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(fixturePage);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page
      .getByRole("navigation", { name: "Workspace navigation" })
      .getByRole("button", { name: "Chat" })
      .click();
    await expect(page.getByRole("textbox", { name: "Enter message" })).toBeVisible();
    const card = page.locator(
      `.question-card.goal-question[data-proposal-id="${fixture.pending.proposalId}"]`,
    );
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "View proposal", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: fixture.pending.title });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Show file directory" }).click();
    await expect(dialog.getByRole("navigation", { name: "Change file directory" })).toBeVisible();

    let delayed = false;
    await page.route(`**${fixtureApi}/prototypes/reviews/**/info`, async (route) => {
      if (!delayed) {
        delayed = true;
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
      await route.continue();
    });
    const english = fixture.pending.prototypes[2]!;
    const englishRow = dialog.locator(".proposal-prototype-button").nth(2);
    await englishRow.click();
    const attachment = dialog.locator(".prototype-attachment");
    await expect(attachment.getByRole("status")).toContainText(
      "Loading prototype",
    );
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    await expect(attachment).toHaveAttribute("aria-label", english.title);
    let layout = await readLayout(page);
    expect(layout.language).toBe("en");
    await attachment.getByRole("button", { name: "More" }).click();
    await expect(attachment.locator(".prototype-more-panel code")).toHaveText(english.path);
    await expect(attachment.locator(".prototype-more-panel time")).toBeVisible();
    await attachment.getByRole("button", { name: "More" }).click();
    expect(layout.modeButtons.map((button) => button.name)).toEqual([
      "Preview",
      "Read-only source",
    ]);
    expect(layout.toolbar.buttons.map((button) => button.name)).toEqual(
      expect.arrayContaining(["Preview", "Read-only source", "Content zoom", "Refresh", "More"]),
    );
    expect(layout.render.rect?.height).toBeGreaterThan(260);
    assertWithinPane(layout, "preview");
    expect(layout.attachment?.right).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: testInfo.outputPath("english-390-preview.png"),
    });

    const zoom = attachment.getByRole("button", { name: "Content zoom" });
    const frame = attachment.frameLocator("iframe");
    await frame.locator("#reader-input").fill("keep this page");
    await zoom.click();
    await page.getByRole("button", { name: "75%", exact: true }).click();
    await expect(zoom).toHaveText("75%");
    await attachment.getByRole("button", { name: "Read-only source", exact: true }).click();
    await expect(attachment.locator("pre")).toBeVisible();
    await expect(zoom).toHaveText("100%");
    await attachment.getByRole("group", { name: "Source file" }).getByRole("button", { name: "app.js", exact: true }).click();
    await expect(attachment.locator("pre")).toContainText("reader-toggle");
    await zoom.click();
    await page.getByRole("button", { name: "150%", exact: true }).click();
    await expect(attachment.locator("pre code")).toHaveCSS("zoom", "1.5");
    await zoom.click();
    await page.keyboard.press("Escape");
    await expect(zoom).toBeFocused();
    await expect(zoom).toHaveAttribute("aria-expanded", "false");
    await expect(dialog).toBeVisible();
    await attachment.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(zoom).toHaveText("75%");
    await expect(frame.locator("#reader-input")).toHaveValue("keep this page");
    await attachment.getByRole("button", { name: "Read-only source", exact: true }).click();
    await expect(zoom).toHaveText("150%");
    await expect(attachment.getByRole("group", { name: "Source file" }).getByRole("button", { name: "app.js", exact: true })).toHaveAttribute("aria-pressed", "true");
    await zoom.click();
    await page.getByRole("button", { name: "Reset to 100%" }).click();
    await expect(zoom).toHaveText("100%");
    await expect(attachment.locator("pre code")).toHaveCSS("zoom", "1");
    await expect(attachment.locator(".prototype-file-list button")).toHaveCount(
      9,
    );
    layout = await readLayout(page);
    expect(layout.source.rect?.height).toBeGreaterThan(240);
    assertWithinPane(layout, "source");
    await page.screenshot({
      path: testInfo.outputPath("english-390-source.png"),
    });

    // A failed export keeps the real source readable and reports the failure.
    await page.route(
      `**${fixtureApi}/prototypes/**/archive`,
      (route) => route.fulfill({ status: 500, json: { error: "fixture" } }),
      { times: 1 },
    );
    await attachment.getByRole("button", { name: "More" }).click();
    await attachment.getByRole("button", { name: "Export ZIP" }).click();
    await expect(attachment.getByRole("status")).toContainText(
      "Export failed",
    );
    await expect(attachment.locator("pre")).toBeVisible();
    await attachment.getByRole("button", { name: "Refresh" }).click();
    await expect(attachment.getByRole("status")).toHaveCount(0);
    await expect(attachment.locator("pre")).toBeVisible();

    // Ordinary missing metadata disables the detail actions; refresh restores
    // the same reviewed reference without navigating away.
    await page.route(
      `**${fixtureApi}/prototypes/reviews/**/info`,
      (route) => route.fulfill({ status: 404, json: { error: "fixture" } }),
      { times: 1 },
    );
    await attachment.getByRole("button", { name: "Refresh" }).click();
    await expect(attachment.locator(".prototype-render-status")).toContainText("Prototype unavailable");
    for (const name of ["Preview", "Read-only source"]) {
      await expect(attachment.getByRole("button", { name, exact: true })).toBeDisabled();
    }
    await attachment.getByRole("button", { name: "More" }).click();
    await expect(attachment.getByRole("button", { name: "Export ZIP" })).toBeDisabled();
    await attachment.getByRole("button", { name: "More" }).click();
    await expect(attachment.locator("iframe")).toHaveCount(0);
    await attachment.locator(".prototype-render-status").getByRole("button", { name: "Refresh" }).click();
    await expect(attachment.getByRole("status")).toHaveCount(0);
    await expect(attachment.locator("pre")).toBeVisible();
    await expect(attachment).toHaveAttribute("aria-label", english.title);
    await attachment.getByRole("button", { name: "More" }).click();
    await expect(attachment.locator(".prototype-more-panel code")).toHaveText(english.path);
    await attachment.getByRole("button", { name: "More" }).click();

    // A stale reviewed prototype disables mode actions until a real refresh.
    await page.route(
      `**${fixtureApi}/prototypes/reviews/**/info`,
      (route) =>
        route.fulfill({
          status: 409,
          json: { code: "PROPOSAL_CHANGED" },
        }),
      { times: 1 },
    );
    await attachment.getByRole("button", { name: "Refresh" }).click();
    await expect(attachment.locator(".prototype-render-status")).toContainText(
      "no longer matches the reviewed version",
    );
    await expect(
      attachment.getByRole("button", { name: "Preview" }),
    ).toBeDisabled();
    await expect(
      attachment.getByRole("button", { name: "Read-only source" }),
    ).toBeDisabled();
    await attachment.locator(".prototype-render-status").getByRole("button", { name: "Refresh" }).click();
    await expect(attachment.getByRole("status")).toHaveCount(0);
    await expect(attachment.locator("pre")).toBeVisible();
    await expect(attachment.getByRole("group", { name: "Source file" }).getByRole("button", { name: "app.js", exact: true })).toHaveAttribute("aria-pressed", "true");

    await attachment
      .getByRole("button", { name: "Preview", exact: true })
      .click();
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    await expect(zoom).toHaveText("75%");
    await expect(attachment.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");
    await frame.locator("#reader-input").fill("recovered canvas");
    await frame.locator("#reader-toggle").click();
    await expect(frame.locator("#reader-view")).toHaveAttribute("data-view", "details");
    await zoom.click();
    await page.getByRole("button", { name: "Reset to 100%" }).click();
    await expect(zoom).toHaveText("100%");
    await expect(frame.locator("#reader-input")).toHaveValue("recovered canvas");
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(attachment).toHaveAttribute("aria-label", english.title);
    layout = await readLayout(page);
    // The long English title, full wrapped path and two-line mode labels
    // necessarily take more height than the 390px case. The canvas still
    // exceeds the old 220px cap and leaves no bottom gap.
    expect(layout.render.rect?.height).toBeGreaterThan(240);
    assertWithinPane(layout, "preview");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(360);
    await page.screenshot({
      path: testInfo.outputPath("english-360-preview.png"),
    });

    // A failed iframe load reports its own error and the toolbar refresh
    // recovers to a real ready canvas.
    await page.route(
      "**/files/index.html*",
      (route) => route.abort("failed"),
      { times: 1 },
    );
    await attachment.getByRole("button", { name: "Refresh" }).click();
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "error",
      { timeout: 15_000 },
    );
    await expect(attachment.getByRole("status")).toContainText(
      "failed to render",
    );
    await attachment
      .locator(".prototype-render-status")
      .getByRole("button", { name: "Refresh" })
      .click();
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    layout = await readLayout(page);
    expect(layout.render.rect?.height).toBeGreaterThan(240);
    assertWithinPane(layout, "preview");
    await page.screenshot({
      path: testInfo.outputPath("english-360-recovered.png"),
    });
    expect(mutations).toEqual([]);

    await testInfo.attach("english-reader", {
      body: Buffer.from(
        JSON.stringify({ english, layout, mutations }, null, 2),
      ),
      contentType: "application/json",
    });
  } finally {
    await request.post("/__test/prototype-reader/cleanup");
  }
});

test("split Chat keeps the current prototype reference and draft through resize", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(120_000);
  const setup = await request.post("/__test/prototype-reader/setup");
  expect(setup.ok()).toBeTruthy();
  const fixture = (await setup.json()) as Fixture;
  try {
    await seedSession(page, fixture, true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(fixturePage);
    const separator = page.getByRole("separator", {
      name: "调整左侧 Chat 宽度",
    });
    await expect(separator).toBeVisible();
    await page
      .getByRole("navigation", { name: "工作区导航" })
      .getByRole("button", { name: "Chat" })
      .click();
    const draft = page.getByRole("textbox", { name: "输入消息" });
    await expect(draft).toBeVisible();
    const draftText = "并排保留的草稿";
    await draft.fill(draftText);
    const card = page.locator(
      `.question-card.goal-question[data-proposal-id="${fixture.pending.proposalId}"]`,
    );
    await card.getByRole("button", { name: "查看提案", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: fixture.pending.title });
    await expect(dialog).toBeVisible();
    const row = dialog.locator(".proposal-prototype-button").first();
    await row.click();
    const attachment = dialog.locator(".prototype-attachment");
    await expect(attachment.locator(".prototype-render")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 20_000 },
    );
    let layout = await readLayout(page);
    await expect(attachment).toHaveAttribute("aria-label", fixture.pending.prototype.title);
    expect(layout.proposalButton?.current).toBe(true);
    expect(layout.render.rect?.height).toBeGreaterThan(260);
    await expect(dialog.locator('[data-change-reader]')).toHaveAttribute('data-layout', 'split');
    await expect(row).toBeVisible();
    const geometry = await dialog.evaluate(el => {
      const d = el.getBoundingClientRect();
      const w = el.querySelector('.proposal-workspace')!.getBoundingClientRect();
      return { dialog: d.width, workspace: w.width, x: d.x, viewport: innerWidth };
    });
    expect(Math.abs(geometry.workspace - (geometry.dialog - 2))).toBeLessThan(2);
    expect(Math.abs(geometry.x * 2 + geometry.dialog - geometry.viewport)).toBeLessThan(2);
    await testInfo.attach('split-prototype-geometry', { body: Buffer.from(JSON.stringify(geometry)), contentType: 'application/json' });

    await page.setViewportSize({ width: 960, height: 660 });
    await expect(attachment).toHaveAttribute("aria-label", fixture.pending.prototype.title);
    await expect(attachment).toBeVisible();
    layout = await readLayout(page);
    expect(layout.render.rect?.height).toBeGreaterThan(200);
    assertWithinPane(layout, "preview");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(960);

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(attachment).toHaveAttribute("aria-label", fixture.pending.prototype.title);
    layout = await readLayout(page);
    expect(layout.render.rect?.height).toBeGreaterThan(260);
    assertWithinPane(layout, "preview");

    await page.keyboard.press("Escape");
    await expect(attachment).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(draft).toHaveJSProperty("textContent", draftText);

    // Below the 970px split breakpoint the workbench keeps the Chat context
    // and drops the split. Exercise either real state without requiring a
    // particular responsive transition.
    const exit = page.getByRole("button", { name: "退出并排" });
    if (await exit.isVisible()) {
      await exit.click();
      await expect(separator).toBeHidden();
    }
    await page.getByRole("button", { name: "与任务看板并排" }).click();
    await expect(separator).toBeVisible();
    await expect(draft).toHaveJSProperty("textContent", draftText);
    await exit.click();
    await expect(separator).toBeHidden();

    await testInfo.attach("split-chat-context", {
      body: Buffer.from(
        JSON.stringify(
          { draftText, heading: fixture.pending.prototype.title },
          null,
          2,
        ),
      ),
      contentType: "application/json",
    });
  } finally {
    await request.post("/__test/prototype-reader/cleanup");
  }
});
