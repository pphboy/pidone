import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

async function reset(request: APIRequestContext) {
  await request.post("/__test/agent-resources/reset", { data: {} });
  await request.post("/__test/models/reset", { data: {} });
}
async function openSettings(page: Page) {
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "设置", exact: true }).click();
  return page.getByRole("dialog", { name: "设置", exact: true });
}
async function evidence(page: Page, name: string) {
  const directory = join(process.cwd(), ".pidone", "agent-resources-ui-acceptance");
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true });
}
async function createSkill(request: APIRequestContext, name: string, description = "Test skill.") {
  const response = await request.post("/api/projects/P-000000000001/agent-resources/skills", { data: { name, description } });
  expect(response.ok()).toBe(true);
  return await response.json() as { id: string; selectionVersion: number };
}
async function addFile(request: APIRequestContext, id: string, path: string, content: string) {
  const response = await request.post(`/api/projects/P-000000000001/agent-resources/skills/${id}/files`, { data: { path, content } });
  expect(response.ok()).toBe(true);
  return await response.json() as { version: string };
}
async function directory(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "skill-import-"));
  const name = "imported-kit";
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, name, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  return { root: join(root, name), files };
}

test.beforeEach(async ({ request }) => { await reset(request); });
test.afterEach(async ({ request }) => { await reset(request); });

test("imports a complete Skill folder and keeps new resources unassigned", async ({ page, request }) => {
  const source = await directory({
    "SKILL.md": "---\nname: imported-kit\ndescription: Imported design methods.\n---\n\n# Imported Kit\n",
    "references/nested/checklist.md": "# Nested checklist\n\nKeep relative paths.\n",
    "assets/logo.bin": "binary-placeholder",
  });
  const dialog = await openSettings(page);
  await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  await dialog.getByLabel("Skill 目录选择器").setInputFiles(source.root);
  const imported = dialog.locator(".ar-directory-name").filter({ hasText: "imported-kit" });
  await expect(dialog.getByRole("region", { name: "文件阅读区" })).toHaveCount(0);
  await imported.click();
  await dialog.getByRole("button", { name: "references", exact: true }).click();
  await dialog.getByRole("button", { name: "nested", exact: true }).click();
  await dialog.getByRole("button", { name: "打开 references/nested/checklist.md", exact: true }).click();
  await expect(dialog.getByText("Nested checklist", { exact: true })).toBeVisible();

  const library = await (await request.get("/api/projects/P-000000000001/agent-resources")).json();
  expect(library.skills).toHaveLength(1);
  expect(library.skills[0].roles).toEqual([]);
  expect(library.skills[0].sourceDirectory).toBe("imported-kit");

  await dialog.getByRole("button", { name: "项目设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Agent", exact: true }).click();
  await expect(dialog.getByText("没有选择额外 Skills")).toHaveCount(3);

  await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  await dialog.getByRole("button", { name: "返回 Skills 列表" }).click();
  await dialog.getByRole("button", { name: "新建 Skill", exact: true }).click();
  await dialog.getByRole("textbox", { name: "Skill 名称", exact: true }).fill("created-kit");
  await dialog.getByRole("textbox", { name: "Skill 描述", exact: true }).fill("Created through the library.");
  await dialog.getByRole("button", { name: "创建", exact: true }).click();
  await expect(dialog.getByRole("button", { name: /created-kit/ }).first()).toBeVisible();
  const after = await (await request.get("/api/projects/P-000000000001/agent-resources")).json();
  expect(after.skills.map((skill: { name: string; roles: string[] }) => [skill.name, skill.roles]))
    .toEqual([["created-kit", []], ["imported-kit", []]]);
  await evidence(page, "skills-import");
});

test("keeps per-file drafts, saves one file and rejects a stale save", async ({ page, request }) => {
  const skill = await createSkill(request, "draft-kit");
  await addFile(request, skill.id, "references/one.md", "first saved");
  await addFile(request, skill.id, "references/two.md", "second saved");
  const dialog = await openSettings(page);
  await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  await dialog.locator(".ar-directory-name").filter({ hasText: /draft-kit|collapsed-kit/ }).click();
  await dialog.getByRole("button", { name: "references", exact: true }).click();
  await dialog.getByRole("button", { name: "打开 references/one.md", exact: true }).click();
  await dialog.getByRole("button", { name: "编辑", exact: true }).click();
  const first = dialog.getByRole("textbox", { name: "draft-kit/references/one.md 内容", exact: true });
  await first.fill("draft one");
  await dialog.getByRole("button", { name: "打开 references/two.md", exact: true }).click();
  const second = dialog.getByRole("textbox", { name: "draft-kit/references/two.md 内容", exact: true });
  await second.fill("draft two");
  await dialog.getByRole("button", { name: "项目设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Agent", exact: true }).click();
  await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  await expect(second).toHaveValue("draft two");
  await dialog.getByRole("button", { name: "打开 references/one.md", exact: true }).click();
  await expect(first).toHaveValue("draft one");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "references/one.md 已保存" })).toBeVisible();
  await expect(page.locator(".settings-toast")).toHaveText("references/one.md 已保存");
  await expect(page.locator(".settings-toast")).toHaveText("", { timeout: 5000 });
  await dialog.getByRole("button", { name: "打开 references/two.md", exact: true }).click();
  await expect(second).toHaveValue("draft two");

  // A successful save elsewhere makes the remaining draft stale.
  const file = await (await request.get(`/api/projects/P-000000000001/agent-resources/skills/${skill.id}/file?path=${encodeURIComponent("references/two.md")}`)).json();
  await request.post(`/api/projects/P-000000000001/agent-resources/skills/${skill.id}/file`, {
    data: { path: "references/two.md", content: "newer value", expectedVersion: file.version },
  });
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.locator(".ar-editor-error")).toContainText("更新");
  await expect(second).toHaveValue("draft two");
  expect((await (await request.get(`/api/projects/P-000000000001/agent-resources/skills/${skill.id}/file?path=${encodeURIComponent("references/two.md")}`)).json()).content)
    .toBe("newer value");

  await dialog.getByRole("button", { name: "操作文件 references/two.md", exact: true }).click();
  await page.getByRole("menuitem", { name: "删除文件", exact: true }).click();
  const dirtyConfirm = page.getByRole("dialog", { name: /删除文件「two.md」/ });
  await expect(dirtyConfirm.getByText("包含未保存的修改。", { exact: true })).toBeVisible();
  await dirtyConfirm.getByRole("button", { name: "取消", exact: true }).click();

  // Creation stays beside its owning folder.
  await dialog.getByRole("button", { name: "在 references 新建文件", exact: true }).click();
  const name = dialog.getByRole("textbox", { name: "新文件名称", exact: true });
  await name.fill("three.md");
  await name.press("Enter");
  await expect(dialog.getByRole("textbox", { name: "draft-kit/references/three.md 内容", exact: true })).toBeVisible();
  await expect(dialog.locator(".ar-file-editor").getByRole("button", { name: /新增文件/ })).toHaveCount(0);
});

test("creating beside collapsed rows preserves expansion and the current draft when cancelled", async ({ page, request }) => {
  const skill = await createSkill(request, "collapsed-kit");
  await addFile(request, skill.id, "references/one.md", "saved");
  const dialog = await openSettings(page);
  await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  await dialog.locator(".ar-directory-name").filter({ hasText: /draft-kit|collapsed-kit/ }).click();
  await dialog.getByRole("button", { name: "references", exact: true }).click();
  await dialog.getByRole("button", { name: "打开 references/one.md", exact: true }).click();
  await dialog.getByRole("button", { name: "编辑", exact: true }).click();
  const draft = dialog.getByRole("textbox", { name: "collapsed-kit/references/one.md 内容", exact: true });
  await draft.fill("unsaved draft");

  const folder = dialog.getByRole("button", { name: "references", exact: true });
  await folder.click();
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await dialog.getByRole("button", { name: "在 references 新建文件", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: "新文件名称", exact: true })).toBeVisible();
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await expect(dialog.getByRole("button", { name: "打开 references/one.md", exact: true })).toBeHidden();
  await dialog.getByRole("button", { name: "取消新建文件", exact: true }).click();
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await expect(draft).toHaveValue("unsaved draft");

  await dialog.getByRole("button", { name: "在 collapsed-kit 新建文件", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: "新文件名称", exact: true })).toBeVisible();
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await dialog.getByRole("button", { name: "取消新建文件", exact: true }).click();
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await expect(draft).toHaveValue("unsaved draft");
});

test("configures role selections and instructions, then deletes with explicit impact", async ({ page, request }) => {
  const shared = await createSkill(request, "shared-kit");
  await createSkill(request, "other-kit");
  const dialog = await openSettings(page);
  await dialog.getByRole("button", { name: "项目设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Agent", exact: true }).click();
  await expect(dialog.getByText("Package", { exact: false })).toHaveCount(0);
  await expect(dialog.getByText("Worker 预设", { exact: false })).toHaveCount(0);
  const chooseWorkerSkills = dialog.getByRole("button", { name: "为 Worker 选择 Skills", exact: true });
  await chooseWorkerSkills.click();
  const selection = page.getByRole("dialog", { name: /Worker · Skills/ });
  const sharedCheckbox = selection.getByRole("checkbox", { name: "Worker 选择 shared-kit" });
  await sharedCheckbox.click();
  await expect(sharedCheckbox).toBeChecked();
  await expect(selection.getByText("已选 1", { exact: false })).toBeVisible();
  await selection.getByRole("button", { name: "完成", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "shared-kit", exact: true })).toBeVisible();
  await expect(dialog.getByText("所有 Worker 共用这一列。", { exact: true })).toBeVisible();

  // Unselecting only removes the reference, never the project directory.
  const selectedSkill = dialog.getByRole("button", { name: "shared-kit", exact: true });
  await selectedSkill.click();
  const updateUrl = "**/api/projects/P-000000000001/agent-resources/roles/worker/skills";
  let releaseUpdate!: () => void;
  const pendingUpdate = new Promise<void>((resolve) => { releaseUpdate = resolve; });
  await page.route(updateUrl, async (route) => {
    await pendingUpdate;
    await route.continue();
  }, { times: 1 });
  const reopened = page.getByRole("dialog", { name: /Worker · Skills/ });
  try {
    const pendingCheckbox = reopened.getByRole("checkbox", { name: "Worker 选择 shared-kit" });
    await pendingCheckbox.click();
    // The shared selection is not committed until the server responds.
    await expect(pendingCheckbox).toBeChecked();
    await expect(reopened.getByText("已选 1", { exact: false })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(selectedSkill).toBeFocused();
    await expect(selectedSkill).toBeVisible();
  } finally {
    releaseUpdate();
  }
  await expect(selectedSkill).toHaveCount(0);
  await expect(chooseWorkerSkills).toBeFocused();
  expect((await (await request.get("/api/projects/P-000000000001/agent-resources")).json()).skills).toHaveLength(2);
  await dialog.getByRole("button", { name: "为 Worker 选择 Skills", exact: true }).click();
  const reselected = page.getByRole("dialog", { name: /Worker · Skills/ });
  const reselectedCheckbox = reselected.getByRole("checkbox", { name: "Worker 选择 shared-kit" });
  await reselectedCheckbox.click();
  await expect(reselectedCheckbox).toBeChecked();
  await reselected.getByRole("button", { name: "完成", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "shared-kit", exact: true })).toBeVisible();

  await dialog.getByRole("button", { name: "编辑 Worker 角色指令", exact: true }).click();
  const instruction = page.getByRole("dialog", { name: /Worker · 角色指令/ });
  await instruction.getByRole("button", { name: "编辑", exact: true }).click();
  await instruction.getByRole("textbox", { name: "Worker 角色指令", exact: true }).fill("WORKER_RULE");
  await instruction.getByRole("button", { name: "保存", exact: true }).click();
  await expect(instruction.getByText("WORKER_RULE", { exact: true })).toBeVisible();
  await expect(page.locator(".settings-toast")).toHaveText("Worker 角色指令已保存");
  await expect(page.locator(".settings-toast")).toHaveText("", { timeout: 5000 });
  await instruction.getByRole("button", { name: "关闭", exact: true }).click();
  const roles = await (await request.get("/api/projects/P-000000000001/agent-resources")).json();
  expect(roles.roles.find((role: { role: string }) => role.role === "worker").instruction).toBe("WORKER_RULE");
  expect(roles.roles.find((role: { role: string }) => role.role === "main").instruction).toBe("");

  await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  await dialog.getByRole("button", { name: /^查看 shared-kit/ }).click();
  // Cancel deletion keeps the resource and its reference.
  await dialog.getByRole("button", { name: `操作 Skill shared-kit`, exact: true }).click();
  await page.getByRole("menuitem", { name: "删除 Skill", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: /删除 Skill「shared-kit」/ });
  await expect(confirm.getByText(/Worker/)).toBeVisible();
  await confirm.getByRole("button", { name: "取消", exact: true }).click();
  expect((await (await request.get("/api/projects/P-000000000001/agent-resources")).json()).skills).toHaveLength(2);

  await dialog.getByRole("button", { name: `操作 Skill shared-kit`, exact: true }).click();
  await page.getByRole("menuitem", { name: "删除 Skill", exact: true }).click();
  await confirm.getByRole("button", { name: "删除 Skill", exact: true }).click();
  await expect(dialog.getByText("shared-kit 已删除", { exact: true })).toBeVisible();
  const after = await (await request.get("/api/projects/P-000000000001/agent-resources")).json();
  expect(after.skills.map((skill: { name: string }) => skill.name)).toEqual(["other-kit"]);
  expect(after.roles.every((role: { skillIds: string[] }) => role.skillIds.length === 0)).toBe(true);
  await expect(dialog.locator(".ar-directory-name").filter({ hasText: "other-kit" })).toBeVisible();
  await evidence(page, "skill-deletion");
});

test("reports unknown project references when deletion impact cannot be read", async ({ page, request }) => {
  await createSkill(request, "unknown-impact-kit");
  const dialog = await openSettings(page);
  await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  await dialog.getByRole("button", { name: /^查看 unknown-impact-kit/ }).click();
  await expect(dialog.getByRole("button", { name: "操作 Skill unknown-impact-kit", exact: true })).toBeVisible();
  const projectReads: string[] = [];
  await page.route("**/api/projects/*/agent-resources", async route => {
    projectReads.push(new URL(route.request().url()).pathname);
    await route.fulfill({ status: 500, json: { message: "impact unavailable" } });
  });
  await dialog.getByRole("button", { name: "操作 Skill unknown-impact-kit", exact: true }).click();
  await page.getByRole("menuitem", { name: "删除 Skill", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: /删除 Skill「unknown-impact-kit」/ });
  await expect(confirm.getByText("当前项目的角色引用暂时无法确认。", { exact: true })).toBeVisible();
  await expect(confirm.getByText(/当前项目的使用者：/)).toHaveCount(0);
  expect(projectReads).toEqual(["/api/projects/P-000000000001/agent-resources"]);
  await confirm.getByRole("button", { name: "取消", exact: true }).click();
});

test("keeps Skills usable at 360px with directory return and keyboard menus", async ({ page, request }) => {
  const skill = await createSkill(request, "narrow-kit");
  await addFile(request, skill.id, "references/notes.md", "narrow content");
  await page.setViewportSize({ width: 360, height: 720 });
  const dialog = await openSettings(page);
  await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  const directory = dialog.locator(".ar-directory-name").filter({ hasText: "narrow-kit" });
  await directory.click();
  await dialog.getByRole("button", { name: "references", exact: true }).click();
  await dialog.getByRole("button", { name: "打开 references/notes.md", exact: true }).click();
  await expect(dialog.getByText("narrow content", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "返回 Skills 列表", exact: true }).click();
  await expect(directory).toBeVisible();
  await expect(directory).toBeFocused();
  await page.keyboard.press("Enter");

  await dialog.getByRole("button", { name: "在 narrow-kit 新建文件", exact: true }).click();
  const name = dialog.getByRole("textbox", { name: "新文件名称", exact: true });
  await name.fill("references/created.md");
  await name.press("Enter");
  const created = dialog.getByRole("textbox", { name: "narrow-kit/references/created.md 内容", exact: true });
  await expect(created).toBeVisible();
  await created.fill("created on a narrow screen");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByText("references/created.md 已保存", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "返回 Skills 列表", exact: true }).click();
  await expect(directory).toBeFocused();
  await page.keyboard.press("Enter");

  const menuButton = dialog.getByRole("button", { name: "操作 Skill narrow-kit", exact: true });
  await menuButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "删除 Skill", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem", { name: "删除 Skill", exact: true })).toHaveCount(0);
  await expect(menuButton).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "删除 Skill", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: /删除 Skill「narrow-kit」/ });
  await expect(confirm).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(menuButton).toBeFocused();
  await expect(dialog.getByRole("region", { name: "文件阅读区" })).toBeVisible();
  expect((await (await request.get("/api/projects/P-000000000001/agent-resources")).json()).skills).toHaveLength(1);
  await dialog.getByRole("button", { name: "项目设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Agent", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Main", exact: true })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "TaskLead", exact: true })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Worker", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("deletes files and folders, keeps failures explicit and continues after an empty library", async ({ page, request }) => {
  const skill = await createSkill(request, "delete-kit");
  await addFile(request, skill.id, "references/a.md", "a");
  await addFile(request, skill.id, "references/nested/b.md", "b");
  const dialog = await openSettings(page);
  await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  await dialog.locator(".ar-directory-name").filter({ hasText: "delete-kit" }).click();
  await dialog.getByRole("button", { name: "references", exact: true }).click();
  await dialog.getByRole("button", { name: "nested", exact: true }).click();
  await dialog.getByRole("button", { name: "打开 references/a.md", exact: true }).click();
  await dialog.getByRole("button", { name: "操作文件 references/a.md", exact: true }).click();
  await page.getByRole("menuitem", { name: "删除文件", exact: true }).click();
  const fileConfirm = page.getByRole("dialog", { name: /删除文件「a.md」/ });
  await fileConfirm.getByRole("button", { name: "删除文件", exact: true }).click();
  await expect(dialog.getByText("references/a.md 已删除", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "打开 SKILL.md", exact: true })).toHaveAttribute("aria-pressed", "true");

  await dialog.getByRole("button", { name: "打开 references/nested/b.md", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "打开 references/nested/b.md", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "操作目录 references/nested", exact: true }).click();
  await page.getByRole("menuitem", { name: "删除目录", exact: true }).click();
  const folderConfirm = page.getByRole("dialog", { name: /删除目录「nested」/ });
  await folderConfirm.getByRole("button", { name: "删除目录", exact: true }).click();
  await expect(dialog.getByText("references/nested 已删除", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "打开 SKILL.md", exact: true })).toHaveAttribute("aria-pressed", "true");
  const files = await (await request.get("/api/projects/P-000000000001/agent-resources")).json();
  expect(files.skills[0].fileCount).toBe(1);

  // A failed delete stays visible and is never retried automatically.
  let attempts = 0;
  await page.route("**/api/skills/*/delete-skill", async (route) => {
    attempts += 1;
    await route.fulfill({ status: 500, json: { code: "INTERNAL_ERROR", message: "模拟删除失败" } });
  });
  await dialog.getByRole("button", { name: "操作 Skill delete-kit", exact: true }).click();
  await page.getByRole("menuitem", { name: "删除 Skill", exact: true }).click();
  await page.getByRole("dialog", { name: /删除 Skill「delete-kit」/ })
    .getByRole("button", { name: "删除 Skill", exact: true }).click();
  await expect(dialog.locator(".ar-editor-error")).toContainText("模拟删除失败");
  await page.waitForTimeout(500);
  expect(attempts).toBe(1);
  expect((await (await request.get("/api/projects/P-000000000001/agent-resources")).json()).skills).toHaveLength(1);
  await page.unroute("**/api/skills/*/delete-skill");

  await dialog.getByRole("button", { name: "操作 Skill delete-kit", exact: true }).click();
  await page.getByRole("menuitem", { name: "删除 Skill", exact: true }).click();
  await page.getByRole("dialog", { name: /删除 Skill「delete-kit」/ })
    .getByRole("button", { name: "删除 Skill", exact: true }).click();
  await expect(dialog.getByText("全局库中还没有 Skills", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "新建 Skill", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "选择 Skill 目录导入", exact: true })).toBeVisible();
});


test("localizes Skills and Agent controls in English without losing drafts", async ({ page, request }) => {
  await createSkill(request, "english-kit", "Original description");
  await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await dialog.getByRole("button", { name: "Global settings", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Skills", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Manage global loading", exact: true })).toBeVisible();
  await dialog.locator(".ar-directory-name").filter({ hasText: "english-kit" }).click();
  await dialog.getByRole("button", { name: "Open SKILL.md", exact: true }).click();
  await dialog.getByRole("button", { name: "Edit", exact: true }).click();
  const draft = dialog.getByRole("textbox", { name: "english-kit/SKILL.md content" });
  await draft.fill("Untranslated draft");
  await dialog.getByRole("button", { name: "Project settings", exact: true }).click();
  await dialog.getByRole("tab", { name: "Agent", exact: true }).click();
  await dialog.getByRole("button", { name: "Select Skills for Worker" }).click();
  const selection = page.getByRole("dialog", { name: /Worker · Skills/ });
  const englishCheckbox = selection.getByRole("checkbox", { name: "Worker select english-kit" });
  await englishCheckbox.click();
  await expect(englishCheckbox).toBeChecked();
  await expect(selection.getByText("Selected: 1")).toBeVisible();
  await selection.getByRole("button", { name: "View english-kit" }).click();
  await expect(selection.getByRole("region", { name: "File reading area" })).toBeVisible();
  await expect(selection.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(selection).toBeHidden();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Global settings", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
  await expect(draft).toHaveValue("Untranslated draft");
  await page.route("**/api/skills/*/file", async (route) => {
    if (route.request().method() === "POST")
      await route.fulfill({ status: 500, json: { message: "raw diagnostic" } });
    else await route.continue();
  });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.locator(".ar-editor-error")).toContainText("Operation failed: raw diagnostic");
});

for (const width of [1280, 360]) {
  test(`import preserves current draft and reports failure at ${width}px`, async ({ page, request }) => {
    const skill = await createSkill(request, "existing-kit");
    await addFile(request, skill.id, "references/notes.md", "saved");
    const source = await directory({ "SKILL.md": "---\nname: imported-kit\ndescription: Imported.\n---\n\n# Import\n" });
    await page.setViewportSize({ width, height: 720 });
    const dialog = await openSettings(page);
    await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
    const row = dialog.locator(".ar-directory-name").filter({ hasText: "existing-kit" });
    await expect(row).toBeVisible();
    await expect(dialog.getByRole("region", { name: "文件阅读区" })).toHaveCount(0);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/skills/import", async route => { await pending; await route.continue(); }, { times: 1 });
    await dialog.getByLabel("Skill 目录选择器").setInputFiles(source.root);
    const folder = dialog.getByRole("button", { name: "references", exact: true });
    const draft = dialog.getByRole("textbox", { name: "existing-kit/references/notes.md 内容" });
    try {
      await row.click();
      await folder.click();
      await dialog.getByRole("button", { name: "打开 references/notes.md" }).click();
      await dialog.getByRole("button", { name: "编辑", exact: true }).click();
      await draft.fill("unsaved");
    } finally { release(); }
    await expect(dialog.getByText("imported-kit 已导入，未分配给角色。" )).toBeVisible();
    await expect(folder).toHaveAttribute("aria-expanded", "true");
    await expect(draft).toHaveValue("unsaved");
    await page.route("**/api/skills/import", route => route.fulfill({ status: 500, json: { message: "import failed diagnostic" } }));
    await dialog.getByLabel("Skill 目录选择器").setInputFiles(source.root);
    await expect(dialog.locator(".ar-import-error")).toContainText("import failed diagnostic");
    await expect(dialog.getByText("imported-kit 已导入，未分配给角色。" )).toHaveCount(0);
    await expect(draft).toHaveValue("unsaved");
    await dialog.getByRole("button", { name: "返回 Skills 列表" }).click();
    await expect(dialog.getByRole("button", { name: /^查看 imported-kit/ })).toBeVisible();
    expect((await (await request.get("/api/projects/P-000000000001/agent-resources")).json()).skills).toHaveLength(2);
  });

  test(`role selection reads inline and returns at ${width}px`, async ({ page, request }) => {
    const skill = await createSkill(request, "read-kit");
    await addFile(request, skill.id, "references/notes.md", "supporting content");
    await page.setViewportSize({ width, height: 720 });
    const dialog = await openSettings(page);
    await dialog.getByRole("button", { name: "项目设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Agent", exact: true }).click();
    const opener = dialog.getByRole("button", { name: "为 Worker 选择 Skills" });
    await opener.click();
    const selection = page.getByRole("dialog", { name: /Worker · Skills/ });
    const search = selection.getByRole("textbox", { name: "搜索可选 Skills" });
    await search.fill("read-kit");
    const checkbox = selection.getByRole("checkbox", { name: "Worker 选择 read-kit" });
    await checkbox.click();
    await expect(checkbox).toBeChecked();
    const view = selection.getByRole("button", { name: "查看 read-kit" });
    const reader = selection.getByRole("region", { name: "文件阅读区" });
    if (width > 700) await expect(reader.getByText("选择一个 Skill 查看文件。" )).toBeVisible();
    await view.click();
    await expect(selection.getByRole("dialog")).toHaveCount(0);
    await expect(reader.getByText("SKILL.md", { exact: true }).first()).toBeVisible();
    await reader.getByRole("button", { name: "references", exact: true }).click();
    await reader.getByRole("button", { name: "打开 references/notes.md" }).click();
    await expect(reader.getByText("supporting content")).toBeVisible();
    if (width === 360) await page.keyboard.press("Escape");
    else await reader.getByRole("button", { name: "返回选择" }).first().click();
    await expect(view).toBeFocused();
    await expect(search).toHaveValue("read-kit");
    await expect(checkbox).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(selection).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test(`role selection preserves scroll position on return at ${width}px`, async ({ page, request }) => {
    for (let i = 0; i < 15; i++) await createSkill(request, `scroll-choice-${String(i).padStart(2, "0")}`);
    await page.setViewportSize({ width, height: 720 });
    const dialog = await openSettings(page);
    await dialog.getByRole("button", { name: "项目设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Agent", exact: true }).click();
    await dialog.getByRole("button", { name: "为 Worker 选择 Skills" }).click();
    const selection = page.getByRole("dialog", { name: /Worker · Skills/ });
    const search = selection.getByRole("textbox", { name: "搜索可选 Skills" });
    await search.fill("scroll-choice");
    const list = selection.locator(".ar-selection-list");
    const view = selection.getByRole("button", { name: "查看 scroll-choice-12" });
    await view.scrollIntoViewIfNeeded();
    const before = await list.evaluate(el => el.scrollTop);
    expect(before).toBeGreaterThan(0);
    await view.click();
    await selection.getByRole("button", { name: "返回选择" }).first().click();
    await expect(view).toBeFocused();
    expect(await list.evaluate(el => el.scrollTop)).toBe(before);
    await expect(search).toHaveValue("scroll-choice");
  });

  test(`failed inline read can return at ${width}px`, async ({ page, request }) => {
    const skill = await createSkill(request, "missing-kit");
    await page.setViewportSize({ width, height: 720 });
    const dialog = await openSettings(page);
    await dialog.getByRole("button", { name: "项目设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Agent", exact: true }).click();
    await dialog.getByRole("button", { name: "为 Worker 选择 Skills" }).click();
    const selection = page.getByRole("dialog", { name: /Worker · Skills/ });
    await page.route(`**/api/projects/P-000000000001/agent-resources/skills/${skill.id}/file?**`, route => route.fulfill({ status: 500, json: { message: "read failed" } }));
    const view = selection.getByRole("button", { name: "查看 missing-kit" });
    await view.click();
    await expect(selection.getByRole("alert")).toContainText("read failed");
    await selection.getByRole("button", { name: "返回选择" }).first().click();
    await expect(view).toBeFocused();
    await expect(selection).toBeVisible();
  });
}

for (const width of [1280, 360]) {
  for (const language of ["zh", "en"] as const) {
    test(`Skill tree menus and folding at ${width}px (${language})`, async ({ page, request }) => {
      const skill = await createSkill(request, "geometry-kit");
      await addFile(request, skill.id, "references/notes.md", "saved");
      await addFile(request, skill.id, "examples/demo.md", "demo");
      await page.setViewportSize({ width, height: 720 });
      if (language === "en") await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
      await page.goto("/projects/P-000000000001");
      await page.getByRole("button", { name: language === "zh" ? "设置" : "Settings", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: language === "zh" ? "设置" : "Settings", exact: true });
      await dialog.getByRole("button", { name: language === "zh" ? "全局设置" : "Global settings", exact: true }).click();
      await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
      const skillRow = dialog.locator(".ar-directory-name").filter({ hasText: "geometry-kit" });
      const folder = dialog.getByRole("button", { name: "references", exact: true });
      await expect(folder).toHaveCount(0);
      await skillRow.press("Enter");
      await expect(folder).toHaveAttribute("aria-expanded", "false");
      await folder.click();
      await expect(dialog.getByRole("button", { name: "examples", exact: true })).toBeVisible();
      const openFile = dialog.getByRole("button", { name: language === "zh" ? "打开 references/notes.md" : "Open references/notes.md", exact: true });
      await openFile.click();
      await dialog.getByRole("button", { name: language === "zh" ? "编辑" : "Edit", exact: true }).click();
      const editor = dialog.locator("textarea.ar-body-input");
      await editor.fill("unsaved draft");
      await folder.press("Enter");
      await expect(folder).toHaveAttribute("aria-expanded", "false");
      await expect(openFile).toHaveCount(0);
      await expect(editor).toHaveValue("unsaved draft");
      await folder.click();
      await expect(openFile).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");
      await expect(skillRow).toBeFocused();
      await page.keyboard.press("Space");
      await expect(dialog.locator(".ar-file-path")).toHaveText("SKILL.md");
      await expect(folder).toHaveAttribute("aria-expanded", "true");
      await openFile.click();
      await expect(editor).toHaveValue("unsaved draft");
      await expect(dialog.getByRole("button", { name: language === "zh" ? "操作文件 SKILL.md" : "Actions for file SKILL.md", exact: true })).toHaveCount(0);
      const names = language === "zh"
        ? ["操作 Skill geometry-kit", "操作目录 references", "操作文件 references/notes.md"]
        : ["Actions for Skill geometry-kit", "Actions for directory references", "Actions for file references/notes.md"];
      for (const name of names) {
        const trigger = page.locator(`[data-skill-menu-trigger][aria-label="${name}"]`);
        await trigger.click();
        const menu = page.locator("[data-skill-menu]");
        await expect(menu).toBeVisible();
        const a = (await trigger.boundingBox())!;
        const b = (await menu.boundingBox())!;
        expect(Math.abs(a.x + a.width - b.x - b.width)).toBeLessThanOrEqual(2);
        expect(Math.min(Math.abs(b.y - (a.y + a.height)), Math.abs(a.y - (b.y + b.height)))).toBeLessThanOrEqual(6);
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width).toBeLessThanOrEqual(width);
        await page.keyboard.press("Escape");
        await expect(menu).toHaveCount(0);
        await expect(trigger).toBeFocused();
        await expect(skillRow).toBeHidden();
        await expect(folder).toHaveAttribute("aria-expanded", "true");
      }
      const add = dialog.getByRole("button", { name: language === "zh" ? "在 references 新建文件" : "Create file in references", exact: true });
      await add.click();
      await expect(folder).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Escape");
    });
  }
}

for (const width of [1280, 360]) {
  test(`Skill menu follows scrolling in a short viewport at ${width}px`, async ({ page, request }) => {
    const skill = await createSkill(request, "scroll-kit");
    for (let i = 0; i < 20; i++) await addFile(request, skill.id, `references/${String(i).padStart(2, "0")}.md`, "test");
    await page.setViewportSize({ width, height: 400 });
    const dialog = await openSettings(page);
    await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
    await dialog.locator(".ar-directory-name").filter({ hasText: /scroll-kit|flip-kit/ }).click();
    await dialog.getByRole("button", { name: "references", exact: true }).click();
    const trigger = page.locator('[data-skill-menu-trigger][aria-label="操作文件 references/19.md"]');
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    const menu = page.locator("[data-skill-menu]");
    await expect(menu).toBeVisible();
    const check = async () => {
      const a = (await trigger.boundingBox())!;
      const b = (await menu.boundingBox())!;
      expect(Math.abs(a.x + a.width - b.x - b.width)).toBeLessThanOrEqual(2);
      expect(Math.min(Math.abs(b.y - a.y - a.height), Math.abs(a.y - b.y - b.height))).toBeLessThanOrEqual(6);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(400);
    };
    await check();
    await page.locator(".ar-reader-tree").evaluate(el => { el.scrollTop -= 20; });
    await expect.poll(async () => {
      const a = await trigger.boundingBox(); const b = await menu.boundingBox();
      return a && b ? Math.min(Math.abs(b.y - a.y - a.height), Math.abs(a.y - b.y - b.height)) : 999;
    }).toBeLessThanOrEqual(6);
    await check();
  });

  test(`Skill menu flips above its trigger when bottom space is insufficient at ${width}px`, async ({ page, request }) => {
    const skill = await createSkill(request, "flip-kit");
    for (let i = 0; i < 20; i++) await addFile(request, skill.id, `references/${String(i).padStart(2, "0")}.md`, "test");
    await page.setViewportSize({ width, height: 200 });
    const dialog = await openSettings(page);
    await dialog.getByRole("button", { name: "全局设置", exact: true }).click();
  await dialog.getByRole("tab", { name: "Skills", exact: true }).click();
    await dialog.locator(".ar-directory-name").filter({ hasText: /scroll-kit|flip-kit/ }).click();
    await dialog.getByRole("button", { name: "references", exact: true }).click();
    const trigger = page.locator('[data-skill-menu-trigger][aria-label="操作文件 references/19.md"]');
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    const menu = page.locator("[data-skill-menu]");
    await expect(menu).toBeVisible();
    const a = (await trigger.boundingBox())!;
    const b = (await menu.boundingBox())!;
    // The menu and its gap cannot fit below while respecting the viewport collision padding.
    expect(200 - 12 - (a.y + a.height)).toBeLessThan(b.height + 4);
    expect(b.y + b.height).toBeLessThanOrEqual(a.y);
    expect(a.y - (b.y + b.height)).toBeLessThanOrEqual(6);
    expect(Math.abs(a.x + a.width - b.x - b.width)).toBeLessThanOrEqual(2);
    expect(b.y).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  });
}
