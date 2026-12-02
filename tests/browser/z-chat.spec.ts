import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import type {
  ChatSession,
  MainSettings,
  Snapshot,
} from "../../src/shared/contracts.js";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const file = (name: string, value = "reference text") => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(value),
});
async function openMain(
  page: Page,
  request: APIRequestContext,
  name = "Chat 交互验证",
  preserveStored = false,
) {
  const session = (await (
    await request.post("/api/sessions", { data: { name } })
  ).json()) as ChatSession;
  await page.addInitScript(
    ({ id, preserveStored }) => {
      if (preserveStored && localStorage.getItem("pidone-ui")) return;
      localStorage.setItem(
        "pidone-ui",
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
    },
    { id: session.id, preserveStored },
  );
  await page.goto("/");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  return session;
}
async function openStoredSession(
  page: Page,
  session: ChatSession,
  height = 520,
) {
  await page.addInitScript(
    ({ id, height }) =>
      localStorage.setItem(
        "pidone-ui",
        JSON.stringify({
          state: {
            sessionId: id,
            expanded: true,
            height,
            drafts: {},
            offset: { x: 0, y: 0 },
          },
          version: 0,
        }),
      ),
    { id: session.id, height },
  );
  await page.goto("/");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
}
async function choose(
  page: Page,
  files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0],
) {
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "选择文件", exact: true }).click();
  await (await picker).setFiles(files);
}
const thinkingButton = (page: Page) =>
  page.getByRole("button", { name: /Main 思考强度/ });
const sessionTab = (page: Page, category: "main" | "task") =>
  page.getByRole("tab", {
    name: category === "main" ? "Main 讨论" : "Task 会话",
    exact: true,
  });
async function openSessions(page: Page) {
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
}
async function selectSession(
  page: Page,
  id: string,
  category?: "main" | "task",
) {
  await openSessions(page);
  if (category) await sessionTab(page, category).click();
  await page.locator(`button[data-session-id="${id}"]`).click();
}

async function sendQuestion(
  page: Page,
  request: APIRequestContext,
  session: ChatSession,
  prompt = "fixture:question:single",
  previousId?: string,
) {
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill(prompt);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.locator('.question-card[aria-label="待回答的问题"]'),
  ).toBeVisible();
  let pending: string | null = null;
  await expect
    .poll(async () => {
      const snapshot = (await (await request.get("/api/snapshot")).json()) as Snapshot;
      pending =
        snapshot.sessions.find((row) => row.id === session.id)
          ?.pendingQuestionId ?? null;
      return pending && pending !== previousId ? pending : null;
    })
    .not.toBeNull();
  await expect(
    page.locator(`.question-card[data-question-id="${pending}"]`),
  ).toBeVisible();
  return pending!;
}

test("Markdown pipe tables render during streaming and after history reload", async ({ page, request }) => {
  const connected = page.waitForResponse(response => new URL(response.url()).pathname === "/api/events");
  const session = await openMain(page, request);
  const messages = `/__test/messages/${session.id}`;
  const prose = "输入 A | B";
  const example = "| A | B |\n| - | - |";
  const intro = `${prose}\n\n\`\`\`md\n${example}\n\`\`\`\n\n| 项目 | 状态 |`;
  const divider = "\n| --- | --- |";
  const rows = "\n| 构建 | 通过 |\n| A \\| B | `完成` |";
  await request.post(messages, { data: { type: "normal", content: "准备读取表格" } });
  await connected;
  const stream = page.locator(".message.streaming");
  const delta = (text: string) => request.post(`${messages}/delta`, { data: { text } });
  await delta(intro);
  await expect(stream).toContainText("| 项目 | 状态 |");
  await expect(stream.getByRole("table")).toHaveCount(0);
  await delta(divider);
  await expect(stream.getByRole("columnheader")).toHaveText(["项目", "状态"]);
  await delta(rows);
  const cells = ["构建", "通过", "A | B", "完成"];
  await expect(stream.getByRole("cell")).toHaveText(cells);
  await request.post(messages, { data: { type: "normal", content: intro + divider + rows, finishStream: true } });
  await expect(stream).toHaveCount(0);
  await page.reload();
  const saved = page.locator(".message.assistant").filter({ hasText: prose });
  await expect(saved.getByRole("table")).toHaveCount(1);
  await expect(saved.getByRole("columnheader")).toHaveText(["项目", "状态"]);
  await expect(saved.getByRole("cell")).toHaveText(cells);
  await expect(saved.locator("pre code")).toHaveText(example);
  await expect(saved.getByText(prose, { exact: true })).toBeVisible();
});

test("a wide Markdown pipe table scrolls inside a narrow chat message", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await openMain(page, request);
  const headers = Array.from({ length: 24 }, (_, i) => `列${i + 1}`);
  const content = [headers.join(" | "), headers.map(() => "---").join(" | ")].join("\n");
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill(content);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const message = page.locator(".message.user");
  await expect(message.getByRole("columnheader")).toHaveText(headers);
  const lastColumn = message.getByRole("columnheader", { name: "列24", exact: true });
  await lastColumn.scrollIntoViewIfNeeded();
  await expect(lastColumn).toBeInViewport();
  expect(await message.locator(".markdown-table-scroll").evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.locator(".messages").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await input.fill("继续讨论");
  await expect(page.getByRole("button", { name: "发送消息", exact: true })).toBeInViewport();
});

test("a single question selects without sending, submits once and stays answered after reload", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const answers: string[] = [];
  page.on("request", (event) => {
    if (event.method() === "POST" && event.url().includes("/answers"))
      answers.push(event.url());
  });
  const questionId = await sendQuestion(page, request, session);
  const card = page.locator(`.question-card[data-question-id="${questionId}"]`);
  const radios = card.getByRole("radio");
  await expect(radios).toHaveCount(2);
  await expect(radios.nth(0)).not.toBeChecked();
  await expect(card.getByText("推荐", { exact: true })).toBeVisible();
  const before = await page.locator(".message.user").count();
  await card.getByText("先统一任务确认样式", { exact: true }).click();
  await expect(radios.nth(1)).toBeChecked();
  await expect(page.locator(".message.user")).toHaveCount(before);
  expect(answers).toHaveLength(0);
  await card.getByRole("button", { name: "确认发送", exact: true }).click();
  await expect(page.locator(".message.user").last()).toContainText(
    "先统一任务确认样式",
  );
  await expect(card).toHaveClass(/answered/);
  await expect(card.getByRole("button")).toHaveCount(0);
  await expect(card.locator(".choice")).toHaveCount(0);
  expect(answers).toHaveLength(1);
  await expect(
    page.locator(".message.user .reply-reference").last(),
  ).toContainText("这轮先完善哪一块");
  await page.reload();
  const restored = page.locator(
    `.question-card[data-question-id="${questionId}"]`,
  );
  await expect(restored).toHaveClass(/answered/);
  await expect(restored.locator(".choice")).toHaveCount(0);
  await expect(
    page.locator(".message.user", { hasText: "先统一任务确认样式" }),
  ).toHaveCount(1);
});

test("question drafts survive session switching and an unclear result is never replayed", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const questionId = await sendQuestion(page, request, session, "fixture:question:text");
  const card = page.locator(`.question-card[data-question-id="${questionId}"]`);
  const answer = card.getByRole("textbox", { name: "你的回答" });
  await answer.fill("第一行\n第二行");
  await answer.press("Enter");
  await expect(page.locator(".message.user")).toHaveCount(1);
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent", "");
  await selectSession(page, session.id, "main");
  await expect(
    page.locator(`.question-card[data-question-id="${questionId}"]`).getByRole(
      "textbox",
      { name: "你的回答" },
    ),
  ).toHaveValue("第一行\n第二行\n");
  let attempts = 0;
  await page.route(/\/answers$/, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    return route.abort("failed");
  });
  await page
    .locator(`.question-card[data-question-id="${questionId}"]`)
    .getByRole("button", { name: "确认发送", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("发送状态未确认");
  await expect(
    page.locator(`.question-card[data-question-id="${questionId}"]`).getByRole(
      "textbox",
      { name: "你的回答" },
    ),
  ).toHaveValue("第一行\n第二行\n");
  expect(attempts).toBe(1);
  await page.unroute(/\/answers$/);
  await page
    .locator(`.question-card[data-question-id="${questionId}"]`)
    .getByRole("button", { name: "确认发送", exact: true })
    .click();
  await expect(
    page.locator(`.question-card[data-question-id="${questionId}"]`),
  ).toHaveClass(/answered/);
  await expect(page.locator(".message.user").last()).toContainText("第一行");
});

test("question submission locks repeated clicks while one answer is in flight", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const questionId = await sendQuestion(page, request, session);
  const card = page.locator(`.question-card[data-question-id="${questionId}"]`);
  await card.getByRole("radio", { name: /先打通提问与回复/ }).check();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  await page.route(/\/answers$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    await gate;
    return route.continue();
  });
  const button = card.getByRole("button", { name: "确认发送", exact: true });
  await button.dblclick();
  await expect(button).toBeDisabled();
  release();
  await expect(card).toHaveClass(/answered/);
  expect(attempts).toBe(1);
  await expect(
    page.locator(".message.user", { hasText: "先打通提问与回复" }),
  ).toHaveCount(1);
});

test("a multi question toggles checkboxes and submits selected labels with a supplement", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const questionId = await sendQuestion(page, request, session, "fixture:question:multi");
  const card = page.locator(`.question-card[data-question-id="${questionId}"]`);
  const boxes = card.getByRole("checkbox");
  await expect(boxes).toHaveCount(2);
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await expect(boxes.nth(0)).toBeChecked();
  await boxes.nth(1).uncheck();
  await expect(card.locator(".selection-hint")).toContainText("已选 1 项");
  await card
    .getByRole("textbox", { name: "补充说明或文字回答" })
    .fill("还要保留键盘操作");
  await card.getByRole("button", { name: "确认发送", exact: true }).click();
  const answer = page.locator(".message.user").last();
  await expect(answer).toContainText("先打通提问与回复");
  await expect(answer).toContainText("补充：还要保留键盘操作");
  await expect(card).toHaveClass(/answered/);
});

test("a new question replaces the previous pending card and the old one cannot submit", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const first = await sendQuestion(page, request, session);
  const second = await sendQuestion(page, request, session, "fixture:question:text", first);
  expect(second).not.toBe(first);
  const firstCard = page.locator(`.question-card[data-question-id="${first}"]`);
  await expect(firstCard).toHaveClass(/inactive/);
  await expect(firstCard).toContainText("问题已更新，不能再提交");
  await expect(firstCard.locator("textarea")).toHaveCount(0);
  const secondCard = page.locator(`.question-card[data-question-id="${second}"]`);
  await expect(secondCard.getByRole("textbox", { name: "你的回答" })).toBeVisible();
  const rejected = await request.post(`/api/sessions/${session.id}/answers`, {
    data: { questionId: first, text: "回答旧问题" },
  });
  expect(rejected.status()).toBe(409);
});

test("confirm and action questions submit their named button directly without creating a Task", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  const before = (await (await request.get("/api/snapshot")).json()).tasks.length;
  const confirmId = await sendQuestion(page, request, session, "fixture:question:confirm");
  const confirmCard = page.locator(
    `.question-card[data-question-id="${confirmId}"]`,
  );
  await confirmCard.getByRole("button", { name: "确认并创建", exact: true }).click();
  await expect(confirmCard).toHaveClass(/answered/);
  await expect(page.locator(".message.user").last()).toContainText("确认并创建");
  expect((await (await request.get("/api/snapshot")).json()).tasks.length).toBe(
    before,
  );
  const actionId = await sendQuestion(page, request, session, "fixture:question:action");
  const actionCard = page.locator(
    `.question-card[data-question-id="${actionId}"]`,
  );
  await actionCard.getByRole("button", { name: "重试预览", exact: true }).click();
  await expect(actionCard).toHaveClass(/answered/);
  await expect(page.locator(".message.user").last()).toContainText("重试预览");
  expect((await (await request.get("/api/snapshot")).json()).tasks.length).toBe(
    before,
  );
});

test("a rejected goal confirmation stays dialogue and invalidates the old card", async ({
  page,
  request,
}) => {
  await openMain(page, request);
  const before = (await (await request.get("/api/snapshot")).json()).tasks.length;
  await page.getByRole("textbox", { name: "输入消息" }).fill("讨论确认流程");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const card = page.locator(".question-card.goal-question").last();
  await expect(
    card.getByRole("button", { name: "确认目标并执行", exact: true }),
  ).toBeEnabled();
  await card
    .getByRole("button", { name: "暂不创建任务", exact: true })
    .click();
  await expect(page.locator(".message.user").last()).toContainText(
    "暂不创建任务：工作台验收任务",
  );
  await expect(card.locator(".selection-hint")).toContainText("摘要已处理");
  await expect(
    card.getByRole("button", { name: "确认目标并执行", exact: true }),
  ).toBeDisabled();
  expect((await (await request.get("/api/snapshot")).json()).tasks.length).toBe(
    before,
  );
});

test("question controls keep keyboard names and avoid horizontal overflow in docked and 360px layouts", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const session = await openMain(page, request);
  const questionId = await sendQuestion(page, request, session);
  const card = page.locator(`.question-card[data-question-id="${questionId}"]`);
  await expect(
    card.getByRole("radio", { name: /先打通提问与回复/ }),
  ).toBeVisible();
  await expect(card.getByRole("textbox", { name: "补充说明或文字回答" })).toBeVisible();
  await expect(card.getByRole("button", { name: "确认发送", exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  await expect(card).toBeVisible();
  expect(
    await page.locator(".command-deck").evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await card.getByRole("radio", { name: /先统一任务确认样式/ }).focus();
  await page.keyboard.press("Space");
  await expect(
    card.getByRole("radio", { name: /先统一任务确认样式/ }),
  ).toBeChecked();
});

test("bare confirmation remains dialogue instead of calling the execution confirmation endpoint", async ({ page, request }) => {
  const session = await openMain(page, request);
  const before = await (await request.get("/api/snapshot")).json();
  const confirmations: string[] = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith(`/api/sessions/${session.id}/confirm`)) confirmations.push(r.url()); });
  await page.getByRole("textbox", { name: "输入消息" }).fill("讨论确认流程");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator('button[aria-label="确认目标并执行"]:enabled')).toBeVisible();
  await page.getByRole("textbox", { name: "输入消息" }).fill("确认");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message.user").last()).toContainText("确认");
  await expect.poll(async () => (await (await request.get(`/api/sessions/${session.id}/messages`)).json()).filter((m: { role: string }) => m.role === "assistant").length).toBeGreaterThan(1);
  expect(confirmations).toEqual([]);
  const after = await (await request.get("/api/snapshot")).json();
  expect(after.tasks.length).toBe(before.tasks.length);
});

for (const status of ["paused", "completed"] as const) {
  test(`stops a new ${status} Task conversation without changing the Task`, async ({ page, request }) => {
    const setup = await (await request.post("/__test/chat/task", { data: { status } })).json();
    await page.addInitScript((id) => localStorage.setItem("pidone-ui", JSON.stringify({
      state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0,
    })), setup.session.id);
    await page.goto("/");
    await page.getByRole("textbox", { name: "输入消息" }).fill("fixture:conversation:slow");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    const stop = page.getByRole("button", { name: "停止生成", exact: true });
    await expect(stop).toBeVisible();
    await expect(page.getByRole("button", { name: "暂停任务", exact: true })).toHaveCount(0);
    await stop.click();
    await expect(stop).toHaveCount(0);
    const task = await (await request.get(`/api/tasks/${setup.task.id}`)).json();
    expect(task.status).toBe(status);
    await expect(page.locator(".chat-error")).toHaveCount(0);
  });
}

for (const expanded of [false, true]) {
  test(`keyboard submission supports composition and repeated-key protection in ${expanded ? "expanded" : "compact"} mode`, async ({
    page,
    request,
  }) => {
    const session = await openMain(page, request);
    const input = page.getByRole("textbox", { name: "输入消息" });
    if (expanded)
      await page
        .getByRole("button", { name: "展开多行输入", exact: true })
        .click();
    const sent: string[] = [];
    page.on("request", (event) => {
      if (
        event.method() === "POST" &&
        /\/sessions\/[^/]+\/messages$/.test(event.url())
      )
        sent.push(event.postDataJSON().content);
    });
    await expect(
      page.getByRole("button", { name: "发送消息", exact: true }),
    ).toBeDisabled();
    await input.fill("fixture:chat:中文选词");
    await input.dispatchEvent("compositionstart", { data: "中文" });
    await input.dispatchEvent("keydown", {
      key: "Enter",
      code: "Enter",
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    await input.dispatchEvent("keydown", {
      key: "Enter",
      code: "Enter",
      bubbles: true,
      cancelable: true,
    });
    expect(sent).toHaveLength(0);
    await expect(input).toHaveJSProperty("textContent", "fixture:chat:中文选词");
    await input.dispatchEvent("compositionend", { data: "中文" });
    await input.press("Shift+Enter");
    await expect.poll(() => page.evaluate((id) => JSON.parse(localStorage.getItem("pidone-ui")!).state.drafts[id], session.id)).toBe("fixture:chat:中文选词\n");
    expect(sent).toHaveLength(0);
    await input.press("Enter");
    await expect(input).toHaveJSProperty("textContent", "");
    for (const shortcut of ["Control+Enter", "Meta+Enter"]) {
      await input.fill(`fixture:chat:${shortcut}`);
      await input.press(shortcut);
      await expect(input).toHaveJSProperty("textContent", "");
    }
    await input.fill("fixture:chat:once");
    await input.evaluate((element) => {
      for (let i = 0; i < 2; i++)
        element.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            bubbles: true,
            cancelable: true,
          }),
        );
    });
    await expect(input).toHaveJSProperty("textContent", "");
    expect(sent.filter((value) => value === "fixture:chat:once")).toHaveLength(
      1,
    );
    expect(sent).toHaveLength(4);
  });
}

test("file selection, clipboard, drop, removal and drafts work across Main and Task", async ({
  page,
  request,
}) => {
  const a = await openMain(page, request);
  await choose(page, [file("reference.md")]);
  await page
    .getByRole("textbox", { name: "输入消息" })
    .evaluate((element, data) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File(
          [Uint8Array.from(atob(data), (value) => value.charCodeAt(0))],
          "clipboard.png",
          { type: "image/png" },
        ),
      );
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: transfer,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, png.toString("base64"));
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("普通文字粘贴"));
  await page.getByRole("textbox", { name: "输入消息" }).focus();
  await page.keyboard.press("Control+V");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent",
    "普通文字粘贴",
  );
  await page.locator(".command-deck").evaluate((element) => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(["const value = 1;"], "dropped.ts", { type: "text/plain" }),
    );
    element.dispatchEvent(
      new DragEvent("dragover", {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    );
    element.dispatchEvent(
      new DragEvent("drop", {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(page.locator(".draft-file")).toHaveCount(3);
  await page
    .getByRole("button", { name: "移除附件 reference.md", exact: true })
    .click();
  await choose(page, [
    file("unsupported.pdf"),
    { ...file("too-large.ts"), buffer: Buffer.alloc(1024 * 1024 + 1) },
  ]);
  await expect(page.getByRole("alert")).toContainText("unsupported.pdf");
  await expect(page.getByRole("alert")).toContainText("1 MiB");
  await expect(page.locator(".draft-file")).toHaveCount(2);
  await choose(page, [
    file("one.md"),
    file("two.md"),
    file("three.md"),
    file("four.md"),
  ]);
  await expect(page.locator(".draft-file")).toHaveCount(5);
  await expect(page.getByRole("alert")).toContainText("最多 5 个附件");
  await page.getByRole("textbox", { name: "输入消息" }).fill("A 的草稿");
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  await page.getByRole("textbox", { name: "输入消息" }).fill("B 的草稿");
  await choose(page, [file("only-b.md")]);
  await selectSession(page, a.id, "main");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent",
    "A 的草稿",
  );
  await expect(page.locator(".draft-file")).toHaveCount(5);
  await expect(page.locator(".draft-files")).not.toContainText("only-b.md");
  const { other } = await (await request.post("/__test/live/setup")).json();
  const taskSession = await (
    await request.post("/api/sessions", { data: { taskId: other.id } })
  ).json();
  await selectSession(page, taskSession.id, "task");
  await expect(page.locator(".draft-file")).toHaveCount(0);
  await expect(thinkingButton(page)).toHaveCount(0);
  await choose(page, [file("task-reference.ts")]);
  await selectSession(page, a.id, "main");
  await expect(page.locator(".draft-file")).toHaveCount(5);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent",
    "A 的草稿",
  );
});

test("attachment-only messages retain history, original bytes and goal material names", async ({
  page,
  request,
}) => {
  const session = await openMain(page, request);
  await choose(page, [
    { name: "screen.png", mimeType: "image/png", buffer: png },
    file("notes.md", "# Reference\n中文材料"),
  ]);
  await expect(
    page.getByRole("button", { name: "发送消息", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".draft-file")).toHaveCount(0);
  await expect(page.locator(".message.user .sent-file")).toHaveCount(2);
  await expect(page.locator('[aria-label="目标参考材料"]')).toContainText(
    "notes.md",
  );
  expect(
    (await (await request.get("/api/snapshot")).json()).sessions.find(
      (row: ChatSession) => row.id === session.id,
    ).name,
  ).toBe("screen.png");
  const link = page
    .locator(".message.user")
    .getByRole("link", { name: "下载附件 notes.md", exact: true });
  expect(
    await (await request.get((await link.getAttribute("href"))!)).text(),
  ).toBe("# Reference\n中文材料");
  const image = page.locator(".message.user").getByRole("button", { name: "查看图片 screen.png", exact: true });
  expect(await (await request.get((await image.locator("img").getAttribute("src"))!)).body()).toEqual(png);
  const material = page.getByLabel("目标参考材料").getByRole("link", { name: "查看图片 screen.png" });
  await expect(material).toHaveAttribute("target", "_blank");
  await expect(material).toHaveAttribute("href", (await image.locator("img").getAttribute("src"))!);
  await page.reload();
  await expect(page.locator(".message.user .sent-file")).toHaveCount(2);
  await expect(page.locator(".draft-file")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent", "");
});

async function largePng(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2400;
    canvas.height = 1600;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#438ab0";
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  return Buffer.from(base64, "base64");
}

for (const target of ["Main", "Task"] as const) {
  test(`sent image modal preserves ${target} context and supports keyboard and pointer dismissal`, async ({ page, request, context }) => {
    if (target === "Main") await openMain(page, request);
    else {
      const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
      await openStoredSession(page, setup.session);
    }
    await choose(page, [
      { name: "modal.png", mimeType: "image/png", buffer: await largePng(page) },
      file("source.ts", "const answer = 42;"),
    ]);
    await expect(page.locator(".draft-file")).toHaveCount(2);
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    const trigger = page.locator(".message.user").getByRole("button", { name: "查看图片 modal.png" });
    await expect(trigger).toBeVisible();
    const download = page.locator(".message.user").getByRole("link", { name: "下载附件 source.ts" });
    await expect(download).toHaveAttribute("target", "_blank");
    expect(await (await request.get((await download.getAttribute("href"))!)).text()).toBe("const answer = 42;");
    const input = page.getByRole("textbox", { name: "输入消息" });
    await input.fill("保留的草稿");
    const messages = page.getByLabel("聊天消息", { exact: true });
    await trigger.scrollIntoViewIfNeeded();
    const scroll = await messages.evaluate(el => el.scrollTop);
    const pages: Page[] = [];
    context.on("page", page => pages.push(page));
    await trigger.focus();
    await trigger.press("Enter");
    const dialog = page.getByRole("dialog", { name: "modal.png" });
    await expect(dialog).toBeVisible();
    const close = dialog.getByRole("button", { name: "关闭图片预览" });
    await expect(close).toBeFocused();
    const image = dialog.getByRole("img", { name: "modal.png" });
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    const box = (await image.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    expect(box.width / box.height).toBeCloseTo(2400 / 1600, 2);
    expect(box.width).toBeLessThan(2400);
    expect(box.height).toBeLessThan(1600);
    for (const key of ["Tab", "Tab", "Shift+Tab"]) {
      await page.keyboard.press(key);
      expect(await dialog.evaluate(el => document.activeElement === document.body || el.contains(document.activeElement))).toBe(true);
    }
    await close.click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(1, 1);
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(await messages.evaluate(el => el.scrollTop)).toBe(scroll);
    await expect(input).toHaveJSProperty("textContent", "保留的草稿");
    expect(pages).toHaveLength(0);
    await trigger.press("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await trigger.press("Space");
    await expect(dialog).toBeVisible();
  });
}

test("sent image modal fits narrow screens and reports loading failure", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await openMain(page, request);
  await choose(page, [{ name: "narrow.png", mimeType: "image/png", buffer: await largePng(page) }]);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const trigger = page.locator(".message.user").getByRole("button", { name: "查看图片 narrow.png" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "narrow.png" });
  const image = dialog.getByRole("img", { name: "narrow.png" });
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  const imageBox = (await image.boundingBox())!;
  expect(imageBox.width / imageBox.height).toBeCloseTo(2400 / 1600, 2);
  expect(imageBox.x).toBeGreaterThanOrEqual(0);
  expect(imageBox.y).toBeGreaterThanOrEqual(0);
  expect(imageBox.x + imageBox.width).toBeLessThanOrEqual(360);
  expect(imageBox.y + imageBox.height).toBeLessThanOrEqual(720);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  await dialog.getByRole("button", { name: "关闭图片预览" }).click();
  const src = (await trigger.locator("img").getAttribute("src"))!;
  await page.route(`**${src}`, route => route.abort());
  await trigger.click();
  await expect(dialog.getByRole("alert")).toContainText("图片加载失败");
  await dialog.getByRole("button", { name: "关闭图片预览" }).click();
  await expect(trigger).toBeFocused();
});

test("a rejected send stays with its origin and a delayed success preserves later edits", async ({
  page,
  request,
}) => {
  const a = await openMain(page, request);
  let release!: () => void;
  let gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reject = true;
  await page.route(/\/api\/sessions\/[^/]+\/messages$/, async (route) => {
    if (
      route.request().method() !== "POST" ||
      !route.request().url().includes(a.id)
    )
      return route.continue();
    await gate;
    return reject
      ? route.fulfill({ status: 400, json: { message: "受控附件拒绝" } })
      : route.continue();
  });
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("fixture:chat:origin-a");
  await choose(page, [file("a.md")]);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  await input.fill("B 的新草稿");
  await choose(page, [file("b.md")]);
  release();
  await expect(input).toHaveJSProperty("textContent", "B 的新草稿");
  await expect(page.locator(".draft-files")).toContainText("b.md");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await selectSession(page, a.id, "main");
  await expect(page.getByRole("alert")).toContainText("受控附件拒绝");
  await expect(input).toHaveJSProperty("textContent", "fixture:chat:origin-a");
  await expect(page.locator(".draft-files")).toContainText("a.md");
  reject = false;
  gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await input.fill("A 后来新增的内容");
  await choose(page, [file("later.md")]);
  release();
  await expect(page.locator(".draft-file")).toHaveCount(1);
  await expect(page.locator(".draft-files")).toContainText("later.md");
  await expect(input).toHaveJSProperty("textContent", "A 后来新增的内容");
});

test("an unconfirmed network result preserves the draft without automatic replay", async ({
  page,
  request,
}) => {
  await openMain(page, request);
  let attempts = 0;
  await page.route(/\/api\/sessions\/[^/]+\/messages$/, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    return route.abort("failed");
  });
  await choose(page, [file("unsure.md")]);
  await page.getByRole("textbox", { name: "输入消息" }).fill("这次是否已接受");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("发送状态未确认");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent",
    "这次是否已接受",
  );
  await expect(page.locator(".draft-file")).toHaveCount(1);
  expect(attempts).toBe(1);
});

test("Main thinking preference is shared, durable, honest while running and handles unavailable choices", async ({
  page,
  request,
}) => {
  await request.post("/api/main/settings", { data: { thinkingLevel: "low" } });
  await openMain(page, request);
  const setting = thinkingButton(page),
    menu = page.getByRole("menu", { name: "Main 思考强度", exact: true });
  await expect(setting).toBeEnabled();
  await expect(setting).toHaveText("低");
  await setting.click();
  await expect(menu).toBeVisible();
  await expect(
    menu.getByRole("menuitemradio", { name: "低", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
  await menu.getByRole("menuitemradio", { name: "高", exact: true }).click();
  await expect(setting).toHaveText("高");
  await openSessions(page);
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(setting).toHaveText("高");
  await page.reload();
  await expect(setting).toHaveText("高");
  await page
    .getByRole("textbox", { name: "输入消息" })
    .fill("fixture:chat:slow");
  await page.getByRole("textbox", { name: "输入消息" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "停止生成", exact: true }),
  ).toBeVisible();
  await setting.click();
  await menu.getByRole("menuitemradio", { name: "中", exact: true }).click();
  await expect(setting).toHaveText("中");
  await expect(setting).toHaveAccessibleDescription(
    /所有 Main 共用.*后续新调用生效/,
  );
  await setting.click();
  await expect(menu).toContainText("所有 Main 共用");
  await expect(menu).toContainText("后续新调用生效");
  await page.keyboard.press("Escape");
  await expect(setting).toBeFocused();
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await page.route("**/api/main/settings", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, json: { message: "思考强度未保存" } })
      : route.continue(),
  );
  await setting.click();
  await menu.getByRole("menuitemradio", { name: "高", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("未保存");
  await expect(setting).toHaveText("中");
  expect(
    ((await (await request.get("/api/main/settings")).json()) as MainSettings)
      .thinkingLevel,
  ).toBe("medium");
  await page.unroute("**/api/main/settings");
  await page.route("**/api/main/settings", (route) =>
    route.fulfill({ status: 500, json: { message: "能力读取失败" } }),
  );
  await openSessions(page);
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(page.locator(".settings-note")).toContainText("读取失败");
  await expect(setting).toBeDisabled();
  await expect(setting).toHaveText("中");
  await page.unroute("**/api/main/settings");
  await page.route("**/api/main/settings", (route) =>
    route.fulfill({
      json: {
        thinkingLevel: "medium",
        effectiveThinkingLevel: "off",
        availableThinkingLevels: ["off"],
        model: "fixture/plain",
        reason: "当前模型不支持调整思考强度",
      },
    }),
  );
  await page.reload();
  await expect(setting).toBeDisabled();
  await expect(setting).toHaveText("关闭");
  await expect(page.locator(".settings-note")).toContainText(
    "不支持调整思考强度",
  );
});

test("thinking menu protects pending writes and retains the confirmed value", async ({
  page,
  request,
}) => {
  await request.post("/api/main/settings", { data: { thinkingLevel: "low" } });
  await openMain(page, request);
  const setting = thinkingButton(page),
    menu = page.getByRole("menu", { name: "Main 思考强度", exact: true });
  await expect(setting).toBeEnabled();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  await page.route("**/api/main/settings", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    writes++;
    await gate;
    await route.continue();
  });
  await setting.click();
  await menu.getByRole("menuitemradio", { name: "高", exact: true }).click();
  await expect(setting).toHaveAttribute("aria-disabled", "true");
  await expect(setting).toHaveText("低");
  expect(writes).toBe(1);
  await setting.dispatchEvent("click");
  await expect(menu).toHaveCount(0);
  expect(writes).toBe(1);
  release();
  await expect(setting).toHaveText("高");
  await expect(setting).toHaveAttribute("aria-disabled", "false");
  await expect(setting).toBeEnabled();
});

for (const protocol of ["openai", "anthropic"] as const) {
  test(`managed ${protocol} exposes and saves every thinking level after refresh`, async ({ page, request }) => {
    await request.post("/__test/models/reset", { data: {} });
    await request.post("/__test/models/managed-thinking", { data: { enabled: true } });
    try {
      const fixture = await (await request.get("/__test/models/fixture")).json();
      const settings = await (await request.get("/api/model-settings")).json();
      const saved = await request.post("/api/models", { data: { ...fixture, protocol, baseUrl: fixture.baseUrl + (protocol === "openai" ? "/v1" : ""), modelId: `unknown-${protocol}`, expectedRevision: settings.revision } });
      expect(saved.ok()).toBe(true);
      await openMain(page, request);
      const setting = thinkingButton(page), menu = page.getByRole("menu", { name: "Main 思考强度", exact: true });
      const labels = ["关闭", "极简", "低", "中", "高", "更高", "最高"];
      const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
      for (let i = 0; i < levels.length; i++) {
        await setting.click();
        const options = menu.getByRole("menuitemradio");
        await expect(options).toHaveText(labels);
        for (const option of await options.all()) await expect(option).toBeEnabled();
        await options.nth(i).click();
        await expect(setting).toHaveText(labels[i]!);
        expect((await (await request.get("/api/main/settings")).json()).thinkingLevel).toBe(levels[i]);
        await page.reload();
        await expect(setting).toHaveText(labels[i]!);
      }
    } finally {
      await request.post("/__test/models/managed-thinking", { data: { enabled: false } });
      await request.post("/__test/models/reset", { data: {} });
    }
  });
}

test("seven thinking levels remain reachable without widening the narrow page", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.route("**/api/main/settings", (route) =>
    route.fulfill({
      json: {
        thinkingLevel: "max",
        effectiveThinkingLevel: "max",
        availableThinkingLevels: [
          "off",
          "minimal",
          "low",
          "medium",
          "high",
          "xhigh",
          "max",
        ],
        model: "fixture/all",
        reason: null,
      },
    }),
  );
  await openMain(page, request);
  const setting = thinkingButton(page),
    menu = page.getByRole("menu", { name: "Main 思考强度", exact: true }),
    writes: string[] = [];
  page.on("request", (event) => {
    if (event.method() === "POST") writes.push(event.url());
  });
  await expect(setting).toHaveText("最高");
  await expect(setting).toHaveAccessibleDescription(/所有 Main 共用/);
  await setting.click();
  const options = menu.getByRole("menuitemradio");
  await expect(options).toHaveCount(7);
  await expect(options).toHaveText([
    "关闭",
    "极简",
    "低",
    "中",
    "高",
    "更高",
    "最高",
  ]);
  await expect(
    menu.getByRole("menuitemradio", { name: "最高", exact: true }),
  ).toBeFocused();
  for (const label of ["关闭", "极简", "低", "中", "高", "更高", "最高"]) {
    await page.keyboard.press("ArrowDown");
    await expect(
      menu.getByRole("menuitemradio", { name: label, exact: true }),
    ).toBeFocused();
  }
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  await expect(menu).toContainText("后续新调用生效");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(setting).toBeFocused();
  await setting.click();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(menu).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("thinking menu stays anchored and reachable across floating and docked layouts", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openMain(page, request, "思考菜单布局");
  const check = async () => {
    const trigger = thinkingButton(page),
      menu = page.getByRole("menu", {
        name: "Main 思考强度",
        exact: true,
      });
    await trigger.click();
    await expect(menu).toBeVisible();
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1280);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    const selected = menu.locator(
      '[role="menuitemradio"][aria-checked="true"]',
    );
    await expect(selected).toBeFocused();
    await page.getByText("思考强度", { exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(selected).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  };
  await check();
  await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
  await check();
  await page.getByRole("button", { name: "查看对话", exact: true }).click();
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  await check();
});

test("session picker starts in the current category, searches and sorts real sessions", async ({
  page,
  request,
}) => {
  const tag = `picker-${Date.now()}`;
  const beta = (await (
    await request.post("/api/sessions", { data: { name: `${tag} beta` } })
  ).json()) as ChatSession;
  const gamma = (await (
    await request.post("/api/sessions", { data: { name: `${tag} gamma` } })
  ).json()) as ChatSession;
  const alpha = await openMain(page, request, `${tag} alpha`);
  const { task } = await (await request.post("/__test/live/setup")).json();
  const taskSession = (await (
    await request.post("/api/sessions", { data: { taskId: task.id } })
  ).json()) as ChatSession;
  await openSessions(page);
  await expect(sessionTab(page, "main")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(sessionTab(page, "task")).toHaveAttribute(
    "aria-selected",
    "false",
  );
  await expect(page.locator('.session-row[aria-current="true"]')).toHaveAttribute(
    "data-session-id",
    alpha.id,
  );
  await page.getByLabel("搜索会话").fill(tag.toUpperCase());
  const snapshot = (await (await request.get("/api/snapshot")).json()) as Snapshot;
  const expected = snapshot.sessions
    .filter((row) => [alpha.id, beta.id, gamma.id].includes(row.id))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((row) => row.name);
  await expect(page.locator(".session-picker-list .session-row-name")).toHaveText(
    expected,
  );
  await expect(
    page.locator(`button[data-session-id="${beta.id}"] time`),
  ).toHaveText(/^\d{2}:\d{2}$/);
  await expect(
    page.locator(`button[data-session-id="${alpha.id}"] time`),
  ).toHaveCount(0);
  await expect(
    page.locator(`button[data-session-id="${alpha.id}"] .session-current`),
  ).toBeVisible();
  await sessionTab(page, "task").click();
  await expect(page.getByLabel("搜索会话")).toHaveValue(tag.toUpperCase());
  await expect(
    page.getByText("没有匹配的会话。可清空搜索或切换分类继续查找。"),
  ).toBeVisible();
  await page
    .getByLabel("搜索会话")
    .fill(task.id.slice(2, 12).toUpperCase());
  await expect(
    page.locator(`button[data-session-id="${taskSession.id}"]`),
  ).toBeVisible();
  await page.locator('.session-search button[aria-label="清空搜索"]').click();
  await expect(page.getByLabel("搜索会话")).toHaveValue("");
  await expect(
    page.locator(`button[data-session-id="${taskSession.id}"]`),
  ).toBeVisible();
  await sessionTab(page, "main").click();
  await expect(
    page.locator(`button[data-session-id="${alpha.id}"]`),
  ).toBeVisible();
});

test("session picker distinguishes an empty category from no search results", async ({
  page,
  request,
}) => {
  await openMain(page, request, "空分类会话");
  const real = (await (await request.get("/api/snapshot")).json()) as Snapshot;
  await page.route("**/api/snapshot", (route) =>
    route.fulfill({
      json: {
        ...real,
        sessions: real.sessions.filter((row) => row.target === "main"),
        busySessionIds: [],
      },
    }),
  );
  await page.reload();
  await openSessions(page);
  await sessionTab(page, "task").click();
  await expect(page.getByText("暂无 Task 会话。", { exact: true })).toBeVisible();
  await page.getByLabel("搜索会话").fill("no-such-session");
  await expect(
    page.getByText("没有匹配的会话。可清空搜索或切换分类继续查找。"),
  ).toBeVisible();
});

test("session picker restores focus and keeps drafts, attachments and background replies", async ({
  page,
  request,
}) => {
  const main = await openMain(page, request, "会话切换保留");
  const { task } = await (await request.post("/__test/live/setup")).json();
  const taskSession = (await (
    await request.post("/api/sessions", { data: { taskId: task.id } })
  ).json()) as ChatSession;
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("Main 的待用草稿");
  await choose(page, [file("return-draft.md")]);
  await request.post(`/api/sessions/${main.id}/messages`, {
    data: { content: "fixture:chat:slow" },
  });
  await expect(
    page.getByRole("button", { name: "停止生成", exact: true }),
  ).toBeVisible();
  await openSessions(page);
  await expect(
    page.locator(`button[data-session-id="${main.id}"] [aria-label="回复中"]`),
  ).toBeVisible();
  await sessionTab(page, "task").click();
  await page.getByRole("button", { name: "关闭会话列表", exact: true }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveJSProperty("textContent", "Main 的待用草稿");
  await openSessions(page);
  await expect(sessionTab(page, "main")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(input).toBeFocused();
  await selectSession(page, taskSession.id, "task");
  await expect(page.getByRole("complementary", { name: "会话列表" })).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveJSProperty("textContent", "");
  expect(
    ((await (await request.get("/api/snapshot")).json()) as Snapshot)
      .busySessionIds,
  ).toContain(main.id);
  await openSessions(page);
  await expect(sessionTab(page, "task")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await sessionTab(page, "main").click();
  await page.locator(`button[data-session-id="${main.id}"]`).click();
  await expect(input).toHaveJSProperty("textContent", "Main 的待用草稿");
  await expect(
    page.getByRole("button", { name: "移除附件 return-draft.md", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
});

test("closing the session list returns to the latest messages", async ({
  page,
  request,
}) => {
  const session = (await (
    await request.post("/api/sessions", { data: { name: "会话滚动位置" } })
  ).json()) as ChatSession;
  for (let index = 0; index < 16; index++)
    await request.post(`/__test/messages/${session.id}`, {
      data: {
        type: "normal",
        content: `历史消息 ${String(index).padStart(2, "0")}：${"用于撑高消息区的正文内容。".repeat(6)}`,
      },
    });
  await openStoredSession(page, session, 420);
  const messages = page.getByLabel("聊天消息", { exact: true });
  await expect(messages).toContainText("历史消息 15");
  await messages.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await openSessions(page);
  await page.getByRole("button", { name: "关闭会话列表", exact: true }).click();
  await expect
    .poll(async () =>
      messages.evaluate(
        (element) =>
          element.scrollTop + element.clientHeight >= element.scrollHeight - 2,
      ),
    )
    .toBe(true);
});

test("session picker scrolls independently and keeps long names usable at 360px", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const tag = `narrow-${Date.now()}`,
    long = "需要完整保留的长会话名称".repeat(4);
  for (let index = 0; index < 20; index++)
    await request.post("/api/sessions", {
      data: { name: `${tag} ${String(index).padStart(2, "0")} ${long}` },
    });
  await openMain(page, request, `${tag} current`);
  await openSessions(page);
  const list = page.locator(".session-picker-list");
  expect(
    await list.evaluate((element) => element.scrollHeight > element.clientHeight),
  ).toBe(true);
  expect(
    await list.evaluate((element) => getComputedStyle(element).overflowY),
  ).toBe("auto");
  const headerY = (await page.getByLabel("搜索会话").boundingBox())!.y;
  await list.hover();
  await page.mouse.wheel(0, 400);
  await expect
    .poll(async () => list.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  expect((await page.getByLabel("搜索会话").boundingBox())!.y).toBe(headerY);
  await expect(page.getByLabel("搜索会话")).toBeVisible();
  await expect(sessionTab(page, "main")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "新建 Main 会话" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await page.getByLabel("搜索会话").fill(`${tag} 11`);
  const row = page.locator(".session-picker-list .session-row").first();
  await expect(row).toHaveAttribute("title", `${tag} 11 ${long}`);
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".session-picker")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeFocused();
});

for (const width of [1280, 360]) {
  test(`multiline expansion preserves the draft and does not write at ${width}px`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    const a = await openMain(page, request);
    const input = page.getByRole("textbox", { name: "输入消息" });
    await expect(thinkingButton(page)).toBeVisible();
    const content =
      "第一行：调整任务列\n第二行：保留任务\n第三行：保持输入\n第四行：展开编辑";
    await input.fill(content);
    const automaticHeight = await input.evaluate((element) => element.clientHeight);
    expect(automaticHeight).toBeGreaterThan(48);
    await choose(page, [file("draft.md"), file("draft.ts")]);
    const writes: string[] = [];
    page.on("request", (event) => {
      if (event.method() === "POST") writes.push(event.url());
    });
    const beforeHeight = (await page.locator(".command-deck").boundingBox())!
      .height;
    await page
      .getByRole("button", { name: "展开多行输入", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "收起多行输入", exact: true }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      await input.evaluate(
        (element) =>
          element.clientHeight /
          parseFloat(getComputedStyle(element).lineHeight),
      ),
    ).toBeGreaterThanOrEqual(4);
    await expect(input).toBeFocused();
    await expect(input).toHaveJSProperty("innerText", content);
    await expect(page.locator(".draft-file")).toHaveCount(2);
    expect((await page.locator(".command-deck").boundingBox())!.height).toBe(
      beforeHeight,
    );
    await page
      .getByRole("button", { name: "收起多行输入", exact: true })
      .click();
    await expect(input).toHaveJSProperty("innerText", content);
    await expect.poll(() => input.evaluate((element) => element.clientHeight)).toBe(automaticHeight);
    expect(await input.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
    await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
    await page
      .getByRole("button", { name: "展开多行输入", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "查看对话", exact: true }),
    ).toBeVisible();
    await expect(page.locator('[aria-label="聊天消息"]')).toHaveCount(0);
    await expect(input).toHaveJSProperty("innerText", content);
    expect(writes).toEqual([]);
    await page.getByRole("button", { name: "会话列表", exact: true }).click();
    await page.getByRole("button", { name: "新建 Main 会话" }).click();
    await expect(
      page.getByRole("button", { name: "展开多行输入", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await input.fill("B 的草稿");
    await selectSession(page, a.id, "main");
    await expect(input).toHaveJSProperty("innerText", content);
    await expect(page.locator(".draft-file")).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: "展开多行输入", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
  });
}

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 1280, height: 720 },
  { width: 360, height: 720 },
]) {
  test(`Chat keeps composition controls visible at ${viewport.width}x${viewport.height}`, async ({
    page,
    request,
  }, info) => {
    await page.setViewportSize(viewport);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const main = await openMain(page, request);
    const input = page.getByRole("textbox", { name: "输入消息" });
    await expect(thinkingButton(page)).toBeEnabled();
    const empty = await page.locator(".composer").evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      fontSize: getComputedStyle(element.querySelector(".chat-editor")!).fontSize,
    }));
    expect(empty.height).toBeLessThanOrEqual(84);
    expect(empty.fontSize).toBe("14px");
    await page.screenshot({
      path: info.outputPath(`compact-empty-${viewport.width}.png`),
    });
    await input.fill("fixture:chat:layout");
    await input.press("Enter");
    await expect(page.locator(".message.assistant pre")).toBeVisible();
    await input.fill("fixture:chat:slow");
    await input.press("Enter");
    await expect(
      page.getByRole("button", { name: "停止生成", exact: true }),
    ).toBeVisible();
    await input.fill(
      "多行需求与代码参考 ".repeat(25) + "\n继续补充细节\n".repeat(40),
    );
    await page
      .getByRole("button", { name: "展开多行输入", exact: true })
      .click();
    const reference = await page.screenshot();
    await choose(page, [
      { name: "界面参考.png", mimeType: "image/png", buffer: reference },
      file("需求说明.md"),
      file("source.ts"),
      file("styles.css"),
      file("long-reference-".repeat(10) + ".js"),
    ]);
    for (const name of ["发送消息", "停止生成"]) {
      const control = page.getByRole("button", { name, exact: true });
      await expect(control).toBeVisible();
      const box = (await control.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(viewport.width);
    expect(
      await input.evaluate(
        (element) => element.scrollHeight > element.clientHeight,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`chat-${viewport.width}.png`),
    });
    await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
    for (const name of ["会话列表", "移动聊天窗口", "查看对话", "停止生成", "收起多行输入", "发送消息"]) {
      const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    }
    await page.screenshot({ path: info.outputPath(`collapsed-busy-${viewport.width}.png`) });
    await page.getByRole("button", { name: "查看对话", exact: true }).click();
    await page.getByRole("button", { name: "停止生成", exact: true }).click();
    const { task } = await (await request.post("/__test/live/setup")).json();
    const session = await (
      await request.post("/api/sessions", { data: { taskId: task.id } })
    ).json();
    await selectSession(page, session.id, "task");
    await expect(
      page.getByRole("button", { name: "暂停任务", exact: true }),
    ).toBeVisible();
    await expect(thinkingButton(page)).toHaveCount(0);
    await input.fill("Task 执行细节\n".repeat(30));
    await page
      .getByRole("button", { name: "展开多行输入", exact: true })
      .click();
    await choose(page, [file("task-reference.md"), file("task-source.ts")]);
    const pause = page.getByRole("button", { name: "暂停任务", exact: true });
    for (const name of ["移动聊天窗口", "会话列表", "折叠聊天", "最大化聊天"]) {
      const control = page.getByRole("button", { name, exact: true });
      await expect(control).toBeVisible();
      const box = (await control.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
    await expect(pause).toBeVisible();
    const pauseBox = (await pause.boundingBox())!;
    expect(pauseBox.y + pauseBox.height).toBeLessThanOrEqual(viewport.height);
    await page.keyboard.press("Tab");
    await pause.focus();
    expect(
      await pause.evaluate((element) => getComputedStyle(element).outlineStyle),
    ).toBe("solid");
    await page.screenshot({
      path: info.outputPath(`chat-task-${viewport.width}.png`),
    });
    await request.post(`/api/tasks/${task.id}/pause`);
    await request.post(`/api/sessions/${main.id}/stop`);
    expect(errors).toEqual([]);
  });
}

for (const width of [1280, 360]) {
  test(`collapsed input accepts one click and keeps tool focus separate at ${width}px`, async ({ page, request }, info) => {
    await page.setViewportSize({ width, height: 720 });
    await openMain(page, request);
    const input = page.getByRole("textbox", { name: "输入消息" });
    const thinking = thinkingButton(page);
    await expect(thinking).toBeEnabled();
    await openSessions(page);
    await expect(
      page.getByRole("complementary", { name: "会话列表" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
    await expect(
      page.getByRole("complementary", { name: "会话列表" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "会话列表", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("button", { name: "查看对话", exact: true })).toBeVisible();
    await expect(page.locator(".deck-head, .latest-bubble")).toHaveCount(0);
    const composer = page.locator(".composer");
    const frame = (await composer.boundingBox())!;
    const text = (await input.boundingBox())!;
    expect(frame.height).toBeLessThanOrEqual(84);
    const corners = await composer.evaluate((el) => {
      const c = getComputedStyle(el);
      return [c.borderTopLeftRadius, c.borderTopRightRadius, c.borderBottomLeftRadius, c.borderBottomRightRadius];
    });
    expect(new Set(corners).size).toBe(1);
    expect(corners[0]).not.toBe("0px");
    await page.screenshot({ path: info.outputPath(`collapsed-${width}.png`) });
    for (const point of [
      { x: text.x + 40, y: text.y + 10 },
      { x: frame.x + 40, y: frame.y + 3 },
      { x: frame.x + 3, y: text.y + 10 },
      { x: text.x + 40, y: text.y + text.height + 2 },
    ]) {
      await input.fill("");
      await page.getByRole("heading", { level: 1 }).click();
      await page.mouse.click(point.x, point.y);
      await expect(input).toBeFocused();
      await page.keyboard.type("direct");
      await expect(input).toHaveJSProperty("textContent", "direct");
      await expect(page.getByLabel("聊天消息", { exact: true })).toHaveCount(0);
    }
    await page.getByRole("heading", { level: 1 }).click();
    const idle = await composer.evaluate(el => getComputedStyle(el).borderColor);
    const writes: string[] = [];
    page.on("request", r => { if (r.method() === "POST") writes.push(r.url()); });
    await thinking.focus();
    const next = (await thinking.textContent()) === "中" ? "高" : "中";
    await thinking.click();
    const menu = page.getByRole("menu", { name: "Main 思考强度", exact: true });
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    await menu.getByRole("menuitemradio", { name: next, exact: true }).click();
    await expect(thinking).toHaveText(next);
    expect(await composer.evaluate(el => getComputedStyle(el).borderColor)).toBe(idle);
    await expect(page.getByLabel("聊天消息", { exact: true })).toHaveCount(0);
    expect(writes.every(url => url.endsWith("/api/main/settings"))).toBe(true);
    await page.getByRole("button", { name: "展开多行输入", exact: true }).click();
    await expect(input).toBeFocused();
    await expect(page.getByLabel("聊天消息", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "查看对话", exact: true }).click();
    await expect(page.getByLabel("聊天消息", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
    await input.fill("fixture:chat:direct-send");
    await input.press("Enter");
    await expect(page.getByLabel("聊天消息", { exact: true })).toBeVisible();
    await expect(page.locator(".message.user").last()).toContainText("fixture:chat:direct-send");
    await page.screenshot({ path: info.outputPath(`direct-input-${width}.png`) });
  });

  test(`window controls preserve conversation and stay bounded at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 720 });
    await openMain(page, request);
    const input = page.getByRole("textbox", { name: "输入消息" });
    await input.fill("窗口操作保留的草稿");
    const writes: string[] = [];
    page.on("request", r => { if (r.method() === "POST") writes.push(r.url()); });
    const deck = page.getByRole("region", { name: "聊天指挥台" });
    const drag = async (selector: import("@playwright/test").Locator, dy: number) => {
      const box = (await selector.boundingBox())!;
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y); await page.mouse.down();
      await page.mouse.move(x, y + dy, { steps: 5 }); await page.mouse.up();
    };
    for (const expanded of [false, true]) {
      if (!expanded) await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
      else await page.getByRole("button", { name: "查看对话", exact: true }).click();
      const before = (await deck.boundingBox())!;
      await drag(page.getByRole("button", { name: "移动聊天窗口", exact: true }), -30);
      await expect.poll(async () => (await deck.boundingBox())!.y).toBeLessThan(before.y - 20);
      await expect(page.getByLabel("聊天消息", { exact: true })).toHaveCount(expanded ? 1 : 0);
      await expect(input).toHaveJSProperty("textContent", "窗口操作保留的草稿");
    }
    const beforeResize = (await deck.boundingBox())!.height;
    await drag(page.locator(".deck-resize"), -30);
    await expect.poll(async () => (await deck.boundingBox())!.height).toBeGreaterThan(beforeResize + 20);
    await page.getByRole("button", { name: "最大化聊天", exact: true }).click();
    await expect.poll(async () => (await deck.boundingBox())!.height).toBeGreaterThan(beforeResize + 40);
    await page.getByRole("button", { name: "最大化聊天", exact: true }).click();
    await expect.poll(async () => (await deck.boundingBox())!.height).toBe(420);
    await drag(page.getByRole("button", { name: "移动聊天窗口", exact: true }), -1200);
    const bounded = (await deck.boundingBox())!;
    expect(bounded.y).toBeGreaterThanOrEqual(7);
    expect(bounded.x).toBeGreaterThanOrEqual(0);
    expect(bounded.x + bounded.width).toBeLessThanOrEqual(width);
    expect(bounded.y + bounded.height).toBeLessThanOrEqual(720);
    await expect(input).toHaveJSProperty("textContent", "窗口操作保留的草稿");
    expect(writes).toEqual([]);
  });
}

test("session avatars resolve the corresponding lead and update with real execution records", async ({ page, request }) => {
  const main = await openMain(page, request);
  const anotherMain = await (await request.post("/api/sessions", { data: { name: "头像会话 B" } })).json() as ChatSession;
  const { task, other } = await (await request.post("/__test/live/setup")).json();
  const taskSession = await (await request.post("/api/sessions", { data: { taskId: task.id } })).json() as ChatSession;
  const otherSession = await (await request.post("/api/sessions", { data: { taskId: other.id } })).json() as ChatSession;
  await page.getByRole("textbox", { name: "输入消息" }).fill("Main 的独立草稿");
  const row = (id: string) => page.locator(`button[data-session-id="${id}"]`),
    header = page.locator(".deck-identity");
  const openPicker = async (category: "main" | "task") => {
    await openSessions(page);
    await sessionTab(page, category).click();
  };
  await openPicker("main");
  await expect(row(main.id).getByRole("img", { name: "Main 头像", exact: true })).toBeVisible();
  const mainStyle = await header.locator(".pixel-avatar").getAttribute("style"),
    anotherStyle = await row(anotherMain.id).locator(".pixel-avatar").getAttribute("style");
  await row(anotherMain.id).click();
  await expect(header.locator(".pixel-avatar")).toHaveAttribute("style", anotherStyle!);
  await openPicker("main");
  await row(main.id).click();
  await expect(header.locator(".pixel-avatar")).toHaveAttribute("style", mainStyle!);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent", "Main 的独立草稿");
  await openPicker("task");
  await expect(row(taskSession.id).getByRole("img", { name: "TaskLead 身份未记录" })).toBeVisible();
  await row(taskSession.id).click();
  await expect(header.getByRole("img", { name: "TaskLead 身份未记录" })).toBeVisible();
  const record = async (taskId: string, data: Record<string, unknown>) => {
    const response = await request.post(`/__test/live/${taskId}/identity`, { data });
    expect(response.ok()).toBe(true);
  };
  const current = { id: `${task.id}-current`, name: "Current Lead", role: "taskLead", status: "running", createdAt: "2026-01-01T00:00:00Z" };
  await record(task.id, current);
  await record(task.id, { id: `${task.id}-history`, name: "Recent Lead", role: "taskLead", status: "completed", createdAt: "2026-02-01T00:00:00Z" });
  await record(task.id, { id: `${task.id}-worker`, name: "Wrong Worker", role: "worker", status: "running", createdAt: "2026-03-01T00:00:00Z" });
  await record(task.id, { id: `${task.id}-foreign-session`, name: "Wrong Session", role: "taskLead", status: "running", sessionId: main.id, createdAt: "2026-04-01T00:00:00Z" });
  await record(other.id, { id: `${other.id}-lead`, name: "Other Lead", role: "taskLead", status: "running", createdAt: "2026-05-01T00:00:00Z" });
  await expect(header.getByRole("img", { name: "Current Lead 头像" })).toBeVisible();
  await openPicker("task");
  await expect(row(taskSession.id).getByRole("img", { name: "Current Lead 头像" })).toBeVisible();
  await expect(row(otherSession.id).getByRole("img", { name: "Other Lead 头像" })).toBeVisible();
  await page.getByRole("button", { name: "关闭会话列表", exact: true }).click();
  await request.post(`/__test/live/${task.id}/action`, { data: { role: "taskLead", label: "Current lead log" } });
  const logAvatar = page.locator(`.task-card[data-task-id="${task.id}"] .card-log .pixel-avatar`);
  await expect(logAvatar).toBeVisible();
  await expect(header.locator(".pixel-avatar")).toHaveAttribute("style", (await logAvatar.getAttribute("style"))!);
  await record(task.id, { ...current, status: "completed" });
  await expect(header.getByRole("img", { name: "Recent Lead 头像" })).toBeVisible();
  await openPicker("task");
  await expect(row(taskSession.id).getByRole("img", { name: "Recent Lead 头像" })).toBeVisible();
  await sessionTab(page, "main").click();
  await row(main.id).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("textContent", "Main 的独立草稿");
});

test("floating title and toolbar dragging stay bounded without taking over editing", async ({ page, request }) => {
  await openMain(page, request, "浮动移动区域");
  const input = page.getByRole("textbox", { name: "输入消息" });
  await expect(thinkingButton(page)).toBeEnabled();
  await input.fill("移动与编辑分别保留");
  await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
  const deck = page.getByRole("region", { name: "聊天指挥台" });
  const writes: string[] = [];
  page.on("request", r => { if (r.method() === "POST") writes.push(r.url()); });
  const context = (await page.locator(".composer-tools").boundingBox())!, actions = (await page.locator(".composer-actions").boundingBox())!;
  let before = (await deck.boundingBox())!;
  const x = (context.x + context.width + actions.x) / 2, y = context.y + context.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + 80, y - 50, { steps: 5 }); await page.mouse.up();
  let after = (await deck.boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(80, 0); expect(after.y - before.y).toBeCloseTo(-50, 0);
  await expect(page.getByLabel("聊天消息", { exact: true })).toHaveCount(0);
  const grip = page.getByRole("button", { name: "移动聊天窗口", exact: true });
  await grip.focus(); before = (await deck.boundingBox())!; await grip.press("ArrowLeft");
  expect((await deck.boundingBox())!.x - before.x).toBeCloseTo(-10, 0);
  await page.getByRole("button", { name: "查看对话", exact: true }).click();
  const title = (await page.locator(".chat-title-drag").boundingBox())!;
  before = (await deck.boundingBox())!;
  await page.mouse.move(title.x + title.width * .65, title.y + title.height / 2); await page.mouse.down();
  await page.mouse.move(title.x + title.width * .65 - 60, title.y + title.height / 2 + 40, { steps: 5 }); await page.mouse.up();
  after = (await deck.boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(-60, 0); expect(after.y - before.y).toBeCloseTo(40, 0);
  const handle = (await grip.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
  await page.mouse.move(-1000, -1000, { steps: 5 }); await page.mouse.up();
  after = (await deck.boundingBox())!;
  const headerBottom = (await page.locator(".project-header").boundingBox())!.height;
  expect(after.x).toBeGreaterThanOrEqual(7); expect(after.y).toBeGreaterThanOrEqual(headerBottom + 7);
  await page.mouse.move(600, 600); expect((await deck.boundingBox())!.x).toBeCloseTo(after.x, 0);
  before = (await deck.boundingBox())!;
  await input.click();
  expect((await deck.boundingBox())!.x).toBeCloseTo(before.x, 0);
  await expect(input).toHaveJSProperty("textContent", "移动与编辑分别保留");
  expect(writes).toEqual([]);
});

test("collapsed floating grip supports touch movement", async ({ browser, request, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 768, height: 900 }, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage(); await openMain(page, request, "触屏移动");
    await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
    const deck = page.getByRole("region", { name: "聊天指挥台" }), grip = page.getByRole("button", { name: "移动聊天窗口", exact: true });
    const before = (await deck.boundingBox())!, r = (await grip.boundingBox())!;
    const cdp = await context.newCDPSession(page), x = r.x + r.width / 2, y = r.y + r.height / 2;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - 60 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(async () => (await deck.boundingBox())!.y).toBeLessThan(before.y - 50);
    await expect(page.getByLabel("聊天消息", { exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});

test("top-positioned compact Chat stays below the header when a background reply changes its height", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const session = await openMain(page, request, "贴顶状态变化");
  await expect(thinkingButton(page)).toBeEnabled();
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("后台回复期间保留草稿");
  await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
  const deck = page.getByRole("region", { name: "聊天指挥台" });
  const grip = (await page.getByRole("button", { name: "移动聊天窗口", exact: true }).boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2); await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, -1000, { steps: 5 }); await page.mouse.up();
  const headerBottom = (await page.locator(".project-header").boundingBox())!.height;
  const idle = (await deck.boundingBox())!;
  expect(idle.y).toBeCloseTo(headerBottom + 8, 0);
  try {
    // Start through the existing API so Chat is already compact when busy changes.
    await request.post(`/api/sessions/${session.id}/messages`, { data: { content: "fixture:chat:slow" } });
    await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
    await expect(page.getByLabel("聊天消息", { exact: true })).toHaveCount(0);
    await expect.poll(async () => (await deck.boundingBox())!.y).toBeGreaterThanOrEqual(headerBottom + 7);
    expect((await deck.boundingBox())!.height).toBeGreaterThan(idle.height);
    const text = (await input.boundingBox())!;
    expect(text.y).toBeGreaterThan(headerBottom);
    expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".project-header"), { x: text.x + 20, y: text.y + 4 })).toBe(false);
    await expect(input).toHaveJSProperty("textContent", "后台回复期间保留草稿");
  } finally { await request.post(`/api/sessions/${session.id}/stop`); }
});

for (const target of ["main", "task"] as const) {
  test(`${target} conversation header keeps window controls separate across responsive layouts`, async ({ page, request }) => {
    let session: ChatSession, identity: string;
    if (target === "main") {
      session = await openMain(page, request, "需要保持标题与窗口操作分开的长会话名称".repeat(5));
      identity = "Main";
    } else {
      const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
      session = setup.session;
      identity = `TaskLead · ${setup.task.id.slice(0, 10)}`;
      await page.addInitScript(id => localStorage.setItem("pidone-ui", JSON.stringify({ state: { sessionId: id, expanded: true, height: 420, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })), session.id);
      await page.goto("/");
    }
    const checkHeader = async () => {
      const title = page.locator(".deck-context b"), context = page.locator(".deck-context"), controls = page.locator(".deck-controls"), status = page.locator(".deck-activity");
      await expect(title).toHaveText(identity);
      await expect(title).toHaveAttribute("title", identity);
      const t = (await title.boundingBox())!, c = (await context.boundingBox())!, buttons = (await controls.boundingBox())!, pane = (await page.locator(".command-deck").boundingBox())!;
      expect(t.width).toBeGreaterThan(target === "main" ? 15 : 60);
      expect(t.x + t.width).toBeLessThanOrEqual(c.x + c.width + .5);
      expect(c.x + c.width).toBeLessThanOrEqual(buttons.x);
      expect(buttons.x + buttons.width).toBeLessThanOrEqual(pane.x + pane.width);
      if (await status.isVisible()) {
        const s = (await status.boundingBox())!;
        expect(c.x + c.width).toBeLessThanOrEqual(s.x);
        expect(s.x + s.width).toBeLessThanOrEqual(buttons.x);
      }
    };
    let started = false;
    try {
      for (const busy of [false, true]) {
        if (busy) {
          await request.post(`/api/sessions/${session.id}/messages`, { data: { content: target === "main" ? "fixture:chat:slow" : "fixture:conversation:slow" } });
          started = true;
          await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
        }
        for (const width of [1280, 768, 600, 360]) {
          await page.setViewportSize({ width, height: 720 });
          await checkHeader();
        }
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
        const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
        await divider.focus(); for (let i = 0; i < 3; i++) await divider.press("ArrowLeft");
        await expect(divider).toHaveAttribute("aria-valuenow", "320");
        await checkHeader();
        await page.getByRole("button", { name: "切回浮动", exact: true }).click();
        await checkHeader();
      }
    } finally { if (started) await request.post(`/api/sessions/${session.id}/stop`); }
  });
}

test("minimum-width Task sidebar keeps reply status separate from its full identity", async ({ page, request }) => {
  const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
  await page.addInitScript(id => localStorage.setItem("pidone-ui", JSON.stringify({ state: { sessionId: id, expanded: true, height: 420, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })), setup.session.id);
  await page.goto("/");
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await divider.focus(); for (let i = 0; i < 3; i++) await divider.press("ArrowLeft");
  await expect(divider).toHaveAttribute("aria-valuenow", "320");
  try {
    await request.post(`/api/sessions/${setup.session.id}/messages`, { data: { content: "fixture:conversation:slow" } });
    await expect(page.locator(".deck-activity")).toHaveText("回复中");
    const title = page.locator(".deck-context b");
    const identity = `TaskLead · ${setup.task.id.slice(0, 10)}`;
    await expect(title).toHaveText(identity);
    const region = (await page.locator(".deck-context").boundingBox())!, text = (await title.boundingBox())!, status = (await page.locator(".deck-activity").boundingBox())!, controls = (await page.locator(".deck-controls").boundingBox())!;
    expect(text.x + text.width).toBeLessThanOrEqual(region.x + region.width + .5);
    expect(text.x + text.width).toBeLessThanOrEqual(status.x);
    expect(status.x + status.width).toBeLessThanOrEqual(controls.x);
    await expect(title).toHaveAttribute("title", identity);
  } finally { await request.post(`/api/sessions/${setup.session.id}/stop`); }
  expect((await (await request.get(`/api/tasks/${setup.task.id}`)).json()).status).toBe("paused");
});

test("placement changes preserve the conversation, pending files and existing storage", async ({ page, request }) => {
  const session = await openMain(page, request, "侧栏状态保留", true);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("fixture:chat:layout"); await input.press("Enter");
  await expect(page.locator(".message.assistant pre")).toBeVisible();
  await input.fill("模式切换草稿\n第二行");
  await choose(page, [file("placement-reference.md")]);
  const deck = page.getByRole("region", { name: "聊天指挥台" });
  const geometry = (await deck.boundingBox())!;
  const thinking = await thinkingButton(page).textContent();
  const writes: string[] = [];
  page.on("request", r => { if (r.method() === "POST") writes.push(r.url()); });
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  await expect(input).toHaveJSProperty("innerText", "模式切换草稿\n第二行");
  await expect(page.getByRole("button", { name: "移除附件 placement-reference.md", exact: true })).toBeVisible();
  await expect(page.locator(".message.assistant pre")).toBeVisible();
  await expect(thinkingButton(page)).toHaveText(thinking!);
  await page.getByRole("button", { name: "收起左侧对话", exact: true }).click();
  await expect(page.getByRole("button", { name: "展开左侧对话", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "展开左侧对话", exact: true }).click();
  await expect(input).toBeFocused();
  await page.getByRole("button", { name: "切回浮动", exact: true }).click();
  const restored = (await deck.boundingBox())!;
  expect(restored.x).toBeCloseTo(geometry.x, 0);
  expect(restored.y).toBeCloseTo(geometry.y, 0);
  expect(restored.height).toBeCloseTo(geometry.height, 0);
  expect(writes).toEqual([]);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("pidone-ui")!).state);
  expect(stored.sessionId).toBe(session.id);
  expect(stored.drafts[session.id]).toBe("模式切换草稿\n第二行");
  expect(stored.chatPlacement).toBe("floating");
  expect(stored.sidebarWidth).toBe(380);
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await divider.focus();
  for (let i = 0; i < 3; i++) await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "440");
  await page.reload();
  await expect(page.getByRole("button", { name: "切回浮动", exact: true })).toBeVisible();
  await expect(divider).toHaveAttribute("aria-valuenow", "440");
  await expect(input).toHaveJSProperty("innerText", "模式切换草稿\n第二行");
  await expect(page.locator(".draft-file")).toHaveCount(0);
  await expect(page.locator(".message.assistant pre")).toBeVisible();
  const reopened = await page.context().newPage();
  try {
    await reopened.goto("/");
    await expect(reopened.getByRole("button", { name: "切回浮动", exact: true })).toBeVisible();
    await expect(reopened.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toHaveAttribute("aria-valuenow", "440");
    await expect(reopened.getByRole("textbox", { name: "输入消息" })).toHaveJSProperty("innerText", "模式切换草稿\n第二行");
  } finally {
    await reopened.close();
  }
});

test("wide Chat divider respects viewport limits and restores the saved preference", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const session = await openMain(page, request, "宽度回归", true);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("宽度回归草稿");
  await choose(page, [file("width-reference.md")]);
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await expect(divider).toHaveAttribute("aria-valuenow", "380");
  await expect(divider).toHaveAttribute("aria-valuemax", "864");
  let box = (await divider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 100);
  await page.mouse.down(); await page.mouse.move(1100, box.y + 100); await page.mouse.up();
  await expect(divider).toHaveAttribute("aria-valuenow", "864");
  await divider.focus();
  for (let i = 0; i < 40; i++) await divider.press("ArrowLeft");
  await expect(divider).toHaveAttribute("aria-valuenow", "320");
  for (let i = 0; i < 40; i++) await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "864");
  // Dispatch real Chromium touch input so pointer capture follows the touch path.
  const cdp = await page.context().newCDPSession(page);
  box = (await divider.boundingBox())!;
  const y = Math.round(box.y + 100);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: Math.round(box.x + box.width / 2), y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 700, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(divider).toHaveAttribute("aria-valuenow", "700");
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect(divider).toHaveAttribute("aria-valuenow", "600");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pidone-ui")!).state.sidebarWidth)).toBe(700);
  await page.reload();
  await expect(divider).toHaveAttribute("aria-valuenow", "600");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(divider).toHaveAttribute("aria-valuenow", "700");
  await expect(input).toHaveJSProperty("innerText", "宽度回归草稿");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pidone-ui")!).state.sessionId)).toBe(session.id);
});

test("board scroll remains local and reachable with a long task list", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (let i = 0; i < 12; i++) await request.post("/__test/chat/task", { data: { status: "paused" } });
  const session = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("滚动保留草稿"); await choose(page, [file("scroll-reference.md")]);
  const board = page.locator(".board");
  await expect(board.locator(".task-card").first()).toBeVisible();
  const wide = await board.evaluate(el => ({ client: el.clientWidth, scroll: el.scrollWidth, widths: [...el.querySelectorAll(".column")].map(n => n.getBoundingClientRect().width) }));
  expect(wide.scroll).toBe(wide.client);
  expect(Math.max(...wide.widths) - Math.min(...wide.widths)).toBeLessThan(1);
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await divider.focus(); for (let i = 0; i < 30; i++) await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "864");
  const toolbarBefore = await page.locator(".task-toolbar").boundingBox();
  const deckBefore = await page.locator(".command-deck").boundingBox();
  const metrics = await board.evaluate(el => ({ client: el.clientWidth, scroll: el.scrollWidth, height: el.clientHeight, scrollHeight: el.scrollHeight, bottom: el.getBoundingClientRect().bottom, widths: [...el.querySelectorAll(".column")].map(n => n.getBoundingClientRect().width) }));
  expect(metrics.scroll).toBeGreaterThan(metrics.client);
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.height);
  expect(metrics.bottom).toBeLessThanOrEqual(900);
  expect(Math.min(...metrics.widths)).toBeGreaterThanOrEqual(260);
  expect(Math.max(...metrics.widths) - Math.min(...metrics.widths)).toBeLessThan(1);
  await board.focus();
  for (let i = 0; i < 50; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => board.evaluate(el => Math.abs(el.scrollWidth - el.clientWidth - el.scrollLeft))).toBeLessThanOrEqual(1);
  for (let i = 0; i < 50; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(() => board.evaluate(el => el.scrollLeft)).toBe(0);
  await board.hover();
  await page.mouse.wheel(2000, 0);
  await expect.poll(() => board.evaluate(el => Math.abs(el.scrollWidth - el.clientWidth - el.scrollLeft))).toBeLessThanOrEqual(1);
  expect(await board.evaluate(el => el.scrollTop)).toBe(0);
  expect(await page.locator(".task-toolbar").boundingBox()).toEqual(toolbarBefore);
  expect(await page.locator(".command-deck").boundingBox()).toEqual(deckBefore);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
  await expect(input).toHaveJSProperty("innerText", "滚动保留草稿");
  await expect(page.getByRole("button", { name: "移除附件 scroll-reference.md" })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pidone-ui")!).state.sessionId)).toBe(session.id);
  await page.screenshot({ path: info.outputPath("long-board.png") });
  const trigger = page.locator(".task-search-trigger");
  if (await trigger.isVisible()) await trigger.click();
  const search = page.getByRole("searchbox", { name: "搜索任务" });
  await search.fill("不存在的任务");
  await expect(board.locator(".task-card")).toHaveCount(0);
  await search.fill("");
  if (await page.locator(".close-task-search").isVisible()) await page.locator(".close-task-search").click();
  await page.getByRole("button", { name: "任务演进", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "任务演进" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 360, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByRole("button", { name: "收起左侧对话", exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("left Chat resizes, switches sessions and returns to the board on a narrow screen", async ({ page, request }, info) => {
  const a = await openMain(page, request, "左侧会话 A", true);
  const b = (await (await request.post("/api/sessions", { data: { name: "左侧会话 B" } })).json()) as ChatSession;
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("A 的草稿"); await choose(page, [file("a-layout.md")]);
  await expect(page.locator(".command-deck.docked-chat")).toHaveCount(0);
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  const deck = page.getByRole("region", { name: "聊天指挥台" });
  const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  expect((await deck.boundingBox())!.width).toBe(380);
  await divider.focus(); await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "400");
  const box = (await divider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 100); await page.mouse.down();
  await page.mouse.move(440, box.y + 100, { steps: 5 }); await page.mouse.up();
  await expect(divider).toHaveAttribute("aria-valuenow", "440");
  expect((await page.locator(".task-area").boundingBox())!.x).toBe(440);
  await page.getByRole("button", { name: "收起左侧对话", exact: true }).focus();
  const resizing = (await divider.boundingBox())!;
  await page.mouse.move(resizing.x + resizing.width / 2, resizing.y + 100); await page.mouse.down();
  await page.keyboard.press("Enter");
  await expect(page.locator("body")).not.toHaveClass(/chat-resizing/);
  await page.mouse.up();
  await page.getByRole("button", { name: "展开左侧对话", exact: true }).click();
  await expect(divider).toHaveAttribute("aria-valuenow", "440");
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.locator(`button[data-session-id="${b.id}"]`).click();
  await expect(page.getByRole("complementary", { name: "会话列表" })).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveJSProperty("textContent", ""); await input.fill("B 的草稿");
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.locator(`button[data-session-id="${a.id}"]`).click();
  await expect(input).toHaveJSProperty("textContent", "A 的草稿");
  await expect(page.getByRole("button", { name: "移除附件 a-layout.md" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("left-chat-1440.png") });
  await page.setViewportSize({ width: 1280, height: 720 });
  expect((await deck.boundingBox())!.x).toBe(0);
  await page.setViewportSize({ width: 360, height: 720 });
  await expect(page.locator(".task-area")).toBeHidden();
  expect((await deck.boundingBox())!.width).toBe(360);
  await input.fill("长草稿\n".repeat(30));
  await choose(page, [file("two-long-file-name.md"), file("three-long-file-name.ts"), file("four-long-file-name.css"), file("five-long-file-name.txt")]);
  await page.getByRole("button", { name: "展开多行输入", exact: true }).click();
  for (const name of ["切回浮动", "收起左侧对话", "发送消息", "收起多行输入"]) {
    const r = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.width).toBeLessThanOrEqual(360);
    expect(r.y).toBeGreaterThanOrEqual(0); expect(r.y + r.height).toBeLessThanOrEqual(720);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.screenshot({ path: info.outputPath("left-chat-360-large-draft.png") });
  await page.getByRole("button", { name: "收起左侧对话", exact: true }).click();
  await expect(page.locator(".task-area")).toBeVisible();
  await expect(page.getByRole("button", { name: "展开左侧对话", exact: true })).toBeFocused();
  expect(await page.locator(".chat-rail").innerText()).toBe("");
  await page.getByRole("button", { name: "展开左侧对话", exact: true }).click();
  await expect.poll(() => input.evaluate((element) => (element as HTMLElement).innerText.trimEnd())).toBe("长草稿\n".repeat(30).trimEnd());
  await expect(page.locator(".draft-file")).toHaveCount(5);
  await page.reload();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pidone-ui")!).state.sidebarWidth)).toBe(440);
  await expect(page.getByRole("button", { name: "切回浮动", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(divider).toHaveAttribute("aria-valuenow", "440");
  expect((await page.locator(".task-area").boundingBox())!.x).toBe(440);
  await page.getByRole("button", { name: "收起左侧对话", exact: true }).click();
  await page.reload();
  await expect(page.locator(".chat-rail")).toBeVisible();
  await expect(page.locator(".task-area")).toBeVisible();
  await page.getByRole("button", { name: "展开左侧对话", exact: true }).click();
  await expect(divider).toHaveAttribute("aria-valuenow", "440");
  await page.getByRole("button", { name: "切回浮动", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "嵌入左侧", exact: true })).toBeVisible();
  await expect(divider).toHaveCount(0);
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  await expect(divider).toHaveAttribute("aria-valuenow", "440");
});

test("placement and D1 toolbar operations do not stop an in-flight Main response", async ({ page, request }) => {
  const session = await openMain(page, request, "侧栏运行中");
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("fixture:chat:slow"); await input.press("Enter");
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
  const writes: string[] = [];
  page.on("request", r => { if (r.method() === "POST") writes.push(r.url()); });
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  await page.getByRole("button", { name: "收起左侧对话", exact: true }).click();
  await page.getByRole("button", { name: "以浮动方式打开对话", exact: true }).click();
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
  expect(writes).toEqual([]);
  expect((await (await request.get("/api/snapshot")).json()).busySessionIds).toContain(session.id);
  await input.fill("下一条草稿");
  await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
  await page.setViewportSize({ width: 360, height: 720 });
  const names: Array<string | null> = [],
    thinkingLabel = await thinkingButton(page).getAttribute("aria-label");
  await input.focus();
  for (let i = 0; i < 9; i++) { await page.keyboard.press("Tab"); names.push(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null)); }
  expect(names).toEqual(["移动聊天窗口", "嵌入左侧", "会话列表", "查看对话", "选择文件", thinkingLabel, "展开多行输入", "停止生成", "发送消息"]);
  for (const name of ["停止生成", "发送消息"]) {
    const r = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(r.x + r.width).toBeLessThanOrEqual(360); expect(r.y + r.height).toBeLessThanOrEqual(720);
  }
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toHaveCount(0);
  await expect(input).toHaveJSProperty("textContent", "下一条草稿");
});

test("left Task details and target cards keep existing conversation entry paths", async ({ page, request }) => {
  await openMain(page, request, "侧栏入口", true);
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  await page.getByRole("textbox", { name: "输入消息" }).fill("侧栏中的待确认目标");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("button", { name: "确认目标并执行", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "收起左侧对话", exact: true }).click();
  const before = (await (await request.get("/api/snapshot")).json()) as Snapshot;
  await page.reload();
  await expect(page.locator(".command-deck.docked-chat")).toBeVisible();
  await expect(page.getByRole("button", { name: "确认目标并执行", exact: true })).toBeVisible();
  expect(((await (await request.get("/api/snapshot")).json()) as Snapshot).tasks.length).toBe(before.tasks.length);
  await page.getByRole("button", { name: "收起左侧对话", exact: true }).click();
  const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
  await page.locator(`.task-card[data-task-id="${setup.task.id}"]`).click();
  await page.getByRole("button", { name: "与 TaskLead 对话", exact: true }).click();
  await expect(page.locator(".command-deck.docked-chat")).toBeVisible();
  await expect(page.locator(".deck-context")).toContainText(setup.task.id.slice(0, 10));
  await expect(thinkingButton(page)).toHaveCount(0);
  await page.getByRole("textbox", { name: "输入消息" }).fill("fixture:conversation:slow");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  expect((await (await request.get(`/api/tasks/${setup.task.id}`)).json()).status).toBe("paused");
});

test("complete history retains read failure feedback and retry", async ({ page, request }) => {
  let fail = true;
  await page.route(/\/api\/sessions\/[^/]+\/messages$/, route =>
    route.request().method() === "GET" && fail
      ? route.fulfill({ status: 500, json: { message: "受控读取失败" } })
      : route.continue(),
  );
  await openMain(page, request);
  await expect(page.getByRole("alert")).toContainText("消息读取失败：受控读取失败");
  fail = false;
  await page.getByRole("button", { name: "重新读取", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "从一个交付目标开始。", exact: true })).toBeVisible();
});

for (const target of ["main", "taskLead"] as const) {
  test(`Skill candidates stay in the ${target} role scope and support compact selection`, async ({ page, request }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const prefix = `popup-${target === "main" ? "main" : "lead"}`;
    const createSkill = async (name: string, description: string) => {
      const response = await request.post("/api/agent-resources/skills", { data: { name, description } });
      expect(response.ok()).toBeTruthy();
      return response.json();
    };
    const longName = `${prefix}-${"a".repeat(40)}`;
    const first = await createSkill(longName, "A very long description ".repeat(20));
    const second = await createSkill(`${prefix}-second`, "Second selected description");
    const other = await createSkill(`${prefix}-other-role`, "Other role description");
    const unselected = await createSkill(`${prefix}-unselected`, "Not selected description");
    for (const [skill, role] of [[first, target], [second, target], [other, target === "main" ? "taskLead" : "main"]] as const) {
      const response = await request.post(`/api/agent-resources/roles/${role}/skills`, { data: { skillId: skill.id, selected: true, expectedVersion: skill.selectionVersion } });
      expect(response.ok()).toBeTruthy();
    }
    let session: ChatSession;
    if (target === "main") session = await openMain(page, request);
    else {
      const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
      session = setup.session;
      await openStoredSession(page, session);
    }
    const input = page.getByRole("textbox", { name: "输入消息" });
    const menu = page.getByRole("listbox", { name: "输入候选" });
    let sends = 0;
    page.on("request", event => { if (event.method() === "POST" && event.url().endsWith(`/sessions/${session.id}/messages`)) sends++; });
    await input.fill(`$${prefix}`);
    await expect(menu.getByRole("option")).toHaveCount(2);
    await expect(menu).toContainText(first.name);
    await expect(menu).toContainText(second.name);
    await expect(menu).not.toContainText(other.name);
    await expect(menu).not.toContainText(unselected.name);
    await expect(menu.locator(".chat-candidates-title")).toHaveCount(0);
    await expect(menu.locator(":scope > :not([role=option])")).toHaveCount(0);
    const longOption = menu.getByRole("option", { name: new RegExp(longName) });
    const geometry = await longOption.evaluate(element => {
      const name = element.querySelector("strong")!, description = element.querySelector("small")!;
      const box = element.getBoundingClientRect(), nameBox = name.getBoundingClientRect(), descriptionBox = description.getBoundingClientRect();
      return { right: box.right, nameBottom: nameBox.bottom, descriptionTop: descriptionBox.top, nameOverflow: name.scrollWidth > name.clientWidth, descriptionOverflow: description.scrollWidth > description.clientWidth, ellipsis: getComputedStyle(name).textOverflow === "ellipsis" && getComputedStyle(description).textOverflow === "ellipsis" };
    });
    expect(geometry.right).toBeLessThanOrEqual(360);
    expect(geometry.descriptionTop).toBeGreaterThanOrEqual(geometry.nameBottom);
    expect(geometry.nameOverflow && geometry.descriptionOverflow && geometry.ellipsis).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(menu.getByRole("option", { selected: true })).toHaveCount(1);
    await input.press("ArrowDown");
    const selectedText = await menu.getByRole("option", { selected: true }).locator("strong").innerText();
    await input.press("Enter");
    await expect(input.locator(".chat-reference")).toHaveText(`$${selectedText}`);
    expect(sends).toBe(0);
    await input.fill(`$${prefix}-second`);
    await expect(menu.getByRole("option")).toHaveCount(1);
    await input.press("Tab");
    await expect(input.locator(".chat-reference")).toHaveText(`$${second.name}`);
    await input.fill(`$${prefix}-second`);
    await expect(menu.getByRole("option")).toHaveCount(1);
    await menu.getByRole("option").click();
    await expect(input.locator(".chat-reference")).toHaveText(`$${second.name}`);
    await input.fill(`$${prefix}-other`);
    await expect(menu).toContainText("没有匹配的候选");
    await input.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(input).toHaveJSProperty("textContent", `$${prefix}-other`);
    await input.fill(`$${prefix}-second`);
    await expect(menu.getByRole("option")).toHaveCount(1);
    await input.dispatchEvent("compositionstart", { data: "中文" });
    await input.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true, cancelable: true });
    await expect(input.locator(".chat-reference")).toHaveCount(0);
    await expect(menu).toBeVisible();
    expect(sends).toBe(0);
    await input.dispatchEvent("compositionend", { data: "中文" });
  });
}

test("Skill candidate search errors remain visible without menu chrome", async ({ page, request }) => {
  await openMain(page, request);
  await page.route("**/candidates?kind=skill&*", route => route.fulfill({ status: 500, json: { message: "failed" } }));
  await page.getByRole("textbox", { name: "输入消息" }).fill("$failure");
  const menu = page.getByRole("listbox", { name: "输入候选" });
  await expect(menu).toHaveText("候选搜索不可用");
  await expect(menu.locator(".chat-candidates-title")).toHaveCount(0);
});

test("inline file and Skill references survive reload and send together", async ({ page, request }) => {
  const session = await openMain(page, request, "Shortcut test", true);
  const skill = await (await request.post("/api/agent-resources/skills", { data: { name: "shortcut-review", description: "Review the current change." } })).json();
  await request.post("/api/agent-resources/roles/main/skills", { data: { skillId: skill.id, selected: true, expectedVersion: skill.selectionVersion } });
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("请看 ");
  await input.pressSequentially("@READ");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText("README.md");
  await input.press("Enter");
  await input.pressSequentially(" 和 $shortcut");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText("shortcut-review");
  await input.press("Enter");
  await expect(input.locator(".chat-reference")).toHaveCount(2);
  await page.reload();
  await expect(input.locator(".chat-reference")).toHaveCount(2);
  await choose(page, [file("reference.txt")]);
  const posted = page.waitForRequest((event) => event.method() === "POST" && event.url().endsWith(`/sessions/${session.id}/messages`));
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const body = (await posted).postDataJSON();
  expect(body.references).toHaveLength(2);
  expect(body.attachments).toHaveLength(1);
  await expect(input).toHaveJSProperty("textContent", "");
  const messages = await (await request.get(`/api/sessions/${session.id}/messages`)).json();
  expect(messages.some((message: { content: string }) => message.content.includes("@README.md") && message.content.includes("$shortcut-review"))).toBe(true);
});

test("inline references can be inserted in the middle and removed atomically", async ({ page, request }) => {
  await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("前文 后文");
  const point = await input.evaluate((element) => {
    const range = document.createRange();
    range.setStart(element.firstChild!, 3);
    range.setEnd(element.firstChild!, 4);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + 1, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await input.pressSequentially("@READ");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText("README.md");
  await input.press("Enter");
  await expect(input).toHaveJSProperty("textContent", "前文 @README.md后文");
  await expect(input.locator(".chat-reference")).toHaveCount(1);
  await input.press("Backspace");
  await expect(input.locator(".chat-reference")).toHaveCount(0);
  await expect(input).toHaveJSProperty("textContent", "前文 后文");
});

test("slash shortcuts open existing workbench actions and preserve other input", async ({ page, request }) => {
  const session = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  const sent: string[] = [];
  page.on("request", (event) => { if (event.method() === "POST" && event.url().endsWith(`/sessions/${session.id}/messages`)) sent.push(event.postData()!); });
  await input.fill("/ne");
  await input.press("Tab");
  await expect(input).toHaveJSProperty("textContent", "/new");
  await input.press("Escape");
  await input.fill("/model other text");
  await input.press("Enter");
  await expect(page.getByRole("alert")).toContainText("单独执行");
  await expect(input).toHaveJSProperty("textContent", "/model other text");
  await input.fill("/resume");
  await input.press("Enter");
  await expect(page.getByRole("complementary", { name: "会话列表" })).toBeVisible();
  expect(sent).toHaveLength(0);
});

test("reference drafts stay with their session through rejection and delayed acceptance", async ({ page, request }) => {
  const first = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("@READ");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText("README.md");
  await input.press("Enter");
  let release!: () => void;
  let gate = new Promise<void>((resolve) => { release = resolve; });
  let reject = true;
  await page.route(`**/api/sessions/${first.id}/messages`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await gate;
    return reject ? route.fulfill({ status: 400, json: { message: "引用已失效" } }) : route.continue();
  });
  await input.press("Enter");
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  await input.fill("第二个草稿");
  release();
  await selectSession(page, first.id, "main");
  await expect(page.getByRole("alert")).toContainText("引用已失效");
  await expect(input.locator(".chat-reference")).toHaveCount(1);
  reject = false;
  gate = new Promise<void>((resolve) => { release = resolve; });
  await input.press("Enter");
  await input.pressSequentially(" 新内容");
  release();
  await expect(input).toContainText("新内容");
  await expect(input.locator(".chat-reference")).toHaveCount(1);
});

test("shortcut menu supports dismissal, commands, and legacy slash messages", async ({ page, request }) => {
  const session = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("/mo");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toBeVisible();
  await input.press("Escape");
  await expect(page.getByRole("listbox", { name: "输入候选" })).toHaveCount(0);
  await expect(input).toHaveJSProperty("textContent", "/mo");
  await input.fill("/model");
  await input.press("Enter");
  await expect(page.getByRole("dialog", { name: "设置" })).toBeVisible();
  await page.keyboard.press("Escape");
  await input.fill("/thinking");
  await input.press("Enter");
  await expect(page.getByRole("menu", { name: "Main 思考强度" })).toBeVisible();
  await page.keyboard.press("Escape");
  await input.fill("/custom-command");
  const posted = page.waitForRequest((event) => event.method() === "POST" && event.url().endsWith(`/sessions/${session.id}/messages`));
  await input.press("Enter");
  expect((await posted).postDataJSON().content).toBe("/custom-command");
});

for (const layout of ["compact", "expanded", "left"] as const) {
  test(`shortcut candidates remain usable at 360px in ${layout} layout`, async ({ page, request }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openMain(page, request);
    if (layout === "compact") await page.getByRole("button", { name: "折叠聊天" }).click();
    if (layout === "left") await page.getByRole("button", { name: "嵌入左侧" }).click();
    const input = page.getByRole("textbox", { name: "输入消息" });
    await input.fill("@READ");
    const option = page.getByRole("option", { name: /README.md/ });
    await expect(option).toBeVisible();
    await option.click();
    await expect(input.locator(".chat-reference")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "发送消息", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("Tab completes new and Enter opens a new Main without sending", async ({ page, request }) => {
  const session = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("/ne");
  await input.press("Tab");
  await input.press("Enter");
  await expect.poll(async () => ((await (await request.get("/api/snapshot")).json()) as Snapshot).sessions.filter((item) => item.target === "main").length).toBeGreaterThan(1);
  await expect(input).toHaveJSProperty("textContent", "");
  expect(await (await request.get(`/api/sessions/${session.id}/messages`)).json()).toEqual([]);
});

for (const target of ["main", "taskLead"] as const) {
  test(`actual ${target} Chat delivers references and attachment to its Agent`, async ({ page, request }) => {
    const skill = await (await request.post("/api/agent-resources/skills", { data: { name: `acceptance-${target === "main" ? "main" : "lead"}`, description: `Acceptance instruction for ${target}` } })).json();
    await request.post(`/api/agent-resources/roles/${target}/skills`, { data: { skillId: skill.id, selected: true, expectedVersion: skill.selectionVersion } });
    let session: ChatSession;
    let taskId: string | null = null;
    if (target === "main") session = await openMain(page, request, "Reference acceptance", true);
    else {
      const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
      session = setup.session; taskId = setup.task.id;
      await page.addInitScript((id) => { if (!localStorage.getItem("pidone-ui")) localStorage.setItem("pidone-ui", JSON.stringify({ state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })); }, session.id);
      await page.goto("/");
    }
    const input = page.getByRole("textbox", { name: "输入消息" });
    await input.fill("请参考 "); await input.pressSequentially("@READ");
    await expect(page.getByRole("option", { name: /README.md/ })).toBeVisible(); await input.press("Enter");
    await input.pressSequentially(` 和 $acceptance-${target === "main" ? "main" : "lead"}`);
    await expect(page.getByRole("listbox", { name: "输入候选" })).toContainText(skill.name); await input.press("Enter");
    await choose(page, [file(`acceptance-${target}.txt`)]);
    await input.press("Enter");
    await expect.poll(async () => (await (await request.get(`/__test/chat/${session.id}/inputs`)).json()).length).toBe(1);
    const [run] = await (await request.get(`/__test/chat/${session.id}/inputs`)).json();
    expect(run).toMatchObject({ sessionId: session.id, taskId, role: target });
    expect(run.text).toContain(`${run.cwd}/README.md`);
    expect(run.text).toContain(`Acceptance instruction for ${target}`);
    expect(run.text).toContain(`acceptance-${target}.txt`);
    await page.reload();
    await expect(page.locator(".message.user").last()).toContainText("@README.md");
    await expect(page.locator(".message.user").last()).toContainText(`$${skill.name}`);
    await expect(page.locator(".message.user").last()).toContainText(`acceptance-${target}.txt`);
  });
}

test("multiline typing preserves the caret and supports a reference on the next line", async ({ page, request }) => {
  const session = await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.click();
  await input.pressSequentially("first");
  await input.press("Shift+Enter");
  await input.pressSequentially("second ");
  await input.pressSequentially("@READ");
  await expect(page.getByRole("option", { name: /README.md/ }).first()).toBeVisible();
  await input.press("Enter");
  await expect(input.locator(".chat-reference")).toHaveCount(1);
  const draft = await page.evaluate((id) => JSON.parse(localStorage.getItem("pidone-ui")!).state.drafts[id], session.id);
  expect(draft).toBe("first\nsecond @README.md");
});

test("auto-growing floating Main composer follows wrapping, paste, deletion and send", async ({ page, request }) => {
  await openMain(page, request);
  await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
  const input = page.getByRole("textbox", { name: "输入消息" });
  const height = () => input.evaluate(element => element.getBoundingClientRect().height);
  const empty = await height();
  await input.fill("短句");
  expect(await height()).toBeCloseTo(empty, 0);
  await input.fill("自然折行内容".repeat(35));
  await expect.poll(height).toBeGreaterThan(empty * 2);
  await expect(page.getByLabel("聊天消息", { exact: true })).toHaveCount(0);
  await input.fill("");
  await input.click();
  await input.evaluate(element => {
    const data = new DataTransfer();
    data.setData("text/plain", "粘贴第一行\n第二行\n第三行\n第四行");
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect.poll(height).toBeGreaterThan(empty * 2);
  await input.fill("短");
  await expect.poll(height).toBeCloseTo(empty, 0);
  await input.press("Shift+Enter");
  await input.pressSequentially("第二行");
  await expect.poll(height).toBeGreaterThan(empty);
  await page.getByRole("button", { name: "展开多行输入", exact: true }).click();
  await expect(input).toHaveJSProperty("textContent", "短\n第二行");
  await page.getByRole("button", { name: "收起多行输入", exact: true }).click();
  await input.press("Enter");
  await expect(input).toHaveJSProperty("textContent", "");
  await expect.poll(height).toBeCloseTo(empty, 0);
});

test("auto-growing narrow floating Main keeps scrolling and stop controls usable", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("fixture:chat:slow");
  await input.press("Enter");
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
  await input.fill("长文内容\n".repeat(100));
  await expect.poll(() => input.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await input.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect.poll(() => input.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  for (const name of ["选择文件", "展开多行输入", "停止生成", "发送消息"]) {
    const button = page.getByRole("button", { name, exact: true });
    await expect(button).toBeEnabled();
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
  }
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await expect(page.getByRole("button", { name: "停止生成", exact: true })).toHaveCount(0);
  await expect(input).toContainText("长文内容");
});

test("auto-growing Task sidebar reflows on resize and keeps narrow toolbar usable", async ({ page, request }) => {
  const setup = await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json();
  await page.addInitScript(id => localStorage.setItem("pidone-ui", JSON.stringify({
    state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0,
  })), setup.session.id);
  await page.goto("/");
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  const input = page.getByRole("textbox", { name: "输入消息" });
  const height = () => input.evaluate(element => element.getBoundingClientRect().height);
  await input.fill("自然折行重排".repeat(25));
  const narrow = await height();
  const divider = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  await divider.focus();
  for (let i = 0; i < 8; i++) await divider.press("ArrowRight");
  await expect.poll(height).toBeLessThan(narrow);
  await page.setViewportSize({ width: 360, height: 720 });
  await input.fill("长文内容\n".repeat(100));
  await expect.poll(() => input.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  const metrics = await input.evaluate(element => ({ before: element.scrollTop, max: element.scrollHeight - element.clientHeight }));
  expect(metrics.max).toBeGreaterThan(0);
  await input.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect.poll(() => input.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  for (const name of ["选择文件", "展开多行输入", "发送消息"]) {
    const button = page.getByRole("button", { name, exact: true });
    await expect(button).toBeEnabled();
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
  }
  await choose(page, [file("narrow.txt")]);
  await expect(page.getByRole("button", { name: "移除附件 narrow.txt" })).toBeVisible();
  await input.fill("短");
  await expect.poll(() => input.evaluate(element => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
});

test("narrow running Task sidebar keeps pause usable with a long draft", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const { task } = await (await request.post("/__test/live/setup")).json();
  const session = await (await request.post("/api/sessions", { data: { taskId: task.id } })).json();
  await openStoredSession(page, session);
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  const input = page.getByRole("textbox", { name: "输入消息" });
  const draft = "正在执行的任务补充内容\n".repeat(100);
  await input.fill(draft);
  await expect.poll(() => input.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await choose(page, [file("running-task.txt")]);
  const pause = page.getByRole("button", { name: "暂停任务", exact: true });
  await expect(pause).toBeEnabled();
  const box = (await pause.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  await expect(input).toContainText("正在执行的任务补充内容");
  await expect(page.getByRole("button", { name: "移除附件 running-task.txt" })).toBeVisible();
  await pause.click();
  await expect.poll(async () => (await (await request.get(`/api/tasks/${task.id}`)).json()).status).toBe("paused");
});

test("pasting multiline text leaves the caret after its final newline", async ({ page, request }) => {
  await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.click();
  await input.evaluate((element) => {
    const data = new DataTransfer();
    data.setData("text/plain", "first\n");
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await input.pressSequentially("second");
  await expect(input).toHaveJSProperty("textContent", "first\nsecond");
});

test("candidate menu stays visible at the top of the viewport and scrolls its keyboard selection", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const session = (await (await request.post("/api/sessions", { data: { name: "菜单位置" } })).json()) as ChatSession;
  await page.addInitScript((id) => localStorage.setItem("pidone-ui", JSON.stringify({ state: { sessionId: id, expanded: false, height: 420, drafts: {}, offset: { x: 0, y: -1000 } }, version: 0 })), session.id);
  await page.route("**/candidates?*", (route) => route.fulfill({ json: Array.from({ length: 15 }, (_, i) => ({ name: `file${i}`, path: `dir/file${i}`, workspace: "/tmp" })) }));
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("@");
  const menu = page.getByRole("listbox", { name: "输入候选" });
  await expect(menu.getByRole("option")).toHaveCount(15);
  const bounds = (await menu.boundingBox())!;
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(720);
  for (let n = 0; n < 10; n++) await input.press("ArrowDown");
  const selected = menu.locator('[role="option"][aria-selected="true"]');
  await expect(selected).toHaveCount(1);
  const option = (await selected.boundingBox())!;
  const visible = (await menu.boundingBox())!;
  expect(option.y).toBeGreaterThanOrEqual(visible.y);
  expect(option.y + option.height).toBeLessThanOrEqual(visible.y + visible.height);
});

test("new command keeps its draft after a failed creation", async ({ page, request }) => {
  await openMain(page, request);
  await page.route("**/api/sessions", (route) => route.request().method() === "POST" ? route.fulfill({ status: 500, json: { message: "创建失败" } }) : route.continue());
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("/new");
  await input.press("Enter");
  await expect(page.getByRole("alert")).toContainText("创建失败");
  await expect(input).toHaveJSProperty("textContent", "/new");
});

test("IME confirmation does not select an open candidate or send", async ({ page, request }) => {
  await openMain(page, request);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("@READ");
  const menu = page.getByRole("listbox", { name: "输入候选" });
  await expect(menu.getByRole("option").first()).toBeVisible();
  let sends = 0;
  page.on("request", (event) => { if (event.method() === "POST" && /\/sessions\/[^/]+\/messages$/.test(event.url())) sends++; });
  await input.dispatchEvent("compositionstart", { data: "中文" });
  await input.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true, cancelable: true });
  expect(sends).toBe(0);
  await expect(input.locator(".chat-reference")).toHaveCount(0);
  await expect(input).toHaveJSProperty("textContent", "@READ");
  await expect(menu).toBeVisible();
  await input.dispatchEvent("compositionend", { data: "中文" });
});

test("a draft ending with a newline can continue after reload", async ({ page, request }) => {
  const session = await openMain(page, request, "多行草稿", true);
  const input = page.getByRole("textbox", { name: "输入消息" });
  await input.fill("first");
  await input.press("Shift+Enter");
  await page.reload();
  await input.focus();
  await input.evaluate((root) => {
    const selection = window.getSelection()!, range = document.createRange();
    range.selectNodeContents(root); range.collapse(false);
    selection.removeAllRanges(); selection.addRange(range);
  });
  await input.pressSequentially("second");
  await expect.poll(() => page.evaluate((id) => JSON.parse(localStorage.getItem("pidone-ui")!).state.drafts[id], session.id)).toBe("first\nsecond");
});

test("directory preview renders local styles, scripts and images from a sandbox", async ({ page, request, browserName }) => {
  const session = await openMain(page, request);
  const files = ["style.css", "app.js", "assets/pixel.png"];
  const responses = Promise.all(files.map((file) => page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith(`/details-a-v1/files/${file}`),
  )));
  await sendQuestion(page, request, session, "fixture:visual-preview:script-shell");
  for (const response of await responses) {
    expect(response.status()).toBe(200);
    if (browserName === "firefox") expect(await response.request().headerValue("origin")).toBe("null");
  }
  const card = page.locator(".vp-card");
  await expect(card.locator(".prototype-render")).toHaveAttribute("data-state", "ready");
  const frame = card.frameLocator("iframe");
  await expect(frame.locator("main")).toHaveCSS("color", "rgb(33, 44, 55)");
  await expect.poll(() => frame.getByAltText("示例").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1);
  await frame.getByRole("button", { name: "查看日志" }).click();
  await expect(frame.getByText("测试已通过")).toBeVisible();
});

test("directory preview reports launch failures and refreshes the active iframe", async ({ page, request }) => {
  const session = await openMain(page, request);
  let blockedStyle = true;
  let script: "normal" | "blocked" | "throws" | "empty" | "wait" = "normal";
  let resumeScript!: () => void;
  const gate = new Promise<void>((resolve) => { resumeScript = resolve; });
  await page.route("**/files/style.css", (route) => blockedStyle
    ? route.fulfill({ status: 403, body: "" })
    : route.continue());
  await page.route("**/files/app.js", async (route) => {
    if (script === "blocked") return route.fulfill({ status: 404, body: "" });
    if (script === "throws" || script === "empty") return route.fulfill({
      contentType: "text/javascript",
      body: script === "throws"
        ? 'document.querySelector("main").textContent = "Partial view"; throw new Error("Fixture startup error");'
        : "",
    });
    if (script === "wait") await gate;
    return route.continue();
  });
  try {
    await sendQuestion(page, request, session, "fixture:visual-preview:script-shell");
    const card = page.locator(".vp-card");
    const status = card.getByRole("status");
    const render = card.locator(".prototype-render");
    const refresh = card.getByRole("button", { name: "刷新", exact: true });
    const expectFailed = () => expect(status).toHaveText("原型渲染失败，请刷新后重试。");
    await expectFailed();
    await expect(card.getByRole("button", { name: "导出 ZIP" })).toBeEnabled();
    const download = page.waitForEvent("download");
    await card.getByRole("button", { name: "导出 ZIP" }).click();
    expect((await download).suggestedFilename()).toBe("details-a-v1.zip");
    await card.getByRole("button", { name: "只读源码" }).click();
    await expect(card.locator("pre")).toContainText("<main></main>");

    await card.getByRole("button", { name: "渲染效果" }).click();
    await expectFailed();
    blockedStyle = false;
    const previousReady = await page.evaluateHandle(() => {
      const captured: { event?: MessageEvent } = {};
      function remember(event: MessageEvent) {
        const frame = document.querySelector<HTMLIFrameElement>(".vp-card iframe");
        if (event.data?.type !== "pidone-preview-ready" || event.source !== frame?.contentWindow) return;
        captured.event = event;
        window.removeEventListener("message", remember);
      }
      window.addEventListener("message", remember);
      return captured;
    });
    await refresh.click();
    await expect(render).toHaveAttribute("data-state", "ready");
    for (const problem of ["blocked", "throws", "empty"] as const) {
      script = problem;
      await refresh.click();
      if (problem === "empty") await expect(status).toHaveText("正在渲染原型…");
      await expectFailed();
    }

    script = "wait";
    await card.getByRole("button", { name: "独立页面" }).click();
    await expect(card.locator("iframe")).toHaveAttribute("src", /details-b-v1/);
    await page.evaluate(({ event }) => {
      if (!event) throw new Error("Missing previous preview's ready event");
      window.dispatchEvent(event);
    }, previousReady);
    await previousReady.dispose();
    await expect(status).toHaveText("正在渲染原型…");
    resumeScript();
    await expect(render).toHaveAttribute("data-state", "ready");
    const frame = card.frameLocator("iframe");
    await frame.getByRole("button", { name: "查看日志" }).click();
    await expect(frame.getByText("测试已通过")).toBeVisible();
  } finally {
    resumeScript();
  }
});

test("Main previews hand off a local view and record only the explicit answer", async ({
  page,
  request,
  context,
}) => {
  const session = await openMain(page, request);
  const questionId = await sendQuestion(
    page,
    request,
    session,
    "fixture:visual-preview",
  );
  const card = page.locator(".vp-card"),
    question = page.locator(`[data-question-id="${questionId}"]`);
  await card.getByRole("button", { name: "独立页面" }).click();
  await expect(question.getByRole("radio").nth(1)).not.toBeChecked();
  await question.getByRole("textbox").fill("默认展示日志");
  const frame = card.frameLocator("iframe");
  await frame.getByRole("button", { name: "查看日志" }).click();
  await expect(frame.getByText("测试已通过")).toBeVisible();
  await expect(card.getByRole("link")).toHaveAttribute("href", /logs/);
  const open = context.waitForEvent("page");
  await card.getByRole("link", { name: "新窗口打开" }).click();
  const viewer = await open;
  const trigger = viewer.getByRole("button", { name: "预览工具" });
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(
    viewer.frameLocator("iframe").getByText("测试已通过"),
  ).toBeVisible();
  const content = viewer.locator("iframe");
  await expect(content).toHaveAttribute("sandbox", "allow-scripts");
  const generatedFrame = await (await content.elementHandle())!.contentFrame();
  const isolated = await generatedFrame!.evaluate(async () => {
    function denied(read: () => unknown) {
      try {
        read();
        return false;
      } catch {
        return true;
      }
    }
    return {
      host: denied(() => parent.document),
      storage: denied(() => window.localStorage),
      network: await fetch("/api/health").then(
        () => false,
        () => true,
      ),
    };
  });
  expect(isolated).toEqual({ host: true, storage: true, network: true });
  for (const size of [
    { width: 1280, height: 768 },
    { width: 360, height: 740 },
  ]) {
    await viewer.setViewportSize(size);
    const full = { x: 0, y: 0, ...size };
    await expect.poll(() => content.boundingBox()).toEqual(full);
    await trigger.focus();
    await trigger.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(viewer.locator(".vp-panel")).toBeHidden();
    expect(await content.boundingBox()).toEqual(full);
    await trigger.press("Enter");
    await expect(viewer.locator(".vp-panel")).toBeVisible();
  }
  await viewer.getByRole("link", { name: "打开原对话" }).click();
  await expect(viewer.locator(".vp-card")).toBeVisible();
  await viewer.close();
  await page.bringToFront();
  await expect(question.getByRole("textbox")).toHaveValue("默认展示日志");
  await question.getByRole("radio", { name: "右侧抽屉" }).check();
  await question.getByRole("button", { name: "确认发送" }).click();
  await expect(card.getByText("已调整的详情")).toBeVisible();
  await expect(card).toHaveCount(1);
  await expect(
    page.locator(".message.user", { hasText: "默认展示日志" }),
  ).toHaveCount(1);
  await expect(question).toHaveAttribute("aria-label", "已回答的问题");
  await page.getByRole("button", { name: "嵌入左侧", exact: true }).click();
  await expect(page.locator(".docked-chat .vp-card")).toBeVisible();
});

test("a single picture opens fitted to the viewport and missing previews report failure", async ({
  page,
  request,
  context,
}) => {
  await openMain(page, request);
  await page
    .getByRole("textbox", { name: "输入消息" })
    .fill("fixture:visual-preview:image");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const card = page.locator(".vp-card");
  await expect(card.getByRole("img")).toBeVisible();
  await expect(card.locator(".vp-choices")).toHaveCount(0);
  const open = context.waitForEvent("page");
  await card.getByRole("link").click();
  const viewer = await open;
  await viewer.setViewportSize({ width: 360, height: 740 });
  const picture = viewer.getByRole("img");
  await expect(picture).toHaveCSS("object-fit", "contain");
  expect(await picture.boundingBox()).toEqual({
    x: 0,
    y: 0,
    width: 360,
    height: 740,
  });
  await expect(viewer.locator(".vp-panel")).toBeVisible();
  await expect(viewer.locator(".vp-choices")).toHaveCount(0);
  await viewer.goto("/preview?session=S-missing&message=msg-dead");
  await expect(viewer.getByRole("status")).toHaveText("此会话的预览不可用。");
});

test("the chosen prototype is readable in its goal card, downloaded folder and task detail", async ({
  page,
  request,
  context,
}, testInfo) => {
  const { writeFile, mkdir } = await import("node:fs/promises");
  const { join, dirname } = await import("node:path");
  const { pathToFileURL } = await import("node:url");
  const { unzipSync } = await import("fflate");
  const session = await openMain(page, request);
  const questionId = await sendQuestion(
    page,
    request,
    session,
    "fixture:visual-preview",
  );
  const question = page.locator(`[data-question-id="${questionId}"]`);
  await question.getByRole("radio", { name: "独立页面" }).check();
  await question.getByRole("button", { name: "确认发送" }).click();
  await expect(
    page.locator(".vp-card").getByText("已调整的详情"),
  ).toBeVisible();
  const draft = page.locator(".vp-card");
  await draft.getByRole("button", { name: "独立页面" }).click();
  await request.post("/__test/prototype-style/" + session.id);
  await draft.getByRole("button", { name: "独立页面" }).click();
  await draft.getByRole("button", { name: "刷新" }).click();
  await expect(draft.frameLocator("iframe").locator("main")).toHaveCSS(
    "color",
    "rgb(45, 67, 89)",
  );
  await expect
    .poll(() =>
      draft
        .frameLocator("iframe")
        .getByAltText("示例")
        .evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBe(1);
  await request.post("/api/sessions/" + session.id + "/messages", {
    data: { content: "fixture:adopt-second" },
  });
  const goalCard = page
    .locator(".goal-question")
    .filter({ hasText: "按第二版实施" })
    .last();
  const file = goalCard.locator(".prototype-attachment");
  await file.getByRole("button", { name: "只读源码" }).click();
  await file
    .getByRole("group", { name: "源文件" })
    .getByRole("button", { name: "app.js" })
    .click();
  await expect(file.locator("pre")).toContainText("function show");
  await goalCard.getByRole("button", { name: "确认目标并执行" }).click();
  await expect
    .poll(
      async () =>
        (
          (await (await request.get("/api/snapshot")).json()) as Snapshot
        ).tasks.find((t) => t.originMainSessionId === session.id)
          ?.prototypes?.[0]?.path,
    )
    .toMatch(/^tasks\/T-.*\/details-b-v1\/$/);
  const card = page.locator(".vp-card");
  await card.getByRole("button", { name: "独立页面" }).click();
  await card.getByRole("link", { name: "查看关联 Task" }).click();
  const detail = page.locator(".task-details-sheet .prototype-attachment");
  await expect(detail.locator(".prototype-path")).toContainText(
    "details-b-v1/",
  );
  await detail.getByRole("button", { name: "渲染效果" }).click();
  await detail
    .frameLocator("iframe")
    .getByRole("button", { name: "查看日志" })
    .click();
  await expect(
    detail.frameLocator("iframe").getByText("测试已通过"),
  ).toBeVisible();
  const downloading = page.waitForEvent("download");
  await detail.getByRole("button", { name: "导出 ZIP" }).click();
  const dl = await downloading;
  const { readFile } = await import("node:fs/promises");
  const zip = unzipSync(await readFile((await dl.path())!));
  for (const [name, bytes] of Object.entries(zip)) {
    const path = testInfo.outputPath("offline", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
  const offline = await context.browser()!.newContext({ offline: true });
  try {
    const standalone = await offline.newPage();
    await standalone.goto(
      pathToFileURL(
        join(testInfo.outputPath("offline"), "details-b-v1", "index.html"),
      ).href,
    );
    await standalone.getByRole("button", { name: "查看日志" }).click();
    await expect(standalone.getByText("测试已通过")).toBeVisible();
    await expect(standalone.locator("main")).toHaveCSS(
      "color",
      "rgb(45, 67, 89)",
    );
    await expect
      .poll(() =>
        standalone
          .getByAltText("示例")
          .evaluate((img) => (img as HTMLImageElement).naturalWidth),
      )
      .toBe(1);
  } finally {
    await offline.close();
  }
  await request.post("/__test/prototype-missing/" + session.id);
  await detail.getByRole("button", { name: "刷新" }).click();
  await expect(detail.getByRole("status")).toContainText("不可用");
  await expect(detail.getByRole("button", { name: "渲染效果" })).toBeDisabled();
  await expect(detail.getByRole("button", { name: "导出 ZIP" })).toBeDisabled();
});


test("ordinary task details and confirmation make no prototype requests",async({page,request})=>{
  const resources:string[]=[];
  page.on("request",req=>{if(req.url().includes("/api/prototypes/")) resources.push(req.url());});
  const session=await openMain(page,request);
  await request.post("/api/sessions/"+session.id+"/messages",{data:{content:"修正日志排序"}});
  const card=page.locator(".goal-question").last();
  await expect(card).toBeVisible();
  await expect(card.locator(".prototype-list")).toHaveCount(0);
  await card.getByRole("button",{name:"确认目标并执行"}).click();
  const task=async()=>((await (await request.get("/api/snapshot")).json()) as Snapshot).tasks.find(t=>t.originMainSessionId===session.id);
  await expect.poll(async()=>(await task())?.id).toBeTruthy();
  await page.goto("/?task="+(await task())!.id);
  await expect(page.locator(".task-details-sheet h2").filter({hasText:"工作台验收任务"})).toBeVisible();
  await expect(page.locator(".task-details-sheet .prototype-list")).toHaveCount(0);
  expect(resources).toEqual([]);
});

test("opening an unrelated task with expanded history leaves offscreen prototype files unloaded", async ({page, request}) => {
  const session = await openMain(page, request);
  const id = await sendQuestion(page, request, session, "fixture:visual-preview:with-history");
  await page.getByText("早期单文件原型", { exact: true }).scrollIntoViewIfNeeded();
  const legacy = page.getByRole("region", { name: "早期单文件原型" });
  await expect(legacy.frameLocator("iframe").getByText("早期方案正文")).toBeVisible();
  const question = page.locator(`[data-question-id="${id}"]`);
  await question.getByRole("radio", {name:"独立页面"}).check();
  await question.getByRole("button", {name:"确认发送"}).click();
  await expect(page.locator(".vp-card").getByText("已调整的详情")).toBeVisible();

  const send = (content: string) => request.post("/api/sessions/"+session.id+"/messages", {data:{content}});
  await send("fixture:adopt-second");
  const selected = page.locator(".goal-question").filter({hasText:"按第二版实施"}).last();
  await selected.getByRole("button",{name:"暂不创建任务"}).click();

  // Long ordinary history puts both the old preview and its old goal card
  // above the scrollport when the same conversation is opened again.
  await send(Array.from({length: 45}, (_,i) => "日志排序讨论 " + i).join("\n\n"));
  const ordinary = page.locator(".goal-question").filter({hasText:"工作台验收任务"}).last();
  await ordinary.getByRole("button",{name:"确认目标并执行"}).click();
  const findTask = async () => ((await (await request.get("/api/snapshot")).json()) as Snapshot)
    .tasks.find(t => t.originMainSessionId === session.id);
  await expect.poll(async () => (await findTask())?.id).toBeTruthy();

  const requests: string[] = [];
  page.on("request", req => {
    if (/\/api\/(prototypes\/|sessions\/[^/]+\/previews\/)/.test(req.url())) requests.push(req.url());
  });
  await page.goto("/?task="+(await findTask())!.id);
  await expect(page.locator(".task-details-sheet h2").filter({hasText:"工作台验收任务"})).toBeVisible();
  const placeholder = page.locator(".messages .prototype-attachment").filter({hasText:"已调整的详情"}).first();
  await expect(placeholder).toHaveCount(1);
  await expect(placeholder).not.toBeInViewport();
  await page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(requests).toEqual([]);

  await page.keyboard.press("Escape");
  await placeholder.scrollIntoViewIfNeeded();
  const preview = page.getByRole("region", {name: "已调整的详情", exact: true});
  await expect(preview.frameLocator("iframe").getByRole("button",{name:"查看日志"})).toBeVisible();
  expect(requests.some(url=>url.includes("/files/index.html"))).toBe(true);
});
