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

function rootSkill(dir: string) {
  return loadSkillsFromDir({ dir, source: "project" }).skills.find(skill => skill.filePath === join(dir, "SKILL.md"));
}

export function roleSkillCatalog(resources: RoleResources) {
  if (resources.skillCatalog) return resources.skillCatalog.filter(skill => resources.skillIds.includes(skill.id));
  // Legacy snapshots may lack metadata. Never inspect an external directory to
  // build candidates: its ownership and selection must be checked by the lease.
  return resources.skillDirs.flatMap((dir, index) => {
    const id = resources.skillIds[index]!;
    if (id.startsWith("S-x")) return [];
    const skill = rootSkill(dir);
    return skill ? [{ id, name: skill.name, description: skill.description }] : [];
  });
}

export function skillCandidates(resources: RoleResources, query: string) {
  const needle = query.toLowerCase();
  return roleSkillCatalog(resources).filter(skill =>
    `${skill.name} ${skill.description}`.toLowerCase().includes(needle)).slice(0, 100);
}

export async function readSkillMaterial(resources: RoleResources, id: string, expectedName?: string, readCheckedMain?: () => Promise<string>) {
  const directory = resources.skillDirs[resources.skillIds.indexOf(id)];
  const label = expectedName ? `$${expectedName}` : id;
  const metadata = roleSkillCatalog(resources).find(skill => skill.id === id);
  if (!directory || !metadata || (expectedName !== undefined && metadata.name !== expectedName))
    throw new AppError(400, "INVALID_REFERENCE", `${label}：Skill 已不可用`);
  try {
    if (readCheckedMain) return { id, name: metadata.name, directory, content: await readCheckedMain() };
    if (id.startsWith("S-x")) {
      if (!resources.readAcceptedExternalFile) throw new Error("Missing accepted external reader");
      const content = await resources.readAcceptedExternalFile(id, "SKILL.md");
      return { id, name: metadata.name, directory, content };
    }
    const skill = rootSkill(directory);
    if (!skill || skill.name !== metadata.name) throw new Error("Skill changed");
    return { id, name: skill.name, directory, content: await readFile(skill.filePath, "utf8") };
  } catch {
    throw new AppError(400, "INVALID_REFERENCE", `${label}：Skill 主说明不可读取`);
  }
}

export async function referencePrompt(root: string, resources: RoleResources, content: string, references: ChatReference[]) {
  const materials: string[] = [];
  const seenSkills = new Map<string, string>();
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
      const previousName = seenSkills.get(ref.id);
      if (previousName !== undefined) {
        if (previousName !== ref.name) throw new AppError(400, "INVALID_REFERENCE", `${label}：Skill 已不可用`);
        continue;
      }
      const skill = await readSkillMaterial(resources, ref.id, ref.name);
      materials.push(`Skill ${skill.name}（目录 ${JSON.stringify(skill.directory)}）：\n${skill.content}`);
      seenSkills.set(ref.id, skill.name);
    }
  }
  return materials.join("\n\n");
}
