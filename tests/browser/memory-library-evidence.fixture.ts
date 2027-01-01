import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { MemoryCreate, MemoryEntry, MemoryLibraryItem } from "../../src/shared/memory";

export const project = "/projects/P-000000000001";
export const memoryApi = `/api${project}/memory`;
export const entryRow = (page: Page, id: string) => page.locator(`[data-memory-entry="${id}"]`);
export const deleteRow = (page: Page, id: string) => page.locator(`[data-memory-delete="${id}"]`);

export async function addMemory(request: APIRequestContext, fields: Partial<MemoryCreate> & Pick<MemoryCreate, "title">) {
  const response = await request.post(memoryApi, { data: { role: "main", scope: "project", type: "fact", content: "", ...fields } });
  expect(response.status()).toBe(201);
  return await response.json() as MemoryEntry;
}

export async function openLibrary(page: Page, en = false) {
  if (en) await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto(project);
  await page.getByRole("navigation", { name: en ? "Workspace navigation" : "工作区导航" }).getByRole("button", { name: en ? "Memory library" : "记忆库" }).click();
  return page.getByRole("region", { name: en ? "Memory library" : "记忆库" });
}

export const customSelect = (page: Page) => page.evaluate(() => CSS.supports("appearance: base-select") && CSS.supports("selector(::picker(select))"));

async function expectUnobstructed(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 0.99 });
  expect(await control.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(true);
}

const sizes = ["desktop-zh", "desktop-en", "split-en", "360-zh", "360-en", "390-zh", "390-en"] as const;
export function libraryEvidenceTests() {
  for (const layout of sizes) test(`library layout and real Select (${layout})`, async ({ browser, browserName, request }) => {
    const en = layout.endsWith("en"), narrow = layout.startsWith("3"), split = layout.startsWith("split");
    const viewport = { width: narrow ? Number(layout.slice(0, 3)) : split ? 1100 : 1366, height: narrow ? 800 : 768 };
    const output = process.env.PIDONE_MEMORY_LIBRARY_EVIDENCE;
    if (output && !isAbsolute(output)) throw new Error("PIDONE_MEMORY_LIBRARY_EVIDENCE must be an absolute path");
    const evidence = output && browserName === "chromium" ? output : undefined;
    if (evidence) await mkdir(evidence, { recursive: true });
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, ignoreHTTPSErrors: test.info().project.use.ignoreHTTPSErrors,
      viewport, locale: "zh-CN", hasTouch: narrow });
    const entries: MemoryEntry[] = [];
    try {
      const page = await context.newPage();
      if (en) await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
      for (let i = 0; i < 12; i++) entries.push(await addMemory(request, {
        title: `${en ? "Trail atlas" : "步行地图"} ${String(i + 1).padStart(2, "0")}`,
        content: en ? "Review trail signs before sharing the next map." : "分享新版地图前，先核对步道标牌。",
        type: (["fact", "preference", "decision", "procedure"] as const)[i % 4], scope: i % 2 ? "global" : "project",
      }));
      const long = await addMemory(request, {
        title: narrow ? (en ? "Accessibility audit for the updated pedestrian route and evening wayfinding" : "夜间步道及入口照明的志愿者巡查与步行路线标牌核对流程") : en ? "Evening route checklist" : "夜间路线核对清单",
        content: (en ? "Check the entrances and compare the signs.\n" : "逐一核对入口和路线标牌。\n").repeat(76) + "NightGate archive",
        type: "procedure", scope: "global",
      });
      entries.push(long);
      let sessionId: string | undefined;
      const chatMessage = "Review the river entrance before publishing the trail atlas.";
      if (split) {
        const response = await request.post(`/api${project}/sessions`, { data: { name: "Trail atlas · local reading" } });
        expect(response.ok()).toBe(true);
        ({ id: sessionId } = await response.json());
        expect((await request.post(`/__test/messages/${sessionId}`, { data: { type: "text", content: chatMessage } })).ok()).toBe(true);
      }
      const requests: { method: string; path: string }[] = [];
      const responses: { path: string; status: number; rows: number; maxExcerpt: number; includesContent: boolean }[] = [];
      page.on("request", req => {
        const url = new URL(req.url());
        if (url.pathname === memoryApi || url.pathname.startsWith(`${memoryApi}/`)) requests.push({ method: req.method(), path: url.pathname + url.search });
      });
      page.on("response", async response => {
        const url = new URL(response.url());
        if (url.pathname !== memoryApi || response.request().method() !== "GET" || !response.ok()) return;
        const rows = await response.json() as MemoryLibraryItem[];
        responses.push({ path: url.pathname + url.search, status: response.status(), rows: rows.length,
          maxExcerpt: Math.max(0, ...rows.map(row => [...row.excerpt].length)), includesContent: rows.some(row => "content" in row) });
      });
      await page.goto(split ? `${project}?chat=${sessionId}` : project);
      const name = en ? "Memory library" : "记忆库";
      const navigation = page.getByRole("navigation", { name: en ? "Workspace navigation" : "工作区导航" });
      const tab = navigation.getByRole("button", { name, exact: true });
      if (split) {
        await expect(page.getByRole("textbox", { name: "Enter message" })).toBeVisible();
        await page.getByRole("button", { name: "Split with task board" }).click();
        await page.getByRole("separator", { name: "Adjust left chat width" }).press("ArrowRight");
      }
      await (narrow ? tab.tap() : tab.click());
      const library = page.getByRole("region", { name });
      const result = library.getByRole("tabpanel");
      const heading = library.getByRole("heading", { name, exact: true });
      const search = library.getByRole("searchbox");
      const type = library.getByRole("combobox", { name: en ? "Filter by type" : "按类型筛选" });
      const scope = library.getByRole("combobox", { name: en ? "Filter by scope" : "按范围筛选" });
      const add = library.getByRole("button", { name: en ? "New memory" : "新建记忆" });
      const editor = page.getByRole("dialog", { name: en ? "Edit memory" : "编辑记忆", exact: true });
      const row = entryRow(page, long.id), remove = deleteRow(page, long.id);
      await expect(row).toBeVisible();
      await expect(result).toHaveAttribute("aria-busy", "false");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect.poll(() => responses.length).toBe(1);
      expect(requests).toEqual([{ method: "GET", path: `${memoryApi}?view=library&role=main&q=` }]);
      expect(responses[0]).toMatchObject({ status: 200, maxExcerpt: 240, includesContent: false });
      const initialRequests = [...requests];
      const geometry = await library.evaluate(el => {
        const rect = (node: Element) => node.getBoundingClientRect().toJSON();
        const pane = el.querySelector(".memory-results")!, bounds = pane.getBoundingClientRect();
        const toolbar = el.querySelector(".memory-head")!;
        const controls = [...toolbar.children].map(node => {
          // A grid heading can share an allocated cell without its actual text overlapping.
          if (node.tagName !== "H1") return rect(node);
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getBoundingClientRect().toJSON();
        });
        const rows = [...pane.querySelectorAll(".memory-row")].map(row => ({
          id: row.querySelector<HTMLElement>("[data-memory-entry]")!.dataset.memoryEntry,
          row: rect(row), title: rect(row.querySelector("strong")!), excerpt: rect(row.querySelector(".memory-excerpt")!),
          type: rect(row.querySelector(".memory-meta > span")!), scope: rect(row.querySelector(".memory-scope")!),
          titleFont: getComputedStyle(row.querySelector("strong")!).fontSize,
          excerptFont: getComputedStyle(row.querySelector(".memory-excerpt")!).fontSize,
        }));
        return { viewportWidth: innerWidth, viewportHeight: innerHeight, pageWidth: document.documentElement.scrollWidth,
          library: rect(el), toolbar: rect(toolbar), controls, results: rect(pane), scrollHeight: pane.scrollHeight,
          fullRows: rows.filter(({ row }) => row.top >= bounds.top - 0.5 && row.bottom <= bounds.bottom + 0.5),
          chat: document.querySelector(".workspace-chat")?.getBoundingClientRect().toJSON() ?? null };
      });
      expect(geometry.pageWidth).toBeLessThanOrEqual(viewport.width);
      expect(geometry.scrollHeight).toBeGreaterThan(geometry.results.height);
      for (const control of [heading, library.getByRole("tab", { name: "TaskLead" }), search, type, scope, add, row, remove]) await expectUnobstructed(control);
      for (const [index, box] of geometry.controls.entries()) for (const [otherIndex, other] of geometry.controls.entries()) {
        if (otherIndex <= index) continue;
        expect(box.right <= other.left || other.right <= box.left || box.bottom <= other.top || other.bottom <= box.top,
          `Toolbar controls ${index} and ${otherIndex} overlap: ${JSON.stringify({ box, other })}`).toBe(true);
      }
      if (!narrow && !split) {
        const shortIds = new Set(entries.filter(entry => entry.id !== long.id).map(entry => entry.id));
        expect(geometry.fullRows.filter(row => row.id && shortIds.has(row.id)).length).toBeGreaterThanOrEqual(9);
        expect(Math.max(...geometry.controls.map(r => r.top + r.height / 2)) - Math.min(...geometry.controls.map(r => r.top + r.height / 2))).toBeLessThan(2);
        for (const { title, excerpt, type, scope, titleFont, excerptFont } of geometry.fullRows) {
          expect(title.bottom).toBeLessThanOrEqual(excerpt.top);
          expect(type.x).toBeCloseTo(geometry.fullRows[0]!.type.x, 0);
          expect(scope.x).toBeCloseTo(geometry.fullRows[0]!.scope.x, 0);
          expect(Number.parseFloat(titleFont)).toBeGreaterThanOrEqual(14);
          expect(Number.parseFloat(excerptFont)).toBeGreaterThanOrEqual(13);
        }
      }
      if (split) {
        await expect(page.getByRole("textbox", { name: "Enter message" })).toBeVisible();
        await expect(page.locator(".workspace-chat").getByText(chatMessage, { exact: true })).toBeVisible();
        expect(geometry.chat?.right).toBeLessThanOrEqual(geometry.library.left);
      }
      if (narrow) {
        expect((await add.boundingBox())!.width).toBeGreaterThanOrEqual(36);
        expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(36);
      }
      expect(await add.textContent()).toBe("");
      expect(await remove.textContent()).toBe("");
      const capture = async (state: string) => { if (evidence) await page.screenshot({ path: join(evidence, `memory-library-${layout}-${state}.png`), animations: "disabled" }); };
      await page.mouse.move(0, 0);
      await capture("list");
      const enhanced = await customSelect(page);
      let picker: { label: string; bounds: Awaited<ReturnType<Locator["boundingBox"]>> }[] | null = null;
      if (enhanced) {
        await (narrow ? type.tap() : type.click());
        await expect(type.and(page.locator(":open"))).toHaveCount(1);
        const options = type.locator("option");
        await expect(options).toHaveText(en ? ["All types", "Fact", "Preference", "Decision", "Procedure"] : ["全部类型", "事实", "偏好", "决定", "操作方法"]);
        picker = [];
        for (const option of await options.all()) {
          await expectUnobstructed(option);
          picker.push({ label: await option.innerText(), bounds: await option.boundingBox() });
        }
        await capture("select");
        await options.last().click();
      } else {
        // Firefox/native fallback must remain operable without the custom trigger.
        await expect(type.locator("selectedcontent")).toHaveCount(0);
        await type.selectOption("procedure");
      }
      await expect(type).toHaveValue("procedure");
      await expect(result).toHaveAttribute("aria-busy", "false");
      if (narrow) await row.tap();
      else if (split) await row.press("Enter");
      else await row.locator(".memory-pencil").click();
      await expect(editor.getByLabel(en ? "Title" : "标题", { exact: true })).toHaveValue(long.title);
      await expect(editor.getByLabel(en ? "Title" : "标题", { exact: true })).toBeFocused();
      const submit = editor.getByRole("button", { name: en ? "Save" : "保存" });
      await expectUnobstructed(submit);
      const form = { bounds: await editor.boundingBox(), submit: await submit.boundingBox() };
      await capture("editor");
      if (narrow) {
        const content = editor.getByRole("textbox", { name: en ? "Content" : "正文" });
        await content.press("Control+End");
        await expect.poll(() => editor.locator(".cm-scroller").evaluate(el => el.scrollTop)).toBeGreaterThan(0);
        await expect(content.getByText("NightGate archive", { exact: true })).toBeInViewport({ ratio: 0.99 });
        await expectUnobstructed(submit);
      }
      await editor.getByRole("button", { name: en ? "Cancel" : "取消" }).click();
      await expect(row).toBeFocused();
      await (narrow ? remove.tap() : remove.click());
      const confirm = page.getByRole("alertdialog");
      await expect(confirm).toContainText(long.title);
      await expect(confirm).toContainText(en ? "Global (all projects)" : "全局（所有项目）");
      await expect(confirm.getByRole("button", { name: en ? "Cancel" : "取消" })).toBeFocused();
      await expectUnobstructed(confirm.getByRole("button", { name: en ? "Delete" : "删除", exact: true }));
      const confirmationBounds = await confirm.boundingBox();
      await capture("delete");
      await confirm.getByRole("button", { name: en ? "Cancel" : "取消" }).click();
      await expect(remove).toBeFocused();
      if (narrow) {
        await type.selectOption("preference");
        await expect(result).toHaveAttribute("aria-busy", "false");
      }
      await (narrow ? add.tap() : add.click());
      const create = page.getByRole("dialog", { name: en ? "New memory" : "新建记忆", exact: true });
      const createTitle = create.getByLabel(en ? "Title" : "标题", { exact: true });
      const createButton = create.getByRole("button", { name: en ? "Create" : "创建" });
      const cancelCreate = create.getByRole("button", { name: en ? "Cancel" : "取消" });
      await expect(createTitle).toBeFocused();
      if (narrow) {
        const formType = create.getByRole("combobox", { name: en ? "Type" : "类型", exact: true });
        const formScope = create.getByRole("combobox", { name: en ? "Scope" : "范围", exact: true });
        const preference = en ? "Preference" : "偏好";
        await expect(formType).toHaveValue("preference");
        await expectUnobstructed(formType);
        await expectUnobstructed(formScope);
        if (enhanced) {
          await formType.tap();
          await expect(formType.and(page.locator(":open"))).toHaveCount(1);
          for (const option of await formType.locator("option").all()) {
            await expectUnobstructed(option);
            // The option text itself must occupy one line, even beside the selected checkmark.
            const lineCount = await option.evaluate(el => {
              const text = document.createRange();
              text.selectNodeContents(el);
              return text.getClientRects().length;
            });
            expect(lineCount, await option.innerText()).toBe(1);
          }
          await capture("new-select");
          await formType.getByRole("option", { name: en ? "Fact" : "事实", exact: true }).tap();
          await expect(formType).toHaveValue("fact");
          await formType.tap();
          await formType.getByRole("option", { name: preference, exact: true }).tap();
          const selected = formType.locator("selectedcontent");
          await expect(selected).toHaveText(preference);
          expect(await selected.evaluate(el => el.scrollWidth <= el.clientWidth), `${preference} fits the closed trigger`).toBe(true);
        } else {
          await formType.selectOption("fact");
          await expect(formType).toHaveValue("fact");
          await formType.selectOption("preference");
        }
        await expect(formType).toHaveValue("preference");
        await createTitle.fill("Local draft");
        await expect(createButton).toBeEnabled();
        await expectUnobstructed(createButton);
        await createTitle.clear();
      }
      await expectUnobstructed(createButton);
      await expectUnobstructed(cancelCreate);
      await page.mouse.move(0, 0);
      await capture("new");
      await cancelCreate.click();
      await expect(add).toBeFocused();
      await type.selectOption("");
      await expect(result).toHaveAttribute("aria-busy", "false");
      const toolbarTop = (await heading.boundingBox())!.y;
      await result.evaluate(el => { el.scrollTop = el.scrollHeight; });
      expect(await result.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      expect((await heading.boundingBox())!.y).toBeCloseTo(toolbarTop, 1);
      await expectUnobstructed(add);
      expect(requests.filter(req => req.path.startsWith(`${memoryApi}/`))).toEqual([{ method: "GET", path: `${memoryApi}/${long.id}` }]);
      expect(requests.every(req => req.method === "GET")).toBe(true);
      if (evidence) await writeFile(join(evidence, `memory-library-${layout}.json`), JSON.stringify({ layout, browser: browserName, enhanced, geometry, picker, form, confirmationBounds, initialRequests, requests, responses }, null, 2));
    } finally {
      await context.close();
      for (const entry of entries) expect((await request.delete(`${memoryApi}/${entry.id}`, { data: { expectedVersion: entry.version } })).status()).toBe(204);
    }
  });
}
