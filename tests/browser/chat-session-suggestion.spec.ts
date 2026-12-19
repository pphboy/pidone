import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { ChatSession, Message, Snapshot } from '../../src/shared/contracts.js';
import { sessionSuggestionFixture as fixture } from '../model-http.js';

const project = '/projects/P-000000000001';
const api = `/api${project}`;
const control = '/__test/session-suggestion';
const lookup = '已手动命名的历史会话';
const row = (page: Page, id: string) => page.locator(`[data-session-row="${id}"]`);
const editor = (page: Page) => page.getByRole('textbox', { name: '会话名称', exact: true });
const search = (page: Page) => page.getByRole('searchbox', { name: '搜索会话', exact: true });
const header = (page: Page) => page.locator('.deck-context b');
const stop = (page: Page) => page.getByRole('button', { name: '停止生成', exact: true });
const suggest = (page: Page, id: string) => row(page, id).locator('.session-row-suggest');

async function json<T>(request: APIRequestContext, path: string, data?: object): Promise<T> {
  const response = data ? await request.post(path, { data }) : await request.get(path);
  expect(response.ok(), `${response.status()} ${path}`).toBe(true);
  return response.json() as Promise<T>;
}
const stats = (request: APIRequestContext) => json<{ matchedQuestion: boolean; authenticated: boolean; state: string }[]>(request, `${control}/stats`);
const snapshot = (request: APIRequestContext) => json<Snapshot>(request, `${api}/snapshot`);
const messages = (request: APIRequestContext, id: string) => json<Message[]>(request, `${api}/sessions/${id}/messages`);
const usage = (request: APIRequestContext) => json<{ total: number }>(request, `${api}/model-usage`);
const setMode = (request: APIRequestContext, mode: 'hold' | 'release' | 'fail') => json(request, `${control}/control`, { mode });

async function open(page: Page, id: string) {
  await page.addInitScript(id => {
    localStorage.setItem('pidone.language', 'zh');
    if (!localStorage.getItem('pidone-ui:P-000000000001')) {
      localStorage.setItem('pidone-ui:P-000000000001', JSON.stringify({ state: { sessionId: id }, version: 0 }));
    }
  }, id);
  await page.goto(project);
  await page.getByRole('navigation', { name: '工作区导航' }).getByRole('button', { name: 'Chat', exact: true }).click();
}

async function openSessions(page: Page) {
  if (!await page.locator('.session-picker').isVisible()) await page.locator('.session-trigger').click();
}

test.describe('on-demand Main name', () => {
  test.skip(process.env.PIDONE_NAME_SUGGESTION_PREVIEW !== '1', 'Run with PIDONE_NAME_SUGGESTION_PREVIEW=1 for the loopback model fixture');

  test('guard in-flight request, cancel, then revise and persist without changing conversation context', async ({ page, request }, info) => {
    const { main, other } = await json<{ main: ChatSession; other: ChatSession }>(request, `${control}/preview`);
    await page.setViewportSize({ width: 1280, height: 760 });
    await open(page, main.id);
    await expect(header(page)).toHaveText(fixture.name);
    await page.locator('#chat-draft').fill('Retain the draft');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: '选择文件', exact: true }).click();
    await (await chooser).setFiles({ name: 'retain.txt', mimeType: 'text/plain', buffer: Buffer.from('fixture attachment') });
    await json(request, `${api}/sessions/${main.id}/messages`, { content: 'fixture:chat:slow' });
    try {
      await expect(stop(page)).toBeVisible();
      // Ensure the reference row is more recent than the running conversation.
      const newer = await json<ChatSession>(request, `${api}/sessions`, { name: '排序参考' });
      const namesBefore = await snapshot(request);
      const history = await messages(request, main.id);
      const usageBefore = (await usage(request)).total;
      const calls = (await stats(request)).length;
      let writes = 0;
      page.on('request', req => { if (req.method() === 'PUT' && req.url().endsWith(`/sessions/${main.id}/name`)) writes++; });
      await openSessions(page);
      const rows = page.locator('.session-picker [data-session-row]');
      await expect(rows.first()).toHaveAttribute('data-session-row', newer.id);
      await row(page, main.id).locator('.session-row-open').hover();
      await expect(suggest(page, main.id)).toHaveAccessibleName(`为 ${fixture.name} 自动命名`);
      await expect(suggest(page, main.id)).toHaveAttribute('data-tip', '自动命名');
      expect(await stats(request)).toHaveLength(calls); // Opening doesn't prefetch.
      await setMode(request, 'hold');
      const button = suggest(page, main.id);
      await button.click();
      await expect(button).toHaveAttribute('aria-busy', 'true');
      await expect(button).toHaveAttribute('aria-disabled', 'true');
      // Trigger the handler even though Playwright correctly treats aria-disabled as disabled.
      await button.dispatchEvent('click');
      await expect.poll(() => stats(request)).toHaveLength(calls + 1);
      await setMode(request, 'release');
      await expect(editor(page)).toHaveValue(fixture.title);
      await expect(editor(page)).toBeFocused();
      await expect(row(page, main.id).getByRole('status')).toContainText('保存后才会生效');
      await expect(header(page)).toHaveText(fixture.name);
      await expect(stop(page)).toBeVisible();
      expect(writes).toBe(0);
      expect((await snapshot(request)).sessions.find(item => item.id === main.id)?.name).toBe(fixture.name);
      await page.screenshot({ path: info.outputPath('candidate-desktop-zh.png') });
      await row(page, main.id).getByRole('button', { name: '取消改名' }).click();
      await expect(button).toBeFocused();
      await expect(row(page, main.id).locator('.session-row-name')).toHaveText(fixture.name);
      expect(writes).toBe(0);

      await search(page).fill(lookup);
      await row(page, main.id).locator('.session-row-open').hover();
      await button.click();
      await expect(editor(page)).toHaveValue(fixture.title);
      await editor(page).fill(` ${fixture.title} · 自选 `);
      await row(page, main.id).getByRole('button', { name: '保存名称' }).click();
      const finalName = `${fixture.title} · 自选`;
      await expect(header(page)).toHaveText(finalName);
      await expect(search(page)).toHaveValue(lookup);
      await expect(search(page)).toBeFocused();
      await expect(row(page, main.id)).toHaveCount(0);
      await search(page).fill(finalName);
      await expect(row(page, main.id).locator('.session-row-name')).toHaveText(finalName);
      await expect(row(page, main.id).locator('.session-row-open')).toHaveAttribute('aria-current', 'true');
      await search(page).clear();
      await expect(rows.first()).toHaveAttribute('data-session-row', newer.id);
      const after = await snapshot(request);
      expect(after.sessions.map(item => item.id)).toEqual(namesBefore.sessions.map(item => item.id));
      expect(after.sessions.find(item => item.id === main.id)).toMatchObject({ name: finalName, updatedAt: namesBefore.sessions.find(item => item.id === main.id)!.updatedAt });
      expect(after.sessions.find(item => item.id === other.id)?.name).toBe(other.name);
      expect(await messages(request, main.id)).toEqual(history);
      expect(writes).toBe(1);
      expect((await stats(request)).slice(calls)).toEqual(Array(2).fill({ matchedQuestion: true, authenticated: true, state: 'completed' }));
      await expect.poll(async () => (await usage(request)).total).toBe(usageBefore + 2 * (fixture.usage.input + fixture.usage.output));
      await page.getByRole('button', { name: '关闭会话列表', exact: true }).click();
      await expect(page.locator('#chat-draft')).toHaveText('Retain the draft');
      await expect(page.locator('.draft-file')).toContainText('retain.txt');
      await expect(stop(page)).toBeVisible();
      await page.reload();
      await expect(header(page)).toHaveText(finalName);
      await openSessions(page);
      await expect(row(page, main.id).locator('.session-row-name')).toHaveText(finalName);
    } finally {
      await request.post(`${api}/sessions/${main.id}/stop`);
    }
  });

  test('no question uses no model; upstream failure is local and retries only on demand', async ({ page, request }) => {
    const { main, other, task } = await json<{ main: ChatSession; other: ChatSession; task: ChatSession }>(request, `${control}/setup`, {});
    await open(page, main.id);
    await openSessions(page);
    const calls = (await stats(request)).length;
    await row(page, other.id).hover();
    await suggest(page, other.id).click();
    await expect(row(page, other.id).getByRole('alert')).toContainText('首条普通消息没有可用正文');
    expect(await stats(request)).toHaveLength(calls);
    await page.getByRole('tab', { name: 'Task 会话' }).click();
    await expect(row(page, task.id).locator('.session-row-suggest')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Main 讨论' }).click();
    await setMode(request, 'fail');
    await row(page, main.id).locator('.session-row-open').hover();
    await suggest(page, main.id).click();
    await expect(row(page, main.id).getByRole('alert')).toContainText('请再次点自动命名重试');
    await expect(row(page, main.id).getByRole('alert')).not.toContainText('PRIVATE_FIXTURE_DIAGNOSTIC');
    await expect(editor(page)).toHaveCount(0);
    await expect(header(page)).toHaveText(fixture.name);
    expect(await stats(request)).toHaveLength(calls + 1);
    await suggest(page, main.id).click();
    await expect(editor(page)).toHaveValue(fixture.title);
    await editor(page).press('Escape');
    await expect(suggest(page, main.id)).toBeFocused();
    await expect(row(page, main.id).locator('.session-row-name')).toHaveText(fixture.name);
    expect(await stats(request)).toHaveLength(calls + 2);
  });

  test('late real results never replace another editor or survive a query, tab, selection or close', async ({ page, request }) => {
    const { main, other } = await json<{ main: ChatSession; other: ChatSession }>(request, `${control}/setup`, {});
    await open(page, main.id);
    await openSessions(page);
    // Moving focus alone keeps the preview, but the result must not take it back.
    await setMode(request, 'hold');
    await row(page, main.id).locator('.session-row-open').hover();
    await suggest(page, main.id).click();
    await expect.poll(async () => (await stats(request)).at(-1)?.state).toBe('waiting');
    await search(page).focus();
    await setMode(request, 'release');
    await expect(editor(page)).toHaveValue(fixture.title);
    await expect(search(page)).toBeFocused();
    await row(page, main.id).getByRole('button', { name: '取消改名' }).click();
    // Forward the production request; delay delivery to the browser after the real model has returned.
    const pattern = `**/sessions/${main.id}/name/suggestion`;
    const withLateResponse = async (navigate: () => Promise<void>, check: () => Promise<void>) => {
      let arrived!: (status: number) => void;
      let release!: () => void;
      let delivered!: () => void;
      const upstreamResponse = new Promise<number>(resolve => { arrived = resolve; });
      const gate = new Promise<void>(resolve => { release = resolve; });
      const browserDelivery = new Promise<void>(resolve => { delivered = resolve; });
      await page.route(pattern, async route => {
        try {
          const response = await route.fetch();
          arrived(response.status());
          await gate;
          await route.fulfill({ response });
        } finally { delivered(); }
      });
      try {
        await row(page, main.id).locator('.session-row-open').hover();
        await suggest(page, main.id).click();
        expect(await upstreamResponse).toBe(200);
        await expect(suggest(page, main.id)).toHaveAttribute('aria-busy', 'true');
        await navigate();
        release();
        await browserDelivery;
        await check();
      } finally {
        release();
        await page.unroute(pattern);
      }
    };

    await withLateResponse(async () => {
      await row(page, other.id).hover();
      await row(page, other.id).locator('.session-row-rename').click();
      await editor(page).fill('independent edit');
    }, async () => {
      await expect(row(page, other.id).getByRole('textbox')).toHaveValue('independent edit');
      await expect(editor(page)).toBeFocused();
      await expect(row(page, main.id).getByRole('textbox')).toHaveCount(0);
    });
    await editor(page).press('Escape');
    await withLateResponse(async () => { await search(page).fill(lookup); }, async () => {
      await expect(editor(page)).toHaveCount(0);
      await expect(search(page)).toBeFocused();
      await expect(suggest(page, main.id)).toHaveAttribute('aria-busy', 'false');
    });
    await search(page).clear();
    await withLateResponse(async () => { await page.getByRole('tab', { name: 'Task 会话' }).click(); }, async () => {
      await expect(editor(page)).toHaveCount(0);
      await expect(page.getByRole('tab', { name: 'Task 会话' })).toBeFocused();
    });
    await page.getByRole('tab', { name: 'Main 讨论' }).click();
    await withLateResponse(async () => {
      await row(page, other.id).locator('.session-row-open').click();
    }, async () => {
      await expect(editor(page)).toHaveCount(0);
      await expect(header(page)).toHaveText(other.name);
      await expect(row(page, other.id).locator('.session-row-open')).toBeFocused();
    });
    await row(page, main.id).locator('.session-row-open').click();
    await withLateResponse(async () => { await page.getByRole('button', { name: '关闭会话列表' }).click(); }, async () => {
      await expect(page.locator('.session-picker')).toHaveCount(0);
      await expect(page.locator('.session-trigger')).toBeFocused();
      await openSessions(page);
      await expect(editor(page)).toHaveCount(0);
    });
    await expect(header(page)).toHaveText(fixture.name);
    expect((await snapshot(request)).sessions.find(item => item.id === main.id)?.name).toBe(fixture.name);
  });
});
