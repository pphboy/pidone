import { writeFile } from 'node:fs/promises';
import { test, expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import type { ChatSession, MessageCenterPage, Snapshot } from '../../src/shared/contracts.js';

const project = '/projects/P-000000000001';
const api = `/api${project}`;
const storage = 'pidone-ui:P-000000000001';
const row = (page: Page, id: string) => page.locator(`[data-session-row="${id}"]`);
const title = (page: Page, id: string) => row(page, id).locator('.session-row-open');
const chat = (page: Page) => page.locator('.session-trigger');
const search = (page: Page) => page.getByRole('searchbox', { name: '搜索会话' });
const picker = (page: Page) => page.locator('#chat-sessions');
const list = (page: Page) => picker(page).locator('.session-picker-list');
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

// Record actual focus transitions, including any transient trip through Search.
const watchFocus = (page: Page) => page.evaluateHandle(() => {
  const events: string[] = [];
  document.addEventListener('focusin', event => {
    const element = event.target as HTMLElement;
    events.push(element.matches('.session-row-open') ? `title:${element.dataset.sessionId}`
      : element.matches('.session-search input') ? 'search'
      : element.matches('.session-picker-list') ? 'list'
      : element.getAttribute('aria-label') ?? (element.textContent?.trim() || element.tagName));
  });
  return events;
});
const gate = () => {
  let open!: () => void;
  const waiting = new Promise<void>(resolve => { open = resolve; });
  return { waiting, open };
};
const deletionResponse = (page: Page, id: string) => page.waitForResponse(response =>
  new URL(response.url()).pathname === del(id) && response.request().method() === 'POST');
const setEventsBlocked = async (request: APIRequestContext, blocked: boolean) => {
  expect((await request.post('/__test/evolution/connection', { data: { blocked } })).ok()).toBe(true);
};
const saveFocusEvidence = (info: TestInfo, scenario: string, state: { transitions: string[]; query: string; current: string; scrollTop?: { before: number; after: number } }) =>
  writeFile(info.outputPath(`${scenario}-focus.json`), JSON.stringify(state, null, 2) + '\n');
async function tabToCopy(page: Page, id: string) {
  await page.keyboard.press('Tab');
  const copy = row(page, id).locator('.session-row-copy');
  await expect(copy).toBeFocused();
  await expect(copy).toBeInViewport();
  await expect(copy).toHaveCSS('outline-style', 'solid');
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
  await expect(cancel(page)).toBeFocused();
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
  const focus = await watchFocus(page);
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
  await expect(list(page)).toBeFocused();
  await page.keyboard.type('stray');
  await expect(search(page)).toHaveValue(current.name);
  await page.keyboard.press('Tab');
  const clear = list(page).getByRole('button', { name: '清空搜索' });
  await expect(clear).toBeFocused();
  await expect(clear).toBeInViewport();
  const transitions = await focus.jsonValue();
  expect(transitions).not.toContain('search');
  expect(transitions.filter(value => value === 'list')).toHaveLength(1);
  await saveFocusEvidence(info, 'empty', { transitions, query: current.name, current: adjacent.name });
  await page.screenshot({ path: info.outputPath('delete-empty-clear-focused.png') });
  await page.keyboard.press('Enter');
  await expect(search(page)).toBeFocused();
  await expect(search(page)).toHaveValue('');
  await page.keyboard.type(adjacent.name);
  await expect(title(page, adjacent.id)).toBeVisible();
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

test('an unanswered prototype survives feedback, refusal and cancellation, then is removed only on confirmed idle deletion', async ({ page, request }, info) => {
  const neighbor = await add(request, 'Prototype regression — retained Main');
  const target = await add(request, 'Prototype regression — pending A/B');
  const pendingCard = () => page.locator('.question-card[aria-label="待回答的问题"]');
  const bell = page.locator('.message-trigger');
  const center = page.locator('#message-center-panel');
  const targetReminder = center.getByRole('button', { name: /采用哪种布局？/ });
  const retainedReminder = center.getByRole('button', { name: /是否创建这个任务？/ });
  const pending = async () => ((await (await request.get(`${api}/message-center`)).json()) as MessageCenterPage).pending;
  const inputs = async () => (await request.get(`/__test/chat/${target.id}/inputs`)).json();
  const send = async (text: string) => {
    await composer(page).fill(text);
    await page.getByRole('button', { name: '发送消息', exact: true }).click();
  };
  const idle = (id: string) => expect.poll(async () => (await snapshot(request)).busySessionIds).not.toContain(id);

  await page.goto(`${project}?chat=${neighbor.id}`);
  await send('fixture:question:confirm');
  await expect(pendingCard()).toContainText('是否创建这个任务？');
  await idle(neighbor.id);
  await composer(page).fill('保留相邻会话的草稿');
  await openDelete(page, neighbor.id);
  const protectedDelete = deletionResponse(page, neighbor.id);
  await confirm(page).click();
  expect((await protectedDelete).status()).toBe(409);
  await expect(row(page, neighbor.id).getByRole('alert').last()).toContainText('待确认事项或问题');
  await expect(pendingCard()).toContainText('是否创建这个任务？');
  await expect(pendingCard().getByRole('button', { name: '暂不创建' })).toBeEnabled();
  await expect(composer(page)).toHaveText('保留相邻会话的草稿');
  await page.screenshot({ path: info.outputPath('prototype-protected-confirmation-refused.png') });
  await cancel(page).click();
  await title(page, target.id).click();

  const posts: string[] = [];
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (req.method() === 'POST' && path.startsWith(`${api}/sessions/${target.id}/`)) posts.push(path.split('/').at(-1)!);
  });
  await send('fixture:visual-preview');
  await expect(page.locator('.vp-card')).toContainText('任务详情原型');
  await expect(pendingCard()).toContainText('采用哪种布局？');
  await idle(target.id);
  const questionId = await pendingCard().getAttribute('data-question-id');
  expect(questionId).toBeTruthy();
  const question = page.locator(`[data-question-id="${questionId}"]`);
  const checkUnanswered = async () => {
    await expect(question).toHaveAttribute('aria-label', '待回答的问题');
    for (const name of ['右侧抽屉', '独立页面']) {
      await expect(question.getByRole('radio', { name })).toBeEnabled();
      await expect(question.getByRole('radio', { name })).not.toBeChecked();
    }
    await expect.poll(async () => (await pending()).some(item => item.id === questionId && item.sessionId === target.id)).toBe(true);
  };
  await checkUnanswered();
  await send('我想先讨论两个布局，不选择方案。 fixture:chat:slow');
  const stop = page.getByRole('button', { name: '停止生成', exact: true });
  await expect(stop).toBeVisible();
  await expect(page.locator('.message.user').last()).toContainText('我想先讨论两个布局');
  await expect.poll(async () => (await snapshot(request)).busySessionIds).toContain(target.id);
  await checkUnanswered();

  const draft = '尚未发送的下一轮反馈';
  await composer(page).fill(draft);
  await openDelete(page, target.id);
  const busyDelete = deletionResponse(page, target.id);
  await confirm(page).click();
  expect((await busyDelete).status()).toBe(409);
  await expect(row(page, target.id).getByRole('alert').last()).toContainText('此会话正在处理输入或回复');
  await checkUnanswered();
  await expect(composer(page)).toHaveText(draft);
  await page.screenshot({ path: info.outputPath('prototype-busy-deletion-refused.png') });
  await cancel(page).click();
  await stop.click();
  await idle(target.id);
  await expect(stop).toHaveCount(0);
  await checkUnanswered();

  await openDelete(page, target.id);
  await page.screenshot({ path: info.outputPath('prototype-idle-inline-confirmation.png') });
  await page.keyboard.press('Escape');
  await expect(row(page, target.id).locator('.session-delete-button')).toBeFocused();
  await checkUnanswered();
  await expect(composer(page)).toHaveText(draft);
  const before = await pending();
  const retained = before.find(item => item.sessionId === neighbor.id);
  expect(retained).toBeDefined();
  const targetInputs = await inputs();
  expect(targetInputs).toHaveLength(2);
  await bell.click();
  await expect(targetReminder).toBeVisible();
  await expect(retainedReminder).toBeVisible();
  await bell.click();
  await expect(title(page, neighbor.id)).toBeVisible();

  await openDelete(page, target.id);
  const idleDelete = deletionResponse(page, target.id);
  await page.keyboard.press('Shift+Tab');
  await expect(confirm(page)).toBeFocused();
  await page.keyboard.press('Enter');
  const deleted = await idleDelete;
  expect(deleted.ok()).toBe(true);
  expect(await deleted.json()).toEqual({ deletedSessionId: target.id, nextMainSessionId: neighbor.id });
  await expect(row(page, target.id)).toHaveCount(0);
  await expect(title(page, neighbor.id)).toBeFocused();
  await expect(title(page, neighbor.id)).toHaveCSS('outline-style', 'solid');
  await expect(title(page, neighbor.id)).toHaveAttribute('aria-current', 'true');
  await expect(pendingCard()).toContainText('是否创建这个任务？');
  await expect(composer(page)).toHaveText('保留相邻会话的草稿');
  await expect(question).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('prototype-deleted-neighbor-focused.png') });
  await bell.click();
  await expect(targetReminder).toHaveCount(0);
  await expect(retainedReminder).toBeVisible();

  await page.reload();
  await expect(pendingCard()).toContainText('是否创建这个任务？');
  await expect(composer(page)).toHaveText('保留相邻会话的草稿');
  await expect(title(page, neighbor.id)).toBeVisible();
  await expect(row(page, target.id)).toHaveCount(0);
  await bell.click();
  await expect(targetReminder).toHaveCount(0);
  await expect(retainedReminder).toBeVisible();
  await expect(bell.locator('.message-dot')).toBeVisible();
  await page.screenshot({ path: info.outputPath('prototype-refreshed-reminders.png') });
  expect(await pending()).toEqual(before.filter(item => item.sessionId !== target.id));
  expect(await page.evaluate(({ storage, id }) => JSON.parse(localStorage.getItem(storage)!).state.drafts[id], { storage, id: target.id })).toBeUndefined();
  expect(posts).toEqual(['messages', 'messages', 'delete', 'stop', 'delete']);
  expect(await inputs()).toEqual(targetInputs);
});

test('SSE first: deleting a middle row in a scrolled list focuses the next title exactly once', async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1280, height: 650 });
  const sessions = [];
  for (let i = 0; i < 24; i++) sessions.push(await add(request, `Delete focus scroll fixture ${i}`));
  const current = sessions.at(-1)!;
  const target = sessions[9]!;
  await page.goto(`${project}?chat=${current.id}`);
  await expect(chat(page)).toContainText(current.name);
  const ordered = await list(page).locator('[data-session-row]').evaluateAll(rows => rows.map(row => row.getAttribute('data-session-row')!));
  const nextId = ordered[ordered.indexOf(target.id) + 1]!;
  expect(nextId).toBeTruthy();
  await title(page, target.id).evaluate(element => element.scrollIntoView({ block: 'center' }));
  await openDelete(page, target.id);
  const before = await list(page).evaluate(element => element.scrollTop);
  expect(before).toBeGreaterThan(0);

  const response = gate();
  await page.route(`**${del(target.id)}`, async route => {
    const actual = await route.fetch();
    await response.waiting;
    await route.fulfill({ response: actual });
  });
  const focus = await watchFocus(page);
  try {
    await confirm(page).click();
    // Real SSE must remove the row and focus its neighbor before HTTP reaches the page.
    await expect(row(page, target.id)).toHaveCount(0);
    await expect(title(page, nextId)).toBeFocused();
    await expect(title(page, nextId)).toBeInViewport();
    const after = await list(page).evaluate(element => element.scrollTop);
    expect(after).toBeGreaterThan(0);
    expect(Math.abs(after - before)).toBeLessThan(100);
    await page.keyboard.type('stray');
    await expect(search(page)).toHaveValue('');
    await tabToCopy(page, nextId);
    await expect(row(page, nextId).locator('.session-delete-button')).toBeDisabled();
    await page.screenshot({ path: info.outputPath('delete-middle-scrolled-copy-focused.png') });
    // Returning to body after the handoff must not allow the HTTP success to refocus.
    await row(page, nextId).locator('.session-row-copy').blur();
    await expect(page.locator('body')).toBeFocused();
    const finished = deletionResponse(page, target.id);
    response.open();
    expect((await finished).ok()).toBe(true);
    await expect(picker(page).getByText('会话已删除。', { exact: true })).toHaveText('会话已删除。');
    await expect(page.locator('body')).toBeFocused();
    await expect(chat(page)).toContainText(current.name);
    const transitions = await focus.jsonValue();
    expect(transitions).not.toContain('search');
    expect(transitions.filter(value => value.startsWith('title:') || value === 'list')).toEqual([`title:${nextId}`]);
    await saveFocusEvidence(info, 'middle', { transitions, query: '', current: current.name, scrollTop: { before, after } });
  } finally { response.open(); }
});

test('HTTP first: a filtered last row focuses the previous result without selecting it', async ({ page, request }, info) => {
  const query = 'Delete focus shared label';
  const preceding = await add(request, `${query} preceding`);
  const continuation = await add(request, 'Unfiltered Chat continuation');
  const target = await add(request, `${query} last`);
  // The server follows the full Main order while the target is last in the results.
  expect((await request.post(`/__test/messages/${preceding.id}`, { data: { type: 'normal', content: 'Update the preceding result order' } })).ok()).toBe(true);
  const events = () => page.waitForResponse(res => new URL(res.url()).pathname === `${api}/events` && res.ok());
  const connected = events();
  await page.goto(`${project}?chat=${target.id}`);
  await connected;
  await search(page).fill(query);
  await expect(list(page).locator('[data-session-row]')).toHaveCount(2);
  await expect(list(page).locator('.session-row-open').last()).toHaveAttribute('data-session-id', target.id);
  await openDelete(page, target.id);
  const focus = await watchFocus(page);
  await setEventsBlocked(request, true);
  try {
    const finished = deletionResponse(page, target.id);
    // Exercise keyboard activation as well as a visibly focused successor.
    await page.keyboard.press('Shift+Tab');
    await expect(confirm(page)).toBeFocused();
    await page.keyboard.press('Enter');
    const actual = await finished;
    expect(actual.ok()).toBe(true);
    // `preceding` is now before the target and `continuation` is after it.
    expect((await actual.json()).nextMainSessionId).toBe(continuation.id);
    await expect(title(page, preceding.id)).toBeFocused();
    await expect(title(page, preceding.id)).toHaveCSS('outline-style', 'solid');
    await expect(chat(page)).toContainText(continuation.name);
    await expect(title(page, continuation.id)).toHaveCount(0);
    await page.keyboard.type('stray');
    await expect(search(page)).toHaveValue(query);
    await tabToCopy(page, preceding.id);
    const replay = events();
    await setEventsBlocked(request, false);
    await replay;
    await expect(row(page, preceding.id).locator('.session-row-copy')).toBeFocused();
    const transitions = await focus.jsonValue();
    expect(transitions).not.toContain('search');
    expect(transitions.filter(value => value.startsWith('title:') || value === 'list')).toEqual([`title:${preceding.id}`]);
    await saveFocusEvidence(info, 'filtered', { transitions, query, current: continuation.name });
    await page.screenshot({ path: info.outputPath('delete-filtered-previous-copy-focused.png') });
  } finally { await setEventsBlocked(request, false); }
});

for (const move of ['other control', 'then blur', 'close list'] as const) {
  test(`a delayed deletion respects subsequent focus: ${move}`, async ({ page, request }) => {
    const current = await add(request, 'Keep open while deleting another');
    const target = await add(request, `Delete while waiting: ${move}`);
    await page.goto(`${project}?chat=${current.id}`);
    await search(page).fill(target.name);
    await openDelete(page, target.id);
    const pending = gate();
    const sent = gate();
    await page.route(`**${del(target.id)}`, async route => {
      sent.open();
      await pending.waiting;
      await route.continue();
    });
    try {
      await confirm(page).click();
      await sent.waiting;
      await expect(confirm(page)).toHaveAttribute('aria-disabled', 'true');
      if (move === 'close list') {
        await picker(page).getByRole('button', { name: '关闭会话列表' }).click();
        await expect(chat(page)).toBeFocused();
      } else {
        await composer(page).click();
        await expect(composer(page)).toBeFocused();
        if (move === 'then blur') {
          await composer(page).blur();
          await expect(page.locator('body')).toBeFocused();
        }
      }
      const focus = await watchFocus(page);
      const finished = deletionResponse(page, target.id);
      pending.open();
      expect((await finished).ok()).toBe(true);
      if (move === 'close list') {
        await expect(picker(page)).toHaveCount(0);
        await expect(chat(page)).toBeFocused();
        // Opening the list ourselves shows the completed deletion, not a reopened picker.
        expect(await focus.jsonValue()).toEqual([]);
        await chat(page).click();
        await search(page).fill(target.name);
        await expect(list(page).getByRole('button', { name: '清空搜索' })).toBeVisible();
      } else {
        await expect(row(page, target.id)).toHaveCount(0);
        await expect(picker(page).getByText('会话已删除。', { exact: true })).toHaveText('会话已删除。');
        await expect(move === 'then blur' ? page.locator('body') : composer(page)).toBeFocused();
        expect(await focus.jsonValue()).toEqual([]);
        await expect(search(page)).toHaveValue(target.name);
      }
      await expect(chat(page)).toContainText(current.name);
    } finally { pending.open(); }
  });
}

test('narrow touch: timestamp, trash and check keep the list open on the next title', async ({ browser, baseURL, request }, info) => {
  const context = await browser.newContext({ baseURL, locale: 'zh-CN', viewport: { width: 360, height: 720 }, hasTouch: true, isMobile: true });
  try {
    const current = await add(request, 'Touch focus fixture current');
    const next = await add(request, 'Touch focus fixture next');
    const target = await add(request, 'Touch focus fixture target');
    const page = await context.newPage();
    await page.goto(`${project}?chat=${current.id}`);
    await chat(page).tap();
    await search(page).fill('Touch focus fixture');
    await row(page, target.id).locator('.session-row-time').tap();
    await row(page, target.id).locator('.session-delete-button').tap();
    await expect(cancel(page)).toBeFocused();
    await expect(row(page, target.id).getByRole('alert')).toContainText('无法恢复');
    const focus = await watchFocus(page);
    await confirm(page).tap();
    await expect(row(page, target.id)).toHaveCount(0);
    await expect(title(page, next.id)).toBeFocused();
    await expect(title(page, next.id)).toBeInViewport();
    await expect(search(page)).toHaveValue('Touch focus fixture');
    await expect(chat(page)).toContainText(current.name);
    await tabToCopy(page, next.id);
    const transitions = await focus.jsonValue();
    expect(transitions).not.toContain('search');
    await saveFocusEvidence(info, 'touch', { transitions, query: 'Touch focus fixture', current: current.name });
    await page.screenshot({ path: info.outputPath('delete-touch-360-copy-focused.png') });
  } finally { await context.close(); }
});

test('live SSE deletion clears only its target in two clients; Task rows have no delete action', async ({ page, browser, request, baseURL }) => {
  const primary = await add(request, 'V5 intact conversation');
  expect((await request.post(`/__test/messages/${primary.id}`, { data: { type: 'normal', content: 'Keep this existing reply' } })).ok()).toBe(true);
  const other = await add(request, 'V5 remote target');
  const task = await (await request.post('/__test/chat/task', { data: { status: 'completed' } })).json();
  const second = await browser.newContext({ baseURL, locale: 'zh-CN' });
  try {
    const remote = await second.newPage();
    const item = await request.post(`/__test/chat/${other.id}/completion`);
    expect(item.ok()).toBe(true);
    await Promise.all([page.goto(`${project}?chat=${primary.id}`), remote.goto(`${project}?chat=${other.id}`)]);
    await expect(page.locator('.messages')).toContainText('Keep this existing reply');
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
    await expect(page.locator('.messages')).toContainText('Keep this existing reply');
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
    await expect(search(page)).toHaveValue(target.name);
    await expect(list(page)).toBeFocused();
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
