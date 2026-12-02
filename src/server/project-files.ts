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

function parts(path: string) {
  if (path.length > 4096 || isAbsolute(path) || path.includes("\\") || path.includes("\0")) throw failure(400, "PROJECT_FILE_INVALID_PATH");
  const segments = path ? path.split("/") : [];
  if (segments.some(part => !part || part === "." || part === ".." || part === ".git" || part === ".pidone"))
    throw failure(400, "PROJECT_FILE_INVALID_PATH");
  return segments;
}

async function protectedPaths(config: ServerConfig, worktrees: string[]) {
  const paths = [config.dataDir, config.piDir, config.globalModelSettingsFile, config.globalMemoryFile, config.globalSkillsDir, config.settingsFile, ...worktrees].filter((p): p is string => !!p);
  return (await Promise.all(paths.map(async path => [resolve(path), await realpath(path).catch(() => resolve(path))]))).flat();
}

async function checked(config: ServerConfig, path: string, worktrees: string[]) {
  const segments = parts(path);
  const root = await realpath(config.project);
  const protectedRoots = await protectedPaths(config, worktrees);
  let target = root;
  if (protectedRoots.some(p => within(p, root))) throw failure(404, "PROJECT_FILE_NOT_FOUND");
  for (const segment of segments) {
    target = join(target, segment);
    if (protectedRoots.some(p => within(p, target) || ([config.globalModelSettingsFile, config.globalMemoryFile].some(file => file && p === resolve(file)) && target.startsWith(`${p}-`))))
      throw failure(404, "PROJECT_FILE_NOT_FOUND");
    const info = await lstat(target);
    if (info.isSymbolicLink()) throw failure(404, "PROJECT_FILE_NOT_FOUND");
    const actual = await realpath(target);
    if (!within(root, actual) || protectedRoots.some(p => within(p, actual))) throw failure(404, "PROJECT_FILE_NOT_FOUND");
  }
  return { root, target };
}

// A force-added tracked file can live under an ignored directory. Stop as soon
// as Git reports one tracked descendant instead of collecting an entire tree.
async function hasTracked(root: string, path: string) {
  const { child, closed } = spawnGit(["ls-files", "--cached", "-z", "--", `:(literal)${path}/`], { cwd: root, timeoutMs: 5000 });
  let found = false;
  child.stdout.once("data", () => { found = true; child.kill(); });
  child.stderr.resume(); child.stdin.end();
  const code = await closed;
  if (!found && code !== 0) throw failure(503, "PROJECT_FILES_UNAVAILABLE");
  return found;
}

async function visible(root: string, entries: { path: string; kind: "directory" | "file" }[]) {
  if (!entries.length) return new Set<string>();
  const result = await executeGit(["check-ignore", "-z", "--stdin"], { cwd: root, stdin: entries.map(e => e.path).join("\0") + "\0", timeoutMs: 5000 });
  if (result.exitCode !== 0 && result.exitCode !== 1) throw failure(503, "PROJECT_FILES_UNAVAILABLE");
  const ignored = new Set(result.stdout.toString().split("\0").filter(Boolean));
  const allowed = new Set<string>();
  for (const entry of entries) {
    if (!ignored.has(entry.path) || (entry.kind === "directory" && await hasTracked(root, entry.path))) allowed.add(entry.path);
  }
  return allowed;
}

async function ensureVisible(root: string, path: string, kind: "directory" | "file") {
  const segments = parts(path);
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
    return { entries: entries.filter(e => allowed.has(e.path)).sort((a, b) => a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1) };
  } catch (error) { translate(error); }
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
