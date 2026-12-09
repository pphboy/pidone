import { createHash, randomUUID } from "node:crypto";
import { parse as parseYaml } from "yaml";
import { spawnCommand } from "./command-process.js";
import { bundledOpenSpecEntry } from "./openspec-runtime.js";
import { executeGit, gitDiagnostic } from "./git-executor.js";
import { spawn } from "node:child_process";
import { access, appendFile, constants, copyFile, glob, link, lstat, mkdir, mkdtemp, open,
  readFile, readdir, realpath, rename, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { resolve, relative, isAbsolute, join, dirname, basename, sep } from "node:path";
import { AppError, errorText, hasRegisteredSecret, newId, redactText, Store } from "./store.js";
import type { IntegrationRecord } from "./store.js";
import { applyToBranch, CheckoutChanged, CheckoutRetainedPaths, LocalWorkConflict } from "./git-fast-forward.js";
import { ActivityOutput } from "./activity.js";
import type { ServerConfig } from "./config.js";
import type { Execution, ProposalPreview, ProposalPreviewFile, ProposalReview, Task, Todo } from "../shared/contracts.js";
import { changeSnapshotLimits } from "../shared/change-reader.js";
import { changeFileDigest, listChangeDirectory, readChangeEntry, type ChangeReaderOptions } from "./change-reader.js";

type PlanLocation = Pick<Task, "id" | "worktree" | "changeName" | "changeRoot" | "artifacts">;
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export interface CommandResult {
  command: string;
  exitCode: number;
  output: string;
  truncated?: true;
}
export class IntegrationBlocked extends AppError {
  constructor(
    code: "TARGET_CHANGED" | "TASK_SOURCE_CHANGED" | "INTEGRATION_CONFLICT" | "INTEGRATION_APPLY_BLOCKED" | "INTEGRATION_SYNC_BLOCKED"
      | "INTEGRATION_MESSAGE_INVALID" | "INTEGRATION_UNCONFIRMED" | "CHECK_REQUIRED" | "TODOS_UNFINISHED" | "PLAN_NOT_READY" | "PROJECT_ROOT",
    message: string,
    readonly nextStep: string,
    readonly diagnostic?: string,
    readonly repair: "task-source" | "workspace-conflict" | undefined = code === "INTEGRATION_CONFLICT" ? "task-source" : undefined,
  ) {
    super(409, code, message);
  }
}

const taskBranch = (taskId: string) => `pidone/${taskId.toLowerCase()}`;
const sourceChanged = (taskId: string) => new IntegrationBlocked(
  "TASK_SOURCE_CHANGED", `任务工作区的签出分支或来源版本已变化，预期分支为 ${taskBranch(taskId)}`,
  "保留当前工作区，核对任务分支及其版本后继续验证和交付",
);
const targetChanged = () => new IntegrationBlocked(
  "TARGET_CHANGED",
  "项目当前版本在准备交付时发生了变化",
  "核对实际交付目标和当前版本，再准备符合目标的结果",
);

export function mergeCommitMessageProblem(message: string): string | undefined {
  if (message.includes("\0")) return "合并提交消息含有无效的空字符";
  const lines = message.trimEnd().split(/\r?\n/);
  const header = /^[a-z][a-z0-9-]*(?:\(([^()]*)\))?!?: (\S.*)$/i.exec(lines[0]!);
  const scope = header?.[1];
  if (!header || (scope !== undefined && (!scope || scope !== scope.trim())))
    return "首行须为 type(scope): subject 或 type: subject，破坏性变更可在冒号前加 !";
  const subject = header[2]!.trimEnd();
  if ([...subject].length > 50) return "subject 最多 50 个字符";
  if (/[.。]$/.test(subject)) return "subject 末尾不得加句号";
  if (lines.length > 1 && lines[1]!.trim()) return "标题与正文或 footer 之间需要一个空行";
}

interface RunningCommand {
  done: Promise<unknown>;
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

// MinGit reports absolute Git paths with forward slashes, including in
// NUL-delimited worktree records. On POSIX keep the exact ownership check.
function sameGitPath(expected: string, reported: string) {
  return process.platform === "win32"
    ? isAbsolute(reported) && relative(expected, reported) === ""
    : expected === reported;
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
  private async track<T>(taskId: string, done: Promise<T>, stop: () => void) {
    const entry = { done, stop };
    const entries = this.active.get(taskId) ?? new Set<RunningCommand>();
    entries.add(entry);
    this.active.set(taskId, entries);
    try { return await done; }
    finally {
      entries.delete(entry);
      if (!entries.size) this.active.delete(taskId);
    }
  }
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
      env?: NodeJS.ProcessEnv;
      actor?: Pick<Execution, "id" | "sessionId" | "role" | "model">;
    } = {},
  ): Promise<CommandResult> {
    if (file === "git") {
      const stop = new AbortController();
      const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal;
      const done = executeGit(args, { cwd, env: options.env, signal, timeoutMs: options.timeoutMs }).then(result => {
        // Keep porcelain leading spaces and NUL-delimited filenames intact.
        // Success diagnostics (e.g. progress from hooks) are not protocol data.
        const stdout = result.stdout.toString().replace(/\r?\n$/, "");
        const output = result.exitCode
          ? redactText(gitDiagnostic([stdout, result.stderr.toString().trimEnd()].filter(Boolean).join("\n")))
          : stdout;
        return { command: "git", exitCode: result.exitCode, output };
      });
      return this.track(taskId, done, () => stop.abort());
    }
    if (file === "openspec") {
      options.signal?.throwIfAborted();
      const entry = bundledOpenSpecEntry();
      return this.execute(taskId, cwd, process.execPath, [entry, ...args], {
        ...options, shell: false, display: [file, ...args].join(" "),
      });
    }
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
      display?: string;
      actor?: Pick<Execution, "id" | "sessionId" | "role" | "model">;
    },
  ): Promise<CommandResult> {
    options.signal?.throwIfAborted();
    const display = options.display ?? (options.shell ? file : [file, ...args].join(" "));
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
    const child = spawnCommand(file, args, {
      cwd,
      shell: options.shell,
      detached: process.platform !== "win32",
      env: options.env,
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
    const onAbort = () => stop();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const timeout = options.timeoutMs === undefined ? undefined : setTimeout(() => {
      timedOut = true;
      stop();
    }, options.timeoutMs);
    try {
      const result = await this.track(taskId, done, stop);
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
    }
  }
  async applyBranch(taskId: string, worktree: string, privateGitDir: string, branch: string,
    expected: string, candidate: string, signal: AbortSignal, env?: NodeJS.ProcessEnv) {
    const stop = new AbortController();
    // Persist recovery details before abort() can acknowledge the stop.
    const done = applyToBranch(worktree, privateGitDir, branch, expected, candidate,
      AbortSignal.any([signal, stop.signal]), env).catch((error: unknown) => {
      if (error instanceof CheckoutRetainedPaths) {
        this.store.event({
          taskId, kind: "system", summary: `检出回退后保留了 ${redactText(branch)} 分支工作区的文件`,
          data: { output: redactText(error.paths.join("\n")) },
        });
      }
      throw error;
    });
    await this.track(taskId, done, () => stop.abort());
  }
  async abort(taskId: string) {
    const entries = [...(this.active.get(taskId) ?? [])];
    for (const entry of entries) entry.stop();
    await Promise.allSettled(entries.map((e) => e.done));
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
interface ProjectRepository {
  root: string;
  env: NodeJS.ProcessEnv;
  git: ProjectGit;
}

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
  private readonly integrationWaiters = new Map<string, Set<() => void>>();

  async workflowSchema(task: PlanLocation, signal?: AbortSignal, resolvedName?: string): Promise<WorkflowSchema> {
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

  private async planPaths(task: PlanLocation, signal?: AbortSignal) {
    const schema = await this.workflowSchema(task, signal);
    const root = task.changeRoot!;
    const patterns = new Set(schema.artifacts.map(item => item.generates));
    if (schema.apply?.tracks) patterns.add(schema.apply.tracks);
    const files = new Set<string>();
    for (const pattern of patterns)
      for (const path of await matchingFiles(root, pattern)) files.add(path);
    return [...files].sort();
  }

  async planContent(task: PlanLocation, signal?: AbortSignal): Promise<string> {
    const contents: [string, string][] = [];
    for (const path of await this.planPaths(task, signal)) {
      const bytes = await readFile(path, { signal });
      contents.push([relative(task.changeRoot!, path), digest(bytes)]);
    }
    return JSON.stringify(contents);
  }

  constructor(
    readonly config: ServerConfig,
    readonly store: Store,
    readonly runner: CommandRunner,
  ) {}
  async git(taskId: string, cwd: string, args: string[], signal?: AbortSignal, env?: NodeJS.ProcessEnv, allowedExitCode?: number) {
    const result = await this.runner.exec(taskId, cwd, "git", args, {
      signal, env,
      silent: true,
    });
    if (result.exitCode) {
      if (result.exitCode === allowedExitCode) return "";
      throw new AppError(409, "GIT_FAILED", redactText(result.output) || `Git 命令未成功（退出 ${result.exitCode}）`);
    }
    return result.output;
  }
  private async projectRepository(taskId: string, signal: AbortSignal): Promise<ProjectRepository> {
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
      const env = { GIT_DIR: gitDir, GIT_WORK_TREE: root };
      const git: ProjectGit = (args, allowedExitCode, commandSignal = signal) =>
        this.git(taskId, root, args, commandSignal, env, allowedExitCode);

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
          if (await realpath(foundRoot) === root) return { root, env, git };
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
      return { root, env, git };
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
  async prepareDraft(directory: string, changeName: string, signal: AbortSignal) {
    const { root, env, git } = await this.projectRepository("", signal);
    const commit = await git(["rev-parse", "--verify", "HEAD^{commit}"]);
    const tree = await git(["ls-tree", "-rz", commit, "--", "openspec/config.yaml", "openspec/schemas", "openspec/specs"]);
    await mkdir(dirname(directory), { recursive: true });
    await existingWithin(this.config.dataDir, dirname(directory));
    await mkdir(directory);
    try {
      for (const entry of tree.split("\0").filter(Boolean)) {
        const match = /^(100644|100755) blob ([a-f\d]+)\t([\s\S]+)$/.exec(entry);
        if (!match) throw new AppError(409, "PLANNING_ROOT", "已提交的 OpenSpec 配置、schema 和规格必须是普通文件");
        const [, , hash, path] = match;
        const file = within(directory, path!);
        const result = await executeGit(["cat-file", "blob", hash!], { cwd: root, env, signal });
        signal.throwIfAborted();
        if (result.exitCode) throw new AppError(409, "PLANNING_ROOT", "无法从绑定项目读取已提交的 OpenSpec 工件");
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, result.stdout, { flag: "wx", signal });
      }
      await requireOpenSpecConfig(directory);
      const context = parseJson(await this.cli("", directory, ["context", "--json"], signal, true)) as { root?: { path: string } };
      if (!context.root || await realpath(context.root.path) !== await realpath(directory))
        throw new AppError(409, "PLANNING_ROOT", "无法在会话规划区解析项目的 OpenSpec root");
      await this.cli("", directory, ["new", "change", changeName], signal, true);
      return join(directory, "openspec", "changes", changeName);
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  }
  private async ignoreTaskWorktrees(git: ProjectGit) {
    const pattern = "/.pidone/worktrees/";
    const check = ["check-ignore", "--", pattern.slice(1)];
    if (await git(check, 1)) return;

    const exclude = await git(["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"]);
    const info = dirname(resolve(exclude));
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
    const branch = taskBranch(taskId);
    const ref = `refs/heads/${branch}`;
    const workspace = { worktree, baseSha, baseBranch };
    const metadata = await realpath(await git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
    const conflicting = () => new AppError(409, "WORKTREE_PATH",
      `无法确认任务工作区 ${worktree} 与分支 ${branch} 的归属或起点，请核对后重试`);
    const registration = async (commandSignal = signal) => {
      const list = await git(["worktree", "list", "--porcelain", "-z"], undefined, commandSignal);
      return list.split("\0\0").map(entry => entry.split("\0")).find(([line]) =>
        line?.startsWith("worktree ") && sameGitPath(worktree, line.slice("worktree ".length)));
    };
    const expected = (entry: string[] | undefined) =>
      entry?.includes(`branch ${ref}`) && (legacyWorktree !== undefined || entry.includes(`HEAD ${baseSha}`));
    const verifyDirectory = async (commandSignal: AbortSignal) => {
      if (await realpath(worktree) !== worktree) throw conflicting();
      const [actualRoot, actualMetadata, actualRef] = (await this.git(taskId, worktree,
        ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--symbolic-full-name", "HEAD"],
        commandSignal)).split("\n");
      if (!actualRoot || !sameGitPath(worktree, actualRoot) || !actualMetadata || await realpath(actualMetadata) !== metadata || actualRef !== ref)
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
    const task = this.store.task(taskId);
    if (!task.worktree) return task;
    const result = await this.inspectPlan(task, signal, check);
    signal?.throwIfAborted();
    if (this.store.task(taskId).goalRevision !== task.goalRevision)
      throw new AppError(409, "STALE_GOAL", "目标版本已变化，请重新读取计划");
    return this.store.patchTask(taskId, result);
  }
  private async inspectPlan(task: PlanLocation, signal?: AbortSignal, check: "inspect" | "ready" | "complete" = "ready") {
    if (!task.worktree) throw new AppError(409, "WORKSPACE_NOT_READY", "任务工作区尚未就绪");
    const taskId = task.id;
    const requirePlan = check !== "inspect";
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
    return { changeRoot: status.changeRoot, artifacts };
  }
  async validatePlan(task: PlanLocation, signal: AbortSignal) {
    const plan = await this.inspectPlan(task, signal);
    await this.cli(task.id, task.worktree!,
      ["validate", task.changeName, "--type", "change", "--strict", "--no-interactive"], signal);
    return plan;
  }
  /** Keep the original install-list entry point for setup and handoff checks. */
  async snapshotPlan(draft: string, snapshot: string, changeName: string, signal: AbortSignal): Promise<ProposalReview["files"]> {
    return (await this.capturePlanSnapshot(draft, snapshot, changeName, changeName, signal, {}, false)).files;
  }
  /** Publish the install list and its independent read-only preview together. */
  async snapshotPlanWithPreview(
    draft: string,
    snapshot: string,
    changeName: string,
    version: string,
    signal: AbortSignal,
    options: ChangeReaderOptions = {},
  ) {
    const captured = await this.capturePlanSnapshot(
      draft, snapshot, changeName, version, signal, options, true);
    if (!captured.preview)
      throw new AppError(500, "PREVIEW_UNAVAILABLE", "无法生成提案预览");
    return { files: captured.files, preview: captured.preview };
  }
  private async capturePlanSnapshot(
    draft: string,
    snapshot: string,
    changeName: string,
    version: string,
    signal: AbortSignal,
    options: ChangeReaderOptions,
    withPreview: boolean,
  ): Promise<{ files: ProposalReview["files"]; preview?: ProposalPreview }> {
    const worktree = await existingWithin(this.config.dataDir, draft);
    const changeRoot = await existingWithin(worktree, join("openspec", "changes", changeName));
    const task = { id: "", worktree, changeName, changeRoot, artifacts: {} };
    const metadata = await existingWithin(changeRoot, ".openspec.yaml");
    const metadataDigest = digest(await readFile(metadata, { signal }));
    const before = await this.planContent(task, signal);
    const plan = await this.validatePlan(task, signal);
    const paths = await this.planPaths(task, signal);
    const tracked = new Set(plan.artifacts.tasks);
    const trackedPaths = withPreview ? [...new Set((plan.artifacts.tasks ?? []).flatMap(value => {
      if (!value) return [];
      const rel = relative(changeRoot, value);
      if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return [];
      const path = rel.split(sep).join("/");
      return hasRegisteredSecret(path) ? [] : [path];
    }))] : [];
    await mkdir(dirname(snapshot), { recursive: true });
    await existingWithin(this.config.dataDir, dirname(snapshot));
    await mkdir(snapshot);
    try {
      const files: ProposalReview["files"] = [];
      for (const source of new Set([...paths, metadata])) {
        const bytes = await readFile(source, { signal });
        const path = relative(changeRoot, source);
        if (hasRegisteredSecret(path) || hasRegisteredSecret(bytes))
          throw new AppError(409, "INVALID_MATERIAL", "评审工件含受保护的数据");
        const file = within(snapshot, path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, bytes, { flag: "wx", signal });
        files.push({ path: path.split(sep).join("/"), digest: digest(bytes),
          ...(tracked.has(source) ? { tracked: true } : {}) });
      }

      const preview = withPreview
        ? await this.captureProposalPreview(
          changeRoot, snapshot, version, files, trackedPaths, options, signal)
        : undefined;

      const captured = files.filter(file => file.path !== ".openspec.yaml")
        .map(file => [file.path.split("/").join(sep), file.digest]);
      if (JSON.stringify(captured) !== before || await this.planContent(task, signal) !== before ||
          files.find(file => file.path === ".openspec.yaml")?.digest !== metadataDigest ||
          digest(await readFile(metadata, { signal })) !== metadataDigest)
        throw new AppError(409, "PROPOSAL_CHANGED", "读取期间规划工件已变化，请重新发布提案");
      return { files, ...(preview ? { preview } : {}) };
    } catch (error) {
      await rm(snapshot, { recursive: true, force: true });
      throw error;
    }
  }
  /**
   * Capture a separate preview list. Only the formal `files` decide install and
   * TODO checks; an optional file that cannot be listed or read leaves the
   * preview limited without changing that handoff.
   */
  private async captureProposalPreview(
    changeRoot: string,
    snapshot: string,
    version: string,
    files: ProposalReview["files"],
    trackedPaths: string[],
    options: ChangeReaderOptions,
    signal: AbortSignal,
  ): Promise<ProposalPreview> {
    const trackedPathsSet = new Set(trackedPaths);
    const previewFiles: ProposalPreviewFile[] = files.map(file => ({
      path: file.path,
      digest: file.digest,
      ...(file.tracked ? { tracked: true } : {}),
    }));
    const captured = new Set(previewFiles.map(file => file.path));
    const readerOptions: ChangeReaderOptions = {
      ...options,
      sourceParent: this.config.dataDir,
    };
    let previewLimited = false;
    try {
      const directory = await listChangeDirectory({
        source: "proposal",
        root: changeRoot,
        version,
        trackedPaths,
      }, {
        ...readerOptions,
        limits: { ...options.limits, maxEntries: changeSnapshotLimits.maxEntries },
      });
      previewLimited = directory.limited;
      let extraBytes = 0;
      for (const { path } of directory.files) {
        if (captured.has(path)) continue;
        captured.add(path);
        const isTracked = trackedPathsSet.has(path);
        try {
          const entry = await readChangeEntry(
            { source: "proposal", root: changeRoot, version }, path, undefined, readerOptions);
          if (entry.file.kind === "unavailable") {
            previewFiles.push({ path, ...(isTracked ? { tracked: true } : {}), unavailable: entry.file.reason });
            continue;
          }
          if (!entry.bytes) {
            previewFiles.push({ path, ...(isTracked ? { tracked: true } : {}), unavailable: "unreadable" });
            continue;
          }
          if (extraBytes + entry.bytes.length > changeSnapshotLimits.maxBytes) {
            // Keep the path visible, but do not publish bytes beyond the fixed budget.
            previewLimited = true;
            previewFiles.push({ path, ...(isTracked ? { tracked: true } : {}), unavailable: "too-large" });
            continue;
          }
          extraBytes += entry.bytes.length;
          const file = within(snapshot, path);
          await mkdir(dirname(file), { recursive: true });
          await writeFile(file, entry.bytes, { flag: "wx", signal });
          previewFiles.push({ path, digest: changeFileDigest(entry.bytes),
            ...(isTracked ? { tracked: true } : {}) });
        } catch {
          // A preview-only file is bounded by this entry; never fail publication
          // or widen the install list because it could not be read.
          previewFiles.push({ path, ...(isTracked ? { tracked: true } : {}), unavailable: "unreadable" });
        }
      }
    } catch {
      previewLimited = true;
    }
    const trackedPath = trackedPaths.find(path => previewFiles.some(file => file.path === path)) ??
      previewFiles.find(file => file.tracked)?.path ?? null;
    return {
      version,
      files: previewFiles,
      trackedPath,
      ...(previewLimited ? { limited: true } : {}),
    };
  }
  async readReviewedFile(snapshot: string, file: ProposalReview["files"][number], signal?: AbortSignal, owner = this.config.dataDir) {
    try {
      const root = await existingWithin(owner, snapshot);
      const path = await existingWithin(root, file.path);
      const bytes = await readFile(path, { signal });
      if (digest(bytes) !== file.digest)
        throw new AppError(409, "PROPOSAL_CHANGED", `评审工件已变化：${file.path}`);
      return bytes;
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof AppError) throw error;
      throw new AppError(409, "PLAN_NOT_READY", `无法读取评审工件：${file.path}`);
    }
  }
  async installReviewedPlan(task: PlanLocation, snapshot: string, files: ProposalReview["files"], signal: AbortSignal) {
    const worktree = task.worktree!;
    const openspec = await existingWithin(worktree, "openspec");
    await mkdir(join(openspec, "changes"), { recursive: true });
    const parent = await existingWithin(worktree, "openspec/changes");
    const root = within(parent, task.changeName);
    const ownedFiles: { path: string; hash: string }[] = [];
    const ownedDirectories: string[] = [];
    const cleanup = async () => {
      for (const { path, hash } of ownedFiles.reverse()) {
        if (await exists(path) && (await realpath(path)) === path && digest(await readFile(path)) === hash) await unlink(path);
      }
      for (const path of ownedDirectories.reverse())
        await rmdir(path).catch(error => { if (error.code !== "ENOTEMPTY" && error.code !== "ENOENT") throw error; });
    };
    const makeDirectory = async (path: string): Promise<void> => {
      if (await exists(path)) {
        if ((await realpath(path)) !== path)
          throw new AppError(409, "PLANNING_ROOT", "正式 change 的目录归属不可确认");
      } else {
        if (path !== root) await makeDirectory(dirname(path));
        await mkdir(path);
        ownedDirectories.push(path);
      }
    };
    try {
      await makeDirectory(root);
      for (const file of files) {
        const bytes = await this.readReviewedFile(snapshot, file, signal);
        const output = within(root, file.path);
        await makeDirectory(dirname(output));
        if (await exists(output)) {
          if ((await realpath(output)) !== output || digest(await readFile(output, { signal })) !== file.digest)
            throw new AppError(409, "PROPOSAL_CHANGED", `正式工作区已有不同工件：${file.path}`);
        } else {
          // Publish only complete files, and never replace a concurrently created destination.
          const staging = await mkdtemp(join(dirname(output), ".pidone-plan-"));
          try {
            const staged = join(staging, "artifact");
            const holder = await open(staged, "wx");
            try {
              await holder.writeFile(bytes);
            } finally { await holder.close(); }
            signal.throwIfAborted();
            await link(staged, output);
            ownedFiles.push({ path: output, hash: file.digest });
          } finally { await rm(staging, { recursive: true, force: true }); }
        }
      }
      const plan = await this.validatePlan({ ...task, changeRoot: root }, signal);
      const plannedFiles = new Set(files.filter(file => file.path !== ".openspec.yaml").map(file => within(root, file.path)));
      const trackedFiles = new Set(files.filter(file => file.tracked).map(file => within(root, file.path)));
      if ((await this.planPaths({ ...task, ...plan }, signal)).some(path => !plannedFiles.delete(path)) || plannedFiles.size ||
          plan.artifacts.tasks!.some(path => !trackedFiles.delete(path)) || trackedFiles.size)
        throw new AppError(409, "PROPOSAL_CHANGED", "正式工作区的工件与所审提案不一致");
      for (const file of files) await this.readReviewedFile(root, file, signal, worktree);
      return { plan, cleanup };
    } catch (error) {
      await cleanup();
      throw error;
    }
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
  async todos(task: PlanLocation, signal?: AbortSignal): Promise<Todo[]> {
    return (await this.readChecklist(task, signal)).todos;
  }
  async readChecklist(task: PlanLocation, signal?: AbortSignal) {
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
  async taskTip(task: Task, signal?: AbortSignal) {
    if (!task.worktree)
      throw new AppError(409, "WORKSPACE_NOT_READY", "工作区尚未就绪");
    const ref = `refs/heads/${taskBranch(task.id)}`;
    const tip = await this.git(task.id, task.worktree, ["for-each-ref", "--format=%(HEAD) %(refname) %(objectname)", ref], signal);
    const prefix = `* ${ref} `;
    if (!tip.startsWith(prefix)) throw sourceChanged(task.id);
    return tip.slice(prefix.length);
  }

  private async withTaskSource<T>(task: Task, signal: AbortSignal,
    use: (worktree: string, source: string, index: string) => Promise<T>) {
    if (!task.worktree)
      throw new AppError(409, "WORKSPACE_NOT_READY", "工作区尚未就绪");
    const index = await this.git(task.id, task.worktree, ["rev-parse", "--path-format=absolute", "--git-path", "index"], signal);
    const lock = index + ".lock";
    const owned = await open(lock, "wx");
    try {
      await owned.close();
      return await use(task.worktree, await this.taskTip(task, signal), index);
    } finally { await unlink(lock); }
  }

  async checkpoint(task: Task, message: string, signal: AbortSignal = new AbortController().signal) {
    const ref = `refs/heads/${taskBranch(task.id)}`;
    return this.withTaskSource(task, signal, async (worktree, source, index) => {
      const next = index + ".pidone-" + randomUUID();
      const env = { GIT_INDEX_FILE: next };
      try {
        const gitDir = await this.git(task.id, worktree, ["rev-parse", "--absolute-git-dir"], signal);
        for (const marker of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer"])
          if (await exists(join(gitDir, marker))) throw new AppError(409, "GIT_IN_PROGRESS", `任务工作区仍在处理 Git 操作：${marker}`);
        await copyFile(index, next);
        // Mutate only the private index until the named Task ref is confirmed.
        await this.git(task.id, worktree, ["add", "--all"], signal, env);
        const staged = await this.git(task.id, worktree, ["diff", "--cached", "--name-only", source], signal, env);
        let sha = source;
        if (staged) {
          if (await this.git(task.id, worktree, ["rev-parse", "--shared-index-path"], signal, env))
            await this.git(task.id, worktree, ["-c", "core.splitIndex=false", "update-index", "--no-split-index"], signal, env);
          const project = await this.projectRepository(task.id, signal);
          sha = await this.withIntegrationWorkspace(task, project.git, source, async workspace => {
            const detached = await this.git(task.id, workspace, ["rev-parse", "--absolute-git-dir"], signal);
            const commitEnv = { ...env, GIT_DIR: detached, GIT_WORK_TREE: worktree };
            await this.commitStaged(task.id, worktree, message, signal, commitEnv);
            return this.git(task.id, worktree, ["rev-parse", "HEAD"], signal, commitEnv);
          }, false);
        }
        if (await this.taskTip(task, signal) !== source) throw sourceChanged(task.id);
        signal.throwIfAborted();
        if (sha !== source) {
          try { await this.git(task.id, worktree, ["update-ref", "-m", message, ref, sha, source]); }
          catch (error) {
            if (await this.git(task.id, worktree, ["rev-parse", ref]) !== sha) throw error;
          }
        }
        try { await rename(next, index); }
        catch (error) {
          if (sha !== source) await this.git(task.id, worktree, ["update-ref", ref, source, sha]);
          throw error;
        }
        this.store.patchTask(task.id, { commitSha: sha });
        return sha;
      } finally { await rm(next, { force: true }); }
    });
  }

  private async commitStaged(taskId: string, worktree: string, message: string, signal?: AbortSignal, env?: NodeJS.ProcessEnv) {
    await this.git(taskId, worktree, ["-c", "user.name=PiDone", "-c", "user.email=pidone@localhost",
      "-c", "commit.gpgsign=false", "-c", "core.splitIndex=false", "commit", "-m", message], signal, env);
  }

  private async commitWorkspace(taskId: string, worktree: string, message: string, signal?: AbortSignal) {
    await this.git(taskId, worktree, ["add", "--all"], signal);
    const staged = await this.git(taskId, worktree, ["diff", "--cached", "--name-only"], signal);
    if (staged) await this.commitStaged(taskId, worktree, message, signal);
    return this.git(taskId, worktree, ["rev-parse", "HEAD"], signal);
  }

  async checkIntegrationPlan(task: Task, signal: AbortSignal) {
    if (!task.worktree)
      throw new AppError(409, "WORKSPACE_NOT_READY", "工作区尚未就绪");
    const activeChange = join(task.worktree, "openspec/changes", task.changeName);
    const shouldArchive = await exists(activeChange);
    if (shouldArchive) task = await this.refresh(task.id, signal, "complete");
    const todos = await this.todos(task, signal);
    if (!todos.length || todos.some(t => !t.done))
      throw new AppError(409, "TODOS_UNFINISHED", "OpenSpec 检查项尚未全部完成，请核对实际结果后更新");
    return { task, shouldArchive };
  }

  async integrate(taskId: string, signal: AbortSignal, message: string, taskSignal = signal) {
    const current = this.store.task(taskId);
    if (!current.worktree)
      throw new AppError(409, "WORKSPACE_NOT_READY", "工作区尚未就绪");
    const project = await this.projectRepository(taskId, signal);
    const commonDirArgs = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
    const projectMetadata = await realpath(await project.git(commonDirArgs));
    const taskMetadata = await realpath(await this.git(taskId, current.worktree, commonDirArgs, signal));
    if (projectMetadata !== taskMetadata)
      throw new AppError(409, "PROJECT_ROOT",
        "任务工作区与绑定项目的 Git 仓库不一致，请确认原项目路径后再整合");
    const previous = this.store.latestIntegration(taskId, current.goalRevision);
    if (previous && current.mergeSha !== previous.candidate.mergeSha && current.baseBranch &&
        await this.isAncestor(current, project, previous.candidate.mergeSha, `refs/heads/${current.baseBranch}`, signal))
      return this.syncIntegratedTask(current, project, previous, signal, taskSignal);
    await this.taskTip(current, signal);
    const { task, shouldArchive } = await this.checkIntegrationPlan(current, signal);
    const sha = await this.checkpoint(task, "Complete confirmed task work", signal);
    const evidence = this.store.checks(taskId).findLast(
      c => c.kind === "test" && c.codeSha === sha && c.goalRevision === task.goalRevision,
    );
    if (evidence?.exitCode !== 0)
      throw new AppError(409, "CHECK_REQUIRED", "请先通过 run_check 验证当前提交，再请求整合");

    if (!task.baseBranch) throw targetChanged();
    const release = await this.acquireIntegrationTurn(task.baseBranch, signal);
    let integration: IntegrationRecord;
    try {
      signal.throwIfAborted();
      integration = await this.applyIntegration(task, project, sha, shouldArchive, previous, message, signal, taskSignal);
    } finally { release(); }
    return this.syncIntegratedTask(task, project, integration, signal, taskSignal);
  }

  private async acquireIntegrationTurn(branch: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const waiters = this.integrationWaiters.get(branch) ?? new Set<() => void>();
    if (!this.integrationWaiters.has(branch)) {
      this.integrationWaiters.set(branch, waiters);
    } else {
      await new Promise<void>((resolve, reject) => {
        const grant = () => {
          signal.removeEventListener("abort", cancel);
          resolve();
        };
        const cancel = () => {
          waiters.delete(grant);
          reject(signal.reason);
        };
        waiters.add(grant);
        signal.addEventListener("abort", cancel, { once: true });
      });
    }
    return () => {
      const next = waiters.values().next().value;
      if (next) {
        waiters.delete(next);
        next();
      } else {
        this.integrationWaiters.delete(branch);
      }
    };
  }

  private async applyIntegration(task: Task, project: ProjectRepository, sha: string,
    shouldArchive: boolean, previous: IntegrationRecord | undefined, message: string, signal: AbortSignal, taskSignal: AbortSignal) {
    const taskId = task.id;
    const targetSha = await this.integrationTarget(task, project.git);
    const integration = previous?.verifiedSha === sha && previous.candidate.targetSha === targetSha
      ? previous
      : await this.prepareIntegration(task, project.git, targetSha, sha, shouldArchive, message, signal);
    const { mergeSha } = integration.candidate;
    this.store.event({
      taskId, kind: "system", summary: "已准备整合版本，正在核对目标工作区",
      data: { integration },
    });
    if (await this.integrationTarget(task, project.git) !== targetSha) throw targetChanged();
    let diagnostic = "";
    let localConflict = false;
    try {
      await this.withTaskSource(task, signal, async (_worktree, source) => {
        if (source !== sha) throw sourceChanged(task.id);
        await this.fastForward(task, project, project.root, task.baseBranch!, targetSha, mergeSha, signal);
      });
    } catch (error) {
      if (signal.aborted && error instanceof CheckoutRetainedPaths) {
        taskSignal.throwIfAborted();
        throw error;
      }
      signal.throwIfAborted();
      if (error instanceof IntegrationBlocked) throw error;
      if (error instanceof CheckoutChanged) throw targetChanged();
      localConflict = error instanceof LocalWorkConflict;
      diagnostic = errorText(error).slice(0, 3000);
    }
    // The recorded candidate lets a subsequent call check the target ref if
    // cancellation interrupts the apply or the following worktree sync.
    signal.throwIfAborted();
    if (!await this.isAncestor(task, project, mergeSha, `refs/heads/${task.baseBranch}`, signal)) {
      if (await this.integrationTarget(task, project.git) !== targetSha) throw targetChanged();
      throw new IntegrationBlocked(
        "INTEGRATION_APPLY_BLOCKED",
        "本次成果尚未确认应用到项目",
        "核对受保护的本地内容，在任务工作区准备兼容方案；需要取舍时向用户说明影响后请求决定",
        diagnostic || "Git 未确认更新",
        localConflict ? "task-source" : undefined,
      );
    }
    return integration;
  }

  private async integrationTarget(task: Task, git: ProjectGit) {
    const target = await git(["rev-parse", "HEAD"]);
    const branch = await git(["rev-parse", "--symbolic-full-name", "HEAD"]);
    if (!task.baseBranch || branch !== `refs/heads/${task.baseBranch}`) throw targetChanged();
    return target;
  }

  private async isAncestor(task: Task, project: ProjectRepository, ancestor: string, ref: string, signal: AbortSignal) {
    const result = await this.runner.exec(task.id, project.root, "git",
      ["merge-base", "--is-ancestor", ancestor, ref], { signal, env: project.env, silent: true });
    signal.throwIfAborted();
    if (result.exitCode > 1) throw new AppError(409, "GIT_FAILED", result.output || "无法核对整合版本");
    return result.exitCode === 0;
  }

  private async archiveForDelivery(task: Task, workspace: string, signal: AbortSignal) {
    await this.cli(task.id, workspace,
      ["validate", task.changeName, "--type", "change", "--strict", "--no-interactive"], signal);
    const archived = await this.cli(task.id, workspace, ["archive", task.changeName, "--yes", "--json"], signal);
    const folders = (await readdir(join(workspace, "openspec/changes/archive")))
      .filter(name => name.endsWith(`-${task.changeName}`));
    if (folders.length !== 1)
      throw new AppError(409, "ARCHIVE_UNKNOWN", "无法唯一确认归档位置");
    this.store.event({
      taskId: task.id, kind: "system", summary: "已在临时工作区归档 OpenSpec",
      data: { output: archived.slice(-8000) },
    });
    return folders[0]!;
  }

  private async prepareIntegration(
    task: Task, git: ProjectGit, targetSha: string, verifiedSha: string, shouldArchive: boolean, message: string, signal: AbortSignal,
  ): Promise<IntegrationRecord> {
    return this.withIntegrationWorkspace(task, git, shouldArchive ? verifiedSha : targetSha, async workspace => {
      let sourceSha = verifiedSha;
      let archiveName: string | undefined;
      if (shouldArchive) {
        archiveName = await this.archiveForDelivery(task, workspace, signal);
        sourceSha = await this.commitWorkspace(task.id, workspace, "Archive verified task specification", signal);
        await this.git(task.id, workspace, ["switch", "--detach", targetSha], signal);
      }
      const preflight = await this.runner.exec(task.id, workspace, "git",
        ["merge-tree", "--write-tree", targetSha, sourceSha], { signal, silent: true });
      signal.throwIfAborted();
      if (preflight.exitCode === 1)
        throw new IntegrationBlocked(
          "INTEGRATION_CONFLICT",
          "本次成果与项目当前版本的改动需要协调，项目内容已保留",
          "在任务工作区整理兼容改法并复测；只有产品行为需要取舍时才提问",
          redactText(preflight.output).slice(0, 3000),
        );
      if (preflight.exitCode)
        throw new AppError(409, "GIT_FAILED", preflight.output || "无法检查整合结果");
      await this.git(task.id, workspace, [
        "-c", "user.name=PiDone", "-c", "user.email=pidone@localhost", "-c", "commit.gpgsign=false",
        "-c", "i18n.commitEncoding=UTF-8",
        "merge", "--no-ff", "--no-edit", "--no-autostash", "--no-log", "--cleanup=whitespace",
        "-m", message, sourceSha,
      ], signal);
      const mergeSha = await this.git(task.id, workspace, ["rev-parse", "HEAD"], signal);
      if (mergeSha !== targetSha) {
        const actualMessage = await this.git(task.id, workspace,
          ["show", "-s", "--no-notes", "--format=%B", "--encoding=UTF-8", mergeSha], signal);
        const problem = mergeCommitMessageProblem(actualMessage);
        if (problem)
          throw new IntegrationBlocked(
            "INTEGRATION_MESSAGE_INVALID", "实际合并提交的消息格式无效",
            "核对仓库 Git hooks 对提交消息的处理，再继续整合", problem,
          );
      }
      return { goalRevision: task.goalRevision, verifiedSha, sourceSha, candidate: { targetSha, mergeSha, archiveName } };
    });
  }

  private async withIntegrationWorkspace<T>(task: Task, git: ProjectGit, start: string,
    use: (workspace: string) => Promise<T>, checkout = true) {
    const directory = await mkdtemp(join(this.config.dataDir, "integration-"));
    const workspace = join(directory, "worktree");
    try {
      await git(["worktree", "add", "--detach", ...(checkout ? [] : ["--no-checkout"]), workspace, start]);
      return await use(workspace);
    } finally {
      // Remove only the disposable directory allocated for this attempt.
      try {
        if (await exists(workspace))
          await git(["worktree", "remove", "--force", workspace], undefined, new AbortController().signal);
        await rmdir(directory);
      } catch (error) {
        this.store.event({ taskId: task.id, kind: "error", summary: "临时整合工作区清理未完成",
          data: { error: errorText(error), workspace } });
      }
    }
  }

  private fastForward(task: Task, project: ProjectRepository, worktree: string, branch: string,
    from: string, to: string, signal: AbortSignal) {
    return this.withIntegrationWorkspace(task, project.git, from, async workspace => {
      const gitDir = await this.git(task.id, workspace, ["rev-parse", "--absolute-git-dir"], signal);
      const env = worktree === project.root ? project.env : undefined;
      await this.runner.applyBranch(task.id, worktree, gitDir, branch, from, to, signal, env);
    }, false);
  }

  private async syncIntegratedTask(task: Task, project: ProjectRepository, integration: IntegrationRecord,
    signal: AbortSignal, taskSignal: AbortSignal) {
    const { mergeSha, archiveName } = integration.candidate;
    const worktree = task.worktree!;
    const branch = taskBranch(task.id);
    try {
      const head = await this.taskTip(task, signal);
      if (head !== mergeSha) {
        if (head !== integration.verifiedSha)
          throw new Error(`任务工作区版本已变化：当前为 ${head}，预期来源为 ${integration.verifiedSha}`);
        try {
          await this.fastForward(task, project, worktree, branch, integration.verifiedSha, mergeSha, signal);
        } catch (error) {
          if (signal.aborted && error instanceof CheckoutRetainedPaths) throw error;
          signal.throwIfAborted();
          if (await this.taskTip(task, signal) !== mergeSha) throw error;
        }
      }
      const paths: Partial<Task> = {};
      if (archiveName) {
        const activeChange = join(worktree, "openspec/changes", task.changeName);
        const changeRoot = await existingWithin(worktree, join(worktree, "openspec/changes/archive", archiveName));
        paths.changeRoot = changeRoot;
        paths.artifacts = Object.fromEntries(Object.entries(task.artifacts).map(([key, files]) => [
          key, files.map(file => file.startsWith(activeChange + sep) ? join(changeRoot, relative(activeChange, file)) : file),
        ]));
      }
      if (await this.taskTip(task, signal) !== mergeSha) throw new Error(`任务分支 ${branch} 尚未同步到 ${mergeSha}`);
      signal.throwIfAborted();
      return this.store.patchTask(task.id, {
        ...paths, mergeSha, commitSha: mergeSha, phase: "本地整合完成，等待合并后验证",
      });
    } catch (error) {
      // Task shutdown owns its cancellation. A single cancelled tool can still
      // report that the project already contains this candidate.
      taskSignal.throwIfAborted();
      const diagnostic = error instanceof CheckoutChanged
        ? `同步期间任务工作区切换了分支，预期为 ${branch}` : errorText(error).slice(0, 3000);
      if (signal.aborted)
        throw new IntegrationBlocked("INTEGRATION_SYNC_BLOCKED", "项目已更新，同步工具已中断，任务工作区的同步结果待核对",
          "继续时核对 Task 分支是否已到达该版本，再补办剩余步骤", diagnostic);
      const fsError = error as NodeJS.ErrnoException;
      const locked = fsError?.code === "EEXIST" && basename(fsError.path ?? "") === "index.lock";
      const workspaceConflict = error instanceof LocalWorkConflict;
      throw new IntegrationBlocked(
        "INTEGRATION_SYNC_BLOCKED",
        locked ? "项目已更新，任务工作区的 Git 索引锁正在使用中" : "项目已更新，任务工作区的同步尚未确认完成",
        locked ? "等待占用任务工作区的 Git 操作结束，通过 Main 明确继续，由 AI 核对、同步同一已合入版本并复测"
          : "保留任务工作区内容，解除阻塞后继续，同步同一交付版本并复测",
        diagnostic,
        workspaceConflict ? "workspace-conflict" : undefined,
      );
    }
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
