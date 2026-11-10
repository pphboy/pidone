import { it, expect } from "vitest";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Previews } from "../src/server/preview.js";
import { Store } from "../src/server/store.js";
import { taskFixture, tempDir } from "./helpers.js";

it("starts a real application and requires real browser assertions", async () => {
  const root = await tempDir(),
    store = new Store(":memory:");
  const task = store.insertTask(
    taskFixture(store, { worktree: root, status: "running" }),
  );
  const html =
    "<button onclick=\"this.textContent='Clicked'\">Click me</button>";
  await writeFile(
    join(root, "app.cjs"),
    `require('node:http').createServer((q,r)=>{r.setHeader('Content-Type','text/html');r.end(${JSON.stringify(html)})}).listen(process.env.PORT,'127.0.0.1')`,
  );
  const previews = new Previews(store, root),
    signal = new AbortController().signal;
  const started = await previews.start(task, "node app.cjs", "sha", signal);
  expect((await fetch(started.url)).status).toBe(200);
  await expect(
    previews.verify(
      task.id,
      [{ action: "click", selector: "button" }],
      "empty-check",
      signal,
    ),
  ).rejects.toThrow("真实断言");
  await expect(
    previews.verify(
      task.id,
      [
        { action: "click", selector: "button" },
        { action: "text", selector: "button", value: "Clicked" },
      ],
      "actual-check",
      signal,
    ),
  ).resolves.toBeTruthy();
  await previews.stop(task.id);
  expect(previews.get(task.id)?.ready).toBe(false);
  await expect(previews.inspect(task.id, signal)).rejects.toThrow(
    "启动实际成果",
  );
  await previews.close();
  store.close();
});
