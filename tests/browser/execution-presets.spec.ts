import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Task } from "../../src/shared/contracts";
import type { ExecutionCandidates, ExecutionPreset, ExecutionTeam } from "../../src/shared/execution-presets";

interface Project { id: string; sessionId: string; proposalId: string; title: string; local: string; localId: string; repo: string }
interface Fixture { projects: [Project, Project]; label: string; leadModelId: string; workerModelId: string; shared: { id: string; name: string } }
const prefix = (project: Project) => `/api/projects/${project.id}`;
async function setup(request: APIRequestContext): Promise<Fixture> {
  const response = await request.post("/__test/execution-handoff");
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
const catalogs = (request: APIRequestContext, project: Project) => request.get(`${prefix(project)}/execution-team-candidates`).then(response => response.json() as Promise<ExecutionCandidates>);
const presets = async (request: APIRequestContext, project: Project): Promise<ExecutionPreset[]> => (await (await request.get(`${prefix(project)}/execution-presets`)).json()).presets;
const confirmURL = (project: Project) => `${prefix(project)}/sessions/${project.sessionId}/confirm`;
const submit = (page: Page, project: Project, button: Locator) => Promise.all([
  page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(confirmURL(project))),
  button.click(),
]).then(([response]) => response);

async function open(page: Page, project: Project, language: "en" | "zh-CN", width = 1440) {
  await page.addInitScript(({ id, sessionId, language }) => {
    localStorage.setItem("pidone.language", language);
    localStorage.setItem(`pidone-ui:${id}`, JSON.stringify({ version: 0, state: { sessionId } }));
  }, { id: project.id, sessionId: project.sessionId, language });
  await page.setViewportSize({ width, height: 844 });
  await page.goto(`/projects/${project.id}`);
  await page.getByRole("navigation", { name: language === "en" ? "Workspace navigation" : "工作区导航" }).getByRole("button", { name: "Chat", exact: true }).click();
  const entry = page.locator(`[data-proposal-id="${project.proposalId}"]`).getByRole("button", { name: language === "en" ? "View proposal" : "查看提案", exact: true });
  await entry.click();
  return { entry, dialog: page.getByRole("dialog", { name: project.title, exact: true }) };
}
const baseCopy = { enroll: "Default configuration", selector: "Execution preset", adjust: "Adjust team for this task", search: "Search Skills", editBack: "Back to proposal, keep this selection", create: "Create and run", back: "Back to chat", approval: "Require human review before merge", reset: "Restore original preset" };
const zhCopy = { enroll: "默认配置", selector: "执行方案", adjust: "调整本次执行团队", search: "搜索 Skills", editBack: "返回提案，保留本次选择", create: "创建并执行", back: "返回聊天", approval: "合并前需要人工验收", reset: "恢复原方案" };

for (const language of ["en", "zh-CN"] as const) for (const width of [1440, 360])
  test(`compact handoff ${language} ${width}px keeps the real reader and keyboard position`, async ({ page, request }, info) => {
    const fixture = await setup(request);
    const project = fixture.projects[0];
    const copy = language === "en" ? baseCopy : zhCopy;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(`**${prefix(project)}/execution-team-candidates`, async route => { await gate; await route.continue(); }, { times: 1 });
    try {
      const { dialog, entry } = await open(page, project, language, width);
      const reader = dialog.locator("[data-change-reader]");
      const body = dialog.locator("[data-change-reader-body]");
      await expect(body).toContainText("Verify the implementation");
      await expect(dialog.getByRole("button", { name: copy.create, exact: true })).toBeDisabled();
      await expect(dialog.locator(".ep-count")).toHaveCount(0);
      release();
      const selector = dialog.getByRole("button", { name: language === "en" ? `${copy.selector}: ${copy.enroll}` : `${copy.selector}：${copy.enroll}`, exact: true });
      await expect(selector).toBeVisible();
      await expect(dialog.locator(".ep-member")).toHaveCount(2);
      const leadLabel = await dialog.locator('[data-execution-role="taskLead"] .ep-summary-model').getAttribute("title");
      const workerLabel = await dialog.locator('[data-execution-role="worker"] .ep-summary-model').getAttribute("title");
      expect(leadLabel).toContain(fixture.leadModelId.slice(3));
      expect(workerLabel).toContain(fixture.workerModelId.slice(3));
      expect(leadLabel).not.toMatch(/\/one|\/two|fixture-key/);
      expect(workerLabel).not.toEqual(leadLabel);
      const create = dialog.getByRole("button", { name: copy.create, exact: true });
      await expect(create).toBeEnabled();
      await expect(create).toBeInViewport();
      await expect(dialog.getByRole("button", { name: copy.back, exact: true })).toBeInViewport();
      await page.screenshot({ path: info.outputPath(`handoff-${language}-${width}-review.png`) });
      if (width === 360) await dialog.getByRole("button", { name: language === "en" ? "Show file directory" : "显示文件目录" }).click();
      await reader.getByRole("button", { name: "design.md", exact: true }).click();
      await expect(body).toContainText("Review detail 32");
      const scroll = await body.evaluate(node => { node.scrollTop = 550; return node.scrollTop; });
      expect(scroll).toBeGreaterThan(0);

      const tune = dialog.getByRole("button", { name: copy.adjust, exact: true });
      await selector.focus();
      await page.keyboard.press("Tab"); // Save as, then Adjust.
      await page.keyboard.press("Tab");
      await expect(tune).toBeFocused();
      await expect(tune).toHaveCSS("outline-width", "2px");
      await expect(tune.locator(".ep-tooltip")).toBeVisible();
      await page.keyboard.press("Enter");
      const editor = dialog.locator(".ep-editor");
      await expect(editor).toBeVisible();
      await expect(reader).toHaveCount(1); // Moving into the editor never unmounts the reader.
      const search = editor.getByRole("searchbox", { name: copy.search });
      await search.fill(project.local.slice(0, 10));
      const row = editor.locator('[data-skill-scope="project"]').filter({ hasText: project.local });
      await expect(row).toBeVisible();
      const worker = row.getByRole("checkbox", { name: `Worker: ${project.local}` });
      // The role/Skill separator is localized.
      const localWorker = language === "en" ? worker : row.getByRole("checkbox", { name: `Worker：${project.local}` });
      await expect(localWorker).toBeChecked();
      await localWorker.uncheck();
      await expect(row.locator("input").first()).not.toBeChecked();
      await expect(dialog.locator(".ep-summary")).toHaveAttribute("data-adjusted", "true");
      const overflow = await dialog.evaluate(element => ({
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        dialog: element.scrollWidth - element.clientWidth,
        editor: (() => { const box = element.querySelector(".ep-editor .ep-scroll")!; return box.scrollWidth - box.clientWidth; })(),
      }));
      expect(overflow).toEqual({ page: 0, dialog: 0, editor: 0 });
      await expect(editor.locator(".ep-cell").first()).toHaveCSS("min-height", width === 360 ? "40px" : "36px");
      await page.screenshot({ path: info.outputPath(`handoff-${language}-${width}-editor.png`) });
      await page.keyboard.press("Escape");
      await expect(search).toHaveValue("");
      await expect(search).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(tune).toBeFocused();
      await expect(body).toContainText("Review detail 32");
      await expect.poll(() => body.evaluate(node => node.scrollTop)).toBe(scroll);
      await dialog.getByRole("button", { name: copy.back, exact: true }).click();
      await expect(entry).toBeFocused();
      await entry.click();
      await expect(dialog.locator(".ep-summary")).toHaveAttribute("data-adjusted", "true");
      await dialog.getByRole("button", { name: copy.reset }).click();
      await expect(dialog.locator(".ep-summary")).toHaveAttribute("data-adjusted", "false");
      await expect(dialog.getByRole("checkbox", { name: copy.approval })).not.toBeChecked();
    } finally { release(); }
  });

function summary(dialog: Locator, role: "taskLead" | "worker") { return dialog.locator(`[data-execution-role="${role}"]`); }
const editorOf = (dialog: Locator) => dialog.locator(".ep-editor");
const selectorOf = (dialog: Locator) => dialog.locator(".ep-trigger");
const optionFor = (root: Locator, name: string) => root.locator(".ep-plan-choice").filter({ hasText: name });
async function choose(dialog: Locator, name: string) {
  await selectorOf(dialog).click();
  await optionFor(dialog, name).click();
}
async function manage(dialog: Locator) {
  await selectorOf(dialog).click();
  await dialog.getByRole("button", { name: "Manage execution presets" }).click();
  return dialog.locator(".ep-library");
}
const modelSelect = (dialog: Locator, role: string) => dialog.getByRole("combobox", { name: `${role} model`, exact: true });
async function chooseModel(dialog: Locator, role: string, connectionId: string) {
  const select = modelSelect(dialog, role);
  const option = select.locator("option").filter({ hasText: connectionId.slice(3) });
  await select.selectOption((await option.getAttribute("value"))!);
}

// Every successful save and confirmation in this test hits the production route.
test("save both modes, reuse across projects, preserve a chosen team, and correct a rejected handoff", async ({ page, context, request }, info) => {
  test.setTimeout(100_000);
  const fixture = await setup(request);
  const [a, b] = fixture.projects;
  const baseline = await catalogs(request, a);
  const workerRef = baseline.models.find(item => item.ref.source === "managed" && item.ref.connectionId === fixture.workerModelId)!.ref;
  const leadRef = baseline.defaults.taskLead.model!;
  const { dialog, entry } = await open(page, a, "en");
  await expect(selectorOf(dialog)).toContainText("Default configuration");
  await expect(summary(dialog, "taskLead")).toContainText("1 Skills");
  await expect(summary(dialog, "worker")).toContainText("1 Skills");

  // A preset library outage does not un-know the already loaded team.
  await page.route(`**${prefix(a)}/execution-presets`, route => route.fulfill({ status: 503, json: { code: "EXECUTION_PRESETS_UNAVAILABLE" } }), { times: 1 });
  await selectorOf(dialog).click();
  await expect(dialog.getByRole("alert")).toContainText("Could not load execution presets");
  await expect(dialog.getByText("No execution presets yet.", { exact: false })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(selectorOf(dialog)).toBeFocused();
  await expect(dialog.getByRole("button", { name: baseCopy.create, exact: true })).toBeEnabled();
  await dialog.getByRole("checkbox", { name: baseCopy.approval }).check();
  await dialog.getByRole("button", { name: baseCopy.adjust }).click();
  const editor = editorOf(dialog);
  await chooseModel(editor, "Worker", fixture.leadModelId);
  await editor.getByRole("checkbox", { name: `TaskLead: ${fixture.shared.name}` }).uncheck();
  const workerLabel = await summary(dialog, "worker").locator(".ep-summary-model").getAttribute("title");
  expect(workerLabel).toContain(fixture.leadModelId.slice(3));
  await editor.getByRole("button", { name: baseCopy.editBack }).click();
  await choose(dialog, "Default configuration");
  await expect(summary(dialog, "worker").locator(".ep-summary-model")).toHaveAttribute("title", new RegExp(fixture.workerModelId.slice(3)));
  await dialog.getByRole("button", { name: "Undo switch and restore adjustments" }).click();
  await expect(summary(dialog, "worker").locator(".ep-summary-model")).toHaveAttribute("title", workerLabel!);
  await expect(dialog.getByRole("checkbox", { name: baseCopy.approval })).toBeChecked();
  await dialog.getByRole("button", { name: baseCopy.back }).click();
  await entry.click();
  await expect(summary(dialog, "taskLead")).toContainText("0 Skills");

  const saveAs = dialog.getByRole("button", { name: "Save as execution preset" });
  await saveAs.click();
  let form = dialog.locator(".ep-form");
  const name = form.getByRole("textbox", { name: "Preset name" });
  await expect(name).toBeFocused();
  await name.fill("Handoff full");
  await expect(form.getByText(`Not saved: ${a.local}`, { exact: true })).toBeVisible();
  await expect(form.getByText("What will be saved")).toBeVisible();
  await page.screenshot({ path: info.outputPath("handoff-en-save-as.png") });
  await form.getByRole("button", { name: "Save and use for this task" }).click();
  await expect(selectorOf(dialog)).toContainText("Handoff full");
  await expect(summary(dialog, "worker")).toContainText("1 Skills");
  const [full] = await presets(request, a);
  expect(full).toMatchObject({ name: "Handoff full", skills: { taskLead: [], worker: [] }, models: { taskLead: leadRef, worker: leadRef } });
  await saveAs.click();
  await name.fill(" handoff FULL ");
  await form.getByRole("button", { name: "Save and use for this task" }).click();
  await expect(form.getByRole("alert")).toContainText("A preset already has this name");
  await expect(name).toHaveValue(" handoff FULL ");
  await expect.poll(() => presets(request, a)).toEqual([full]);
  await name.fill("Handoff models");
  await form.getByRole("checkbox", { name: /Save models only/ }).check();
  await form.getByRole("button", { name: "Save and use for this task" }).click();
  await expect(selectorOf(dialog)).toContainText("Handoff models");
  await expect(dialog.locator(".ep-summary")).toHaveAttribute("data-adjusted", "true");
  await expect(summary(dialog, "taskLead")).toContainText("0 Skills");
  const modelsOnly = (await presets(request, a)).find(item => item.name === "Handoff models")!;
  expect(modelsOnly).not.toHaveProperty("skills");

  const otherPage = await context.newPage();
  const other = (await open(otherPage, b, "en")).dialog;
  const library = await manage(other);
  await expect(library.getByText("Handoff full", { exact: true })).toBeVisible();
  await expect(library.getByText("Handoff models", { exact: true })).toBeVisible();
  await library.getByRole("button", { name: "New execution preset", exact: true }).click();
  form = other.locator(".ep-form");
  await form.getByRole("textbox", { name: "Preset name" }).fill("Library creation");
  await form.getByRole("button", { name: "Save execution preset", exact: true }).click();
  await expect(library.getByText("Library creation", { exact: true })).toBeVisible();
  await expect.poll(() => presets(request, a)).toContainEqual(expect.objectContaining({ name: "Library creation" }));
  const del = library.getByRole("button", { name: "Delete “Handoff full”", exact: true });
  await del.click();
  await expect(library.getByRole("button", { name: "Cancel deletion" })).toBeFocused();
  await otherPage.keyboard.press("Escape");
  await expect(del).toBeFocused();
  await library.getByRole("button", { name: "Use “Handoff models” for this task" }).click();
  await expect(summary(other, "taskLead")).toContainText("1 Skills");
  await expect(summary(other, "worker").locator(".ep-count")).toHaveAttribute("title", `Available Skills: ${b.local}`);
  await choose(other, "Handoff full");
  await expect(summary(other, "taskLead")).toContainText("0 Skills");
  await expect(summary(other, "worker").locator(".ep-count")).toHaveAttribute("title", `Available Skills: ${b.local}`);
  await other.getByRole("checkbox", { name: baseCopy.approval }).check();

  await manage(other);
  await library.getByRole("button", { name: "Edit “Handoff full”" }).click();
  form = other.locator(".ep-form");
  const otherName = form.getByRole("textbox", { name: "Preset name" });
  await otherName.fill("Draft stale edit");
  const changed = await request.post(`${prefix(a)}/execution-presets/${full!.id}`, { data: {
    name: "Handoff updated", models: { taskLead: leadRef, worker: workerRef }, skills: full!.skills, expectedVersion: full!.version,
  } });
  expect(changed.ok(), await changed.text()).toBe(true);
  await form.getByRole("button", { name: "Save execution preset" }).click();
  await expect(form.getByRole("alert")).toContainText("This preset has changed or been deleted");
  await expect(otherName).toHaveValue("Draft stale edit");
  await otherPage.keyboard.press("Escape");
  await expect(library.getByText("Handoff updated", { exact: true })).toBeVisible();
  await library.getByRole("button", { name: "Edit “Handoff updated”" }).click();
  await otherName.fill("Handoff renamed");
  await form.getByRole("button", { name: "Save execution preset" }).click();
  await expect(library.getByText("Handoff renamed", { exact: true })).toBeVisible();
  await library.getByRole("button", { name: "Delete “Handoff renamed”" }).click();
  await library.getByRole("button", { name: "Confirm preset deletion" }).click();
  await expect(library.getByText("Handoff renamed", { exact: true })).toHaveCount(0);
  await otherPage.keyboard.press("Escape");
  await expect(selectorOf(other)).toContainText("Handoff full");
  await expect(summary(other, "worker").locator(".ep-summary-model")).toHaveAttribute("title", workerLabel!);

  await rm(join(b.repo, ".agents", "skills", b.local, "SKILL.md"));
  const creation = other.getByRole("button", { name: baseCopy.create, exact: true });
  const failed = await submit(otherPage, b, creation);
  expect(failed.status()).toBe(409);
  expect(await failed.json()).toMatchObject({ code: "EXECUTION_SELECTION_INVALID", issues: [{ role: "worker", skillId: b.localId }] });
  await expect(creation).toBeDisabled();
  await expect(other.getByRole("checkbox", { name: baseCopy.approval })).toBeChecked();
  await expect(other.getByRole("alert")).toContainText(b.local);
  await other.getByRole("button", { name: "Check unavailable resources" }).click();
  await editorOf(other).getByRole("checkbox", { name: `Worker: ${b.local}` }).uncheck();
  const accepted = await submit(otherPage, b, creation);
  expect(accepted.status(), await accepted.text()).toBe(202);
  const chosen: ExecutionTeam = { taskLead: { model: leadRef, skillIds: [] }, worker: { model: leadRef, skillIds: [] } };
  expect(accepted.request().postDataJSON()).toEqual({ proposalId: b.proposalId, action: "confirm", approval: "human", team: chosen });
  await expect(other).toBeHidden();
  const { id: taskId } = await accepted.json() as Task;
  await expect.poll(async () => (await (await request.get(`/__test/execution-handoff/${b.id}/${taskId}`)).json())).toMatchObject({ team: chosen,
    calls: expect.arrayContaining([expect.objectContaining({ taskId, role: "taskLead", connectionId: fixture.leadModelId, skillIds: [] })]),
  });
  const repeated = await request.post(confirmURL(b), { data: accepted.request().postDataJSON() });
  expect(repeated.ok()).toBe(false);
  await otherPage.close();
});

test("a new proposal starts independently and default confirmation persists the displayed team", async ({ page, request }) => {
  const fixture = await setup(request);
  const project = fixture.projects[0];
  const { dialog } = await open(page, project, "en");
  await dialog.getByRole("button", { name: baseCopy.adjust }).click();
  await editorOf(dialog).getByRole("checkbox", { name: `Worker: ${project.local}` }).uncheck();
  await dialog.getByRole("checkbox", { name: baseCopy.approval }).check();
  const replacement = await request.post("/__test/execution-handoff/proposal", { data: { projectId: project.id, title: "Another handoff" } });
  expect(replacement.ok(), await replacement.text()).toBe(true);
  await expect(dialog.getByText("Past proposal · Read only")).toBeVisible();
  await expect(dialog.locator(".ep-summary")).toHaveCount(0);
  await page.keyboard.press("Escape");
  const { proposalId } = await replacement.json();
  await page.locator(`[data-proposal-id="${proposalId}"]`).getByRole("button", { name: "View proposal" }).click();
  const revised = page.getByRole("dialog", { name: "Another handoff", exact: true });
  await expect(selectorOf(revised)).toHaveText("Default configuration");
  await expect(revised.getByRole("checkbox", { name: baseCopy.approval })).not.toBeChecked();
  await expect(summary(revised, "worker").locator(".ep-count")).toHaveAttribute("title", `Available Skills: ${project.local}`);
  const { defaults } = await catalogs(request, project);
  const expected = { taskLead: { model: defaults.taskLead.model, skillIds: defaults.taskLead.skillIds }, worker: { model: defaults.worker.model, skillIds: defaults.worker.skillIds } };
  const accepted = await submit(page, project, revised.getByRole("button", { name: baseCopy.create, exact: true }));
  expect(accepted.status(), await accepted.text()).toBe(202);
  expect(accepted.request().postDataJSON()).toEqual({ proposalId, action: "confirm", approval: "auto", team: expected });
  const { id: taskId } = await accepted.json() as Task;
  await expect.poll(async () => (await (await request.get(`/__test/execution-handoff/${project.id}/${taskId}`)).json())).toMatchObject({ team: expected,
    calls: expect.arrayContaining([expect.objectContaining({ taskId, role: "taskLead", connectionId: fixture.leadModelId, skillIds: [fixture.shared.id] })]),
  });
});
