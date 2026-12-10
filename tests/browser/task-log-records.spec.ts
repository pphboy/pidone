import { test, expect, type Locator, type Page } from "@playwright/test";

type MergedSetup = {
  task: { id: string };
  cardTask: { id: string };
  cardKey: string;
  cardText: string;
  legacyTask: { id: string };
  legacyKey: string;
  liveTask: { id: string };
  expected: {
    fragments: number;
    records: number;
    steps: number;
    messageKeys: string[];
    firstStepKey: string;
    errorStepKey: string;
    lastStepKey: string;
    finalKey: string;
    finalLength: number;
  };
};

async function openDetail(page: Page, id: string, name = "Task 详情") {
  await page.goto("/");
  await page.locator(`.task-card[data-task-id="${id}"]`).click();
  return page.getByRole("dialog", { name });
}

async function openTeam(page: Page, id: string, tab = "团队", detailName = "Task 详情") {
  const detail = await openDetail(page, id, detailName);
  await expect(detail).toBeVisible();
  await detail.getByRole("tab", { name: tab, exact: true }).click();
  return detail;
}

// The log's accessible name is translated; the stable surface is the log
// stream inside the execution-log section.
function teamLog(detail: Locator) {
  return detail.locator(".logs-section .log-stream");
}

async function scrollTail(logs: Locator) {
  await logs.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
}

test("merged logs show one record per body with note, result and oversized details", async ({
  page,
  request,
}) => {
  const setup = (await (
    await request.post("/__test/live/merged")
  ).json()) as MergedSetup;
  expect(setup.expected.fragments).toBe(198);
  try {
    const detail = await openTeam(page, setup.task.id);
    const logs = teamLog(detail);

    // The card and the team list read the same merged records: the newest
    // public body is one record, not 198 fragment rows.
    await expect(
      logs.locator(`.log-entry[data-key="${setup.expected.lastStepKey}"]`),
    ).toBeVisible();
    await expect(
      logs.locator(`.log-entry[data-key="${setup.expected.messageKeys[0]}"]`),
    ).toHaveCount(0);
    const rows = await logs.locator(".log-entry").count();
    expect(rows).toBeLessThanOrEqual(setup.expected.records);

    const lastStep = logs.locator(
      `.log-entry[data-key="${setup.expected.lastStepKey}"]`,
    );
    await expect(lastStep).toContainText("执行 npm test -- step-8");
    await expect(lastStep.locator(".log-status")).toContainText("完成");
    await expect(lastStep.locator(".log-note-label")).toHaveText("说明");
    const noteText = lastStep.locator(".log-note-text");
    await expect(noteText).toContainText("8:0");
    expect(
      await noteText.evaluate((node) => getComputedStyle(node).webkitLineClamp),
    ).toBe("2");

    // The reader carries the full note and command/result, and reports the
    // total by merged record count.
    await lastStep.locator(".task-team-log-open").click();
    const reader = detail.getByRole("region", { name: "日志详情" });
    await expect(reader).toBeVisible();
    await expect(reader.locator(".task-team-reader-note")).toContainText("8:21");
    await expect(reader.locator(".log-command")).toContainText(
      "执行 npm test -- step-8",
    );
    await expect(reader.locator(".task-team-reader-status")).toContainText(
      "完成",
    );
    await expect(reader.locator(".task-team-reader-sequence span")).toHaveText(
      `9 / ${setup.expected.records}`,
    );
    await reader.getByRole("button", { name: "返回团队日志" }).click();

    // The abnormal body keeps its character count, collapses by default, and
    // opens the tail of the original text.
    await scrollTail(logs);
    const oversized = logs.locator(
      `.log-entry[data-key="${setup.expected.finalKey}"]`,
    );
    await expect(oversized).toBeVisible();
    await expect(oversized.locator(".log-tag")).toHaveText("公开消息");
    await expect(oversized.locator(".log-oversized")).toContainText(
      "模型输出异常长",
    );
    await expect(oversized.locator(".log-oversized")).toContainText(
      setup.expected.finalLength.toLocaleString("zh-CN"),
    );
    await expect(oversized.locator(".log-output")).toHaveCount(0);
    // The team list opens the same merged record in its reader; the reader is
    // the full-text surface there, while the task-page log has inline expand.
    await oversized.locator(".task-team-log-open").click();
    const finalReader = detail.getByRole("region", { name: "日志详情" });
    await expect(finalReader.locator(".task-team-reader-body")).toContainText(
      "OVERSIZED-END",
    );
    await expect(finalReader.locator(".task-team-reader-warning")).toContainText(
      "模型输出异常长",
    );
    await finalReader.getByRole("button", { name: "返回团队日志" }).click();

    // Tool end results and error rows remain visible after start/end merge.
    const errorStep = logs.locator(
      `.log-entry[data-key="${setup.expected.errorStepKey}"]`,
    );
    await logs.evaluate((node) => {
      node.scrollTop = (node.scrollHeight - node.clientHeight) * 0.55;
    });
    await expect(errorStep).toHaveClass(/log-error/);
    await expect(errorStep.locator(".log-tag")).toHaveText("ERR");
    await expect(errorStep.locator(".log-status")).toContainText("失败");

    // The task-page log uses the same records, counts them, and expands a note
    // inline without duplicating the body.
    await detail.getByRole("button", { name: "运行详情" }).click();
    const monitor = page.getByRole("dialog", { name: "运行详情" });
    await monitor.getByRole("tab", { name: "执行与交付" }).click();
    const monitorLogs = monitor.locator(".logs-section .log-stream");
    await expect(
      monitor.locator(".logs-section > .section-toggle span"),
    ).toHaveText(String(setup.expected.records));
    await scrollTail(monitorLogs);
    const monitorStep = monitorLogs.locator(
      `.log-entry[data-key="${setup.expected.lastStepKey}"]`,
    );
    const expand = monitorStep.locator(".log-note .log-expand");
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expand.click();
    await expect(expand).toHaveAttribute("aria-expanded", "true");
    await expect(monitorStep.locator(".log-note-text")).toHaveClass(
      /is-expanded/,
    );
    await expect(
      monitorStep.getByRole("button", { name: /收起说明/ }),
    ).toBeVisible();

    // The independent task-page log expands the abnormal body in place.
    await scrollTail(monitorLogs);
    const monitorFinal = monitorLogs.locator(
      `.log-entry[data-key="${setup.expected.finalKey}"]`,
    );
    const finalExpand = monitorFinal.locator(".log-expand");
    await finalExpand.scrollIntoViewIfNeeded();
    await finalExpand.click();
    await expect(monitorFinal.locator(".log-output")).toContainText(
      "OVERSIZED-END",
    );
    await expect(monitorFinal.locator(".log-truncated")).toBeVisible();

    // A 360px viewport keeps the merged rows and reader inside the pane.
    await page.setViewportSize({ width: 360, height: 720 });
    await monitor.getByRole("button", { name: "关闭运行详情" }).click();
    await expect(logs).toBeVisible();
    expect(
      await logs.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    await scrollTail(logs);
    await lastStep.locator(".task-team-log-open").click();
    await expect(reader).toBeVisible();
    expect(
      await reader.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
  } finally {
    await request.post("/__test/live/merged/cleanup");
  }
});

test("cards keep one line and never call a narration a public message", async ({
  page,
  request,
}) => {
  const setup = (await (
    await request.post("/__test/live/merged")
  ).json()) as MergedSetup;
  try {
    await page.goto("/");
    const card = page
      .locator(`.task-card[data-task-id="${setup.task.id}"]`)
      .locator("[data-testid=card-log]");
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("data-form", "message");
    await expect(card).toHaveAttribute("data-settled", "public");
    await expect(card).toHaveAttribute(
      "data-preview-key",
      setup.expected.finalKey,
    );
    const cardBox = await card.boundingBox();
    expect(cardBox!.height).toBeLessThanOrEqual(22);

    const narration = page
      .locator(`.task-card[data-task-id="${setup.cardTask.id}"]`)
      .locator("[data-testid=card-log]");
    await expect(narration).toHaveAttribute("data-form", "narration");
    await expect(narration).toHaveAttribute("data-settled", "narration");
    await expect(narration).toHaveAttribute("data-preview-key", setup.cardKey);
    await expect(narration).toHaveAttribute("title", /说明/);
    await expect(narration).not.toHaveAttribute("title", /公开消息/);
    const narrationBox = await narration.boundingBox();
    expect(narrationBox!.height).toBeLessThanOrEqual(22);
    const key = await narration.getAttribute("data-preview-key");
    await page.waitForTimeout(700);
    await expect(narration).toHaveAttribute("data-preview-key", key!);
    await expect(narration).not.toHaveClass(/entering/);

    const legacy = page
      .locator(`.task-card[data-task-id="${setup.legacyTask.id}"]`)
      .locator("[data-testid=card-log]");
    await expect(legacy).toHaveAttribute("data-form", "message");
    await expect(legacy).not.toHaveAttribute("data-settled", /.+/);
    await expect(legacy).toHaveAttribute("title", /公开消息/);
  } finally {
    await request.post("/__test/live/merged/cleanup");
  }
});

test("English labels cover narration, public bodies and abnormal output at 360px", async ({
  page,
  request,
}) => {
  const setup = (await (
    await request.post("/__test/live/merged")
  ).json()) as MergedSetup;
  try {
    await page.addInitScript(() => {
      localStorage.setItem("pidone.language", "en");
    });
    await page.setViewportSize({ width: 360, height: 720 });
    const detail = await openTeam(page, setup.task.id, "Team", "Task details");
    const logs = teamLog(detail);
    await scrollTail(logs);
    const lastStep = logs.locator(
      `.log-entry[data-key="${setup.expected.lastStepKey}"]`,
    );
    await expect(lastStep.locator(".log-note-label")).toHaveText("Note");
    const oversized = logs.locator(
      `.log-entry[data-key="${setup.expected.finalKey}"]`,
    );
    await expect(oversized.locator(".log-tag")).toHaveText("Public message");
    await expect(oversized.locator(".log-oversized")).toContainText(
      "Unusually long model output",
    );
    await expect(oversized.locator(".log-oversized")).toContainText(
      setup.expected.finalLength.toLocaleString("en-US"),
    );
    expect(
      await logs.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);

    await lastStep.locator(".task-team-log-open").click();
    const reader = detail.getByRole("region", { name: "Log details" });
    await expect(reader).toBeVisible();
    await expect(reader.locator(".task-team-reader-note h3")).toContainText(
      "Note",
    );
    expect(
      await reader.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);

    await reader.getByRole("button", { name: "Back to team log" }).click();
    await page.getByRole("button", { name: "Close details" }).click();
    const narration = page
      .locator(`.task-card[data-task-id="${setup.cardTask.id}"]`)
      .locator("[data-testid=card-log]");
    await expect(narration).toHaveAttribute("title", /Note/);
    await expect(narration).not.toHaveAttribute("title", /Public message/);
  } finally {
    await request.post("/__test/live/merged/cleanup");
  }
});

test("a streaming body settles in place without a second record", async ({
  page,
  request,
}) => {
  const setup = (await (
    await request.post("/__test/live/merged")
  ).json()) as MergedSetup;
  const emit = (data: {
    kind?: string;
    summary: string;
    data: Record<string, unknown>;
  }) =>
    request.post(`/__test/live/merged/${setup.liveTask.id}/event`, {
      data,
    });
  try {
    const detail = await openTeam(page, setup.liveTask.id);
    const logs = teamLog(detail);
    await expect(detail.getByText("暂无执行记录")).toBeVisible();

    await emit({
      summary: "公开消息",
      data: {
        activityId: "live-body",
        phase: "update",
        logOnly: true,
        output: "first ",
        messageStreaming: true,
      },
    });
    const row = logs.locator('.log-entry[data-key="live-body"]');
    await expect(row).toHaveAttribute("data-pending", "true");
    await expect(row.locator(".log-tag")).toHaveText("输出中");
    await expect(row.locator(".log-output")).toContainText("first");

    await emit({
      summary: "公开消息",
      data: {
        activityId: "live-body",
        phase: "update",
        logOnly: true,
        output: "second",
        messageStreaming: true,
      },
    });
    await expect(row.locator(".log-output")).toContainText("first second");
    await expect(logs.locator(".log-entry")).toHaveCount(1);

    await emit({
      summary: "消息落定",
      data: {
        activityId: "live-body",
        phase: "settled",
        messageSettled: "public",
        textLength: "first second".length,
        oversized: false,
        hideFromLog: true,
        logOnly: true,
      },
    });
    await expect(row).toHaveAttribute("data-settled", "public");
    await expect(row).not.toHaveAttribute("data-pending", "true");
    await expect(row.locator(".log-tag")).toHaveText("公开消息");
    await expect(logs.locator(".log-entry")).toHaveCount(1);

    await emit({
      summary: "公开消息",
      data: {
        activityId: "live-note",
        phase: "update",
        logOnly: true,
        output: "I will inspect.",
        messageStreaming: true,
      },
    });
    await emit({
      summary: "消息落定",
      data: {
        activityId: "live-note",
        phase: "settled",
        messageSettled: "narration",
        textLength: "I will inspect.".length,
        oversized: false,
        hideFromLog: true,
        logOnly: true,
      },
    });
    const noteRow = logs.locator('.log-entry[data-key="live-note"]');
    await expect(noteRow).toHaveAttribute("data-form", "narration");
    await expect(noteRow.locator(".log-tag")).toHaveText("说明");

    await emit({
      kind: "tool",
      summary: "执行检查",
      data: {
        activityId: "live-tool",
        toolName: "bash",
        phase: "start",
      },
    });
    await expect(
      logs.locator('.log-entry[data-key="live-note"]'),
    ).toHaveCount(0);
    const step = logs.locator('.log-entry[data-key="live-tool"]');
    await expect(step).toHaveAttribute("data-form", "step");
    await expect(step.locator(".log-note-text")).toContainText(
      "I will inspect.",
    );
    await expect(logs.locator(".log-entry")).toHaveCount(2);
  } finally {
    await request.post("/__test/live/merged/cleanup");
  }
});
