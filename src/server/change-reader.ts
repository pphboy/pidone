import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Task } from "../shared/contracts.js";
import { isSemanticChangeName } from "../shared/task-identity.js";
import {
  changeReaderLimits,
  type ChangeDirectory,
  type ChangeFile,
  type ChangeReadLimits,
} from "../shared/change-reader.js";
import { projectPathSegments } from "./project-files.js";
import { AppError } from "./store.js";

const sourceUnavailable = () =>
  new AppError(409, "CHANGE_SOURCE_UNAVAILABLE", "任务 Change 来源不可用");
const invalidPath = () =>
  new AppError(400, "CHANGE_FILE_INVALID_PATH", "Change 文件路径无效");
const staleVersion = () =>
  new AppError(409, "CHANGE_VERSION_STALE", "任务 Change 来源已变化，请重新载入目录");

const imageMimeTypes: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export interface ChangeReaderOptions {
  limits?: Partial<ChangeReadLimits>;
  /** Exact files or directories outside the Change root that must stay hidden. */
  protectedPaths?: readonly string[];
  /**
   * Registered container the source root must stay within. A protected path may
   * only contain this source when it also contains that registered parent, so a
   * source cannot be repointed at another protected directory.
   */
  sourceParent?: string;
}

/** A server-resolved source. The root stays server-side and never enters the response. */
export interface ChangeSource {
  source: ChangeDirectory["source"];
  root: string;
  version: string;
  trackedPaths?: readonly string[];
  legacy?: boolean;
}

export interface TaskChangeSource extends ChangeSource {
  source: "worktree" | "archive";
  worktree: string;
  trackedPaths: string[];
}

export interface ChangeReadEntry {
  file: ChangeFile;
  /** Present for renderable text and images so snapshots can reuse the exact bytes. */
  bytes?: Buffer;
}

type TaskChangeRecord = Pick<
  Task,
  "id" | "worktree" | "changeName" | "changeRoot" | "artifacts"
>;

function limitsFor(options: ChangeReaderOptions = {}): ChangeReadLimits {
  return {
    maxEntries: options.limits?.maxEntries ?? changeReaderLimits.maxEntries,
    maxDepth: options.limits?.maxDepth ?? changeReaderLimits.maxDepth,
    maxTextBytes: options.limits?.maxTextBytes ?? changeReaderLimits.maxTextBytes,
    maxImageBytes: options.limits?.maxImageBytes ?? changeReaderLimits.maxImageBytes,
  };
}

function isWithin(root: string, target: string) {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function isProtected(target: string, root: string, protectedPaths: readonly string[] = []) {
  for (const value of protectedPaths) {
    if (!value) continue;
    const protectedPath = resolve(value);
    // A protected ancestor (for example the task data directory) contains the
    // registered Change root itself. Only entries genuinely nested in this root
    // can be hidden without rejecting the whole source.
    if (!isWithin(root, protectedPath)) continue;
    if (isWithin(protectedPath, target)) return true;
  }
  return false;
}

async function checkedSourceRoot(root: string, options: ChangeReaderOptions) {
  if (!options.sourceParent) return root;
  let parent: string;
  try { parent = await realpath(resolve(options.sourceParent)); }
  catch { throw sourceUnavailable(); }
  if (!isWithin(parent, root)) throw sourceUnavailable();
  for (const value of options.protectedPaths ?? []) {
    if (!value) continue;
    const protectedPath = resolve(value);
    if (!isWithin(protectedPath, root)) continue;
    // Only the expected registered parent (the Task worktree or data directory)
    // or its ancestors may contain the source root.
    if (!isWithin(protectedPath, parent)) throw sourceUnavailable();
  }
  return root;
}

/** Validate and normalize a Change-relative path without touching the filesystem. */
export function changePathSegments(path: string) {
  if (!path || path.length > 4096 || /[\u0000-\u001f]/.test(path) || /^[A-Za-z]:[\\/]/.test(path))
    throw invalidPath();
  try {
    const segments = projectPathSegments(path);
    if (!segments.length) throw invalidPath();
    return segments;
  } catch (error) {
    if (error instanceof AppError) throw invalidPath();
    throw error;
  }
}

function canListName(name: string) {
  return !!name && name !== "." && name !== ".." && name !== ".git" && name !== ".pidone" &&
    !name.includes("/") && !name.includes("\\") && !/[\u0000-\u001f]/.test(name);
}

function safeRelative(path: string) {
  try { changePathSegments(path); return true; }
  catch { return false; }
}

/** New names must match the entire OpenSpec date-prefixed directory. Historical
 * records may retain a nonstandard, explicitly recorded archive name. */
export function matchesBoundArchive(name: string, changeName: string) {
  return isSemanticChangeName(changeName)
    ? name === `${name.slice(0, 10)}-${changeName}` && /^\d{4}-\d{2}-\d{2}$/.test(name.slice(0, 10))
    : name.length > changeName.length + 1 && name.endsWith(`-${changeName}`);
}

export function matchesOpenSpecArchive(name: string, changeName: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(name.slice(0, 10)) && name === `${name.slice(0, 10)}-${changeName}`;
}

function relativeTrackingPath(candidate: string, root: string, worktree: string, changeName: string) {
  if (isWithin(root, candidate)) return relative(root, candidate).split(sep).join("/");
  if (!isWithin(worktree, candidate)) return;
  // Older records can still point at the active worktree path after archiving,
  // or at the previous archive path after reopening. Reuse only the recorded
  // suffix inside this same Change; never look for an unrelated tasks file.
  const parts = relative(worktree, candidate).split(sep);
  if (parts[0] !== "openspec" || parts[1] !== "changes") return;
  const suffix = parts[2] === changeName
    ? parts.slice(3)
    : parts[2] === "archive" && parts[3] && matchesBoundArchive(parts[3], changeName)
      ? parts.slice(4)
      : undefined;
  if (!suffix?.length) return;
  return suffix.join("/");
}

function recordedTrackedPaths(task: TaskChangeRecord, root: string, worktree: string) {
  const result: string[] = [];
  for (const value of task.artifacts?.tasks ?? []) {
    if (typeof value !== "string" || !value) continue;
    const candidate = isAbsolute(value)
      ? value
      : /^openspec[\\/]changes[\\/]/i.test(value)
        ? resolve(worktree, value)
        : resolve(root, value);
    const rel = relativeTrackingPath(candidate, root, worktree, task.changeName);
    if (!rel || !safeRelative(rel)) continue;
    result.push(rel);
  }
  return [...new Set(result)];
}

async function regularRoot(root: string) {
  try {
    const info = await lstat(root);
    if (info.isSymbolicLink() || !info.isDirectory()) throw sourceUnavailable();
    return await realpath(root);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw sourceUnavailable();
  }
}

/**
 * Resolve a Task's own registered Change. The record, not a guessed date or the
 * current active directory, decides whether this is a worktree or archived
 * Change. Any other root is rejected instead of falling back.
 */
export async function taskChangeSource(task: TaskChangeRecord): Promise<TaskChangeSource> {
  if (!task.worktree || !task.changeRoot || !task.changeName ||
      /[\\/\u0000-\u001f]/.test(task.changeName) ||
      task.changeName === "." || task.changeName === "..")
    throw sourceUnavailable();
  const registeredWorktree = resolve(task.worktree);
  const registeredRoot = resolve(task.changeRoot);
  let worktree: string, root: string, rel: string;
  try {
    const worktreeInfo = await lstat(registeredWorktree);
    if (worktreeInfo.isSymbolicLink() || !worktreeInfo.isDirectory()) throw sourceUnavailable();
    worktree = await realpath(registeredWorktree);
    const rootInfo = await lstat(registeredRoot);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw sourceUnavailable();
    root = await realpath(registeredRoot);
    rel = relative(registeredWorktree, registeredRoot);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw sourceUnavailable();
  }
  const parts = rel.split(sep).filter(Boolean);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ||
      !isWithin(registeredWorktree, registeredRoot) ||
      !isWithin(worktree, root) || root !== join(worktree, ...parts))
    throw sourceUnavailable();
  // Reject links between the registered worktree and the Change root. Links
  // above the worktree only alias the same registered workspace; a link inside
  // it could silently redirect this Task to another root.
  let current = registeredWorktree;
  try {
    for (const part of parts) {
      current = join(current, part);
      const info = await lstat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) throw sourceUnavailable();
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw sourceUnavailable();
  }

  let source: TaskChangeSource["source"];
  if (parts.length === 3 && parts[0] === "openspec" && parts[1] === "changes" &&
      parts[2] === task.changeName) {
    source = "worktree";
  } else if (parts.length === 4 && parts[0] === "openspec" && parts[1] === "changes" &&
      parts[2] === "archive" && matchesBoundArchive(parts[3]!, task.changeName)) {
    source = "archive";
  } else {
    throw sourceUnavailable();
  }

  return {
    source,
    root,
    worktree,
    // Bind the opaque version to this Task and the actual registered root so
    // same-named Changes and relocated roots never reuse an old selection.
    version: `${source}:${task.id}:${createHash("sha256").update(root).digest("hex").slice(0, 16)}`,
    trackedPaths: recordedTrackedPaths(task, root, worktree),
  };
}

interface ScanState {
  root: string;
  limits: ChangeReadLimits;
  protectedPaths: readonly string[];
  files: string[];
  visited: number;
  limited: boolean;
}

async function scanDirectory(state: ScanState, directory: string, rel: string, depth: number) {
  if (depth > state.limits.maxDepth) {
    state.limited = true;
    return;
  }
  let handle;
  try {
    handle = await opendir(directory);
  } catch {
    if (!rel) throw sourceUnavailable();
    state.limited = true;
    return;
  }
  try {
    for await (const entry of handle) {
      if (state.visited >= state.limits.maxEntries) {
        state.limited = true;
        break;
      }
      state.visited++;
      const name = entry.name;
      // .git/.pidone are never part of a Change. Other unrepresentable names
      // are skipped but make the result partial rather than silently complete.
      if (name === ".git" || name === ".pidone") continue;
      if (!canListName(name)) {
        state.limited = true;
        continue;
      }
      const childRel = rel ? `${rel}/${name}` : name;
      if (childRel.length > 4096) {
        state.limited = true;
        continue;
      }
      const child = join(directory, name);
      let info;
      try { info = await lstat(child); }
      catch { state.limited = true; continue; }
      if (info.isSymbolicLink()) continue;
      let actual: string;
      try { actual = await realpath(child); }
      catch { state.limited = true; continue; }
      if (!isWithin(state.root, actual)) {
        state.limited = true;
        continue;
      }
      if (isProtected(child, state.root, state.protectedPaths)) continue;
      if (info.isDirectory()) {
        await scanDirectory(state, child, childRel, depth + 1);
      } else if (info.isFile()) {
        state.files.push(childRel);
      }
    }
  } catch {
    // A directory can disappear or lose access while it is being walked. Keep
    // what was actually read and mark the listing as partial.
    state.limited = true;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** List a server-resolved source. The result only contains relative paths. */
export async function listChangeDirectory(
  source: ChangeSource,
  options: ChangeReaderOptions = {},
): Promise<ChangeDirectory> {
  const root = await checkedSourceRoot(await regularRoot(source.root), options);
  const state: ScanState = {
    root,
    limits: limitsFor(options),
    protectedPaths: options.protectedPaths ?? [],
    files: [],
    visited: 0,
    limited: false,
  };
  await scanDirectory(state, root, "", 0);
  const files = [...new Set(state.files)]
    .sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
    .map(path => ({ path }));
  const listed = new Set(files.map(file => file.path));
  const protectedPaths = options.protectedPaths ?? [];
  const tracked = (source.trackedPaths ?? []).filter(path =>
    safeRelative(path) &&
    !isProtected(join(root, path), root, protectedPaths));
  const trackedPath = tracked.find(path => listed.has(path)) ?? tracked[0] ?? null;
  return {
    source: source.source,
    version: source.version,
    files,
    trackedPath,
    limited: state.limited,
    ...(source.legacy ? { legacy: true } : {}),
  };
}

function unavailable(path: string, reason: "unsupported" | "too-large" | "unreadable"): ChangeFile {
  return { path, kind: "unavailable", reason };
}

function imageMime(path: string) {
  const match = /\.[^.]+$/.exec(path.toLowerCase());
  return match ? imageMimeTypes[match[0]] : undefined;
}

function isImage(mimeType: string, bytes: Buffer) {
  if (mimeType === "image/png")
    return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mimeType === "image/jpeg")
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "image/gif")
    return bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("latin1"));
  if (mimeType === "image/webp")
    return bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
      bytes.subarray(8, 12).toString("latin1") === "WEBP";
  return false;
}

/**
 * Read an authorized Change path. Paths are checked segment by segment, the
 * final file is opened without following links, and content bytes stay
 * unavailable when they contain a registered secret.
 */
export async function readChangeEntry(
  source: ChangeSource,
  path: string,
  version?: string,
  options: ChangeReaderOptions = {},
): Promise<ChangeReadEntry> {
  if (version !== undefined && version !== source.version) throw staleVersion();
  const segments = changePathSegments(path);
  const rel = segments.join("/");
  const root = await checkedSourceRoot(await regularRoot(source.root), options);
  const limits = limitsFor(options);
  const protectedPaths = options.protectedPaths ?? [];

  let target = root;
  for (let index = 0; index < segments.length; index++) {
    target = join(target, segments[index]!);
    let info;
    try { info = await lstat(target); }
    catch { return { file: unavailable(rel, "unreadable") }; }
    if (info.isSymbolicLink()) return { file: unavailable(rel, "unsupported") };
    if (index < segments.length - 1) {
      if (!info.isDirectory()) return { file: unavailable(rel, "unsupported") };
    } else if (!info.isFile()) {
      return { file: unavailable(rel, "unsupported") };
    }
    let actual: string;
    try { actual = await realpath(target); }
    catch { return { file: unavailable(rel, "unreadable") }; }
    if (!isWithin(root, actual)) return { file: unavailable(rel, "unreadable") };
    if (isProtected(target, root, protectedPaths))
      return { file: unavailable(rel, "unreadable") };
  }

  let handle;
  try {
    handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return { file: unavailable(rel, "unreadable") };
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return { file: unavailable(rel, "unsupported") };
    const mimeType = imageMime(rel);
    const maxBytes = mimeType ? limits.maxImageBytes : limits.maxTextBytes;
    if (info.size > maxBytes) return { file: unavailable(rel, "too-large") };
    // Read at most one byte beyond the limit so a file growing concurrently is
    // still rejected instead of being silently truncated.
    const buffer = Buffer.alloc(maxBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > maxBytes) return { file: unavailable(rel, "too-large") };
    const bytes = buffer.subarray(0, size);

    if (mimeType) {
      if (!isImage(mimeType, bytes)) return { file: unavailable(rel, "unsupported") };
      return {
        file: { path: rel, kind: "image", mimeType, base64: bytes.toString("base64") },
        bytes,
      };
    }

    if (bytes.includes(0)) return { file: unavailable(rel, "unsupported") };
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return { file: unavailable(rel, "unsupported") };
    }
    const markdown = /\.(?:md|markdown)$/i.test(rel);
    return {
      file: { path: rel, kind: markdown ? "markdown" : "text", content },
      bytes,
    };
  } catch {
    return { file: unavailable(rel, "unreadable") };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export async function readChangeFile(
  source: ChangeSource,
  path: string,
  version?: string,
  options: ChangeReaderOptions = {},
) {
  return (await readChangeEntry(source, path, version, options)).file;
}

/** List the Change recorded on this Task. */
export async function listTaskChangeDirectory(
  task: TaskChangeRecord,
  options: ChangeReaderOptions = {},
) {
  const source = await taskChangeSource(task);
  return listChangeDirectory(source, { ...options, sourceParent: source.worktree });
}

/** Read a file only when its version still identifies this Task's current source. */
export async function readTaskChangeFile(
  task: TaskChangeRecord,
  path: string,
  version: string,
  options: ChangeReaderOptions = {},
) {
  const source = await taskChangeSource(task);
  return readChangeFile(source, path, version, { ...options, sourceParent: source.worktree });
}

/** SHA-256 for proposal snapshot entries and integrity checks. */
export function changeFileDigest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}
