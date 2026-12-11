// Run from the build checkout against a freshly extracted platform package.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { access, chmod, copyFile, cp, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import assets from "../runtime/assets.json" with { type: "json" };
import { assertPackagedAgent } from "./git-test-agent.mjs";
import { verifyHttps, verifySsh } from "./git-test-transports.mjs";
import packageJson from "../package.json" with { type: "json" };

const exec = promisify(execFile);
const windows = process.platform === "win32";
const target = process.platform + "-" + process.arch;
const source = process.argv[2];
if (!source) throw new Error("Pass the extracted platform package directory");
const base = await mkdtemp(join(tmpdir(), "pidone-git-"));
const stage = process.argv[3] === "--in-place" ? resolve(source) : join(base, "PiDone 已移动");
const project = join(base, "中文 project");
const home = join(base, "home");
const privateBin = join(base, "tools");
const fakeBin = join(base, "fake");
const runtimeModule = pathToFileURL(join(stage, "dist/server/git-runtime.js")).href;
const executorModule = pathToFileURL(join(stage, "dist/server/git-executor.js")).href;

async function checked(name, test) {
  await test();
  console.log("PASS", name);
}

async function available(file, directories) {
  for (const directory of directories) {
    const candidate = join(directory, file);
    try { await access(candidate); return candidate; } catch {}
  }
  throw new Error("Test fixture requires " + file);
}

async function assertWorktrees(git) {
  const [first, second] = ["worker A", "worker B"].map(name => join(base, name));
  await Promise.all([[first, "task-a"], [second, "task-b"]].map(([dir, name]) =>
    git(project, ["worktree", "add", "-b", name, dir])));
  const common = cwd => git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).then(realpath);
  assert.equal(await common(first), await common(second));
  for (const item of ["HEAD", "index"]) {
    const pathAt = cwd => git(cwd, ["rev-parse", "--path-format=absolute", "--git-path", item]).then(realpath);
    assert.notEqual(await pathAt(first), await pathAt(second));
  }
  await Promise.all([first, second].map(async (dir, index) => {
    await writeFile(join(dir, "common.txt"), "worker " + index + "\n");
    await git(dir, ["commit", "-am", "worker " + index]);
  }));
  await git(project, ["merge", "--ff-only", "task-a"]);
  await assert.rejects(git(project, ["merge", "task-b"]), /conflict/i);
  assert.match(await git(project, ["status", "--short"]), /UU common\.txt/);
  await git(project, ["merge", "--abort"]);
  assert.equal(await readFile(join(project, "common.txt"), "utf8"), "worker 0\n");
  await git(project, ["merge", "-X", "ours", "--no-edit", "task-b"]);
  await git(project, ["merge-base", "--is-ancestor", "task-b", "HEAD"]);
  await git(project, ["worktree", "remove", first]);
  await writeFile(join(second, "unfinished"), "keep");
  await assert.rejects(git(project, ["worktree", "remove", second]));
  assert.equal(await readFile(join(second, "unfinished"), "utf8"), "keep");
  const moved = join(base, "恢复 task");
  await rename(second, moved);
  await git(project, ["worktree", "repair", moved]);
  assert.equal(await git(moved, ["branch", "--show-current"]), "task-b");
  assert.equal(await readFile(join(moved, "unfinished"), "utf8"), "keep");
  await git(project, ["worktree", "lock", moved]);
  await assert.rejects(git(project, ["worktree", "remove", moved]));
  await git(project, ["worktree", "unlock", moved]);
  await rm(join(moved, "unfinished"));
  await git(project, ["worktree", "remove", moved]);
  await git(project, ["worktree", "add", "--detach", first]);
  await rm(first, { recursive: true });
  await git(project, ["worktree", "prune", "--expire", "now"]);
  assert.equal((await git(project, ["worktree", "list", "--porcelain"])).split("\nworktree ").length, 1);

  await git(project, ["checkout", "-b", "rebased", "task-a"]);
  await writeFile(join(project, "rebase"), "change");
  await git(project, ["add", "rebase"]);
  await git(project, ["commit", "-m", "rebase"]);
  await git(project, ["rebase", "main"]);
  await git(project, ["merge-base", "--is-ancestor", "main", "HEAD"]);
  await writeFile(join(project, "rebase"), "draft");
  assert.match(await git(project, ["diff"]), /draft/);
  await git(project, ["stash", "push"]);
  await git(project, ["stash", "pop"]);
  assert.equal(await readFile(join(project, "rebase"), "utf8"), "draft");
  await git(project, ["restore", "rebase"]);
  await git(project, ["checkout", "main"]);
}

async function assertExtensions(git, runtime, remote) {
  const repo = join(base, "extensions");
  await git(base, ["clone", remote, repo]);
  const hooks = join(repo, ".git", "probe-hooks");
  await mkdir(hooks);
  await writeFile(join(hooks, "pre-commit"), '#!/bin/sh\ngit --exec-path >"$(git rev-parse --git-path probe-path)"\n', { mode: 0o755 });
  await git(repo, ["config", "core.hooksPath", hooks]);
  await git(repo, ["commit", "--allow-empty", "-m", "hook"]);
  assert.equal(await realpath((await readFile(join(repo, ".git/probe-path"), "utf8")).trim()), await realpath(runtime.execPath));
  await git(repo, ["-c", "protocol.file.allow=always", "submodule", "add", remote, "component"]);
  assert.equal(await git(join(repo, "component"), ["rev-parse", "HEAD"]), await git(remote, ["rev-parse", "HEAD"]));

  console.log(await git(repo, ["lfs", "version"]));
  await git(repo, ["lfs", "install", "--local", "--skip-repo"]);
  await git(repo, ["lfs", "track", "*.sample"]);
  const sample = randomBytes(8192);
  await writeFile(join(repo, "file.sample"), sample);
  await git(repo, ["add", ".gitattributes", "file.sample"]);
  assert.match(await git(repo, ["show", ":file.sample"]), /version https:\/\/git-lfs.github.com\/spec\/v1/);
  await rm(join(repo, "file.sample"));
  await git(repo, ["checkout", "--", "file.sample"]);
  assert.deepEqual(await readFile(join(repo, "file.sample")), sample);

  console.log("GCM", await git(repo, ["credential-manager", "--version"]));
  // Give the generic provider an isolated plaintext store under the temporary home.
  // This deliberately avoids OS keychains, account prompts and external connections.
  const options = ["-c", "credential.credentialStore=plaintext", "-c", "credential.provider=generic", "credential-manager"];
  const query = "protocol=https\nhost=fixture.invalid\n";
  await git(repo, [...options, "store"], { stdin: query + "username=tester\npassword=fixture\n\n" });
  assert.match(await git(repo, [...options, "get"], { stdin: query + "\n" }), /password=fixture/);
  await git(repo, [...options, "erase"], { stdin: query + "username=tester\n\n" });
}

async function assertApp(runtime) {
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
    await assertPackagedAgent(url, api, session.id, runtime, packageJson.dependencies["@fission-ai/openspec"], openSpecShim);
  } finally {
    child.kill();
    await closed;
  }
}

async function assertDamagedRuntime(runtime, executeGit) {
  // A fresh process exercises startup verification in addition to the live executor below.
  const probe = "import { resolveGitRuntime } from " + JSON.stringify(runtimeModule) + "; resolveGitRuntime()";
  async function mustFail() {
    const error = await exec(process.execPath, ["--input-type=module", "-e", probe], { cwd: base }).then(() => null, error => error);
    assert(error && error.code !== 0, "damaged runtime was accepted");
    assert.match(error.stderr, /PiDone 内置 Git/);
  }
  const saved = runtime.root + ".acceptance-original";
  await rename(runtime.root, saved);
  try { await mustFail(); } finally { await rename(saved, runtime.root); }
  const original = join(dirname(runtime.root), ".acceptance-executable");
  const mode = (await stat(runtime.executable)).mode;
  const helper = join(runtime.execPath, windows ? "git-lfs.exe" : "git-lfs");
  const helperBackup = join(dirname(runtime.root), ".acceptance-helper");
  const externalHelper = join(fakeBin, windows ? "git-lfs.exe" : "git-lfs");
  await copyFile(helper, externalHelper);
  const lfs = () => executeGit(["lfs", "version"], { cwd: project });
  const checkRuntime = () => executeGit(["--version"], { cwd: project });
  assert.equal((await checkRuntime()).exitCode, 0);
  await rename(helper, helperBackup);
  try {
    await mustFail();
    // The already-running executor must refuse dispatch even with working LFS on PATH.
    await assert.rejects(lfs(), /PiDone 内置 Git 无法执行/);
    await copyFile(helperBackup, helper);
    assert.equal((await checkRuntime()).exitCode, 0);
    const handle = await open(helper, "r+");
    try { await handle.write(Buffer.from("BAD"), 0, 3, 0); } finally { await handle.close(); }
    await assert.rejects(lfs(), /PiDone 内置 Git 无法执行/);
  } finally {
    await rm(helper, { force: true });
    await rename(helperBackup, helper);
  }
  assert.equal((await lfs()).exitCode, 0);
  await rename(runtime.executable, original);
  try {
    await copyFile(original, runtime.executable);
    if (!windows) {
      await chmod(runtime.executable, mode & ~0o111);
      await mustFail();
      await chmod(runtime.executable, mode);
    }
    // Preserve size and mode, changing only the first three bytes.
    const file = await open(runtime.executable, "r+");
    try { await file.write(Buffer.from("BAD"), 0, 3, 0); } finally { await file.close(); }
    await mustFail();
  } finally {
    await rm(runtime.executable, { force: true });
    await rename(original, runtime.executable);
  }
}

try {
  if (stage !== resolve(source)) await cp(resolve(source), stage, { recursive: true, verbatimSymlinks: true });
  assert.match(stage, /\p{Script=Han}/u, "extract to a path containing Chinese characters");
  assert.match(stage, / /, "extract to a path containing spaces");
  assert.deepEqual(await readdir(join(stage, "runtime/git")), [target]);
  for (const dir of [project, home, privateBin, fakeBin]) await mkdir(dir);
  const systemPath = process.env.PATH.split(delimiter);
  const controllerPath = [...systemPath];
  if (windows && process.env.ProgramFiles) {
    for (const folder of ["OpenSSL-Win64/bin", "OpenSSL/bin", "Git/usr/bin", "Git/mingw64/bin"])
      controllerPath.push(join(process.env.ProgramFiles, folder));
  }
  const openssl = await available(windows ? "openssl.exe" : "openssl", controllerPath);
  if (!windows) {
    for (const name of ["sh", "uname", "cat", "rm", "sed", "basename", "dirname", "tr", "mkdir",
      "head", "sort", "wc", "expr", "grep", "cut", "awk", "printf", "touch", "mktemp", "sleep",
      "ssh", "chmod", "pwd", "cp", "ln", "mv", "xargs", "getopt", "readlink", "env", "true", "false"]) {
      const file = await available(name, systemPath).catch(() => undefined);
      if (file) await symlink(file, join(privateBin, name));
    }
  }
  const allowed = [privateBin];
  if (windows) allowed.push(join(process.env.SystemRoot, "System32"), process.env.SystemRoot);
  await writeFile(join(home, ".gitconfig"), "[user]\n name = Package Test\n email = fixture@localhost\n[core]\n autocrlf = false\n");
  for (const key of Object.keys(process.env)) {
    if (/^(GIT_|GCM_|SSH_|.*_PROXY$|ALL_PROXY$)/i.test(key)) delete process.env[key];
  }
  Object.assign(process.env, { PATH: allowed.join(delimiter), HOME: home, USERPROFILE: home, OPENSPEC_TELEMETRY: "0",
    XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"), XDG_DATA_HOME: join(home, ".local/share"), NO_PROXY: "127.0.0.1,localhost",
    GIT_EXEC_PATH: join(base, "bad-helpers"), GIT_CONFIG_SYSTEM: join(base, "bad-config"),
    GIT_SSL_CAINFO: join(base, "bad-ca"), GIT_TEMPLATE_DIR: join(base, "bad-templates"), PREFIX: join(base, "bad-prefix") });
  // Windows credential manager uses the local application data directory.
  if (windows) Object.assign(process.env, { LOCALAPPDATA: join(home, "local"), APPDATA: join(home, "roaming") });

  const { resolveGitRuntime, gitEnvironment } = await import(runtimeModule);
  const { executeGit, spawnGit } = await import(executorModule);
  const runtime = resolveGitRuntime();
  const git = async (cwd, args, options = {}) => {
    const result = await executeGit(args, { cwd, timeoutMs: 30000, ...options });
    if (result.exitCode !== 0) throw new Error(args[0] + " exited " + result.exitCode + ": " + result.stderr + result.stdout);
    return result.stdout.toString().trim();
  };
  await checked("no Git on host search path; relocated executable and helpers", async () => {
    await assert.rejects(exec("git", ["--version"], { cwd: base }), error => error.code === "ENOENT");
    const version = await git(base, ["--version"]);
    const expected = "git version " + assets.version.slice(1);
    assert(version === expected || (windows && version.startsWith(expected + ".windows.")), version);
    console.log(target, process.version, version);
    assert.equal(await realpath(await git(base, ["--exec-path"])), await realpath(runtime.execPath));
    assert.equal(await realpath(dirname(runtime.root)), await realpath(join(stage, "runtime/git")));
    if (!windows) {
      const defaults = await git(base, ["config", "--system", "--includes", "--get-all", "http.sslCAInfo"]);
      assert(defaults.split("\n").includes(runtime.caBundle));
      const includes = await git(base, ["config", "--system", "--includes", "--get-all", "include.path"]);
      assert(includes.split("\n").includes(runtime.config));
    }
  });
  if (windows) await copyFile(join(process.env.SystemRoot, "System32/whoami.exe"), join(fakeBin, "git.exe"));
  await writeFile(join(fakeBin, "git"), "#!/bin/sh\nexit 93\n", { mode: 0o755 });
  await writeFile(join(fakeBin, "git.cmd"), "@exit /b 93\r\n");
  await writeFile(join(fakeBin, "openspec"), "#!/bin/sh\nexit 94\n", { mode: 0o755 });
  await writeFile(join(fakeBin, "openspec.cmd"), "@exit /b 94\r\n");
  process.env.PATH = [fakeBin, ...allowed].join(delimiter);
  await checked("fake Git precedes host tools; bundled Git still initializes project", async () => {
    await assert.rejects(exec("git", ["--version"], { cwd: base }));
    await git(project, ["init", "--initial-branch=main"]);
    await writeFile(join(project, "common.txt"), "base\n");
    await mkdir(join(project, "openspec"));
    await writeFile(join(project, "openspec/config.yaml"), "schema: spec-driven\n");
    await git(project, ["add", "common.txt", "openspec/config.yaml"]);
    await git(project, ["commit", "-m", "seed"]);
    assert.equal(await git(project, ["status", "--porcelain"]), "");
    assert.equal(await git(project, ["log", "-1", "--format=%s"]), "seed");
    const shell = windows ? join(process.env.SystemRoot, "System32/cmd.exe") : "/bin/sh";
    const args = windows ? ["/d", "/c", "git --exec-path"] : ["-c", "git --exec-path"];
    const result = await exec(shell, args, { cwd: project, env: gitEnvironment() });
    assert.equal(await realpath(result.stdout.trim()), await realpath(runtime.execPath));
  });
  await checked("parallel worktrees, conflicts, rebase, stash, locks and crash recovery", () => assertWorktrees(git));
  await checked("17 MiB binary stdin/stdout, AbortSignal, timeout and native exit statuses", async () => {
    const large = randomBytes(17 * 1024 * 1024);
    const oid = await git(project, ["hash-object", "-w", "--stdin"], { stdin: large });
    const result = await executeGit(["cat-file", "blob", oid], { cwd: project });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(result.stdout, large);
    const controller = new AbortController();
    const running = spawnGit(["hash-object", "--stdin"], { cwd: project, signal: controller.signal });
    await once(running.child, "spawn");
    controller.abort();
    assert.equal(await running.closed, 130);
    assert.equal(await spawnGit(["hash-object", "--stdin"], { cwd: project, timeoutMs: 100 }).closed, 124);
    assert.equal((await executeGit(["config", "--get", "test.missing"], { cwd: project })).exitCode, 1);
  });
  const remote = join(base, "remote.git");
  await git(base, ["clone", "--bare", project, remote]);
  await checked("submodules, hooks, Git LFS clean/smudge and GCM store/get", () => assertExtensions(git, runtime, remote));
  await checked("TLS refusal and trusted HTTPS clone/fetch/push", () => verifyHttps({ base, remote, git, executeGit, openssl }));
  await checked("SSH clone/fetch/push, pinned host and temporary public-key authentication", () => verifySsh({ base, remote, git, spawnGit }));
  await checked("packaged SDK and OpenSpec draft with competing host commands and in-flight launcher removal", () => assertApp(runtime));
  await checked("missing packaged OpenSpec reports the installation error", async () => {
    const entry = join(stage, "node_modules/@fission-ai/openspec/bin/openspec.js");
    const backup = entry + ".package-test";
    await rename(entry, backup);
    try {
      await assert.rejects(exec(process.execPath, [join(stage, "dist/server/cli.js"), "--help"], { cwd: project }),
        /PiDone 内置 OpenSpec CLI 无法执行/);
    } finally { await rename(backup, entry); }
  });
  await checked("missing and corrupt bundled files fail at startup and during dispatch with external LFS on PATH", () => assertDamagedRuntime(runtime, executeGit));
} finally {
  await rm(base, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
}
