import { test, expect } from "@playwright/test";

test("500 public events: warm task and team visibility", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const setup = await (await request.post("/__test/live/large")).json();
  try {
    const view = await (await request.get(`/api/projects/P-000000000001/tasks/${setup.task.id}`)).json();
    expect(view.events).toHaveLength(500);
    await page.goto("/projects/P-000000000001");
    const card = page.locator(`.task-card[data-task-id="${setup.task.id}"]`);
    await expect(card.getByTestId("card-log")).toHaveAttribute("data-preview-key", `seq-${setup.expected.latestSeq}`);
    const samples: { task: number; team: number }[] = [];
    for (let i = 0; i < 5; i++) {
      const measure = async (selector: string, target: "task" | "team") => {
        await page.evaluate(({ selector, target, seq }) => {
          const scope = window as any;
          scope.__sample = new Promise<number>((resolve, reject) => {
            const button = document.querySelector<HTMLElement>(selector);
            if (!button) return reject(new Error(`missing ${selector}`));
            button.addEventListener("click", () => {
              const start = performance.now();
              const visible = (el: Element | null) => {
                if (!el || !(el as HTMLElement).checkVisibility()) return false;
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0;
              };
              const tick = () => {
                const d = document.querySelector('[role="dialog"]');
                const header = d?.querySelector('.drawer-heading h2') ?? null;
                const close = d?.querySelector<HTMLButtonElement>('.sheet-close') ?? null;
                const content = target === "task" ? d?.querySelector('#task-detail-panel-task') : d?.querySelector(`.log-entry[data-seq="${seq}"]`);
                if (visible(header) && visible(close) && !close?.disabled && visible(content ?? null)) {
                  requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - start)));
                } else if (performance.now() - start > 5000) reject(new Error(`${target} visibility timed out`));
                else requestAnimationFrame(tick);
              };
              requestAnimationFrame(tick);
            }, { capture: true, once: true });
          });
        }, { selector, target, seq: setup.expected.latestSeq });
        await page.locator(selector).click();
        return page.evaluate(() => (window as any).__sample as Promise<number>);
      };
      const task = await measure(`.task-card[data-task-id="${setup.task.id}"]`, "task");
      const team = await measure('#task-detail-tab-team', "team");
      samples.push({ task, team });
      await page.getByRole('button', { name: '关闭详情', exact: true }).click();
    }
    const median = (key: "task" | "team") => samples.map(s => s[key]).sort((a, b) => a - b)[2];
    const report = { viewport: '1440x1000', cpu: 'normal', warmCache: true, count: view.events.length, samples, taskMedian: median('task'), teamMedian: median('team') };
    console.log(`task-detail-benchmark ${JSON.stringify(report)}`);
    await info.attach('task-detail-benchmark.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
    expect(report.teamMedian).toBeLessThanOrEqual(100);
  } finally { await request.post('/__test/live/large/cleanup'); }
});
