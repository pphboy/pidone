import { expect, test, type Locator, type Page } from "@playwright/test";
import type { ProjectSummary } from "../../src/shared/projects.js";

async function insideViewport(locator: Locator, page: Page) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  const viewport = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
}

test("long project list scrolls independently and edge controls remain usable", async ({ page, request }) => {
  await page.addInitScript(() => { localStorage.setItem("pidone.language", "en"); });
  const repos = await (await request.post("/__test/multi-project/repositories")).json() as { paths: string[] };
  const project = await (await request.post("/api/projects", { data: { path: repos.paths[0] } })).json() as ProjectSummary;
  await request.post(`/api/projects/${project.id}/start`, { data: {} });
  await page.goto(`/projects/${project.id}`);
  const trigger = page.getByRole("button", { name: /Open project control panel/ });
  await expect(trigger).toBeVisible();
  const projects: ProjectSummary[] = Array.from({ length: 40 }, (_, i) => ({ ...project, id: `P-${(i + 1).toString(16).padStart(12, "0")}`, name: `Repository ${i + 1}`, path: `/fixtures/repository-${i + 1}/long-path`, status: "stopped", activeTasks: 0, active: false }));
  await page.route("**/api/projects", async route => {
    if (route.request().method() === "GET") await route.fulfill({ json: projects });
    else await route.continue();
  });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Project control panel" });
  const table = dialog.locator(".project-table");
  const heading = dialog.getByRole("heading", { name: "Project control panel" });
  const toolbar = dialog.locator(".home-project-toolbar");
  const columns = dialog.locator(".project-table-heading");
  await expect(dialog.locator(".project-table-row")).toHaveCount(40);
  const before = await Promise.all([heading, toolbar, columns].map(x => x.boundingBox()));
  const metrics = await table.evaluate(el => ({ height: el.clientHeight, scrollHeight: el.scrollHeight }));
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.height * 2);

  const checkEdge = async (index: number) => {
    const row = dialog.locator(".project-table-row").nth(index);
    const open = row.getByRole("link", { name: "Open in this tab", exact: true });
    await open.hover();
    const tip = page.locator(".project-switcher-tip");
    await expect(tip).toHaveText("Open in this tab");
    await insideViewport(tip, page);
    // Keyboard navigation establishes :focus-visible rather than programmatic focus.
    await open.focus();
    await page.keyboard.press("Tab");
    const next = row.getByRole("link", { name: "Open in new tab" });
    await expect(next).toBeFocused();
    await expect(tip).toHaveText("Open in new tab");
    await insideViewport(tip, page);
    const more = row.getByRole("button", { name: "More actions" });
    await more.click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Remove registration" })).toBeVisible();
    await insideViewport(menu, page);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(more).toBeFocused();
  };
  await checkEdge(0);
  await table.hover();
  await page.mouse.wheel(0, 10000);
  await expect.poll(() => table.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect.poll(() => table.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1);
  const after = await Promise.all([heading, toolbar, columns].map(x => x.boundingBox()));
  for (let i = 0; i < before.length; i++) expect(Math.abs(before[i]!.y - after[i]!.y)).toBeLessThanOrEqual(1);
  await checkEdge(39);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  for (const width of [660, 390, 360]) {
    await page.setViewportSize({ width, height: 780 });
    await trigger.click();
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const add = dialog.getByRole("button", { name: "Add local project" });
    await insideViewport(add, page);
    if (width <= 390) {
      const box = await add.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(36);
      expect(box!.height).toBeGreaterThanOrEqual(36);
    }
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(trigger).toBeFocused();
  }
});
