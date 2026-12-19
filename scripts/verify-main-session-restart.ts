// After pnpm build: pnpm exec tsx scripts/verify-main-session-restart.ts [record.json]
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium, expect, type Page } from "@playwright/test";
import { freePort } from "../src/server/preview.js";
import { Store } from "../src/server/store.js";
import type { Message, MessageCenterPage, Snapshot } from "../src/shared/contracts.js";
import type { ProjectSummary } from "../src/shared/projects.js";

const output = process.argv[2];
assert(process.argv.length <= 3, "Usage: verify-main-session-restart.ts [record.json]");
const cli = fileURLToPath(new URL("../dist/server/cli.js", import.meta.url));
await access(cli);
await access(new URL("../dist/web/index.html", import.meta.url));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
// The harness may point TMPDIR into the user's managed data directory.
const root = await mkdtemp(join(process.platform === "win32" ? tmpdir() : "/tmp", "pidone-main-session-restart-"));
const home = join(root, "home"), pi = join(home, ".pi", "agent"), project = join(root, "project");
const hostAgentDirs = [join(homedir(), ".pidone"), join(homedir(), ".pi"), process.env.PI_CODING_AGENT_DIR]
  .filter((path): path is string => !!path);
const hostPath = (process.env.PATH ?? "").split(delimiter).filter(dir => isAbsolute(dir) && !hostAgentDirs.some(agent => {
  const rel = relative(agent, dir);
  return !rel || (!isAbsolute(rel) && rel.split(/[\\/]/)[0] !== "..");
})).join(delimiter);
// Do not inherit provider keys, Pi/PiDone paths, Git overrides or proxy configuration.
const env = {
  PATH: hostPath, HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
  TMPDIR: root, TEMP: root, TMP: root,
  APPDATA: join(home, "roaming"), LOCALAPPDATA: join(home, "local"),
  PI_CODING_AGENT_DIR: pi, PI_CODING_AGENT_SESSION_DIR: join(pi, "sessions"),
  XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"), XDG_DATA_HOME: join(home, ".local", "share"),
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, ".gitconfig"), GIT_TEMPLATE_DIR: join(home, "git-template"),
  OPENSPEC_TELEMETRY: "0", NO_PROXY: "127.0.0.1,localhost",
};
const controller = new AbortController();
const { signal } = controller;
const interrupt = () => controller.abort(new Error("Restart check interrupted"));
// Playwright's driver creates profiles and artifacts before launching Chromium.
const tempKeys = ["TMPDIR", "TEMP", "TMP"] as const;
const previousTemp = tempKeys.map(key => process.env[key]);
for (const key of tempKeys) process.env[key] = root;
for (const event of ["SIGINT", "SIGTERM"] as const) process.once(event, interrupt);
const check = expect.configure({ timeout: 10_000 });

async function request(path: string, body?: object, status = 200) {
  const response = await fetch(base + path, {
    ...(body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  if (response.status !== status)
    assert.equal(response.status, status, `${body ? "POST" : "GET"} ${path}: ${await response.text()}`);
  return response;
}

async function withServer<T>(run: (pid: number) => Promise<T>) {
  const child = spawn(process.execPath, [cli, "serve", "--port", String(port)], {
    cwd: project, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  const closed = once(child, "close");
  void closed.catch(() => {});
  let logs = "";
  let ready = false;
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { logs = (logs + chunk).slice(-8000); });
  try {
    const deadline = Date.now() + 30_000;
    for (;;) {
      signal.throwIfAborted();
      if (!child.pid || child.exitCode !== null || child.signalCode !== null || Date.now() > deadline)
        throw new Error(`Production CLI did not start on ${base}: ${logs}`);
      if (logs.includes(`PiDone: ${base}`) && await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) })
        .then(response => response.ok).catch(() => false)) break;
      await delay(100, undefined, { signal });
    }
    ready = true;
    return await run(child.pid!);
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
    const result = await Promise.race([closed, delay(10_000, null, { ref: false })]);
    if (result === null) {
      child.kill("SIGKILL");
      await closed;
      throw new Error(`Production CLI did not stop gracefully: ${logs}`);
    }
    // Windows does not expose the CLI's SIGTERM handler to ChildProcess.kill().
    if (ready) assert(process.platform === "win32" ? result[0] === 0 || result[1] === "SIGTERM" : result[0] === 0,
      `Production CLI shutdown failed (${result.join(", ")}): ${logs}`);
  }
}

const oldName = "Restart fixture - delete this Main";
const oldBody = "Retired conversation marker M471.";
const oldCompletion = "Retired completion marker C471.";
const keptName = "Restart fixture - keep this Main";
const keptBody = "Surviving conversation marker M829.";
const keptCompletion = "Surviving completion marker C829.";
async function verify() {
  await Promise.all([mkdir(pi, { recursive: true }), mkdir(env.GIT_TEMPLATE_DIR, { recursive: true }), mkdir(project)]);
  const exec = promisify(execFile);
  const git = (...args: string[]) => exec("git", args, { cwd: project, env, timeout: 10_000 });
  await git("init", "--initial-branch=main");
  await mkdir(join(project, "openspec"));
  await writeFile(join(project, "openspec", "config.yaml"), "schema: spec-driven\n");
  await git("add", "openspec/config.yaml");
  await git("-c", "user.name=PiDone Restart Check", "-c", "user.email=fixture@localhost", "commit", "-m", "Seed");

  const { registered, initial } = await withServer(async () => {
    const registered: ProjectSummary = await (await request("/api/projects", { path: project }, 201)).json();
    const api = `/api/projects/${registered.id}`;
    const started: ProjectSummary = await (await request(`${api}/start`, {})).json();
    assert.equal(started.status, "running");
    const initial: Snapshot = await (await request(`${api}/snapshot`)).json();
    assert.deepEqual(initial.sessions.map(session => session.target), ["main"]);
    return { registered, initial: initial.sessions[0]! };
  });
  // The initial CLI has exited. Store alone owns the SQLite connection for this seed.
  const db = join(home, ".pidone", "projects", registered.id, "pidone.sqlite");
  await access(db);
  const store = new Store(db);
  let oldId: string, keptId: string;
  try {
    keptId = store.renameSession(initial.id, keptName).id;
    oldId = store.createSession(oldName).id;
    store.message(keptId, "assistant", keptBody);
    store.message(keptId, "assistant", keptCompletion, { type: "completion" });
    store.message(oldId, "assistant", oldBody);
    store.message(oldId, "assistant", oldCompletion, { type: "completion" });
  } finally { store.close(); }

  const projectPath = `/projects/${registered.id}`;
  const api = `/api${projectPath}`, oldHistory = `${api}/sessions/${oldId}/messages`;
  const start = async () => {
    const active: ProjectSummary = await (await request(`${api}/start`, {})).json();
    assert.equal(active.status, "running");
    assert(active.runtimeId);
    return active.runtimeId;
  };
  const row = (page: Page, id: string) => page.locator(`[data-session-row="${id}"]`);
  const search = (page: Page) => page.getByRole("searchbox", { name: "搜索会话" });
  const selected = (page: Page) => page.locator(".session-trigger");
  const history = (page: Page) => page.locator(".messages:visible");
  const center = (page: Page) => page.locator("#message-center-panel");
  const browser = await chromium.launch({ headless: true, timeout: 15_000, env });
  const closeOnInterrupt = () => { void browser.close().catch(() => {}); };
  signal.addEventListener("abort", closeOnInterrupt, { once: true });
  async function inBrowser<T>(run: (page: Page) => Promise<T>) {
    signal.throwIfAborted();
    const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    context.setDefaultTimeout(10_000);
    context.setDefaultNavigationTimeout(12_000);
    try { return await run(await context.newPage()); }
    finally { await context.close(); }
  }
  try {
    const deleted = await withServer(async pid => {
      const runtimeId = await start();
      return inBrowser(async page => {
        await page.goto(`${base}${projectPath}?chat=${keptId}`);
        await check(history(page).getByText(keptBody, { exact: true })).toBeVisible();
        await search(page).fill(oldName);
        const title = row(page, oldId).locator(".session-row-open");
        await title.click();
        await check(selected(page)).toContainText(oldName);
        await check(history(page).getByText(oldBody, { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "消息", exact: true }).click();
        await check(center(page).getByText(oldCompletion, { exact: true })).toBeVisible();
        await center(page).getByRole("button", { name: "关闭消息" }).click();
        await title.hover();
        await row(page, oldId).locator(".session-delete-button").click();
        await check(row(page, oldId).getByRole("alert")).toContainText("无法恢复");
        const [deleted] = await Promise.all([
          page.waitForResponse(response => response.request().method() === "POST" &&
            new URL(response.url()).pathname === `${api}/sessions/${oldId}/delete`),
          row(page, oldId).getByRole("button", { name: /^确认删除 / }).click(),
        ]);
        assert.deepEqual(deleted.request().postDataJSON(), { confirmed: true });
        if (deleted.status() !== 200) assert.equal(deleted.status(), 200, await deleted.text());
        await check(row(page, oldId)).toHaveCount(0);
        await check(selected(page)).toContainText(keptName);
        await check(history(page).getByText(keptBody, { exact: true })).toBeVisible();
        return { pid, runtimeId, targetHistoryVisible: true, targetCompletionVisible: true, deleteStatus: deleted.status(), selectedSessionId: keptId };
      });
    });

    const restarted = await withServer(async pid => {
      const unloaded: ProjectSummary = await (await request(api)).json();
      assert.equal(unloaded.status, "unloaded");
      const runtimeId = await start();
      assert.notEqual(runtimeId, deleted.runtimeId);
      await inBrowser(async page => {
        const oldLink = `${base}${projectPath}?chat=${oldId}`;
        assert((await page.goto(oldLink))?.ok(), "Workbench did not open from the old link");
        await check(selected(page)).toContainText(keptName);
        await check(history(page).getByText(keptBody, { exact: true })).toBeVisible();
        await check(history(page).getByText(oldBody, { exact: true })).toHaveCount(0);
        await check(row(page, keptId)).toBeVisible();
        await check(row(page, oldId)).toHaveCount(0);
        await search(page).fill(oldName);
        await check(page.getByText(/^没有匹配的会话。/)).toBeVisible();
        await check(row(page, oldId)).toHaveCount(0);
        await page.getByRole("button", { name: "消息", exact: true }).click();
        await check(center(page).getByText(keptCompletion, { exact: true })).toBeVisible();
        await check(center(page).getByText(oldCompletion, { exact: true })).toHaveCount(0);
      });
      const snapshot: Snapshot = await (await request(`${api}/snapshot`)).json();
      assert.deepEqual(snapshot.sessions.map(session => session.id), [keptId]);
      const messages: Message[] = await (await request(`${api}/sessions/${keptId}/messages`)).json();
      assert.deepEqual(messages.map(message => message.content), [keptBody, keptCompletion]);
      const items: MessageCenterPage = await (await request(`${api}/message-center`)).json();
      assert.deepEqual(items.pending, []);
      assert.deepEqual(items.history.map(item => item.sessionId), [keptId]);
      const missing = async (body?: object) => {
        const response = await request(oldHistory, body, 404);
        const { code } = await response.json();
        assert.equal(code, "SESSION_NOT_FOUND");
        return { status: response.status, code };
      };
      return {
        pid, runtimeId, statusBeforeExplicitStart: unloaded.status, oldLinkOpenedSurvivingChat: true,
        selectedSessionId: keptId, oldBodyAbsent: true, oldSessionAbsentFromListAndSearch: true, oldCompletionAbsent: true,
        getOldHistory: await missing(), postOldInput: await missing({ content: "This must not revive the old session." }),
      };
    });
    return { status: "passed", cli: "dist/server/cli.js", port, node: process.version, chromium: browser.version(),
      projectId: registered.id, deletedSessionId: oldId, survivingSessionId: keptId, deleted, restarted };
  } finally {
    signal.removeEventListener("abort", closeOnInterrupt);
    await browser.close();
  }
}

let record: Awaited<ReturnType<typeof verify>>;
try { record = await verify(); }
finally {
  for (const event of ["SIGINT", "SIGTERM"] as const) process.removeListener(event, interrupt);
  for (const [index, key] of tempKeys.entries()) {
    const value = previousTemp[index];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
}
const json = JSON.stringify(record, null, 2) + "\n";
if (output) await writeFile(resolve(output), json);
else process.stdout.write(json);
