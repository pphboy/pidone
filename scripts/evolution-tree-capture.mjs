// Cold-open screenshots, controlled fixtures; no interaction except entering the existing evolution window.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
const out = process.env.EVIDENCE_DIR || '.tmp-evidence/captures';
const base = process.env.EVIDENCE_URL || 'http://127.0.0.1:4497';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const metadata = [];
for (const scene of ['history', 'active']) for (const width of [1280, 360]) for (const version of ['prototype', 'old', 'new']) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, locale: 'zh-CN', reducedMotion: 'reduce' });
  const page = await context.newPage();
  if (version === 'prototype') {
    await page.addInitScript(s => { window.piPreview = { view: { scene: s }, setView() {} }; }, scene);
    await page.goto('file:///tmp/PiDone-tree-revision2.html');
  } else {
    await page.goto(`${base}${version==="old"?"/":"/projects/P-000000000001"}?scene=${scene}&build=${version}`);
    await page.getByRole('button', { name: '任务演进', exact: true }).click();
    await page.locator('.tree-task').first().waitFor();
  }
  await page.waitForTimeout(400);
  const info = await page.evaluate(() => ({
    zoom: document.querySelector('.evolution-zoom output, #zoom')?.textContent || [...document.querySelectorAll('button, output')].map(e => e.textContent).find(t => /^\s*\d+%\s*$/.test(t || '')),
    cards: [...document.querySelectorAll('.tree-task, .card')].map(e => { const r = e.getBoundingClientRect(); return { text: e.textContent?.trim(), x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; }),
    paths: [...document.querySelectorAll('.evolution-world path, .paths path')].map(e => ({ from: e.getAttribute('data-from'), to: e.getAttribute('data-to'), d: e.getAttribute('d'), transform: e.getScreenCTM() && ['a', 'b', 'c', 'd', 'e', 'f'].map(k => e.getScreenCTM()[k]) })),
  }));
  const name = `${scene}-${width}-${version}`;
  await page.screenshot({ path: `${out}/${name}.png` });
  metadata.push({ name, ...info });
  await context.close();
}
await writeFile(`${out}/metadata.json`, JSON.stringify(metadata, null, 2));
await browser.close();
console.log(`Screenshots: ${out}`);
