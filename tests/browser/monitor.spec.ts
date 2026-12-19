import {
  test,
  expect,
  request as playwrightRequest,
  type Page,
  type APIRequestContext,
  type Locator,
} from "@playwright/test";

test.afterAll(async () => {
  const context = await playwrightRequest.newContext({
    baseURL: `http://127.0.0.1:${process.env.PIDONE_E2E_PORT ?? 4410}`,
  });
  try {
    await context.post("/__test/monitor/cleanup");
  } finally {
    await context.dispose();
  }
});

async function setup(
  request: APIRequestContext,
  state:
    | "full"
    | "zero"
    | "partial"
    | "incomplete"
    | "empty"
    | "waiting"
    | "not_started",
) {
  const response = await request.post("/__test/monitor/setup", {
    data: { state },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as {
    task: { id: string; title: string };
    lead?: { id: string };
    worker?: { id: string };
  };
}
async function openTask(page: Page, taskId: string) {
  const card = page.locator(`.task-card[data-task-id="${taskId}"]`);
  await expect(card).toBeVisible();
  await card.locator(".card-open").click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  await expect(detail).toBeVisible();
  return detail;
}
async function openMonitor(page: Page) {
  await page.getByRole("dialog", { name: "Task 详情" }).getByRole("tab", { name: "团队" }).click();
  const entry = page.locator(".task-monitor-entry");
  await expect(entry).toBeVisible();
  await entry.getByRole("button", { name: "运行详情" }).click();
  const monitor = page.getByRole("dialog", { name: "运行详情" });
  await expect(monitor).toBeVisible();
  return monitor;
}
async function expectToken(root: Locator, full: string, compact: string) {
  const token = root.locator(`.task-monitor-token[data-exact="${full}"]`).first();
  await expect(token).toHaveAttribute("data-compact", compact);
  await expect(token).toHaveAttribute("title", full);
  await expect(token.locator('[aria-hidden="true"]')).toHaveText(compact);
  await expect(token.locator(".sr-only")).toHaveText(full);
}

test("opens the grouped ledger only from the final detail entry and keeps the original detail", async ({
  page,
  request,
}) => {
  const { task } = await setup(request, "full");
  const before = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as {
    sessions: unknown[];
    tasks: unknown[];
  };
  let monitorPageRequests = 0;
  const resourceRequests: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "GET" && /\/api\/projects\/P-000000000001\/tasks\/[^/]+\/(memory|skill-usage)$/.test(new URL(request.url()).pathname)) resourceRequests.push(request.url());
    if (
      request.method() === "GET" &&
      new URL(request.url()).pathname === `/api/projects/P-000000000001/tasks/${task.id}/monitor`
    )
      monitorPageRequests++;
  });
  // Give the shared log enough records for a real reading position.
  await request.post(`/__test/live/${task.id}/logs`, {
    data: { count: 40, label: "monitor-reading" },
  });
  await page.goto("/projects/P-000000000001");
  const card = page.locator(`.task-card[data-task-id="${task.id}"]`);
  await expect(card).toBeVisible();
  await expect(card).not.toContainText("缓存");
  await expect(card.getByText("Token", { exact: true })).toHaveCount(0);

  const detail = await openTask(page, task.id);
  await expect(page.getByRole("dialog", { name: "运行详情" })).toHaveCount(0);
  expect(monitorPageRequests).toBe(0);
  expect(resourceRequests).toEqual([]);
  await expect(detail.getByText("已用记忆", { exact: true })).toHaveCount(0);
  await expect(detail.getByText("已用 Skills", { exact: true })).toHaveCount(0);
  await detail.getByRole("tab", { name: "团队" }).click();
  expect(monitorPageRequests).toBe(0);
  expect(resourceRequests).toEqual([]);
  const entry = page.locator(".task-monitor-entry");
  await expect(detail.locator(".task-team-roster")).toContainText("Fixture Coder");

  // Reading position and the expanded record must survive the monitor round
  // trip. Move away from the tail before opening the monitor.
  const logs = detail.getByRole("log", { name: "Task 执行日志" });
  await expect(logs).toBeVisible();
  await logs.evaluate((element) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.5;
  });
  await page.waitForTimeout(300);
  // Pick a record fully inside the log viewport so the click itself cannot
  // move the reading position.
  const readingSeq = await logs.evaluate((element) => {
    const viewport = element.getBoundingClientRect();
    const row = [...element.querySelectorAll<HTMLElement>(".log-entry")].find(
      (node) => {
        const rect = node.getBoundingClientRect();
        return rect.top >= viewport.top && rect.bottom <= viewport.bottom;
      },
    );
    return row?.dataset.seq ?? null;
  });
  expect(readingSeq).not.toBeNull();
  const readingEntry = logs.locator(`[data-seq="${readingSeq}"]`);
  // The team log expands a record in its reader rather than in an inline
  // details block; the reader is the expansion this round trip must preserve.
  await readingEntry.locator(".task-team-log-open").click();
  const readingReader = detail.getByRole("region", { name: "日志详情" });
  await expect(readingReader).toBeVisible();
  await page.waitForTimeout(200);
  const readingTop = await logs.evaluate((element) =>
    Math.round(element.scrollTop),
  );
  expect(readingTop).toBeGreaterThan(0);

  const monitor = await openMonitor(page);
  expect(resourceRequests).toEqual([]);
  const taskSummary = monitor.locator(".task-monitor-task");
  await expect(taskSummary).toContainText("整个 Task");
  await expectToken(taskSummary, "740,000", "740K");
  await expectToken(taskSummary, "660,000", "660K");
  await expectToken(taskSummary, "80,000", "80K");
  await expectToken(taskSummary, "500,000", "500K");
  await expectToken(taskSummary, "10,000", "10K");
  await expect(taskSummary).toContainText("75.8%");

  const lead = monitor.locator(".task-monitor-agent").filter({ hasText: "TaskLead" });
  const worker = monitor.locator(".task-monitor-agent").filter({ hasText: "Fixture Coder" });
  await expectToken(lead, "460,000", "460K");
  await expectToken(lead, "410,000", "410K");
  await expect(lead).toContainText("73.2%");
  await expect(lead).toContainText("已完成");
  await expectToken(worker, "280,000", "280K");
  await expectToken(worker, "250,000", "250K");
  await expect(worker).toContainText("80.0%");
  await expect(monitor.locator(".task-monitor-track")).toHaveCount(2);
  await expect(monitor.getByText("费用")).toHaveCount(0);
  await expect(monitor.getByText("对账表")).toHaveCount(0);
  await expect(monitor.getByText("聚焦查看")).toHaveCount(0);
  await expect(monitor.locator(".task-monitor-values dt").first()).toHaveText(
    "输入（含缓存）",
  );
  await expect(monitor.locator(".task-monitor-values dt").nth(1)).toHaveText(
    "输出（含推理）",
  );

  // A numeric-only notification is hidden and does not enter the original log.
  await request.post(`/__test/monitor/${task.id}/usage`, {
    data: {
      executionId: (await (await request.get(`/api/projects/P-000000000001/tasks/${task.id}/monitor`)).json())
        .executions[0].id,
      input: 200_000,
      output: 60_000,
      cacheRead: 400_000,
      cacheWrite: 10_000,
    },
  });
  await expectToken(taskSummary, "950,000", "950K");
  await expect(detail.locator(".log-stream")).not.toContainText("执行用量已更新");

  await page.keyboard.press("Escape");
  await expect(monitor).toHaveCount(0);
  await expect(detail).toBeVisible();
  await expect(detail.locator(".task-team-roster")).toContainText("Fixture Coder");
  await expect(
    entry.getByRole("button", { name: "运行详情" }),
  ).toBeFocused();

  // Closing the monitor restores the same log reading position and expansion.
  await expect
    .poll(() => logs.evaluate((element) => Math.round(element.scrollTop)))
    .toBe(readingTop);
  await expect(readingReader).toBeVisible();
  const restoredReading = logs.locator(`[data-seq="${readingSeq}"]`);
  await expect(restoredReading).toBeAttached();
  await expect(restoredReading.locator(".task-team-log-open")).toHaveAttribute(
    "aria-current",
    "true",
  );

  const reopened = await openMonitor(page);
  await reopened.getByRole("tab", { name: "执行与交付" }).click();
  const secondary = reopened.locator(".task-monitor-secondary-content");
  await expect(secondary).toContainText("上下文与执行");
  await expect(secondary.locator(".task-monitor-context-table")).toContainText(
    "正在核对缓存与上下文",
  );
  await expect(secondary.locator(".task-monitor-files")).toContainText(
    "src file.ts",
  );
  await expect(secondary.locator(".task-monitor-files")).toContainText(
    "untracked file.ts",
  );
  await expect(secondary.locator(".task-monitor-checks")).toContainText(
    "当前记录版本",
  );
  await expect(secondary.locator(".task-monitor-checks")).toContainText(
    "历史版本",
  );
  await expect(secondary.locator(".task-monitor-checks")).toContainText(
    "旧测试",
  );

  // Updates refresh values without collapsing secondary detail.
  await request.post(`/__test/monitor/${task.id}/usage`, {
    data: {
      executionId: (await (await request.get(`/api/projects/P-000000000001/tasks/${task.id}/monitor`)).json())
        .executions[0].id,
      input: 300_000,
      output: 60_000,
      cacheRead: 600_000,
      cacheWrite: 10_000,
    },
  });
  await expect(secondary).toBeVisible();
  await reopened.getByRole("tab", { name: "Token 用量" }).click();
  await expectToken(
    reopened.locator(".task-monitor-task"),
    "1,250,000",
    "1.25M",
  );
  await expect(reopened).toBeVisible();

  await reopened
    .getByRole("button", { name: "关闭运行详情" })
    .click();
  await expect(reopened).toHaveCount(0);
  await expect(detail).toBeVisible();
  await expect(
    entry.getByRole("button", { name: "运行详情" }),
  ).toBeFocused();
  const afterCloseRequests = monitorPageRequests;
  await page.waitForTimeout(400);
  expect(monitorPageRequests).toBe(afterCloseRequests);
  const after = (await (await request.get("/api/projects/P-000000000001/snapshot")).json()) as {
    sessions: unknown[];
    tasks: unknown[];
  };
  expect(after.sessions.length).toBe(before.sessions.length);
  expect(after.tasks.length).toBe(before.tasks.length);

  // Reopening the detail starts closed again.
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  await openTask(page, task.id);
  await expect(page.getByRole("dialog", { name: "运行详情" })).toHaveCount(0);
});

test("shows one compact task-level state for missing usage and honest zeros or partial coverage", async ({
  page,
  request,
}) => {
  const states = [
    ["empty", "用量未记录"],
    ["not_started", "尚未产生用量"],
    ["waiting", "等待用量回传"],
  ] as const;
  for (const [state, title] of states) {
    const { task } = await setup(request, state);
    await page.goto("/projects/P-000000000001");
    await openTask(page, task.id);
    const monitor = await openMonitor(page);
    await expect(monitor.locator(".task-monitor-empty h2")).toHaveText(title);
    await expect(monitor.getByText(title, { exact: true })).toHaveCount(1);
    await expect(monitor.locator(".task-monitor-task")).toHaveCount(0);
    await expect(monitor.locator(".task-monitor-values")).toHaveCount(0);
    await expect(monitor.locator(".task-monitor-context-table")).toHaveCount(0);
    await expect(monitor).not.toContainText("0 Token");
    await expect(monitor).not.toContainText("0.0%");
    if (state === "empty") {
      await expect(monitor.locator(".task-monitor-empty-members")).toContainText(
        "TaskLead",
      );
      await expect(monitor.locator(".task-monitor-empty-members")).toContainText(
        "Fixture Coder",
      );
    }
    await monitor
      .getByRole("button", { name: "关闭运行详情" })
      .click();
    await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  }

  const zero = await setup(request, "zero");
  await page.goto("/projects/P-000000000001");
  await openTask(page, zero.task.id);
  const zeroMonitor = await openMonitor(page);
  await expectToken(zeroMonitor.locator(".task-monitor-task"), "150", "150");
  await expectToken(zeroMonitor.locator(".task-monitor-task"), "0", "0");
  await expect(zeroMonitor.locator(".task-monitor-task")).toContainText("0.0%");
  await expect(zeroMonitor.locator(".task-monitor-agent")).toContainText(
    "0.0%",
  );

  const partial = await setup(request, "partial");
  await page.goto("/projects/P-000000000001");
  await openTask(page, partial.task.id);
  const partialMonitor = await openMonitor(page);
  await expect(partialMonitor.locator(".task-monitor-coverage-note")).toContainText(
    "已记录 1 / 2 位成员",
  );
  await expect(partialMonitor.locator(".task-monitor-task")).toContainText(
    "已记录部分",
  );
  await expectToken(
    partialMonitor.locator(".task-monitor-task"),
    "460,000",
    "460K",
  );
  await expect(partialMonitor.locator(".task-monitor-agent")).toHaveCount(2);
  await expect(
    partialMonitor.locator(".task-monitor-missing-row"),
  ).toHaveText("等待回传");
  await expect(partialMonitor.getByText("补账")).toHaveCount(0);
  await expect(partialMonitor.getByText("恢复")).toHaveCount(0);

  const incomplete = await setup(request, "incomplete");
  await page.goto("/projects/P-000000000001");
  await openTask(page, incomplete.task.id);
  const incompleteMonitor = await openMonitor(page);
  const note = incompleteMonitor.locator(".task-monitor-coverage-note");
  await expect(note).toContainText("采样不完整，已保留最后成功记录");
  await expect(note).toContainText("已记录 1 / 1 位成员");
  await expect(incompleteMonitor.locator(".task-monitor-task")).toContainText(
    "已记录部分",
  );
  await expectToken(
    incompleteMonitor.locator(".task-monitor-task"),
    "150",
    "150",
  );
});

test("shows real SDK usage persisted in the workbench and updates the open ledger through SSE", async ({
  page,
  request,
}) => {
  const created = await (
    await request.post("/__test/monitor/execute")
  ).json() as {
    task: { id: string; title: string };
    executionId: string;
  };
  await page.goto("/projects/P-000000000001");
  const detail = await openTask(page, created.task.id);
  const monitor = await openMonitor(page);
  const summary = monitor.locator(".task-monitor-task");
  await expectToken(summary, "330", "330");
  await expect(summary.locator('.task-monitor-token[data-exact="415"]')).toHaveCount(1, {
    timeout: 20_000,
  });
  await expectToken(summary, "390", "390");
  await expectToken(summary, "25", "25");
  await expectToken(summary, "230", "230");
  await expect(summary).toContainText("59.0%");
  await expect(monitor.locator(".task-monitor-agent")).toContainText("TaskLead");
  await expect(detail.locator(".log-stream")).not.toContainText(
    "执行用量已更新",
  );
  await expect(monitor).toBeVisible();
  const stored = (await (
    await request.get(`/api/projects/P-000000000001/tasks/${created.task.id}/monitor`)
  ).json()) as {
    usage: { total: number };
    executions: { id: string }[];
  };
  expect(stored.executions[0]?.id).toBe(created.executionId);
  expect(stored.usage.total).toBe(415);
  await request.post(`/__test/monitor/${created.task.id}/usage`, {
    data: {
      executionId: created.executionId,
      input: 150,
      output: 25,
      cacheRead: 230,
      cacheWrite: 10,
    },
  });
  await expectToken(summary, "415", "415");
});

test("stays readable on a 360px viewport without horizontal overflow", async ({
  page,
  request,
}) => {
  const { task } = await setup(request, "full");
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto("/projects/P-000000000001");
  const detail = await openTask(page, task.id);
  const monitor = await openMonitor(page);
  await expect(monitor).toBeVisible();
  await expect(monitor.locator(".task-monitor-close")).toBeVisible();
  const heading = monitor.locator(".task-monitor-dialog-header");
  await expect(heading).toHaveCSS("height", "36px");
  await expect(heading).toHaveCSS("border-bottom-width", "0px");
  await expect(monitor.locator("#task-monitor-description")).toBeVisible();
  await expect(monitor.locator(".task-monitor-values dt").first()).toBeVisible();
  const bounds = (await monitor.boundingBox())!;
  expect(bounds.x).toBe(16);
  expect(360 - bounds.x - bounds.width).toBe(16);
  expect(Math.abs(bounds.y * 2 + bounds.height - 720)).toBeLessThanOrEqual(1);
  const layout = await page.evaluate(() => {
    const dialog = document.querySelector<HTMLElement>(".task-monitor-dialog")!;
    const scroll = document.querySelector<HTMLElement>(".task-monitor-scroll")!;
    const grid = document.querySelector<HTMLElement>(".task-monitor-ledger-grid")!;
    const values = document.querySelector<HTMLElement>(".task-monitor-values dt")!;
    return {
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      dialogOverflow: dialog.scrollWidth - dialog.clientWidth,
      scrollOverflow: scroll.scrollWidth - scroll.clientWidth,
      gridDisplay: getComputedStyle(grid).display,
      detailFont: Number.parseFloat(getComputedStyle(values).fontSize),
    };
  });
  expect(layout.pageOverflow).toBeLessThanOrEqual(0);
  expect(layout.dialogOverflow).toBeLessThanOrEqual(0);
  expect(layout.scrollOverflow).toBeLessThanOrEqual(0);
  expect(layout.gridDisplay).toBe("block");
  expect(layout.detailFont).toBeGreaterThanOrEqual(10);
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() => !!document.activeElement?.closest(".task-monitor-dialog")),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(monitor).toHaveCount(0);
  await expect(detail).toBeVisible();
  await expect(page.locator(".task-monitor-entry").getByRole("button")).toBeFocused();
});

for (const width of [1280, 360]) {
  test(`keeps the drawer open on immediate monitor Escape and aligns both titles at ${width}px`, async ({ page, request }) => {
    const { task } = await setup(request, "full");
    await page.setViewportSize({ width, height: 720 });
    await page.goto("/projects/P-000000000001");
    const card = page.locator(`.task-card[data-task-id="${task.id}"]`);
    const detail = await openTask(page, task.id);
    await detail.getByRole("tab", { name: "团队" }).click();
    const entry = detail.getByRole("button", { name: "运行详情" });
    const monitor = page.getByRole("dialog", { name: "运行详情" });
    await expect(entry).toHaveText("");
    await expect(entry.locator("svg.lucide-activity")).toBeVisible();
    await page.keyboard.press("Tab");
    await entry.focus();
    expect(await entry.evaluate(node => node.matches(":focus-visible"))).toBe(true);
    const hint = detail.locator(".task-monitor-hint");
    await expect(hint).toHaveText("运行详情");
    await expect(hint).toBeVisible();
    await expect(hint).toBeInViewport({ ratio: 1 });

    await entry.click();
    await page.keyboard.press("Escape");
    await expect(monitor).toHaveCount(0);
    await expect(detail).toBeVisible({ timeout: 3000 });
    await expect(entry).toBeFocused({ timeout: 3000 });

    const drawerLeft = await detail.evaluate(el => ({
      title: el.querySelector(".dialog-heading h2")!.getBoundingClientRect().left,
      context: el.querySelector(".drawer-context")!.getBoundingClientRect().left,
    }));
    expect(drawerLeft.title).toBe(drawerLeft.context);

    await entry.click();
    await expect(monitor.locator(".task-monitor-ledger")).toBeVisible();
    const monitorLeft = await monitor.evaluate(el => {
      const textLeft = (selector: string) => {
        const target = el.querySelector(selector)!;
        return target.getBoundingClientRect().left + parseFloat(getComputedStyle(target).paddingLeft);
      };
      return {
        title: textLeft(".dialog-heading h2"),
        description: textLeft(".task-monitor-description"),
        ledger: textLeft(".task-monitor-ledger"),
      };
    });
    expect(monitorLeft.title).toBe(monitorLeft.description);
    expect(monitorLeft.title).toBe(monitorLeft.ledger);
    await page.keyboard.press("Escape");
    await expect(entry).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card.locator(".card-open")).toBeFocused();
  });
}

test("monitor is usable in English", async ({ page, request }) => {
  const { task } = await setup(request, "partial");
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto("/projects/P-000000000001");
  await page.locator(`.task-card[data-task-id="${task.id}"]`).click();
  await page.getByRole("tab", { name: "Team" }).click();
  await page.getByRole("button", { name: "Run details" }).click();
  const monitor = page.getByRole("dialog", { name: "Run details" });
  await expect(monitor).toBeVisible();
  await expect(monitor.getByText("Recorded portion")).toBeVisible();
  await expect(monitor.getByText(/Recorded .* members/)).toBeVisible();
  await expect(monitor.getByText("Input (incl. cache)").first()).toBeVisible();
  await monitor.getByRole("tab", { name: "Execution and delivery" }).click();
  await expect(monitor.getByRole("heading", { name: "Context and execution" })).toBeVisible();
  await expect(monitor.getByRole("heading", { name: "Delivery", exact: true })).toBeVisible();
  await monitor.getByRole("tab", { name: "Resources used" }).click();
  await expect(monitor.getByRole("heading", { name: "Skills used" })).toBeVisible();
});

for (const width of [1280, 360]) test(`keyboard tabs keep a fixed dialog width at ${width}px`, async ({ page, request }) => {
  const { task } = await setup(request, "not_started");
  await page.setViewportSize({ width, height: 720 });
  await page.goto("/projects/P-000000000001");
  await openTask(page, task.id);
  const monitor = await openMonitor(page);
  const usage = monitor.getByRole("tab", { name: "Token 用量" });
  await expect(usage).toHaveAttribute("aria-selected", "true");
  const initial = (await monitor.boundingBox())!;
  expect(initial.width).toBeLessThanOrEqual(1000);
  expect(initial.x).toBeGreaterThanOrEqual(16);
  expect(width - initial.x - initial.width).toBeGreaterThanOrEqual(16);
  await usage.focus();
  await page.keyboard.press("ArrowRight");
  const execution = monitor.getByRole("tab", { name: "执行与交付" });
  await expect(execution).toBeFocused();
  await expect(execution).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  const resources = monitor.getByRole("tab", { name: "使用的资料" });
  await expect(resources).toBeFocused();
  await expect(monitor.getByText("尚无读取快照")).toBeVisible();
  expect((await monitor.boundingBox())!.width).toBe(initial.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press("Home");
  await expect(usage).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".task-monitor-entry button")).toBeFocused();
});

for (const failed of ["memory", "skill-usage"]) test(`resource failure is isolated: ${failed}`, async ({ page, request }) => {
  const session = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: `isolation ${Date.now()}` } })).json();
  const fixture = await (await request.post("/__test/memory/setup", { data: { sessionId: session.id } })).json();
  await page.route(`**/api/projects/P-000000000001/tasks/${fixture.task.id}/${failed}*`, route => route.fulfill({ status: 500, body: "failure" }), { times:1 });
  await page.goto("/projects/P-000000000001");
  await openTask(page, fixture.task.id);
  const monitor = await openMonitor(page);
  await monitor.getByRole("tab", { name: "使用的资料" }).click();
  await expect(monitor.getByRole("alert")).toHaveCount(1);
  if (failed === "skill-usage") {
    await expect(monitor.locator("summary").filter({ hasText: fixture.entry.title })).toBeVisible();
    await monitor.locator("summary").filter({ hasText: fixture.entry.title }).click();
    await expect(monitor.getByText("读取时的历史正文")).toBeVisible();
  } else {
    await expect(monitor.getByText("暂无 Skill 使用记录。")).toBeVisible();
    await expect(monitor.getByText("尚无读取快照")).toHaveCount(0);
    await monitor.getByRole("button", { name:"重试" }).click();
    await expect(monitor.getByText(/自动加载失败/)).toBeVisible();
    await expect(monitor.getByText(/部分条目超出预算/)).toBeVisible();
    await expect(monitor.getByText("索引可见", {exact:true})).toBeVisible();
    await expect(monitor.locator("summary").filter({hasText:"仅标题"})).toHaveCount(0);
    const auto = monitor.locator("summary").filter({hasText:"已加载偏好"});
    await expect(auto).toContainText("自动加载");
    await auto.click();
    await expect(monitor.getByText("偏好历史正文")).toBeVisible();
    await page.waitForResponse(r => r.url().endsWith("/memory?view=records"));
    await expect(monitor.getByText("偏好历史正文")).toBeVisible();
  }
});

test("shows persisted SDK skill evidence after refresh, scoped to its task", async ({ page, request }) => {
  const response = await request.post("/__test/monitor/skill-evidence");
  expect(response.ok()).toBe(true);
  const { task, other, skill } = await response.json();
  const recorded = await (await request.get(`/api/projects/P-000000000001/tasks/${task.id}/skill-usage`)).json();
  expect(recorded.records.map((r: { source: string }) => r.source).sort()).toEqual(["delegation", "prompt", "read"]);
  expect((await (await request.get(`/api/projects/P-000000000001/tasks/${other.id}/skill-usage`)).json()).records).toEqual([]);
  await page.goto("/projects/P-000000000001");
  await openTask(page, task.id);
  let monitor = await openMonitor(page);
  await monitor.getByRole("tab", { name: "使用的资料" }).click();
  let group = monitor.locator("details.monitor-record").filter({ hasText: skill.name });
  await expect(group).toHaveCount(1);
  await expect(group).not.toHaveAttribute("open", "");
  await expect(group).toContainText("1 位成员");
  await group.locator("summary").click();
  await expect(group).toContainText("Evidence Worker");
  await expect(group).toContainText("用户引用并传入");
  await expect(group).toContainText("读取主说明");
  await expect(group).toContainText("TaskLead 委派传入");
  await page.reload();
  await openTask(page, task.id);
  monitor = await openMonitor(page);
  await monitor.getByRole("tab", { name: "使用的资料" }).click();
  group = monitor.locator("details.monitor-record").filter({ hasText: skill.name });
  await group.locator("summary").click();
  await expect(group.getByText(/Evidence Worker · TaskLead 委派传入/)).toBeVisible();
});

for (const mode of ["single", "multi"] as const) test(`live ${mode} strategy and real start at narrow width`, async ({ page, request }) => {
  const { task } = await setup(request, "waiting");
  const english = mode === "multi";
  if (english) await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.setViewportSize({ width: 360, height: 820 });
  await page.goto("/projects/P-000000000001");
  await page.locator(`.task-card[data-task-id="${task.id}"]`).click();
  const entry = page.getByRole("button", { name: english ? "Run details" : "运行详情" });
  await entry.click();
  const panel = page.getByRole("dialog", { name: english ? "Run details" : "运行详情" });
  await panel.getByRole("tab", { name: english ? "Execution and delivery" : "执行与交付" }).click();
  const strategy = panel.getByRole("region", { name: english ? "Execution strategy" : "执行策略" });
  const update = async (start: boolean) => {
    const result = await request.post(`/__test/monitor/${task.id}/strategy`, { data: { mode, start } });
    expect(result.ok()).toBeTruthy();
    expect((await result.json()).implementationStarted).toBe(start);
  };
  await expect(strategy).toHaveCount(0);
  await update(false);
  await expect(strategy).toContainText(mode.toUpperCase());
  await expect(strategy).not.toContainText("Worker");
  await expect(strategy).toContainText("Keep the current investigation");
  await update(true);
  if (english) await expect(strategy).toContainText("1 Worker");
  else await expect(strategy).not.toContainText("Worker");
  expect(await strategy.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
});
