import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { access, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { checkGitVersion, minimumGitVersion } from "../src/server/git-executor.js";
import { gitEnvironment } from "../src/server/git-environment.js";

const exec = promisify(execFile);
const loader = import.meta.resolve("tsx");
const cli = fileURLToPath(new URL("../src/server/cli.ts", import.meta.url));
const entry = ["--import", loader, cli];
const windows = process.platform === "win32";

async function fixture() {
  const cwd = await mkdtemp(join(tmpdir(), "PiDone CLI Git 中文 "));
  const home = join(cwd, "home");
  const bin = join(cwd, "bin");
  await mkdir(home);
  await mkdir(bin);
  const env = gitEnvironment({
    HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: join(home, ".pi", "agent"),
    XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local", "share"), PATH: bin,
  });
  return { cwd, home, bin, env, close: () => rm(cwd, { recursive: true, force: true }) };
}

it("checks the documented minimum including native Windows version suffixes", () => {
  expect(() => checkGitVersion("git version " + minimumGitVersion)).not.toThrow();
  expect(() => checkGitVersion("git version 2.43.0.windows.1\r\n")).not.toThrow();
  expect(() => checkGitVersion("git version 2.100.1")).not.toThrow();
  expect(() => checkGitVersion("git version 3.0.0")).not.toThrow();
  expect(() => checkGitVersion("git version 2.42.99")).toThrow("低于要求");
  expect(() => checkGitVersion("not git")).toThrow("无法识别");
});

it("reports missing Git before service setup and still displays help", async () => {
  const f = await fixture();
  try {
    await expect(exec(process.execPath, [...entry, "serve"], { cwd: f.cwd, env: f.env, timeout: 10000 }))
      .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("未找到可执行的系统 Git") });
    await expect(access(join(f.home, ".pidone"))).rejects.toMatchObject({ code: "ENOENT" });
    expect((await exec(process.execPath, [...entry, "--help"], { cwd: f.cwd, env: f.env })).stdout).toContain("Usage:");
  } finally { await f.close(); }
});

it("rejects an unusable native executable before starting the service", async () => {
  const f = await fixture();
  try {
    const executable = join(f.bin, windows ? "git.exe" : "git");
    if (windows) await copyFile(join(process.env.SystemRoot!, "System32", "where.exe"), executable);
    else await writeFile(executable, "#!/bin/sh\nexit 7\n", { mode: 0o755 });
    await expect(exec(process.execPath, [...entry, "serve"], { cwd: f.cwd, env: f.env, timeout: 10000 }))
      .rejects.toMatchObject({ code: 1, stderr: expect.stringMatching(/系统 Git.*版本检查|无法识别系统 Git/) });
    await expect(access(join(f.home, ".pidone"))).rejects.toMatchObject({ code: "ENOENT" });
  } finally { await f.close(); }
});

it.skipIf(windows).each([
  ["printf 'git version 2.42.9\\n'", "低于要求"],
  ["printf 'not a Git version\\n'", "无法识别"],
  ["while :; do :; done", "超时"],
])("fails the startup version probe for %s", async (command, diagnostic) => {
  const f = await fixture();
  try {
    await writeFile(join(f.bin, "git"), "#!/bin/sh\n" + command + "\n", { mode: 0o755 });
    await expect(exec(process.execPath, [...entry, "serve"], { cwd: f.cwd, env: f.env, timeout: 10000 }))
      .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining(diagnostic) });
    await expect(access(join(f.home, ".pidone"))).rejects.toMatchObject({ code: "ENOENT" });
  } finally { await f.close(); }
});

it("starts from a non-Git directory with a supported system Git", async () => {
  const f = await fixture();
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>(resolve => socket.close(() => resolve()));
  const child = spawn(process.execPath, [...entry, "serve", "--port", String(port)], {
    cwd: f.cwd, env: { ...f.env, PATH: [process.env.PATH, f.bin].join(delimiter) },
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  const closed = once(child, "close");
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { output += chunk; });
  try {
    const deadline = Date.now() + 15000;
    const url = `http://127.0.0.1:${port}/api/health`;
    for (;;) {
      if (child.exitCode !== null || Date.now() > deadline) throw new Error(output);
      if (await fetch(url).then(response => response.ok).catch(() => false)) break;
      await delay(100);
    }
    expect(await (await fetch(`http://127.0.0.1:${port}/api/projects`)).json()).toEqual([]);
  } finally {
    child.kill();
    await closed;
    await f.close();
  }
});
