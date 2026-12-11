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
  await page.goto("/projects/P-000000000001");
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

async function expectReaderWidthBound(reader: Locator) {
  const metrics = await reader.evaluate((element) => {
    const scroll = element.querySelector<HTMLElement>(".task-team-reader-scroll")!;
    const doc = element.querySelector<HTMLElement>(".task-team-reader-document")!;
    const bounds = scroll.getBoundingClientRect();
    const overflow = [...doc.querySelectorAll<HTMLElement>("*")]
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.right > bounds.right + 1 || rect.left < bounds.left - 1;
      })
      .map((node) => `${node.tagName}.${String(node.className)}`);
    return {
      scroll: [scroll.scrollWidth, scroll.clientWidth] as const,
      document: [doc.scrollWidth, doc.clientWidth] as const,
      viewport: [document.documentElement.scrollWidth, innerWidth] as const,
      overflow,
    };
  });
  expect(metrics.scroll[0]).toBeLessThanOrEqual(metrics.scroll[1] + 1);
  expect(metrics.document[0]).toBeLessThanOrEqual(metrics.document[1] + 1);
  expect(metrics.viewport[0]).toBeLessThanOrEqual(metrics.viewport[1] + 1);
  expect(metrics.overflow).toEqual([]);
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

test("reader titles separate event names from the exact public command and keep content boundaries", async ({
  page,
  request,
}) => {
  const setup = (await (
    await request.post("/__test/live/merged")
  ).json()) as MergedSetup;
  const longCommand = `$ cd /home/p/Project/pi-work/.pidone/worktrees/T-very-long-${"a".repeat(140)} && grep -rn 'disabled' apps/ui-shared/controls.css apps/ui-shared/form-controls.css | head -30; echo ${"z".repeat(220)}`;
  const testSummary = "执行受控测试";
  const readSummary = "查看 src/index.ts";
  const inheritedToolSummary = "整理交接说明并核对记录";
  await request.post(`/__test/live/merged/${setup.task.id}/event`, { data: {
    kind: "tool",
    summary: longCommand,
    data: { activityId: "long-command", toolName: "bash", phase: "start", output: "first line\nsecond line" },
  } });
  await request.post(`/__test/live/merged/${setup.task.id}/event`, { data: {
    kind: "test",
    summary: testSummary,
    data: { activityId: "test-step", toolName: "bash", phase: "start", output: "test output" },
  } });
  await request.post(`/__test/live/merged/${setup.task.id}/event`, { data: {
    kind: "tool",
    summary: readSummary,
    data: { activityId: "read-step", toolName: "read", phase: "start" },
  } });
  await request.post(`/__test/live/merged/${setup.task.id}/event`, { data: {
    kind: "agent",
    summary: "准备材料",
    data: { activityId: "no-command", phase: "start" },
  } });
  await request.post(`/__test/live/merged/${setup.task.id}/event`, { data: {
    kind: "tool",
    summary: inheritedToolSummary,
    data: { activityId: "inherited-tool", toolName: "constructor", phase: "start" },
  } });
  try {
    const detail = await openTeam(page, setup.task.id);
    const logs = teamLog(detail);
    const reader = detail.getByRole("region", { name: "日志详情" });
    const title = reader.locator(".task-team-reader-document > header h2");
    const open = async (key: string) => {
      const row = logs.locator(`.log-entry[data-key="${key}"]`);
      await row.scrollIntoViewIfNeeded();
      await expect(row).toBeVisible();
      await row.locator(".task-team-log-open").click();
      await expect(reader).toBeVisible();
    };
    const back = async () => {
      await reader.getByRole("button", { name: "返回团队日志" }).click();
      await expect(reader).toHaveCount(0);
    };

    await open("long-command");
    await expect(title).toHaveText("执行命令");
    expect(await reader.locator(".log-command").evaluate((node) => node.textContent)).toBe(longCommand);
    expect(await reader.evaluate((node, command) => (node as HTMLElement).innerText.split(command).length - 1, longCommand)).toBe(1);
    await expect(reader.locator(".task-team-reader-meta")).toContainText("fixture/merged");
    await back();

    await open("test-step");
    await expect(title).toHaveText("运行测试");
    await expect(reader.locator(".log-command")).toHaveText(testSummary);
    await expect(reader.locator(".log-full-output")).toContainText("test output");
    await back();

    await open("read-step");
    await expect(title).toHaveText("读取文件");
    await expect(reader.locator(".log-command")).toHaveText(readSummary);
    await back();

    const noCommandRow = logs.locator('.log-entry[data-key="no-command"]');
    await expect(noCommandRow.locator(".log-text")).toHaveText("准备材料");
    await open("no-command");
    await expect(title).toHaveText("准备材料");
    await expect(reader.locator(".log-command")).toHaveCount(0);
    await expect(reader.locator(".task-team-reader-section")).toHaveCount(0);
    await back();

    const inheritedRow = logs.locator('.log-entry[data-key="inherited-tool"]');
    await expect(inheritedRow.locator(".log-text")).toHaveText(inheritedToolSummary);
    await open("inherited-tool");
    await expect(title).toHaveText("工具调用");
    await expect(reader.locator(".log-command")).toHaveText(inheritedToolSummary);
    await back();

    await open(setup.expected.lastStepKey);
    await expect(title).toHaveText("执行命令");
    await expect(reader.locator(".task-team-reader-event .log-tag")).toHaveText("CMD");
    await expect(reader.locator(".task-team-reader-status")).toContainText("完成");
    await expect(reader.locator(".task-team-reader-note h3")).toContainText("说明");
    await expect(reader.locator(".task-team-reader-note")).toContainText("8:21");
    await expect(reader.locator(".task-team-reader-section").filter({ hasText: "完整输出" }).locator("pre")).toContainText("step-8 的输出");
    const stepSummary = "执行 npm test -- step-8";
    expect(await reader.locator(".log-command").evaluate((node) => node.textContent)).toBe(stepSummary);
    expect(await reader.evaluate((node, command) => (node as HTMLElement).innerText.split(command).length - 1, stepSummary)).toBe(1);
    await expect(reader.locator(".task-team-reader-event strong")).toHaveText("Merged Lead");
    await expect(reader.locator(".task-team-reader-meta")).toContainText("taskLead");
    await expect(reader.locator(".task-team-reader-meta")).toContainText("fixture/merged");
    await expect(reader.locator(".task-team-reader-meta")).toContainText(`${setup.task.id}-L-0`);
    await back();

    await open(setup.expected.finalKey);
    await expect(title).toHaveText("公开消息");
    await expect(reader.locator(".task-team-reader-body h3")).toContainText("公开消息");
    await expect(reader.locator(".task-team-reader-warning")).toContainText("模型输出异常长");
    await expect(reader.locator(".task-team-reader-warning")).toContainText(setup.expected.finalLength.toLocaleString("zh-CN"));
    await expect(reader.locator(".log-truncated")).toContainText("正文过长，仅显示最近 16,000 字");
    const body = reader.locator(".task-team-reader-body .log-full-output");
    expect((await body.textContent())?.length).toBe(16_000);
    expect(await body.textContent()).not.toContain("异常长正文开始");
    expect(await body.textContent()).toContain("OVERSIZED-END");
    await expect(reader.locator(".log-command")).toHaveCount(0);
    await back();
  } finally {
    await request.post("/__test/live/merged/cleanup");
  }
});

test("long command, identity and body wrap inside the real reader scroller at desktop and 360px", async ({
  page,
  request,
}) => {
  const setup = (await (
    await request.post("/__test/live/merged")
  ).json()) as MergedSetup;
  const longCommand = `$ cd /home/p/Project/pi-work/.pidone/worktrees/T-very-long-${"a".repeat(150)} && grep -rn 'disabled' apps/ui-shared/controls.css | head -30; echo ${"z".repeat(240)}`;
  const longId = `${setup.task.id}-W-${"b".repeat(260)}`;
  await request.post(`/__test/live/merged/${setup.task.id}/event`, { data: {
    kind: "tool",
    summary: longCommand,
    data: { activityId: "long-command", toolName: "bash", phase: "start", output: "first line\nsecond line" },
  } });
  await request.post(`/__test/live/${setup.task.id}/identity`, { data: {
    id: longId,
    name: "长 ID 成员",
    role: "worker",
    status: "running",
    createdAt: "2026-01-01T00:00:00Z",
    thinkingLevel: "high",
  } });
  await request.post(`/__test/live/${setup.task.id}/logs`, { data: { count: 1, label: "LONG-ID-RECORD", actorIndex: 0 } });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const detail = await openTeam(page, setup.task.id);
    const logs = teamLog(detail);
    const reader = detail.getByRole("region", { name: "日志详情" });
    const title = reader.locator(".task-team-reader-document > header h2");
    const next = reader.getByRole("button", { name: "下一条日志" });
    const previous = reader.getByRole("button", { name: "上一条日志" });
    const open = async (key: string) => {
      const row = logs.locator(`.log-entry[data-key="${key}"]`);
      await row.scrollIntoViewIfNeeded();
      await row.locator(".task-team-log-open").click();
      await expect(reader).toBeVisible();
    };
    const measure = async (expectedTitle: string) => {
      await expect(title).toHaveText(expectedTitle);
      await page.evaluate(async () => { await document.fonts.ready; });
      await expectReaderWidthBound(reader);
    };

    await open(setup.expected.finalKey);
    await measure("公开消息");
    await next.click();
    await measure("执行命令");
    expect(await reader.locator(".log-command").evaluate((node) => node.textContent)).toBe(longCommand);
    expect(await reader.evaluate((node, command) => (node as HTMLElement).innerText.split(command).length - 1, longCommand)).toBe(1);
    await next.click();
    await measure("长 ID 成员 · running");
    await next.click();
    await measure("工具调用");
    await expect(reader.locator(".task-team-reader-meta code")).toHaveText(longId);

    await page.setViewportSize({ width: 360, height: 720 });
    await expect(detail.getByRole("log", { name: "Task 执行日志" })).toBeHidden();
    await measure("工具调用");
    await expect(reader.locator(".task-team-reader-meta code")).toHaveText(longId);
    await previous.click();
    await measure("长 ID 成员 · running");
    await previous.click();
    await measure("执行命令");
    await previous.click();
    await measure("公开消息");
    await expect(reader.locator(".task-team-reader-warning")).toContainText("模型输出异常长");
    await expect(reader.locator(".log-truncated")).toBeVisible();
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
    await page.goto("/projects/P-000000000001");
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
  await request.post(`/__test/live/merged/${setup.task.id}/event`, { data: {
    kind: "test",
    summary: "执行受控测试",
    data: { activityId: "english-test", toolName: "bash", phase: "start" },
  } });
  await request.post(`/__test/live/merged/${setup.task.id}/event`, { data: {
    kind: "tool",
    summary: "查看 src/index.ts",
    data: { activityId: "english-read", toolName: "read", phase: "start" },
  } });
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
    await expect(reader.locator(".task-team-reader-document > header h2")).toHaveText("Run command");
    await expect(reader.locator(".log-command")).toHaveText("执行 npm test -- step-8");
    await expect(reader.locator(".task-team-reader-note h3")).toContainText(
      "Note",
    );
    await expectReaderWidthBound(reader);

    await reader.getByRole("button", { name: "Back to team log" }).click();
    await expect(reader).toHaveCount(0);
    await scrollTail(logs);
    await oversized.locator(".task-team-log-open").click();
    const finalReader = detail.getByRole("region", { name: "Log details" });
    await expect(finalReader.locator(".task-team-reader-document > header h2")).toHaveText("Public message");
    await expect(finalReader.locator(".task-team-reader-warning")).toContainText(
      "Unusually long model output",
    );
    await expect(finalReader.locator(".log-truncated")).toContainText(
      "The text is long; showing the last 16,000 characters",
    );
    await expectReaderWidthBound(finalReader);
    await finalReader.getByRole("button", { name: "Back to team log" }).click();

    await scrollTail(logs);
    const testRow = logs.locator('.log-entry[data-key="english-test"]');
    await testRow.locator(".task-team-log-open").click();
    const testReader = detail.getByRole("region", { name: "Log details" });
    await expect(testReader.locator(".task-team-reader-document > header h2")).toHaveText("Run tests");
    await testReader.getByRole("button", { name: "Back to team log" }).click();

    await scrollTail(logs);
    const readRow = logs.locator('.log-entry[data-key="english-read"]');
    await readRow.locator(".task-team-log-open").click();
    const readReader = detail.getByRole("region", { name: "Log details" });
    await expect(readReader.locator(".task-team-reader-document > header h2")).toHaveText("Read file");
    await readReader.getByRole("button", { name: "Back to team log" }).click();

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
