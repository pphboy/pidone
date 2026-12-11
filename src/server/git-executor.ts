import { execFile, spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:os";
import { accessSync, constants as fsConstants, statSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { gitEnvironment } from "./git-environment.js";

const exec = promisify(execFile);

/** Resolve from the server's PATH, never from a Task's working directory. */
export function findSystemGit(path = gitEnvironment().PATH ?? "") {
  const file = process.platform === "win32" ? "git.exe" : "git";
  for (const directory of path.split(delimiter).filter(Boolean)) {
    const candidate = resolve(directory.replace(/^"(.+)"$/, "$1"), file);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, fsConstants.X_OK);
      return candidate;
    } catch { /* Try the next PATH entry. */ }
  }
  throw new Error("未找到可执行的系统 Git。请安装 Git 并确认 PiDone Server 的 PATH。");
}

export const minimumGitVersion = "2.43.0";

export function checkGitVersion(output: string) {
  const match = /^git version (\d+)\.(\d+)\.(\d+)(?:[. -][^\r\n]+)?$/.exec(output.trim());
  if (!match) throw new Error("无法识别系统 Git 版本。请检查 PATH 中的 Git 命令。");
  const version = match.slice(1, 4).map(Number);
  if (!version.every(Number.isSafeInteger)) throw new Error("无法识别系统 Git 版本。请检查 PATH 中的 Git 命令。");
  const minimum = minimumGitVersion.split(".").map(Number);
  const firstDifference = version.findIndex((value, index) => value !== minimum[index]);
  if (firstDifference !== -1 && version[firstDifference]! < minimum[firstDifference]!)
    throw new Error(`系统 Git 版本 ${version.join(".")} 低于要求的 ${minimumGitVersion}。请升级 Git。`);
}

let serverGit: string | undefined;

/** One bounded prerequisite check for CLI serve; ordinary commands use the selected entry. */
export async function checkSystemGit(path: string) {
  const executable = findSystemGit(path);
  let version: string;
  try {
    ({ stdout: version } = await exec(executable, ["--version"], {
      env: gitEnvironment(), windowsHide: true, timeout: 3000, killSignal: "SIGKILL", maxBuffer: 64 * 1024,
    }));
  } catch (error) {
    const failure = error as { killed?: boolean; code?: number | string };
    const reason = failure.killed ? "版本检查超时或被终止"
      : failure.code !== undefined ? `无法执行版本检查（${failure.code}）` : "无法执行版本检查";
    throw new Error(`系统 Git ${reason}：${executable}。请安装或修正 PATH 中的 Git。`);
  }
  checkGitVersion(version);
  serverGit = executable;
}

interface GitOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  timeoutMs?: number;
}

async function terminateTree(child: ChildProcess) {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === "win32") {
    const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    try { await exec(taskkill, ["/pid", String(pid), "/T", "/F"], { windowsHide: true }); }
    catch (error) { if (child.exitCode === null && child.signalCode === null) throw error; }
    return;
  }
  const send = (signal: NodeJS.Signals | 0) => {
    try { process.kill(-pid, signal); return true; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw error;
    }
  };
  if (!send("SIGTERM")) return;
  // A checkout driver can close its pipes and outlive Git. Join the group
  // termination before releasing the index lock used for recovery.
  const deadline = Date.now() + 1500;
  while (send(0)) {
    if (Date.now() >= deadline) { send("SIGKILL"); break; }
    await delay(25);
  }
}

/** Piped binary streams are also used directly by the update-ref transaction. */
export function spawnGit(args: readonly string[], options: GitOptions) {
  options.signal?.throwIfAborted();
  const child = spawn(serverGit ?? findSystemGit(), args, {
    cwd: options.cwd,
    env: gitEnvironment(options.env),
    shell: false,
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: "pipe",
  });
  let stopped: Promise<void> | undefined;
  let stopCode: number | undefined;
  const stop = (code: number) => {
    if (stopped) return;
    stopCode = code;
    stopped = terminateTree(child);
    void stopped.catch(() => {}); // Joined by closed before a caller may retry.
  };
  const onAbort = () => stop(130);
  options.signal?.addEventListener("abort", onAbort, { once: true });
  const releaseSignal = () => options.signal?.removeEventListener("abort", onAbort);
  const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => stop(124), options.timeoutMs);

  // Commands may reject their arguments before consuming all input. Their own
  // exit code and stderr are the useful result in that case.
  let inputError: Error | undefined;
  child.stdin.on("error", error => { inputError = error; });
  const closed = new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (inputError && code === 0 && stopCode === undefined) reject(inputError);
      else resolve(stopCode ?? code ?? (signal ? 128 + constants.signals[signal] : 255));
    });
  }).finally(async () => {
    clearTimeout(timer);
    releaseSignal();
    await stopped;
  });
  // Transaction clients can read several protocol replies before awaiting close.
  void closed.catch(() => {});
  return { child, closed, releaseSignal };
}

export async function executeGit(args: readonly string[], options: GitOptions & { stdin?: string | Uint8Array }) {
  const { child, closed } = spawnGit(args, options);
  const stdout: Buffer[] = [], stderr: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  child.stdin.end(options.stdin);
  const exitCode = await closed;
  return { exitCode, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) };
}

// Git and external helpers may echo a remote URL, an HTTP header or a
// credential protocol record on failure. Keep raw streams inside the executor.
export function gitDiagnostic(text: string) {
  return text
    .replace(/\b([a-z][a-z0-9+.-]{0,31}:\/\/)[^\s/@]+@/gi, "$1[REDACTED]@")
    .replace(/((?:proxy-)?authorization\s*:\s*)[^\r\n]+/gi, "$1[REDACTED]")
    .replace(/^((?:password|credential|oauth_refresh_token)=)[^\r\n]*/gim, "$1[REDACTED]")
    .replace(/((?:password|access_token|oauth_token|refresh_token)=)[^\s&]+/gi, "$1[REDACTED]");
}
