import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, normalize } from "node:path";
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

// Git resolves relative http.sslCAInfo paths against the command's cwd. Use
// absolute paths at system scope so a moved, read-only installation works and
// global, local and URL-specific settings keep Git's normal precedence.
function linuxSystemDefaults(config: string, caBundle: string) {
  const quote = (path: string) => '"' + path.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n") + '"';
  const contents = `[http]\n\tsslCAInfo = ${quote(caBundle)}\n[include]\n\tpath = ${quote(config)}\n`;
  const cache = process.env.XDG_CACHE_HOME;
  const directory = join(cache && isAbsolute(cache) ? cache : join(homedir(), ".cache"), "pidone", "git");
  const path = join(directory, createHash("sha256").update(contents).digest("hex") + ".gitconfig");
  return { path, contents };
}

function ensureSystemDefaults({ path, contents }: ReturnType<typeof linuxSystemDefaults>) {
  try {
    if (readFileSync(path, "utf8") === contents) return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + "." + randomUUID();
  // Other server instances and their long-lived children may use the same file.
  try {
    writeFileSync(temp, contents, { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
}

function locateRuntime() {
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
  const config = join(root, "etc", "gitconfig");
  const caBundle = windows ? join(prefix, "etc", "ssl", "certs", "ca-bundle.crt") : join(root, "ssl", "cacert.pem");
  const defaults = windows ? undefined : linuxSystemDefaults(config, caBundle);
  const runtime = {
    target, root, executable, execPath, binDirs, config, caBundle,
    systemConfig: defaults?.path ?? config,
    templates: join(prefix, "share", "git-core", "templates"),
  };
  return { runtime, defaults };
}

let installed: ReturnType<typeof locateRuntime> | undefined;
let inventoryUnchanged: (() => boolean) | undefined;
export function resolveGitRuntime() {
  const { runtime, defaults } = installed ??= locateRuntime();
  try {
    if (!inventoryUnchanged?.()) {
      const manifest = runtime.target === "win32-x64" ? windowsManifest : linuxManifest;
      inventoryUnchanged = verifyInventory(runtime.root, manifest, runtime.target);
    }
    accessSync(runtime.executable, constants.X_OK);
    accessSync(runtime.execPath, constants.R_OK | constants.X_OK);
  } catch (cause) {
    throw new Error(`PiDone 内置 Git 无法执行（${runtime.root}）。请核对完整发行包。 ${(cause as Error).message}`, { cause });
  }
  if (defaults) ensureSystemDefaults(defaults);
  return runtime;
}

// Repository bindings inherited from, for example, a parent Git hook must not
// redirect another Task. The delivery transaction supplies its own private
// GIT_DIR, worktree, index and object directory explicitly when needed.
const repositoryBindings = [
  "GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_SHALLOW_FILE",
  "GIT_CEILING_DIRECTORIES", "GIT_PREFIX", "GIT_QUARANTINE_PATH", "GIT_GRAFT_FILE",
];

export function gitProcessContext(overrides: NodeJS.ProcessEnv = {}) {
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
  env.GIT_CONFIG_SYSTEM = runtime.systemConfig;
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
  }
  return { executable: runtime.executable, env };
}

export function gitEnvironment(overrides?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return gitProcessContext(overrides).env;
}
