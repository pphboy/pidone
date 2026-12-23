import { writeFile } from "node:fs/promises";
import { test, expect, type APIRequestContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { TaskTeamSummary } from "../../src/shared/worker-observability";

async function openTeam(page: Page, id: string, english = false) {
  await page.goto("/projects/P-000000000001");
  await page.locator(`.task-card[data-task-id="${id}"]`).click();
  const detail = page.getByRole("dialog", { name: english ? "Task details" : "Task 详情" });
  await detail.getByRole("tab", { name: english ? "Team" : "团队", exact: true }).click();
  return detail;
}

async function logViewport(logs: Locator) {
  return logs.evaluate((node) => {
    const bounds = node.getBoundingClientRect();
    return {
      height: bounds.height,
      bottom: node.scrollHeight - node.scrollTop - node.clientHeight,
      rows: [...node.querySelectorAll<HTMLElement>(".log-entry")]
        .map((row) => {
          const rect = row.getBoundingClientRect();
          return {
            seq: Number(row.dataset.seq),
            top: rect.top - bounds.top,
            bottom: rect.bottom - bounds.top,
            text: row.innerText.slice(0, 120),
          };
        })
        // Include partially-visible edge rows: the reading anchor is the row
        // crossing the fold, not only rows fully inside the list.
        .filter((row) => row.bottom > 0 && row.top < bounds.height)
        .sort((left, right) => left.top - right.top),
    };
  });
}

async function visibleLogRows(logs: Locator) {
  return (await logViewport(logs)).rows;
}

async function waitForVisibleRows(logs: Locator) {
  await expect.poll(async () => (await visibleLogRows(logs)).length).toBeGreaterThan(0);
}

async function expectRowInViewport(logs: Locator, seq: number) {
  const view = await logViewport(logs);
  const row = view.rows.find((candidate) => candidate.seq === seq);
  expect(row, `record ${seq} must be inside the log viewport`).toBeTruthy();
  expect(row!.bottom).toBeLessThanOrEqual(view.height + 1);
}

async function expectTailInViewport(logs: Locator, text: string) {
  // Wait for the virtual range to commit before reading geometry; Playwright's
  // visibility check is DOM-based, so the bounding box below proves viewport.
  await expect(logs.locator(".log-entry").filter({ hasText: text })).toBeVisible();
  const view = await logViewport(logs);
  const tail = view.rows.at(-1);
  expect(tail?.text).toContain(text);
  expect(tail!.bottom).toBeLessThanOrEqual(view.height + 1);
  expect(view.bottom).toBeLessThan(3);
}

function announcement(detail: Locator) {
  return detail.locator(".team-log > .sr-only[role='status'][aria-live='polite']");
}

async function scrollToOldest(page: Page, logs: Locator) {
  await logs.hover();
  // Repeated wheel gestures reach the oldest rows and cancel pending tail
  // alignment. The virtual list mounts rows along the way.
  for (let attempt = 0; attempt < 8; attempt++) {
    await page.mouse.wheel(0, -20000);
    if ((await logs.evaluate((node) => node.scrollTop)) < 20) break;
  }
  await expect.poll(() => logs.evaluate((node) => node.scrollTop)).toBeLessThan(20);
  await waitForVisibleRows(logs);
  // Nudge the top rows one pixel so the reader-anchor scroll event sees the
  // mounted records instead of an empty virtual range.
  await logs.evaluate((node) => { node.scrollTop = 1; });
  await logs.evaluate((node) => { node.scrollTop = 0; });
  await expect.poll(() => logs.evaluate((node) => node.scrollTop)).toBeLessThan(20);
  await waitForVisibleRows(logs);
  await expect(page.getByRole("button", { name: "跳到最新记录" })).toBeVisible();
}

async function waitForMemberLog(detail: Locator, member: string, label: string) {
  await expect(detail.locator(".task-team-member").filter({ hasText: member })).toHaveAccessibleDescription(new RegExp(label));
}

async function settleFrames(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function rowGeometry(logs: Locator, key: string) {
  return logs.evaluate((node, entryKey) => {
    const entries = [...node.querySelectorAll<HTMLElement>(".log-entry")];
    const entry = entries.find((candidate) => candidate.dataset.key === entryKey);
    if (!entry) throw new Error(`Missing log entry ${entryKey}`);
    const bounds = node.getBoundingClientRect();
    const relative = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left - bounds.left,
        top: rect.top - bounds.top,
        width: rect.width,
        height: rect.height,
      };
    };
    const sibling = entry.nextElementSibling instanceof HTMLElement
      ? entry.nextElementSibling
      : entry.previousElementSibling instanceof HTMLElement
        ? entry.previousElementSibling
        : null;
    return {
      scrollTop: node.scrollTop,
      scrollHeight: node.scrollHeight,
      row: relative(entry),
      sibling: sibling?.classList.contains("log-entry") ? relative(sibling) : null,
    };
  }, key);
}

function expectStableGeometry(
  before: Awaited<ReturnType<typeof rowGeometry>>,
  after: Awaited<ReturnType<typeof rowGeometry>>,
) {
  expect(after.scrollTop).toBe(before.scrollTop);
  expect(after.scrollHeight).toBe(before.scrollHeight);
  for (const edge of ["row", "sibling"] as const) {
    const first = before[edge];
    const second = after[edge];
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    for (const property of ["left", "top", "width", "height"] as const) {
      expect(Math.abs(second![property] - first![property])).toBeLessThan(0.5);
    }
  }
}

async function moveToCenter(page: Page, target: Locator) {
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

type FixtureRole = "taskLead" | "worker";
type FixtureStatus = "running" | "completed" | "paused" | "failed";

interface FixtureMember {
  key: string;
  name: string;
  role: FixtureRole;
  status: FixtureStatus;
  at: number;
  thinkingLevel?: "off" | "high";
}

const fixtureAt = (seconds: number) =>
  `2026-01-01T00:00:${String(seconds).padStart(2, "0")}Z`;

async function putMember(
  request: APIRequestContext,
  taskId: string,
  member: FixtureMember,
) {
  const id = `${taskId}-${member.key}`;
  const response = await request.post(`/__test/live/${taskId}/identity`, {
    data: {
      id,
      name: member.name,
      role: member.role,
      status: member.status,
      createdAt: fixtureAt(member.at),
      thinkingLevel: member.thinkingLevel ?? null,
    },
  });
  expect(response.ok()).toBeTruthy();
  return id;
}

function groupedMemberIds(taskId: string, members: FixtureMember[]) {
  const ordered = [...members].sort((left, right) => left.at - right.at);
  const active = (member: FixtureMember) =>
    member.role === "worker" && member.status === "running";
  return [
    ...ordered.filter((member) => member.role === "taskLead"),
    ...ordered.filter(active),
    ...ordered.filter((member) => member.role !== "taskLead" && !active(member)),
  ].map((member) => `${taskId}-${member.key}`);
}

async function memberIds(detail: Locator) {
  return detail.locator(".task-team-member").evaluateAll((nodes) =>
    nodes.map((node) => (node as HTMLElement).dataset.executionId ?? ""),
  );
}

async function expectMemberOrder(detail: Locator, ids: string[]) {
  await expect
    .poll(() => memberIds(detail))
    .toEqual(ids);
}

async function rosterGeometry(detail: Locator) {
  return detail.locator(".task-team-roster").evaluate((node) => {
    const roster = node as HTMLElement;
    const bounds = roster.getBoundingClientRect();
    const viewportTop = bounds.top + roster.clientTop;
    return {
      scrollTop: roster.scrollTop,
      scrollHeight: roster.scrollHeight,
      clientHeight: roster.clientHeight,
      cards: [...roster.querySelectorAll<HTMLElement>(".task-team-member-row")].map(
        (card, index) => {
          const rect = card.getBoundingClientRect();
          return {
            index,
            id: card.querySelector<HTMLElement>("[data-execution-id]")?.dataset.executionId ?? "",
            top: rect.top - viewportTop,
            bottom: rect.bottom - viewportTop,
            height: rect.height,
          };
        },
      ),
    };
  });
}

type RosterGeometry = Awaited<ReturnType<typeof rosterGeometry>>;

function visibleMembers(geometry: RosterGeometry) {
  return geometry.cards.filter(
    (card) => card.bottom > 0 && card.top < geometry.clientHeight,
  );
}

async function memberRange(detail: Locator) {
  const text = (await detail.locator(".task-team-heading h2").innerText())
    .replace(/\s+/g, " ")
    .trim();
  const match = text.match(/^成员 (?:(\d+)–(\d+) \/ )?(\d+)$/);
  if (!match) throw new Error(`Unexpected member range: ${text}`);
  return {
    first: Number(match[1] ?? 1),
    last: Number(match[2] ?? match[3]),
    total: Number(match[3]),
  };
}

async function expectRangeMatchesGeometry(detail: Locator) {
  await expect
    .poll(async () => {
      const geometry = await rosterGeometry(detail);
      const range = await memberRange(detail);
      const visible = visibleMembers(geometry);
      return {
        first: range.first === (visible[0]?.index ?? 0) + 1,
        last: range.last === (visible.at(-1)?.index ?? 0) + 1,
        total: range.total === geometry.cards.length,
      };
    })
    .toEqual({ first: true, last: true, total: true });
}

test("execution context pressure uses the 60% and 85% boundaries and clears after compaction", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  const id = `${task.id}-pressure`;
  const identity = { id, name: "Pressure fixture", role: "worker", status: "running", createdAt: new Date().toISOString() };
  const putIdentity = async () => expect((await request.post(`/__test/live/${task.id}/identity`, { data: identity })).ok()).toBe(true);
  await putIdentity();

  let percent: number | null = 59.9;
  await page.route(`**/tasks/${task.id}/monitor/executions/${id}`, async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.execution.context = { tokens: percent == null ? null : Math.round(percent * 10), window: 1000, percent, sampledAt: new Date().toISOString() };
    data.execution.compactions = percent == null ? 1 : 0;
    await route.fulfill({ response, json: data });
  });
  const detail = await openTeam(page, task.id);
  await detail.locator(`.task-team-member[data-execution-id="${id}"]`).click();
  const dialog = page.getByRole("dialog", { name: "运行详情" });
  await expect(dialog.getByText("59.9% · 正常", { exact: true })).toBeVisible();
  for (const [next, pressure] of [[60, "注意"], [84.9, "注意"], [85, "高压力"]] as const) {
    percent = next;
    await putIdentity(); // A real SSE invalidation, not a reload or interval.
    await expect(dialog.getByText(`${next}% · ${pressure}`, { exact: true })).toBeVisible();
  }
  percent = null;
  await putIdentity();
  await expect(dialog.getByText("— · 未知", { exact: true })).toBeVisible();
  const context = dialog.getByText("上下文", { exact: true }).locator("..").locator("dd");
  await expect(context).toContainText("— /");
  await expect(context.locator('[data-compact="1K"]')).toBeVisible();
  await expect(dialog.getByText("成功压缩次数", { exact: true }).locator("..").locator("dd")).toHaveText("1");
  await expect(dialog.getByText("85% · 高压力", { exact: true })).toHaveCount(0);
});

const longMemberName = "团队长名 · 验证多项目隔离、实时更新和成员执行历史记录";

function recordRosterHints(detail: Locator, info: TestInfo, file: string) {
  const measurements: Record<string, unknown> = {};
  const hint = detail.locator(".task-team-hint");
  const capture = async (state: string, screenshot = false) => {
    const sample = await detail.evaluate(sheet => {
      const bounds = (node: Element) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x, y, width, height };
      };
      const viewport = (node: HTMLElement) => ({
        ...bounds(node), clientWidth: node.clientWidth, clientHeight: node.clientHeight,
        scrollWidth: node.scrollWidth, scrollHeight: node.scrollHeight, scrollTop: node.scrollTop,
      });
      const roster = sheet.querySelector<HTMLElement>(".task-team-roster")!;
      const log = sheet.querySelector<HTMLElement>(".log-stream")!;
      const logViewport = viewport(log);
      return {
        layout: {
          roster: viewport(roster),
          rows: [...roster.querySelectorAll(".task-team-member-row")].map(row => ({
            ...bounds(row),
            columns: [...row.querySelectorAll(".pixel-avatar, strong, small, time, .task-team-member-status, .task-team-member-chevron, .task-team-icon")].map(bounds),
          })),
          range: sheet.querySelector(".task-team-heading h2")?.textContent,
          pagination: [...sheet.querySelectorAll<HTMLButtonElement>(".task-team-arrows button")]
            .map(button => ({ ...bounds(button), disabled: button.disabled })),
          log: {
            ...logViewport,
            visibleRows: [...log.querySelectorAll<HTMLElement>(".log-entry")].flatMap(row => {
              const rect = bounds(row);
              const { y, height } = logViewport;
              return rect.y + rect.height > y && rect.y < y + height ? [{ seq: row.dataset.seq, ...rect }] : [];
            }),
          },
          filter: sheet.querySelector<HTMLSelectElement>(".task-team-log-heading select")?.value,
        },
        hints: [...sheet.querySelectorAll(".task-team-hint:not([hidden])")].map(node => node.textContent),
        generic: [...sheet.querySelectorAll("button[data-team-hint]:is(:hover, :focus-visible)")]
          .map(node => ({ label: node.getAttribute("aria-label"), content: getComputedStyle(node, "::after").content }))
          .filter(({ content }) => content !== "none" && content !== "normal"),
      };
    });
    measurements[state] = sample;
    await writeFile(info.outputPath(`${file}-geometry.json`), JSON.stringify(measurements, null, 2));
    if (screenshot) await detail.page().screenshot({ path: info.outputPath(`${file}.png`) });
    expect.soft(sample.generic, `${state}: no generic hint on any roster control`).toEqual([]);
    return sample;
  };
  return { hint, capture };
}

async function expectHintFocus(button: Locator) {
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS("outline-style", "solid");
  await expect(button).toHaveCSS("outline-width", "2px");
}

test("three-member roster shows one hint without overflow or layout shift", async ({ page, request }, info) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  const leadId = await putMember(request, task.id, { key: "lead", name: "团队负责人", role: "taskLead", status: "completed", at: 1 });
  const longId = await putMember(request, task.id, { key: "long", name: longMemberName, role: "worker", status: "running", at: 2, thinkingLevel: "high" });
  const lastId = await putMember(request, task.id, { key: "last", name: "浏览器回归", role: "worker", status: "completed", at: 3 });
  const latest = "已核对成员预览和日志位置";
  expect((await request.post(`/__test/live/${task.id}/event`, { data: {
    actorId: longId, role: "worker", label: latest,
  } })).ok()).toBeTruthy();
  const detail = await openTeam(page, task.id);
  const lead = detail.locator(`[data-execution-id="${leadId}"]`);
  const long = detail.locator(`[data-execution-id="${longId}"]`);
  const last = detail.locator(`[data-execution-id="${lastId}"]`);
  const funnel = last.locator("+ .task-team-icon");
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  const { hint, capture } = recordRosterHints(detail, info, "short-roster-hint");
  const longPreview = new RegExp(`${longMemberName} · high · 执行中.*${latest}`);
  await expectMemberOrder(detail, [leadId, longId, lastId]);
  await expect(logs.getByRole("button", { name: new RegExp(latest) })).toBeVisible();
  await expect(long).toHaveAccessibleDescription(new RegExp(latest));
  expect(await long.locator("strong").evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  await settleFrames(page);
  const idle = await capture("idle");
  expect(idle.hints).toEqual([]);
  expect(idle.layout.roster.scrollHeight).toBe(idle.layout.roster.clientHeight);
  expect(idle.layout.roster.scrollWidth).toBe(idle.layout.roster.clientWidth);
  expect(idle.layout.pagination).toEqual([]);
  const measure = async (state: string, screenshot = false) => {
    const sample = await capture(state, screenshot);
    expect.soft(sample.layout, state).toEqual(idle.layout);
    return sample;
  };

  await moveToCenter(page, long);
  expect((await measure("second-enter")).hints).toEqual([]);
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText(longPreview);
  await measure("second-preview", true);
  await moveToCenter(page, last);
  await expect(hint).toHaveText(/^浏览器回归 · 已完成/);
  await measure("last-preview");
  await moveToCenter(page, funnel);
  await expect(hint).toHaveText("筛选日志");
  await expect(funnel).toHaveAccessibleName(new RegExp(`筛选日志.*${lastId}`));
  await measure("last-filter");
  await page.mouse.move(1, 1);
  await expect(hint).toBeHidden();
  await measure("pointer-left");

  const tabTo = async (button: Locator, label: string | RegExp, state: string) => {
    await page.keyboard.press("Tab");
    await expectHintFocus(button);
    await expect(hint).toBeVisible();
    await expect(hint).toHaveText(label);
    await measure(state);
  };
  await lead.focus();
  await tabTo(lead.locator("+ .task-team-icon"), "筛选日志", "tab-lead-filter");
  await tabTo(long, longPreview, "tab-second");
  await tabTo(long.locator("+ .task-team-icon"), "筛选日志", "tab-second-filter");
  await tabTo(last, /^浏览器回归 · 已完成/, "tab-last");
  await tabTo(funnel, "筛选日志", "tab-last-filter");
  await page.keyboard.press("Tab");
  await expect(detail.getByLabel("筛选执行成员")).toBeFocused();
  await expect(hint).toBeHidden();
  await measure("tab-left");

  const close = detail.getByRole("button", { name: "关闭详情" });
  await close.hover();
  await expect.poll(() => close.evaluate(node => getComputedStyle(node, "::after").content)).toBe('"关闭"');
  await expect(hint).toBeHidden();
});

async function seedLargeRoster(request: APIRequestContext) {
  const seeded = await request.post("/__test/live/team-observability");
  expect(seeded.ok()).toBeTruthy();
  const { taskId, activeId, historyId } = await seeded.json() as { taskId: string; activeId: string; historyId: string };
  // Three leads, then three active workers (including the seeded one), then
  // the seeded same-name history and other history. Only the existing two
  // workers have rich detail records, including the historical zero metrics.
  const earlier = Date.now() - 120_000;
  const later = Date.now() - 1000;
  const roles = ["TaskLead", longMemberName, "TaskLead · 复核", "界面回归", "事件校验"];
  let lastId = "";
  for (let i = 0; i < 40; i++) {
    const response = await request.post(`/__test/live/${taskId}/identity`, { data: {
      id: `${taskId}-identity-${i}`,
      name: roles[i] ?? `检查 ${String(i - 4).padStart(2, "0")}`,
      role: i < 3 ? "taskLead" : "worker",
      status: i === 0 ? "paused" : i === 2 || i % 9 === 8 ? "failed" : i < 5 && i >= 3 ? "running" : "completed",
      createdAt: new Date(i < 4 ? earlier + i * 1000 : later + i * 16).toISOString(),
      thinkingLevel: i === 0 ? "off" : i === 1 ? null : i === 2 ? "high" : "medium",
    } });
    expect(response.ok()).toBeTruthy();
    lastId = `${taskId}-identity-${i}`;
  }
  // Plain public messages keep the screenshots close to the customer's log
  // stream and give a reliable old reading position on both viewports.
  for (let i = 0; i < 28; i++) {
    const response = await request.post(`/__test/live/${taskId}/event`, { data: {
      actorId: activeId, role: "worker", label: `公开日志 ${String(i + 1).padStart(2, "0")} · 回归检查通过`,
    } });
    expect(response.ok()).toBeTruthy();
  }
  expect((await request.post(`/__test/live/${taskId}/event`, { data: {
    actorId: historyId, role: "worker", label: "历史执行：已核对交付结果",
  } })).ok()).toBeTruthy();
  return { taskId, activeId, historyId, lastId };
}

async function captureRoster(page: Page, detail: Locator, logs: Locator, info: TestInfo, state: string) {
  const roster = await rosterGeometry(detail);
  const complete = roster.cards.filter(row => row.top >= -0.5 && row.bottom <= roster.clientHeight + 0.5);
  expect(complete.length).toBeGreaterThanOrEqual(4);
  const fullyVisibleLogs = (view: Awaited<ReturnType<typeof logViewport>>) =>
    view.rows.filter(row => row.top >= -1 && row.bottom <= view.height + 1);
  await expect.poll(async () => fullyVisibleLogs(await logViewport(logs)).length).toBeGreaterThan(0);
  const view = await logViewport(logs);
  const completeLogs = fullyVisibleLogs(view);
  const geometry = {
    viewport: page.viewportSize(), drawerWidth: (await detail.boundingBox())?.width,
    members: complete.length, rosterHeight: roster.clientHeight,
    rowHeight: complete[0]?.height, logHeight: view.height, completeLogRows: completeLogs.length,
    firstLog: completeLogs[0]?.text, lastLog: completeLogs.at(-1)?.text,
  };
  const measurement = info.outputPath(`${state}-geometry.json`);
  await writeFile(measurement, JSON.stringify(geometry, null, 2));
  await info.attach(`${state}-geometry`, { path: measurement, contentType: "application/json" });
  await page.screenshot({ path: info.outputPath(`${state}.png`), animations: "disabled" });
}

const rosterLayouts = [
  { label: "desktop zh light", width: 1440, height: 1000, hasTouch: false, english: false, colorScheme: "light" },
  { label: "360px zh light touch", width: 360, height: 800, hasTouch: true, english: false, colorScheme: "light" },
  { label: "360px en dark touch", width: 360, height: 800, hasTouch: true, english: true, colorScheme: "dark" },
] as const;

for (const layout of rosterLayouts) test.describe(layout.label, () => {
  test.use({ viewport: { width: layout.width, height: layout.height }, hasTouch: layout.hasTouch, colorScheme: layout.colorScheme });

  test("42 executions stay compact; tools filter logs and details preserve the reading position", async ({ page, request, context, browserName }, info) => {
    const { english, hasTouch } = layout;
    const text = (zh: string, en: string) => english ? en : zh;
    const { taskId, activeId, historyId, lastId } = await seedLargeRoster(request);
    const executionReads: string[] = [];
    page.on("request", req => {
      const path = new URL(req.url()).pathname;
      if (path.includes(`/tasks/${taskId}/monitor/executions/`)) executionReads.push(path.split("/").at(-1)!);
    });
    if (english) await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
    if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    // There is no public fixture endpoint for an unstarted job. Extend only
    // the lightweight response to test presentation; roster + logs + details
    // still read the actual persisted executions from the isolation server.
    await page.route(`**/tasks/${taskId}/monitor/team`, async route => {
      const response = await route.fetch();
      const data = await response.json() as TaskTeamSummary;
      data.unstarted.push({ goalRevision: 1, workItemId: "pending", name: "补充验证", objective: "运行额外检查", state: "blocked", reason: "等待测试环境", dependencies: [] });
      await route.fulfill({ response, json: data });
    });
    const detail = await openTeam(page, taskId, english);
    if (layout.colorScheme === "dark") {
      // The workbench has no dark setting. Use the same dark token fixture
      // as worker-execution-detail.spec.ts to exercise inherited colours.
      await page.addStyleTag({ content: `:root {
        color-scheme: dark; --aw-canvas: #1d2126; --aw-workspace: #13161a; --aw-sidebar: #252b32;
        --aw-hover: #2b333d; --aw-line: #373f49; --aw-line-strong: #66717c; --aw-ink: #edf1f5;
        --aw-secondary: #c6cdd7; --aw-muted: #acb6c4; --aw-accent: #a2c7e7; --aw-selected: #263f52;
        --aw-success: #85d2ad; --aw-attention: #edbf78; --aw-danger: #ffa096; --aw-focus: #a2c7e7;
      }` });
    }
    const roster = detail.locator(".task-team-roster");
    const rows = roster.locator(".task-team-member");
    const logs = detail.getByRole("log", { name: text("Task 执行日志", "Task execution log") });
    const filter = detail.getByRole("combobox", { name: text("筛选执行成员", "Filter execution members") });
    const next = detail.getByRole("button", { name: text("下一组成员", "Next members") });
    const dialog = page.getByRole("dialog", { name: text("运行详情", "Run details") });
    const close = dialog.getByRole("button", { name: text("关闭运行详情", "Close run details") });
    const member = (id: string) => roster.locator(`[data-execution-id="${id}"]`);
    const funnel = (id: string) => roster.locator(`[data-execution-id="${id}"] + .task-team-icon`);
    const active = member(activeId);
    const history = member(historyId);
    const activeFunnel = funnel(activeId);
    const hint = page.locator(".task-team-hint:visible");
    const assertIconOnly = async (button: Locator, minSize: number) => {
      await expect(button.locator("svg")).toBeVisible();
      await expect(button).toHaveText("");
      const box = (await button.boundingBox())!;
      expect(Math.min(box.height, box.width)).toBeGreaterThanOrEqual(minSize);
    };

    await expect(rows).toHaveCount(42);
    await expect(detail.locator(".task-team-heading h2")).toHaveText(new RegExp(`^${text("成员", "Members")} \\d+–\\d+ / 42$`));
    await expect(rows.first().locator("small")).toHaveText("off");
    await expect(rows.nth(1).locator("small")).toHaveCount(0);
    const long = rows.nth(1).locator("strong");
    await expect(rows.nth(1)).toHaveAccessibleName(new RegExp(longMemberName));
    expect(await long.evaluate(node => node.scrollWidth > node.clientWidth && getComputedStyle(node).textOverflow === "ellipsis")).toBe(true);
    const statuses = [text("已暂停", "Paused"), text("已完成", "Completed"), text("失败", "Failed"), text("执行中", "Running")];
    for (const [i, label] of statuses.entries()) await expect(rows.nth(i).locator(".task-team-member-status")).toHaveText(label);
    const duration = rows.first().locator(".task-team-member-duration");
    if (hasTouch) await expect(duration).toBeHidden();
    else await expect(duration).toBeVisible();
    const alignment = await roster.locator(".task-team-member-row").evaluateAll(nodes => nodes.map(row => {
      const bounds = row.getBoundingClientRect();
      const selectors = [".pixel-avatar", "strong", "small", "time", ".task-team-status", ".task-team-member-chevron", ".task-team-icon"];
      const visible = selectors.flatMap(selector => {
        const element = row.querySelector(selector);
        const rect = element?.getBoundingClientRect();
        return rect?.width && rect.height ? [{ x: rect.x, right: rect.right, y: (rect.top + rect.bottom) / 2 }] : [];
      });
      return {
        height: bounds.height,
        aligned: visible.length >= 5 && visible.every(rect => Math.abs(rect.y - (bounds.top + bounds.bottom) / 2) <= 2 && rect.x >= bounds.x && rect.right <= bounds.right + 1),
      };
    }));
    expect(new Set(alignment.map(row => row.height)).size).toBe(1);
    expect(alignment[0]?.height).toBeGreaterThanOrEqual(44);
    expect(alignment[0]?.height).toBeLessThanOrEqual(50);
    expect(alignment.every(row => row.aligned)).toBe(true);
    await expect(roster.locator(".task-team-objective, [role='progressbar']")).toHaveCount(0);
    await expect(roster).not.toContainText(/未记录目标|Objective not recorded|暂无进行中的动作|No active operation/);
    const pending = detail.locator(".task-team-unstarted");
    const pendingToggle = pending.locator("summary");
    await expect(pendingToggle).toHaveText(text("未开工 · 1", "Not started · 1"));
    await pendingToggle.click();
    await expect(pending).toContainText(text("受阻", "Blocked"));
    await expect(pending.getByText("等待测试环境")).toBeVisible();
    await expect(rows).toHaveCount(42);
    await pendingToggle.click();
    for (const area of [detail, roster, logs, detail.locator(".task-team-log-heading")]) {
      expect(await area.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
    await expect(next).toHaveAccessibleName(text("下一组成员", "Next members"));
    await assertIconOnly(next, hasTouch ? 44 : 32);
    expect(await page.evaluate(() => navigator.maxTouchPoints > 0 && matchMedia("(any-pointer: coarse)").matches)).toBe(hasTouch);
    await expect(activeFunnel).toHaveCSS("opacity", hasTouch ? "1" : "0");
    await assertIconOnly(activeFunnel, hasTouch ? 44 : 32);
    await waitForVisibleRows(logs);
    await expect.poll(async () => (await logViewport(logs)).bottom).toBeLessThan(3);
    await captureRoster(page, detail, logs, info, "roster");

    if (!hasTouch) {
      // Moving from the page control into the roster is also part of the
      // keyboard path; programmatic focus alone would miss navigation bugs.
      await next.focus();
      await page.keyboard.press("Tab");
      await expect(rows.first(), "Tab from pagination should reach the first member").toBeFocused({ timeout: 1500 });
      const firstFunnel = rows.first().locator("+ .task-team-icon");
      await page.keyboard.press("Tab");
      await expect(firstFunnel, "Tab from a keyboard-focused member should reach its filter").toBeFocused({ timeout: 1500 });
      await expect(firstFunnel).toHaveCSS("outline-style", "solid");
      await expect(hint).toHaveText("筛选日志");
      const identityBox = await active.boundingBox();
      await active.hover();
      await expect(activeFunnel).toHaveCSS("opacity", "1");
      expect(await active.boundingBox()).toEqual(identityBox);
      await activeFunnel.hover();
      await expect(hint).toHaveText("筛选日志");
      await next.hover();
      await expect(hint).toHaveText("下一组成员");
      await long.hover();
      await expect(hint).toContainText(longMemberName);
      const longHint = (await hint.boundingBox())!;
      expect(longHint.x).toBeGreaterThanOrEqual(0);
      expect(longHint.x + longHint.width).toBeLessThanOrEqual(layout.width);
      await page.mouse.move(1, 1);
      // Direct focus also checks the hint and keyboard activation while the
      // sequential path above separately detects a broken tab order.
      await activeFunnel.focus();
      await expect(hint).toHaveText("筛选日志");
      await expect(activeFunnel).toHaveCSS("opacity", "1");
      await expect(activeFunnel).toHaveCSS("outline-style", "solid");
      await expect(activeFunnel).toHaveAccessibleName(new RegExp(`筛选日志.*${activeId}`));
      await page.keyboard.press("Space");
    } else {
      await activeFunnel.tap();
    }
    await expect(filter).toHaveValue(activeId);
    await expect(dialog).toHaveCount(0);
    await expect(activeFunnel).toHaveAttribute("aria-pressed", "true");
    await filter.focus();
    await expect(activeFunnel).toHaveCSS("opacity", "1");
    await expect(logs.getByText("历史执行：已核对交付结果")).toHaveCount(0);
    await expectTailInViewport(logs, "公开日志 28");
    await captureRoster(page, detail, logs, info, "filtered");

    // The same funnel toggles back to all, never opening or fetching detail.
    if (hasTouch) await activeFunnel.tap();
    else await activeFunnel.click();
    await expect(filter).toHaveValue("all");
    await expectTailInViewport(logs, "历史执行：已核对交付结果");
    await expect(dialog).toHaveCount(0);
    await filter.selectOption(lastId);
    await expect(funnel(lastId)).toHaveAttribute("aria-pressed", "true");
    const located = await rosterGeometry(detail);
    expect(located.scrollTop).toBeGreaterThan(500);
    expect(located.cards.at(-1)!.bottom).toBeLessThanOrEqual(located.clientHeight + 1);
    await filter.selectOption(historyId);
    await filter.selectOption(activeId);
    if (browserName === "chromium") {
      const copy = detail.getByRole("button", { name: text("复制成员 ID", "Copy member ID") });
      await copy.click();
      await expect(detail.getByText(text("已复制成员 ID", "Member ID copied"), { exact: true })).toBeAttached();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(activeId);
    }
    expect(executionReads).toEqual([]);
    await expectTailInViewport(logs, "公开日志 28");
    // Move just enough to expose both same-name rows without resetting logs.
    const viewport = await rosterGeometry(detail);
    const historyRow = viewport.cards.find(row => row.id === historyId)!;
    if (historyRow.bottom > viewport.clientHeight) await roster.evaluate((node, delta) => { node.scrollTop += delta; }, historyRow.bottom - viewport.clientHeight);
    await logs.evaluate(node => { node.scrollTop = Math.round((node.scrollHeight - node.clientHeight) / 3); });
    await expect(detail.getByRole("button", { name: text("跳到最新记录", "Jump to latest") })).toBeVisible();
    await waitForVisibleRows(logs);
    await settleFrames(page);
    const logTop = await logs.evaluate(node => node.scrollTop);
    const readingRow = (await visibleLogRows(logs))[0]!;
    const rosterTop = (await rosterGeometry(detail)).scrollTop;
    expect(logTop).toBeGreaterThan(20);
    expect(rosterTop).toBeGreaterThan(0);
    if (!hasTouch) {
      const previous = detail.getByRole("button", { name: "上一组成员" });
      const historyFunnel = funnel(historyId);
      await expect(previous).toBeEnabled();
      await expect(next).toBeEnabled();
      await assertIconOnly(previous, 32);
      await assertIconOnly(historyFunnel, 32);
      await expect(historyFunnel).toHaveAccessibleName(new RegExp(`筛选日志.*${historyId}`));
      await page.mouse.move(1, 1);
      await expect(hint).toHaveCount(0);
      const { capture } = recordRosterHints(detail, info, "scrolled-roster-hint");
      const idle = await capture("idle");
      const measure = async (state: string, screenshot = false) => {
        const sample = await capture(state, screenshot);
        expect.soft(sample.layout, state).toEqual(idle.layout);
      };
      const memberPreview = /^日志校验 · .*已完成/;
      for (const [control, label, state] of [
        [history, memberPreview, "member"],
        [historyFunnel, "筛选日志", "filter"],
        [previous, "上一组成员", "previous"],
        [next, "下一组成员", "next"],
      ] as const) {
        // Mouse coordinates avoid locator auto-scrolling, which could reset
        // the user position before measuring the effect of showing the hint.
        await moveToCenter(page, control);
        await expect(hint).toHaveText(label);
        await measure(`hover-${state}`, state === "member");
      }
      await page.mouse.move(1, 1);
      await expect(hint).toHaveCount(0);
      await measure("pointer-left");

      await previous.focus();
      await page.keyboard.press("Tab");
      await expectHintFocus(next);
      await expect(hint).toHaveText("下一组成员");
      await measure("tab-next");
      await page.keyboard.press("Shift+Tab");
      await expectHintFocus(previous);
      await expect(hint).toHaveText("上一组成员");
      await measure("tab-previous");
      // Enter the already-visible portion of the roster, then navigate it
      // with Tab without first visiting (and scrolling to) the hidden rows.
      await history.evaluate(button => (button as HTMLButtonElement).focus({ preventScroll: true }));
      await page.keyboard.press("Tab");
      await expectHintFocus(historyFunnel);
      await expect(hint).toHaveText("筛选日志");
      await measure("tab-filter");
      await page.keyboard.press("Shift+Tab");
      await expectHintFocus(history);
      await expect(hint).toHaveText(memberPreview);
      await measure("tab-member");
      await filter.focus();
      await expect(hint).toHaveCount(0);
      await measure("tab-left");
    }
    const expectReturn = async (button: Locator, expectedRosterTop = rosterTop) => {
      await expect(dialog).toHaveCount(0);
      await expect(button).toBeFocused();
      await expect(filter).toHaveValue(activeId);
      await expect.poll(async () => Math.abs((await rosterGeometry(detail)).scrollTop - expectedRosterTop)).toBeLessThan(1);
      await expect.poll(() => logs.evaluate((node, top) => Math.abs(node.scrollTop - top), logTop)).toBeLessThan(2);
      await expect.poll(async () => (await visibleLogRows(logs))[0]?.seq).toBe(readingRow.seq);
    };

    if (hasTouch) await history.tap();
    else await history.click();
    await expect(dialog.getByRole("tab", { name: text("执行与交付", "Execution and delivery") })).toHaveAttribute("aria-selected", "true");
    await expect(dialog.getByText(historyId, { exact: true })).toBeVisible();
    await expect(dialog.getByText("验证旧执行的结果。", { exact: true })).toBeVisible();
    await expect(dialog.getByText("0%", { exact: true })).toBeVisible();
    expect(executionReads).toEqual([historyId]);
    expect(await dialog.locator(".task-monitor-scroll").evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath("detail.png"), animations: "disabled" });
    await close.click();
    await expectReturn(history);

    if (!hasTouch) {
      await history.press("Enter");
      await expect(dialog.getByText(historyId, { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expectReturn(history);
      // Click the previous row at its on-screen position. An auto-retrying
      // locator click can scroll the roster when a floating hint covers it.
      await expect(hint).toContainText("日志校验");
      const neighbor = rows.nth(5);
      const neighborId = (await neighbor.getAttribute("data-execution-id"))!;
      const neighborBox = (await neighbor.boundingBox())!;
      await page.mouse.click(neighborBox.x + neighborBox.width / 2, neighborBox.y + neighborBox.height / 2);
      await expect(dialog.getByText(neighborId, { exact: true }), "Restored hint must not intercept the adjacent member").toBeVisible({ timeout: 1500 });
      await page.keyboard.press("Escape");
      await expectReturn(neighbor);
      await active.scrollIntoViewIfNeeded();
      const activeTop = (await rosterGeometry(detail)).scrollTop;
      await active.press("Enter");
      await expect(dialog.getByText(activeId, { exact: true })).toBeVisible();
      await expect(dialog.getByText(historyId, { exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expectReturn(active, activeTop);
      await history.scrollIntoViewIfNeeded();
      const historyTop = (await rosterGeometry(detail)).scrollTop;
      await history.press("Space");
      await expect(dialog.getByText(historyId, { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expectReturn(history, historyTop);
    }
  });
});

test("member strip groups leads, running workers and history without changing other orders", async ({ page, request }) => {
  const { task, other } = await (await request.post("/__test/live/setup")).json();
  const early: FixtureMember = { key: "W-early", name: "Same Historical", role: "worker", status: "running", at: 1 };
  const complete: FixtureMember = { key: "W-complete", name: "Same Historical", role: "worker", status: "completed", at: 2 };
  const leadOne: FixtureMember = { key: "L-1", name: "Lead One", role: "taskLead", status: "completed", at: 3, thinkingLevel: "off" };
  const late: FixtureMember = { key: "W-late", name: "Active Late", role: "worker", status: "running", at: 4 };
  const paused: FixtureMember = { key: "W-paused", name: "Paused Worker", role: "worker", status: "paused", at: 5 };
  const leadTwo: FixtureMember = { key: "L-2", name: "Lead Two", role: "taskLead", status: "running", at: 6 };
  const failed: FixtureMember = { key: "W-failed", name: "Failed Worker", role: "worker", status: "failed", at: 7 };
  const fixture = [early, complete, leadOne, late, paused, leadTwo, failed];
  for (const member of fixture) await putMember(request, task.id, member);
  const id = (member: FixtureMember) => `${task.id}-${member.key}`;
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "DUP-RUNNING", actorIndex: 0 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "DUP-COMPLETED", actorIndex: 1 } });

  let detail = await openTeam(page, other.id);
  await expect(detail.getByText("暂未分配成员")).toBeVisible();
  await expect(detail.locator(".task-team-member")).toHaveCount(0);
  await detail.getByRole("button", { name: "关闭详情" }).click();

  detail = await openTeam(page, task.id);
  const expected = [id(leadOne), id(leadTwo), id(early), id(late), id(complete), id(paused), id(failed)];
  await expectMemberOrder(detail, expected);
  const roster = detail.locator(".task-team-roster");
  await expect(roster.locator(".task-team-member")).toHaveCount(7);
  await expect(detail.locator(".task-team-empty")).toHaveCount(0);
  await expect(detail.locator(".task-team-heading h2")).toContainText("7");
  await expect(detail.locator(`[data-execution-id="${id(leadOne)}"] .task-team-status`)).toHaveClass(/completed/);
  await expect(detail.locator(`[data-execution-id="${id(leadOne)}"] .task-team-member-status`)).toHaveText("已完成");
  await expect(detail.locator(`[data-execution-id="${id(leadOne)}"] .task-team-member-line small`).first()).toHaveText("off");
  await expect(detail.locator(`[data-execution-id="${id(early)}"] .task-team-status`)).toHaveClass(/running/);
  await expect(detail.locator(`[data-execution-id="${id(failed)}"] .task-team-status`)).toHaveClass(/failed/);
  await expect(detail.locator(`[data-execution-id="${id(failed)}"] .task-team-member-status`)).toHaveText("失败");

  const options = detail.getByLabel("筛选执行成员").locator("option");
  const originalOptions = ["all", "runtime", ...fixture.map(id)];
  await expect
    .poll(() => options.evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value)))
    .toEqual(originalOptions);

  const duplicateCards = detail.locator(".task-team-member").filter({ hasText: "Same Historical" });
  await expect(duplicateCards).toHaveCount(2);
  await expect(duplicateCards.nth(0)).toHaveAttribute("data-execution-id", id(early));
  await expect(duplicateCards.nth(1)).toHaveAttribute("data-execution-id", id(complete));

  const filter = detail.getByLabel("筛选执行成员");
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  await filter.selectOption(id(early));
  await expect(detail.locator(`[data-execution-id="${id(early)}"] + .task-team-icon`)).toHaveAttribute("aria-pressed", "true");
  await expect(detail.locator(`[data-execution-id="${id(complete)}"] + .task-team-icon`)).toHaveAttribute("aria-pressed", "false");
  await expect(logs.getByText("DUP-RUNNING-0")).toBeVisible();
  await expect(logs.getByText("DUP-COMPLETED-0")).toHaveCount(0);
  await filter.selectOption(id(complete));
  await expect(logs.getByText("DUP-COMPLETED-0")).toBeVisible();
  await expect(logs.getByText("DUP-RUNNING-0")).toHaveCount(0);
  await expect
    .poll(() => options.evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value)))
    .toEqual(originalOptions);

  await detail.locator(`[data-execution-id="${id(failed)}"]`).hover();
  await detail.locator(`[data-execution-id="${id(failed)}"] + .task-team-icon`).click();
  await expect(filter).toHaveValue(id(failed));
  await expect(detail.locator(`[data-execution-id="${id(failed)}"] + .task-team-icon`)).toHaveAttribute("aria-pressed", "true");
  await detail.locator(`[data-execution-id="${id(failed)}"] + .task-team-icon`).click();
  await expect(filter).toHaveValue("all");

  // With no active worker left, the leads are followed directly by the
  // historical workers in original order, without an empty group slot.
  early.status = "completed";
  late.status = "completed";
  await putMember(request, task.id, early);
  await putMember(request, task.id, late);
  await expectMemberOrder(detail, [id(leadOne), id(leadTwo), id(early), id(complete), id(late), id(paused), id(failed)]);
  await expect(detail.locator(".task-team-heading h2")).toContainText("7");
  await expect(detail.locator(".task-team-member")).toHaveCount(7);
  await expect(detail.locator(`[data-execution-id="${id(early)}"] .task-team-status`)).toHaveClass(/completed/);
  await expect(detail.locator(`[data-execution-id="${id(late)}"] .task-team-status`)).toHaveClass(/completed/);
});

test("live regrouping keeps member identity, focus, log filter and reader context", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  const lead: FixtureMember = { key: "L", name: "Live Lead", role: "taskLead", status: "running", at: 1 };
  const first: FixtureMember = { key: "W-1", name: "Live Worker One", role: "worker", status: "running", at: 2 };
  const second: FixtureMember = { key: "W-2", name: "Live Worker Two", role: "worker", status: "running", at: 3 };
  const third: FixtureMember = { key: "W-3", name: "Live Worker Three", role: "worker", status: "completed", at: 4 };
  const fourth: FixtureMember = { key: "W-4", name: "Live Worker Four", role: "worker", status: "paused", at: 5 };
  for (const member of [lead, first, second, third, fourth]) await putMember(request, task.id, member);
  const leadId = `${task.id}-L`;
  const firstId = `${task.id}-W-1`;
  const secondId = `${task.id}-W-2`;
  const thirdId = `${task.id}-W-3`;
  const fourthId = `${task.id}-W-4`;

  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 24, label: "LIVE-A", actorIndex: 0 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 4, label: "LIVE-B", actorIndex: 1 } });
  await request.post(`/__test/live/${task.id}/event`, { data: {
    actorId: firstId, role: "worker",
    label: `LIVE-READ ${"实际公开输出\n".repeat(220)}`,
  } });

  const detail = await openTeam(page, task.id);
  await page.locator(".task-details-sheet").evaluate((node) => { (node as HTMLElement).style.width = "1100px"; });
  await expectMemberOrder(detail, [leadId, firstId, secondId, thirdId, fourthId]);
  await expect(detail.locator(`[data-execution-id="${secondId}"] .task-team-status`)).toHaveClass(/running/);

  const filter = detail.getByLabel("筛选执行成员");
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  const stream = detail.locator(".log-stream");
  const reader = detail.getByRole("region", { name: "日志详情" });
  const firstCard = detail.locator(`[data-execution-id="${firstId}"]`);
  await filter.selectOption(firstId);
  await expect(firstCard.locator("..").locator(".task-team-icon")).toHaveAttribute("aria-pressed", "true");
  const longRow = logs.locator(".log-entry").filter({ hasText: "LIVE-READ" });
  await expect(longRow).toBeVisible();
  await longRow.locator(".task-team-log-open").click();
  await expect(reader).toBeVisible();
  await expect(reader.locator(".task-team-reader-document")).toContainText("LIVE-READ");
  const body = reader.locator(".task-team-reader-scroll");
  await body.evaluate((node) => { node.scrollTop = 120; });
  await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(50);
  const bodyTop = await body.evaluate((node) => node.scrollTop);
  const position = reader.locator(".task-team-reader-sequence span");
  const selectedIndex = (await position.innerText()).split(" / ")[0];
  await stream.evaluate((node) => { node.scrollTop = 0; });
  await expect.poll(() => stream.evaluate((node) => node.scrollTop)).toBeLessThan(20);
  await waitForVisibleRows(logs);
  const readingRow = (await visibleLogRows(logs))[0]!;
  await firstCard.focus();
  await expect(firstCard).toBeFocused();

  // Same member count, cross-group status change while reviewing a record.
  first.status = "completed";
  await putMember(request, task.id, first);
  await expectMemberOrder(detail, [leadId, secondId, firstId, thirdId, fourthId]);
  await expect(firstCard).toBeFocused();
  await expect(firstCard.locator("..").locator(".task-team-icon")).toHaveAttribute("aria-pressed", "true");
  await expect(filter).toHaveValue(firstId);
  await expect(reader).toBeVisible();
  expect((await position.innerText()).split(" / ")[0]).toBe(selectedIndex);
  await expect.poll(() => body.evaluate((node, top) => Math.abs(node.scrollTop - top), bodyTop)).toBeLessThan(2);
  await expect.poll(async () => (await visibleLogRows(logs))[0]?.seq).toBe(readingRow.seq);
  expect(Math.abs(((await visibleLogRows(logs))[0]?.top ?? 0) - readingRow.top)).toBeLessThan(2);
  await expect(firstCard).toBeFocused();

  // A newly created, still-waiting worker joins the running group at once.
  const fifth: FixtureMember = { key: "W-5", name: "Live Worker Five", role: "worker", status: "running", at: 6 };
  const fifthId = await putMember(request, task.id, fifth);
  await expectMemberOrder(detail, [leadId, secondId, fifthId, firstId, thirdId, fourthId]);
  await expect(detail.locator(`[data-execution-id="${fifthId}"] .task-team-status`)).toHaveClass(/running/);
  await expect(detail.locator(`[data-execution-id="${fifthId}"] .task-team-member-status`)).toHaveText("执行中");
  await expect(firstCard).toBeFocused();
  await expect(firstCard.locator("..").locator(".task-team-icon")).toHaveAttribute("aria-pressed", "true");
  await expect(reader.locator(".task-team-reader-document")).toContainText("LIVE-READ");
  expect(await body.evaluate((node) => node.scrollTop)).toBe(bodyTop);
  expect((await position.innerText()).split(" / ")[0]).toBe(selectedIndex);

  // A status change inside the historical group and ordinary output keep the
  // member strip stable while the reader stays where it was.
  third.status = "paused";
  await putMember(request, task.id, third);
  await expect(detail.locator(`[data-execution-id="${thirdId}"] .task-team-status`)).toHaveClass(/paused/);
  const secondCard = detail.locator(`[data-execution-id="${secondId}"]`);
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "LIVE-PLAIN", actorIndex: 1 } });
  await expect(secondCard).toHaveAccessibleDescription(/LIVE-PLAIN-1/);
  expect(await memberIds(detail)).toEqual([leadId, secondId, fifthId, firstId, thirdId, fourthId]);
  await expect(firstCard).toBeFocused();
  expect(await body.evaluate((node) => node.scrollTop)).toBe(bodyTop);
  await expect.poll(async () => (await visibleLogRows(logs))[0]?.seq).toBe(readingRow.seq);

  // Another cross-group update with an unchanged member count keeps selection,
  // focus and the open body on the same execution ID.
  second.status = "failed";
  await putMember(request, task.id, second);
  await expectMemberOrder(detail, [leadId, fifthId, firstId, secondId, thirdId, fourthId]);
  await expect(detail.locator(".task-team-heading h2")).toContainText("6");
  await expect(firstCard).toBeFocused();
  await expect(reader).toBeVisible();
  expect((await position.innerText()).split(" / ")[0]).toBe(selectedIndex);
  await expect.poll(() => body.evaluate((node, top) => Math.abs(node.scrollTop - top), bodyTop)).toBeLessThan(2);

  // The narrow reader hides the source; grouping still updates in place and
  // the open body, filter and execution selection stay readable.
  await page.setViewportSize({ width: 360, height: 720 });
  await expect(logs).toBeHidden();
  await expect(reader).toBeVisible();
  await settleFrames(page);
  const narrowBodyTop = await body.evaluate((node) => node.scrollTop);
  fifth.status = "completed";
  await putMember(request, task.id, fifth);
  await expectMemberOrder(detail, [leadId, firstId, secondId, thirdId, fourthId, fifthId]);
  await expect(reader).toBeVisible();
  await expect(filter).toHaveValue(firstId);
  expect((await position.innerText()).split(" / ")[0]).toBe(selectedIndex);
  await expect.poll(() => body.evaluate((node, top) => Math.abs(node.scrollTop - top), narrowBodyTop)).toBeLessThan(2);
});

test("narrow member strip keeps paging, range, focus and explicit selection through regrouping", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const { task } = await (await request.post("/__test/live/setup")).json();
  const fixture: FixtureMember[] = [
    { key: "L-1", name: "Lead One", role: "taskLead", status: "running", at: 1 },
    { key: "L-2", name: "Lead Two", role: "taskLead", status: "paused", at: 2 },
    { key: "W-1", name: "Active One", role: "worker", status: "running", at: 3 },
    { key: "W-2", name: "Active Two", role: "worker", status: "running", at: 4 },
    { key: "W-3", name: "Active Three", role: "worker", status: "running", at: 5 },
    { key: "W-4", name: "Active Four", role: "worker", status: "running", at: 6 },
    { key: "W-5", name: "Active Five", role: "worker", status: "running", at: 7 },
    { key: "W-6", name: "Active Six", role: "worker", status: "running", at: 8 },
    { key: "W-7", name: "Done One", role: "worker", status: "completed", at: 9 },
    { key: "W-8", name: "Done Two", role: "worker", status: "completed", at: 10 },
    { key: "W-9", name: "Held One", role: "worker", status: "paused", at: 11 },
    { key: "W-10", name: "Held Two", role: "worker", status: "paused", at: 12 },
    { key: "W-11", name: "Failed One", role: "worker", status: "failed", at: 13 },
    { key: "W-12", name: "Failed Two", role: "worker", status: "failed", at: 14 },
  ];
  for (const member of fixture) await putMember(request, task.id, member);
  const id = (key: string) => `${task.id}-${key}`;
  const detail = await openTeam(page, task.id);
  await expectMemberOrder(detail, groupedMemberIds(task.id, fixture));
  await expect(detail.locator(".task-team-heading h2")).toHaveText(/成员 \d+–\d+ \/ 14/);
  await expectRangeMatchesGeometry(detail);

  let geometry = await rosterGeometry(detail);
  expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight + 1);
  expect(geometry.scrollTop).toBeLessThan(2);
  expect((await memberRange(detail)).first).toBe(1);
  const firstVisible = visibleMembers(geometry);
  expect(firstVisible[0]?.id).toBe(id("L-1"));
  expect(firstVisible[0]?.top).toBeGreaterThanOrEqual(0);
  expect(firstVisible[0]?.top).toBeLessThanOrEqual(6);

  // Paging starts inside the active group and reports the matching range.
  const nextButton = detail.getByRole("button", { name: "下一组成员" });
  await nextButton.click();
  await expect.poll(async () => (await rosterGeometry(detail)).scrollTop).toBeGreaterThan(20);
  await expect.poll(async () => (await memberRange(detail)).first).toBeGreaterThan(1);
  await expectRangeMatchesGeometry(detail);
  await page.waitForTimeout(350);
  await expectRangeMatchesGeometry(detail);

  const paged = await rosterGeometry(detail);
  const pagedRange = await memberRange(detail);
  const visibleIds = visibleMembers(paged).map((card) => card.id);
  const movingKey = ["W-3", "W-4", "W-5"].find((key) => visibleIds.includes(id(key))) ?? "W-3";
  const moving = fixture.find((member) => member.key === movingKey)!;
  const movingCard = detail.locator(`[data-execution-id="${id(movingKey)}"]`);
  await movingCard.evaluate((node) => (node as HTMLElement).focus({ preventScroll: true }));
  await expect(movingCard).toBeFocused();
  const scrollBefore = (await rosterGeometry(detail)).scrollTop;

  // A cross-group change moves the focused card off the visible range without
  // pulling the strip back to the first group or losing execution identity.
  moving.status = "completed";
  await putMember(request, task.id, moving);
  await expectMemberOrder(detail, groupedMemberIds(task.id, fixture));
  await expect(movingCard).toBeFocused();
  await expect.poll(async () => Math.abs((await rosterGeometry(detail)).scrollTop - scrollBefore)).toBeLessThan(1);
  await expectRangeMatchesGeometry(detail);
  expect(await memberRange(detail)).toEqual(pagedRange);

  // Page through the remaining running members to the actual history tail.
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await rosterGeometry(detail);
    if (current.scrollTop + current.clientHeight >= current.scrollHeight - 1) break;
    await nextButton.click();
    await page.waitForTimeout(350);
  }
  await expect.poll(async () => {
    const current = await rosterGeometry(detail);
    return current.scrollHeight - current.scrollTop - current.clientHeight;
  }).toBeLessThan(2);
  await expect.poll(async () => (await memberRange(detail)).last).toBe(14);
  await expectRangeMatchesGeometry(detail);
  const historyGeometry = await rosterGeometry(detail);
  expect(historyGeometry.scrollTop).toBeGreaterThan(20);
  const historyRange = await memberRange(detail);
  expect(historyRange.total).toBe(14);
  const historyCard = historyGeometry.cards.find((card) => card.id === id("W-12"))!;
  expect(historyCard.top).toBeGreaterThanOrEqual(-1);
  expect(historyCard.bottom).toBeLessThanOrEqual(historyGeometry.clientHeight + 1);
  expect(visibleMembers(historyGeometry).map((card) => card.id)).toContain(id("W-11"));
  const historyScroll = historyGeometry.scrollTop;
  const historyOrder = await memberIds(detail);

  // A tool output from a visible historical member updates its card label in
  // place; the strip neither regroups nor drops the history scroll position.
  const plainKey = "W-11";
  const plainActorIndex = fixture
    .filter((member) => member.role === "worker")
    .findIndex((member) => member.key === plainKey);
  const plainCard = detail.locator(`[data-execution-id="${id(plainKey)}"]`);
  await request.post(`/__test/live/${task.id}/logs`, {
    data: { count: 1, label: "HIST-PLAIN", actorIndex: plainActorIndex },
  });
  await expect(plainCard).toHaveAccessibleDescription(/HIST-PLAIN-0/);
  expect(await memberIds(detail)).toEqual(historyOrder);
  expect(Math.abs((await rosterGeometry(detail)).scrollTop - historyScroll)).toBeLessThan(1);
  await expectRangeMatchesGeometry(detail);
  expect((await memberRange(detail)).total).toBe(14);

  // A new waiting worker joins the running group while the history tail stays
  // on screen instead of resetting the strip to its first group.
  const newcomer: FixtureMember = { key: "W-13", name: "Late Join", role: "worker", status: "running", at: 15 };
  const newcomerId = await putMember(request, task.id, newcomer);
  fixture.push(newcomer);
  await expectMemberOrder(detail, groupedMemberIds(task.id, fixture));
  await expect(detail.locator(`[data-execution-id="${newcomerId}"] .task-team-status`)).toHaveClass(/running/);
  await expect.poll(async () => (await memberRange(detail)).total).toBe(15);
  await expect.poll(async () => (await rosterGeometry(detail)).scrollTop).toBeGreaterThan(20);
  await expectRangeMatchesGeometry(detail);

  // Promoting a visible historical member back to running moves its card into
  // the active group without losing focus or snapping the strip to the start.
  const promotedKey = "W-10";
  const promoted = fixture.find((member) => member.key === promotedKey)!;
  const promotedId = id(promotedKey);
  const promotedCard = detail.locator(`[data-execution-id="${promotedId}"]`);
  await promotedCard.evaluate((node) => (node as HTMLElement).focus({ preventScroll: true }));
  await expect(promotedCard).toBeFocused();
  promoted.status = "running";
  await putMember(request, task.id, promoted);
  await expectMemberOrder(detail, groupedMemberIds(task.id, fixture));
  await expect(detail.locator(`[data-execution-id="${promotedId}"] .task-team-status`)).toHaveClass(/running/);
  await expect(promotedCard).toBeFocused();
  await expect.poll(async () => (await rosterGeometry(detail)).scrollTop).toBeGreaterThan(20);
  await expectRangeMatchesGeometry(detail);
  expect((await memberRange(detail)).total).toBe(15);

  // Returning to the first group shows the regrouped start and keeps range 1.
  const previous = detail.getByRole("button", { name: "上一组成员" });
  for (let attempt = 0; attempt < 16; attempt++) {
    if ((await rosterGeometry(detail)).scrollTop < 1) break;
    await previous.click();
    await page.waitForTimeout(350);
  }
  await expect.poll(async () => (await rosterGeometry(detail)).scrollTop).toBeLessThan(1);
  await expectRangeMatchesGeometry(detail);
  const startRange = await memberRange(detail);
  expect(startRange.first).toBe(1);
  expect(startRange.total).toBe(15);
  geometry = await rosterGeometry(detail);
  expect(visibleMembers(geometry)[0]?.id).toBe(id("L-1"));
  expect(visibleMembers(geometry)[0]?.top).toBeGreaterThanOrEqual(0);
  expect(visibleMembers(geometry)[0]?.top).toBeLessThanOrEqual(6);

  // A reorder while the user is at the first group updates the visible start.
  const firstWorker = fixture.find((member) => member.key === "W-1")!;
  const firstWorkerCard = detail.locator(`[data-execution-id="${id("W-1")}"]`);
  await firstWorkerCard.evaluate((node) => (node as HTMLElement).focus({ preventScroll: true }));
  await expect(firstWorkerCard).toBeFocused();
  firstWorker.status = "completed";
  await putMember(request, task.id, firstWorker);
  await expectMemberOrder(detail, groupedMemberIds(task.id, fixture));
  await expect(firstWorkerCard).toBeFocused();
  await expect.poll(async () => (await rosterGeometry(detail)).scrollTop).toBeLessThan(1);
  expect((await memberRange(detail)).first).toBe(1);
  await expectRangeMatchesGeometry(detail);
  expect(visibleMembers(await rosterGeometry(detail))[0]?.id).toBe(id("L-1"));

  // Explicit selection of a member outside the strip still positions the card.
  const filter = detail.getByLabel("筛选执行成员");
  const lastId = id("W-12");
  await filter.selectOption(lastId);
  const lastCard = detail.locator(`[data-execution-id="${lastId}"]`);
  await expect(lastCard.locator("..").locator(".task-team-icon")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await rosterGeometry(detail)).scrollTop).toBeGreaterThan(0);
  await expect.poll(async () => {
    const current = await rosterGeometry(detail);
    const card = current.cards.find((candidate) => candidate.id === lastId)!;
    return card.top >= -1 && card.bottom <= current.clientHeight + 1;
  }).toBe(true);
  await expectRangeMatchesGeometry(detail);
  expect((await memberRange(detail)).total).toBe(15);
  expect(await detail.locator(".task-team-member").count()).toBe(15);
});

test("live SSE follows matching updates only at bottom; dialog and tabs preserve context", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 40, label: "BEFORE" } });
  const detail = await openTeam(page, task.id);
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  const filter = detail.getByLabel("筛选执行成员");
  await filter.selectOption(`${task.id}-W-0`);
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "BOTTOM" } });
  await expect(logs.getByText(/BOTTOM-0/)).toBeVisible();
  await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
  await expectTailInViewport(logs, "BOTTOM-0");
  const bottomTail = (await visibleLogRows(logs)).at(-1);
  expect(bottomTail?.text).toContain("BOTTOM-0");
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "OTHER-BOTTOM", actorIndex: 1 } });
  await waitForMemberLog(detail, "Developer 2", "OTHER-BOTTOM-0");
  await settleFrames(page);
  expect((await visibleLogRows(logs)).at(-1)?.seq).toBe(bottomTail?.seq);
  await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);

  await scrollToOldest(page, logs);
  const reading = await visibleLogRows(logs);
  const readingTop = await logs.evaluate(node => node.scrollTop);
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "OTHER-READ", actorIndex: 1 } });
  await waitForMemberLog(detail, "Developer 2", "OTHER-READ-0");
  await expect(logs.getByText(/OTHER-READ/)).toHaveCount(0);
  const afterOther = await visibleLogRows(logs);
  expect(afterOther[0]?.seq).toBe(reading[0]?.seq);
  expect(Math.abs((afterOther[0]?.top ?? 0) - (reading[0]?.top ?? 0))).toBeLessThan(2);
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "OLD-READ" } });
  await waitForMemberLog(detail, "Developer 1", "OLD-READ-0");
  await expect.poll(async () => (await visibleLogRows(logs))[0]?.seq).toBe(reading[0]?.seq);
  expect(Math.abs(((await visibleLogRows(logs))[0]?.top ?? 0) - (reading[0]?.top ?? 0))).toBeLessThan(2);
  await expect.poll(() => logs.evaluate((node, top) => Math.abs(node.scrollTop - top), readingTop)).toBeLessThan(20);
  await detail.getByRole("tab", { name: "任务", exact: true }).click();
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(filter).toHaveValue(`${task.id}-W-0`);
  await expect.poll(() => logs.evaluate((node, top) => Math.abs(node.scrollTop - top), readingTop)).toBeLessThan(20);
  await expect.poll(async () => (await visibleLogRows(logs))[0]?.seq).toBe(reading[0]?.seq);
  const entry = detail.getByRole("button", { name: "运行详情" });
  await entry.click();
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
  await expect(filter).toHaveValue(`${task.id}-W-0`);
  await expect.poll(() => logs.evaluate((node, top) => Math.abs(node.scrollTop - top), readingTop)).toBeLessThan(20);
  await detail.getByRole("button", { name: "跳到最新记录" }).click();
  await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
  await expectTailInViewport(logs, "OLD-READ-0");
  await detail.getByRole("button", { name: "关闭详情" }).click();
  await page.locator(`.task-card[data-task-id="${task.id}"]`).click();
  await expect(detail.getByRole("tab", { name: "任务", exact: true })).toHaveAttribute("aria-selected", "true");
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(filter).toHaveValue("all");
});

test("updates while task tab is active are not replayed on returning to team", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  const detail = await openTeam(page, task.id);
  await page.evaluate(() => {
    const original = Element.prototype.animate;
    (window as any).__memberAnimations = 0;
    Element.prototype.animate = function (...args) {
      if (this.classList.contains("task-team-member")) (window as any).__memberAnimations++;
      return original.apply(this, args);
    };
  });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "ACTIVE" } });
  await expect.poll(() => page.evaluate(() => (window as any).__memberAnimations)).toBe(1);
  await detail.getByRole("tab", { name: "任务", exact: true }).click();
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "INACTIVE" } });
  // Wait for the public SSE to update the mounted hidden team, not just the POST response.
  await expect(detail.locator(".task-team-member").first()).toHaveAccessibleDescription(/INACTIVE/);
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  expect(await page.evaluate(() => (window as any).__memberAnimations)).toBe(1);
});

test("public SSE identity boundary and reduced motion", async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  const detail = await openTeam(page, task.id);
  const member = detail.locator(".task-team-member").first();
  const send = async (data: object) => {
    const response = await request.post(`/__test/live/${task.id}/event`, { data });
    expect(response.ok()).toBeTruthy();
  };
  await send({ actorId: `${task.id}-W-0`, role: "worker", label: "PUBLIC-MEMBER" });
  const memberRow = detail.locator(".log-entry").filter({ hasText: "PUBLIC-MEMBER" });
  await expect(memberRow).toBeVisible();
  await expect(memberRow.locator(".pixel-avatar")).toHaveAttribute("style", await member.locator(".pixel-avatar").getAttribute("style") ?? "");
  await expect.poll(() => member.evaluate(node => node.getAnimations().length)).toBe(0);
  await send({ actorId: "unknown-execution", role: "worker", label: "PUBLIC-UNKNOWN" });
  const unknown = detail.locator(".log-entry").filter({ hasText: "PUBLIC-UNKNOWN" });
  await expect(unknown.locator(".log-avatar-unknown")).toBeVisible();
  await expect(unknown.locator(".pixel-avatar")).toHaveCount(0);
  await send({ label: "PUBLIC-RUNTIME" });
  await expect(detail.locator(".log-entry").filter({ hasText: "PUBLIC-RUNTIME" }).locator(".log-avatar-runtime")).toBeVisible();
  await send({ actorId: `${task.id}-W-0`, role: "worker", label: "PRIVATE-HIDDEN", hidden: true });
  await expect(detail.getByText("PRIVATE-HIDDEN", { exact: false })).toHaveCount(0);
  await detail.getByRole("tab", { name: "任务", exact: true }).click();
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect.poll(() => member.evaluate(node => node.getAnimations().length)).toBe(0);
});

test("reads the complete public command and output with filtered siblings", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "BEFORE-A", actorIndex: 0 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "OTHER-B", actorIndex: 1 } });
  await request.post(`/__test/live/${task.id}/command`);
  try {
    const detail = await openTeam(page, task.id);
    const logs = detail.getByRole("log", { name: "Task 执行日志" });
    const filter = detail.getByLabel("筛选执行成员");
    await filter.selectOption(`${task.id}-W-0`);
    expect((await request.post(`/__test/live/${task.id}/second`)).ok()).toBeTruthy();
    await expect(logs.getByText(/live-second/).last()).toBeVisible();
    await request.post(`/__test/live/${task.id}/release`);
    const outputRow = logs.locator(".log-entry").filter({ hasText: "命令退出 0" }).last();
    await expect(outputRow).toBeVisible();
    const opener = outputRow.locator(".task-team-log-open");
    await expect(outputRow.locator(".log-meta-end time + .task-team-log-chevron")).toHaveCount(1);
    await expect(outputRow.locator("button")).toHaveCount(1);
    await opener.focus();
    await page.keyboard.press("Enter");

    const reader = detail.getByRole("region", { name: "日志详情" });
    await expect(reader).toBeVisible();
    await expect(logs).toBeHidden();
    await expect(reader.getByRole("heading", { name: "日志详情" })).toBeVisible();
    await expect(reader.locator(".task-team-reader-context")).toHaveText("筛选范围：Developer 1");
    const headerFits = await reader.locator(".task-team-reader-header").evaluate((node) => node.scrollWidth <= node.clientWidth);
    expect(headerFits).toBeTruthy();
    await expect(reader.locator(".task-team-reader-event")).toContainText("Developer 1");
    await expect(reader.locator(".task-team-reader-meta")).toContainText("worker");
    await expect(reader.locator(".task-team-reader-meta")).toContainText("fixture/model");
    await expect(reader.locator(".task-team-reader-meta")).toContainText(`${task.id}-W-0`);
    await expect(reader.locator(".log-full-output")).toContainText("live-first");
    await expect(reader.locator(".log-full-output")).toContainText("live-second");
    await expect(reader.locator(".task-team-reader-sequence span")).toHaveText(/\d+ \/ \d+/);

    const position = reader.locator(".task-team-reader-sequence span");
    const original = await position.innerText();
    await reader.getByRole("button", { name: "上一条日志" }).click();
    await expect(position).not.toHaveText(original);
    await reader.getByRole("button", { name: "下一条日志" }).click();
    await expect(position).toHaveText(original);

    await reader.getByRole("button", { name: "返回团队日志" }).click();
    await expect(reader).toHaveCount(0);
    await expect(logs).toBeVisible();
    await expect(filter).toHaveValue(`${task.id}-W-0`);
    await expect(outputRow.locator(".task-team-log-open")).toBeFocused();

    const startRow = logs.locator(".log-entry").filter({ hasText: "$ " }).last();
    await expect(startRow).toBeVisible();
    await startRow.locator(".task-team-log-open").click();
    await expect(reader).toBeVisible();
    await expect(reader.locator(".log-command")).toContainText("$ ");
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    await expect(detail).toBeVisible();
    await expect(startRow.locator(".task-team-log-open")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
  } finally {
    await request.post(`/__test/live/${task.id}/release`);
  }
});

test("a historical reader keeps its record and scroll under new events, tabs and container sizes", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  await request.post(`/__test/live/${task.id}/event`, { data: {
    actorId: `${task.id}-W-0`, role: "worker",
    label: `HISTORY-LONG ${"实际公开输出\\n".repeat(220)}`,
  } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 24, label: "HISTORY", actorIndex: 0 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "OTHER", actorIndex: 1 } });
  const detail = await openTeam(page, task.id);
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  const stream = detail.locator(".log-stream");
  const filter = detail.getByLabel("筛选执行成员");
  await filter.selectOption(`${task.id}-W-0`);
  await expect.poll(() => stream.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
  await scrollToOldest(page, logs);
  const historyRow = stream.locator(".log-entry").filter({ hasText: "HISTORY-LONG" });
  await expect(historyRow).toBeVisible();
  await historyRow.locator(".task-team-log-open").click();
  const reader = detail.getByRole("region", { name: "日志详情" });
  const readerScroll = reader.locator(".task-team-reader-scroll");
  const position = reader.locator(".task-team-reader-sequence span");
  await expect(reader.locator(".log-full-output")).toContainText("HISTORY-LONG");
  await readerScroll.evaluate((node) => { node.scrollTop = 120; });
  await expect.poll(() => readerScroll.evaluate((node) => node.scrollTop)).toBeGreaterThan(50);
  const readerTop = await readerScroll.evaluate((node) => node.scrollTop);
  const [selected] = (await position.innerText()).split(" / ");
  const total = (await position.innerText()).split(" / ")[1];
  const sourceTop = await stream.evaluate((node) => node.scrollTop);
  expect(sourceTop).toBeLessThan(20);

  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: "HISTORY-LIVE" } });
  await expect.poll(async () => (await position.innerText()).split(" / ")[1]).not.toBe(total);
  expect((await position.innerText()).split(" / ")[0]).toBe(selected);
  await expect.poll(() => readerScroll.evaluate((node, top) => Math.abs(node.scrollTop - top), readerTop)).toBeLessThan(2);
  await expect.poll(() => stream.evaluate((node, top) => Math.abs(node.scrollTop - top), sourceTop)).toBeLessThan(20);

  await detail.getByRole("tab", { name: "任务", exact: true }).click();
  await detail.getByRole("tab", { name: "团队", exact: true }).click();
  await expect(reader).toBeVisible();
  expect((await position.innerText()).split(" / ")[0]).toBe(selected);
  await expect.poll(() => stream.evaluate((node, top) => Math.abs(node.scrollTop - top), sourceTop)).toBeLessThan(20);
  await expect.poll(() => readerScroll.evaluate((node, top) => Math.abs(node.scrollTop - top), readerTop)).toBeLessThan(2);

  await page.locator(".task-details-sheet").evaluate((node) => { (node as HTMLElement).style.width = "1100px"; });
  await expect(logs).toBeVisible();
  const sourceBox = await logs.boundingBox();
  const readerBox = await reader.boundingBox();
  expect(sourceBox!.x).toBeLessThan(readerBox!.x);
  await expect(filter).toHaveValue(`${task.id}-W-0`);

  await page.locator(".task-details-sheet").evaluate((node) => { (node as HTMLElement).style.width = "520px"; });
  await expect(logs).toBeHidden();
  await expect(reader).toBeVisible();
  await page.setViewportSize({ width: 360, height: 720 });
  await expect(reader).toBeVisible();
  await expect(logs).toBeHidden();
  expect(await reader.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);

  await reader.getByRole("button", { name: "返回团队日志" }).click();
  await expect(logs).toBeVisible();
  await expect(filter).toHaveValue(`${task.id}-W-0`);
  await expect.poll(() => stream.evaluate((node, top) => Math.abs(node.scrollTop - top), sourceTop)).toBeLessThan(30);
  await expect(historyRow.locator(".task-team-log-open")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
});

test("filter changes retarget the reader without stale content", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 3 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "FILTER-A", actorIndex: 0 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "FILTER-B", actorIndex: 1 } });
  const detail = await openTeam(page, task.id);
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  const filter = detail.getByLabel("筛选执行成员");
  await page.locator(".task-details-sheet").evaluate((node) => { (node as HTMLElement).style.width = "1100px"; });
  await filter.selectOption(`${task.id}-W-0`);
  await logs.locator(".log-entry").filter({ hasText: "FILTER-A-1" }).locator(".task-team-log-open").click();
  const reader = detail.getByRole("region", { name: "日志详情" });
  await expect(reader).toBeVisible();
  await expect(reader.locator(".task-team-reader-meta")).toContainText(`${task.id}-W-0`);

  await filter.selectOption(`${task.id}-W-1`);
  await expect(reader).toBeVisible();
  await expect(reader.locator(".task-team-reader-meta")).toContainText(`${task.id}-W-1`);
  await expect(reader.locator(".task-team-reader-sequence span")).toHaveText(/^\d+ \/ \d+$/);

  await filter.selectOption("all");
  await expect(reader.locator(".task-team-reader-meta")).toContainText(`${task.id}-W-1`);
  await expect(reader.locator(".task-team-reader-sequence span")).toHaveText(/^\d+ \/ \d+$/);
});

test("run details keeps the independent non-team log expansion", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 2 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 2, label: "MONITOR-A", actorIndex: 0 } });
  const detail = await openTeam(page, task.id);
  await detail.getByRole("button", { name: "运行详情" }).click();
  const monitor = page.getByRole("dialog", { name: "运行详情" });
  await expect(monitor).toBeVisible();
  await monitor.getByRole("tab", { name: "执行与交付" }).click();
  const monitorLogs = monitor.getByRole("log", { name: "Task 执行日志" });
  await expect(monitorLogs.locator(".log-entry").last()).toBeVisible();
  const row = monitorLogs.locator(".log-entry").last();
  await expect(row.locator(".task-team-log-open")).toHaveCount(0);
  const toolRow = monitorLogs.locator(".log-entry").filter({ hasText: "MONITOR-A-0" }).first();
  await expect(toolRow.locator(".log-output")).toHaveAttribute("title", /实际输出示例/);
  await row.locator("details.log-details summary").click();
  await expect(row.locator("details.log-details")).toHaveJSProperty("open", true);
  await expect(row.locator(".log-command")).not.toBeEmpty();
  await page.keyboard.press("Escape");
  await expect(monitor).toHaveCount(0);
  await expect(detail).toBeVisible();
});

test("sustained matching logs yield to one wheel or keyboard scroll and keep the reading anchor", async ({ page, request }) => {
  const { task } = await (await request.post("/__test/live/setup")).json();
  await request.post(`/__test/live/${task.id}/members`, { data: { count: 1 } });
  await request.post(`/__test/live/${task.id}/logs`, { data: { count: 60, label: "YIELD-BEFORE" } });
  const detail = await openTeam(page, task.id);
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
  await expectTailInViewport(logs, "YIELD-BEFORE-59");
  const box = (await logs.boundingBox())!;
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  for (const [index, gesture] of (["wheel", "PageUp"] as const).entries()) {
    const jump = detail.getByRole("button", { name: "跳到最新记录" });
    if (await jump.count()) {
      await jump.click();
      await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
    }
    await page.mouse.move(center.x, center.y);
    await logs.focus();

    const prefix = `YIELD-${index}`;
    // Make the first SSE update observable before starting the burst. A poll
    // for an exact early label can otherwise miss it once the burst advances.
    await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: `${prefix}-START` } });
    await waitForMemberLog(detail, "Developer 1", `${prefix}-START-0`);
    const streaming = (async () => {
      for (let i = 0; i < 60; i++) {
        await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: `${prefix}-${i}` } });
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    })();
    // The gesture and continuing SSE updates must contend for the live tail.
    if (gesture === "wheel") await page.mouse.wheel(0, -300);
    else await page.keyboard.press("PageUp");
    await streaming;
    await waitForMemberLog(detail, "Developer 1", `${prefix}-59`);
    await settleFrames(page);

    const stoppedView = await logViewport(logs);
    expect(stoppedView.bottom, `${gesture} must leave the live tail`).toBeGreaterThan(100);
    const stopped = stoppedView.rows[0]!;
    expect(await logs.evaluate((node) => node.contains(document.activeElement)), `${gesture} must leave keyboard focus in the log`).toBe(true);

    await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: `${prefix}-AFTER` } });
    await waitForMemberLog(detail, "Developer 1", `${prefix}-AFTER-0`);
    await settleFrames(page);
    const laterView = await logViewport(logs);
    expect(laterView.rows[0]?.seq, `${gesture} must keep the same visible record`).toBe(stopped.seq);
    expect(Math.abs((laterView.rows[0]?.top ?? 0) - stopped.top), `${gesture} must keep the relative record position`).toBeLessThan(2);
    expect(laterView.bottom, `${gesture} must not resume following`).toBeGreaterThan(100);
    expect(await logs.evaluate((node) => node.contains(document.activeElement)), `${gesture} must not steal focus`).toBe(true);

    // An ordinary reader can return to the live tail themselves; the next
    // matching update follows again.
    await logs.hover();
    await page.mouse.wheel(0, 20000);
    await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
    await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: `${prefix}-RETURN` } });
    await waitForMemberLog(detail, "Developer 1", `${prefix}-RETURN-0`);
    await settleFrames(page);
    await expectTailInViewport(logs, `${prefix}-RETURN-0`);
  }
});

test("an inspected record and reader survive the 500-event window in one bounded old view", async ({ page, request }) => {
  const setup = await (await request.post("/__test/live/large")).json();
  try {
    await page.goto("/projects/P-000000000001");
    await page.locator(`.task-card[data-task-id="${setup.task.id}"]`).click();
    const detail = page.getByRole("dialog", { name: "Task 详情" });
    await detail.getByRole("tab", { name: "团队", exact: true }).click();
    const logs = detail.getByRole("log", { name: "Task 执行日志" });
    await expect(logs.locator(`.log-entry[data-seq="${setup.expected.latestSeq}"]`)).toBeVisible();
    // The virtualizer keeps the mounted set bounded instead of the whole window.
    expect(await logs.locator(".log-entry").count()).toBeLessThan(100);
    await page.locator(".task-details-sheet").evaluate((node) => { (node as HTMLElement).style.width = "1100px"; });

    await scrollToOldest(page, logs);
    const earliest = logs.locator(`.log-entry[data-seq="${setup.expected.earliestSeq}"]`);
    await expect(earliest).toBeVisible();
    const before = await visibleLogRows(logs);
    expect(before[0]?.seq).toBe(setup.expected.earliestSeq);
    await earliest.locator(".task-team-log-open").click();

    const reader = detail.getByRole("region", { name: "日志详情" });
    const position = reader.locator(".task-team-reader-sequence span");
    const body = reader.getByLabel("完整公开日志");
    await expect(reader.getByRole("heading", { name: "日志详情", exact: true })).toBeFocused();
    await expect(reader.locator(".task-team-reader-document")).toContainText("LARGE-LOG-EARLY");
    await expect(position).toHaveText("1 / 500");
    await body.evaluate((node) => { node.scrollTop = 240; });
    await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    const bodyTop = await body.evaluate((node) => node.scrollTop);

    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EVICT-ONE", actorIndex: 0 } });
    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 2, label: "EVICT-MORE", actorIndex: 0 } });

    await expect(detail.getByText("正在回看旧记录")).toBeVisible();
    await expect(reader.locator(".task-team-reader-document")).toContainText("LARGE-LOG-EARLY");
    await expect(position).toHaveText("1 / 500");
    await expect(reader.getByRole("heading", { name: "日志详情", exact: true })).toBeFocused();
    expect(await body.evaluate((node) => node.scrollTop)).toBe(bodyTop);
    await expect.poll(async () => (await visibleLogRows(logs))[0]?.seq).toBe(setup.expected.earliestSeq);
    const anchored = await visibleLogRows(logs);
    expect(Math.abs((anchored[0]?.top ?? 0) - (before[0]?.top ?? 0))).toBeLessThan(2);
    expect(await detail.getByText("正在回看旧记录").count()).toBe(1);

    await reader.getByRole("button", { name: "返回团队日志" }).click();
    await expect(earliest.locator(".task-team-log-open")).toBeFocused();
    await expect(detail.getByText("正在回看旧记录")).toBeVisible();

    // The old window's bottom is a bounded history edge, not the live tail:
    // reaching it neither follows new live records nor clears the banner.
    await logs.evaluate((node) => { node.scrollTop = node.scrollHeight; });
    await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
    await waitForVisibleRows(logs);
    const oldTail = await logViewport(logs);
    expect(oldTail.rows.at(-1)?.text).toContain("LARGE-LOG-LATEST");
    expect(oldTail.rows.at(-1)?.bottom).toBeLessThanOrEqual(oldTail.height + 1);
    expect(oldTail.rows.some((row) => row.text.includes("EVICT-"))).toBe(false);
    const jump = detail.getByRole("button", { name: "跳到最新记录" });
    await expect(jump).toBeVisible();
    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EVICT-TAIL", actorIndex: 0 } });
    await waitForMemberLog(detail, "Large Coder One", "EVICT-TAIL-0");
    await settleFrames(page);
    expect((await visibleLogRows(logs)).at(-1)?.text).toContain("LARGE-LOG-LATEST");
    expect(await logs.getByText(/EVICT-TAIL/).count()).toBe(0);
    await expect(jump).toBeVisible();
    await expect(detail.getByText("正在回看旧记录")).toBeVisible();

    await jump.click();
    await expect(detail.getByText("正在回看旧记录")).toHaveCount(0);
    await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
    await expectTailInViewport(logs, "EVICT-TAIL-0");

    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "AFTER-JUMP", actorIndex: 0 } });
    await waitForMemberLog(detail, "Large Coder One", "AFTER-JUMP-0");
    await settleFrames(page);
    await expectTailInViewport(logs, "AFTER-JUMP-0");
  } finally {
    await request.post("/__test/live/large/cleanup");
  }
});

test("switching filters leaves the old window and targets the new live tail", async ({ page, request }) => {
  const setup = await (await request.post("/__test/live/large")).json();
  const sibling = (await (await request.post("/__test/live/setup")).json()).task;
  try {
    await page.goto("/projects/P-000000000001");
    await page.locator(`.task-card[data-task-id="${setup.task.id}"]`).click();
    const detail = page.getByRole("dialog", { name: "Task 详情" });
    await detail.getByRole("tab", { name: "团队", exact: true }).click();
    const logs = detail.getByRole("log", { name: "Task 执行日志" });
    await expect(logs.locator(`.log-entry[data-seq="${setup.expected.latestSeq}"]`)).toBeVisible();
    await page.locator(".task-details-sheet").evaluate((node) => { (node as HTMLElement).style.width = "1100px"; });

    await scrollToOldest(page, logs);
    const earliest = logs.locator(`.log-entry[data-seq="${setup.expected.earliestSeq}"]`);
    await expect(earliest).toBeVisible();
    await earliest.locator(".task-team-log-open").click();
    const reader = detail.getByRole("region", { name: "日志详情" });
    const position = reader.locator(".task-team-reader-sequence span");
    await expect(reader.locator(".task-team-reader-document")).toContainText("LARGE-LOG-EARLY");

    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EVICT-ONE", actorIndex: 0 } });
    await expect(detail.getByText("正在回看旧记录")).toBeVisible();

    const filter = detail.getByLabel("筛选执行成员");
    await filter.selectOption(`${setup.task.id}-W-1`);
    await expect(detail.getByText("正在回看旧记录")).toHaveCount(0);
    await expect(reader.locator(".task-team-reader-meta")).toContainText(`${setup.task.id}-W-1`);
    await expect(reader.locator(".task-team-reader-document")).toContainText("LARGE-LOG-LATEST");
    await expect(position).toHaveText(/^(\d+) \/ \1$/);

    await filter.selectOption("all");
    await expect(detail.getByText("正在回看旧记录")).toHaveCount(0);
    await expect(reader.locator(".task-team-reader-document")).toContainText("EVICT-ONE-0");
    await expect(reader.locator(".task-team-reader-meta")).toContainText(`${setup.task.id}-W-0`);

    // Closing and changing tasks starts a fresh view: re-arm the bounded old
    // window, then confirm it cannot survive the detail/task lifecycle.
    await reader.getByRole("button", { name: "返回团队日志" }).click();
    await scrollToOldest(page, logs);
    const anchor = (await visibleLogRows(logs))[0]!.seq;
    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EVICT-TWO", actorIndex: 0 } });
    await expect(detail.getByText("正在回看旧记录")).toBeVisible();
    await expect.poll(async () => (await visibleLogRows(logs))[0]?.seq).toBe(anchor);
    await detail.getByRole("button", { name: "关闭详情" }).click();
    await expect(detail).toHaveCount(0);

    const siblingDetail = await openTeam(page, sibling.id);
    await expect(siblingDetail.getByText("正在回看旧记录")).toHaveCount(0);
    await siblingDetail.getByRole("button", { name: "关闭详情" }).click();
    await expect(siblingDetail).toHaveCount(0);

    const reopened = await openTeam(page, setup.task.id);
    await expect(reopened.getByText("正在回看旧记录")).toHaveCount(0);
    const reopenedLogs = reopened.getByRole("log", { name: "Task 执行日志" });
    await expect.poll(() => reopenedLogs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
    await expectTailInViewport(reopenedLogs, "EVICT-TWO-0");
  } finally {
    await request.post("/__test/live/large/cleanup");
  }
});

test("a member-filtered review keeps its anchor through live window trims and bounded eviction", async ({ page, request }) => {
  const setup = await (await request.post("/__test/live/large")).json();
  try {
    await page.goto("/projects/P-000000000001");
    await page.locator(`.task-card[data-task-id="${setup.task.id}"]`).click();
    const detail = page.getByRole("dialog", { name: "Task 详情" });
    await detail.getByRole("tab", { name: "团队", exact: true }).click();
    const logs = detail.getByRole("log", { name: "Task 执行日志" });
    await page.locator(".task-details-sheet").evaluate((node) => { (node as HTMLElement).style.width = "1100px"; });
    const filter = detail.getByLabel("筛选执行成员");
    await filter.selectOption(`${setup.task.id}-W-0`);
    await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
    expect(await logs.locator(".log-entry").count()).toBeLessThan(100);

    // A non-matching live record trims the shared 500-event head but not the
    // mid-list anchor, so the reader keeps the same record without a banner.
    await logs.evaluate((node) => { node.scrollTop = node.scrollHeight / 2; });
    await waitForVisibleRows(logs);
    await expect.poll(async () => (await visibleLogRows(logs))[0]?.seq).not.toBe(setup.expected.earliestSeq);
    const mid = await logViewport(logs);
    const midAnchor = mid.rows[0]!;
    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "HEAD-TRIM", actorIndex: 1 } });
    await waitForMemberLog(detail, "Large Coder Two", "HEAD-TRIM-0");
    await settleFrames(page);
    const afterTrim = await logViewport(logs);
    expect(afterTrim.rows[0]?.seq).toBe(midAnchor.seq);
    expect(Math.abs((afterTrim.rows[0]?.top ?? 0) - midAnchor.top)).toBeLessThan(2);
    expect(afterTrim.bottom).toBeGreaterThan(100);
    await expect(detail.getByText("正在回看旧记录")).toHaveCount(0);

    // The earliest surviving matching record becomes the anchor; matching and
    // non-matching events now push it out of the live 500-event window.
    await scrollToOldest(page, logs);
    const oldest = (await visibleLogRows(logs))[0]!;
    expect(oldest.text).toContain("large-log-3");
    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EDGE-A", actorIndex: 1 } });
    await waitForMemberLog(detail, "Large Coder Two", "EDGE-A-0");
    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EDGE-B", actorIndex: 1 } });
    await waitForMemberLog(detail, "Large Coder Two", "EDGE-B-0");
    await settleFrames(page);
    await expect(detail.getByText("正在回看旧记录")).toHaveCount(0);
    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EDGE-MATCH", actorIndex: 0 } });
    await waitForMemberLog(detail, "Large Coder One", "EDGE-MATCH-0");
    await expect(detail.getByText("正在回看旧记录")).toBeVisible();
    await settleFrames(page);
    const retained = await logViewport(logs);
    expect(retained.rows[0]?.seq).toBe(oldest.seq);
    expect(Math.abs((retained.rows[0]?.top ?? 0) - oldest.top)).toBeLessThan(2);
    expect(await detail.getByText("正在回看旧记录").count()).toBe(1);
    const jump = detail.getByRole("button", { name: "跳到最新记录" });
    await expect(jump).toBeVisible();

    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EDGE-MATCH-2", actorIndex: 0 } });
    await waitForMemberLog(detail, "Large Coder One", "EDGE-MATCH-2-0");
    await settleFrames(page);
    const stillOld = await logViewport(logs);
    expect(stillOld.rows[0]?.seq).toBe(oldest.seq);
    expect(stillOld.bottom).toBeGreaterThan(100);
    expect(await detail.getByText("正在回看旧记录").count()).toBe(1);

    await jump.click();
    await expect(detail.getByText("正在回看旧记录")).toHaveCount(0);
    await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
    await expectTailInViewport(logs, "EDGE-MATCH-2-0");

    // Non-matching updates at the filtered live tail do not move it; the next
    // matching update follows again.
    const liveTail = (await visibleLogRows(logs)).at(-1)!;
    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EDGE-NON", actorIndex: 1 } });
    await waitForMemberLog(detail, "Large Coder Two", "EDGE-NON-0");
    await settleFrames(page);
    expect((await visibleLogRows(logs)).at(-1)?.seq).toBe(liveTail.seq);
    await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
    await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EDGE-NEXT", actorIndex: 0 } });
    await waitForMemberLog(detail, "Large Coder One", "EDGE-NEXT-0");
    await settleFrames(page);
    await expectTailInViewport(logs, "EDGE-NEXT-0");
  } finally {
    await request.post("/__test/live/large/cleanup");
  }
});

test("team rows hover softly without a duplicate tooltip and keep geometry, selection and access", async ({ page, request }, info) => {
  const { task, expected } = await (await request.post("/__test/live/merged")).json();
  const longCommand = `$ cd /home/p/Project/pi-work/.pidone/worktrees/T-very-long-${"a".repeat(120)} && grep -rn 'disabled' apps/ui-shared/controls.css | head -30; echo ${"z".repeat(200)}`;
  await request.post(`/__test/live/merged/${task.id}/event`, { data: {
    kind: "tool",
    summary: longCommand,
    data: { activityId: "long-command", toolName: "bash", phase: "start", output: "first line\nsecond line" },
  } });
  await request.post(`/__test/live/merged/${task.id}/event`, { data: {
    kind: "message",
    summary: "公开消息",
    data: { activityId: "short-row", phase: "update", logOnly: true, output: "SHORT-ROW-ONLY" },
  } });
  try {
    const detail = await openTeam(page, task.id);
    const logs = detail.getByRole("log", { name: "Task 执行日志" });
    const commandRow = logs.locator('.log-entry[data-key="long-command"]');
    const shortRow = logs.locator('.log-entry[data-key="short-row"]');
    const tallRow = logs.locator(`.log-entry[data-key="${expected.lastStepKey}"]`);
    await expect(commandRow).toBeVisible();
    await expect(shortRow).toBeVisible();
    await expect(tallRow).toBeVisible();

    const shortOpener = shortRow.locator(".task-team-log-open");
    await expect(shortOpener).toHaveAttribute("aria-label", /读取 Merged Lead .* SHORT-ROW-ONLY/);
    await expect(shortRow.locator("[title]")).toHaveCount(0);
    const heights = await Promise.all([shortRow, tallRow].map((row) => row.evaluate((node) => node.getBoundingClientRect().height)));
    expect(heights[0]!).toBeLessThan(heights[1]!);

    // Activation is a normal button keyboard event, not a hover side effect.
    await commandRow.scrollIntoViewIfNeeded();
    await commandRow.locator(".task-team-log-open").focus();
    await page.keyboard.press("Enter");
    const reader = detail.getByRole("region", { name: "日志详情" });
    await expect(reader).toBeVisible();
    await expect(reader.locator(".task-team-reader-title h2")).toBeFocused();
    await expect(reader.locator(".task-team-reader-document > header h2")).toHaveText("执行命令");
    expect(await reader.locator(".log-command").evaluate((node) => node.textContent)).toBe(longCommand);
    expect(await reader.evaluate((node, command) => (node as HTMLElement).innerText.split(command).length - 1, longCommand)).toBe(1);

    const selected = page.locator('.task-team-log-open[aria-current="true"]');
    await expect(selected).toHaveCount(1);
    await expect.poll(() => selected.evaluate((node) => getComputedStyle(node, "::before").opacity)).toBe("1");
    expect(await selected.evaluate((node) => node.closest(".log-entry")?.getAttribute("data-key"))).toBe("long-command");
    const selectedStyle = await selected.evaluate((element) => {
      const before = getComputedStyle(element, "::before");
      const after = getComputedStyle(element, "::after");
      return {
        background: before.backgroundColor,
        opacity: before.opacity,
        markerContent: after.content,
        markerWidth: after.width,
        markerTop: after.top,
        markerBottom: after.bottom,
        markerColor: after.backgroundColor,
      };
    });
    const tokens = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--aw-selected)";
      document.body.append(probe);
      const selectedBackground = getComputedStyle(probe).backgroundColor;
      probe.style.backgroundColor = "var(--aw-focus)";
      const focusColor = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { selectedBackground, focusColor };
    });
    expect(selectedStyle.background).toBe(tokens.selectedBackground);
    expect(selectedStyle.opacity).toBe("1");
    expect(selectedStyle.markerContent).toBe('""');
    expect(selectedStyle.markerWidth).toBe("2px");
    expect(selectedStyle.markerTop).toBe("10px");
    expect(selectedStyle.markerBottom).toBe("10px");
    expect(selectedStyle.markerColor).toBe(tokens.focusColor);
    expect(await shortOpener.evaluate((node) => getComputedStyle(node, "::before").transitionDuration)).toBe("0.18s");

    for (const [row, key] of [[shortRow, "short-row"], [tallRow, expected.lastStepKey]] as const) {
      await row.scrollIntoViewIfNeeded();
      const before = await rowGeometry(logs, key);
      await moveToCenter(page, row);
      const opener = row.locator(".task-team-log-open");
      await expect.poll(() => opener.evaluate((node) => getComputedStyle(node, "::before").opacity)).toBe("1");
      await page.waitForTimeout(220);
      const after = await rowGeometry(logs, key);
      expectStableGeometry(before, after);
      const hover = await opener.evaluate((node) => ({
        current: node.getAttribute("aria-current"),
        markerContent: getComputedStyle(node, "::after").content,
        background: getComputedStyle(node, "::before").backgroundColor,
        tooltipTitles: node.querySelectorAll("[title]").length,
        outputTitle: node.querySelector(".log-output")?.getAttribute("title") ?? null,
      }));
      expect(hover.current).toBeNull();
      expect(hover.markerContent).toBe("none");
      expect(hover.background).not.toBe(tokens.selectedBackground);
      expect(hover.tooltipTitles).toBe(0);
      expect(hover.outputTitle).toBeNull();
      await expect(reader.locator(".task-team-reader-document > header h2")).toHaveText("执行命令");
      await expect(page.locator('.task-team-log-open[aria-current="true"]')).toHaveCount(1);
      expect(await page.locator('.task-team-log-open[aria-current="true"]').evaluate((node) => node.closest(".log-entry")?.getAttribute("data-key"))).toBe("long-command");
    }

    // Evidence: real built workbench, selected long command plus a hovered sibling.
    await page.screenshot({ path: info.outputPath("execution-log-hover-desktop.png") });
    await page.setViewportSize({ width: 360, height: 720 });
    await expect(reader).toBeVisible();
    await expect(detail.getByRole("log", { name: "Task 执行日志" })).toBeHidden();
    await page.screenshot({ path: info.outputPath("execution-log-reader-360.png") });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(detail.getByRole("log", { name: "Task 执行日志" })).toBeVisible();

    // The shared tooltip rule still works for other aria-label-only controls;
    // this probe is test-only and never shown in the evidence screenshots.
    const probeLabel = "其他按钮提示";
    await page.locator(".task-details-sheet").evaluate((sheet, label) => {
      const probe = document.createElement("button");
      probe.type = "button";
      probe.dataset.tooltipProbe = "true";
      probe.setAttribute("aria-label", label);
      probe.textContent = "?";
      probe.style.cssText = "position:absolute;left:8px;top:8px;z-index:100;width:24px;height:24px;";
      sheet.append(probe);
    }, probeLabel);
    const probe = page.locator('[data-tooltip-probe="true"]');
    await probe.hover();
    await expect.poll(() => probe.evaluate((node) => getComputedStyle(node, "::after").content)).toContain(probeLabel);
    await probe.evaluate((node) => node.remove());

    await reader.getByRole("button", { name: "返回团队日志" }).click();
    await expect(commandRow.locator(".task-team-log-open")).toBeFocused();
    await expect(detail.locator(".task-team-member").first()).toHaveAccessibleName(/Merged Lead/);
    const copyTaskId = detail.getByRole("button", { name: "复制 Task ID" });
    await copyTaskId.hover();
    await expect(copyTaskId.locator("+ .identity-tip")).toBeVisible();
    await expect(detail.locator(".identity-row")).toHaveCount(1);
  } finally {
    await request.post("/__test/live/merged/cleanup");
  }
});

test("reduced motion removes the row hover transition and keeps keyboard focus", async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { task } = await (await request.post("/__test/live/merged")).json();
  try {
    const detail = await openTeam(page, task.id);
    const logs = detail.getByRole("log", { name: "Task 执行日志" });
    const firstRow = logs.locator(".log-entry").first().locator(".task-team-log-open");
    await expect(firstRow).toBeVisible();
    const rowTransition = await firstRow.evaluate((node) => getComputedStyle(node, "::before").transitionDuration);
    const chevronTransition = await firstRow.locator(".task-team-log-chevron").evaluate((node) => getComputedStyle(node).transitionDuration);
    expect(rowTransition).toBe("0s");
    expect(chevronTransition).toBe("0s");

    await detail.getByLabel("筛选执行成员").focus();
    let keyboardRow: Locator | null = null;
    for (let index = 0; index < 8 && !keyboardRow; index++) {
      await page.keyboard.press("Tab");
      const focused = page.locator(".task-team-log-open:focus");
      if (await focused.count()) keyboardRow = focused;
    }
    expect(keyboardRow).not.toBeNull();
    expect(await keyboardRow!.evaluate((node) => node.matches(":focus-visible"))).toBe(true);
    expect(await keyboardRow!.evaluate((node) => getComputedStyle(node, "::before").opacity)).toBe("1");
    const seq = await keyboardRow!.getAttribute("data-open-seq");
    await page.keyboard.press("Enter");
    const reader = detail.getByRole("region", { name: "日志详情" });
    await expect(reader).toBeVisible();
    await expect(reader.locator(".task-team-reader-title h2")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    await expect(logs.locator(`.task-team-log-open[data-open-seq="${seq}"]`)).toBeFocused();

    await logs.locator(".log-entry").last().scrollIntoViewIfNeeded();
    const hoverRow = logs.locator(".log-entry").last().locator(".task-team-log-open");
    await moveToCenter(page, hoverRow);
    expect(await hoverRow.evaluate((node) => getComputedStyle(node, "::before").opacity)).toBe("1");
  } finally {
    await request.post("/__test/live/merged/cleanup");
  }
});

test.describe("narrow team log", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

  test("a narrow reader keeps its old record, body scroll and return focus", async ({ page, request }) => {
    const setup = await (await request.post("/__test/live/large")).json();
    try {
      await page.goto("/projects/P-000000000001");
      await page.locator(`.task-card[data-task-id="${setup.task.id}"]`).click();
      const detail = page.getByRole("dialog", { name: "Task 详情" });
      await detail.getByRole("tab", { name: "团队", exact: true }).click();
      const logs = detail.getByRole("log", { name: "Task 执行日志" });
      await expect(logs.locator(`.log-entry[data-seq="${setup.expected.latestSeq}"]`)).toBeVisible();
      await scrollToOldest(page, logs);
      const earliest = logs.locator(`.log-entry[data-seq="${setup.expected.earliestSeq}"]`);
      await earliest.locator(".task-team-log-open").click();
      const reader = detail.getByRole("region", { name: "日志详情" });
      const position = reader.locator(".task-team-reader-sequence span");
      const body = reader.getByLabel("完整公开日志");
      await expect(logs).toBeHidden();
      await expect(reader.getByRole("heading", { name: "日志详情", exact: true })).toBeFocused();
      await expect(reader.locator(".task-team-reader-document")).toContainText("LARGE-LOG-EARLY");
      await expect(position).toHaveText("1 / 500");
      await body.evaluate((node) => { node.scrollTop = 240; });
      await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
      const bodyTop = await body.evaluate((node) => node.scrollTop);

      await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "EVICT-NARROW", actorIndex: 0 } });
      await expect(reader.getByRole("status")).toContainText("正在回看旧记录");
      await expect(detail.getByText("正在回看旧记录")).toHaveCount(1);
      await expect(reader.locator(".task-team-reader-document")).toContainText("LARGE-LOG-EARLY");
      await expect(position).toHaveText("1 / 500");
      await expect(reader.getByRole("heading", { name: "日志详情", exact: true })).toBeFocused();
      expect(await body.evaluate((node) => node.scrollTop)).toBe(bodyTop);
      await expect(logs).toBeHidden();

      await body.focus();
      await page.keyboard.press("Escape");
      await expect(reader).toHaveCount(0);
      await expect(logs).toBeVisible();
      await expect(earliest.locator(".task-team-log-open")).toBeFocused();
      await expect(detail.getByText("正在回看旧记录")).toBeVisible();
      await expect.poll(async () => (await visibleLogRows(logs))[0]?.seq).toBe(setup.expected.earliestSeq);

      await page.keyboard.press("Escape");
      await expect(detail).toHaveCount(0);
    } finally {
      await request.post("/__test/live/large/cleanup");
    }
  });

  test("a real touch drag outranks pending updates while matching logs stream", async ({ page, request, browserName }) => {
    test.skip(browserName !== "chromium", "CDP touch input is Chromium-only");
    const { task } = await (await request.post("/__test/live/setup")).json();
    await request.post(`/__test/live/${task.id}/members`, { data: { count: 1 } });
    await request.post(`/__test/live/${task.id}/logs`, { data: { count: 60, label: "TOUCH-BEFORE" } });
    const detail = await openTeam(page, task.id);
    const logs = detail.getByRole("log", { name: "Task 执行日志" });
    await expect.poll(() => logs.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
    await expectTailInViewport(logs, "TOUCH-BEFORE-59");

    const prefix = "TOUCH-LIVE";
    await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: `${prefix}-START` } });
    await waitForMemberLog(detail, "Developer 1", `${prefix}-START-0`);
    const streaming = (async () => {
      for (let i = 0; i < 40; i++) {
        await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: `${prefix}-${i}` } });
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    })();
    const box = (await logs.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const x = box.x + box.width / 2;
    const startY = box.y + box.height - 70;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: startY }] });
    for (let step = 1; step <= 10; step++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: startY + step * 16 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await streaming;
    await waitForMemberLog(detail, "Developer 1", `${prefix}-39`);
    await settleFrames(page);

    const stoppedView = await logViewport(logs);
    expect(stoppedView.bottom, "touch must leave the live tail").toBeGreaterThan(100);
    const stopped = stoppedView.rows[0]!;

    await request.post(`/__test/live/${task.id}/logs`, { data: { count: 1, label: `${prefix}-AFTER` } });
    await waitForMemberLog(detail, "Developer 1", `${prefix}-AFTER-0`);
    await settleFrames(page);
    const laterView = await logViewport(logs);
    expect(laterView.rows[0]?.seq, "touch must keep the same visible record").toBe(stopped.seq);
    expect(Math.abs((laterView.rows[0]?.top ?? 0) - stopped.top), "touch must keep the relative record position").toBeLessThan(2);
    expect(laterView.bottom, "touch must not resume following").toBeGreaterThan(100);
    await expect(detail.getByRole("button", { name: "跳到最新记录" })).toBeVisible();
  });
});
