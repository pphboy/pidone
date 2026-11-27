import { execFile, spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { gitEnvironment, resolveGitRuntime } from "./git-runtime.js";

const exec = promisify(execFile);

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
  const child = spawn(resolveGitRuntime().executable, args, {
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
