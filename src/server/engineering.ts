import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import { resolve, relative, isAbsolute, join, dirname, sep } from "node:path";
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

export class Engineering {
  constructor(
    readonly config: ServerConfig,
    readonly store: Store,
    readonly runner: CommandRunner,
  ) {}
  async git(taskId: string, cwd: string, args: string[], signal?: AbortSignal) {
    const result = await this.runner.exec(taskId, cwd, "git", args, {
      signal,
      silent: true,
    });
    if (result.exitCode)
      throw new AppError(409, "GIT_FAILED", result.output || "Git 命令未成功");
    return result.output;
  }
  async cli(taskId: string, cwd: string, args: string[], signal?: AbortSignal) {
    const result = await this.runner.exec(taskId, cwd, "openspec", args, {
      signal,
    });
    if (result.exitCode)
      throw new AppError(409, "OPENSPEC_FAILED", result.output);
    return result.output;
  }
  async prepare(task: Task, signal: AbortSignal) {
    const root = await realpath(this.config.project);
    const gitRoot = await this.git(
      task.id,
      root,
      ["rev-parse", "--show-toplevel"],
      signal,
    );
    if ((await realpath(gitRoot)) !== root)
      throw new AppError(400, "PROJECT_ROOT", "请绑定 Git 仓库根目录");
    const baseSha = await this.git(
      task.id,
      root,
      ["rev-parse", "HEAD"],
      signal,
    );
    const baseBranch = await this.git(
      task.id,
      root,
      ["symbolic-ref", "--short", "HEAD"],
      signal,
    );
    if (!(await exists(join(root, "openspec", "config.yaml"))))
      throw new AppError(
        400,
        "OPENSPEC_NOT_INITIALIZED",
        "目标项目尚未配置 OpenSpec；请先完成项目准备",
      );
    const worktree = join(this.config.dataDir, "worktrees", task.id);
    await mkdir(dirname(worktree), { recursive: true });
    try {
      await stat(worktree);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await this.git(
        task.id,
        root,
        [
          "worktree",
          "add",
          "-b",
          `pidone/${task.id.toLowerCase()}`,
          worktree,
          baseSha,
        ],
        signal,
      );
    }
    if (!(await exists(join(worktree, "openspec", "config.yaml"))))
      throw new AppError(
        400,
        "OPENSPEC_NOT_INITIALIZED",
        "目标项目尚未配置 OpenSpec；请先完成项目准备",
      );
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
    this.store.patchTask(task.id, { worktree, baseSha, baseBranch });
    return this.refresh(task.id, signal);
  }
  async refresh(taskId: string, signal?: AbortSignal) {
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
      artifactPaths: Record<
        string,
        { existingOutputPaths: string[]; resolvedOutputPath: string }
      >;
    };
    await existingWithin(task.worktree, status.changeRoot);
    const artifacts: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(status.artifactPaths))
      artifacts[key] = value.existingOutputPaths.length
        ? value.existingOutputPaths
        : value.resolvedOutputPath.includes("*")
          ? []
          : [value.resolvedOutputPath];
    return this.store.patchTask(taskId, {
      changeRoot: status.changeRoot,
      artifacts,
    });
  }
  async todos(task: Task): Promise<Todo[]> {
    const result: Todo[] = [];
    for (const path of task.artifacts.tasks ?? []) {
      if (!task.worktree) break;
      try {
        const safe = await existingWithin(task.worktree, path);
        const content = await readFile(safe, "utf8");
        let index = 0;
        for (const line of content.split("\n")) {
          const match = line.match(/^\s*-\s+\[([^\]]*)\]\s*(.*)$/);
          if (match)
            result.push({
              id: `${relative(task.worktree, path)}:${++index}`,
              text: match[2]!.trim(),
              done: match[1]!.trim().toLowerCase() === "x",
            });
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return result;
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
    if (!task.worktree)
      throw new AppError(409, "WORKSPACE_NOT_READY", "工作区尚未就绪");
    const todos = await this.todos(task);
    if (!todos.length || todos.some((t) => !t.done))
      throw new AppError(
        409,
        "TODOS_UNFINISHED",
        "OpenSpec 检查项尚未全部完成，请核对实际结果后更新",
      );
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
    const currentBranch = await this.git(
      task.id,
      this.config.project,
      ["symbolic-ref", "--short", "HEAD"],
      signal,
    );
    if (currentBranch !== task.baseBranch)
      throw new AppError(
        409,
        "TARGET_CHANGED",
        "目标分支已变化，请交由 Main 确认",
      );
    if (
      await this.git(
        task.id,
        this.config.project,
        ["status", "--porcelain"],
        signal,
      )
    )
      throw new AppError(
        409,
        "PROJECT_DIRTY",
        "目标项目有未提交修改，不能覆盖用户工作",
      );
    const activeChange = join(
      task.worktree,
      "openspec",
      "changes",
      task.changeName,
    );
    if (await exists(activeChange)) {
      await this.cli(
        task.id,
        task.worktree,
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
        task.worktree,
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
      const archiveBase = join(task.worktree, "openspec", "changes", "archive");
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
    const targetSha = await this.git(
      task.id,
      this.config.project,
      ["rev-parse", "HEAD"],
      signal,
    );
    await this.git(
      task.id,
      task.worktree!,
      ["merge-tree", "--write-tree", targetSha, commitSha],
      signal,
    );
    await this.git(
      task.id,
      this.config.project,
      [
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
      ],
      signal,
    );
    const mergeSha = await this.git(
      task.id,
      this.config.project,
      ["rev-parse", "HEAD"],
      signal,
    );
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
export async function planContent(root: string): Promise<string> {
  const result: Array<[string, string]> = [];
  async function walk(path: string) {
    for (const entry of (await readdir(path, { withFileTypes: true })).sort(
      (a, b) => a.name.localeCompare(b.name),
    )) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && /\.(md|ya?ml)$/.test(entry.name))
        result.push([relative(root, file), await readFile(file, "utf8")]);
    }
  }
  await walk(root);
  return JSON.stringify(result);
}
export function parseJson(text: string): unknown {
  const start = text.indexOf("{"),
    end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("命令未返回有效 JSON");
  return JSON.parse(text.slice(start, end + 1));
}
