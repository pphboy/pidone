import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ServerConfig } from "./config.js";
import { executeGit, spawnGit } from "./git-executor.js";
import { AppError } from "./store.js";

const maxEntries = 1000;
const maxBytes = 1024 * 1024;
const failure = (status: number, code: string) => new AppError(status, code, "项目文件不可用");
const within = (root: string, path: string) => path === root || (!relative(root, path).startsWith(`..${sep}`) && relative(root, path) !== ".." && !isAbsolute(relative(root, path)));

export function projectPathSegments(path: string) {
  if (path.length > 4096 || isAbsolute(path) || path.includes("\\") || path.includes("\0")) throw failure(400, "PROJECT_FILE_INVALID_PATH");
  const segments = path ? path.split("/") : [];
  if (segments.some(part => !part || part === "." || part === ".." || part === ".git" || part === ".pidone"))
    throw failure(400, "PROJECT_FILE_INVALID_PATH");
  return segments;
}
export async function projectProtectedPaths(config: ServerConfig, worktrees: string[]) {
  const paths = [config.appRoot, config.dataDir, config.piDir, config.globalModelSettingsFile, config.globalMemoryFile, config.globalSkillsDir, config.settingsFile, ...worktrees].filter((p): p is string => !!p);
  return (await Promise.all(paths.map(async path => [resolve(path), await realpath(path).catch(() => resolve(path))]))).flat();
}

async function checked(config: ServerConfig, path: string, worktrees: string[], context?: { root: string; protectedRoots: string[] }, expectedKind?: "directory" | "file") {
  const segments = projectPathSegments(path);
  const root = context?.root ?? await realpath(config.project);
  const protectedRoots = context?.protectedRoots ?? await projectProtectedPaths(config, worktrees);
  let target = root;
  if (protectedRoots.some(p => within(p, root))) throw failure(404, "PROJECT_FILE_NOT_FOUND");
  for (const segment of segments) {
    target = join(target, segment);
    if (protectedRoots.some(p => within(p, target) || ([config.globalModelSettingsFile, config.globalMemoryFile].some(file => file && p === resolve(file)) && target.startsWith(`${p}-`))))
      throw failure(404, "PROJECT_FILE_NOT_FOUND");
    const info = await lstat(target);
    if (info.isSymbolicLink() || (target === join(root, ...segments) && expectedKind && !(expectedKind === "directory" ? info.isDirectory() : info.isFile()))) throw failure(404, "PROJECT_FILE_NOT_FOUND");
    const actual = await realpath(target);
    if (!within(root, actual) || protectedRoots.some(p => within(p, actual))) throw failure(404, "PROJECT_FILE_NOT_FOUND");
  }
  return { root, target };
}

// A force-added tracked file can live under an ignored directory. Stop as soon
// as Git reports one tracked descendant instead of collecting an entire tree.
class SearchDeadline extends Error {}

function gitTimeout(deadline?: number) {
  if (deadline === undefined) return 5000;
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new SearchDeadline();
  return Math.min(5000, remaining);
}

async function hasTracked(root: string, path: string, deadline?: number) {
  const { child, closed } = spawnGit(["ls-files", "--cached", "-z", "--", `:(literal)${path}/`], { cwd: root, timeoutMs: gitTimeout(deadline) });
  let found = false;
  child.stdout.once("data", () => { found = true; child.kill(); });
  child.stderr.resume(); child.stdin.end();
  const code = await closed;
  if (!found && code === 124 && deadline !== undefined) throw new SearchDeadline();
  if (!found && code !== 0) throw failure(503, "PROJECT_FILES_UNAVAILABLE");
  return found;
}

async function visible(root: string, entries: { path: string; kind: "directory" | "file" }[], deadline?: number) {
  if (!entries.length) return new Set<string>();
  const result = await executeGit(["check-ignore", "-z", "--stdin"], { cwd: root, stdin: entries.map(e => e.path).join("\0") + "\0", timeoutMs: gitTimeout(deadline) });
  if (result.exitCode === 124 && deadline !== undefined) throw new SearchDeadline();
  if (result.exitCode !== 0 && result.exitCode !== 1) throw failure(503, "PROJECT_FILES_UNAVAILABLE");
  const ignored = new Set(result.stdout.toString().split("\0").filter(Boolean));
  const allowed = new Set<string>();
  for (const entry of entries) {
    if (!ignored.has(entry.path) || (entry.kind === "directory" && await hasTracked(root, entry.path, deadline))) allowed.add(entry.path);
  }
  return allowed;
}

async function ensureVisible(root: string, path: string, kind: "directory" | "file") {
  const segments = projectPathSegments(path);
  for (let i = 0; i < segments.length; i++) {
    const current = segments.slice(0, i + 1).join("/");
    if (!(await visible(root, [{ path: current, kind: i === segments.length - 1 ? kind : "directory" }])).has(current))
      throw failure(404, "PROJECT_FILE_NOT_FOUND");
  }
}

function translate(error: unknown): never {
  if (error instanceof AppError) throw error;
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP") throw failure(404, "PROJECT_FILE_NOT_FOUND");
  if (code === "EACCES" || code === "EPERM") throw failure(403, "PROJECT_FILE_FORBIDDEN");
  throw failure(503, "PROJECT_FILES_UNAVAILABLE");
}

export async function listProjectFiles(config: ServerConfig, path: string, worktrees: string[] = []) {
  try {
    const { root, target } = await checked(config, path, worktrees);
    await ensureVisible(root, path, "directory");
    if (!(await lstat(target)).isDirectory()) throw failure(404, "PROJECT_FILE_NOT_FOUND");
    const dir = await opendir(target);
    const entries: { name: string; path: string; kind: "directory" | "file" }[] = [];
    let count = 0;
    for await (const item of dir) {
      if (++count > maxEntries) throw failure(413, "PROJECT_DIRECTORY_TOO_LARGE");
      if ((!item.isDirectory() && !item.isFile()) || item.name === ".git" || item.name === ".pidone") continue;
      const childPath = path ? `${path}/${item.name}` : item.name;
      try { await checked(config, childPath, worktrees); } catch (error) { if (error instanceof AppError && error.code === "PROJECT_FILE_NOT_FOUND" || (error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
      entries.push({ name: item.name, path: childPath, kind: item.isDirectory() ? "directory" : "file" });
    }
    const allowed = await visible(root, entries);
    const filtered = entries.filter(e => allowed.has(e.path));
    const directories = filtered.filter(e => e.kind === "directory");
    const ignored = new Set<string>();
    if (directories.length) {
      // Unlike the visibility check, this asks only whether directory rules match,
      // even when a descendant is tracked. It must not affect filtering files.
      const result = await executeGit(["check-ignore", "--no-index", "-z", "--stdin"], { cwd: root, stdin: directories.map(e => e.path).join("\0") + "\0", timeoutMs: gitTimeout() });
      if (result.exitCode !== 0 && result.exitCode !== 1) throw failure(503, "PROJECT_FILES_UNAVAILABLE");
      for (const path of result.stdout.toString().split("\0").filter(Boolean)) ignored.add(path);
    }
    return { entries: filtered.map(e => ignored.has(e.path) ? { ...e, gitIgnored: true as const } : e).sort((a, b) => a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1) };
  } catch (error) { translate(error); }
}

// Search is intentionally separate from the directory listing: a large directory
// must be scanned incrementally rather than rejected or loaded into memory.
export async function searchProjectFiles(config: ServerConfig, query: string, worktrees: string[] = []) {
  const entries: { name: string; path: string }[] = [];
  const needle = query.trim().toLowerCase();
  if (!needle) return { entries, limited: false };
  const deadline = Date.now() + 3000;
  const maxScanned = 10000, maxResults = 200, batchSize = 64;
  let scanned = 0;
  try {
    const context = { root: await realpath(config.project), protectedRoots: await projectProtectedPaths(config, worktrees) };
    const { root } = await checked(config, "", worktrees, context);
    const pending = [""];
    while (pending.length) {
      if (Date.now() >= deadline) throw new SearchDeadline();
      const path = pending.pop()!;
      // Recheck before descent, since a directory may have changed since discovery.
      try { await checked(config, path, worktrees, context, "directory"); }
      catch (error) {
        if (error instanceof AppError && error.code === "PROJECT_FILE_NOT_FOUND" || (error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      const dir = await opendir(join(root, path));
      try {
        let done = false;
        while (!done) {
          const batch: { name: string; path: string; kind: "directory" | "file" }[] = [];
          while (batch.length < batchSize) {
            if (Date.now() >= deadline || scanned >= maxScanned) throw new SearchDeadline();
            const item = await dir.read();
            if (!item) { done = true; break; }
            scanned++;
            if ((!item.isDirectory() && !item.isFile()) || item.name === ".git" || item.name === ".pidone" || item.name.includes("\\")) continue;
            const childPath = path ? `${path}/${item.name}` : item.name;
            if (childPath.length > 4096) continue;
            try { await checked(config, childPath, worktrees, context, item.isDirectory() ? "directory" : "file"); }
            catch (error) {
              if (error instanceof AppError && error.code === "PROJECT_FILE_NOT_FOUND" || (error as NodeJS.ErrnoException).code === "ENOENT") continue;
              throw error;
            }
            batch.push({ name: item.name, path: childPath, kind: item.isDirectory() ? "directory" : "file" });
          }
          const allowed = await visible(root, batch, deadline);
          for (const item of batch) {
            if (!allowed.has(item.path)) continue;
            if (item.kind === "directory") pending.push(item.path);
            else if (item.path.toLowerCase().includes(needle)) {
              entries.push({ name: item.name, path: item.path });
              if (entries.length >= maxResults) throw new SearchDeadline();
            }
          }
        }
      } finally { await dir.close(); }
    }
    return { entries, limited: false };
  } catch (error) {
    if (error instanceof SearchDeadline) return { entries, limited: true };
    translate(error);
  }
}

export async function readProjectFile(config: ServerConfig, path: string, worktrees: string[] = []) {
  try {
    if (!path) throw failure(400, "PROJECT_FILE_INVALID_PATH");
    const { root, target } = await checked(config, path, worktrees);
    await ensureVisible(root, path, "file");
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw failure(404, "PROJECT_FILE_NOT_FOUND");
      if (info.size > maxBytes) throw failure(413, "PROJECT_FILE_TOO_LARGE");
      const buffer = Buffer.alloc(maxBytes + 1);
      let size = 0;
      while (size < buffer.length) {
        const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > maxBytes) throw failure(413, "PROJECT_FILE_TOO_LARGE");
      const bytes = buffer.subarray(0, size);
      if (bytes.includes(0)) throw failure(415, "PROJECT_FILE_UNSUPPORTED");
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
      catch { throw failure(415, "PROJECT_FILE_UNSUPPORTED"); }
      return { text };
    } finally { await handle.close(); }
  } catch (error) { translate(error); }
}
