import { opendir, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import type { ServiceConfig } from "./config.js";
import type { ProjectDirectories } from "../shared/projects.js";
import { projectDirectorySchema } from "../shared/projects.js";
import { isSemanticChangeName } from "../shared/task-identity.js";
import { AppError, errorText } from "./store.js";
import { samePath } from "./project-registry.js";
import { repositoryGit, repositoryPreparation, verifyProjectRepository } from "./repository.js";

function inside(root: string, value: string) {
  const rel = relative(root, value);
  return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

function taskDirectory(path: string) {
  const parts = path.split(sep);
  return parts.some((part, i) => part === ".pidone" && parts[i + 1] === "worktrees");
}

async function protectedRoots(config: ServiceConfig) {
  return Promise.all([config.root, config.piDir].map(async path => realpath(path).catch(() => resolve(path))));
}

function protectedDirectory(path: string, roots: string[]) {
  return roots.some(root => inside(root, path)) || taskDirectory(path) || path.split(sep).includes(".git");
}

async function localDirectory(path: string, config: ServiceConfig) {
  projectDirectorySchema.parse(path);
  if (!isAbsolute(path)) throw new AppError(400, "DIRECTORY_ABSOLUTE", "请选择本机绝对目录路径");
  let root: string;
  try {
    root = await realpath(path);
    if (!(await stat(root)).isDirectory()) throw new Error("不是目录");
  } catch (error) {
    throw new AppError(400, "DIRECTORY_UNAVAILABLE", `目录不可用：${errorText(error)}`);
  }
  if (protectedDirectory(root, await protectedRoots(config)))
    throw new AppError(400, "DIRECTORY_PROTECTED", "不能选择 PiDone 运行数据、Git 元数据或 Task 工作区");
  return root;
}

export async function listProjectDirectories(config: ServiceConfig, path = homedir()): Promise<ProjectDirectories> {
  const root = await localDirectory(path, config);
  const protectedPaths = await protectedRoots(config);
  const entries: ProjectDirectories["entries"] = [];
  let limited = false;
  try {
    const directory = await opendir(root);
    let inspected = 0;
    for await (const item of directory) {
      if (++inspected > 5000 || entries.length >= 1000) { limited = true; break; }
      if (!item.isDirectory() || item.name === ".git" || item.name === ".pidone") continue;
      const candidate = join(root, item.name);
      if (protectedDirectory(candidate, protectedPaths)) continue;
      entries.push({ name: item.name, path: candidate });
    }
  } catch (error) {
    throw new AppError(400, "DIRECTORY_UNAVAILABLE", `无法读取目录：${errorText(error)}`);
  }
  return { path: root, parent: samePath(dirname(root), root) ? null : dirname(root), entries: entries.sort((a,b) => a.name.localeCompare(b.name)), limited };
}

export async function inspectProjectDirectory(config: ServiceConfig, path: string, signal = new AbortController().signal) {
  const root = await localDirectory(path, config);
  const repository = await verifyProjectRepository(root, repositoryGit, signal);
  const commonDir = await realpath(await repository.git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  const bare = await repository.git(["config", "--bool", "--get", "core.bare"], 1);
  if (bare === "true") throw new AppError(400, "PROJECT_ROOT", "请选择有工作目录的 Git 仓库");
  if (!samePath(repository.gitDir, commonDir)) {
    const branch = await repository.git(["symbolic-ref", "--short", "HEAD"], 1);
    const taskId = (value: string) => /^T-[a-f0-9]+$/i.test(value) ||
      (value.startsWith("T-") && isSemanticChangeName(value.slice(2)));
    const branchId = branch.startsWith("pidone/t-") ? `T-${branch.slice("pidone/t-".length)}` : "";
    if (taskId(branchId) || taskId(basename(root)))
      throw new AppError(400, "PROJECT_ROOT", "Task Worktree 不能登记为项目");
  }
  if ((await protectedRoots(config)).some(path => inside(path, commonDir)))
    throw new AppError(400, "DIRECTORY_PROTECTED", "Git 元数据位于 PiDone 受管数据目录");
  return { root, commonDir, preparation: await repositoryPreparation(repository) };
}
