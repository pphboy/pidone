// Verify a disposable native package or a clean npm install using host Git.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { access, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { findPackageJSON } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import crossSpawn from "cross-spawn";
import { assertPackagedAgent } from "./package-test-agent.mjs";
import packageJson from "../package.json" with { type: "json" };

const exec = promisify(execFile);
const windows = process.platform === "win32";
const source = process.argv[2];
const npmMode = process.argv[3] === "--npm";
if (!source) throw new Error("Pass an extracted platform package directory or a .tgz with --npm");
const input = resolve(source);
const base = await mkdtemp(join(npmMode && windows ? process.env.RUNNER_TEMP ?? tmpdir() : tmpdir(), "pidone-package-check-"));
let stage = process.argv[3] === "--in-place" ? input : join(base, "PiDone 已移动");
const project = join(base, "中文 project");
const home = join(base, "home");
const fakeBin = join(base, "competing tools");
let cli, openSpecEntry, openSpecShim;

async function reservePort(port = 0) {
  const socket = createServer();
  socket.listen(port, "127.0.0.1");
  await once(socket, "listening");
  const selected = socket.address().port;
  await new Promise(done => socket.close(done));
  return selected;
}

async function stopNpmTree(child) {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (windows) {
    await exec(join(process.env.SystemRoot, "System32", "taskkill.exe"), ["/pid", String(child.pid), "/T", "/F"],
      { windowsHide: true, timeout: 10000 });
  } else {
    process.kill(-child.pid, "SIGTERM");
  }
}

async function withServer(port, child, inspect, stop = () => child.kill(), startupMs = 30000) {
  const closed = once(child, "close");
  void closed.catch(() => {});
  let logs = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { logs = (logs + chunk).slice(-8000); });
  const url = "http://127.0.0.1:" + port;
  try {
    const deadline = Date.now() + startupMs;
    for (;;) {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null || Date.now() > deadline) {
        throw new Error("Packaged server startup: " + logs);
      }
      if (logs.includes(`PiDone: ${url}`) &&
          await fetch(url + "/api/health", { signal: AbortSignal.timeout(2000) }).then(r => r.ok).catch(() => false)) break;
      await delay(100);
    }
    return await inspect(url, () => logs);
  } finally {
    await stop();
    await closed;
    await assert.rejects(fetch(url + "/api/health", { signal: AbortSignal.timeout(2000) }));
  }
}

async function registerProject(url) {
  const register = await fetch(url + "/api/projects", { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ path: project }) });
  assert.equal(register.status, 201, await register.clone().text());
  return register.json();
}

async function assertApp(hostGit, existingProject) {
  const port = await reservePort();
  const child = spawn(process.execPath, [cli, "serve", "--port", String(port)],
    { cwd: project, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  await withServer(port, child, async (url, logs) => {
    const registered = existingProject ?? await registerProject(url);
    const api = "/api/projects/" + registered.id;
    const started = await fetch(url + api + "/start", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(started.status, 200, await started.clone().text());
    const response = await fetch(url + api + "/sessions", { method: "POST",
      headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(response.status, 201);
    const session = await response.json();
    // Keep automatic title requests out of the scripted Agent tool conversation.
    const named = await fetch(url + api + "/sessions/" + session.id + "/name", { method: "PUT",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Package verification" }) });
    assert.equal(named.status, 200, await named.clone().text());
    const result = await fetch(url + api + "/sessions/" + session.id + "/candidates?kind=file&q=common");
    assert.equal(result.status, 200, logs());
    assert.deepEqual((await result.json()).map(file => file.path), ["common.txt"]);
    await assertPackagedAgent(url, api, session.id, hostGit, packageJson.dependencies["@fission-ai/openspec"], openSpecShim, openSpecEntry);
  });
}

function npmExec(cache, args) {
  return crossSpawn("npm", ["--registry=https://registry.npmjs.org/", "--cache", cache,
    "--userconfig", join(home, ".npmrc"), "--globalconfig", join(home, "global.npmrc"),
    "--no-audit", "--no-fund", "--foreground-scripts",
    "exec", "--yes", `--package=${input}`, "--", "pidone", ...args],
  { cwd: base, detached: !windows, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
}

async function installedNpmPackage(cache) {
  const execCache = join(cache, "_npx");
  const found = [];
  for (const key of await readdir(execCache)) {
    const candidate = join(execCache, key, "node_modules", "@pphboy", "pidone");
    if (await access(join(candidate, "package.json")).then(() => true, () => false)) found.push(candidate);
  }
  assert.equal(found.length, 1, "Expected one PiDone installation in the clean npm cache");
  return found[0];
}

async function assertPackageLicense() {
  const installed = JSON.parse(await readFile(join(stage, "package.json"), "utf8"));
  assert.equal(installed.license, packageJson.license);
  const expected = await readFile(new URL("../LICENSE", import.meta.url), "utf8");
  const actual = await readFile(join(stage, "LICENSE"), "utf8");
  assert(actual.replaceAll("\r\n", "\n") === expected.replaceAll("\r\n", "\n"),
    "Packaged LICENSE must match the repository license");
  return installed;
}

async function checkNpmDependencies() {
  const installed = await assertPackageLicense();
  assert.equal(installed.name, "@pphboy/pidone");
  assert.equal(installed.version, packageJson.version);
  assert.deepEqual(installed.os, ["linux", "win32", "darwin"]);
  assert.deepEqual(installed.cpu, ["x64", "arm64"]);
  assert.deepEqual(installed.bin, { pidone: "dist/server/npm-cli.mjs" });
  cli = join(stage, installed.bin.pidone);
  const resolveManifest = (name, from) => {
    const manifest = findPackageJSON(name, pathToFileURL(from));
    assert(manifest, `Cannot resolve ${name} from ${from}`);
    return manifest;
  };
  const sdk = Object.fromEntries(Object.entries(installed.dependencies).filter(([name]) => name.startsWith("@earendil-works/")));
  for (const [name, version] of Object.entries(packageJson.pnpm.overrides)) assert.equal(sdk[name], version, name);
  assert.equal(sdk["@earendil-works/pi-coding-agent"], packageJson.dependencies["@earendil-works/pi-coding-agent"]);
  const expected = { ...sdk,
    "@fission-ai/openspec": installed.dependencies["@fission-ai/openspec"],
    "better-sqlite3": installed.dependencies["better-sqlite3"], playwright: installed.dependencies.playwright };
  const actual = {};
  for (const [name, version] of Object.entries(expected)) {
    const manifest = resolveManifest(name, cli);
    const dependency = JSON.parse(await readFile(manifest, "utf8"));
    assert.equal(dependency.version, version, name);
    actual[name] = dependency.version;
    for (const target of Object.keys(dependency.dependencies ?? {})) {
      if (!sdk[target]) continue;
      const nested = JSON.parse(await readFile(resolveManifest(target, manifest), "utf8"));
      assert.equal(nested.version, sdk[target], `${name} resolves ${target}`);
    }
  }
  const manifest = resolveManifest("@fission-ai/openspec", cli);
  const openSpec = JSON.parse(await readFile(manifest, "utf8"));
  openSpecEntry = join(dirname(manifest), openSpec.bin.openspec);
  openSpecShim = join(dirname(dirname(dirname(manifest))), ".bin", "openspec");
  assert(!openSpecEntry.startsWith(join(stage, "node_modules")), "Exercise npm's hoisted OpenSpec layout");
  await exec(process.execPath, ["-e", "require('better-sqlite3')(':memory:').close()"], { cwd: stage });
  console.log("PASS npm run-time dependencies", actual);
}

async function assertNpmInstall() {
  const cache = join(base, "npm 缓存 one");
  const port = await reservePort(14310);
  const first = npmExec(cache, []);
  const registered = await withServer(port, first, async url => {
    const html = await (await fetch(url)).text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"\s]+)"/g)].map(match => match[1]);
    assert(assets.some(asset => asset.endsWith(".js")) && assets.some(asset => asset.endsWith(".css")));
    for (const asset of assets) assert.equal((await fetch(url + asset)).status, 200, asset);
    return registerProject(url);
  }, () => stopNpmTree(first), 300000);
  stage = await installedNpmPackage(cache);
  await checkNpmDependencies();
  const help = npmExec(cache, ["--help"]);
  let output = "";
  for (const stream of [help.stdout, help.stderr]) stream.on("data", chunk => { output += chunk; });
  assert.equal((await once(help, "close"))[0], 0, output);
  assert.match(output, /Usage: pidone/);

  const alternate = await reservePort();
  const secondCache = join(base, "npm 缓存 two");
  await mkdir(secondCache);
  // Keep a separate installation while reusing the downloaded registry files.
  await cp(join(cache, "_cacache"), join(secondCache, "_cacache"), { recursive: true });
  const second = npmExec(secondCache, ["serve", "--port", String(alternate)]);
  await withServer(alternate, second, async url => {
    const response = await fetch(url + "/api/projects");
    assert.equal(response.status, 200);
    assert((await response.json()).some(item => item.id === registered.id), "The second npm installation must see the registered project");
  }, () => stopNpmTree(second), 300000);
  console.log("PASS npm CLI, web assets and data persistence across npm caches");
  return registered;
}

try {
  if (npmMode) {
    console.log({ target: `${process.platform}-${process.arch}`, node: process.version,
      sha256: createHash("sha256").update(await readFile(input)).digest("hex") });
  } else {
    if (stage !== input) await cp(input, stage, { recursive: true, verbatimSymlinks: true });
    assert.match(stage, /\p{Script=Han}/u, "extract to a path containing Chinese characters");
    assert.match(stage, / /, "extract to a path containing spaces");
    assert.deepEqual((await readdir(stage)).sort(), ["LICENSE", "README.md", "dist", "node_modules", "package.json"].sort());
    await assertPackageLicense();
    cli = join(stage, "dist/server/cli.js");
    openSpecEntry = join(stage, "node_modules/@fission-ai/openspec/bin/openspec.js");
    openSpecShim = join(stage, "node_modules/.bin/openspec");
    await access(openSpecEntry);
  }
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
  const registered = npmMode ? await assertNpmInstall() : undefined;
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
  if (!npmMode) await assert.rejects(access(join(home, ".pidone")), { code: "ENOENT" });
  console.log("PASS packaged CLI rejects an unavailable system Git before service setup");
  if (npmMode) {
    const oldGit = join(fakeBin, windows ? "git.exe" : "git");
    if (windows) {
      await exec(join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
        ["-NoProfile", "-Command", "Add-Type -OutputAssembly $env:PIDONE_TEST_GIT -OutputType ConsoleApplication -TypeDefinition 'public class Git { public static void Main() { System.Console.WriteLine(\"git version 2.42.9\"); } }'"],
        { env: { ...process.env, PIDONE_TEST_GIT: oldGit }, windowsHide: true, timeout: 30000 });
    } else {
      await writeFile(oldGit, "#!/bin/sh\nprintf 'git version 2.42.9\\n'\n", { mode: 0o755 });
    }
    try {
      await assert.rejects(exec(process.execPath, [cli, "serve"], { cwd: project, env: missingGitEnv, timeout: 10000 }),
        error => error.code === 1 && /2\.42\.9 低于要求的 2\.43\.0/.test(error.stderr));
      console.log("PASS npm CLI rejects an outdated system Git");
    } finally { await rm(oldGit); }
  }
  await assertApp(hostGit, registered);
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
