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
  await card.click();
  const detail = page.getByRole("dialog", { name: "Task 详情" });
  await expect(detail).toBeVisible();
  return detail;
}
async function openMonitor(page: Page) {
  const entry = page.locator(".task-monitor-entry");
  await expect(entry).toBeVisible();
  await entry.getByRole("button", { name: "Token 与运行数据" }).click();
  const monitor = page.getByRole("dialog", { name: "Token 与运行数据" });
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
  const before = (await (await request.get("/api/snapshot")).json()) as {
    sessions: unknown[];
    tasks: unknown[];
  };
  let monitorPageRequests = 0;
  page.on("request", (request) => {
    if (
      request.method() === "GET" &&
      request.url().includes(`/api/tasks/${task.id}/monitor`)
    )
      monitorPageRequests++;
  });
  // Give the shared log enough records for a real reading position.
  await request.post(`/__test/live/${task.id}/logs`, {
    data: { count: 40, label: "monitor-reading" },
  });
  await page.goto("/");
  const card = page.locator(`.task-card[data-task-id="${task.id}"]`);
  await expect(card).toBeVisible();
  await expect(card).not.toContainText("缓存");
  await expect(card.getByText("Token", { exact: true })).toHaveCount(0);

  const detail = await openTask(page, task.id);
  await expect(page.getByRole("dialog", { name: "Token 与运行数据" })).toHaveCount(0);
  expect(monitorPageRequests).toBe(0);
  const entry = page.locator(".task-monitor-entry");
  expect(
    await entry.evaluate((el) => el.parentElement?.lastElementChild === el),
  ).toBe(true);
  await page.locator("summary").filter({ hasText: "Worker Team" }).click();
  await expect(detail.locator(".worker-list")).toContainText("Fixture Coder");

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
  await readingEntry.locator("details.log-details summary").click();
  await expect(readingEntry.locator("details.log-details")).toHaveJSProperty(
    "open",
    true,
  );
  await page.waitForTimeout(200);
  const readingTop = await logs.evaluate((element) =>
    Math.round(element.scrollTop),
  );
  expect(readingTop).toBeGreaterThan(0);

  const monitor = await openMonitor(page);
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
      executionId: (await (await request.get(`/api/tasks/${task.id}/monitor`)).json())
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
  await expect(detail.locator(".worker-list")).toContainText("Fixture Coder");
  await expect(
    entry.getByRole("button", { name: "Token 与运行数据" }),
  ).toBeFocused();

  // Closing the monitor restores the same log reading position and expansion.
  await expect
    .poll(() => logs.evaluate((element) => Math.round(element.scrollTop)))
    .toBe(readingTop);
  const restoredReading = logs.locator(`[data-seq="${readingSeq}"]`);
  await expect(restoredReading).toBeAttached();
  await expect(
    restoredReading.locator("details.log-details"),
  ).toHaveJSProperty("open", true);

  const reopened = await openMonitor(page);
  const secondary = reopened.locator(".task-monitor-secondary");
  await expect(secondary).not.toHaveAttribute("open", "");
  await secondary.locator("summary").click();
  await expect(secondary).toHaveAttribute("open", "");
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
      executionId: (await (await request.get(`/api/tasks/${task.id}/monitor`)).json())
        .executions[0].id,
      input: 300_000,
      output: 60_000,
      cacheRead: 600_000,
      cacheWrite: 10_000,
    },
  });
  await expectToken(
    reopened.locator(".task-monitor-task"),
    "1,250,000",
    "1.25M",
  );
  await expect(secondary).toHaveAttribute("open", "");
  await expect(reopened).toBeVisible();

  await reopened
    .getByRole("button", { name: "关闭 Token 与运行数据" })
    .click();
  await expect(reopened).toHaveCount(0);
  await expect(detail).toBeVisible();
  await expect(
    entry.getByRole("button", { name: "Token 与运行数据" }),
  ).toBeFocused();
  const afterCloseRequests = monitorPageRequests;
  await page.waitForTimeout(400);
  expect(monitorPageRequests).toBe(afterCloseRequests);
  const after = (await (await request.get("/api/snapshot")).json()) as {
    sessions: unknown[];
    tasks: unknown[];
  };
  expect(after.sessions.length).toBe(before.sessions.length);
  expect(after.tasks.length).toBe(before.tasks.length);

  // Reopening the detail starts closed again.
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  await openTask(page, task.id);
  await expect(page.getByRole("dialog", { name: "Token 与运行数据" })).toHaveCount(0);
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
    await page.goto("/");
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
      .getByRole("button", { name: "关闭 Token 与运行数据" })
      .click();
    await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  }

  const zero = await setup(request, "zero");
  await page.goto("/");
  await openTask(page, zero.task.id);
  const zeroMonitor = await openMonitor(page);
  await expectToken(zeroMonitor.locator(".task-monitor-task"), "150", "150");
  await expectToken(zeroMonitor.locator(".task-monitor-task"), "0", "0");
  await expect(zeroMonitor.locator(".task-monitor-task")).toContainText("0.0%");
  await expect(zeroMonitor.locator(".task-monitor-agent")).toContainText(
    "0.0%",
  );

  const partial = await setup(request, "partial");
  await page.goto("/");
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
  await page.goto("/");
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
  await page.goto("/");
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
    await request.get(`/api/tasks/${created.task.id}/monitor`)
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
  await page.goto("/");
  const detail = await openTask(page, task.id);
  const monitor = await openMonitor(page);
  await expect(monitor).toBeVisible();
  await expect(monitor.locator(".task-monitor-close")).toBeVisible();
  const heading = monitor.locator(".task-monitor-dialog-header");
  await expect(heading).toHaveCSS("height", "36px");
  await expect(heading).toHaveCSS("border-bottom-width", "0px");
  await expect(monitor.locator(".task-monitor-scroll > #task-monitor-description")).toBeVisible();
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
    await page.goto("/");
    const card = page.locator(`.task-card[data-task-id="${task.id}"]`);
    const detail = await openTask(page, task.id);
    const entry = detail.getByRole("button", { name: "Token 与运行数据" });
    const monitor = page.getByRole("dialog", { name: "Token 与运行数据" });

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
    await expect(card).toBeFocused();
  });
}

test("monitor is usable in English", async ({ page, request }) => {
  const { task } = await setup(request, "partial");
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto("/");
  await page.locator(`.task-card[data-task-id="${task.id}"]`).click();
  await page.getByRole("button", { name: "Token and runtime data" }).click();
  const monitor = page.getByRole("dialog", { name: "Token and runtime data" });
  await expect(monitor).toBeVisible();
  await expect(monitor.getByText("Recorded portion")).toBeVisible();
  await expect(monitor.getByText(/Recorded .* members/)).toBeVisible();
  await monitor.locator("summary").click();
  await expect(monitor.getByRole("heading", { name: "Context and execution" })).toBeVisible();
  await expect(monitor.getByRole("heading", { name: "Delivery", exact: true })).toBeVisible();
  await expect(monitor.getByText("Input (incl. cache)").first()).toBeVisible();
});
