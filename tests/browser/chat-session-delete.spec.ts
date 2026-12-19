import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import type { ChatSession, Snapshot } from '../../src/shared/contracts.js';

const project = '/projects/P-000000000001';
const api = `/api${project}`;
const storage = 'pidone-ui:P-000000000001';
const row = (page: Page, id: string) => page.locator(`[data-session-row="${id}"]`);
const title = (page: Page, id: string) => row(page, id).locator('.session-row-open');
const chat = (page: Page) => page.locator('.session-trigger');
const search = (page: Page) => page.getByRole('searchbox', { name: '搜索会话' });
const composer = (page: Page) => page.locator('#chat-draft');
const del = (id: string) => `${api}/sessions/${id}/delete`;
const confirm = (page: Page) => page.getByRole('button', { name: /^确认删除 / });
const cancel = (page: Page) => page.getByRole('button', { name: /^取消删除 / });
const add = async (request: APIRequestContext, name: string): Promise<ChatSession> => {
  const result = await request.post(`${api}/sessions`, { data: { name } });
  expect(result.ok()).toBe(true);
  return result.json();
};
const snapshot = async (request: APIRequestContext): Promise<Snapshot> => (await request.get(`${api}/snapshot`)).json();
async function openDelete(page: Page, id: string) {
  await title(page, id).hover();
  await row(page, id).locator('.session-delete-button').click();
  await expect(row(page, id).getByRole('alert')).toContainText('无法恢复');
  await expect(cancel(page)).toBeFocused();
}

test('bound inline confirmation cancels and handles busy; only one real request deletes the selected chat', async ({ page, request }, info) => {
  const adjacent = await add(request, 'V5 adjacent draft');
  const current = await add(request, 'V5 selected deletion');
  await page.goto(`${project}?chat=${adjacent.id}`);
  await composer(page).fill('keep the adjacent draft');
  await title(page, current.id).click();
  await composer(page).fill('remove only this draft');
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'delete-target.txt', mimeType: 'text/plain', buffer: Buffer.from('unsent') });
  await expect(page.locator('.draft-file')).toContainText('delete-target.txt');
  await search(page).fill(current.name); // The next session isn't in these results.
  let requests = 0;
  page.on('request', req => { if (req.method() === 'POST' && new URL(req.url()).pathname === del(current.id)) requests++; });
  await openDelete(page, current.id);
  await page.screenshot({ path: info.outputPath('delete-inline-cancel-focused.png') });
  await page.keyboard.press('Escape');
  await expect(row(page, current.id).locator('.session-delete-button')).toBeFocused();
  await openDelete(page, current.id);
  await cancel(page).click();
  await expect(row(page, current.id).locator('.session-delete-button')).toBeFocused();
  expect(requests).toBe(0);

  await openDelete(page, current.id);
  await request.put(`${api}/sessions/${current.id}/name`, { data: { name: current.name } });
  const slow = await request.post(`${api}/sessions/${current.id}/messages`, { data: { content: 'fixture:chat:slow' } });
  expect(slow.ok()).toBe(true);
  await expect.poll(async () => (await snapshot(request)).busySessionIds).toContain(current.id);
  await confirm(page).click();
  await expect(row(page, current.id).getByRole('alert').last()).toContainText('此会话正在处理输入或回复');
  await expect(chat(page)).toContainText(current.name);
  await expect(composer(page)).toHaveText('remove only this draft');
  await expect(page.locator('.draft-file')).toContainText('delete-target.txt');
  await request.post(`${api}/sessions/${current.id}/stop`, { data: {} });
  await expect.poll(async () => (await snapshot(request)).busySessionIds).not.toContain(current.id);
  await request.put(`${api}/sessions/${current.id}/name`, { data: { name: current.name } });
  const before = await snapshot(request);
  const order = before.sessions.filter(session => session.target === 'main').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const index = order.findIndex(session => session.id === current.id);
  const next = order[index + 1] ?? order[index - 1];
  expect(next?.id).toBe(adjacent.id);

  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${del(current.id)}`, async route => {
    expect(route.request().postDataJSON()).toEqual({ confirmed: true });
    await held;
    await route.continue();
  });
  try {
    await confirm(page).click();
    await confirm(page).dispatchEvent('click');
    await page.keyboard.press('Escape');
    await expect(confirm(page)).toHaveAttribute('aria-disabled', 'true');
    expect(requests).toBe(2); // one busy rejection and one held confirmation
  } finally { release(); }
  await expect(row(page, current.id)).toHaveCount(0);
  await expect(chat(page)).toContainText(adjacent.name);
  await expect(composer(page)).toHaveText('keep the adjacent draft');
  await expect(page.locator('.draft-file')).toHaveCount(0);
  await expect(search(page)).toHaveValue(current.name);
  await expect(search(page)).toBeFocused();
  expect(await page.evaluate(({ storage, id }) => JSON.parse(localStorage.getItem(storage)!).state.drafts[id], { storage, id: current.id })).toBeUndefined();
  expect((await request.get(`${api}/sessions/${current.id}/messages`)).status()).toBe(404);
  await page.reload();
  await expect(chat(page)).toContainText(adjacent.name);
  await expect(composer(page)).toHaveText('keep the adjacent draft');
  await page.goto(`${project}?chat=${current.id}`);
  await expect(chat(page)).not.toContainText(current.name);
  await search(page).fill(current.name);
  await expect(row(page, current.id)).toHaveCount(0);
});

test('live SSE deletion clears only its target in two clients; Task rows have no delete action', async ({ page, browser, request, baseURL }) => {
  const primary = await add(request, 'V5 intact conversation');
  const other = await add(request, 'V5 remote target');
  const task = await (await request.post('/__test/chat/task', { data: { status: 'completed' } })).json();
  const second = await browser.newContext({ baseURL, locale: 'zh-CN' });
  try {
    const remote = await second.newPage();
    const item = await request.post(`/__test/chat/${other.id}/completion`);
    expect(item.ok()).toBe(true);
    await Promise.all([page.goto(`${project}?chat=${primary.id}`), remote.goto(`${project}?chat=${other.id}`)]);
    await composer(page).fill('intact draft');
    await composer(remote).fill('remote draft to clear');
    await remote.locator('.message-trigger').click();
    const completion = remote.locator('#message-center-panel').getByText('Session deletion fixture — previous completion');
    await expect(completion).toBeVisible();
    await page.locator('input[type=file][multiple]').setInputFiles({ name: 'keep.txt', mimeType: 'text/plain', buffer: Buffer.from('unsent') });
    await search(page).fill(task.session.taskId);
    await title(page, task.session.id).hover();
    await expect(row(page, task.session.id).locator('.session-row-actions button:visible')).toHaveCount(2);
    await expect(row(page, task.session.id).locator('.session-delete-button')).toHaveCount(0);
    await search(page).fill(other.name);
    await openDelete(page, other.id);
    await expect(chat(page)).toContainText(primary.name);
    await expect(chat(remote)).toContainText(other.name);
    await Promise.all([
      page.waitForResponse(res => new URL(res.url()).pathname === del(other.id) && res.ok()),
      confirm(page).click(),
    ]);
    await expect(row(page, other.id)).toHaveCount(0);
    await expect(chat(page)).toContainText(primary.name);
    await expect(search(page)).toHaveValue(other.name);
    await expect(composer(page)).toHaveText('intact draft');
    await expect(page.locator('.draft-file')).toContainText('keep.txt');
    await expect(chat(remote)).toContainText(primary.name);
    await expect(composer(remote)).toHaveText('');
    await expect(completion).toHaveCount(0);
    const messages = await (await request.get(`${api}/message-center`)).json();
    expect(messages.history.some((entry: { sessionId: string }) => entry.sessionId === other.id)).toBe(false);
    expect(await remote.evaluate(({ storage, id }) => JSON.parse(localStorage.getItem(storage)!).state.drafts[id], { storage, id: other.id })).toBeUndefined();
    await remote.reload();
    await expect(chat(remote)).toContainText(primary.name);
  } finally { await second.close(); }
});

test('uses the server-selected neighbor even when that session is not in the browser snapshot yet', async ({ page, request }) => {
  const target = await add(request, 'V5 target with a freshly ordered neighbor');
  await page.goto(`${project}?chat=${target.id}`);
  await search(page).fill(target.name);
  await openDelete(page, target.id);
  const block = (blocked: boolean) => request.post('/__test/evolution/connection', { data: { blocked } });
  expect((await block(true)).ok()).toBe(true);
  try {
    const newer = await add(request, 'V5 new neighbor absent from cache');
    // Move the target ahead of the unseen session in the server's order.
    expect((await request.post(`/__test/chat/${target.id}/completion`)).ok()).toBe(true);

    const response = page.waitForResponse(res => new URL(res.url()).pathname === del(target.id) && res.request().method() === 'POST');
    await confirm(page).click();
    const deleted = await response;
    expect(deleted.ok()).toBe(true);
    expect((await deleted.json()).nextMainSessionId).toBe(newer.id);
    await expect(chat(page)).toContainText(newer.name);
    await expect(row(page, target.id)).toHaveCount(0);
  } finally { await block(false); }
});

for (const receiveReplay of [true, false]) {
  test(`disconnect clears the selected deletion on ${receiveReplay ? 'SSE replay' : 'snapshot reconciliation without replay'}`, async ({ page, request }) => {
    const neighbor = await add(request, 'V5 reconnect survivor');
    const target = await add(request, 'V5 deleted while offline');
    expect((await request.post(`/__test/chat/${target.id}/completion`)).ok()).toBe(true);
    const events = (response: { url(): string; status(): number }) => new URL(response.url()).pathname === `${api}/events` && response.status() === 200;
    const connected = page.waitForResponse(events);
    await page.goto(`${project}?chat=${target.id}`);
    await connected;
    await composer(page).fill('a disconnected draft to clear');
    await search(page).fill(target.name);
    await page.locator('.message-trigger').click();
    const completion = page.locator('#message-center-panel').getByText('Session deletion fixture — previous completion');
    await expect(completion).toBeVisible();

    const block = (blocked: boolean) => request.post('/__test/evolution/connection', { data: { blocked } });
    expect((await block(true)).ok()).toBe(true);
    try {
      const deleted = await request.post(del(target.id), { data: { confirmed: true } });
      expect(deleted.ok()).toBe(true);
      expect((await deleted.json()).nextMainSessionId).toBe(neighbor.id);
      await expect(chat(page)).toContainText(target.name);
      if (!receiveReplay) {
        // Resume the real transport from the latest server cursor, so the client
        // receives no replayed deletion and must reconcile the authoritative read.
        const latest = (await snapshot(request)).lastSeq;
        await page.route(`**${api}/events?*`, route => {
          const url = new URL(route.request().url());
          url.searchParams.set('after', String(latest));
          return route.continue({ url: url.href });
        });
      }
      const reconnected = page.waitForResponse(events);
      expect((await block(false)).ok()).toBe(true);
      await reconnected;
      await expect(chat(page)).toContainText(neighbor.name);
      await expect(composer(page)).toHaveText('');
      await expect(search(page)).toHaveValue(target.name);
      await expect(row(page, target.id)).toHaveCount(0);
      await expect(completion).toHaveCount(0);
      expect(await page.evaluate(({ storage, id }) => JSON.parse(localStorage.getItem(storage)!).state.drafts[id], { storage, id: target.id })).toBeUndefined();
    } finally {
      await block(false);
    }
  });
}
