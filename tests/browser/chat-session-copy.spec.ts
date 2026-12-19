import { test, expect, type Page } from '@playwright/test';

const api = '/api/projects/P-000000000001';
async function open(page: Page, id: string) {
  await page.addInitScript(id => localStorage.setItem('pidone-ui:P-000000000001', JSON.stringify({ state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })), id);
  await page.goto('/projects/P-000000000001');
  await page.getByRole('navigation', { name: '工作区导航' }).getByRole('button', { name: 'Chat' }).click();
  await expect(page.getByRole('textbox', { name: '输入消息' })).toBeVisible();
}
const row = (page: Page, id: string) => page.locator(`.session-row:has(.session-row-open[data-session-id="${id}"])`);
const copy = (page: Page, id: string) => row(page, id).locator('.session-row-copy');
async function openSessions(page: Page) {
  if (!await page.locator('.session-picker').isVisible()) await page.locator('.session-trigger').click();
}

test('real clipboard copies Main and Task IDs without navigation, including keyboard', async ({ page, request, context }) => {
  const main = await (await request.post(`${api}/sessions`, { data: { name: 'copy main current' } })).json();
  const other = await (await request.post(`${api}/sessions`, { data: { name: 'copy main other' } })).json();
  const setup = await (await request.post('/__test/live/setup')).json();
  const task = await (await request.post(`${api}/sessions`, { data: { taskId: setup.task.id } })).json();
  const taskOther = await (await request.post(`${api}/sessions`, { data: { taskId: setup.other.id } })).json();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, main.id);
  const input = page.getByRole('textbox', { name: '输入消息' });
  await input.fill('draft stays');
  await openSessions(page);
  const picker = page.locator('.session-picker'), search = page.getByLabel('搜索会话');
  await expect(picker.locator('.session-picker-head')).not.toContainText('复制');
  await search.fill('copy main');
  await page.mouse.move(0, 0);
  await expect(copy(page, main.id)).toHaveCSS('opacity', '1');
  await expect(copy(page, other.id)).toHaveCSS('opacity', '0');
  await row(page, other.id).hover();
  await expect(copy(page, other.id)).toHaveCSS('opacity', '1');
  await expect(copy(page, main.id)).toHaveCSS('opacity', '1');
  await expect(copy(page, other.id)).toHaveText('');
  await page.mouse.move(0, 0);
  await expect(copy(page, other.id)).toHaveCSS('opacity', '0');
  for (const id of [main.id, other.id]) {
    await row(page, id).hover();
    await copy(page, id).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(id);
    await expect(copy(page, id)).toHaveClass(/copied/);
    await page.mouse.move(0, 0);
    await expect(copy(page, id)).toHaveCSS('opacity', '1');
    await expect(picker.locator('.session-copy-status')).toHaveText('会话 ID 已复制');
    await expect(picker).toBeVisible();
    await expect(search).toHaveValue('copy main');
    await expect(row(page, main.id).locator('.session-row-open')).toHaveAttribute('aria-current', 'true');
  }
  await expect(copy(page, main.id)).not.toHaveClass(/copied/);
  await expect(copy(page, other.id)).not.toHaveClass(/copied/, { timeout: 5000 });
  await expect(copy(page, main.id)).toHaveCSS('opacity', '1');
  // The last copy button retains keyboard focus after the acknowledgement.
  await expect(copy(page, other.id)).toHaveCSS('opacity', '1');
  await search.focus();
  await expect(copy(page, other.id)).toHaveCSS('opacity', '0');
  await search.fill('');
  await page.getByRole('tab', { name: 'Task 会话' }).click();
  await page.mouse.move(0, 0);
  await expect(copy(page, task.id)).toHaveCSS('opacity', '0');
  await expect(copy(page, taskOther.id)).toHaveCSS('opacity', '0');
  await row(page, task.id).hover();
  await expect(copy(page, task.id)).toHaveCSS('opacity', '1');
  await expect(copy(page, taskOther.id)).toHaveCSS('opacity', '0');
  await copy(page, task.id).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(task.id);
  await row(page, task.id).locator('.session-row-open').click();
  await expect(input).toHaveText('');
  await input.fill('task draft');
  await openSessions(page);
  await page.mouse.move(0, 0);
  await row(page, task.id).locator('.session-row-open').focus();
  await page.keyboard.press('Tab');
  await expect(copy(page, task.id)).toBeFocused();
  await expect(copy(page, task.id)).toHaveCSS('opacity', '1');
  await expect(copy(page, task.id)).toHaveText('');
  await expect(copy(page, taskOther.id)).toHaveCSS('opacity', '0');
  expect(await copy(page, task.id).evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(task.id);
  await row(page, taskOther.id).hover();
  await copy(page, taskOther.id).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(taskOther.id);
  await expect(row(page, task.id).locator('.session-row-open')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('tab', { name: 'Task 会话' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: '关闭会话列表' }).click();
  await expect(input).toHaveText('task draft');
  await openSessions(page);
  await page.getByRole('tab', { name: 'Main 讨论' }).click();
  await row(page, main.id).locator('.session-row-open').click();
  await expect(input).toHaveText('draft stays');
});

test('unavailable, rejected and pending clipboard writes report correctly and retry', async ({ page, request }) => {
  const session = await (await request.post(`${api}/sessions`, { data: { name: 'failure case' } })).json();
  await open(page, session.id);
  await openSessions(page);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
  await row(page, session.id).hover();
  await copy(page, session.id).click();
  const picker = page.locator('.session-picker');
  await expect(picker.getByRole('alert')).toContainText('复制会话 ID 失败');
  expect(await picker.getByRole('alert').evaluate(el => !!el.previousElementSibling?.matches('[role=status]'))).toBe(true);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } }));
  await row(page, session.id).hover();
  await copy(page, session.id).click();
  await expect(picker.getByRole('alert')).toContainText('复制会话 ID 失败');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => new Promise<void>(resolve => { (window as any).finishCopy = () => { (window as any).written = text; resolve(); }; }) } }));
  await row(page, session.id).hover();
  await copy(page, session.id).click();
  await expect(picker.getByRole('alert')).toHaveCount(0);
  await expect(copy(page, session.id)).not.toHaveClass(/copied/);
  await expect(picker.locator('.session-copy-status')).toHaveText('');
  await page.evaluate(() => (window as any).finishCopy());
  await expect(copy(page, session.id)).toHaveClass(/copied/);
  expect(await page.evaluate(() => (window as any).written)).toBe(session.id);
});

test('filtered scrolling stays fixed after copying a visible non-first row', async ({ page, request, context }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const tag = `scroll-copy-${Date.now()}`;
  const sessions = [];
  for (let i = 0; i < 20; i++) sessions.push(await (await request.post(`${api}/sessions`, { data: { name: `${tag} ${i}` } })).json());
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, sessions[0].id);
  await openSessions(page);
  const search = page.getByLabel('搜索会话'), list = page.locator('.session-picker-list');
  await search.fill(tag);
  await expect(list.locator('.session-row')).toHaveCount(20);
  expect(await list.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await list.evaluate(el => { el.scrollTop = el.scrollHeight / 2; });
  const target = list.locator('.session-row').nth(10);
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport();
  const id = await target.locator('.session-row-open').getAttribute('data-session-id');
  const before = await list.evaluate(el => el.scrollTop);
  expect(before).toBeGreaterThan(0);
  await target.hover();
  await target.locator('.session-row-copy').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(id);
  expect(await list.evaluate(el => el.scrollTop)).toBe(before);
  await expect(search).toHaveValue(tag);
});

test('long names stay separate in desktop, 320px split and 360px chat; touch target works', async ({ page, request, context }, info) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  const name = 'Ｗ'.repeat(28);
  const session = await (await request.post(`${api}/sessions`, { data: { name } })).json();
  const neighbor = await (await request.post(`${api}/sessions`, { data: { name: 'Alignment reference' } })).json();
  await open(page, session.id);
  await request.post(`${api}/sessions/${session.id}/messages`, { data: { content: name } });
  await expect.poll(async () => (await (await request.get(`${api}/snapshot`)).json()).busySessionIds.includes(session.id)).toBe(false);
  await request.post(`${api}/sessions/${session.id}/messages`, { data: { content: 'fixture:chat:slow' } });
  await expect(page.getByRole('button', { name: '停止生成', exact: true })).toBeVisible();
  await openSessions(page);
  const checkLayout = async (view: Page, mode: string) => {
    await expect(view.locator('.command-deck')).toBeVisible();
    const r = row(view, session.id), n = r.locator('.session-row-name'), dot = r.locator('.thinking-dot'), time = r.locator('time'), current = r.locator('.session-current');
    const actions = r.locator('.session-row-actions button');
    const neighborRow = row(view, neighbor.id);
    const neighborActions = neighborRow.locator('.session-row-actions button');
    await expect(r).toBeVisible();
    await expect(neighborRow).toBeVisible();
    await view.mouse.move(0, 0);
    await expect(r.locator('.session-row-open')).toHaveAttribute('title', name);
    await expect(actions).toHaveCount(3);
    const hit = mode === 'mobile' ? 36 : 28;
    const boxes = await Promise.all([n, dot, time, current, ...await actions.all()].map(el => el.boundingBox()));
    for (const action of await actions.all()) {
      await expect(action).toHaveCSS('opacity', '1');
      await expect(action).toHaveText('');
      const dimensions = (await action.boundingBox())!;
      expect(dimensions).toMatchObject({ width: hit, height: hit, y: boxes[4]!.y });
      expect(await action.locator('svg').boundingBox()).toMatchObject({ width: 14, height: 14 });
    }
    const neighborBoxes = await Promise.all((await neighborActions.all()).map(el => el.boundingBox()));
    expect(neighborBoxes.map(box => box!.x)).toEqual(boxes.slice(4).map(box => box!.x));
    expect((await neighborRow.locator('time').boundingBox())!.x).toBe(boxes[2]!.x);
    for (const button of await neighborActions.all()) await expect(button).toHaveCSS('opacity', mode === 'mobile' ? '1' : '0');
    if (mode !== 'mobile') {
      await neighborRow.hover();
      for (const button of await neighborActions.all()) await expect(button).toHaveCSS('opacity', '1');
      expect(await Promise.all((await neighborActions.all()).map(el => el.boundingBox()))).toEqual(neighborBoxes);
      await view.mouse.move(0, 0);
      await neighborRow.locator('.session-row-open').focus();
      await view.keyboard.press('Tab');
      await expect(neighborActions.first()).toBeFocused();
      for (const button of await neighborActions.all()) await expect(button).toHaveCSS('opacity', '1');
      await view.getByLabel('搜索会话', { exact: true }).focus();
    }
    await view.screenshot({ path: info.outputPath(`${mode}.png`) });
    await expect(dot).toBeVisible();
    for (let i = 0; i < boxes.length - 1; i++) expect(boxes[i]!.x + boxes[i]!.width).toBeLessThanOrEqual(boxes[i + 1]!.x + 1);
    const metrics = await n.evaluate(el => ({ overflow: el.scrollWidth > el.clientWidth, whiteSpace: getComputedStyle(el).whiteSpace, ellipsis: getComputedStyle(el).textOverflow }));
    expect(metrics.whiteSpace).toBe('nowrap');
    expect(metrics.ellipsis).toBe('ellipsis');
    if (mode !== 'desktop') expect(metrics.overflow).toBe(true);
    expect(await r.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await view.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  };
  await checkLayout(page, 'desktop');
  await page.getByRole('button', { name: '关闭会话列表' }).click();
  await page.getByRole('button', { name: '与任务看板并排' }).click();
  const separator = page.getByRole('separator', { name: '调整左侧 Chat 宽度' });
  await separator.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await openSessions(page);
  expect((await page.locator('.command-deck').boundingBox())!.width).toBeLessThanOrEqual(321);
  await checkLayout(page, 'split');
  // A separate touch-enabled context exercises an actual Playwright tap.
  const touch = await context.browser()!.newContext({ baseURL: page.url(), viewport: { width: 360, height: 760 }, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'], locale: 'zh-CN' });
  try {
    const mobile = await touch.newPage();
    await open(mobile, session.id);
    await openSessions(mobile);
    await checkLayout(mobile, 'mobile');
    const target = copy(mobile, session.id);
    const box = (await target.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(36);
    expect(box.height).toBeGreaterThanOrEqual(36);
    await target.tap();
    expect(await mobile.evaluate(() => navigator.clipboard.readText())).toBe(session.id);
  } finally {
    await touch.close();
    await page.getByRole('button', { name: '返回当前对话' }).click();
    await page.getByRole('button', { name: '停止生成', exact: true }).click();
  }
});

test('English accessible name and announcement', async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const session = await (await request.post(`${api}/sessions`, { data: { name: 'English copy' } })).json();
  await page.addInitScript(() => localStorage.setItem('pidone.language', 'en'));
  await page.addInitScript(id => localStorage.setItem('pidone-ui:P-000000000001', JSON.stringify({ state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })), session.id);
  await page.goto('/projects/P-000000000001');
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Chat' }).click();
  await openSessions(page);
  await expect(copy(page, session.id)).toHaveAccessibleName('Copy session ID for English copy');
  await row(page, session.id).hover();
  await copy(page, session.id).click();
  await expect(page.locator('.session-picker .session-copy-status')).toContainText('Session ID copied');
});
