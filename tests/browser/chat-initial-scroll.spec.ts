import { test, expect, type Page } from "@playwright/test";
import { trackChatFixtureTasks } from "./chat-task.fixture";

const trackChatTask = trackChatFixtureTasks();

const marker = "scroll-fixture-message";

async function sampleFrames(page: Page) {
  await page.addInitScript(() => {
    const frames: { top: number; bottom: number }[] = [];
    (window as unknown as { chatFrames: typeof frames }).chatFrames = frames;
    const sample = () => {
      const list = document.querySelector<HTMLElement>(".messages");
      if (list && list.getClientRects().length && list.textContent?.includes("scroll-fixture-message")) {
        frames.push({ top: list.scrollTop, bottom: list.scrollHeight - list.clientHeight });
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

async function fixture(page: Page, id: string, count = 45) {
  await page.route(`**/api/projects/P-000000000001/sessions/${id}/messages`, async route => {
    await new Promise(resolve => setTimeout(resolve, 350));
    await route.fulfill({ json: Array.from({ length: count }, (_, index) => ({
      id: `fixture-${index}`, sessionId: id, role: "user", type: "ordinary",
      content: `${marker} ${index} — ${"历史内容 ".repeat(16)}`,
      attachments: [], proposal: null, question: null, replyToQuestionId: null,
      delivery: null, taskId: null, createdAt: new Date().toISOString(),
    })) });
  });
}

for (const entry of ["main", "task", "work", "split"] as const) {
  test(`first visible history frame is at bottom: ${entry}`, async ({ page, request }) => {
    const session = entry === "task"
      ? (await (await request.post("/__test/chat/task", { data: { status: "paused" } })).json()).session
      : await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: `scroll ${entry}` } })).json();
    trackChatTask(session.taskId);
    await fixture(page, session.id);
    await sampleFrames(page);
    await page.addInitScript(({ id, entry }) => {
      if (!sessionStorage.getItem("fixture-seeded")) {
        localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: {
          sessionId: id, standaloneChat: entry === "main" || entry === "task",
          ...(entry === "split" ? { splitWork: "board" } : {}),
        }, version: 0 }));
        sessionStorage.setItem("fixture-seeded", "1");
      }
    }, { id: session.id, entry });
    await page.goto("/projects/P-000000000001");
    await expect(page.getByRole("navigation", { name: "工作区导航" })).toBeVisible();
    await page.reload();
    if (entry === "work") {
      await expect(page.getByRole("button", { name: "任务看板", exact: true })).toHaveAttribute("aria-current", "page");
      // Verify history is rendered while the mounted Chat is still hidden.
      await expect(page.locator(".messages")).toContainText(`${marker} 44`);
      await expect(page.locator(".messages")).toBeHidden();
      await page.getByRole("navigation", { name: "工作区导航" }).getByRole("button", { name: "Chat" }).click();
    }
    await expect(page.locator(".messages")).toContainText(`${marker} 44`);
    await expect.poll(() => page.evaluate(() => (window as unknown as { chatFrames: unknown[] }).chatFrames.length)).toBeGreaterThan(5);
    const frames = await page.evaluate(() => (window as unknown as { chatFrames: { top: number; bottom: number }[] }).chatFrames);
    expect(frames[0]!.bottom).toBeGreaterThan(500);
    for (const frame of frames) expect(frame.bottom - frame.top).toBeLessThanOrEqual(2);
    const list = page.locator(".messages");
    await list.evaluate(el => { el.scrollTop = 0; });
    await page.waitForTimeout(200);
    expect(await list.evaluate(el => el.scrollTop)).toBe(0);
  });
}

test("empty and short history render, failed history can be retried", async ({ page, request }) => {
  const session = await (await request.post("/api/projects/P-000000000001/sessions", { data: { name: "short history" } })).json();
  let failing = true;
  await page.route(`**/api/projects/P-000000000001/sessions/${session.id}/messages`, async route => {
    if (failing) await route.fulfill({ status: 500, body: "failure" });
    else await route.fulfill({ json: [] });
  });
  await page.addInitScript(id => {
    if (!sessionStorage.getItem("fixture-seeded")) {
      localStorage.setItem("pidone-ui:P-000000000001", JSON.stringify({ state: { sessionId: id, standaloneChat: true }, version: 0 }));
      sessionStorage.setItem("fixture-seeded", "1");
    }
  }, session.id);
  await page.goto("/projects/P-000000000001");
  await expect(page.getByRole("button", { name: "重新读取" })).toBeVisible();
  failing = false;
  await page.getByRole("button", { name: "重新读取" }).click();
  await expect(page.locator(".empty-chat")).toBeVisible();
  await page.unrouteAll();
  await fixture(page, session.id, 1);
  await page.reload();
  await expect(page.locator(".messages")).toContainText(`${marker} 0`);
});
