import { test, expect, type Page } from "@playwright/test";
import type { Message, Snapshot, TaskView } from "../../src/shared/contracts.js";

type AlertFixtureOptions = {
  permission: "default" | "granted" | "denied";
  soundFails: boolean;
};

async function installAlertFixture(
  page: Page,
  options: AlertFixtureOptions = { permission: "default", soundFails: false },
) {
  await page.addInitScript((settings: AlertFixtureOptions) => {
    type Note = {
      title: string;
      options?: { body?: string; silent?: boolean };
      onclick: (() => void) | null;
      close(): void;
    };
    const fixture = {
      permissionRequests: 0,
      notifications: [] as Note[],
      beeps: 0,
    };
    class FakeNotification {
      static permission: NotificationPermission = settings.permission;
      static requestPermission() {
        fixture.permissionRequests++;
        FakeNotification.permission = "granted";
        return Promise.resolve("granted" as NotificationPermission);
      }
      title: string;
      options?: { body?: string; silent?: boolean };
      onclick: (() => void) | null = null;
      constructor(title: string, options?: { body?: string; silent?: boolean }) {
        this.title = title;
        this.options = options;
        fixture.notifications.push(this);
      }
      close() {}
    }
    class FakeAudioContext {
      currentTime = 0;
      destination = {};
      resume() {
        return settings.soundFails
          ? Promise.reject(new Error("Sound blocked"))
          : Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
      createOscillator() {
        return {
          type: "sine",
          frequency: { setValueAtTime() {} },
          connect() {},
          start() {
            fixture.beeps++;
          },
          stop() {},
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
        };
      }
    }
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: FakeNotification,
    });
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: FakeAudioContext,
    });
    (window as unknown as { __alertFixture: typeof fixture }).__alertFixture =
      fixture;
  }, options);
}

async function readFixture(page: Page) {
  return page.evaluate(() => {
    type Note = {
      title: string;
      options?: { body?: string; silent?: boolean };
    };
    const fixture = (
      window as unknown as {
        __alertFixture: {
          permissionRequests: number;
          beeps: number;
          notifications: Note[];
        };
      }
    ).__alertFixture;
    return {
      permissionRequests: fixture.permissionRequests,
      beeps: fixture.beeps,
      notifications: fixture.notifications.map((note) => ({
        title: note.title,
        body: note.options?.body,
        silent: note.options?.silent,
      })),
    };
  });
}

test("alerts once for typed Main messages and returns to the source conversation", async ({
  page,
  request,
}) => {
  await installAlertFixture(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "开启提醒", exact: true }),
  ).toBeVisible();
  expect((await readFixture(page)).permissionRequests).toBe(0);
  const initial = (await (
    await request.get("/api/snapshot")
  ).json()) as Snapshot;
  const a = initial.sessions.find((session) => session.target === "main")!;
  const textbox = page.getByRole("textbox", { name: "输入消息" });
  await textbox.fill("A 草稿");
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(textbox).toHaveValue("");
  await textbox.fill("B 草稿");
  const current = (await (
    await request.get("/api/snapshot")
  ).json()) as Snapshot;
  const b = current.sessions.filter((session) => session.target === "main").at(-1)!;
  expect(b.id).not.toBe(a.id);
  await page.getByRole("button", { name: "开启提醒", exact: true }).click();
  await expect(page.getByText("通知已开启", { exact: true })).toBeVisible();
  await expect(page.getByText("声音可用", { exact: true })).toBeVisible();
  expect((await readFixture(page)).beeps).toBe(1);
  const normal = (await (
    await request.post(`/__test/messages/${a.id}`, {
      data: { type: "normal", content: "普通进展" },
    })
  ).json()) as Message;
  expect(normal.type).toBe("normal");
  await page.waitForTimeout(350);
  expect((await readFixture(page)).notifications).toHaveLength(0);
  expect((await readFixture(page)).beeps).toBe(1);
  const attention = (await (
    await request.post(`/__test/messages/${a.id}`, {
      data: { type: "attention", content: "需要处理的事项" },
    })
  ).json()) as Message;
  await expect.poll(async () => (await readFixture(page)).notifications.length).toBe(1);
  let fixture = await readFixture(page);
  expect(fixture.beeps).toBe(2);
  expect(fixture.notifications[0]?.title).toContain("需关注");
  expect(fixture.notifications[0]?.title).toContain(a.name);
  expect(fixture.notifications[0]?.body).toContain("需要处理的事项");
  expect(fixture.notifications[0]?.silent).toBe(true);
  await expect(textbox).toHaveValue("B 草稿");
  await expect(page.getByText("需要处理的事项")).toHaveCount(0);
  await expect(page.locator(".message-type")).toHaveCount(0);
  await request.post("/__test/messages/replay", {
    data: { messageId: attention.id },
  });
  await page.waitForTimeout(350);
  expect((await readFixture(page)).notifications).toHaveLength(1);
  expect((await readFixture(page)).beeps).toBe(2);
  await request.post("/__test/events/delivery", {
    data: { sessionId: a.id },
  });
  await page.waitForTimeout(300);
  expect((await readFixture(page)).notifications).toHaveLength(1);
  await request.post(`/__test/messages/${a.id}`, {
    data: { type: "completion", content: "交付已完成" },
  });
  await expect.poll(async () => (await readFixture(page)).notifications.length).toBe(2);
  fixture = await readFixture(page);
  expect(fixture.notifications[1]?.title).toContain("已完成");
  expect(fixture.beeps).toBe(3);
  await page.evaluate(() => {
    (
      window as unknown as {
        __alertFixture: {
          notifications: Array<{ onclick: (() => void) | null }>;
        };
      }
    ).__alertFixture.notifications[0]?.onclick?.();
  });
  await expect(textbox).toHaveValue("A 草稿");
  await expect(page.getByText("需要处理的事项")).toBeVisible();
  await expect(page.locator(".message-type.attention")).toHaveText("需关注");
  await expect(page.getByText("交付已完成")).toBeVisible();
  await expect(page.locator(".message-type.completion")).toHaveText("已完成");
  if (
    !(await page.locator(`button[data-session-id="${b.id}"]`).isVisible())
  )
    await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.locator(`button[data-session-id="${b.id}"]`).click();
  await expect(textbox).toHaveValue("B 草稿");
  await page.getByRole("button", { name: "关闭提醒", exact: true }).click();
  await expect(page.getByText("提醒已关闭", { exact: true })).toBeVisible();
  const quiet = await readFixture(page);
  await request.post(`/__test/messages/${a.id}`, {
    data: { type: "attention", content: "关闭后的提醒" },
  });
  await page.waitForTimeout(350);
  fixture = await readFixture(page);
  expect(fixture.notifications).toHaveLength(quiet.notifications.length);
  expect(fixture.beeps).toBe(quiet.beeps);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "开启提醒", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("提醒已关闭", { exact: true })).toBeVisible();
  expect((await readFixture(page)).permissionRequests).toBe(0);
  expect(errors).toEqual([]);
});

test("keeps sound working when notification permission is denied", async ({
  page,
  request,
}) => {
  await installAlertFixture(page, { permission: "denied", soundFails: false });
  await page.goto("/");
  const session = ((await (
    await request.get("/api/snapshot")
  ).json()) as Snapshot).sessions.find((row) => row.target === "main")!;
  await page.getByRole("button", { name: "开启提醒", exact: true }).click();
  await expect(
    page.getByText("通知未授权，请在浏览器网站权限中调整", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("声音可用", { exact: true })).toBeVisible();
  expect((await readFixture(page)).beeps).toBe(1);
  await request.post(`/__test/messages/${session.id}`, {
    data: { type: "attention", content: "仅声音提醒" },
  });
  await expect.poll(async () => (await readFixture(page)).beeps).toBe(2);
  expect((await readFixture(page)).notifications).toHaveLength(0);
});

test("keeps notifications working when sound is unavailable", async ({
  page,
  request,
}) => {
  await installAlertFixture(page, { permission: "granted", soundFails: true });
  await page.goto("/");
  const session = ((await (
    await request.get("/api/snapshot")
  ).json()) as Snapshot).sessions.find((row) => row.target === "main")!;
  await page.getByRole("button", { name: "开启提醒", exact: true }).click();
  await expect(page.getByText("通知已开启", { exact: true })).toBeVisible();
  await expect(page.getByText("声音不可用", { exact: true })).toBeVisible();
  await request.post(`/__test/messages/${session.id}`, {
    data: { type: "attention", content: "仅通知提醒" },
  });
  await expect.poll(async () => (await readFixture(page)).notifications.length).toBe(1);
  expect((await readFixture(page)).beeps).toBe(0);
});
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
  }) => {
    await page.setViewportSize(viewport);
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
    expect(await page.getByRole("dialog", { name: "Task 详情" }).count()).toBe(
      0,
    );
    await request.post(`/__test/live/${task.id}/members`, {
      data: { count: 5 },
    });
    await expect(card.locator(".avatar-stack > span")).toHaveCount(4);
    await expect(card.getByText("+2", { exact: true })).toBeVisible();
    await expect(
      card.locator('[title="Developer 1 · fixture/model"]'),
    ).toBeVisible();
    await expect(otherCard.getByText("等待团队就绪")).toBeVisible();
    await request.post(`/__test/live/${task.id}/members`, {
      data: { count: 5, update: true },
    });
    await expect(
      card.locator('[title="Updated Developer · fixture/updated"]'),
    ).toBeVisible();
    await expect(card.getByText("+2", { exact: true })).toBeVisible();
    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 45, label: "initial-log" },
    });
    await card.click();
    const logs = page.getByRole("log", { name: "Task 执行日志" });
    await expect(logs).toBeVisible();
    await expect(logs.locator(".log-actor").filter({ hasText: /^未知执行者$/ })).toHaveCount(1);
    await expect(logs.locator(".log-actor").filter({ hasText: /^Runtime$/ })).toHaveCount(1);
    await expect(
      page
        .locator(".log-entry")
        .last()
        .getByText("initial-log-44", { exact: true }),
    ).toBeVisible();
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
    const header = page.locator(".log-entry").last().locator(".log-meta");
    expect(
      await header
        .locator(":scope > *")
        .evaluateAll((nodes) => nodes.map((el) => el.tagName)),
    ).toEqual(["STRONG", "SPAN", "TIME"]);
    await expect(header.locator("strong")).toHaveText("Updated Developer");
    await expect(header.locator(".log-tag")).toHaveText("CMD");
    await logs.evaluate((el) => {
      el.scrollTop = 0;
    });
    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 3, label: "latest-log" },
    });
    await expect(
      page
        .locator(".log-entry")
        .last()
        .getByText("latest-log-2", { exact: true }),
    ).toBeVisible();
    await assertBottom();
    const before = await page.evaluate(() => window.scrollY);
    await request.post(`/__test/live/${task.id}/command`);
    await expect(
      logs.locator(".log-output").filter({ hasText: /^live-first\s*$/ }),
    ).toBeVisible();
    const running = (await (
      await request.get(`/api/tasks/${task.id}`)
    ).json()) as TaskView;
    expect(
      running.events
        .filter(
          (e) => e.data.activityId === running.events.at(-1)?.data.activityId,
        )
        .some((e) => e.data.phase === "end"),
    ).toBe(false);
    await assertBottom();
    await request.post(`/__test/live/${task.id}/release`);
    await expect(logs.getByText("命令退出 0", { exact: true })).toBeVisible();
    await assertBottom();
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    await page.getByRole("button", { name: /执行日志/ }).click();
    await expect(logs).toHaveCount(0);
    await request.post(`/__test/live/${task.id}/logs`, {
      data: { count: 2, label: "while-folded" },
    });
    await page.getByRole("button", { name: /执行日志/ }).click();
    await expect(
      logs.getByText("while-folded-1", { exact: true }),
    ).toBeVisible();
    await assertBottom();
    await page.getByRole("button", { name: "关闭详情", exact: true }).click();
    await otherCard.click();
    await expect(page.getByRole("log").getByText("latest-log-2")).toHaveCount(
      0,
    );
    expect(navigations).toBe(1);
    expect(errors).toEqual([]);
  });
}
