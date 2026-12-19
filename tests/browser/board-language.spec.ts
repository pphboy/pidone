import { expect, test } from "@playwright/test";

test.use({ locale: "en-US" });

test("board and task details display both languages",  async ({ page, request }) => {
  const response = await request.post("/__test/monitor/setup", { data: { state: "full" } });
  expect(response.ok()).toBeTruthy();
  const { task } = await response.json() as { task: { id: string; title: string } };
  try {
    await page.goto("/projects/P-000000000001");
    await expect(page.getByRole("region", { name: "In progress" })).toBeVisible();
    const card = page.locator(`.task-card[data-task-id="${task.id}"]`);
    await expect(card.getByRole("button", { name: `View task ${task.title}` })).toBeVisible();
    await card.click();
    const detail = page.getByRole("dialog", { name: "Task details" });
    await expect(detail.getByRole("heading", { name: task.title })).toBeVisible();
    await expect(detail.getByText("Progress / Todos")).toBeVisible();
    await expect(detail.getByRole("button", { name: "Move task to trash" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Global settings", exact: true }).click();
    await page.getByRole("tab", { name: "Language" }).click();
    await page.getByRole("combobox", { name: "Language" }).selectOption("zh-CN");
    await page.keyboard.press("Escape");
    await expect(card.getByRole("button", { name: `查看任务 ${task.title}` })).toBeVisible();
    await card.click();
    const chineseDetail = page.getByRole("dialog", { name: "Task 详情" });
    await expect(chineseDetail.getByRole("heading", { name: task.title })).toBeVisible();
    await expect(chineseDetail.getByText("进度 / Todos")).toBeVisible();
  } finally {
    await request.post("/__test/monitor/cleanup");
  }
});
