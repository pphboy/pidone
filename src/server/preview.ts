import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { AppError, errorText, Store } from "./store.js";
import type { BrowserStep, Task } from "../shared/contracts.js";
import { gitEnvironment } from "./git-environment.js";

interface Preview {
  child: ChildProcess;
  url: string;
  command: string;
  ready: boolean;
  output: string;
  codeSha: string;
  goalRevision: number;
  stopped: boolean;
  closed: Promise<void>;
}
export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((accept, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", accept);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Cannot allocate port");
  await new Promise<void>((accept) => server.close(() => accept()));
  return address.port;
}
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class Previews {
  private entries = new Map<string, Preview>();
  private browsers = new Set<Browser>();
  get hasActivity() {
    return this.browsers.size > 0 || [...this.entries.values()].some(entry =>
      entry.child.pid && entry.child.exitCode === null && entry.child.signalCode === null);
  }
  constructor(
    private store: Store,
    private dataDir: string,
  ) {}
  get(taskId: string) {
    return this.entries.get(taskId);
  }
  async start(
    task: Task,
    command: string,
    codeSha: string,
    signal: AbortSignal,
  ) {
    if (!task.worktree)
      throw new AppError(409, "WORKSPACE_NOT_READY", "工作区未就绪");
    await this.stop(task.id);
    signal.throwIfAborted();
    const port = await freePort(),
      url = `http://127.0.0.1:${port}`;
    const child = spawn(command, {
      cwd: task.worktree,
      shell: true,
      detached: process.platform !== "win32",
      env: gitEnvironment({
        PORT: String(port),
        HOST: "127.0.0.1",
        BROWSER: "none",
      }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let close!: () => void;
    const closed = new Promise<void>((accept) => {
      close = accept;
    });
    const entry: Preview = {
      child,
      url,
      command,
      ready: false,
      output: "",
      codeSha,
      goalRevision: task.goalRevision,
      stopped: false,
      closed,
    };
    this.entries.set(task.id, entry);
    child.stdout?.on("data", (value) => {
      entry.output = (entry.output + value.toString()).slice(-32_000);
    });
    child.stderr?.on("data", (value) => {
      entry.output = (entry.output + value.toString()).slice(-32_000);
    });
    let exitedOnce = false;
    const exited = () => {
      if (exitedOnce) return;
      exitedOnce = true;
      entry.ready = false;
      close();
      this.store.event({
        taskId: task.id,
        kind: "system",
        summary: "成果应用进程已停止",
        data: { output: entry.output },
      });
      const current = this.store.task(task.id);
      if (current.result?.url === url)
        this.store.patchTask(task.id, {
          result: { ...current.result, previewStatus: "stopped" },
        });
    };
    child.once("error", (error) => {
      entry.output += errorText(error);
      exited();
    });
    child.once("close", exited);
    const cancel = () => {
      void this.stop(task.id);
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      for (let attempt = 0; attempt < 150; attempt++) {
        signal.throwIfAborted();
        if (child.exitCode !== null || child.signalCode !== null || !child.pid)
          throw new AppError(
            409,
            "PREVIEW_EXITED",
            `应用启动失败：${entry.output}`,
          );
        try {
          const response = await fetch(url, {
            signal: AbortSignal.timeout(1000),
          });
          if (response.ok) {
            entry.ready = true;
            this.store.event({
              taskId: task.id,
              kind: "system",
              summary: "成果运行入口已就绪",
              data: { url },
            });
            return { url, port, output: entry.output };
          }
        } catch (error) {
          if (signal.aborted) throw error;
        }
        await delay(200);
      }
      throw new AppError(
        409,
        "PREVIEW_NOT_READY",
        `应用未在 PORT=${port} 就绪：${entry.output}`,
      );
    } catch (error) {
      await this.stop(task.id);
      throw error;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  private async page(
    taskId: string,
    signal: AbortSignal,
    action: (page: Page) => Promise<unknown>,
  ) {
    const preview = this.entries.get(taskId);
    if (
      !preview?.ready ||
      preview.child.exitCode !== null ||
      preview.child.signalCode !== null
    )
      throw new AppError(409, "PREVIEW_NOT_RUNNING", "请先启动实际成果应用");
    signal.throwIfAborted();
    const browser = await chromium.launch({ headless: true });
    this.browsers.add(browser);
    const stop = () => {
      void browser.close();
    };
    signal.addEventListener("abort", stop, { once: true });
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.goto(preview.url, {
        waitUntil: "domcontentloaded",
        timeout: 15_000,
      });
      return await action(page);
    } finally {
      signal.removeEventListener("abort", stop);
      this.browsers.delete(browser);
      await browser.close();
    }
  }
  async inspect(taskId: string, signal: AbortSignal) {
    return this.page(taskId, signal, async (page) => ({
      url: page.url(),
      title: await page.title(),
      text: (await page.locator("body").innerText()).slice(0, 12_000),
      controls: await page
        .locator("input,textarea,button,a,[role=button]")
        .evaluateAll((elements) =>
          elements
            .slice(0, 100)
            .map((element) => ({
              tag: element.tagName,
              text: element.textContent?.trim().slice(0, 100),
              id: element.id,
              type: element.getAttribute("type"),
              placeholder: element.getAttribute("placeholder"),
              label: element.getAttribute("aria-label"),
            })),
        ),
    }));
  }
  async verify(
    taskId: string,
    steps: BrowserStep[],
    screenshotId: string,
    signal: AbortSignal,
  ) {
    if (
      !steps.length ||
      !steps.some((s) => ["text", "count", "visible"].includes(s.action))
    )
      throw new AppError(
        400,
        "ASSERTIONS_REQUIRED",
        "浏览器验证必须包含真实断言",
      );
    return this.page(taskId, signal, async (page) => {
      const results: string[] = [];
      for (const step of steps) {
        signal.throwIfAborted();
        const locator = page.locator(step.selector);
        switch (step.action) {
          case "fill":
            if (step.value === undefined) throw new Error("fill 需要 value");
            await locator.fill(step.value);
            break;
          case "click":
            await locator.click();
            break;
          case "check":
            await locator.check();
            break;
          case "uncheck":
            await locator.uncheck();
            break;
          case "visible":
            await locator.waitFor({ state: "visible" });
            break;
          case "text": {
            if (step.value === undefined)
              throw new Error("text 断言需要 value");
            let matched = false;
            for (let i = 0; i < 80; i++) {
              if ((await locator.innerText()).includes(step.value)) {
                matched = true;
                break;
              }
              await delay(100);
            }
            if (!matched) throw new Error(`未找到预期文本：${step.value}`);
            break;
          }
          case "count": {
            if (step.count === undefined)
              throw new Error("count 断言需要 count");
            let matched = false;
            for (let i = 0; i < 80; i++) {
              if ((await locator.count()) === step.count) {
                matched = true;
                break;
              }
              await delay(100);
            }
            if (!matched) throw new Error(`元素数量不符：${step.selector}`);
            break;
          }
        }
        results.push(`${step.action}: ${step.selector} ✓`);
      }
      const folder = join(this.dataDir, "reports", taskId);
      await mkdir(folder, { recursive: true });
      const screenshot = join(folder, `${screenshotId}.png`);
      await page.screenshot({ path: screenshot, fullPage: true });
      return { results, screenshot, url: page.url() };
    });
  }
  async stop(taskId: string) {
    const entry = this.entries.get(taskId);
    if (!entry) return;
    if (entry.stopped) { await entry.closed; return; }
    entry.stopped = true;
    entry.ready = false;
    if (
      entry.child.pid &&
      entry.child.exitCode === null &&
      entry.child.signalCode === null
    ) {
      try {
        if (process.platform === "win32")
          spawn("taskkill", ["/pid", String(entry.child.pid), "/T", "/F"]);
        else process.kill(-entry.child.pid, "SIGTERM");
      } catch {
        /* Already stopped. */
      }
      const kill = setTimeout(() => {
        try {
          if (
            entry.child.pid &&
            entry.child.exitCode === null &&
            process.platform !== "win32"
          )
            process.kill(-entry.child.pid, "SIGKILL");
        } catch {
          /* Already stopped. */
        }
      }, 1500);
      kill.unref();
      await entry.closed;
      clearTimeout(kill);
    }
  }
  // Drop a permanently deleted task's stopped entry; the process is already
  // stopped and the id is never reused.
  forget(taskId: string) {
    this.entries.delete(taskId);
  }
  async close() {
    await Promise.all([...this.entries.keys()].map((id) => this.stop(id)));
    await Promise.all([...this.browsers].map((browser) => browser.close()));
  }
}
