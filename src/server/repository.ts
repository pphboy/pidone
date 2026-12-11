import { access, constants, realpath, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { AppError, errorText } from "./store.js";
import { executeGit, gitDiagnostic } from "./git-executor.js";
import type { ProjectPreparation } from "../shared/projects.js";

export type ProjectGit = (args: string[], allowedExitCode?: number, signal?: AbortSignal) => Promise<string>;
export interface ProjectRepository {
  root: string;
  gitDir: string;
  env: NodeJS.ProcessEnv;
  git: ProjectGit;
}

type GitQuery = (cwd: string, args: string[], signal?: AbortSignal, env?: NodeJS.ProcessEnv, allowedExitCode?: number) => Promise<string>;
async function exists(path: string) {
  try { await access(path); return true; }
  catch { return false; }
}

export async function requireOpenSpecConfig(root: string) {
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

/** The same read-only binding proof used for Runtime engineering and project registration. */
export async function verifyProjectRepository(project: string, query: GitQuery, signal: AbortSignal): Promise<ProjectRepository> {
  try {
    const root = await realpath(project);
    const marker = join(root, ".git");
    const gitDir = await realpath(await query(root,
      ["rev-parse", "--resolve-git-dir", marker], signal));
    const backLink = join(gitDir, "gitdir");
    const linkedMarker = gitDir !== marker && await exists(backLink)
      ? await realpath(resolve(gitDir, (await readFile(backLink, "utf8")).trim()))
      : undefined;
    if (linkedMarker && linkedMarker !== marker)
      throw new Error("Git 元数据未指回绑定项目的 .git 文件");
    const env = { GIT_DIR: gitDir, GIT_WORK_TREE: root };
    const git: ProjectGit = (args, allowedExitCode, commandSignal = signal) =>
      query(root, args, commandSignal, env, allowedExitCode);

    const discovery = await query(root,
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
        if (await realpath(foundRoot) === root) return { root, gitDir, env, git };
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
    return { root, gitDir, env, git };
  } catch (error) {
    signal.throwIfAborted();
    throw new AppError(400, "PROJECT_ROOT",
      `无法核对绑定项目 ${project} 的 Git 工作目录。请核对项目登记的仓库根目录。\n${errorText(error)}`);
  }
}

export const repositoryGit: GitQuery = async (cwd, args, signal, env, allowedExitCode) => {
  const result = await executeGit(args, { cwd, env, signal, timeoutMs: 5000 });
  if (result.exitCode === allowedExitCode && result.exitCode !== 0) return "";
  if (result.exitCode) throw new AppError(409, "GIT_FAILED", gitDiagnostic(result.stderr.toString().trim()) || "Git 命令未成功");
  return result.stdout.toString().replace(/\r?\n$/, "");
};

export async function repositoryPreparation(repository: ProjectRepository): Promise<ProjectPreparation[]> {
  const result: ProjectPreparation[] = [];
  if (!await repository.git(["rev-parse", "--verify", "HEAD^{commit}"], 128)) result.push("commit");
  if (!await repository.git(["symbolic-ref", "--short", "HEAD"], 1)) result.push("branch");
  try { await requireOpenSpecConfig(repository.root); }
  catch (error) {
    if (!(error instanceof AppError) || error.code !== "OPENSPEC_NOT_INITIALIZED") throw error;
    result.push("openspec");
  }
  return result;
}
