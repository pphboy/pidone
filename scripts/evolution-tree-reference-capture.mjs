// Independent selected-topology study; not the immutable revision 2 prototype.
import { chromium } from 'playwright';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const dir = process.env.EVIDENCE_DIR || 'openspec/changes/task-5e75fefe2b47/evidence/same-topology';
const base = process.env.EVIDENCE_URL || 'http://127.0.0.1:4497';
const topology = JSON.parse(await readFile('openspec/changes/task-5e75fefe2b47/evidence/selected-topology.json', 'utf8'));
const html = await readFile('scripts/evolution-tree-reference.html', 'utf8');
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const records = [];
try {
  for (const scene of ['history', 'active']) for (const width of [1280, 360]) {
    for (const version of ['reference', 'old', 'new']) {
      const context = await browser.newContext({ viewport: { width, height: 800 }, locale: 'zh-CN', reducedMotion: 'reduce' });
      try {
        const page = await context.newPage();
        await page.goto(`${base}${version==="old"?"/":"/projects/P-000000000001"}?scene=${scene}&build=${version === 'reference' ? 'new' : version}`);
        await page.getByRole('button', { name: '任务演进', exact: true }).click();
        await page.locator('.tree-task').first().waitFor();
        if (version === 'reference') {
          // Draw independently in an isolated document, then replace the entire product
          // diagram, leaving the actual ordinary window, canvas and controls intact.
          const frame = await context.newPage();
          await frame.addInitScript(({ data, scene }) => { window.referenceData = data; window.referenceScene = scene; }, { data: topology[scene], scene });
          await frame.goto('data:text/html,<html></html>');
          await frame.setContent(html);
          await frame.waitForFunction(() => window.referenceReady === true);
          const edges = await frame.locator('[data-edge]').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-edge')).sort());
          const expected = topology[scene].edges.map(e => `${e.from}→${e.to}`).sort();
          if (JSON.stringify(edges) !== JSON.stringify(expected)) throw new Error(`${scene}: DOM edge set differs from selected topology`);
          const svg = await frame.locator('#tree').evaluate(e => e.outerHTML);
          await frame.close();
          await page.locator('.evolution-canvas').evaluate((canvas, svg) => {
            canvas.replaceChildren();
            canvas.insertAdjacentHTML('afterbegin', svg);
            const tree = canvas.querySelector('#tree');
            tree.style.cssText = 'display:block;width:100%;height:100%';
            const style = document.createElement('style');
            style.textContent = innerWidth <= 500
              ? '#tree .card-title{font:17px system-ui,sans-serif;fill:#334859} #tree .card-state{font:15px system-ui,sans-serif;fill:#688575} #tree .label{font:17px system-ui,sans-serif;fill:#566a7b}'
              : '#tree .card-title{font:13px system-ui,sans-serif;fill:#334859} #tree .card-state{font:11px system-ui,sans-serif;fill:#688575} #tree .label{font:13px system-ui,sans-serif;fill:#566a7b}';
            canvas.append(style);
          }, svg);
          await page.locator('.evolution-project-caption').evaluate(e => e.remove());
          await page.locator('.evolution-zoom output').evaluate(e => { e.textContent = '参考'; });
        }
        await page.waitForTimeout(400);
        const info = await page.evaluate(() => ({
          zoom: document.querySelector('.evolution-zoom output, #zoom')?.textContent || [...document.querySelectorAll('button, output')].map(e => e.textContent).find(t => /^\s*\d+%\s*$/.test(t || '')),
          viewBox: document.querySelector('#tree')?.getAttribute('viewBox'),
          canvas: (() => { const r = document.querySelector('.evolution-canvas')?.getBoundingClientRect(); return r && { x:r.x,y:r.y,width:r.width,height:r.height }; })(),
          referenceScale: document.querySelector('#tree')?.getScreenCTM()?.a,
          cards: [...document.querySelectorAll('.tree-task, .card')].map(e => { const r=e.getBoundingClientRect(); return { id:e.getAttribute('data-task') || e.getAttribute('data-task-id'), text:e.textContent?.trim(), x:r.x,y:r.y,width:r.width,height:r.height }; }),
          paths: [...document.querySelectorAll('.evolution-world path, [data-edge]')].map(e => ({from:e.getAttribute('data-from'),to:e.getAttribute('data-to'),d:e.getAttribute('d'),transform:e.getScreenCTM() && ['a','b','c','d','e','f'].map(k=>e.getScreenCTM()[k])}))
        }));
        const name = `${scene}-${width}-${version}`;
        await page.screenshot({ path: `${dir}/${name}.png` });
        records.push({ name, ...info });
      } finally { await context.close(); }
    }
    execFileSync('montage', ['-mode','concatenate','-tile','3x1', ...['reference','old','new'].map(v=>`${dir}/${scene}-${width}-${v}.png`), `${dir}/${scene}-${width}-comparison.png`]);
  }
  await writeFile(`${dir}/metadata.json`, JSON.stringify(records, null, 2));
} finally { await browser.close(); }
console.log(`Selected-topology study: ${dir}`);
