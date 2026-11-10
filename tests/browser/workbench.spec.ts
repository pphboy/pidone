import { test, expect } from "@playwright/test";
import type { Snapshot, TaskView } from "../../src/shared/contracts.js";
test("workbench routes real commands, stops the right unit and shows origin-scoped delivery", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "让任务向前推进。" }),
  ).toBeVisible();
  expect(
    ((await (await request.get("/api/snapshot")).json()) as Snapshot).tasks,
  ).toHaveLength(0);
  await page.getByRole("textbox", { name: "输入消息" }).fill("工作台验收任务");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await page.locator('button[aria-label="确认目标并执行"]:enabled').click();
  await expect
    .poll(
      async () =>
        ((await (await request.get("/api/snapshot")).json()) as Snapshot)
          .tasks[0]?.status,
    )
    .toBe("running");
  const snapshot = (await (
      await request.get("/api/snapshot")
    ).json()) as Snapshot,
    task = snapshot.tasks[0]!,
    a = task.originMainSessionId;
  await expect
    .poll(
      async () =>
        (
          (await (
            await request.get(`/api/tasks/${task.id}`)
          ).json()) as TaskView
        ).executions.filter((e) => e.role === "worker").length,
    )
    .toBe(1);
  await page.getByRole("textbox", { name: "输入消息" }).fill("慢速回复");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "停止生成", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  expect(
    ((await (await request.get("/api/snapshot")).json()) as Snapshot).tasks[0]
      ?.status,
  ).toBe("running");
  await page.getByRole("textbox", { name: "输入消息" }).fill("A 未发送的草稿");
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  const b = (
    (await (await request.get("/api/snapshot")).json()) as Snapshot
  ).sessions.find((s) => s.target === "main" && s.id !== a)!;
  await page.getByRole("textbox", { name: "输入消息" }).fill("只讨论B");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByText("这是 B 的独立讨论。")).toBeVisible();
  await page
    .getByRole("button", { name: "查看任务 工作台验收任务", exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: "Task 详情" })).toBeVisible();
  await page.locator("summary").filter({ hasText: "Worker Team" }).click();
  await expect(
    page.locator(".worker-list").getByText("Fixture Coder", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "与 TaskLead 对话" }).click();
  await expect(
    page.getByRole("button", { name: "暂停任务", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "暂停任务", exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          (await (
            await request.get(`/api/tasks/${task.id}`)
          ).json()) as TaskView
        ).status,
    )
    .toBe("paused");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveValue(
    "A 未发送的草稿",
  );
  await expect(page.getByText(/Task 已暂停，原因是用户请求/)).toBeVisible();
  const paused = (await (
    await request.get(`/api/tasks/${task.id}`)
  ).json()) as TaskView;
  expect(
    paused.executions
      .filter((e) => e.role === "worker")
      .every((e) => e.status === "paused"),
  ).toBe(true);
  await page.locator(`button[data-session-id="${b.id}"]`).click();
  await request.post(`/api/sessions/${a}/messages`, {
    data: { content: "fixture:deliver" },
  });
  await expect
    .poll(
      async () =>
        (
          (await (
            await request.get(`/api/tasks/${task.id}`)
          ).json()) as TaskView
        ).status,
    )
    .toBe("completed");
  await expect(
    page.getByRole("link", { name: "打开运行中的应用" }),
  ).toHaveCount(0);
  await page.locator(`button[data-session-id="${a}"]`).click();
  await expect(
    page.getByRole("link", { name: "打开运行中的应用" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "任务演进" })).toBeVisible();
  await expect(page.locator(".tree-task")).toHaveCount(1);
  expect(errors).toEqual([]);
});

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 1280, height: 720 },
]) {
  test(`live logs follow actual updates and home workers refresh at ${viewport.width}x${viewport.height}`, async ({
    page,
    request,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    const { task, other } = await (
      await request.post("/__test/live/setup")
    ).json();
    let navigations = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) navigations++;
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/");
    const card = page.locator(`[data-task-id="${task.id}"]`),
      otherCard = page.locator(`[data-task-id="${other.id}"]`);
    await expect(card.getByText("等待团队就绪")).toBeVisible();
    await expect(card.getByTestId("card-log")).toContainText("未知执行者");
    await expect(otherCard.getByTestId("card-log")).toHaveText("暂无执行输出");
    expect(await page.getByRole("dialog", { name: "Task 详情" }).count()).toBe(
      0,
    );
    await request.post(`/__test/live/${task.id}/members`, {
      data: { count: 5 },
    });
    await expect(card.locator(".avatar-stack > span")).toHaveCount(4);
    await expect(card.getByText("+2", { exact: true })).toBeVisible();
    await expect(
      card.locator('[title="Developer 1 · fixture/model · Thinking: high"]'),
    ).toBeVisible();
    await expect(otherCard.getByText("等待团队就绪")).toBeVisible();
    await expect(card.locator('[title="Developer 2 · fixture/model · Thinking: off"]')).toBeVisible();
    await expect(card.locator('[title="Developer 3 · fixture/model · Thinking: 未记录"]')).toBeVisible();
    await request.post(`/__test/live/${task.id}/members`, {
      data: { count: 5, update: true },
    });
    await expect(
      card.locator('[title="Updated Developer · fixture/updated · Thinking: high"]'),
    ).toBeVisible();
    await expect(card.getByText("+2", { exact: true })).toBeVisible();

    // The home card follows the newest public event without opening details.
    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 45, label: "initial-log" },
    });
    const initial = (await (
      await request.get(`/api/tasks/${task.id}`)
    ).json()) as TaskView;
    const initialSeq = initial.events.at(-1)!.seq;
    await expect(card.getByTestId("card-log")).toHaveAttribute(
      "data-preview-key",
      `seq-${initialSeq}`,
    );
    await expect(card.locator(".card-log b")).toHaveText("Updated Developer");
    await expect(card.locator(".card-log-text")).toHaveText("实际输出示例");
    const still = await card.locator(".card-log-text").innerText();
    await page.waitForTimeout(600);
    await expect(card.locator(".card-log-text")).toHaveText(still);
    await expect(card.getByTestId("card-log")).not.toHaveClass(/entering/);
    await request.post(`/__test/live/${task.id}/action`, {
      data: { role: "worker", actorIndex: 1, label: "switch-log" },
    });
    await expect(card.locator(".card-log b")).toHaveText("Developer 2");
    await expect(card.locator(".card-log-text")).toContainText("switch-log");
    await request.post(`/__test/live/${task.id}/action`, {
      data: { role: "taskLead", label: "lead-action" },
    });
    await expect(card.locator(".card-log b")).toHaveText("Fixture Lead");
    await expect(card.locator(".card-log-text")).toContainText("lead-action");

    await card.click();
    const logs = page.getByRole("log", { name: "Task 执行日志" });
    await expect(logs).toBeVisible();
    await expect(logs.locator(".log-actor").filter({ hasText: /^未知执行者$/ })).toHaveCount(1);
    await expect(logs.locator(".log-actor").filter({ hasText: /^Runtime$/ })).toHaveCount(1);
    const workerEntry = logs
      .locator(".log-entry")
      .filter({ hasText: "initial-log-44" })
      .last();
    await expect(workerEntry.locator(".log-actor")).toHaveText(
      "Updated Developer",
    );
    await expect(workerEntry.locator(".pixel-avatar")).toHaveCount(1);
    await expect(workerEntry.locator(".log-text")).toHaveText("initial-log-44");
    await expect(
      logs
        .locator(".log-entry")
        .filter({ hasText: "旧执行记录，没有执行者信息" })
        .last()
        .locator(".log-avatar-unknown"),
    ).toHaveCount(1);
    await expect(
      logs
        .locator(".log-entry")
        .filter({ hasText: "目标已确认，Task 已创建" })
        .last()
        .locator(".log-avatar-runtime"),
    ).toHaveCount(1);
    await expect(logs.locator("details.log-details[open]")).toHaveCount(0);
    const assertBottom = async () => {
      await expect
        .poll(() =>
          logs.evaluate(
            (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
          ),
        )
        .toBeLessThan(3);
      const box = await logs.boundingBox();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
      expect(box!.height).toBeGreaterThan(70);
    };
    await assertBottom();
    await page.locator("summary").filter({ hasText: "Worker Team" }).click();
    await assertBottom();
    await expect(
      page
        .locator(".worker-list")
        .getByText("Updated Developer", { exact: true }),
    ).toBeVisible();
    await expect(page.locator(".worker-row")).toHaveCount(5);
    for (const [index, level] of ["high", "off", "未记录", "low", "medium"].entries()) {
      const row = page.locator(".worker-row").nth(index);
      await row.scrollIntoViewIfNeeded();
      await expect(row.locator(".worker-thinking")).toHaveText(`Thinking: ${level}`);
      await expect(row.locator(".worker-thinking")).toBeVisible();
      expect(await row.locator(".worker-thinking").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    const longModel = page.locator(".worker-row").last().locator(".worker-model");
    await expect(longModel).toBeVisible();
    expect(await longModel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    const firstRow = page.locator(".worker-row").first();
    await expect(firstRow.locator(".worker-name")).toHaveText("Updated Developer");
    await expect(firstRow.locator(".worker-status")).toHaveText("已提交结果");
    await expect(
      firstRow.getByRole("button", { name: "复制 Worker ID" }),
    ).toBeVisible();
    const avatarBox = await firstRow.locator(".pixel-avatar").boundingBox();
    const infoBox = await firstRow.locator(".worker-info").boundingBox();
    const actionsBox = await firstRow.locator(".worker-actions").boundingBox();
    expect(avatarBox!.x + avatarBox!.width).toBeLessThanOrEqual(infoBox!.x);
    expect(infoBox!.x + infoBox!.width).toBeLessThanOrEqual(actionsBox!.x);
    const nameSize = await firstRow
      .locator(".worker-name")
      .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
    const modelSize = await firstRow
      .locator(".worker-model")
      .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
    expect(nameSize).toBeGreaterThan(modelSize);
    expect(
      await firstRow.evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    const workerList = await page
      .locator(".worker-list")
      .evaluate((element) => ({
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      }));
    expect(workerList.scrollHeight).toBeGreaterThan(workerList.clientHeight);
    await firstRow.locator(".worker-id").click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(`${task.id}-W-0`);
    await page.screenshot({
      path: testInfo.outputPath(`team-${viewport.width}.png`),
      fullPage: true,
    });
    await assertBottom();

    const withActions = (await (
      await request.get(`/api/tasks/${task.id}`)
    ).json()) as TaskView;
    const leadEvent = withActions.events.findLast((event) =>
      event.summary.includes("lead-action"),
    )!;
    const leadEntry = logs.locator(`[data-seq="${leadEvent.seq}"]`);
    const header = leadEntry.locator(".log-meta");
    expect(
      await header
        .locator(":scope > *")
        .evaluateAll((nodes) => nodes.map((el) => el.tagName)),
    ).toEqual(["SPAN", "STRONG", "SPAN", "TIME"]);
    await expect(header.locator("strong")).toHaveText("Fixture Lead");
    await expect(header.locator(".log-tag")).toHaveText("CMD");
    await expect(header.locator(".pixel-avatar")).toHaveCount(1);
    const leadDetails = leadEntry.locator("details.log-details");
    await expect(leadDetails).toHaveJSProperty("open", false);
    await leadDetails.locator("summary").click();
    await expect(leadDetails).toHaveJSProperty("open", true);

    await logs.evaluate((el) => {
      el.scrollTop = 0;
    });
    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 3, label: "latest-log" },
    });
    await expect(
      logs
        .locator(".log-entry")
        .filter({ hasText: "latest-log-2" })
        .last()
        .locator(".log-text"),
    ).toHaveText("latest-log-2");
    const latest = (await (
      await request.get(`/api/tasks/${task.id}`)
    ).json()) as TaskView;
    await expect(card.locator(".card-log b")).toHaveText("Updated Developer");
    await expect(card.getByTestId("card-log")).toHaveAttribute(
      "data-preview-key",
      `seq-${latest.events.at(-1)!.seq}`,
    );
    await expect(leadDetails).toHaveJSProperty("open", true);
    await expect(logs.locator("details.log-details[open]")).toHaveCount(1);
    await assertBottom();

    const before = await page.evaluate(() => window.scrollY);
    await request.post(`/__test/live/${task.id}/command`);
    await expect(card.locator(".card-log-text")).toHaveText("live-first");
    await expect(card.locator(".card-log b")).toHaveText("Updated Developer");
    await expect(
      logs.locator(".log-output").filter({ hasText: /^live-first\s*$/ }),
    ).toBeVisible();
    await expect(card.locator(".card-log-text")).toHaveText("live-second");
    await expect(
      logs.locator(".log-output").filter({ hasText: /^live-second\s*$/ }),
    ).toBeVisible();
    const running = (await (
      await request.get(`/api/tasks/${task.id}`)
    ).json()) as TaskView;
    const second = running.events.findLast((event) =>
      event.data.output?.includes("live-second"),
    )!;
    const commandActivity = second.data.activityId!;
    expect(
      running.events
        .filter((event) => event.data.activityId === commandActivity)
        .some((event) => event.data.phase === "end"),
    ).toBe(false);
    await expect(logs.locator("details.log-details[open]")).toHaveCount(1);
    const commandStart = running.events.find(
      (event) =>
        event.data.activityId === commandActivity &&
        event.data.phase === "start",
    )!;
    const commandDetails = logs
      .locator(`[data-seq="${commandStart.seq}"]`)
      .locator("details.log-details");
    await expect(commandDetails).toHaveJSProperty("open", false);
    await commandDetails.locator("summary").click();
    await expect(commandDetails).toHaveJSProperty("open", true);
    await expect(commandDetails.locator(".log-command")).toContainText("$ ");
    await expect(commandDetails.locator("small")).toContainText("worker");
    await expect(commandDetails.locator("small")).toContainText(second.actorId!);
    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 3, label: "open-details" },
    });
    await expect(commandDetails).toHaveJSProperty("open", true);
    await expect(leadDetails).toHaveJSProperty("open", true);
    await expect(logs.locator("details.log-details[open]")).toHaveCount(2);
    await assertBottom();

    await request.post(`/__test/live/${task.id}/release`);
    await expect(
      logs.locator(".log-text").filter({ hasText: /^命令退出 0$/ }),
    ).toBeVisible();
    await expect(card.locator(".card-log-text")).toHaveText("live-second");
    await page.waitForTimeout(500);
    await expect(card.locator(".card-log-text")).toHaveText("live-second");
    const finished = (await (
      await request.get(`/api/tasks/${task.id}`)
    ).json()) as TaskView;
    const endEvent = finished.events.find(
      (event) =>
        event.data.activityId === commandActivity &&
        event.data.phase === "end",
    )!;
    const endEntry = logs.locator(`[data-seq="${endEvent.seq}"]`);
    await expect(endEntry.locator("details.log-details")).toHaveJSProperty(
      "open",
      false,
    );
    await endEntry.locator("details.log-details summary").click();
    await expect(endEntry.locator(".log-full-output")).toContainText(
      "live-first",
    );
    await expect(endEntry.locator(".log-full-output")).toContainText(
      "live-second",
    );
    await assertBottom();
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    await page.getByRole("button", { name: /执行日志/ }).click();
    await expect(logs).toHaveCount(0);
    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 2, label: "while-folded" },
    });
    await page.getByRole("button", { name: /执行日志/ }).click();
    await expect(
      logs.locator(".log-text").filter({ hasText: /^while-folded-1$/ }),
    ).toBeVisible();
    await assertBottom();
    // A paused Task keeps the last real preview and does not start rotating.
    const pausedPreviewText = await card.locator(".card-log-text").innerText();
    const pausedPreviewKey = await card
      .getByTestId("card-log")
      .getAttribute("data-preview-key");
    await request.post(`/api/tasks/${task.id}/pause`, { data: {} });
    await expect
      .poll(
        async () =>
          (
            (await (
              await request.get(`/api/tasks/${task.id}`)
            ).json()) as TaskView
          ).status,
      )
      .toBe("paused");
    await expect(card.locator(".card-log-text")).toHaveText(
      pausedPreviewText,
    );
    await expect(card.getByTestId("card-log")).toHaveAttribute(
      "data-preview-key",
      pausedPreviewKey!,
    );
    await page.waitForTimeout(600);
    await expect(card.locator(".card-log-text")).toHaveText(
      pausedPreviewText,
    );
    await expect(card.getByTestId("card-log")).not.toHaveClass(/entering/);
    await page.getByRole("button", { name: "关闭详情", exact: true }).click();
    await otherCard.click();
    await expect(page.getByRole("log").getByText("latest-log-2")).toHaveCount(
      0,
    );
    expect(navigations).toBe(1);
    expect(errors).toEqual([]);
  });
}
