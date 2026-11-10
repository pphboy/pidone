import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import type { ChatSession, MainSettings } from "../../src/shared/contracts.js";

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
) {
  const session = (await (
    await request.post("/api/sessions", { data: { name } })
  ).json()) as ChatSession;
  await page.addInitScript(
    (id) =>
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
      ),
    session.id,
  );
  await page.goto("/");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  return session;
}
async function choose(
  page: Page,
  files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0],
) {
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "选择文件", exact: true }).click();
  await (await picker).setFiles(files);
}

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
    await openMain(page, request);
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
    await expect(input).toHaveValue("fixture:chat:中文选词");
    await input.dispatchEvent("compositionend", { data: "中文" });
    await input.press("Shift+Enter");
    await expect(input).toHaveValue("fixture:chat:中文选词\n");
    expect(sent).toHaveLength(0);
    await input.press("Enter");
    await expect(input).toHaveValue("");
    for (const shortcut of ["Control+Enter", "Meta+Enter"]) {
      await input.fill(`fixture:chat:${shortcut}`);
      await input.press(shortcut);
      await expect(input).toHaveValue("");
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
    await expect(input).toHaveValue("");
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
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveValue(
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
  await page.locator(`button[data-session-id="${a.id}"]`).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveValue(
    "A 的草稿",
  );
  await expect(page.locator(".draft-file")).toHaveCount(5);
  await expect(page.locator(".draft-files")).not.toContainText("only-b.md");
  const { other } = await (await request.post("/__test/live/setup")).json();
  const taskSession = await (
    await request.post("/api/sessions", { data: { taskId: other.id } })
  ).json();
  await page.locator(`button[data-session-id="${taskSession.id}"]`).click();
  await expect(page.locator(".draft-file")).toHaveCount(0);
  await expect(page.getByLabel("Main 思考强度")).toHaveCount(0);
  await choose(page, [file("task-reference.ts")]);
  await page.locator(`button[data-session-id="${a.id}"]`).click();
  await expect(page.locator(".draft-file")).toHaveCount(5);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveValue(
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
  const imageLink = page
    .locator(".message.user")
    .getByRole("link", { name: "查看图片 screen.png", exact: true });
  expect(
    await (await request.get((await imageLink.getAttribute("href"))!)).body(),
  ).toEqual(png);
  await page.reload();
  await expect(page.locator(".message.user .sent-file")).toHaveCount(2);
  await expect(page.locator(".draft-file")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveValue("");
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
  await expect(input).toHaveValue("B 的新草稿");
  await expect(page.locator(".draft-files")).toContainText("b.md");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.locator(`button[data-session-id="${a.id}"]`).click();
  await expect(page.getByRole("alert")).toContainText("受控附件拒绝");
  await expect(input).toHaveValue("fixture:chat:origin-a");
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
  await expect(input).toHaveValue("A 后来新增的内容");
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
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveValue(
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
  const setting = page.getByRole("combobox", {
    name: "Main 思考强度",
    exact: true,
  });
  await expect(setting).toBeEnabled();
  await expect(setting).toHaveValue("low");
  await setting.selectOption("high");
  await expect(setting).toHaveValue("high");
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(setting).toHaveValue("high");
  await page.reload();
  await expect(setting).toHaveValue("high");
  await page
    .getByRole("textbox", { name: "输入消息" })
    .fill("fixture:chat:slow");
  await page.getByRole("textbox", { name: "输入消息" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "停止生成", exact: true }),
  ).toBeVisible();
  await setting.focus();
  await setting.press("ArrowUp");
  await expect(setting).toHaveValue("medium");
  await expect(setting).toHaveAccessibleDescription(/所有 Main 共用.*后续新调用生效/);
  await expect(setting.locator("optgroup")).toHaveAttribute("label", /后续新调用生效/);
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await page.route("**/api/main/settings", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, json: { message: "思考强度未保存" } })
      : route.continue(),
  );
  await setting.selectOption("high");
  await expect(page.getByRole("alert")).toContainText("未保存");
  await expect(setting).toHaveValue("medium");
  expect(
    ((await (await request.get("/api/main/settings")).json()) as MainSettings)
      .thinkingLevel,
  ).toBe("medium");
  await page.unroute("**/api/main/settings");
  await page.route("**/api/main/settings", (route) =>
    route.fulfill({ status: 500, json: { message: "能力读取失败" } }),
  );
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(page.locator(".settings-note")).toContainText("读取失败");
  await expect(setting).toBeDisabled();
  await expect(setting).toHaveValue("medium");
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
  await expect(setting).toHaveValue("off");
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
  const setting = page.getByRole("combobox", {
    name: "Main 思考强度",
    exact: true,
  });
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
  await setting.selectOption("high");
  await expect(setting).toBeDisabled();
  await expect(setting).toHaveValue("low");
  expect(writes).toBe(1);
  release();
  await expect(setting).toHaveValue("high");
  await expect(setting).toBeEnabled();
});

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
  const setting = page.getByRole("combobox", {
    name: "Main 思考强度",
    exact: true,
  });
  await expect(setting.locator("option")).toHaveCount(7);
  await expect(setting).toHaveValue("max");
  await expect(setting.locator("option")).toHaveText(["关闭", "极简", "低", "中", "高", "更高", "最高"]);
  await setting.focus();
  await expect(setting).toBeFocused();
  await expect(setting).toHaveAccessibleDescription(/所有 Main 共用/);
  await expect(setting.locator("optgroup")).toHaveAttribute("label", /后续新调用生效/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
});

for (const width of [1280, 360]) {
  test(`multiline expansion preserves the draft and does not write at ${width}px`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    const a = await openMain(page, request);
    const input = page.getByRole("textbox", { name: "输入消息" });
    await expect(page.getByRole("combobox", { name: "Main 思考强度", exact: true })).toBeVisible();
    const content =
      "第一行：调整任务列\n第二行：保留任务\n第三行：保持输入\n第四行：展开编辑";
    await input.fill(content);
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
    await expect(input).toHaveValue(content);
    await expect(page.locator(".draft-file")).toHaveCount(2);
    expect((await page.locator(".command-deck").boundingBox())!.height).toBe(
      beforeHeight,
    );
    await page
      .getByRole("button", { name: "收起多行输入", exact: true })
      .click();
    await expect(input).toHaveValue(content);
    expect(
      await input.evaluate((element) => element.clientHeight),
    ).toBeLessThanOrEqual(48);
    await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
    await page
      .getByRole("button", { name: "展开多行输入", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "查看对话", exact: true }),
    ).toBeVisible();
    await expect(page.locator('[aria-label="聊天消息"]')).toHaveCount(0);
    await expect(input).toHaveValue(content);
    expect(writes).toEqual([]);
    await page.getByRole("button", { name: "会话列表", exact: true }).click();
    await page.getByRole("button", { name: "新建 Main 会话" }).click();
    await expect(
      page.getByRole("button", { name: "展开多行输入", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await input.fill("B 的草稿");
    if (width <= 600)
      await page.getByRole("button", { name: "会话列表", exact: true }).click();
    await page.locator(`button[data-session-id="${a.id}"]`).click();
    await expect(input).toHaveValue(content);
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
    await expect(page.getByRole("combobox", { name: "Main 思考强度", exact: true })).toBeEnabled();
    const empty = await page.locator(".composer").evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      fontSize: getComputedStyle(element.querySelector("textarea")!).fontSize,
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
    await page.getByRole("button", { name: "会话列表", exact: true }).click();
    await page.locator(`button[data-session-id="${session.id}"]`).click();
    await expect(
      page.getByRole("button", { name: "暂停任务", exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Main 思考强度")).toHaveCount(0);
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
    const thinking = page.getByRole("combobox", { name: "Main 思考强度" });
    await expect(thinking).toBeEnabled();
    await page.getByRole("button", { name: "折叠聊天", exact: true }).click();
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
      await expect(input).toHaveValue("direct");
      await expect(page.getByLabel("聊天消息", { exact: true })).toHaveCount(0);
    }
    await page.getByRole("heading", { level: 1 }).click();
    const idle = await composer.evaluate(el => getComputedStyle(el).borderColor);
    const writes: string[] = [];
    page.on("request", r => { if (r.method() === "POST") writes.push(r.url()); });
    await thinking.focus();
    await thinking.selectOption("medium");
    await expect(thinking).toHaveValue("medium");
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
      await expect(input).toHaveValue("窗口操作保留的草稿");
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
    await expect(input).toHaveValue("窗口操作保留的草稿");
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
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  const row = (id: string) => page.locator(`button[data-session-id="${id}"]`);
  const header = page.locator(".deck-identity");
  await expect(row(main.id).getByRole("img", { name: "Main 头像", exact: true })).toBeVisible();
  const mainStyle = await header.locator(".pixel-avatar").getAttribute("style");
  await row(anotherMain.id).click();
  await expect(header.locator(".pixel-avatar")).toHaveAttribute("style", (await row(anotherMain.id).locator(".pixel-avatar").getAttribute("style"))!);
  await row(main.id).click();
  await expect(header.locator(".pixel-avatar")).toHaveAttribute("style", mainStyle!);
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveValue("Main 的独立草稿");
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
  await expect(row(taskSession.id).getByRole("img", { name: "Current Lead 头像" })).toBeVisible();
  await expect(row(otherSession.id).getByRole("img", { name: "Other Lead 头像" })).toBeVisible();
  await request.post(`/__test/live/${task.id}/action`, { data: { role: "taskLead", label: "Current lead log" } });
  const logAvatar = page.locator(`.task-card[data-task-id="${task.id}"] .card-log .pixel-avatar`);
  await expect(logAvatar).toBeVisible();
  await expect(header.locator(".pixel-avatar")).toHaveAttribute("style", (await logAvatar.getAttribute("style"))!);
  await record(task.id, { ...current, status: "completed" });
  await expect(header.getByRole("img", { name: "Recent Lead 头像" })).toBeVisible();
  await expect(row(taskSession.id).getByRole("img", { name: "Recent Lead 头像" })).toBeVisible();
  await row(main.id).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toHaveValue("Main 的独立草稿");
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
