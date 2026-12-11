import { expect, test } from "@playwright/test";

test.use({ locale: "en-US" });

test("settings switch language without losing a model draft", async ({ page }) => {
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const add = page.getByRole("button", { name: "Add model", exact: true });
  if (await add.count()) await add.first().click();
  await page.getByRole("textbox", { name: "API address" }).fill("https://draft.example");
  await page.getByRole("tab", { name: "Notifications", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Task alerts" })).toBeVisible();
  await page.getByRole("tab", { name: "Trash", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Trash", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Language" }).click();
  await page.getByRole("combobox", { name: "Language" }).selectOption("zh-CN");
  await page.getByRole("tab", { name: "通知", exact: true }).click();
  await expect(page.getByRole("switch", { name: "任务提醒" })).toBeVisible();
  await page.getByRole("tab", { name: "回收站", exact: true }).click();
  await expect(page.getByRole("heading", { name: "回收站", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "模型", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "API 地址" })).toHaveValue("https://draft.example");
});

test("an existing model failure follows the selected language and retains its diagnostic", async ({ page }) => {
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const add = page.getByRole("button", { name: "Add model", exact: true });
  if (await add.count()) await add.first().click();
  await page.getByRole("textbox", { name: "API address" }).fill("https://draft.example");
  await page.getByLabel("API Key", { exact: true }).fill("test-key");
  await page.getByRole("textbox", { name: "Model ID" }).fill("draft-model");
  await page.route("**/api/projects/P-000000000001/models", route => route.fulfill({ status: 503, json: { code: "MODEL_SETTINGS_UNAVAILABLE", message: "original diagnostic" } }));
  await page.getByRole("button", { name: /Save (default )?model/i }).click();
  await expect(page.getByRole("alert")).toContainText("Could not read or save model settings");
  await expect(page.getByRole("alert")).toContainText("original diagnostic");
  await page.getByRole("tab", { name: "Language" }).click();
  await page.getByRole("combobox", { name: "Language" }).selectOption("zh-CN");
  await page.getByRole("tab", { name: "模型", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("无法读取或保存模型配置");
  await expect(page.getByRole("alert")).toContainText("original diagnostic");
  await expect(page.getByRole("textbox", { name: "模型 ID" })).toHaveValue("draft-model");
});
