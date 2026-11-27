import { executeGit, gitDiagnostic } from "./git-executor.js";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, join, relative, isAbsolute } from "node:path";
import { loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import type { RoleResources } from "./agent-resources.js";
import type { ChatReference } from "../shared/contracts.js";
import { AppError, errorText } from "./store.js";

export async function workspaceFile(root: string, path: string) {
  if (!path || isAbsolute(path) || path.split(/[\\/]/).some((part) => part === ".." || part === ".git"))
    throw new Error("Invalid workspace path");
  const base = await realpath(root);
  const target = await realpath(join(base, path));
  const rel = relative(base, target);
  if (!rel || rel === ".." || rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(rel) || rel.split(/[\\/]/).includes(".git"))
    throw new Error("File outside workspace");
  if (!(await stat(target)).isFile()) throw new Error("Not a file");
  return target;
}

export async function fileCandidates(root: string, query: string) {
  try {
    const workspace = await realpath(root);
    const { stdout, stderr, exitCode } = await executeGit(["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      { cwd: workspace });
    if (exitCode) throw new Error(gitDiagnostic(stderr.toString().trim()) || `Git ls-files 退出码 ${exitCode}`);
    const needle = query.toLowerCase();
    const paths = [...new Set(stdout.toString().split("\0").filter((path) => path && path.toLowerCase().includes(needle)))];
    const items: { path: string; name: string; workspace: string }[] = [];
    for (const path of paths) {
      try { await workspaceFile(workspace, path); items.push({ path, name: basename(path), workspace }); }
      catch { continue; }
      if (items.length >= 100) break;
    }
    return items;
  } catch (error) {
    throw new AppError(503, "FILE_SEARCH_UNAVAILABLE", `工作区文件搜索不可用：${errorText(error)}`);
  }
}

export function skillCandidates(resources: RoleResources, query: string) {
  const needle = query.toLowerCase();
  return resources.skillDirs.flatMap((dir, index) => {
    const skill = loadSkillsFromDir({ dir, source: "project" }).skills.find((item) => item.filePath === join(dir, "SKILL.md"));
    if (!skill || !`${skill.name} ${skill.description}`.toLowerCase().includes(needle)) return [];
    return [{ id: resources.skillIds[index]!, name: skill.name, description: skill.description }];
  }).slice(0, 100);
}

export async function referencePrompt(root: string, resources: RoleResources, content: string, references: ChatReference[]) {
  const materials: string[] = [];
  const seenSkills = new Set<string>();
  let previousEnd = 0;
  for (const ref of [...references].sort((a, b) => a.start - b.start)) {
    const label = ref.kind === "file" ? `@${ref.path}` : `$${ref.name}`;
    if (ref.start < previousEnd || ref.end !== ref.start + label.length || content.slice(ref.start, ref.end) !== label)
      throw new AppError(400, "INVALID_REFERENCE", `${label}：引用与正文不匹配`);
    previousEnd = ref.end;
    if (ref.kind === "file") {
      try {
        if (await realpath(root) !== ref.workspace) throw new Error("Workspace changed");
        const path = await workspaceFile(root, ref.path);
        materials.push(`文件：${JSON.stringify(path)}`);
      } catch { throw new AppError(400, "INVALID_REFERENCE", `${label}：文件不存在或不属于当前工作区`); }
    } else {
      const index = resources.skillIds.indexOf(ref.id);
      const dir = resources.skillDirs[index];
      const skill = dir && loadSkillsFromDir({ dir, source: "project" }).skills.find((item) => item.filePath === join(dir, "SKILL.md"));
      if (!skill || skill.name !== ref.name) throw new AppError(400, "INVALID_REFERENCE", `${label}：Skill 已不可用`);
      if (seenSkills.has(ref.id)) continue;
      let text: string;
      try { text = await readFile(skill.filePath, "utf8"); }
      catch { throw new AppError(400, "INVALID_REFERENCE", `${label}：Skill 主说明不可读取`); }
      materials.push(`Skill ${skill.name}（目录 ${JSON.stringify(dir)}）：\n${text}`);
      seenSkills.add(ref.id);
    }
  }
  return materials.join("\n\n");
}
