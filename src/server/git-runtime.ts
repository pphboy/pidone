import { accessSync, constants, statSync } from "node:fs";
import { delimiter, dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import linuxManifest from "../../runtime/manifests/linux-x64.json" with { type: "json" };
import windowsManifest from "../../runtime/manifests/win32-x64.json" with { type: "json" };
import { verifyInventory } from "../../runtime/verify-inventory.mjs";

export function gitTarget(platform: NodeJS.Platform = process.platform, arch: string = process.arch) {
  if (arch === "x64" && (platform === "win32" || platform === "linux")) {
    return platform === "win32" ? "win32-x64" : "linux-x64";
  }
  throw new Error(`PiDone Git 不支持 ${platform}-${arch}，支持的平台为 win32-x64 和 linux-x64`);
}

function inspectRuntime() {
  const target = gitTarget();
  // Source and compiled server modules both live two levels below the installation root.
  const root = fileURLToPath(new URL(`../../runtime/git/${target}`, import.meta.url));
  const windows = target === "win32-x64";
  const prefix = windows ? join(root, "ucrt64") : root;
  const executable = windows ? join(root, "cmd", "git.exe") : join(root, "bin", "git");
  const execPath = join(prefix, "libexec", "git-core");
  const binDirs = windows
    ? [dirname(executable), join(prefix, "bin"), join(root, "usr", "bin"), execPath]
    : [dirname(executable), execPath];
  try {
    verifyInventory(root, windows ? windowsManifest : linuxManifest, target);
    accessSync(executable, constants.X_OK);
  } catch (cause) {
    throw new Error(`PiDone 内置 Git 缺失或损坏（${root}）。请重新部署完整发行包。 ${(cause as Error).message}`, { cause });
  }
  return {
    target, root, executable, execPath, binDirs,
    config: join(root, "etc", "gitconfig"),
    templates: join(prefix, "share", "git-core", "templates"),
    caBundle: windows ? join(prefix, "etc", "ssl", "certs", "ca-bundle.crt") : join(root, "ssl", "cacert.pem"),
  };
}

let verified: ReturnType<typeof inspectRuntime> | undefined;
export function resolveGitRuntime() {
  verified ??= inspectRuntime();
  // Fail before launching a shell if its first PATH entry was removed during a session.
  try {
    if (!statSync(verified.executable).isFile()) throw new Error("Git 入口不是文件");
    accessSync(verified.executable, constants.X_OK);
    accessSync(verified.execPath, constants.R_OK | constants.X_OK);
  } catch (cause) {
    throw new Error(`PiDone 内置 Git 无法执行（${verified.executable}）`, { cause });
  }
  return verified;
}

// Repository bindings inherited from, for example, a parent Git hook must not
// redirect another Task. The delivery transaction supplies its own private
// GIT_DIR, worktree, index and object directory explicitly when needed.
const repositoryBindings = [
  "GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_SHALLOW_FILE",
  "GIT_CEILING_DIRECTORIES", "GIT_PREFIX", "GIT_QUARANTINE_PATH", "GIT_GRAFT_FILE",
];

export function gitEnvironment(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const runtime = resolveGitRuntime();
  const windows = runtime.target === "win32-x64";
  const env: NodeJS.ProcessEnv = {};
  // Windows accepts both Path and PATH in JavaScript objects but Node passes
  // only the first case-insensitive match to CreateProcess.
  const copy = (source: NodeJS.ProcessEnv) => {
    for (const [key, value] of Object.entries(source)) {
      const name = windows ? key.toUpperCase() : key;
      if (value === undefined) delete env[name];
      else env[name] = value;
    }
  };
  copy(process.env);
  for (const key of repositoryBindings) delete env[key];
  // Git can send inherited trace output (including HTTP traffic) to arbitrary
  // files. The guarded checkout supplies a private trace file explicitly.
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_TRACE") || key.startsWith("GCM_TRACE") || key === "GIT_CURL_VERBOSE") delete env[key];
  }
  copy(overrides);
  env.GIT_TRACE_REDACT = "1";

  for (const name of [
    "LOCAL_GIT_DIRECTORY", "GIT_CONFIG", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_PARAMETERS",
    "GIT_SSL_NO_VERIFY", "GIT_SSL_CAPATH", "GIT_SSL_CAINFO", "GIT_ASKPASS", "GITPERLLIB",
    "GIT_CONFIG_COUNT",
  ]) delete env[name];
  for (const name of Object.keys(env)) {
    if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(name)) delete env[name];
  }
  const canonical = (path: string) => windows ? normalize(path).toLowerCase() : normalize(path);
  const bundled = new Set(runtime.binDirs.map(canonical));
  const inherited = (env.PATH ?? "").split(delimiter).filter(path => path && !bundled.has(canonical(path)));
  env.PATH = [...runtime.binDirs, ...inherited].join(delimiter);
  env.GIT_EXEC_PATH = runtime.execPath;
  env.GIT_CONFIG_SYSTEM = runtime.config;
  env.GIT_TEMPLATE_DIR = runtime.templates;
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_ASKPASS = "";
  env.GCM_INTERACTIVE = "never";
  env.GIT_PAGER = "cat";
  env.GIT_EDITOR = "false";
  env.GIT_SEQUENCE_EDITOR = "false";
  if (windows) {
    // MinGit defaults to Schannel's Windows trust store.
    env.NODEFAULTCURRENTDIRECTORYINEXEPATH = "1";
  } else {
    env.PREFIX = runtime.root;
    env.GIT_SSL_CAINFO = runtime.caBundle;
  }
  return env;
}
