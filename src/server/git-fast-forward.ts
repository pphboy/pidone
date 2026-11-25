// Apply to a named branch with an expected old value. A plain "git merge"
// operates on whatever HEAD points to when the child process finally runs.
import { randomUUID } from "node:crypto";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import type { BigIntStats } from "node:fs";
import { createReadStream } from "node:fs";
import { copyFile, open, rename, rm, unlink, lstat, writeFile, mkdtemp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);

export class CheckoutChanged extends Error {}
export class LocalWorkConflict extends Error {}
export class CheckoutRetainedPaths extends Error {
  constructor(readonly paths: string[], cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`已保留本地改动涉及的路径：${paths.join("、")}\n${reason}`, { cause });
  }
}

async function statIfPresent(path: string | Buffer) {
  try { return await lstat(path); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw error;
  }
}

async function worktreeStat(path: Buffer) {
  try { return await lstat(path, { bigint: true }); }
  catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
  }
}

async function stopGitTree(child: ChildProcess) {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === "win32") {
    const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    try { await exec(taskkill, ["/pid", String(pid), "/T", "/F"]); }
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
  // A driver can close its pipes and outlive git. Allow it to finish its TERM
  // handler, then kill any remaining members even if the Git parent has exited.
  const deadline = Date.now() + 1500;
  while (send(0)) {
    if (Date.now() >= deadline) { send("SIGKILL"); break; }
    await delay(25);
  }
}

function manageGit(child: ChildProcess, signal?: AbortSignal) {
  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping ??= stopGitTree(child);
    void stopping.catch(() => {}); // Joined by release before the index is unlocked.
  };
  signal?.addEventListener("abort", stop, { once: true });
  return {
    stop,
    release() {
      signal?.removeEventListener("abort", stop);
      return stopping;
    },
  };
}

async function gitOutput(cwd: string, args: string[], env: NodeJS.ProcessEnv, signal?: AbortSignal, input?: Buffer) {
  signal?.throwIfAborted();
  const child = spawn("git", args, { cwd, env, detached: process.platform !== "win32" });
  const managed = manageGit(child, signal);
  let truncated = false;
  const collect = (stream: Readable) => {
    const chunks: Buffer[] = [];
    let length = 0;
    stream.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length <= 16 * 1024 * 1024) chunks.push(chunk);
      else { truncated = true; managed.stop(); }
    });
    return chunks;
  };
  const stdout = collect(child.stdout), stderr = collect(child.stderr);
  const closed = new Promise<number | null>((resolve, reject) => {
    child.once("close", resolve);
    child.once("error", reject);
  });
  child.stdin.on("error", () => {}); // Git may reject its arguments before reading stdin.
  child.stdin.end(input);
  try {
    const code = await closed;
    signal?.throwIfAborted();
    if (truncated) throw new Error("Git 命令输出超出缓冲区限制");
    if (code !== 0) throw new Error(Buffer.concat(stderr).toString().trim() || `Git 命令退出码 ${code}`);
    return Buffer.concat(stdout);
  } finally { await managed.release(); }
}

function pathCommands(signal?: AbortSignal, options: string[] = [], gitEnv = process.env) {
  return async (cwd: string, index: string, args: string[], input?: string[] | Buffer, env?: NodeJS.ProcessEnv) => {
    const data = Array.isArray(input) ? Buffer.from(input.join("\0") + "\0", "latin1") : input;
    // Keep Git's NUL-separated names byte-exact for use in literal pathspecs.
    const output = await gitOutput(cwd, [...options, ...args], { ...gitEnv, GIT_INDEX_FILE: index, ...env }, signal, data);
    const stdout = output.toString("latin1");
    return stdout ? stdout.replace(/\0$/, "").split("\0") : [];
  };
}
const gitPaths = pathCommands();

interface FileBackup {
  name: string;
  file: Buffer;
  backup: string;
  original: BigIntStats;
}

interface FilteredUpdate extends FileBackup {
  incoming: Buffer;
  installed?: BigIntStats;
}

function sameFileVersion(first: BigIntStats, second: BigIntStats | undefined) {
  return second?.dev === first.dev && second.ino === first.ino && second.ctimeNs === first.ctimeNs;
}

const bytePath = (dir: string, name: string) => Buffer.concat([Buffer.from(dir + "/"), Buffer.from(name, "latin1")]);
// hash-object --stdin-paths and objects/info/alternates accept C-quoted paths.
const quotedPath = (path: string) => '"' + path.replace(/["\\\x00-\x1f\x7f-\xff]/g,
  ch => "\\" + ch.charCodeAt(0).toString(8).padStart(3, "0")) + '"';

async function checkEncodingResult(trace: string) {
  // Git can emit an encoding error and write the original UTF-8 bytes while
  // returning success. Check checkout-index's own structured errors, leaving
  // progress and diagnostics from external filters to the filter itself.
  const input = createReadStream(trace);
  const lines = createInterface({ input, crlfDelay: Infinity });
  let checkoutSession: string | undefined;
  try {
    for await (const line of lines) {
      const event = JSON.parse(line) as { sid: string; event: string; msg?: string };
      checkoutSession ??= event.sid;
      if (event.sid === checkoutSession && event.event === "error")
        throw new Error(event.msg || "Git 无法转换候选文件的工作区编码");
    }
  } finally {
    lines.close();
    input.destroy();
  }
}

// Git may unlink an old file before running its smudge driver. Materialize
// replacements separately and stage their entries in the private index so
// the subsequent merge uses these bytes without invoking the driver again.
async function filteredReplacements(cwd: string, index: string, oldSha: string, candidate: string, affected: string[], gitPaths: ReturnType<typeof pathCommands>) {
  const entries = await gitPaths(cwd, index, ["diff-index", "--cached", "--diff-filter=MT", "--no-renames", "--raw", "-z", candidate]);
  const modified = new Set<string>();
  for (let i = 0; i < entries.length; i += 2) {
    // diff-index compares the candidate (first mode) to the pre-delivery index.
    if (/^:100(644|755) /.test(entries[i]!)) modified.add(entries[i + 1]!);
  }
  const replacing = affected.filter(path => modified.has(path));
  if (!replacing.length) return;
  const candidateIndex = index + ".candidate";
  let dir: string | undefined;
  try {
    // The checkout uses the merged index (including unrelated user staging)
    // first, then falls back to working .gitattributes absent from that index.
    await gitPaths(cwd, index, ["read-tree", "-i", "-m", "--index-output=" + candidateIndex, oldSha, candidate]);
    const attrSpec = ["--", ".gitattributes", ":(glob)**/.gitattributes"];
    const indexed = new Set(await gitPaths(cwd, candidateIndex, ["ls-files", "-z", ...attrSpec]));
    const removed = new Set(await gitPaths(cwd, index, ["diff-index", "--cached", "--diff-filter=A", "--no-renames", "--name-only", "-z", candidate, ...attrSpec]));
    const fallback = new Map<string, boolean>();
    for (const name of replacing) {
      let prefix = "";
      for (const part of name.split("/")) {
        const attr = prefix + ".gitattributes";
        if (!indexed.has(attr) && !removed.has(attr) && !fallback.has(attr))
          fallback.set(attr, (await statIfPresent(bytePath(cwd, attr)))?.isFile() === true);
        prefix += part + "/";
      }
    }
    const diskAttrs = [...fallback].filter(([, present]) => present).map(([path]) => path);
    const env: NodeJS.ProcessEnv = {};
    if (diskAttrs.length) {
      // Add only the working files Git would read as fallback. Their blobs
      // and synthetic tree belong to this checkout, never to the repository.
      dir = await mkdtemp(join(cwd, ".pidone-checkout-"));
      env.GIT_OBJECT_DIRECTORY = join(dir, "objects");
      const info = join(env.GIT_OBJECT_DIRECTORY, "info");
      await mkdir(info, { recursive: true });
      const [objects] = await gitPaths(cwd, index, ["rev-parse", "--path-format=absolute", "--git-path", "objects"]);
      await writeFile(join(info, "alternates"), quotedPath(objects!.replace(/\n$/, "")) + "\n", "latin1");
      const paths = Buffer.from(diskAttrs.map(quotedPath).join("\n") + "\n", "latin1");
      const [hashes] = await gitPaths(cwd, candidateIndex, ["hash-object", "--no-filters", "-w", "--stdin-paths"], paths, env);
      const records = hashes!.trim().split("\n").map((oid, i) => `100644 ${oid}\t${diskAttrs[i]}`);
      await gitPaths(cwd, candidateIndex, ["update-index", "-z", "--index-info"], records, env);
    }
    const attrs = await gitPaths(cwd, candidateIndex, ["check-attr", "--cached", "-z", "--stdin", "filter", "working-tree-encoding"], replacing, env);
    const convert = new Set<string>();
    let encoded = false;
    for (let i = 0; i < attrs.length; i += 3) {
      const value = attrs[i + 2];
      if (!value || value === "unspecified" || value === "unset") continue;
      convert.add(attrs[i]!);
      if (attrs[i + 1] === "working-tree-encoding") encoded = true;
    }
    const filtered = [...convert];
    if (!filtered.length) {
      if (dir) await rm(dir, { recursive: true, force: true });
      return;
    }

    dir ??= await mkdtemp(join(cwd, ".pidone-checkout-"));
    const updates: FilteredUpdate[] = [];
    for (const name of filtered) {
      const file = bytePath(cwd, name);
      const original = await lstat(file, { bigint: true });
      if (!original.isFile()) throw new LocalWorkConflict("无法安全替换过滤文件：" + Buffer.from(name, "latin1").toString());
      const backup = join(dir, "original-" + updates.length);
      await copyFile(file, backup);
      updates.push({ name, file, incoming: bytePath(join(dir, "converted"), name), backup, original });
    }
    const checkout = ["checkout-index", "--prefix=" + join(dir, "converted") + "/", "-z", "--stdin"];
    const [tree] = await gitPaths(cwd, candidateIndex, ["write-tree"], undefined, env);
    const checkoutEnv = { ...env, GIT_ATTR_SOURCE: tree!.trim() };
    const trace = encoded ? join(dir, "checkout.trace") : undefined;
    await gitPaths(cwd, candidateIndex, checkout, filtered,
      trace ? { ...checkoutEnv, GIT_TRACE2_EVENT: trace } : checkoutEnv);
    if (trace) await checkEncodingResult(trace);
    await gitPaths(cwd, index, ["--literal-pathspecs", "restore", "--source", candidate, "--staged",
      "--pathspec-from-file=-", "--pathspec-file-nul"], filtered);
    return { dir, updates };
  } catch (error) {
    if (dir) await rm(dir, { recursive: true, force: true });
    throw error;
  } finally { await rm(candidateIndex, { force: true }); }
}

async function installFiltered(update: FilteredUpdate) {
  const incoming = await lstat(update.incoming, { bigint: true });
  if (!sameFileVersion(update.original, await worktreeStat(update.file)))
    throw new LocalWorkConflict("过滤文件在交付期间已变化：" + Buffer.from(update.name, "latin1").toString());
  await rename(update.incoming, update.file);
  update.installed = incoming;
}

async function undoFiltered(updates: FilteredUpdate[]) {
  const restored = new Set<string>();
  for (const { name, file, backup, installed } of updates) {
    if (!installed) continue;
    const current = await worktreeStat(file);
    // Rename preserves the incoming inode and mtime. A later replacement,
    // edit, chmod, or deletion remains owned by the user.
    if (current && current.ino === installed.ino && current.dev === installed.dev && current.mode === installed.mode &&
        current.mtimeNs === installed.mtimeNs && current.size === installed.size) {
      await rename(backup, file);
      restored.add(name);
    }
  }
  return restored;
}

async function prepareRecovery(cwd: string, index: string, candidate: string, affected: string[], filtered: FilteredUpdate[], paths: ReturnType<typeof pathCommands>) {
  const keys = await paths(cwd, index, ["config", "--null", "--name-only", "--list"]);
  const drivers = new Set(keys.flatMap(key => /^filter\.(.+)\.(?:process|clean|smudge|required)$/s.exec(key)?.[1] ?? []));
  const options = [...drivers].flatMap(driver => [
    "-c", `filter.${driver}.process=`, "-c", `filter.${driver}.clean=`,
    "-c", `filter.${driver}.smudge=`, "-c", `filter.${driver}.required=false`,
  ]);
  const backups: FileBackup[] = [];
  let dir: string | undefined;

  // Git can change checkout bytes with built-in conversion or external drivers.
  // Save affected regular files from disk so rollback can restore their exact bytes.
  const changed = new Set(affected);
  const converted = new Set(filtered.map(update => update.name));
  const diff = await paths(cwd, index, ["diff-index", "--cached", "--no-renames", "--raw", "-z", candidate]);
  try {
    for (let i = 0; i < diff.length; i += 2) {
      const name = diff[i + 1]!;
      if (!/^:\d{6} 100(644|755) /.test(diff[i]!) || !changed.has(name) || converted.has(name)) continue;
      const file = bytePath(cwd, name);
      const original = await worktreeStat(file);
      if (!original?.isFile()) continue;
      dir ??= await mkdtemp(join(cwd, ".pidone-checkout-"));
      const backup = join(dir, String(backups.length));
      await copyFile(file, backup);
      backups.push({ name, file, backup, original });
    }
    return { options, backups, dir };
  } catch (error) {
    if (dir) await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

const changedPaths = (cwd: string, index: string, from: string, to: string, paths = gitPaths) =>
  paths(cwd, index, ["diff-tree", "-r", "--name-only", "--no-renames", "-z", from, to]);

async function locallyChangedPaths(cwd: string, index: string, changed: string[], staged: string[] = [], paths = gitPaths) {
  const entries = staged.concat(await paths(cwd, index, ["ls-files", "--modified", "--others", "--directory", "-z"]));
  const result = [];
  for (const path of changed) {
    if (entries.some(entry => entry === path || entry.startsWith(path + "/") || path.startsWith(entry + "/"))) {
      result.push(path);
      continue;
    }
    // Git collapses an untracked subtree to "dir/". Check the actual path
    // without following symlinks or walking unrelated directories.
    if (!entries.some(entry => entry.endsWith("/") && path.startsWith(entry))) continue;
    let prefix = "";
    for (const part of path.split("/")) {
      prefix = prefix ? prefix + "/" + part : part;
      const stat = await statIfPresent(Buffer.concat([Buffer.from(cwd + "/"), Buffer.from(prefix, "latin1")]));
      if (!stat) break;
      if (!stat.isDirectory() || prefix === path) {
        result.push(path);
        break;
      }
    }
  }
  return result;
}

/** Both indexes are private. Reverse only the difference between them, so a
 * user entry that already matched the delivery also survives a failed publish. */
async function undoCheckout(
  cwd: string, originalIndex: string, checkoutIndex: string, filtered: FilteredUpdate[],
  restored: Set<string>, recovery: Awaited<ReturnType<typeof prepareRecovery>>, gitEnv: NodeJS.ProcessEnv,
) {
  const paths = pathCommands(undefined, recovery.options, gitEnv);
  const git = (index: string, args: string[]) => paths(cwd, index, args);
  const tree = async (index: string) => (await git(index, ["write-tree"]))[0]!.trim();
  const original = await tree(originalIndex);
  const checkout = await tree(checkoutIndex);
  if (original === checkout) return [];

  const changed = await changedPaths(cwd, checkoutIndex, original, checkout, paths);
  const preserved = await locallyChangedPaths(cwd, checkoutIndex, changed, [], paths);
  // A partial checkout can also leave a path at its original value. Skip it
  // in the reverse checkout, but only report edits that differ from both trees.
  const potentiallyEdited = preserved.filter(name => !restored.has(name));
  const edits = new Set(potentiallyEdited.length ? await locallyChangedPaths(cwd, originalIndex, potentiallyEdited, [], paths) : []);
  const skip = new Set([...preserved, ...filtered.map(update => update.name)]);
  const changedSet = new Set(changed);

  let target = original;
  if (skip.size) {
    // Keep these entries at the checkout version in the reverse two-tree
    // merge. Git will leave their current working files alone.
    const pathspec = originalIndex + ".paths";
    try {
      await writeFile(pathspec, [...skip].join("\0") + "\0", "latin1");
      await git(originalIndex, ["--literal-pathspecs", "restore", "--staged", "--source", checkout,
        "--pathspec-from-file", pathspec, "--pathspec-file-nul"]);
      target = await tree(originalIndex);
    } finally { await rm(pathspec, { force: true }); }
  }
  await git(checkoutIndex, ["read-tree", "-m", "-u", checkout, target]);

  const backups = recovery.backups.filter(({ name }) => changedSet.has(name) && !skip.has(name));
  if (backups.length) {
    // Git restored the paths without drivers. Replace its checkout bytes with
    // the saved worktree bytes only while those paths still match its result.
    const states = await Promise.all(backups.map(({ file }) => worktreeStat(file)));
    const modified = new Set(await locallyChangedPaths(cwd, checkoutIndex, backups.map(({ name }) => name), [], paths));
    for (const [i, { name, file, backup }] of backups.entries()) {
      const before = states[i];
      if (modified.has(name) || !before?.isFile() || !sameFileVersion(before, await worktreeStat(file))) {
        edits.add(name);
      } else {
        await rename(backup, file);
      }
    }
  }
  return [...edits].map(path => Buffer.from(path, "latin1").toString());
}

/** privateGitDir belongs to a detached worktree at oldSha. Git uses its
 * detached HEAD for checkout, so the only real branch write is the CAS below. */
export async function applyToBranch(
  cwd: string, privateGitDir: string, branch: string, oldSha: string, newSha: string, signal: AbortSignal,
  env?: NodeJS.ProcessEnv,
) {
  const gitEnv = { ...process.env, ...env };
  let prepareSignal: AbortSignal | undefined = signal;
  const preparePaths = pathCommands(signal, [], gitEnv);
  const git = async (args: string[], env = gitEnv) =>
    (await gitOutput(cwd, args, env, prepareSignal)).toString().trim();
  if (![oldSha, newSha].every(oid => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)))
    throw new Error("交付版本无效");
  const ref = `refs/heads/${branch}`;
  await git(["check-ref-format", ref]);
  await git(["merge-base", "--is-ancestor", oldSha, newSha]);
  const gitDir = await git(["rev-parse", "--absolute-git-dir"]);
  const index = await git(["rev-parse", "--path-format=absolute", "--git-path", "index"]);
  const lock = index + ".lock";
  signal.throwIfAborted();
  const owned = await open(lock, "wx");
  const nextIndex = index + ".pidone-" + randomUUID();
  const originalIndex = nextIndex + ".original";
  const checkoutEnv = { ...gitEnv, GIT_INDEX_FILE: nextIndex };
  let filtered: Awaited<ReturnType<typeof filteredReplacements>>;
  let recovery: Awaited<ReturnType<typeof prepareRecovery>> | undefined;
  try {
    await owned.close();
    await copyFile(index, originalIndex);
    await copyFile(originalIndex, nextIndex);
    // A split index references files relative to its original gitdir. Expand
    // this private copy before using it with the detached checkout.
    if (await git(["rev-parse", "--shared-index-path"], checkoutEnv))
      await git(["-c", "core.splitIndex=false", "update-index", "--no-split-index"], checkoutEnv);
    // Preserve repository operations which the detached checkout cannot see.
    for (const name of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer"]) {
      if (await statIfPresent(join(gitDir, name))) throw new Error("项目仍在处理其他 Git 操作：" + name);
    }
    signal.throwIfAborted();
    const grouped = process.platform !== "win32";
    const tx = spawn("git", ["update-ref", "-m", "PiDone: apply verified delivery", "--stdin"],
      { cwd, env: gitEnv, detached: grouped });
    const output = createInterface({ input: tx.stdout })[Symbol.asyncIterator]();
    let diagnostic = "";
    tx.stderr.on("data", data => { diagnostic = (diagnostic + data).slice(-3000); });
    // Early exits (for example an invalid old value) also close the input pipe.
    tx.stdin.on("error", () => {});
    const closed = new Promise<number | null>((resolve, reject) => {
      tx.once("error", reject);
      tx.once("close", resolve);
    });
    void closed.catch(() => {});
    const transaction = manageGit(tx, signal);
    try {
      tx.stdin.write(`start\nupdate ${ref} ${newSha} ${oldSha}\nprepare\n`);
      if ((await output.next()).value !== "start: ok" || (await output.next()).value !== "prepare: ok") {
        tx.stdin.end();
        await closed;
        throw new Error(diagnostic || "无法锁定目标版本");
      }
      if (await git(["symbolic-ref", "-q", "HEAD"]).catch(() => "") !== ref) throw new CheckoutChanged();
      // A missing tracked file or an ignored file with the candidate bytes
      // must not later be mistaken for a partial write by this checkout.
      const affected = await changedPaths(cwd, nextIndex, oldSha, newSha, preparePaths);
      const staged = await preparePaths(cwd, nextIndex, ["diff-index", "--cached", "--no-renames", "--name-only", "-z", oldSha]);
      const checkLocalWork = async () => {
        const existing = await locallyChangedPaths(cwd, originalIndex, affected, staged, preparePaths);
        if (existing.length) {
          const needsWrite = new Set(await preparePaths(cwd, originalIndex, ["diff-index", "--cached", "--no-renames", "--name-only", "-z", newSha]));
          const overlap = existing.find(path => needsWrite.has(path));
          if (overlap) throw new LocalWorkConflict("交付涉及本地改动：" + Buffer.from(overlap, "latin1").toString());
        }
      };
      await checkLocalWork();
      await git(["read-tree", "-n", "-m", "-u", oldSha, newSha], checkoutEnv);
      filtered = await filteredReplacements(cwd, nextIndex, oldSha, newSha, affected, preparePaths);
      recovery = await prepareRecovery(cwd, originalIndex, newSha, affected, filtered?.updates ?? [], preparePaths);
      if (filtered || recovery.backups.length) await checkLocalWork();
      for (const { name, file, original } of recovery.backups) {
        if (!sameFileVersion(original, await worktreeStat(file)))
          throw new LocalWorkConflict("文件在准备回退期间已变化：" + Buffer.from(name, "latin1").toString());
      }
      signal.throwIfAborted();
      let indexPublished = false;
      let checkoutFinished = false;
      try {
        for (const update of filtered?.updates ?? []) await installFiltered(update);
        // Git can run filters during checkout. Keep it cancellable while the
        // real index and branch are unpublished and the checkout can be undone.
        await git(["--git-dir", privateGitDir, "--work-tree", cwd, "-c", "core.splitIndex=false", "merge",
          "--ff-only", "--no-autostash", "--no-overwrite-ignore", newSha],
          checkoutEnv);
        checkoutFinished = true;
        signal.throwIfAborted();
        transaction.release();
        prepareSignal = undefined;
        await rename(nextIndex, index);
        indexPublished = true;
        tx.stdin.end("commit\n");
        if (await closed !== 0) throw new Error(diagnostic || "无法确认目标版本更新");
      } catch (error) {
        // Recovery must run even when the checkout was interrupted by a stop.
        prepareSignal = undefined;
        if (!tx.stdin.writableEnded) tx.stdin.end();
        await closed;
        if (await git(["rev-parse", ref]) === oldSha && await git(["symbolic-ref", "-q", "HEAD"]) === ref) {
          if (indexPublished) {
            try { await copyFile(index, nextIndex); }
            finally { await rename(originalIndex, index); }
            await copyFile(index, originalIndex);
          }
          const restored = await undoFiltered(filtered?.updates ?? []);
          if (!checkoutFinished) {
            // Git may have written files before it finished its private index.
            // Reconstruct the expected index after the checkout has stopped.
            await rm(nextIndex + ".lock", { force: true });
            await copyFile(originalIndex, nextIndex);
            await git(["read-tree", "-i", "-m", oldSha, newSha], checkoutEnv);
            await git([...recovery.options, "update-index", "-q", "--refresh"], checkoutEnv);
          }
          const preserved = await undoCheckout(cwd, originalIndex, nextIndex, filtered?.updates ?? [], restored, recovery, gitEnv);
          if (preserved.length) throw new CheckoutRetainedPaths(preserved, error);
        }
        throw error;
      }
    } finally {
      if (!tx.stdin.writableEnded) tx.stdin.end(); // EOF aborts an uncommitted transaction
      try { await closed; }
      finally { await transaction.release(); }
    }
  } finally {
    try {
      if (filtered) await rm(filtered.dir, { recursive: true, force: true });
      if (recovery?.dir) await rm(recovery.dir, { recursive: true, force: true });
      await Promise.all([nextIndex, originalIndex].map(path => rm(path, { force: true })));
    }
    finally { await unlink(lock); }
  }
}
