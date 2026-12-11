// Run against an extracted native PiDone package using the host Git.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { access, copyFile, cp, mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { assertPackagedAgent } from "./package-test-agent.mjs";
import packageJson from "../package.json" with { type: "json" };

const exec = promisify(execFile);
const windows = process.platform === "win32";
const source = process.argv[2];
if (!source) throw new Error("Pass the extracted platform package directory");
const base = await mkdtemp(join(tmpdir(), "pidone-package-check-"));
const stage = process.argv[3] === "--in-place" ? resolve(source) : join(base, "PiDone 已移动");
const project = join(base, "中文 project");
const home = join(base, "home");
const fakeBin = join(base, "competing tools");
const cli = join(stage, "dist/server/cli.js");
const openSpecEntry = join(stage, "node_modules/@fission-ai/openspec/bin/openspec.js");

async function assertApp(hostGit) {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  // Start from the project directory, outside the relocated installation.
  const child = spawn(process.execPath, [join(stage, "dist/server/cli.js"), "serve",
    "--port", String(port)],
    { cwd: project, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const closed = once(child, "close");
  let logs = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { logs = (logs + chunk).slice(-8000); });
  const url = "http://127.0.0.1:" + port;
  try {
    const deadline = Date.now() + 30000;
    for (;;) {
      if (child.exitCode !== null || Date.now() > deadline) throw new Error("Packaged server startup: " + logs);
      if (await fetch(url + "/api/health").then(r => r.ok).catch(() => false)) break;
      await delay(100);
    }
    const register = await fetch(url + "/api/projects", { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ path: project }) });
    assert.equal(register.status, 201);
    const registered = await register.json();
    const api = "/api/projects/" + registered.id;
    const started = await fetch(url + api + "/start", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(started.status, 200);
    const response = await fetch(url + api + "/sessions", { method: "POST",
      headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(response.status, 201);
    const session = await response.json();
    const result = await fetch(url + api + "/sessions/" + session.id + "/candidates?kind=file&q=common");
    assert.equal(result.status, 200, logs);
    assert.deepEqual((await result.json()).map(file => file.path), ["common.txt"]);
    const openSpecShim = join(stage, "node_modules/.bin/openspec");
    await assertPackagedAgent(url, api, session.id, hostGit, packageJson.dependencies["@fission-ai/openspec"], openSpecShim, openSpecEntry);
  } finally {
    child.kill();
    await closed;
  }
}

try {
  if (stage !== resolve(source)) await cp(resolve(source), stage, { recursive: true, verbatimSymlinks: true });
  assert.match(stage, /\p{Script=Han}/u, "extract to a path containing Chinese characters");
  assert.match(stage, / /, "extract to a path containing spaces");
  const entries = await readdir(stage);
  assert.deepEqual(entries.sort(), ["README.md", "dist", "node_modules", "package.json"].sort());
  await access(openSpecEntry);
  for (const dir of [project, home, fakeBin]) await mkdir(dir);
  await writeFile(join(home, ".gitconfig"), "[user]\n name = Package Test\n email = fixture@localhost\n[core]\n autocrlf = false\n");
  // Isolate user config and data without masking or modifying host Git.
  for (const key of Object.keys(process.env)) {
    if (/^(GIT_|GCM_|SSH_|.*_PROXY$|ALL_PROXY$)/i.test(key)) delete process.env[key];
  }
  Object.assign(process.env, { HOME: home, USERPROFILE: home, OPENSPEC_TELEMETRY: "0",
    PI_CODING_AGENT_DIR: join(home, ".pi/agent"), XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"), XDG_DATA_HOME: join(home, ".local/share"), NO_PROXY: "127.0.0.1,localhost" });
  if (windows) Object.assign(process.env, { LOCALAPPDATA: join(home, "local"), APPDATA: join(home, "roaming") });
  const git = async (...args) => (await exec("git", args, { cwd: project, windowsHide: true, timeout: 30000 })).stdout.trim();
  const hostGit = { version: await git("--version"), execPath: await git("--exec-path") };
  console.log(hostGit.version);
  await git("init", "--initial-branch=main");
  await writeFile(join(project, "common.txt"), "base\n");
  await mkdir(join(project, "openspec"));
  await writeFile(join(project, "openspec/config.yaml"), "schema: spec-driven\n");
  await git("add", "common.txt", "openspec/config.yaml");
  await git("-c", "commit.gpgSign=false", "commit", "-m", "seed");
  // The bundled CLI must use the Server Node even with competing PATH commands.
  await writeFile(join(fakeBin, "openspec"), "#!/bin/sh\nexit 94\n", { mode: 0o755 });
  if (windows) {
    await writeFile(join(fakeBin, "openspec.cmd"), "@exit /b 94\r\n");
    await copyFile(join(process.env.SystemRoot, "System32", "where.exe"), join(fakeBin, "node.exe"));
  } else {
    await writeFile(join(fakeBin, "node"), "#!/bin/sh\nprintf 'competing Node\\n'\nexit 91\n", { mode: 0o755 });
  }
  process.env.PATH = [fakeBin, process.env.PATH].join(delimiter);
  const missingGitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"));
  missingGitEnv.PATH = fakeBin;
  await assert.rejects(exec(process.execPath, [cli, "serve"], { cwd: project, env: missingGitEnv, timeout: 10000 }),
    error => error.code === 1 && /未找到可执行的系统 Git/.test(error.stderr));
  await assert.rejects(access(join(home, ".pidone")), { code: "ENOENT" });
  console.log("PASS packaged CLI rejects an unavailable system Git before service setup");
  await assertApp(hostGit);
  console.log("PASS relocated package, system Git, HTTP and bundled OpenSpec SDK workflow");

  // Only the disposable package fixture is modified, never host Git.
  const backup = openSpecEntry + ".package-test";
  await rename(openSpecEntry, backup);
  try {
    await assert.rejects(exec(process.execPath, [cli, "--help"], { cwd: project }),
      /PiDone 内置 OpenSpec CLI 无法执行/);
  } finally { await rename(backup, openSpecEntry); }
  console.log("PASS missing packaged OpenSpec entry diagnostic");
} finally {
  await rm(base, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
}
