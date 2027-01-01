import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { MemoryEntry } from "../../src/shared/memory";
import { addMemory, customSelect, deleteRow, entryRow, memoryApi, openLibrary } from "./memory-library-evidence.fixture";

const editor = (page: Page) => page.locator("dialog.memory-dialog");
const title = (page: Page) => editor(page).getByLabel(/^(Title|标题)$/);
const body = (page: Page) => editor(page).getByRole("textbox", { name: /^(Content|正文)$/ });
const save = (page: Page) => editor(page).getByRole("button", { name: /^(Save|Create|保存|创建)$/ });
const discard = (page: Page) => page.locator('dialog[data-confirm="memory-discard"]');
const decision = (page: Page) => page.locator('dialog[data-confirm="memory"]');
const erase = (page: Page) => decision(page).getByRole("button", { name: /^(Delete|删除)$/ });
const success = (page: Page) => page.locator('.settings-toast[data-kind="success"]');
const isMemory = (url: URL) => url.pathname === memoryApi || url.pathname.startsWith(`${memoryApi}/`);
const listResponse = (page: Page) => page.waitForResponse(r => new URL(r.url()).pathname === memoryApi && r.request().method() === "GET");
const entryPath = (entry: MemoryEntry) => `${memoryApi}/${entry.id}`;
async function readMemory(request: APIRequestContext, entry: MemoryEntry) {
  const response = await request.get(entryPath(entry));
  expect(response.status()).toBe(200);
  return await response.json() as MemoryEntry;
}
async function cleanup(request: APIRequestContext, ...entries: MemoryEntry[]) {
  for (const entry of entries) {
    const response = await request.get(entryPath(entry));
    if (response.status() === 404) continue;
    expect(response.status()).toBe(200);
    const { version } = await response.json() as MemoryEntry;
    expect((await request.delete(entryPath(entry), { data: { expectedVersion: version } })).status()).toBe(204);
  }
}
function gate() {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  return { waiting, release };
}

export function libraryJourneyTests() {
  test("library queries distinguish empty roles, filter combinations, title and late body matches", async ({ page, request }) => {
    const entries = [
      await addMemory(request, { title: "Trailquery early", content: "Plain text at the start.", type: "procedure" }),
      await addMemory(request, { title: "Trailquery archive", content: "Opening paragraph. ".repeat(45) + "复核前要联系志愿者核对 ZIP 原型。" + "归档记录稍后补齐。".repeat(50), type: "procedure" }),
      await addMemory(request, { title: "Trailquery global", scope: "global", type: "procedure", content: "原型 ZIP at the start" }),
      await addMemory(request, { title: "Trailquery empty", type: "decision" }),
    ];
    try {
      const library = await openLibrary(page);
      const search = library.getByRole("searchbox"), pane = library.getByRole("tabpanel");
      const type = library.getByRole("combobox", { name: "按类型筛选" });
      const scope = library.getByRole("combobox", { name: "按范围筛选" });
      await expect(library).toContainText("自动发给所选模型");
      await page.getByRole("tab", { name: "Main", exact: true }).press("ArrowRight");
      await expect(page.getByRole("tab", { name: "TaskLead", exact: true })).toBeFocused();
      const empty = library.getByText("此角色还没有记忆");
      await expect(empty).toBeVisible();
      await expect(library).toContainText("点击右上角的 + 新建记忆");
      await page.getByRole("tab", { name: "TaskLead", exact: true }).press("ArrowLeft");
      await search.fill("Trailquery");
      await expect(pane.getByRole("listitem")).toHaveCount(4);
      await expect(entryRow(page, entries[3]!.id)).toContainText("暂无正文");
      await expect(entryRow(page, entries[0]!.id)).toContainText("Plain text at the start.");
      await type.selectOption("procedure");
      await scope.selectOption("project");
      await expect(pane.getByRole("listitem")).toHaveCount(2);
      await search.fill("原型");
      await expect(pane.getByRole("listitem")).toHaveCount(1);
      const late = entryRow(page, entries[1]!.id);
      await expect(late.locator(".memory-excerpt mark")).toHaveText("原型");
      await expect(late.locator(".memory-excerpt")).toContainText("核对 ZIP 原型");
      await expect(late.locator(".memory-excerpt")).not.toContainText("Opening paragraph");
      await search.fill("ZIP");
      await expect(late.locator(".memory-excerpt mark")).toHaveText("ZIP");
      await library.getByRole("button", { name: "清空搜索" }).click();
      await expect(search).toHaveValue("");
      await expect(search).toBeFocused();
      await expect(type).toHaveValue("procedure");
      await expect(scope).toHaveValue("project");
      await search.fill("no-match-gb7d");
      await expect(library.getByText("没有匹配的记忆")).toBeVisible();
      await expect(empty).toHaveCount(0);
      await library.getByRole("button", { name: "清除筛选" }).click();
      await expect(search).toHaveValue("");
      await expect(search).toBeFocused();
      await expect(type).toHaveValue("");
      await expect(scope).toHaveValue("");
      await expect(entryRow(page, entries[2]!.id)).toBeVisible();
    } finally { await cleanup(request, ...entries); }
  });

  for (const narrow of [false, true]) test(`library creates and edits full text without clearing filters (${narrow ? "390px" : "desktop"})`, async ({ page, request }) => {
    if (narrow) await page.setViewportSize({ width: 390, height: 800 });
    const rows: MemoryEntry[] = [];
    const text = Array.from({ length: 100 }, (_, i) => `Line ${i + 1}: Review the 原型 for the river entrance.`).join("\n") + "\nTail: Route complete.";
    try {
      const library = await openLibrary(page, true);
      const create = library.getByRole("button", { name: "New memory" });
      const typeFilter = library.getByRole("combobox", { name: "Filter by type" });
      const scopeFilter = library.getByRole("combobox", { name: "Filter by scope" });
      const search = library.getByRole("searchbox");
      await library.getByRole("tab", { name: "Worker" }).click();
      await typeFilter.selectOption("procedure");
      await scopeFilter.selectOption("global");
      await search.fill("Trailwrite");
      await create.click();
      await expect(title(page)).toBeFocused();
      const dialog = editor(page);
      const type = dialog.getByRole("combobox", { name: "Type", exact: true }), scope = dialog.getByRole("combobox", { name: "Scope", exact: true });
      await expect(type).toHaveValue("procedure");
      await expect(type.locator("option")).toHaveText(["Fact", "Preference", "Decision", "Procedure"]);
      await expect(scope).toHaveValue("project");
      await expect(dialog.getByText("Worker", { exact: true })).toBeVisible();
      await expect(dialog).toContainText("Project memories apply only to the current project.");
      await expect(dialog).toContainText("the selected model receives this role’s preferences");
      await expect(save(page)).toBeDisabled();
      await title(page).fill("   ");
      await expect(save(page)).toBeDisabled();
      await title(page).fill("Trailwrite map");
      await scope.selectOption("global");
      await expect(dialog).toContainText("Global memories are shared across projects.");
      await body(page).fill(text);
      const createResponse = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === memoryApi);
      await expect(save(page)).toHaveText("Create");
      await expect(save(page).locator("svg")).toHaveCount(0);
      await save(page).click();
      const created = await createResponse;
      expect(created.status()).toBe(201);
      const entry = await created.json() as MemoryEntry;
      rows.push(entry);
      expect(entry).toMatchObject({ title: "Trailwrite map", content: text, type: "procedure", scope: "global", role: "worker" });
      await expect(dialog).toHaveCount(0);
      const row = entryRow(page, entry.id);
      await expect(row).toBeFocused();
      await expect(search).toHaveValue("Trailwrite");
      await expect(typeFilter).toHaveValue("procedure");
      await expect(scopeFilter).toHaveValue("global");
      await page.reload();
      const memoryNav = page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("button", { name: "Memory library" });
      if (await memoryNav.getAttribute("aria-current") !== "page") await memoryNav.click();
      await library.getByRole("tab", { name: "Worker" }).click();
      await typeFilter.selectOption("procedure");
      await scopeFilter.selectOption("global");
      await search.fill("Trailwrite");
      await row.click();
      await expect(title(page)).toHaveValue(entry.title);
      await expect(dialog.getByText("Worker", { exact: true })).toBeVisible();
      await expect(dialog.getByText("Global", { exact: true })).toBeVisible();
      await expect(dialog.getByRole("combobox")).toHaveCount(1);
      await expect(save(page)).toBeDisabled();
      await body(page).press("Control+End");
      const scroller = dialog.locator(".cm-scroller");
      await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      await expect(body(page).getByText("Tail: Route complete.", { exact: true })).toBeInViewport();
      await expect(save(page)).toBeInViewport();
      expect((await readMemory(request, entry)).content).toBe(text);
      await type.selectOption("decision");
      const updateResponse = page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).pathname === entryPath(entry));
      await save(page).click();
      expect((await updateResponse).request().postDataJSON()).toEqual({ title: entry.title, type: "decision", content: text, expectedVersion: entry.version });
      await expect(dialog).toHaveCount(0);
      await expect(page.locator(".settings-toast")).toContainText("Saved outside the current results.");
      await expect(row).toHaveCount(0);
      await expect(search).toBeFocused();
      await expect(search).toHaveValue("Trailwrite");
      await expect(typeFilter).toHaveValue("procedure");
      await expect(scopeFilter).toHaveValue("global");
      expect(await readMemory(request, entry)).toMatchObject({ content: text, type: "decision", scope: "global", role: "worker" });
    } finally { await cleanup(request, ...rows); }
  });

  test("library dismisses only the top layer, keeps drafts and restores the scrolled entry", async ({ page, request }) => {
    const rows: MemoryEntry[] = [];
    try {
      for (let i = 0; i < 16; i++) rows.push(await addMemory(request, { title: `Trailscroll ${i}`, content: "Preserve reading position" }));
      await page.setViewportSize({ width: 1366, height: 768 });
      const library = await openLibrary(page, true);
      const add = library.getByRole("button", { name: "New memory" });
      const search = library.getByRole("searchbox");
      await search.fill("Trailscroll");
      const pane = library.getByRole("tabpanel");
      await expect(pane.getByRole("listitem")).toHaveCount(16);
      const writes: string[] = [];
      page.on("request", r => { if (isMemory(new URL(r.url())) && r.method() !== "GET") writes.push(r.method()); });
      await library.getByRole("combobox", { name: "Filter by type" }).press("Tab");
      await page.keyboard.press("Tab");
      await expect(add).toBeFocused();
      const hint = page.locator(".positioned-tool-hint:visible");
      await expect(hint).toHaveText("New memory");
      await expect(hint).toHaveAttribute("data-hover-tip-mode", "keyboard");
      await deleteRow(page, rows.at(-1)!.id).hover();
      await expect(hint).toHaveText("Delete");
      await expect(hint).toHaveAttribute("data-hover-tip-mode", "pointer");
      await expect(add).toBeFocused();
      await add.press("Enter");
      await page.keyboard.press("Escape");
      await expect(editor(page)).toHaveCount(0);
      await expect(discard(page)).toHaveCount(0);
      await expect(add).toBeFocused();
      const row = entryRow(page, rows[0]!.id);
      await row.scrollIntoViewIfNeeded();
      const offset = await pane.evaluate(el => el.scrollTop);
      expect(offset).toBeGreaterThan(0);
      await row.click();
      await expect(title(page)).toHaveValue(rows[0]!.title);
      await title(page).fill("Unsaved route");
      await body(page).fill("Unsaved field notes");
      if (await customSelect(page)) {
        const select = editor(page).getByRole("combobox", { name: "Type", exact: true });
        await select.click();
        await expect(select.and(page.locator(":open"))).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(select.and(page.locator(":open"))).toHaveCount(0);
        await expect(title(page)).toHaveValue("Unsaved route");
        await expect(discard(page)).toHaveCount(0);
      }
      const cancelDiscard = discard(page).getByRole("button", { name: "Cancel", exact: true });
      const titleValue = "Unsaved route";
      for (const close of [
        () => editor(page).getByRole("button", { name: "Cancel", exact: true }).click(),
        () => editor(page).getByRole("button", { name: "Close", exact: true }).click(),
        () => page.mouse.click(4, 4),
        () => page.keyboard.press("Escape"),
      ]) {
        await close();
        await expect(discard(page)).toContainText(titleValue);
        await expect(cancelDiscard).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(discard(page)).toHaveCount(0);
        await expect(title(page)).toHaveValue(titleValue);
        await expect(body(page)).toHaveText("Unsaved field notes");
      }
      await page.keyboard.press("Escape");
      await discard(page).getByRole("button", { name: "Discard changes" }).click();
      await expect(editor(page)).toHaveCount(0);
      await expect(row).toBeFocused();
      expect(await pane.evaluate(el => el.scrollTop)).toBeCloseTo(offset, 0);
      await expect(search).toHaveValue("Trailscroll");
      expect(writes).toEqual([]);
    } finally { await cleanup(request, ...rows); }
  });

  for (const method of ["POST", "PUT", "DELETE"] as const) test(`library checks an unconfirmed ${method} without replay after a failed read`, async ({ page, request }) => {
    const fixture = method === "POST" ? undefined : await addMemory(request, { title: `Trailreceipt ${method}`, content: "Original recorded notes." });
    const name = fixture?.title ?? `Trailreceipt ${method}`;
    const content = `Draft retained after ${method}.`;
    const path = fixture ? entryPath(fixture) : memoryApi;
    const counts = { mutations: 0, checks: 0 };
    let entry = fixture;
    try {
      await page.setViewportSize({ width: 390, height: 800 });
      const library = await openLibrary(page, true);
      await library.getByRole("searchbox").fill(name);
      const refresh = library.getByRole("button", { name: "Refresh memory list" });
      const add = library.getByRole("button", { name: "New memory" });
      const waitReceipt = gate();
      let checkNext = false, rejectReplacement = false;
      await page.route(isMemory, async route => {
        const req = route.request(), url = new URL(req.url());
        if (req.method() === "GET" && url.pathname === memoryApi && checkNext) {
          const number = ++counts.checks;
          if (number === 1) {
            await waitReceipt.waiting;
            return route.fulfill({ status: 503 });
          }
          return route.continue();
        }
        if (req.method() === "GET" && url.pathname === path && rejectReplacement) {
          rejectReplacement = false;
          return route.fulfill({ status: 503 });
        }
        if (req.method() !== method || url.pathname !== path) return route.continue();
        counts.mutations++;
        const actual = await route.fetch({ maxRetries: 0 });
        expect(actual.status()).toBe({ POST: 201, PUT: 200, DELETE: 204 }[method]);
        if (method === "POST") { entry = await actual.json() as MemoryEntry; return route.abort("failed"); }
        // The original write reached the service. Its browser receipt is unusable.
        return route.fulfill(method === "PUT" ? { status: 200, json: {} } : { status: 503 });
      });
      try {
        if (method === "DELETE") {
          await deleteRow(page, fixture!.id).click();
          await erase(page).press("Enter");
          await expect(decision(page)).toHaveCount(0);
          await expect(deleteRow(page, fixture!.id)).toBeFocused();
        } else {
          if (fixture) await entryRow(page, fixture.id).click();
          else { await expect(library.getByText("No matching memories")).toBeVisible(); await add.click(); await title(page).fill(name); }
          await body(page).fill(content);
          await save(page).press("Enter");
          await expect(editor(page).getByRole("alert")).toContainText(`Could not confirm that “${name}” was saved.`);
          await expect(save(page)).toBeDisabled();
          await save(page).press("Enter");
          await expect(body(page)).toHaveText(content);
          await editor(page).getByRole("button", { name: "Check the list" }).click();
          await expect(editor(page)).toHaveCount(0);
          await expect(refresh).toBeFocused();
        }
        const unconfirmed = `Could not confirm that “${name}” was ${method === "DELETE" ? "deleted" : "saved"}.`;
        await expect(library.getByRole("alert")).toContainText(unconfirmed);
        await expect(add).toBeDisabled();
        await expect(success(page)).toHaveCount(0);
        if (fixture) {
          await expect(deleteRow(page, fixture.id)).toBeDisabled();
          await deleteRow(page, fixture.id).press("Enter");
          await expect(decision(page)).toHaveCount(0);
        }
        checkNext = true;
        await refresh.press("Enter");
        await expect(refresh).toBeDisabled();
        await refresh.press("Enter");
        expect(counts.checks).toBe(1);
        waitReceipt.release();
        await expect(library.getByText("Could not read memories.", { exact: true })).toBeVisible();
        await expect(library.getByText(unconfirmed, { exact: false })).toBeVisible();
        await expect(refresh).toBeEnabled();
        await expect(refresh).toBeFocused();
        await expect(add).toBeDisabled();
        await expect(library.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
        if (method !== "DELETE") {
          await library.getByRole("button", { name: `Resume draft: ${name}` }).click();
          await expect(title(page)).toHaveValue(name);
          await expect(body(page)).toHaveText(content);
          await expect(save(page)).toBeDisabled();
          await save(page).press("Enter");
          await editor(page).getByRole("button", { name: "Check the list" }).click();
        } else {
          await expect(deleteRow(page, fixture!.id)).toBeDisabled();
          await deleteRow(page, fixture!.id).press("Enter");
          await expect(decision(page)).toHaveCount(0);
        }
        expect(counts.mutations).toBe(1);
        await refresh.press("Enter");
        await expect(library.getByText("List refreshed. Check the current entries before deciding whether to try again.")).toBeVisible();
        await expect(refresh).toBeFocused();
        await expect(add).toBeEnabled();
        expect(counts).toEqual({ mutations: 1, checks: 2 });
        await expect(success(page)).toHaveCount(0);
        const currentRow = entryRow(page, entry!.id);
        if (method === "DELETE") {
          await expect(currentRow).toHaveCount(0);
          expect((await request.get(path)).status()).toBe(404);
        } else {
          await expect(currentRow).toBeVisible();
          await library.getByRole("button", { name: `Resume draft: ${name}` }).click();
          await expect(title(page)).toBeFocused();
          await expect(title(page)).toHaveValue(name);
          await expect(body(page)).toHaveText(content);
          await expect(save(page)).toBeEnabled();
          await editor(page).getByRole("button", { name: "Check the list" }).click();
          if (method === "PUT") rejectReplacement = true;
          await currentRow.click();
          await expect(discard(page)).toBeVisible();
          await discard(page).getByRole("button", { name: "Discard changes" }).click();
          if (method === "PUT") {
            await expect(library.getByRole("alert")).toHaveText(`Could not read memory entry. ${name}`);
            await expect(library.getByRole("button", { name: `Resume draft: ${name}` })).toBeVisible();
            await library.getByRole("button", { name: "Retry", exact: true }).click();
          }
          await expect(body(page)).toHaveText(content);
          await expect(save(page)).toBeDisabled();
          expect((await readMemory(request, entry!)).content).toBe(content);
        }
        expect(counts.mutations).toBe(1);
      } finally { waitReceipt.release(); }
    } finally { if (entry) await cleanup(request, entry); }
  });

  test("library locks an in-flight write, preserves a rejected draft, then retries the original submission", async ({ page, request }) => {
    const hold = gate();
    let count = 0;
    let entry: MemoryEntry | undefined;
    try {
      const library = await openLibrary(page);
      const add = library.getByRole("button", { name: "新建记忆" });
      await add.click();
      await title(page).fill("Trailpending draft");
      await body(page).fill("Original field notes");
      await page.route(url => url.pathname === memoryApi, async route => {
        if (route.request().method() !== "POST") return route.continue();
        if (++count === 1) {
          await hold.waiting;
          return route.fulfill({ status: 400, json: { code: "INVALID_INPUT" } });
        }
        return route.continue();
      });
      await save(page).press("Enter");
      const pending = editor(page).getByRole("button", { name: "正在保存…" });
      await expect(pending).toBeDisabled();
      await expect(title(page)).toBeDisabled();
      await expect(body(page)).toHaveAttribute("contenteditable", "false");
      await pending.press("Enter");
      await page.keyboard.press("Escape");
      await expect(editor(page)).toBeVisible();
      expect(count).toBe(1);
      hold.release();
      await expect(editor(page).getByRole("alert")).toContainText("未能保存“Trailpending draft”");
      await expect(title(page)).toHaveValue("Trailpending draft");
      await expect(body(page)).toHaveText("Original field notes");
      await expect(success(page)).toHaveCount(0);
      await expect(save(page)).toBeEnabled();
      const accepted = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === memoryApi);
      await save(page).press("Enter");
      const response = await accepted;
      expect(response.status()).toBe(201);
      entry = await response.json() as MemoryEntry;
      await expect(editor(page)).toHaveCount(0);
      await expect(entryRow(page, entry.id)).toBeFocused();
      expect(count).toBe(2);
    } finally { hold.release(); if (entry) await cleanup(request, entry); }
  });

  test("library ignores a stale detail during selection, editing, creating, or changing role", async ({ page, request }) => {
    const slow = await addMemory(request, { title: "Trailrace slow", content: "Older response" });
    const fast = await addMemory(request, { title: "Trailrace fast", content: "Current response" });
    let release = gate(), held = 0;
    try {
      await page.route(url => url.pathname === entryPath(slow), async route => {
        const pending = release;
        const response = await route.fetch();
        held++;
        await pending.waiting;
        await route.fulfill({ response }).catch(() => {}); // Superseded fetch has already been aborted.
      });
      const library = await openLibrary(page);
      const slowRow = entryRow(page, slow.id);
      const intercept = async (n: number) => {
        release = gate();
        await slowRow.click();
        await expect(slowRow).toHaveAttribute("aria-busy", "true");
        await expect.poll(() => held).toBe(n);
      };
      await intercept(1);
      await entryRow(page, fast.id).click();
      await expect(title(page)).toHaveValue(fast.title);
      await body(page).fill("Newer editor input");
      release.release();
      await expect(title(page)).toHaveValue(fast.title);
      await expect(body(page)).toHaveText("Newer editor input");
      await page.keyboard.press("Escape");
      await discard(page).getByRole("button", { name: "放弃修改" }).click();
      await intercept(2);
      await library.getByRole("button", { name: "新建记忆" }).click();
      await title(page).fill("Newer create draft");
      release.release();
      await expect(title(page)).toHaveValue("Newer create draft");
      await page.keyboard.press("Escape");
      await discard(page).getByRole("button", { name: "放弃修改" }).click();
      await intercept(3);
      await library.getByRole("tab", { name: "TaskLead" }).click();
      release.release();
      await expect(library.getByRole("tab", { name: "TaskLead" })).toHaveAttribute("aria-selected", "true");
      await expect(editor(page)).toHaveCount(0);
      await library.getByRole("tab", { name: "Main" }).click();
      await expect(slowRow).not.toHaveAttribute("aria-busy", "true");
    } finally { release.release(); await cleanup(request, slow, fast); }
  });

  test("library retries list and details in place and distinguishes a saved write from a failed refresh", async ({ page, request }) => {
    const entry = await addMemory(request, { title: "Trailretry source", content: "Verified current body" });
    let listReads = 0, details = 0, writes = 0, failRefresh = false;
    try {
      await page.setViewportSize({ width: 390, height: 800 });
      await page.route(isMemory, async route => {
        const req = route.request(), path = new URL(req.url()).pathname;
        if (req.method() === "PUT") { writes++; return route.continue(); }
        if (req.method() !== "GET") return route.continue();
        if (path === memoryApi && (++listReads === 1 || failRefresh)) {
          failRefresh = false;
          return route.fulfill({ status: 503 });
        }
        if (path === entryPath(entry) && ++details === 1) return route.fulfill({ status: 503 });
        return route.continue();
      });
      const library = await openLibrary(page, true);
      const search = library.getByRole("searchbox");
      const retry = library.getByRole("button", { name: "Retry", exact: true });
      const row = entryRow(page, entry.id);
      await expect(library.getByRole("alert")).toHaveText("Could not read memories.");
      await expect(library.getByText(/no memories|no matching memories/i)).toHaveCount(0);
      await retry.click();
      await expect(row).toBeVisible();
      await expect(search).toBeFocused();
      await search.fill("Trailretry");
      await row.click();
      await expect(library.getByRole("alert")).toHaveText(`Could not read memory entry. ${entry.title}`);
      await expect(search).toHaveValue("Trailretry");
      await expect(editor(page)).toHaveCount(0);
      await retry.click();
      await expect(title(page)).toBeFocused();
      await expect(body(page)).toHaveText(entry.content);
      expect(details).toBe(2);
      await body(page).fill("Saved before the list refresh failed.");
      failRefresh = true;
      await save(page).click();
      await expect(editor(page)).toHaveCount(0);
      await expect(library.getByRole("alert")).toHaveText("Saved, but the memory list could not be refreshed.");
      await expect(page.getByText("Saved outside the current results.")).toHaveCount(0);
      await expect(search).toHaveValue("Trailretry");
      expect((await readMemory(request, entry)).content).toBe("Saved before the list refresh failed.");
      await retry.click();
      await expect(library.getByRole("alert")).toHaveCount(0);
      await expect(search).toBeFocused();
      await expect(row).toContainText("Saved before the list refresh failed.");
      expect(writes).toBe(1);
    } finally { await cleanup(request, entry); }
  });

  test("library rejects stale PUT and DELETE versions without overwriting or removing current data", async ({ page, request }) => {
    const entry = await addMemory(request, { title: "Trailversion fixture", content: "Version one" });
    try {
      const library = await openLibrary(page, true);
      await library.getByRole("searchbox").fill("Trailversion");
      await entryRow(page, entry.id).click();
      await expect(body(page)).toHaveText("Version one");
      const newer = await request.put(entryPath(entry), { data: { title: entry.title, content: "Version two", type: entry.type, expectedVersion: entry.version } });
      expect(newer.status()).toBe(200);
      await body(page).fill("My obsolete draft");
      const update = page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).pathname === entryPath(entry));
      await save(page).press("Enter");
      expect((await update).status()).toBe(409);
      await expect(editor(page).getByRole("alert")).toContainText("you can’t overwrite a newer version");
      await expect(save(page)).toBeDisabled();
      await expect(body(page)).toHaveText("My obsolete draft");
      await expect(success(page)).toHaveCount(0);
      await page.keyboard.press("Escape");
      await discard(page).getByRole("button", { name: "Discard changes" }).click();
      await deleteRow(page, entry.id).click();
      const deletion = page.waitForResponse(r => r.request().method() === "DELETE" && new URL(r.url()).pathname === entryPath(entry));
      await erase(page).press("Enter");
      const rejected = await deletion;
      expect(rejected.status()).toBe(409);
      expect(rejected.request().postDataJSON()).toEqual({ expectedVersion: entry.version });
      await expect(decision(page).getByRole("alert")).toContainText("Refresh the list before deciding whether to delete it.");
      await expect(erase(page)).toBeDisabled();
      expect((await readMemory(request, entry)).content).toBe("Version two");
      await expect(success(page)).toHaveCount(0);
      await decision(page).getByRole("button", { name: "Refresh memory list" }).click();
      await expect(decision(page)).toHaveCount(0);
      await expect(entryRow(page, entry.id)).toContainText("Version two");
      await expect(deleteRow(page, entry.id)).toBeFocused();
    } finally { await cleanup(request, entry); }
  });

  test("library deletion is bound to the row and version and focuses next, previous, then search", async ({ page, request }) => {
    const a = await addMemory(request, { title: "Trailidentity twin", content: "older" });
    const b = await addMemory(request, { title: "Trailidentity twin", content: "middle", scope: "global" });
    const c = await addMemory(request, { title: "Trailidentity twin", content: "newest" });
    const gateRead = gate(), gateWrite = gate();
    const deleted: { path: string; version: number }[] = [];
    let held = false, failList = false;
    try {
      await page.route(isMemory, async route => {
        const req = route.request(), url = new URL(req.url());
        if (req.method() === "GET" && url.pathname === entryPath(b)) {
          const response = await route.fetch();
          held = true;
          await gateRead.waiting;
          return route.fulfill({ response }).catch(() => {});
        }
        if (req.method() === "DELETE") {
          deleted.push({ path: url.pathname, version: req.postDataJSON().expectedVersion });
          if (deleted.length === 1) await gateWrite.waiting;
        }
        if (req.method() === "GET" && url.pathname === memoryApi && failList) {
          failList = false;
          return route.fulfill({ status: 503 });
        }
        return route.continue();
      });
      const library = await openLibrary(page, true);
      const search = library.getByRole("searchbox");
      await search.fill("Trailidentity");
      const pane = library.getByRole("tabpanel");
      await expect(pane.getByRole("listitem")).toHaveCount(3);
      const cancel = decision(page).getByRole("button", { name: "Cancel", exact: true });
      await entryRow(page, b.id).click();
      await expect.poll(() => held).toBe(true);
      await deleteRow(page, c.id).click();
      await expect(cancel).toBeFocused();
      await expect(decision(page)).toContainText("Trailidentity twin” (Main · Current project:");
      await expect(decision(page)).toContainText("This cannot be undone. Past conversations and memory snapshots will remain.");
      await expect(erase(page).locator("svg")).toHaveCount(0);
      gateRead.release();
      await expect(editor(page)).toHaveCount(0);
      await cancel.press("Enter");
      await expect(deleteRow(page, c.id)).toBeFocused();
      expect(deleted).toEqual([]);
      await deleteRow(page, c.id).press("Enter");
      failList = true;
      await erase(page).press("Enter");
      await expect(decision(page).getByRole("button", { name: "Delete", exact: true })).toHaveAttribute("aria-busy", "true");
      await erase(page).press("Enter");
      await page.keyboard.press("Escape");
      await expect(decision(page)).toBeVisible();
      expect(deleted).toEqual([{ path: entryPath(c), version: c.version }]);
      gateWrite.release();
      await expect(decision(page)).toHaveCount(0);
      await expect(entryRow(page, b.id)).toBeFocused();
      await expect(success(page)).toContainText(/Trailidentity twin/);
      await expect(library.getByRole("alert")).toHaveText("Could not read memories.");
      await expect(entryRow(page, c.id)).toHaveCount(0);
      expect((await request.get(entryPath(c))).status()).toBe(404);
      expect((await readMemory(request, b)).content).toBe("middle");
      const fresh = listResponse(page);
      await library.getByRole("button", { name: "Retry" }).click();
      expect((await fresh).status()).toBe(200);
      await expect(entryRow(page, c.id)).toHaveCount(0);
      for (const [row, focus] of [[a, entryRow(page, b.id)], [b, search]] as const) {
        await deleteRow(page, row.id).click();
        if (row === b) await expect(decision(page)).toContainText("Global (all projects)");
        await erase(page).click();
        await expect(entryRow(page, row.id)).toHaveCount(0);
        await expect(focus).toBeFocused();
      }
      expect(deleted).toEqual([c, a, b].map(entry => ({ path: entryPath(entry), version: entry.version })));
    } finally { gateRead.release(); gateWrite.release(); await cleanup(request, a, b, c); }
  });
}
