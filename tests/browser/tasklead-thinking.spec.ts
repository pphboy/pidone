import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
async function managed(request: APIRequestContext) {
  await request.post("/__test/models/reset", { data: {} });
  await request.post("/__test/models/managed-thinking", { data: { enabled: true } });
  const fixture = await (await request.get("/__test/models/fixture")).json();
  const settings = await (await request.get("/api/projects/P-000000000001/model-settings")).json();
  expect((await request.post("/api/projects/P-000000000001/models", { data: { ...fixture, protocol: "openai", baseUrl: fixture.baseUrl + "/v1", modelId: "unknown-openai", expectedRevision: settings.revision } })).ok()).toBe(true);
}
async function open(page: Page, language: "zh" | "en" = "zh") {
  if (language === "en") await page.addInitScript(() => localStorage.setItem("pidone.language", "en"));
  await page.goto("/projects/P-000000000001");
  await page.getByRole("button", { name: language === "zh" ? "设置" : "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: language === "zh" ? "设置" : "Settings", exact: true });
  await dialog.getByRole("tab", { name: "Agent", exact: true }).click();
  return dialog;
}
test.afterEach(async ({ request }) => {
  await request.put('/api/projects/P-000000000001/tasklead/settings', { data: { thinkingLevel: 'high' } });
  await request.post("/__test/models/managed-thinking", { data: { enabled: false } });
  await request.post("/__test/models/reset", { data: {} });
});
for (const width of [1280, 360]) for (const language of ["zh", "en"] as const) {
  test(`TaskLead seven levels and keyboard at ${width}px ${language}`, async ({ page, request }, info) => {
    await managed(request);
    await page.setViewportSize({ width, height: 720 });
    const dialog = await open(page, language);
    const role = dialog.locator(".ar-team-role").filter({ has: page.getByRole("heading", { name: "TaskLead", exact: true }) });
    const setting = role.locator('[data-role="tasklead-thinking-setting"]');
    const trigger = setting.locator('[data-action="open-thinking"]');
    await expect(trigger).toBeEnabled();
    expect(await role.locator('.ar-group-heading, .ar-agent-instructions, [data-role="tasklead-thinking-setting"]').evaluateAll(els => els.map(el => el.className))).toEqual(["ar-group-heading", "ar-agent-instructions", "ar-thinking"]);
    await trigger.focus(); await page.keyboard.press("Enter");
    const menu = page.locator('[data-role="thinking-menu"]');
    await expect(menu.locator('[data-level]')).toHaveCount(7);
    expect(await menu.locator('[data-level]').evaluateAll(els => els.map(el => el.getAttribute('data-level')))).toEqual(levels);
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape"); await expect(trigger).toBeFocused();
    await trigger.focus(); await page.keyboard.press('Enter');
    await menu.locator('[data-level="max"]').focus(); await page.keyboard.press('Enter');
    await expect.poll(async () => (await (await request.get('/api/projects/P-000000000001/tasklead/settings')).json()).thinkingLevel).toBe('max');
    await expect(trigger).toContainText(language === 'zh' ? '最高' : 'Maximum');
    await page.screenshot({ path: info.outputPath(`setting-${width}-${language}.png`) });
    await page.reload();
    await page.getByRole('button', { name: language === 'zh' ? '设置' : 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Agent', exact: true }).click();
    await expect(page.locator('[data-action="open-thinking"]')).toContainText(language === 'zh' ? '最高' : 'Maximum');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    // Restore default for the shared fixture.
    expect((await request.put('/api/projects/P-000000000001/tasklead/settings', { data: { thinkingLevel: 'high' } })).ok()).toBe(true);
  });
}
test('Task Chat shows the adopted activity level without a selector or thinking command', async ({ page, request }) => {
  await managed(request);
  expect((await request.put('/api/projects/P-000000000001/tasklead/settings', { data: { thinkingLevel: 'high' } })).ok()).toBe(true);
  const { session } = await (await request.post('/__test/chat/task', { data: { status: 'paused' } })).json();
  await request.post('/__test/activity/enable', { data: { sessionId: session.id } });
  await page.addInitScript((id) => localStorage.setItem('pidone-ui:P-000000000001', JSON.stringify({ state: { sessionId: id, expanded: true, height: 520, drafts: {}, offset: { x: 0, y: 0 } }, version: 0 })), session.id);
  await page.goto('/projects/P-000000000001');
  await page.getByRole('navigation', { name: '工作区导航' }).getByRole('button', { name: 'Chat' }).click();
  await expect(page.getByRole('button', { name: /Main 思考强度/ })).toHaveCount(0);
  const input = page.getByRole('textbox', { name: '输入消息' });
  await input.fill('/thinking');
  await expect(page.getByText('调整 Main 的思考强度')).toHaveCount(0);
  await input.fill(`fixture:activity:${session.id}`);
  await page.getByRole('button', { name: '发送消息', exact: true }).click();
  await expect.poll(async () => (await (await request.get(`/__test/activity/${session.id}`)).json()).ready).toBe(true);
  const activity = page.locator('.reply-activity[data-status="running"]');
  await expect(activity.locator('.reply-activity-level')).toHaveText('Thinking: high');
  const dialog = await open(page);
  const trigger = dialog.locator('[data-role="tasklead-thinking-setting"] [data-action="open-thinking"]');
  await trigger.click(); await page.locator('[data-level="max"]').click();
  await expect.poll(async () => (await (await request.get('/api/projects/P-000000000001/tasklead/settings')).json()).thinkingLevel).toBe('max');
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', { name: '工作区导航' }).getByRole('button', { name: 'Chat' }).click();
  await expect(activity.locator('.reply-activity-level')).toHaveText('Thinking: high');
  await request.post(`/__test/activity/${session.id}`, { data: { kind: 'completed' } });
  await expect(page.locator('.reply-activity[data-status="completed"] .reply-activity-level')).toHaveText('Thinking: high');
  await input.fill(`fixture:activity:${session.id}`);
  await page.getByRole('button', { name: '发送消息', exact: true }).click();
  await expect.poll(async () => (await (await request.get(`/__test/activity/${session.id}`)).json()).ready).toBe(true);
  await expect(page.locator('.reply-activity[data-status="running"] .reply-activity-level')).toHaveText('Thinking: max');
  await expect(page.locator('.reply-activity[data-status="completed"] .reply-activity-level')).toHaveText('Thinking: high');
  await request.post(`/__test/activity/${session.id}`, { data: { kind: 'completed' } });
  expect((await request.put('/api/projects/P-000000000001/tasklead/settings', { data: { thinkingLevel: 'high' } })).ok()).toBe(true);
});

test('failed save and model availability keep resources usable and confirmed preference', async ({ page, request }) => {
  await managed(request);
  const dialog = await open(page);
  const setting = dialog.locator('[data-role="tasklead-thinking-setting"]');
  const trigger = setting.locator('[data-action="open-thinking"]');
  await expect(trigger).toContainText('高');
  await page.route('**/api/projects/P-000000000001/tasklead/settings', async route => {
    if (route.request().method() === 'PUT') await route.fulfill({ status: 500, json: { message: 'save diagnostic' } });
    else await route.continue();
  });
  await trigger.click(); await page.locator('[data-level="max"]').click();
  await expect(setting.getByRole('alert')).toContainText('save diagnostic');
  await expect(trigger).toContainText('高');
  expect((await (await request.get('/api/projects/P-000000000001/tasklead/settings')).json()).thinkingLevel).toBe('high');
  await page.unroute('**/api/projects/P-000000000001/tasklead/settings');
  await page.route('**/api/projects/P-000000000001/tasklead/settings', route => route.fulfill({ json: { thinkingLevel: 'max', effectiveThinkingLevel: 'high', availableThinkingLevels: ['off', 'high'], model: {}, reason: null } }));
  await page.reload(); await page.getByRole('button', { name: '设置', exact: true }).click(); await page.getByRole('tab', { name: 'Agent', exact: true }).click();
  await expect(setting.getByRole('status')).toContainText('已保存的偏好不变');
  await trigger.click(); await expect(page.locator('[data-role="thinking-menu"] [data-level]')).toHaveCount(2); await page.keyboard.press('Escape');
  await page.unroute('**/api/projects/P-000000000001/tasklead/settings');
  await page.route('**/api/projects/P-000000000001/tasklead/settings', route => route.fulfill({ json: { thinkingLevel: 'max', effectiveThinkingLevel: null, availableThinkingLevels: [], model: null, reason: 'unavailable' } }));
  await page.reload(); await page.getByRole('button', { name: '设置', exact: true }).click(); await page.getByRole('tab', { name: 'Agent', exact: true }).click();
  await expect(trigger).toBeDisabled(); await expect(setting.getByRole('status')).toContainText('保留');
  await dialog.getByRole('button', { name: '为 TaskLead 选择 Skills' }).click();
  await expect(page.getByRole('dialog', { name: /TaskLead · Skills/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: '编辑 TaskLead 角色指令' }).click();
  await expect(page.getByRole('dialog', { name: /TaskLead · 角色指令/ })).toBeVisible();
});
