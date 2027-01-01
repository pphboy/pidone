import { test, expect } from "@playwright/test";
import { trackChatFixtureTasks } from "./chat-task.fixture";

const trackChatTask = trackChatFixtureTasks();

for (const [name, selector] of [["任务看板", ".board"], ["项目文件", ".project-files"], ["记忆库", ".memory-library"]] as const) {
  test(`split restores ${name} and width on reload`, async ({ page }) => {
    await page.goto("/projects/P-000000000001");
    const rail = page.getByRole("navigation", { name: "工作区导航" });
    await rail.getByRole("button", { name: "Chat" }).click();
    await page.getByRole("button", { name: "与任务看板并排" }).click();
    const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
    await separator.focus();
    await page.keyboard.press("ArrowRight");
    const width = await separator.getAttribute("aria-valuenow");
    await rail.getByRole("button", { name, exact: true }).click();
    await page.reload();
    await expect(rail.getByRole("button", { name, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
    await expect(separator).toHaveAttribute("aria-valuenow", width!);
    await expect(page.locator(selector)).toBeVisible();
    if (name === "记忆库") {
      const memory = page.getByRole("region", { name, exact: true });
      await expect(memory.getByRole("searchbox", { name: "搜索标题或正文" })).toBeVisible();
      await expect(memory.getByRole("button", { name: "新建记忆" })).toBeVisible();
      await expect(memory.getByRole("dialog")).toHaveCount(0);
    }
    await page.getByRole("button", { name: "退出并排" }).click();
    await page.reload();
    await expect(separator).toBeHidden();
    await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  });
}

for (const [locale, navigation, boardName, inputName, widthName, enterLabel, exitLabel] of [
  ["zh-CN", "工作区导航", "任务看板", "输入消息", "调整左侧 Chat 宽度", "与任务看板并排", "退出并排"],
  ["en", "Workspace navigation", "Task board", "Enter message", "Adjust left chat width", "Split with task board", "Exit split view"],
] as const) for (const narrow of [false, true]) {
  test(`${locale} legacy split restores on ${narrow ? "360px reload and widen" : "desktop reload"}`, async ({ page, request }) => {
    const projectId = "P-000000000001";
    const project = `/projects/${projectId}`;
    const preferenceKey = `pidone-ui:${projectId}`;
    const response = await request.post(`/api${project}/sessions`, { data: { name: `Legacy split ${locale}` } });
    expect(response.ok()).toBe(true);
    const session = await response.json() as { id: string; name: string };
    const snapshot = await (await request.get(`/api${project}/snapshot`)).json() as { sessions: { id: string; target: string; updatedAt: string }[] };
    const knownMainSessionIds = snapshot.sessions.filter(row => row.target === "main").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(row => row.id);
    const draft = `Legacy draft ${locale}`;
    const saved = { splitWork: "evolution", standaloneChat: false, sidebarWidth: narrow ? 900 : 490, sessionId: session.id,
      knownMainSessionIds, drafts: { [session.id]: draft }, references: {} };
    await page.addInitScript(({ language, key, saved }) => {
      localStorage.setItem("pidone.language", language);
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ state: saved, version: 0 }));
    }, { language: locale, key: preferenceKey, saved });
    const evolutionRequests: string[] = [];
    page.on("request", req => { if (new URL(req.url()).pathname === `/api${project}/evolution`) evolutionRequests.push(req.url()); });
    if (narrow) await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(project);
    const rail = page.getByRole("navigation", { name: navigation });
    const board = rail.getByRole("button", { name: boardName, exact: true });
    const input = page.getByRole("textbox", { name: inputName });
    const separator = page.getByRole("separator", { name: widthName });
    const readPreference = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).state, preferenceKey);
    await expect(board).toHaveAttribute("aria-current", "page");
    await page.reload();
    await expect(board).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".board")).toBeVisible();
    if (narrow) {
      await expect(input).toBeHidden();
      await expect(separator).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.setViewportSize({ width: 1060, height: 800 });
    }
    await expect(page.locator(".session-trigger")).toContainText(session.name);
    await expect(input).toHaveText(draft);
    await expect(page.locator(".task-area")).toHaveCSS("grid-column-start", "3");
    const expectedWidth = narrow ? 604 : 490;
    await expect(separator).toHaveAttribute("aria-valuenow", String(expectedWidth));
    await expect(page.locator(".workspace-chat")).toHaveCSS("width", `${expectedWidth}px`);
    expect((await readPreference()).sidebarWidth).toBe(saved.sidebarWidth);
    await separator.press("ArrowLeft");
    await expect.poll(readPreference).toMatchObject({ splitWork: "board", sidebarWidth: expectedWidth - 20, sessionId: session.id, drafts: saved.drafts });
    await page.reload();
    await expect(separator).toHaveAttribute("aria-valuenow", String(expectedWidth - 20));
    await expect(board).toHaveAttribute("aria-current", "page");
    await expect(input).toHaveText(draft);

    await rail.getByRole("button", { name: "Chat", exact: true }).click();
    await page.getByRole("button", { name: enterLabel, exact: true }).click();
    await expect(board).toHaveAttribute("aria-current", "page");
    await page.getByRole("button", { name: exitLabel, exact: true }).click();
    await page.reload();
    await expect(board).toHaveAttribute("aria-current", "page");
    await expect(separator).toHaveCount(0);
    await expect(input).toBeHidden();
    expect(await readPreference()).toMatchObject({ splitWork: null, sessionId: session.id, drafts: saved.drafts });
    expect(evolutionRequests).toEqual([]);
  });
}

test("narrow reload keeps split preference; explicit Chat navigation clears it", async ({ page }) => {
  await page.goto("/projects/P-000000000001");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await rail.getByRole("button", { name: "项目文件" }).click();
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeHidden();
  await page.reload();
  await expect(rail.getByRole("button", { name: "项目文件" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeVisible();
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.reload();
  await expect(rail.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeHidden();
});

test("invalid preference defaults to board while retaining width", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { splitWork: "invalid", sidebarWidth: 500 }, version: 0 })));
  await page.goto("/projects/P-000000000001");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toHaveAttribute("aria-valuenow", "500");
});

test("unavailable storage does not prevent switching layouts", async ({ page }) => {
  await page.addInitScript(() => {
    for (const method of ["getItem", "setItem", "removeItem"] as const) Object.defineProperty(Storage.prototype, method, { value: () => { throw new Error("blocked"); } });
  });
  await page.goto("/projects/P-000000000001");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeVisible();
  await page.getByRole("button", { name: "退出并排" }).click();
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeHidden();
});

test("task detail opens and closes without changing split or focus", async ({ page, request }) => {
  const task = await (await request.post("/__test/plan")).json();
  await page.goto("/projects/P-000000000001");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await rail.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const separator = page.getByRole("separator", { name: "调整左侧 Chat 宽度" });
  const width = await separator.getAttribute("aria-valuenow");
  const opener = page.locator(`.task-card[data-task-id="${task.id}"] .card-open`);
  await opener.press("Enter");
  await expect(page.getByRole("dialog", { name: "Task 详情" })).toBeVisible();
  await page.getByRole("button", { name: "关闭详情" }).click();
  await expect(opener).toBeFocused();
  await expect(separator).toHaveAttribute("aria-valuenow", width!);
  await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  await opener.click();
  await page.getByRole("button", { name: "与 TaskLead 对话" }).click();
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  await expect(separator).toBeHidden();
});

for (const kind of ["main", "task"] as const) {
  test(`standalone ${kind} restores session and draft without flashing board`, async ({ page, request }) => {
    const session = kind === "main"
      ? await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "刷新测试 Main" } })).json()
      : (await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json()).session;
    trackChatTask(session.taskId);
    if (kind === "task") await page.setViewportSize({ width: 375, height: 740 });
    await page.addInitScript(id => {
      if (!sessionStorage.getItem("fixture-seeded")) {
        localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: id }, version: 0 }));
        sessionStorage.setItem("fixture-seeded", "1");
      }
    }, session.id);
    await page.goto("/projects/P-000000000001");
    const rail = page.getByRole("navigation", { name: "工作区导航" });
    await rail.getByRole("button", { name: "Chat" }).click();
    const input = page.getByRole("textbox", { name: "输入消息" });
    await input.fill(`draft ${kind}`);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pidone-ui:P-000000000001")!).state.sessionId)).toBe(session.id);
    await page.addInitScript(() => {
      const frames: boolean[] = [];
      (window as unknown as { boardFrames: boolean[] }).boardFrames = frames;
      const sample = () => { const board = document.querySelector<HTMLElement>(".board"); frames.push(!!board?.getClientRects().length); requestAnimationFrame(sample); };
      requestAnimationFrame(sample);
    });
    await page.route("**/api/projects/P-000000000001/snapshot", async route => { await new Promise(resolve => setTimeout(resolve, 500)); await route.continue(); });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(rail.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".board")).toBeHidden();
    expect(await page.evaluate(() => (window as unknown as { boardFrames: boolean[] }).boardFrames)).not.toContain(true);
    await expect(input).toHaveText(`draft ${kind}`);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pidone-ui:P-000000000001")!).state.sessionId)).toBe(session.id);
    await rail.getByRole("button", { name: "任务看板" }).click();
    await page.reload();
    await expect(rail.getByRole("button", { name: "任务看板" })).toHaveAttribute("aria-current", "page");
  });
}

test("missing session falls back inside standalone Chat and split preference wins", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("fixture-seeded")) {
      localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: "missing-session", standaloneChat: true }, version: 0 }));
      sessionStorage.setItem("fixture-seeded", "1");
    }
  });
  await page.goto("/projects/P-000000000001");
  const rail = page.getByRole("navigation", { name: "工作区导航" });
  await expect(rail.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pidone-ui:P-000000000001")!).state.sessionId)).not.toBe("missing-session");
  await expect(page.locator('.workspace-chat [data-link-problem="chat"]').getByRole("status")).toContainText("missing-session");
  await page.evaluate(() => sessionStorage.setItem("seed-split", "1"));
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seed-split")) {
      localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { splitWork: "files", standaloneChat: true }, version: 0 }));
      sessionStorage.removeItem("seed-split");
    }
  });
  await page.reload();
  await expect(rail.getByRole("button", { name: "项目文件" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("separator", { name: "调整左侧 Chat 宽度" })).toBeVisible();
});

test("an explicit missing conversation link stays with Chat without editing the fallback draft", async ({ page, request }) => {
  const project = "/projects/P-000000000001";
  const snapshot = await (await request.get(`/api${project}/snapshot`)).json();
  const main = snapshot.sessions.filter((row: { target: string }) => row.target === "main").sort((a: { updatedAt: string }, b: { updatedAt: string }) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const lost = "S-missing-conversation";
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(id => {
    localStorage.setItem("pidone.language", "en");
    localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ version: 0, state: { sessionId: id, drafts: { [id]: "Keep this draft" } } }));
  }, main.id);
  await page.goto(`${project}?chat=${lost}`);
  const notice = page.locator('.workspace-chat [data-link-problem="chat"]');
  await expect(notice.getByRole("status")).toHaveText(`Conversation ${lost} could not be found. The current conversation is not the one requested.`);
  await expect(notice).toBeInViewport();
  await expect(page.locator(".settings-toast")).toBeHidden();
  const composer = page.getByRole("textbox", { name: "Enter message" });
  await expect(composer).toHaveText("Keep this draft");
  await expect(composer).toBeInViewport();
  await page.clock.fastForward(6_500);
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Dismiss link notice" }).press("Enter");
  await expect(notice).toHaveCount(0);
  await expect(page.locator(".session-trigger")).toBeFocused();
  await expect(composer).toHaveText("Keep this draft");
  expect(new URL(page.url()).searchParams.has("chat")).toBe(false);
});
