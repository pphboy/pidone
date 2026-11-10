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
  const setting = page.getByRole("group", {
    name: "Main 思考强度",
    exact: true,
  });
  const button = (name: string) =>
    setting.getByRole("button", { name, exact: true });
  await expect(button("低")).toBeEnabled();
  await expect(button("低")).toHaveAttribute("aria-pressed", "true");
  await button("高").click();
  await expect(button("高")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "会话列表", exact: true }).click();
  await page.getByRole("button", { name: "新建 Main 会话" }).click();
  await expect(button("高")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(button("高")).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("textbox", { name: "输入消息" })
    .fill("fixture:chat:slow");
  await page.getByRole("textbox", { name: "输入消息" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "停止生成", exact: true }),
  ).toBeVisible();
  await button("中").focus();
  await button("中").press("Space");
  await expect(button("中")).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("思考强度说明", { exact: true }).click();
  await expect(page.locator(".thinking-explanation")).toBeVisible();
  await expect(page.locator(".thinking-explanation")).toContainText(
    "后续新调用生效",
  );
  await page.getByLabel("思考强度说明", { exact: true }).press("Escape");
  await expect(page.locator(".thinking-explanation")).toBeHidden();
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await page.route("**/api/main/settings", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, json: { message: "思考强度未保存" } })
      : route.continue(),
  );
  await button("高").click();
  await expect(page.getByRole("alert")).toContainText("未保存");
  await expect(button("中")).toHaveAttribute("aria-pressed", "true");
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
  await expect(button("高")).toBeDisabled();
  await expect(button("中")).toHaveAttribute("aria-pressed", "true");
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
  await expect(button("关闭")).toBeDisabled();
  await expect(button("关闭")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".settings-note")).toContainText(
    "不支持调整思考强度",
  );
});

test("thinking segments protect pending writes and retain the confirmed value", async ({
  page,
  request,
}) => {
  await request.post("/api/main/settings", { data: { thinkingLevel: "low" } });
  await openMain(page, request);
  const setting = page.getByRole("group", {
    name: "Main 思考强度",
    exact: true,
  });
  await expect(
    setting.getByRole("button", { name: "低", exact: true }),
  ).toBeEnabled();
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
  await setting.getByRole("button", { name: "高", exact: true }).click();
  await expect(
    setting.getByRole("button", { name: "高", exact: true }),
  ).toBeDisabled();
  await expect(
    setting.getByRole("button", { name: "低", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(writes).toBe(1);
  release();
  await expect(
    setting.getByRole("button", { name: "高", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    setting.getByRole("button", { name: "高", exact: true }),
  ).toBeEnabled();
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
  const setting = page.getByRole("group", {
    name: "Main 思考强度",
    exact: true,
  });
  await expect(setting.getByRole("button")).toHaveCount(7);
  await expect(
    setting.getByRole("button", { name: "最高", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() =>
      setting.evaluate((element) => {
        const active = element
            .querySelector('[aria-pressed="true"]')!
            .getBoundingClientRect(),
          rail = element.getBoundingClientRect();
        return active.left >= rail.left - 1 && active.right <= rail.right + 1;
      }),
    )
    .toBe(true);
  expect(
    await setting.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  await setting.getByRole("button", { name: "关闭", exact: true }).focus();
  for (const name of ["极简", "低", "中", "高", "更高", "最高"]) {
    await page.keyboard.press("Tab");
    await expect(
      setting.getByRole("button", { name, exact: true }),
    ).toBeFocused();
  }
  await page.getByLabel("思考强度说明", { exact: true }).click();
  await expect(page.locator(".thinking-explanation")).toContainText(
    "所有 Main 共用",
  );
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
    await expect(
      page
        .getByRole("group", { name: "Main 思考强度", exact: true })
        .getByRole("button", { name: "低", exact: true }),
    ).toBeVisible();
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
      page.getByRole("button", { name: "展开聊天", exact: true }),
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
    await expect(
      page
        .getByRole("group", { name: "Main 思考强度", exact: true })
        .getByRole("button", { name: "低", exact: true }),
    ).toBeEnabled();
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
