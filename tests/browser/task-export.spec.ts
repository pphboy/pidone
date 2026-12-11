import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";

test("downloads only the tasks checked across searches by title, ID and tag", async ({ page, request }) => {
  const { five, upper, lower, suffix, total } = await (await request.post("/__test/tags/setup", { data: {} })).json();
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "诊断", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "任务执行记录" });
  const search = panel.getByRole("searchbox", { name: "搜索任务" });
  const choices = panel.getByRole("checkbox");
  const downloadButton = panel.getByRole("button", { name: "导出 ZIP", exact: true });
  const onlyMatches = panel.getByRole("button", { name: "仅选当前结果" });
  await expect(panel.getByText(`已选 ${total} 个任务`, { exact: true })).toBeVisible();
  await expect(panel.getByRole("searchbox")).toHaveCount(1);
  await expect(panel.getByRole("combobox")).toHaveCount(0);
  await expect(downloadButton).toBeEnabled();
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(downloadButton).toBeInViewport();
    const field = await panel.locator(".task-export-search").boundingBox();
    const list = await panel.locator(".task-export-selection").boundingBox();
    expect(field!.x).toBeCloseTo(list!.x);
    expect(field!.width).toBeCloseTo(list!.width);
    const rows = await page.locator(".task-export-row").evaluateAll(elements => elements.map(row => {
      const checkbox = row.querySelector("input")!.getBoundingClientRect();
      const title = row.querySelector(".task-export-title")!.getBoundingClientRect();
      const status = row.querySelector(".badge")!.getBoundingClientRect();
      return { checkbox: checkbox.width, titleX: title.x, statusRight: status.right };
    }));
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const row of rows) {
      expect(row.checkbox).toBeLessThanOrEqual(20);
      expect(row.titleX).toBe(rows[0]!.titleX);
      expect(row.statusRight).toBe(rows[0]!.statusRight);
    }
    expect(await downloadButton.evaluate(button => button.scrollWidth <= button.clientWidth + 1)).toBe(true);
  }
  await search.fill(upper.title.slice(0, -3));
  await expect(choices).toHaveCount(1);
  await expect(panel.getByRole("checkbox", { name: new RegExp(upper.title) })).toBeChecked();
  await expect(panel.getByText(`已选 ${total} 个任务`, { exact: true })).toBeVisible();
  await onlyMatches.click();
  await expect(panel.getByText("已选 1 个任务", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "服务日志", exact: true }).click();
  await page.getByRole("tab", { name: "任务执行记录", exact: true }).click();
  await expect(search).toHaveValue(upper.title.slice(0, -3));
  await expect(panel.getByText("已选 1 个任务", { exact: true })).toBeVisible();

  await search.fill(lower.id.toLowerCase());
  await expect(choices).toHaveCount(1);
  const lowerChoice = panel.getByRole("checkbox", { name: new RegExp(lower.title) });
  await expect(lowerChoice).not.toBeChecked();
  await lowerChoice.press("Space");
  await expect(lowerChoice).toBeChecked();

  await search.fill("uX" + suffix);
  await expect(choices).toHaveCount(3);
  await expect(panel.getByRole("checkbox", { name: new RegExp(five.title) })).not.toBeChecked();
  await expect(panel.getByText("匹配 3 个任务", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "清空搜索" }).press("Enter");
  await expect(search).toBeFocused();
  await expect(choices).toHaveCount(total);
  await expect(panel.getByText("已选 2 个任务", { exact: true })).toBeVisible();

  await page.route("**/api/projects/P-000000000001/tasks/export", route => route.fulfill({ status: 409, json: { message: "Task 已移入回收站" } }), { times: 1 });
  await downloadButton.click();
  await expect(page.getByRole("alert")).toContainText("回收站");
  const downloaded = page.waitForEvent("download");
  const zipResponse = page.waitForResponse(response =>
    response.url().endsWith("/api/projects/P-000000000001/tasks/export") && response.request().method() === "POST");
  await downloadButton.click();
  const file = await downloaded;
  const zipDisposition = (await zipResponse).headers()["content-disposition"];
  const zipName = file.suggestedFilename();
  expect(zipName).toMatch(/^pidone-tasks-\d{8}T\d{6}Z\.zip$/);
  expect(zipName).toBe(/filename="([^"]+)"/.exec(zipDisposition ?? "")?.[1]);
  const zip = unzipSync(await readFile((await file.path())!));
  expect([...new Set(Object.keys(zip).map(path => path.split("/")[0]))].sort()).toEqual([upper.id, lower.id].sort());
  expect(JSON.parse(strFromU8(zip[upper.id + "/task.json"]!)).title).toBe(upper.title);
  await search.fill("no such task");
  await expect(panel.getByText("匹配 0 个任务", { exact: true })).toBeVisible();
  await expect(downloadButton).toBeEnabled();
  await onlyMatches.click();
  await expect(downloadButton).toBeDisabled();
  await page.getByRole("tab", { name: "服务日志", exact: true }).click();
  await page.route("**/api/logs/export", route => {
    if (route.request().method() === "HEAD") {
      // A distinct HEAD name proves the download adopts the GET response instead.
      return route.fulfill({ status: 200, headers: { "Content-Disposition": 'attachment; filename="pidone-head.log"' } });
    }
    return route.continue();
  });
  const logDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出完整日志" }).click();
  const logFile = await logDownload;
  const logName = logFile.suggestedFilename();
  // Browser download navigations bypass request routing, so verify the adopted name's
  // contract and that the distinct HEAD name is not used.
  expect(logName).toMatch(/^pidone-\d{8}T\d{6}Z\.log$/);
  expect(logName).not.toBe("pidone-head.log");
  expect(await readFile((await logFile.path())!, "utf8")).toBe("browser fixture old output\n");
  await page.getByRole("tab", { name: "任务执行记录", exact: true }).click();
  await expect(downloadButton).toBeDisabled();
  await panel.getByRole("button", { name: "恢复全选" }).click();
  await expect(panel.getByText(`已选 ${total} 个任务`, { exact: true })).toBeVisible();
  await expect(downloadButton).toBeEnabled();
});
