// Controlled fixture server: PIDONE_EVOLUTION_PREVIEW=1. Never use against production.
import { chromium } from 'playwright';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
const base = process.env.EVIDENCE_URL ?? 'http://127.0.0.1:4497';
const dir = process.env.EVIDENCE_DIR ?? '/tmp/pidone-evolution-evidence';
await mkdir(dir, { recursive: true });
const prototype = (await readFile('/tmp/pidone-tree-worker.prototype.html', 'utf8')).replace('data-layout=avatar', 'data-layout=log');
const label = process.env.EVIDENCE_LABEL ?? 'fixed';
const browser = await chromium.launch({ headless: true });
const metadata = [];
for (const width of [1280, 360]) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, locale: 'zh-CN', recordVideo: { dir, size: { width, height: 800 } } });
  const page = await context.newPage();
  const response = await page.request.get(`${base}/__test/evolution/preview`);
  if (!response.ok()) throw new Error('Start server with PIDONE_EVOLUTION_PREVIEW=1');
  const fixture = await response.json();
  await page.goto(base + '/projects/P-000000000001');
  await page.getByRole('button', { name: '任务演进', exact: true }).click();
  const card = page.locator(`.tree-task[data-task-id="${fixture.active}"]`);
  await card.waitFor({ state: 'attached' });
  await page.waitForTimeout(800);
  // Produce a live public event on the other real branch, not replayed history.
  const parallel = await page.request.post(`${base}/__test/evolution/${fixture.b}/output`, { data: { text: '并行轨道公开进展' } });
  if (!parallel.ok()) throw new Error(`Parallel output failed: ${parallel.status()}`);
  await page.locator(`.tree-task[data-task-id="${fixture.b}"] .evolution-task-log`).getByText('并行轨道公开进展').waitFor();
  await page.screenshot({ path: `${dir}/${label}-product-${width}.png` });
  if (width === 1280) {
    // Zoom around the canvas center, then pan via scroll so both real branches fit.
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: '缩小' }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${dir}/${label}-overview-${width}.png` });
  }
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${dir}/${label}-before-output-${width}.png` });
  const start = Date.now();
  const sent = await page.request.post(`${base}/__test/evolution/${fixture.active}/output`, { data: { text: `受控公开输出 ${width}` } });
  if (!sent.ok()) throw new Error(`Output failed: ${sent.status()}`);
  await card.locator('.evolution-task-log').getByText(`受控公开输出 ${width}`).waitFor();
  for (let frame = 0; frame < 5; frame++) {
    const path = `${dir}/${label}-output-${width}-frame${frame}.png`;
    const before = Date.now() - start;
    await page.screenshot({ path });
    metadata.push({ width, frame, captureStartedMsAfterRequest: before, captureFinishedMsAfterRequest: Date.now() - start });
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(1000);
  const video = page.video();
  await context.close();
  console.log(`${width} video: ${await video.path()}`);
  const ref = await browser.newPage({ viewport: { width, height: 800 }, locale: 'zh-CN' });
  await ref.setContent(prototype);
  await ref.waitForTimeout(500);
  await ref.screenshot({ path: `${dir}/prototype-${width}.png` });
  await ref.close();
}
await writeFile(`${dir}/${label}-frame-timing.json`, JSON.stringify(metadata, null, 2));
await browser.close();
console.log(dir);
