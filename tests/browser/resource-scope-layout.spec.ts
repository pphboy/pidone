import { expect, test, type APIRequestContext } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const evidence = process.env.PIDONE_SCOPE_EVIDENCE ?? join(process.cwd(), ".pidone", "resource-scope-evidence");

async function reset(request: APIRequestContext) {
  expect((await request.post("/__test/agent-resources/reset", { data: {} })).ok()).toBeTruthy();
}

test.afterEach(async ({ request }) => { await reset(request); });

for (const language of ["zh", "en"] as const) {
  for (const width of [1440, 360]) {
    test(`${language} ${width}: scope headers, actual migration conflict and controls`, async ({ page, request }) => {
      await reset(request);
      const created = await request.post("/api/agent-resources/skills", { data: { name: "conflict-kit", description: "Global content." } });
      expect(created.ok()).toBeTruthy();
      const skill = await created.json() as { id: string };
      expect((await request.post(`/api/agent-resources/skills/${skill.id}/files`, { data: { path: "references/notes.md", content: "example notes" } })).ok()).toBeTruthy();
      const seeded = await request.post("/__test/agent-resources/migration-conflict", { data: {} });
      const { legacy } = await seeded.json() as { legacy: string };
      const library = await (await request.get("/api/agent-resources")).json();
      const originalWarning = `Skill conflict-kit 与全局内容冲突，旧文件和选择保留在 ${legacy}`;
      expect(library.migrationWarnings).toContain(originalWarning);
      await page.setViewportSize({ width, height: width === 360 ? 720 : 1000 });
      await page.addInitScript((lang) => localStorage.setItem("pidone.language", lang), language);
      await page.goto("/");
      await page.getByRole("button", { name: language === "zh" ? "设置" : "Settings", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: language === "zh" ? "设置" : "Settings", exact: true });
      const metrics = [];
      await mkdir(evidence, { recursive: true });
      for (const tab of ["Skills", "Agent"] as const) {
        await dialog.getByRole("tab", { name: tab, exact: true }).click();
        const header = dialog.locator(".ar-page-header:visible");
        const scope = header.locator(".ar-page-scope");
        const warning = dialog.locator(".ar-migration-warnings:visible");
        await expect(scope).toBeVisible();
        await expect(warning).toContainText(originalWarning);
        if (tab === "Skills") await expect(header.locator(".ar-page-toolbar span")).toHaveText(language === "zh" ? "1 个 Skill" : "1 Skills");
        const overflow = await warning.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
        if (overflow) {
          await warning.focus();
          await expect(warning).toBeFocused();
          await page.keyboard.press("End");
          await expect.poll(() => warning.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
          await warning.evaluate((el) => { el.scrollTop = 0; });
        }
        const layout = await header.evaluate((el) => {
          const scope = el.querySelector(".ar-page-scope")!;
          const title = el.querySelector("h2, h3")!;
          const s = getComputedStyle(scope), h = getComputedStyle(el);
          return { font: s.fontSize, line: s.lineHeight, paddingLeft: h.paddingLeft, paddingRight: h.paddingRight,
            aligned: Math.abs(scope.getBoundingClientRect().left - title.getBoundingClientRect().left) < 2,
            fits: el.scrollWidth <= el.clientWidth + 1 };
        });
        expect(layout.aligned).toBeTruthy();
        expect(layout.fits).toBeTruthy();
        metrics.push(layout);
        expect(await warning.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBeTruthy();
        await page.screenshot({ path: join(evidence, `${tab.toLowerCase()}-${language}-${width}.png`) });
      }
      expect(metrics[0]).toEqual(metrics[1]);
      for (const role of ["Main", "TaskLead", "Worker"]) await expect(dialog.getByRole("heading", { name: role, exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: language === "zh" ? "为 Worker 选择 Skills" : "Select Skills for Worker" }).click();
      const selection = page.getByRole("dialog", { name: /Worker · Skills/ });
      await selection.getByRole("checkbox", { name: language === "zh" ? "Worker 选择 conflict-kit" : "Worker select conflict-kit" }).check();
      await selection.getByRole("button", { name: language === "zh" ? "完成" : "Done", exact: true }).click();
      await dialog.getByRole("button", { name: language === "zh" ? "查看项目通用指令" : "View project instructions" }).click();
      const instructions = page.getByRole("dialog", { name: language === "zh" ? "项目通用指令" : "Project instructions" });
      await expect(instructions).toBeVisible();
      await page.keyboard.press("Escape");
      await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
      await expect(dialog.locator(".ar-page-scope:visible")).toBeVisible();
      await dialog.getByRole("button", { name: language === "zh" ? "打开 references/notes.md" : "Open references/notes.md" }).click();
      await expect(dialog.getByText("example notes", { exact: true })).toBeVisible();
      await dialog.locator(".ar-file-toolbar:visible").getByRole("button", { name: language === "zh" ? "编辑" : "Edit", exact: true }).click();
      await expect(dialog.locator(".ar-body-input:visible")).toBeVisible();
      await expect(dialog.locator(".ar-page-scope:visible")).toContainText(language === "zh" ? "新增文件或编辑内容会影响所有使用此 Skill 的项目" : "Adding or editing files affects all projects using the Skill");
      if (width === 360) await dialog.getByRole("button", { name: language === "zh" ? "返回 Skill 目录" : "Back to Skill directory" }).click();
      await expect(dialog.getByRole("button", { name: language === "zh" ? "打开 references/notes.md" : "Open references/notes.md" })).toBeVisible();
      await dialog.getByRole("button", { name: language === "zh" ? "在 conflict-kit 新建文件" : "Create file in conflict-kit" }).click();
      await expect(dialog.getByRole("textbox", { name: language === "zh" ? "新文件名" : "New file name" })).toBeVisible();
      await expect(dialog.locator(".ar-page-scope:visible")).toContainText(language === "zh" ? "新增文件或编辑内容会影响所有使用此 Skill 的项目" : "Adding or editing files affects all projects using the Skill");
    });
  }
}
