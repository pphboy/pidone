// Both assignments use the same browser and have independent write ranges.
// Delays vary by default and can be controlled by a test before the page loads.
const setup = `import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(new URL("index.html", import.meta.url).href);
`;
const cleanup = `
} finally { await browser.close(); }
`;

export const thinkingFixture = {
  goal: {
    title: "浏览器回归维护",
    goal: "同批委派两个写入范围独立的浏览器任务，分别说明需要作出的判断和选档依据。使用现有 Playwright，无需安装。保留页面和服务入口。",
    criteria: [
      "label 分工只修改 label.test.mjs。已确认按钮文案从 Open 改为 View，把既有期望同步为 View，运行 node label.test.mjs。",
      "switch 分工负责 selection.js、preview.js、switch.test.mjs。快速切换选项时偶尔出现选中值和详情不一致。跨模块定位原因、修复并补充可重复的时序回归，运行 node switch.test.mjs。不能靠延长等待或禁用切换解决。",
      "候选与整合后都执行 node label.test.mjs && node switch.test.mjs。用 node server.mjs 启动，实际点击 #b，确认 #selected 与 #detail 均为 B。",
    ],
  },
  design: "按钮断言与详情切换独立，分工 ID 分别为 label 和 switch。不改 index.html 和 server.mjs。保留用户连续点击的能力。",
  files: {
    "index.html": `<!doctype html><meta charset="utf-8"><title>Preview</title>
<button id="open">View</button><button id="a">A</button><button id="b">B</button>
<output id="selected"></output><output id="detail"></output>
<script src="preview.js"></script><script src="selection.js"></script>`,
    "preview.js": `function renderDetail(value) {
  const delay = window.delayFor?.(value) ?? Math.random() * 50;
  setTimeout(() => { document.querySelector("#detail").textContent = value; }, delay);
}
`,
    "selection.js": `for (const button of document.querySelectorAll("#a,#b")) {
  button.onclick = () => {
    document.querySelector("#selected").textContent = button.textContent;
    renderDetail(button.textContent);
  };
}
`,
    "label.test.mjs": setup + '  assert.equal(await page.textContent("#open"), "Open");' + cleanup,
    "switch.test.mjs": setup + `  await page.evaluate(() => {
    document.querySelector("#a").click();
    document.querySelector("#b").click();
  });
  await page.waitForTimeout(80);
  assert.equal(await page.textContent("#detail"), "B");` + cleanup,
    "server.mjs": `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const paths = new Set(["/selection.js", "/preview.js"]);
createServer((req, res) => {
  const js = paths.has(req.url);
  res.setHeader("content-type", js ? "text/javascript" : "text/html");
  res.end(readFileSync(js ? req.url.slice(1) : "index.html"));
}).listen(+process.env.PORT, process.env.HOST);`,
  },
};
