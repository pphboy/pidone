import { createHash } from "node:crypto";
import { parse as parseYaml } from "yaml";
import { spawn, type ChildProcess } from "node:child_process";
import { access, appendFile, constants, glob, lstat, mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import { resolve, relative, isAbsolute, join, dirname, basename, sep } from "node:path";
import { AppError, errorText, newId, redactText, Store } from "./store.js";
import { ActivityOutput } from "./activity.js";
import type { ServerConfig } from "./config.js";
import type { Execution, Task, Todo } from "../shared/contracts.js";

export interface CommandResult {
  command: string;
  exitCode: number;
  output: string;
  truncated?: true;
}
interface RunningCommand {
  child: ChildProcess;
  done: Promise<CommandResult>;
  stop(): void;
}
export function within(root: string, target: string) {
  const path = resolve(root, target),
    rel = relative(resolve(root), path);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel))
    throw new AppError(400, "PATH_OUTSIDE_SCOPE", "路径超出当前工作区");
  return path;
}
export async function existingWithin(root: string, target: string) {
  const path = within(root, target);
  within(await realpath(root), await realpath(path));
  return path;
}

async function requireOpenSpecConfig(root: string) {
  const file = join(root, "openspec", "config.yaml");
  try {
    if ((await stat(file)).isFile()) {
      await access(file, constants.R_OK);
      return;
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "EACCES" && code !== "EPERM")
      throw error;
  }
  throw new AppError(400, "OPENSPEC_NOT_INITIALIZED",
    `找不到可读的 OpenSpec 配置 ${file}，请核对后重试`);
}

export class CommandRunner {
  private active = new Map<string, Set<RunningCommand>>();
  constructor(private store: Store) {}
  async run(
    taskId: string,
    cwd: string,
    command: string,
    options: {
      signal?: AbortSignal;
      timeoutMs?: number;
      env?: NodeJS.ProcessEnv;
      silent?: boolean;
      actor?: Pick<Execution, "id" | "sessionId" | "role" | "model">;
    } = {},
  ): Promise<CommandResult> {
    return this.execute(taskId, cwd, command, [], { ...options, shell: true });
  }
  async exec(
    taskId: string,
    cwd: string,
    file: string,
    args: string[],
    options: {
      signal?: AbortSignal;
      timeoutMs?: number;
      silent?: boolean;
      actor?: Pick<Execution, "id" | "sessionId" | "role" | "model">;
    } = {},
  ) {
    return this.execute(taskId, cwd, file, args, { ...options, shell: false });
  }
  private async execute(
    taskId: string,
    cwd: string,
    file: string,
    args: string[],
    options: {
      signal?: AbortSignal;
      timeoutMs?: number;
      silent?: boolean;
      env?: NodeJS.ProcessEnv;
      shell: boolean;
      actor?: Pick<Execution, "id" | "sessionId" | "role" | "model">;
    },
  ): Promise<CommandResult> {
    options.signal?.throwIfAborted();
    const display = options.shell ? file : [file, ...args].join(" ");
    const context = {
      taskId: taskId || null,
      actorId: options.actor?.id,
      sessionId: options.actor?.sessionId,
      role: options.actor?.role,
      model: options.actor?.model,
    };
    const activityId = newId("cmd");
    const live = !options.silent
      ? new ActivityOutput(this.store, context, "tool", "命令输出", {
          activityId,
        })
      : undefined;
    if (!options.silent)
      this.store.event({
        ...context,
        kind: "tool",
        summary: redactText(`$ ${display}`),
        data: { activityId, phase: "start" },
      });
    let output = "",
      truncated = false,
      timedOut = false,
      stopped = false;
    const child = spawn(file, args, {
      cwd,
      shell: options.shell,
      detached: process.platform !== "win32",
      env: { ...process.env, ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stop = () => {
      stopped = true;
      if (!child.pid || child.exitCode !== null) return;
      try {
        if (process.platform === "win32")
          spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
        else process.kill(-child.pid, "SIGTERM");
      } catch {
        /* Already stopped. */
      }
      const escalation = setTimeout(() => {
        try {
          if (
            child.pid &&
            child.exitCode === null &&
            process.platform !== "win32"
          )
            process.kill(-child.pid, "SIGKILL");
        } catch {
          /* Already stopped. */
        }
      }, 1500);
      escalation.unref();
    };
    const onData = (chunk: string) => {
      if (output.length + chunk.length > 2_000_000) truncated = true;
      if (output.length < 2_000_000)
        output += chunk.slice(0, 2_000_000 - output.length);
      live?.append(chunk);
    };
    child.stdout?.setEncoding("utf8").on("data", onData);
    child.stderr?.setEncoding("utf8").on("data", onData);
    const done = new Promise<CommandResult>((accept) => {
      child.once("error", (error) =>
        accept({ command: display, exitCode: 127, output: errorText(error) }),
      );
      child.once("close", (code) =>
        accept({
          command: display,
          exitCode: timedOut ? 124 : stopped ? 130 : (code ?? 1),
          output: output.trim(),
          ...(truncated ? { truncated: true as const } : {}),
        }),
      );
    });
    const entry = { child, done, stop };
    const entries = this.active.get(taskId) ?? new Set<RunningCommand>();
    entries.add(entry);
    this.active.set(taskId, entries);
    const onAbort = () => stop();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const timeout = options.timeoutMs === undefined ? undefined : setTimeout(() => {
      timedOut = true;
      stop();
    }, options.timeoutMs);
    try {
      const result = await done;
      live?.flush();
      if (!options.silent)
        this.store.event({
          ...context,
          kind: result.exitCode === 0 ? "tool" : "error",
          summary:
            result.exitCode === 130
              ? "命令已停止（退出 130）"
              : result.exitCode === 124
                ? "命令超时（退出 124）"
                : `命令退出 ${result.exitCode}`,
          data: {
            activityId,
            phase: "end",
            streamed: live?.emitted,
            command: redactText(display),
            exitCode: result.exitCode,
            output: redactText(result.output).slice(-16_000),
          },
        });
      return result;
    } finally {
      live?.flush();
      if (timeout) clearTimeout(timeout);
      options.signal?.removeEventListener("abort", onAbort);
      entries.delete(entry);
      if (!entries.size) this.active.delete(taskId);
    }
  }
  async abort(taskId: string) {
    const entries = [...(this.active.get(taskId) ?? [])];
    for (const entry of entries) entry.stop();
    await Promise.all(entries.map((e) => e.done));
  }
  async close() {
    await Promise.all([...this.active.keys()].map((id) => this.abort(id)));
  }
}

// Match OpenSpec's parseLocatedTaskLines for both live files and archived Cards.
// A link bullet (including a one-character label) is not a checkbox.
const taskLine = /^\s*(?:[-*+]|\d{1,9}[.)])\s*\[(?:\s*([^\]\s]?)\s*\](?![([])|\s+\])\s*(.*)/;
const paragraphBreak = /^\s*(?:$|#{1,6}(?:\s|$)|`{3}|~{3}|>|<[!?]|(?:=+|-+)$|([-*_])(?:\s*\1){2,}\s*$|(?:[-*+]|\d{1,9}[.)])(?:\s|$))/;
function trackedTodos(content: string, file: string): Todo[] {
  const todos: Todo[] = [];
  let current: Todo | undefined;
  for (const line of content.split(/\r?\n/)) {
    const match = taskLine.exec(line);
    if (match) {
      current = { id: `${file}:${todos.length + 1}`, text: match[2]!.trim(), done: match[1]?.toLowerCase() === "x" };
      todos.push(current);
    } else if (current && !paragraphBreak.test(line)) {
      current.text = [current.text.replace(/(?<!\\)\\$/, "").trimEnd(), line.trim()].filter(Boolean).join(" ");
    } else {
      current = undefined;
    }
  }
  return todos;
}

type WorkflowSchema = {
  artifacts: { id: string; generates: string; instruction?: string }[];
  apply?: { tracks?: string | null };
};
type ProjectGit = (args: string[], allowedExitCode?: number, signal?: AbortSignal) => Promise<string>;

// OpenSpec 2 expresses conditional creation in the artifact instruction. Look
// for an instruction about creating the design itself, not conditions on its contents.
function designIsConditional(instruction = "") {
  const lines = instruction.split(/\r?\n/).map(line => line.replace(/[`*]/g, "").trim());
  // A rule for a section (e.g. "Include diagrams only if ...") cannot waive the artifact.
  const creation = /^(?:when to |only )?(?:create|include|write)\s+(?:(?:a|the|this)\s+)?(?:technical\s+)?design(?:\.md|\s+document)?\b/i;
  const optional = /^(?:(?:a|the|this)\s+)?(?:design(?:\.md|\s+document)?|this artifact)\s+is\s+optional\b/i;
  const mandatory = /^(?:always (?:create|include|write) (?:a |the |this )?design\b|(?:the |this )?design(?:\.md| document)? is (?:mandatory|always required)\b)/i;
  if (lines.some(line => mandatory.test(line))) return false;
  return lines.some(line => {
    if (optional.test(line)) return true;
    const subject = creation.exec(line);
    if (!subject) return false;
    const condition = line.slice(subject[0].length).trim();
    return /^(?:\(create\s+)?only\s+(?:if|when)\b/i.test(condition) ||
      (/^only\s/i.test(line) && /^(?:if|when)\b/i.test(condition));
  });
}

// Resolve membership on each read. Only schema locations may be reused.
async function matchingFiles(root: string, pattern: string): Promise<string[]> {
  within(root, pattern);
  const canonicalRoot = await realpath(root);
  const files = new Set<string>();
  for await (const match of glob(pattern, { cwd: root })) {
    const file = within(canonicalRoot, await realpath(within(root, match)));
    if ((await stat(file)).isFile()) files.add(join(root, relative(canonicalRoot, file)));
  }
  return [...files].sort();
}

export class Engineering {
  private readonly schemaLocations = new Map<string, string>();

  async workflowSchema(task: Task, signal?: AbortSignal, resolvedName?: string): Promise<WorkflowSchema> {
    if (!task.worktree || !task.changeRoot) throw new AppError(409, "WORKSPACE_NOT_READY", "任务工作区尚未就绪");
    const root = await existingWithin(task.worktree, task.changeRoot);
    let name = resolvedName;
    if (!name) {
      const metadata = join(root, ".openspec.yaml");
      if (await exists(metadata)) {
        const file = await existingWithin(root, metadata);
        name = parseYaml(await readFile(file, "utf8"))?.schema;
      }
      if (!name) {
        const status = parseJson(await this.cli(task.id, task.worktree,
          ["status", "--change", task.changeName, "--json"], signal, true)) as { schemaName: string };
        name = status.schemaName;
      }
    }
    if (typeof name !== "string" || !name) throw new AppError(409, "PLAN_SCHEMA_UNKNOWN", "无法确定当前 change 的工作流 schema");
    const key = JSON.stringify([task.worktree, name]);
    let path = this.schemaLocations.get(key);
    if (!path || resolvedName) {
      const location = parseJson(await this.cli(task.id, task.worktree,
        ["schema", "which", name, "--json"], signal, true)) as { path: string };
      path = join(location.path, "schema.yaml");
      this.schemaLocations.set(key, path);
    }
    return parseYaml(await readFile(path, "utf8"));
  }

  async planContent(task: Task, signal?: AbortSignal): Promise<string> {
    const schema = await this.workflowSchema(task, signal);
    const root = task.changeRoot!;
    const patterns = new Set(schema.artifacts.map(item => item.generates));
    if (schema.apply?.tracks) patterns.add(schema.apply.tracks);
    const files = new Set<string>();
    for (const pattern of patterns)
      for (const path of await matchingFiles(root, pattern)) files.add(path);
    const contents: [string, string][] = [];
    for (const path of [...files].sort()) {
      const bytes = await readFile(path, { signal });
      contents.push([relative(root, path), createHash("sha256").update(bytes).digest("hex")]);
    }
    return JSON.stringify(contents);
  }

  constructor(
    readonly config: ServerConfig,
    readonly store: Store,
    readonly runner: CommandRunner,
  ) {}
  async git(taskId: string, cwd: string, args: string[], signal?: AbortSignal, allowedExitCode?: number) {
    const result = await this.runner.exec(taskId, cwd, "git", args, {
      signal,
      silent: true,
    });
    if (result.exitCode) {
      if (result.exitCode === allowedExitCode) return "";
      throw new AppError(409, "GIT_FAILED", redactText(result.output) || `Git 命令未成功（退出 ${result.exitCode}）`);
    }
    return result.output;
  }
  private async projectRepository(taskId: string, signal: AbortSignal) {
    try {
      const root = await realpath(this.config.project);
      const marker = join(root, ".git");
      const gitDir = await realpath(await this.git(taskId, root,
        ["rev-parse", "--resolve-git-dir", marker], signal));
      const backLink = join(gitDir, "gitdir");
      const linkedMarker = gitDir !== marker && await exists(backLink)
        ? await realpath(resolve(gitDir, (await readFile(backLink, "utf8")).trim()))
        : undefined;
      if (linkedMarker && linkedMarker !== marker)
        throw new Error("Git 元数据未指回绑定项目的 .git 文件");
      const git: ProjectGit = (args, allowedExitCode, commandSignal = signal) => this.git(taskId, root,
        [`--git-dir=${gitDir}`, `--work-tree=${root}`, ...args], commandSignal, allowedExitCode);

      const discovery = await this.git(taskId, root,
        ["rev-parse", "--show-toplevel", "--absolute-git-dir"], signal).catch((error: unknown) => {
        signal.throwIfAborted();
        if (!(error instanceof AppError) || error.code !== "GIT_FAILED") throw error;
        return error;
      });
      let reportedRoot: string | undefined;
      if (typeof discovery === "string") {
        const [foundRoot, foundDir] = discovery.split("\n");
        if (!foundDir || await realpath(foundDir) !== gitDir)
          throw new Error("Git 返回的元数据与项目目录中的 .git 不一致");
        if (foundRoot && await exists(foundRoot)) {
          if (await realpath(foundRoot) === root) return { root, git };
          throw new Error(`Git 工作目录指向另一个可用路径 ${foundRoot}`);
        }
        reportedRoot = foundRoot;
      }

      // Recover only a stale configured path with independent evidence of
      // ownership. A linked worktree's Git metadata links back to its .git file.
      const configuredRoot = await git(["config", "--get", "core.worktree"]).catch((error: unknown) => {
        signal.throwIfAborted();
        if (discovery instanceof AppError) throw discovery;
        throw new Error(`无法核实 Git 报告的工作目录 ${reportedRoot ?? root}`, { cause: error });
      });
      const staleRoot = resolve(gitDir, configuredRoot);
      if ((reportedRoot && resolve(reportedRoot) !== staleRoot) || await exists(staleRoot))
        throw new Error(`无法确认 Git 工作目录 ${staleRoot} 已失效`);
      if (gitDir !== marker && !linkedMarker)
        throw new Error("Git 元数据未指回绑定项目的 .git 文件");
      return { root, git };
    } catch (error) {
      signal.throwIfAborted();
      throw new AppError(400, "PROJECT_ROOT",
        `无法核对绑定项目 ${this.config.project} 的 Git 工作目录。请确认或修正 --project 指定的仓库根目录。\n${errorText(error)}`);
    }
  }
  async cli(taskId: string, cwd: string, args: string[], signal?: AbortSignal, silent = false) {
    const result = await this.runner.exec(taskId, cwd, "openspec", args, {
      // Apply instructions can include private project guidance.
      silent: silent || args[0] === "instructions",
      signal,
    });
    if (result.exitCode)
      throw new AppError(409, "OPENSPEC_FAILED", result.output);
    return result.output;
  }
  private async ignoreTaskWorktrees(git: ProjectGit) {
    const pattern = "/.pidone/worktrees/";
    const check = ["check-ignore", "--", pattern.slice(1)];
    if (await git(check, 1)) return;

    const exclude = await git(["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"]);
    const info = dirname(exclude);
    await mkdir(info, { recursive: true });
    const file = await lstat(exclude).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (await realpath(info) !== info || (file && !file.isFile()))
      throw new AppError(409, "WORKTREE_PATH", `无法在仓库本地的 ${exclude} 添加工作区忽略规则`);
    await appendFile(exclude, `\n${pattern}\n`, "utf8");
    if (!await git(check, 1))
      throw new AppError(409, "WORKTREE_PATH", "现有 Git 规则未能忽略 .pidone/worktrees/，请核对项目的忽略规则后重试");
  }
  async prepareWorkspace(taskId: string, signal: AbortSignal, legacyWorktree?: string) {
    const { root, git } = await this.projectRepository(taskId, signal);
    const baseBranch = await git(["symbolic-ref", "--short", "HEAD"]);
    const baseSha = await git(["rev-parse", "--verify", "HEAD^{commit}"]);
    await requireOpenSpecConfig(root);
    const pidone = join(root, ".pidone");
    const worktrees = join(pidone, "worktrees");
    const worktree = legacyWorktree ?? within(worktrees, taskId);
    const branch = `pidone/${taskId.toLowerCase()}`;
    const ref = `refs/heads/${branch}`;
    const workspace = { worktree, baseSha, baseBranch };
    const metadata = await realpath(await git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
    const conflicting = () => new AppError(409, "WORKTREE_PATH",
      `无法确认任务工作区 ${worktree} 与分支 ${branch} 的归属或起点，请核对后重试`);
    const registration = async (commandSignal = signal) => {
      const list = await git(["worktree", "list", "--porcelain", "-z"], undefined, commandSignal);
      return list.split("\0\0").find(entry => entry.startsWith(`worktree ${worktree}\0`))?.split("\0");
    };
    const expected = (entry: string[] | undefined) =>
      entry?.includes(`branch ${ref}`) && (legacyWorktree !== undefined || entry.includes(`HEAD ${baseSha}`));
    const verifyDirectory = async (commandSignal: AbortSignal) => {
      if (await realpath(worktree) !== worktree) throw conflicting();
      const [actualRoot, actualMetadata, actualRef] = (await this.git(taskId, worktree,
        ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--symbolic-full-name", "HEAD"],
        commandSignal)).split("\n");
      if (actualRoot !== worktree || !actualMetadata || await realpath(actualMetadata) !== metadata || actualRef !== ref)
        throw conflicting();
    };
    const verify = async () => {
      if (!expected(await registration())) throw conflicting();
      await verifyDirectory(signal);
      await requireOpenSpecConfig(worktree);
    };

    if (legacyWorktree !== undefined) {
      await verify();
      const recoveredBase = await git(["merge-base", baseSha, ref], 1);
      if (!recoveredBase) throw conflicting();
      return { workspace: { ...workspace, baseSha: recoveredBase } };
    }

    for (const directory of [pidone, worktrees]) {
      await mkdir(directory, { recursive: true });
      if (await realpath(directory) !== directory) throw conflicting();
    }
    await this.ignoreTaskWorktrees(git);
    const existingRef = await git(["rev-parse", "--verify", "--quiet", ref], 1);
    if (await exists(worktree)) {
      if (existingRef !== baseSha) throw conflicting();
      await verify();
      return { workspace };
    }
    if (existingRef && existingRef !== baseSha) throw conflicting();

    const discard = async () => {
      const cleanupSignal = new AbortController().signal;
      const entry = await registration(cleanupSignal);
      if (entry) {
        if (!expected(entry)) throw conflicting();
        if (await exists(worktree)) {
          await verifyDirectory(cleanupSignal);
          // Git worktree remove protects ordinary untracked files, but ignores
          // ignored files. Use both when deciding if our checkout is disposable.
          if (await this.git(taskId, worktree, ["status", "--porcelain", "--ignored", "--untracked-files=all"], cleanupSignal))
            throw new AppError(409, "WORKTREE_DIRTY", `工作区 ${worktree} 已有文件改动，已保留，请核对后重试`);
        }
        await git(["worktree", "remove", "--", worktree], undefined, cleanupSignal);
      } else if (await exists(worktree)) {
        throw conflicting();
      }
      if (!existingRef && await git(["rev-parse", "--verify", "--quiet", ref], 1, cleanupSignal) === baseSha)
        await git(["branch", "-d", "--", branch], undefined, cleanupSignal);
    };
    try {
      await git(existingRef
        ? ["worktree", "add", worktree, branch]
        : ["worktree", "add", "-b", branch, worktree, baseSha]);
      await verify();
    } catch (error) {
      // Git may have written the branch or checkout before returning an error.
      try {
        await discard();
      } catch (cleanupError) {
        throw new AppError(409, "WORKTREE_PREPARE_FAILED",
          `无法准备任务工作区 ${worktree}。请核对目录和 Git 分支后重试。\n${errorText(error)}\n${errorText(cleanupError)}`);
      }
      throw error;
    }
    return { workspace, discard };
  }
  async prepare(task: Task, signal: AbortSignal) {
    let worktree = task.worktree;
    if (!worktree) {
      const oldPath = within(join(this.config.dataDir, "worktrees"), task.id);
      const legacyWorktree = await exists(oldPath)
        ? within(join(await realpath(this.config.dataDir), "worktrees"), task.id)
        : undefined;
      const { workspace } = await this.prepareWorkspace(task.id, signal, legacyWorktree);
      this.store.patchTask(task.id, workspace);
      worktree = workspace.worktree;
    } else {
      await requireOpenSpecConfig(worktree);
    }
    const context = parseJson(
      await this.cli(task.id, worktree, ["context", "--json"], signal),
    ) as { root?: { path: string } };
    if (
      !context.root ||
      (await realpath(context.root.path)) !== (await realpath(worktree))
    )
      throw new AppError(
        400,
        "PLANNING_ROOT",
        "当前原型仅支持任务工作区内的 OpenSpec root",
      );
    const changeDir = join(worktree, "openspec", "changes", task.changeName);
    if (!(await exists(changeDir)))
      await this.cli(
        task.id,
        worktree,
        ["new", "change", task.changeName],
        signal,
      );
    return this.refresh(task.id, signal);
  }
  async refresh(taskId: string, signal?: AbortSignal, check: "inspect" | "ready" | "complete" = "inspect") {
    const requirePlan = check !== "inspect";
    const task = this.store.task(taskId);
    if (!task.worktree) return task;
    const status = parseJson(
      await this.cli(
        task.id,
        task.worktree,
        ["status", "--change", task.changeName, "--json"],
        signal,
      ),
    ) as {
      changeRoot: string;
      schemaName: string;
      applyRequires: string[];
      artifacts: { id: string; status: string; requires: string[] }[];
      artifactPaths: Record<
        string,
        { existingOutputPaths: string[]; resolvedOutputPath: string }
      >;
    };
    await existingWithin(task.worktree, status.changeRoot);
    if (resolve(status.changeRoot) !== join(task.worktree, "openspec/changes", task.changeName))
      throw new AppError(409, "PLANNING_ROOT", "工件位置与当前 Task 的 change 不匹配");
    const artifacts: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(status.artifactPaths))
      artifacts[key] = value.existingOutputPaths.length
        ? value.existingOutputPaths
        : value.resolvedOutputPath.includes("*")
          ? []
          : [value.resolvedOutputPath];
    const schema = await this.workflowSchema({ ...task, changeRoot: status.changeRoot }, signal, status.schemaName);
    if (requirePlan) {
      const missing = (detail: string) => new AppError(409, "PLAN_NOT_READY", `当前 Task 计划未就绪：${detail}`);
      const required = new Set(status.applyRequires);
      for (const id of required) {
        const artifact = status.artifacts.find(item => item.id === id);
        if (artifact?.status === "skipped") continue;
        const paths = status.artifactPaths[id]?.existingOutputPaths;
        if (!artifact) throw missing(id);
        for (const dependency of artifact.requires) required.add(dependency);
        if (artifact.status !== "done" || !paths?.length) {
          if (id === "design" && !paths?.length && !status.applyRequires.includes(id) &&
              designIsConditional(schema.artifacts.find(item => item.id === id)?.instruction)) continue;
          throw missing(id);
        }
        for (const path of paths) {
          const safe = await existingWithin(status.changeRoot, path);
          if (!(await readFile(safe, "utf8")).trim()) throw missing(path);
        }
      }
    }
    // status resolves every output of the tracking artifact, including files
    // whose checkboxes have no descriptions and so are absent from apply.tasks.
    const tracks = schema.apply?.tracks;
    const owner = tracks && schema.artifacts.find(item => item.generates === tracks);
    if (owner) {
      const outputs = status.artifactPaths[owner.id];
      artifacts.tasks = outputs?.existingOutputPaths.length ? outputs.existingOutputPaths :
        tracks && !/[*?{[(]/.test(tracks) ? [within(status.changeRoot, tracks)] : [];
    } else {
      artifacts.tasks = tracks ? await matchingFiles(status.changeRoot, tracks) : [];
    }
    if (requirePlan) {
      const apply = parseJson(await this.cli(taskId, task.worktree,
        ["instructions", "apply", "--change", task.changeName, "--json"], signal)) as {
          changeDir: string;
          state: string;
          progress: { total: number; complete: number; remaining: number };
          unavailableTrackingFiles?: { path: string }[];
          instruction: string;
        };
      if (resolve(apply.changeDir) !== resolve(status.changeRoot))
        throw new AppError(409, "PLANNING_ROOT", "追踪工件不属于当前 change");
      if (apply.unavailableTrackingFiles?.length)
        throw new AppError(409, "PLAN_NOT_READY", `无法读取计划文件：${apply.unavailableTrackingFiles[0]!.path}`);
      if (apply.state === "blocked")
        throw new AppError(409, "PLAN_NOT_READY", apply.instruction || "请核对当前 change 的追踪工件");
      if (check === "complete" && apply.progress.remaining !== 0)
        throw new AppError(409, "TODOS_UNFINISHED", "OpenSpec 检查项尚未全部完成，请核对实际结果后更新");
      if (!(await this.todos({ ...task, changeRoot: status.changeRoot, artifacts })).some(todo => todo.text))
        throw new AppError(409, "PLAN_NOT_READY", "请在当前 change 写入至少一条有内容的 TODO");
    }
    signal?.throwIfAborted();
    if (this.store.task(taskId).goalRevision !== task.goalRevision)
      throw new AppError(409, "STALE_GOAL", "目标版本已变化，请重新读取计划");
    return this.store.patchTask(taskId, {
      changeRoot: status.changeRoot,
      artifacts,
    });
  }
  async requirePlan(task: Task, signal: AbortSignal) {
    if (!task.worktree || !task.changeRoot)
      throw new AppError(409, "PLAN_NOT_READY", "任务工作区和 change 尚未就绪");
    // An integrated Task may need a repair after the post-merge check.
    if (task.mergeSha && dirname(task.changeRoot) === join(task.worktree, "openspec/changes/archive")) {
      await existingWithin(task.worktree, task.changeRoot);
      const suffix = `-${task.changeName}`;
      if (!basename(task.changeRoot).endsWith(suffix) ||
          (await this.git(task.id, task.worktree, ["diff", "--name-only", task.mergeSha, "--", task.changeRoot], signal)).trim())
        throw new AppError(409, "PLAN_NOT_READY", "归档工件与本任务已验证的整合版本不一致");
      if ((await this.todos(task)).some(todo => todo.text)) return;
      throw new AppError(409, "PLAN_NOT_READY", "已归档的当前计划缺少 TODO");
    }
    await this.refresh(task.id, signal, "ready");
    await this.cli(task.id, task.worktree,
      ["validate", task.changeName, "--type", "change", "--strict", "--no-interactive"], signal);
  }
  async todos(task: Task, signal?: AbortSignal): Promise<Todo[]> {
    return (await this.readChecklist(task, signal)).todos;
  }
  async readChecklist(task: Task, signal?: AbortSignal) {
    let artifacts = task.artifacts;
    const todos: Todo[] = [];
    if (!task.worktree) return { artifacts, todos };
    // Older snapshots and archived Tasks retain their recorded artifact paths.
    const activeRoot = join(task.worktree, "openspec/changes", task.changeName);
    if (task.changeRoot === activeRoot && await exists(join(task.worktree, "openspec/config.yaml"))) {
      const schema = await this.workflowSchema(task, signal);
      const tracks = schema.apply?.tracks;
      const paths = tracks ? await matchingFiles(activeRoot, tracks) : [];
      artifacts = { ...artifacts, tasks: paths };
      const owner = tracks && schema.artifacts.find(item => item.generates === tracks);
      if (owner) artifacts[owner.id] = paths;
    }
    for (const path of artifacts.tasks ?? []) {
      try {
        const safe = await existingWithin(task.worktree, path);
        if (task.changeRoot) await existingWithin(task.changeRoot, safe);
        const content = await readFile(safe, { encoding: "utf8", signal });
        todos.push(...trackedTodos(content, relative(task.worktree, path)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return { artifacts, todos };
  }
  async checkpoint(task: Task, message: string, signal?: AbortSignal) {
    if (!task.worktree)
      throw new AppError(409, "WORKSPACE_NOT_READY", "工作区尚未就绪");
    await this.git(task.id, task.worktree, ["add", "--all"], signal);
    const staged = await this.git(
      task.id,
      task.worktree,
      ["diff", "--cached", "--name-only"],
      signal,
    );
    if (staged)
      await this.git(
        task.id,
        task.worktree,
        [
          "-c",
          "user.name=PiDone",
          "-c",
          "user.email=pidone@localhost",
          "-c",
          "commit.gpgsign=false",
          "commit",
          "-m",
          message,
        ],
        signal,
      );
    const sha = await this.git(
      task.id,
      task.worktree,
      ["rev-parse", "HEAD"],
      signal,
    );
    this.store.patchTask(task.id, { commitSha: sha });
    return sha;
  }
  async integrate(taskId: string, signal: AbortSignal) {
    let task = this.store.task(taskId);
    const worktree = task.worktree;
    if (!worktree)
      throw new AppError(409, "WORKSPACE_NOT_READY", "工作区尚未就绪");
    const activeChange = join(worktree, "openspec", "changes", task.changeName);
    if (await exists(activeChange)) task = await this.refresh(taskId, signal, "complete");
    const todos = await this.todos(task);
    if (!todos.length || todos.some((t) => !t.done))
      throw new AppError(
        409,
        "TODOS_UNFINISHED",
        "OpenSpec 检查项尚未全部完成，请核对实际结果后更新",
      );
    const { git: projectGit } = await this.projectRepository(taskId, signal);
    const commonDirArgs = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
    const projectMetadata = await realpath(await projectGit(commonDirArgs));
    const taskMetadata = await realpath(await this.git(taskId, worktree, commonDirArgs, signal));
    if (projectMetadata !== taskMetadata)
      throw new AppError(409, "PROJECT_ROOT",
        "任务工作区与绑定项目的 Git 仓库不一致，请确认原项目路径后再整合");

    const sha = await this.checkpoint(
      task,
      "Complete confirmed task work",
      signal,
    );
    if (
      !this.store
        .checks(taskId)
        .some(
          (c) =>
            c.kind === "test" &&
            c.exitCode === 0 &&
            c.codeSha === sha &&
            c.goalRevision === task.goalRevision,
        )
    )
      throw new AppError(
        409,
        "CHECK_REQUIRED",
        "请先通过 run_check 验证当前提交，再请求整合",
      );
    const currentBranch = await projectGit(["symbolic-ref", "--short", "HEAD"]);
    if (currentBranch !== task.baseBranch)
      throw new AppError(
        409,
        "TARGET_CHANGED",
        "目标分支已变化，请交由 Main 确认",
      );
    if (await projectGit(["status", "--porcelain"]))
      throw new AppError(
        409,
        "PROJECT_DIRTY",
        "目标项目有未提交修改，不能覆盖用户工作",
      );
    if (await exists(activeChange)) {
      await this.cli(
        task.id,
        worktree,
        [
          "validate",
          task.changeName,
          "--type",
          "change",
          "--strict",
          "--no-interactive",
        ],
        signal,
      );
      const archived = await this.cli(
        task.id,
        worktree,
        ["archive", task.changeName, "--yes", "--json"],
        signal,
      );
      this.store.event({
        taskId,
        kind: "system",
        summary: "OpenSpec 已完成归档与规格同步",
        data: { output: archived.slice(-8000) },
      });
      const { readdir } = await import("node:fs/promises");
      const archiveBase = join(worktree, "openspec", "changes", "archive");
      const folders = (await readdir(archiveBase)).filter((name) =>
        name.endsWith(`-${task.changeName}`),
      );
      if (folders.length !== 1)
        throw new AppError(409, "ARCHIVE_UNKNOWN", "无法唯一确认归档位置");
      const changeRoot = join(archiveBase, folders[0]!);
      const artifacts = Object.fromEntries(
        Object.entries(task.artifacts).map(([key, paths]) => [
          key,
          paths.map((path) =>
            path.startsWith(activeChange + "/")
              ? join(changeRoot, relative(activeChange, path))
              : path,
          ),
        ]),
      );
      task = this.store.patchTask(taskId, { changeRoot, artifacts });
    }
    const commitSha = await this.checkpoint(
      task,
      "Archive verified task specification",
      signal,
    );
    const targetSha = await projectGit(["rev-parse", "HEAD"]);
    await this.git(
      task.id,
      task.worktree!,
      ["merge-tree", "--write-tree", targetSha, commitSha],
      signal,
    );
    await projectGit([
      "-c",
      "user.name=PiDone",
      "-c",
      "user.email=pidone@localhost",
      "-c",
      "commit.gpgsign=false",
      "merge",
      "--no-ff",
      "--no-edit",
      commitSha,
    ]);
    const mergeSha = await projectGit(["rev-parse", "HEAD"]);
    await this.git(
      task.id,
      task.worktree!,
      ["merge", "--ff-only", mergeSha],
      signal,
    );
    return this.store.patchTask(task.id, {
      mergeSha,
      commitSha: mergeSha,
      phase: "本地整合完成，等待合并后验证",
    });
  }
}
export async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
export function parseJson(text: string): unknown {
  const start = text.indexOf("{"),
    end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("命令未返回有效 JSON");
  return JSON.parse(text.slice(start, end + 1));
}
