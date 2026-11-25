import { createHash, randomUUID } from "node:crypto";
import { parse as parseYaml } from "yaml";
import { spawn } from "node:child_process";
import { copyFile, glob, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, rmdir, stat, unlink } from "node:fs/promises";
import { resolve, relative, isAbsolute, join, dirname, basename, sep } from "node:path";
import { AppError, errorText, newId, redactText, Store } from "./store.js";
import type { IntegrationRecord } from "./store.js";
import { applyToBranch, CheckoutChanged, CheckoutRetainedPaths, LocalWorkConflict } from "./git-fast-forward.js";
import { ActivityOutput } from "./activity.js";
import type { ServerConfig } from "./config.js";
import type { Execution, Task, Todo } from "../shared/contracts.js";

export interface CommandResult {
  command: string;
  exitCode: number;
  output: string;
  truncated?: true;
}
export class IntegrationBlocked extends AppError {
  constructor(
    code: "TARGET_CHANGED" | "TASK_SOURCE_CHANGED" | "INTEGRATION_CONFLICT" | "INTEGRATION_APPLY_BLOCKED" | "INTEGRATION_SYNC_BLOCKED"
      | "INTEGRATION_UNCONFIRMED" | "CHECK_REQUIRED" | "TODOS_UNFINISHED" | "PLAN_NOT_READY",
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
      env?: NodeJS.ProcessEnv;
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
    const entry = { done, stop };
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
  async applyBranch(taskId: string, worktree: string, privateGitDir: string, branch: string,
    expected: string, candidate: string, signal: AbortSignal) {
    const stop = new AbortController();
    // Persist recovery details before abort() can acknowledge the stop.
    const done = applyToBranch(worktree, privateGitDir, branch, expected, candidate,
      AbortSignal.any([signal, stop.signal])).catch((error: unknown) => {
      if (error instanceof CheckoutRetainedPaths) {
        this.store.event({
          taskId, kind: "system", summary: `检出回退后保留了 ${redactText(branch)} 分支工作区的文件`,
          data: { output: redactText(error.paths.join("\n")) },
        });
      }
      throw error;
    });
    const entry = { done: done.catch(() => {}), stop: () => stop.abort() };
    const entries = this.active.get(taskId) ?? new Set<RunningCommand>();
    entries.add(entry);
    this.active.set(taskId, entries);
    try { await done; }
    finally {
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
  async git(taskId: string, cwd: string, args: string[], signal?: AbortSignal, env?: NodeJS.ProcessEnv) {
    const result = await this.runner.exec(taskId, cwd, "git", args, {
      signal, env,
      silent: true,
    });
    if (result.exitCode)
      throw new AppError(409, "GIT_FAILED", result.output || "Git 命令未成功");
    return result.output;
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
          taskBranch(task.id),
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
          sha = await this.withIntegrationWorkspace(task, source, signal, async workspace => {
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

  async integrate(taskId: string, signal: AbortSignal, taskSignal = signal) {
    const current = this.store.task(taskId);
    if (!current.worktree)
      throw new AppError(409, "WORKSPACE_NOT_READY", "工作区尚未就绪");
    const previous = this.store.latestIntegration(taskId, current.goalRevision);
    if (previous && current.mergeSha !== previous.candidate.mergeSha && current.baseBranch &&
        await this.isAncestor(current, previous.candidate.mergeSha, `refs/heads/${current.baseBranch}`, signal))
      return this.syncIntegratedTask(current, previous, signal, taskSignal);
    await this.taskTip(current, signal);
    const { task, shouldArchive } = await this.checkIntegrationPlan(current, signal);
    const sha = await this.checkpoint(task, "Complete confirmed task work", signal);
    const evidence = this.store.checks(taskId).findLast(
      c => c.kind === "test" && c.codeSha === sha && c.goalRevision === task.goalRevision,
    );
    if (evidence?.exitCode !== 0)
      throw new AppError(409, "CHECK_REQUIRED", "请先通过 run_check 验证当前提交，再请求整合");

    const targetSha = await this.integrationTarget(task, signal);
    const integration = previous?.verifiedSha === sha && previous.candidate.targetSha === targetSha
      ? previous
      : await this.prepareIntegration(task, targetSha, sha, shouldArchive, signal);
    const { mergeSha } = integration.candidate;
    this.store.event({
      taskId, kind: "system", summary: "已准备整合版本，正在核对目标工作区",
      data: { integration },
    });
    if (await this.integrationTarget(task, signal) !== targetSha) throw targetChanged();
    let diagnostic = "";
    let localConflict = false;
    try {
      await this.withTaskSource(task, signal, async (_worktree, source) => {
        if (source !== sha) throw sourceChanged(task.id);
        await this.fastForward(task, this.config.project, task.baseBranch!, targetSha, mergeSha, signal);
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
    if (!await this.isAncestor(task, mergeSha, `refs/heads/${task.baseBranch}`, signal)) {
      if (await this.integrationTarget(task, signal) !== targetSha) throw targetChanged();
      throw new IntegrationBlocked(
        "INTEGRATION_APPLY_BLOCKED",
        "本次成果尚未确认应用到项目",
        "核对受保护的本地内容，在任务工作区准备兼容方案；需要取舍时向用户说明影响后请求决定",
        diagnostic || "Git 未确认更新",
        localConflict ? "task-source" : undefined,
      );
    }
    return this.syncIntegratedTask(task, integration, signal, taskSignal);
  }

  private async integrationTarget(task: Task, signal: AbortSignal) {
    const target = await this.git(task.id, this.config.project, ["rev-parse", "HEAD"], signal);
    const branch = await this.git(task.id, this.config.project, ["rev-parse", "--symbolic-full-name", "HEAD"], signal);
    if (!task.baseBranch || branch !== `refs/heads/${task.baseBranch}`) throw targetChanged();
    return target;
  }

  private async isAncestor(task: Task, ancestor: string, ref: string, signal: AbortSignal) {
    const result = await this.runner.exec(task.id, this.config.project, "git",
      ["merge-base", "--is-ancestor", ancestor, ref], { signal, silent: true });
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
    task: Task, targetSha: string, verifiedSha: string, shouldArchive: boolean, signal: AbortSignal,
  ): Promise<IntegrationRecord> {
    return this.withIntegrationWorkspace(task, shouldArchive ? verifiedSha : targetSha, signal, async workspace => {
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
        "merge", "--no-ff", "--no-edit", "--no-autostash", sourceSha,
      ], signal);
      const mergeSha = await this.git(task.id, workspace, ["rev-parse", "HEAD"], signal);
      return { goalRevision: task.goalRevision, verifiedSha, sourceSha, candidate: { targetSha, mergeSha, archiveName } };
    });
  }

  private async withIntegrationWorkspace<T>(task: Task, start: string, signal: AbortSignal,
    use: (workspace: string) => Promise<T>, checkout = true) {
    const directory = await mkdtemp(join(this.config.dataDir, "integration-"));
    const workspace = join(directory, "worktree");
    try {
      await this.git(task.id, this.config.project,
        ["worktree", "add", "--detach", ...(checkout ? [] : ["--no-checkout"]), workspace, start], signal);
      return await use(workspace);
    } finally {
      // Remove only the disposable directory allocated for this attempt.
      try {
        if (await exists(workspace))
          await this.git(task.id, this.config.project, ["worktree", "remove", "--force", workspace]);
        await rmdir(directory);
      } catch (error) {
        this.store.event({ taskId: task.id, kind: "error", summary: "临时整合工作区清理未完成",
          data: { error: errorText(error), workspace } });
      }
    }
  }

  private fastForward(task: Task, worktree: string, branch: string, from: string, to: string, signal: AbortSignal) {
    return this.withIntegrationWorkspace(task, from, signal, async workspace => {
      const gitDir = await this.git(task.id, workspace, ["rev-parse", "--absolute-git-dir"], signal);
      await this.runner.applyBranch(task.id, worktree, gitDir, branch, from, to, signal);
    }, false);
  }

  private async syncIntegratedTask(task: Task, integration: IntegrationRecord, signal: AbortSignal, taskSignal: AbortSignal) {
    const { mergeSha, archiveName } = integration.candidate;
    const worktree = task.worktree!;
    const branch = taskBranch(task.id);
    try {
      const head = await this.taskTip(task, signal);
      if (head !== mergeSha) {
        if (head !== integration.verifiedSha)
          throw new Error(`任务工作区版本已变化：当前为 ${head}，预期来源为 ${integration.verifiedSha}`);
        try {
          await this.fastForward(task, worktree, branch, integration.verifiedSha, mergeSha, signal);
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
