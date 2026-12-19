import { test, expect, type Page } from '@playwright/test';

const project = '/projects/P-000000000001';
const api = `/api${project}`;
const row = (page: Page, id: string) => page.locator(`[data-session-row="${id}"]`);
const open = (page: Page, id: string) => row(page, id).locator('.session-row-open');
const time = (page: Page, id: string) => row(page, id).locator('.session-row-time');
const expanded = (page: Page) => page.locator('[data-expanded="true"]');

test('mixed input has one owner and the time stays safe when crossing rows', async ({ browser, request, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 1280, height: 630 }, locale: 'zh-CN' });
  const page = await context.newPage();
  try {
    const sessions = [];
    for (let i = 0; i < 16; i++) sessions.push(await (await request.post(`${api}/sessions`, { data: { name: `V5 mixed input ${i}` } })).json());
    await page.goto(`${project}?chat=${sessions.at(-1).id}`);
    const picker = page.locator('.session-picker');
    const search = page.getByLabel('搜索会话');
    await search.fill('V5 mixed input');
    const rows = picker.locator('[data-session-row]');
    const first = (await rows.nth(0).getAttribute('data-session-row'))!;
    const second = (await rows.nth(1).getAttribute('data-session-row'))!;
    const third = (await rows.nth(2).getAttribute('data-session-row'))!;
    const initialChat = await page.locator('.session-trigger').textContent();
    const owner = (id: string) => expect(expanded(page)).toHaveAttribute('data-session-row', id);
    await expect(expanded(page)).toHaveCount(0);
    await open(page, first).hover();
    await owner(first);
    const firstCopy = row(page, first).locator('.session-row-copy');
    await firstCopy.hover();
    await expect(page.locator('.session-details-tip')).toHaveText('复制会话 ID');
    expect((await page.locator('.session-details-tip').boundingBox())!.x).toBeGreaterThanOrEqual(6);
    // Move directly to the next timestamp with the mouse. The click must not
    // land on the trash icon that will subsequently occupy this point.
    const box = (await time(page, second).boundingBox())!;
    await page.mouse.click(box.x + box.width - 5, box.y + box.height / 2);
    await owner(second);
    await expect(picker.getByText('删除会话？无法恢复。')).toHaveCount(0);
    await expect(page.locator('.session-trigger')).toHaveText(initialChat!);
    await time(page, third).tap();
    await owner(third);
    await picker.locator('h2').tap();
    await expect(expanded(page)).toHaveCount(0);
    await time(page, third).tap();
    const cdp = await context.newCDPSession(page);
    const list = picker.locator('.session-picker-list');
    const listBox = (await list.boundingBox())!;
    const swipeX = listBox.x + 60, swipeY = listBox.y + 170;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: swipeX, y: swipeY }] });
    for (let delta = 20; delta <= 120; delta += 20) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: swipeX, y: swipeY - delta }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await expect(expanded(page)).toHaveCount(0);
    await list.evaluate(el => { el.scrollTop = 0; });
    await expect(open(page, first)).toBeInViewport();

    await open(page, first).hover();
    await search.press('Tab'); // from search to clear
    await page.keyboard.press('Tab'); // to list
    await page.keyboard.press('Tab'); // to first title
    await expect(open(page, first)).toBeFocused();
    await owner(first);
    await expect(page.locator('.session-details-tip')).toContainText(await open(page, first).getAttribute('title') ?? '');
    for (const selector of ['.session-row-copy', '.session-row-rename', '.session-row-suggest', '.session-delete-button']) {
      await page.keyboard.press('Tab');
      const action = row(page, first).locator(selector);
      await expect(action).toBeFocused();
      await expect(action).toHaveCSS('outline-style', 'solid');
      await owner(first);
    }
    await page.keyboard.press('Tab');
    await expect(open(page, second)).toBeFocused();
    await owner(second);
    await page.keyboard.press('Shift+Tab');
    await expect(row(page, first).locator('.session-delete-button')).toBeFocused();
    await owner(first);
    await page.mouse.move(1, 1);
    await owner(first); // keyboard focus, not a CSS hover on the first row
    await open(page, second).hover();
    await owner(second);
    await expect(open(page, first)).toBeFocused(); // no focus on a hidden icon or body
    await page.mouse.move(1, 1);
    await owner(first); // actual keyboard focus is restored after hover leaves
    await time(page, second).tap();
    await owner(second);

    // A true touch input, held on a title, shows the time without opening it.
    const title = open(page, third);
    const titleBox = (await title.boundingBox())!;
    const x = titleBox.x + 50, y = titleBox.y + titleBox.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await expect(page.locator('.session-details-tip')).toHaveText(await title.getAttribute('title') ?? '');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('.session-trigger')).toHaveText(initialChat!);
    // The idle title extends underneath where the icons would otherwise be.
    const collapsed = (await title.boundingBox())!;
    await page.touchscreen.tap(collapsed.x + collapsed.width - 6, collapsed.y + collapsed.height / 2);
    await expect(title).toHaveAttribute('aria-current', 'true');
    await expect(expanded(page)).toHaveCount(0);
  } finally { await context.close(); }
});
