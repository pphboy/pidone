import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import Database from "better-sqlite3";
import { loadSkillsFromDir } from "@earendil-works/pi-coding-agent";

import type { ServerConfig } from "./config.js";
import { AppError, newId } from "./store.js";
import {
  agentResourceRoles,
  resourceLimits,
  resourcePathSchema,
  skillDescriptionSchema,
  skillNameSchema,
  type AgentResourcesView,
  type ProjectInstructionsView,
  type ProjectSkillDetail,
  type ProjectSkillSummary,
  type ResourceFileNode,
  type ResourceMutationResult,
  type RoleResourcesView,
  type SkillCreateInput,
  type SkillFileView,
  type SkillImportInput,
} from "../shared/agent-resources.js";
import type { Role } from "../shared/contracts.js";

interface SkillRecord {
  id: string;
  name: string;
  sourceDirectory: string;
  roles: Record<Role, boolean>;
  version: number;
}

export interface RoleResources {
  role: Role;
  key: string;
  skillIds: string[];
  skillDirs: string[];
  skillVersions?: string[];
  instruction: string;
  instructionVersion: string;
}

export interface RoleResourcesLease extends RoleResources {
  release(): void;
}

const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const emptyVersion = hash("");
const recordName = "resource.json";
const instructionName = "AGENTS.md";
const skillIdPattern = /^S-[a-z0-9]+$/;

const mimeTypes: Record<string, string> = {
  ".md": "text/markdown",
  ".mdx": "text/markdown",
  ".txt": "text/plain",
  ".json": "application/json",
  ".jsonc": "application/json",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".toml": "text/plain",
  ".csv": "text/csv",
  ".html": "text/html",
  ".htm": "text/html",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".sh": "text/x-shellscript",
  ".ts": "text/typescript",
  ".js": "text/javascript",
  ".py": "text/x-python",
};
function mimeType(path: string) {
  return mimeTypes[path.slice(path.lastIndexOf(".")).toLowerCase()] ?? "application/octet-stream";
}
function isBinary(bytes: Buffer) {
  if (bytes.includes(0)) return true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return false;
  } catch {
    return true;
  }
}
function emptyRoles(): Record<Role, boolean> {
  return { main: false, taskLead: false, worker: false };
}
function roleList(record: SkillRecord): Role[] {
  return agentResourceRoles.filter((role) => record.roles[role]);
}
function decodeFiles(input: SkillImportInput) {
  let total = 0;
  const roots = new Set<string>();
  const files = input.files.map((file) => {
    if (file.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data))
      throw new AppError(400, "INVALID_IMPORT", `${file.path}：文件编码无效`);
    const bytes = Buffer.from(file.data, "base64");
    if (bytes.toString("base64") !== file.data)
      throw new AppError(400, "INVALID_IMPORT", `${file.path}：文件编码无效`);
    if (bytes.length > resourceLimits.fileBytes)
      throw new AppError(413, "IMPORT_TOO_LARGE", `${file.path}：单个文件超过 5 MiB`);
    total += bytes.length;
    const parts = file.path.split("/");
    roots.add(parts[0]!);
    return { relative: parts.slice(1).join("/"), bytes };
  });
  if (total > resourceLimits.importBytes)
    throw new AppError(413, "IMPORT_TOO_LARGE", "导入目录超过 12 MiB，请缩小后重新选择");
  if (roots.size !== 1 || files.some((file) => !file.relative))
    throw new AppError(400, "INVALID_IMPORT", "请选择一个包含文件与根 SKILL.md 的 Skill 文件夹");
  if (new Set(files.map((file) => file.relative)).size !== files.length)
    throw new AppError(400, "INVALID_IMPORT", "导入目录包含重复文件路径");
  return { root: [...roots][0]!, files };
}

/**
 * Global native Skill directories with project-owned role references and
 * instructions.
 */
export class AgentResources {
  readonly root: string;
  private readonly skillsRoot: string;
  private readonly instructionsRoot: string;
  private readonly stagingRoot: string;
  private readonly removedRoot: string;
  private tail: Promise<void> = Promise.resolve();
  private readonly selectionsPath: string;
  private db?: Database.Database;
  private selections: Record<string, { roles: Record<Role, boolean>; version: number }> = {};
  private migrationWarnings: string[] = [];

  constructor(readonly config: ServerConfig) {
    this.root = join(config.dataDir, "agent-resources");
    const globalRoot = config.globalSkillsDir ?? join(homedir(), ".pidone", "agent-resources");
    this.skillsRoot = join(globalRoot, "skills");
    this.instructionsRoot = join(this.root, "instructions");
    this.stagingRoot = join(globalRoot, ".staging");
    this.removedRoot = join(globalRoot, ".removed");
    this.selectionsPath = join(this.root, "skill-selections.json");
  }

  private locked<T>(action: () => Promise<T>): Promise<T> {
    const run = this.tail.then(() => this.coordinated(action), () => this.coordinated(action));
    this.tail = run.then(
      () => {},
      () => {},
    );
    return run;
  }
  private async coordinated<T>(action: () => Promise<T>): Promise<T> {
    await this.ensureRoot();
    if (!this.db) {
      this.db = new Database(join(dirname(this.skillsRoot), "coordination.sqlite"));
      this.db.pragma("busy_timeout = 0");
    }
    const db = this.db;
    for (;;) {
      try { db.exec("BEGIN IMMEDIATE"); break; }
      catch (error) {
        if ((error as { code?: string }).code !== "SQLITE_BUSY") throw error;
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
    }
    try {
      db.exec("CREATE TABLE IF NOT EXISTS leases (token TEXT PRIMARY KEY, pid INTEGER NOT NULL, skill_id TEXT NOT NULL)");
      await this.loadSelections();
      const result = await action();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  private async loadSelections() {
    try {
      const data = JSON.parse(await readFile(this.selectionsPath, "utf8"));
      this.selections = data.selections;
      this.migrationWarnings = data.warnings;
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    this.selections = {};
    this.migrationWarnings = [];
    const legacyRoot = join(this.root, "skills");
    let entries: string[];
    try { entries = await readdir(legacyRoot); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      entries = [];
    }
    for (const id of entries.filter((item) => skillIdPattern.test(item))) {
      const legacyPath = join(legacyRoot, id);
      try {
        for (const path of [legacyRoot, legacyPath, join(legacyPath, recordName), join(legacyPath, "content")]) {
          if ((await lstat(path)).isSymbolicLink()) throw new Error("不支持符号链接");
        }
        const record = JSON.parse(await readFile(join(legacyPath, recordName), "utf8")) as SkillRecord;
        if (!record || record.id !== id || typeof record.name !== "string" ||
            !skillNameSchema.safeParse(record.name).success || skillNameSchema.parse(record.name) !== record.name ||
            typeof record.sourceDirectory !== "string" || !Number.isSafeInteger(record.version) || record.version < 0 ||
            !record.roles || agentResourceRoles.some((role) => typeof record.roles[role] !== "boolean"))
          throw new Error("元数据无效");
        const legacyContent = join(legacyPath, "content", record.name);
        await this.validateLegacyContent(legacyContent, record.name);
        const existing = (await this.records()).find((item) => item.name === record.name);
        if (existing && await this.directoryVersion(legacyContent) !== await this.directoryVersion(this.contentRoot(existing))) {
          this.migrationWarnings.push(`Skill ${record.name} 与全局内容冲突，旧文件和选择保留在 ${legacyPath}`);
          continue;
        }
        let target = existing;
        if (!target) {
          target = { ...record, id: newId("S"), roles: emptyRoles(), version: 0 };
          const staging = join(this.stagingRoot, `migration-${randomUUID()}`);
          try {
            await mkdir(join(staging, "content"), { recursive: true, mode: 0o700 });
            await cp(legacyContent, join(staging, "content", record.name), { recursive: true, errorOnExist: true });
            await writeFile(join(staging, recordName), JSON.stringify(target) + "\n", { mode: 0o600 });
            await rename(staging, this.skillRoot(target.id));
          } finally { await rm(staging, { recursive: true, force: true }); }
        }
        this.selections[target.id] = { roles: { ...emptyRoles(), ...record.roles }, version: record.version };
      } catch {
        this.migrationWarnings.push(`Skill ${id} 无法迁移，旧文件和选择保留在 ${legacyPath}`);
      }
    }
    await this.saveSelections();
  }
  private async validateLegacyContent(root: string, name: string) {
    let count = 0;
    let total = 0;
    const visit = async (path: string, relative: string): Promise<void> => {
      const info = await lstat(path);
      if (info.isSymbolicLink()) throw new Error("不支持符号链接");
      if (info.isDirectory()) {
        for (const entry of await readdir(path)) {
          const child = relative ? `${relative}/${entry}` : entry;
          resourcePathSchema.parse(child);
          await visit(join(path, entry), child);
        }
      } else if (info.isFile()) {
        count++;
        total += info.size;
        if (count > resourceLimits.importFiles || info.size > resourceLimits.fileBytes || total > resourceLimits.importBytes)
          throw new Error("文件超过导入限制");
      } else throw new Error("不支持的文件类型");
    };
    await visit(root, "");
    const result = loadSkillsFromDir({ dir: root, source: "project" });
    const skill = result.skills.find((item) => resolve(item.filePath) === resolve(join(root, "SKILL.md")));
    if (!skill || skill.name !== name || !skillDescriptionSchema.safeParse(skill.description).success)
      throw new Error("主说明无效");
  }
  private async saveSelections() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await this.atomicWrite(this.selectionsPath, JSON.stringify({ selections: this.selections, warnings: this.migrationWarnings }, null, 2) + "\n");
  }
  private async ensureRoot() {
    await Promise.all(
      [this.skillsRoot, this.instructionsRoot, this.stagingRoot, this.removedRoot].map(
        (path) => mkdir(path, { recursive: true, mode: 0o700 }),
      ),
    );
  }
  private skillRoot(id: string) {
    if (!skillIdPattern.test(id))
      throw new AppError(404, "SKILL_NOT_FOUND", "找不到该全局 Skill");
    return join(this.skillsRoot, id);
  }
  private recordPath(id: string) {
    return join(this.skillRoot(id), recordName);
  }
  private contentRoot(record: SkillRecord) {
    return join(this.skillRoot(record.id), "content", record.name);
  }
  private async readRecord(id: string): Promise<SkillRecord> {
    try {
      const value = JSON.parse(await readFile(this.recordPath(id), "utf8")) as SkillRecord;
      if (
        value.id !== id ||
        typeof value.name !== "string" ||
        typeof value.version !== "number" ||
        !value.roles
      )
        throw new Error("invalid record");
      const selection = this.selections[id];
      return { ...value, roles: { ...emptyRoles(), ...selection?.roles }, version: selection?.version ?? 0 };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        throw new AppError(404, "SKILL_NOT_FOUND", "找不到该全局 Skill");
      if (error instanceof AppError) throw error;
      throw new AppError(409, "SKILL_RECORD_INVALID", "Skill 元数据无法读取，请检查全局资源目录");
    }
  }
  private async records(): Promise<SkillRecord[]> {
    let entries;
    try {
      entries = await readdir(this.skillsRoot, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const records: SkillRecord[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !skillIdPattern.test(entry.name)) continue;
      try {
        records.push(await this.readRecord(entry.name));
      } catch {
        // An unreadable/staging leftover is not part of the usable library.
      }
    }
    return records;
  }
  private async writeRecord(record: SkillRecord) {
    await this.atomicWrite(
      this.recordPath(record.id),
      JSON.stringify(record, null, 2) + "\n",
    );
  }
  private async atomicWrite(path: string, data: string | Buffer) {
    const temporary = join(dirname(path), `.write-${randomUUID()}`);
    try {
      await writeFile(temporary, data, { mode: 0o600 });
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }
  private async safeTarget(contentRoot: string, relative: string) {
    resourcePathSchema.parse(relative);
    let current = contentRoot;
    for (const part of relative.split("/")) {
      current = join(current, part);
      try {
        if ((await lstat(current)).isSymbolicLink())
          throw new AppError(400, "UNSAFE_PATH", "文件路径包含不受支持的链接");
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") break;
        if (code === "ENOTDIR")
          throw new AppError(409, "RESOURCE_CONFLICT", "上级路径已经是文件");
        throw error;
      }
    }
    const target = resolve(contentRoot, relative);
    if (target !== contentRoot && !target.startsWith(contentRoot + sep))
      throw new AppError(400, "UNSAFE_PATH", "文件路径越出该 Skill");
    return target;
  }
  private async skillMeta(record: SkillRecord) {
    const root = this.contentRoot(record);
    const result = loadSkillsFromDir({ dir: root, source: "project" });
    const skill = result.skills.find((item) => resolve(item.filePath) === resolve(join(root, "SKILL.md"))) ??
      result.skills[0];
    if (!skill || !skill.description.trim())
      throw new AppError(400, "INVALID_SKILL", "根 SKILL.md 无法按原生 Skill 格式识别");
    return skill;
  }
  private async fileVersion(path: string) {
    return hash(await readFile(path));
  }
  private async directoryVersion(path: string): Promise<string> {
    const tree = await this.walk(path, "");
    return tree.version;
  }
  private async walk(dir: string, relative: string): Promise<ResourceFileNode> {
    const entries = await readdir(dir, { withFileTypes: true });
    const children: ResourceFileNode[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const childPath = join(dir, entry.name);
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) children.push(await this.walk(childPath, childRelative));
      else if (entry.isFile()) {
        const info = await lstat(childPath);
        const bytes = await readFile(childPath);
        children.push({
          name: entry.name,
          path: childRelative,
          kind: "file",
          size: info.size,
          binary: isBinary(bytes),
          version: hash(bytes),
        });
      }
    }
    children.sort((a, b) => {
      if (a.path === "SKILL.md") return -1;
      if (b.path === "SKILL.md") return 1;
      if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return {
      name: relative ? basename(relative) : basename(dir),
      path: relative,
      kind: "directory",
      version: hash(children.map((child) => `${child.name}:${child.version}`).join("\n")),
      children,
    };
  }
  private fileCount(tree: ResourceFileNode): number {
    return (tree.children ?? []).reduce(
      (count, child) =>
        count + (child.kind === "file" ? 1 : this.fileCount(child)),
      0,
    );
  }
  private async summary(record: SkillRecord, tree?: ResourceFileNode): Promise<ProjectSkillSummary> {
    const root = this.contentRoot(record);
    tree ??= await this.walk(root, "");
    let name = record.name;
    let description = "";
    try {
      const skill = await this.skillMeta(record);
      name = skill.name;
      description = skill.description;
    } catch {
      // Fall back to the stored values so a damaged entry stays visible.
    }
    return {
      id: record.id,
      name,
      description,
      sourceDirectory: record.sourceDirectory,
      roles: roleList(record),
      selectionVersion: record.version,
      contentVersion: tree.version,
      fileCount: this.fileCount(tree),
    };
  }
  private async instruction(role: Role): Promise<{ content: string; version: string }> {
    try {
      const content = await readFile(this.instructionPath(role), "utf8");
      return { content, version: hash(content) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return { content: "", version: emptyVersion };
      throw error;
    }
  }
  private instructionPath(role: Role) {
    if (!agentResourceRoles.includes(role))
      throw new AppError(400, "INVALID_ROLE", "角色无效");
    return join(this.instructionsRoot, role, instructionName);
  }
  private assertNotInUse(skillId: string) {
    const rows = this.db!.prepare("SELECT token, pid FROM leases WHERE skill_id = ?").all(skillId) as { token: string; pid: number }[];
    for (const row of rows) {
      try { process.kill(row.pid, 0); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") this.db!.prepare("DELETE FROM leases WHERE token = ?").run(row.token);
      }
    }
    if (this.db!.prepare("SELECT 1 FROM leases WHERE skill_id = ? LIMIT 1").get(skillId))
      throw new AppError(
        409,
        "SKILL_IN_USE",
        "该 Skill 正在被 Agent 使用，请等待相关调用结束或停止后再操作",
      );
  }
  private async checkVersion(actual: string, expected: string, label: string) {
    if (actual !== expected)
      throw new AppError(
        409,
        "RESOURCE_VERSION_CONFLICT",
        `${label}已被其他操作更新，请重新读取后核对再保存`,
      );
  }
  private async checkSkillVersion(record: SkillRecord, expected: string) {
    const version = await this.directoryVersion(this.contentRoot(record));
    await this.checkVersion(version, expected, `Skill ${record.name} `);
  }
  private async nameInUse(name: string) {
    return (await this.records()).some((record) => record.name === name);
  }
  private async validateMainDescription(content: string, name: string) {
    const directory = join(this.stagingRoot, `validate-${randomUUID()}`);
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(join(directory, "SKILL.md"), content, { mode: 0o600 });
      const result = loadSkillsFromDir({ dir: directory, source: "project" });
      const skill = result.skills[0];
      if (!skill || !skill.description.trim())
        throw new AppError(400, "INVALID_MAIN_DESCRIPTION", "主说明无法按原生 Skill 格式识别");
      if (skill.name !== name)
        throw new AppError(
          400,
          "INVALID_MAIN_DESCRIPTION",
          "主说明不能更改该 Skill 的固定名称；如需改名请重新导入",
        );
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }
  private minimalSkill(name: string, description: string) {
    return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${name}\n\n## 使用方法\n\n在此填写该 Skill 的工作方法。\n`;
  }

  list(): Promise<AgentResourcesView> {
    return this.locked(async () => {
      await this.ensureRoot();
      const skills = (await this.records()).map((record) => this.summary(record));
      const summaries = await Promise.all(skills);
      summaries.sort((a, b) => a.name.localeCompare(b.name));
      const roles = await Promise.all(
        agentResourceRoles.map(async (role) => {
          const instruction = await this.instruction(role);
          return {
            role,
            skillIds: summaries.filter((skill) => skill.roles.includes(role)).map((skill) => skill.id),
            instruction: instruction.content,
            instructionVersion: instruction.version,
          };
        }),
      );
      return {
        skills: summaries,
        roles,
        projectInstructions: await this.projectInstructionsLocked(),
        migrationWarnings: this.migrationWarnings,
      };
    });
  }
  detail(id: string): Promise<ProjectSkillDetail> {
    return this.locked(async () => {
      const record = await this.readRecord(id);
      const tree = await this.walk(this.contentRoot(record), "");
      return { ...(await this.summary(record, tree)), tree };
    });
  }
  readFile(id: string, path: string): Promise<SkillFileView> {
    return this.locked(async () => {
      const record = await this.readRecord(id);
      return this.readFileLocked(record, path);
    });
  }
  createSkill(input: SkillCreateInput): Promise<ProjectSkillSummary> {
    return this.locked(async () => {
      const name = skillNameSchema.parse(input.name);
      const description = skillDescriptionSchema.parse(input.description);
      await this.ensureRoot();
      if (await this.nameInUse(name))
        throw new AppError(409, "SKILL_NAME_CONFLICT", `全局库中已有名为 ${name} 的 Skill`);
      const id = newId("S");
      const staging = join(this.stagingRoot, `new-${randomUUID()}`);
      const content = join(staging, "content", name);
      try {
        await mkdir(content, { recursive: true, mode: 0o700 });
        await writeFile(join(content, "SKILL.md"), this.minimalSkill(name, description), {
          mode: 0o600,
        });
        const record: SkillRecord = {
          id,
          name,
          sourceDirectory: "",
          roles: emptyRoles(),
          version: 0,
        };
        await writeFile(join(staging, recordName), JSON.stringify(record, null, 2) + "\n", {
          mode: 0o600,
        });
        await rename(staging, this.skillRoot(id));
        return await this.summary(record);
      } catch (error) {
        await rm(staging, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    });
  }
  importSkill(input: SkillImportInput): Promise<ProjectSkillSummary> {
    return this.locked(async () => {
      await this.ensureRoot();
      const decoded = decodeFiles(input);
      const id = newId("S");
      const staging = join(this.stagingRoot, `import-${randomUUID()}`);
      const content = join(staging, "content", "imported");
      try {
        for (const file of decoded.files) {
          const target = await this.safeTarget(content, file.relative);
          await mkdir(dirname(target), { recursive: true, mode: 0o700 });
          await writeFile(target, file.bytes, { flag: "wx", mode: 0o600 });
        }
        const result = loadSkillsFromDir({ dir: content, source: "project" });
        const skill = result.skills.find(
          (item) => resolve(item.filePath) === resolve(join(content, "SKILL.md")),
        );
        if (!skill || !skill.description.trim())
          throw new AppError(
            400,
            "INVALID_IMPORT",
            "所选目录的根目录需要包含有效的 SKILL.md",
          );
        const name = skillNameSchema.parse(skill.name);
        const description = skillDescriptionSchema.parse(skill.description);
        if (await this.nameInUse(name))
          throw new AppError(409, "SKILL_NAME_CONFLICT", `全局库中已有名为 ${name} 的 Skill`);
        await rename(content, join(staging, "content", name));
        const record: SkillRecord = {
          id,
          name,
          sourceDirectory: decoded.root,
          roles: emptyRoles(),
          version: 0,
        };
        await writeFile(join(staging, recordName), JSON.stringify(record, null, 2) + "\n", {
          mode: 0o600,
        });
        await rename(staging, this.skillRoot(id));
        return await this.summary(record);
      } catch (error) {
        await rm(staging, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    });
  }
  createFile(id: string, path: string, content: string): Promise<SkillFileView> {
    return this.locked(async () => {
      const record = await this.readRecord(id);
      this.assertNotInUse(id);
      const root = this.contentRoot(record);
      const target = await this.safeTarget(root, path);
      try {
        await lstat(target);
        throw new AppError(409, "RESOURCE_EXISTS", "该路径已存在，请使用其他名称");
      } catch (error) {
        if (error instanceof AppError) throw error;
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const bytes = Buffer.from(content, "utf8");
      if (bytes.length > resourceLimits.fileBytes)
        throw new AppError(413, "RESOURCE_TOO_LARGE", "文件超过 5 MiB");
      try {
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST")
          throw new AppError(409, "RESOURCE_EXISTS", "该路径已存在，请使用其他名称");
        if ((error as NodeJS.ErrnoException).code === "ENOTDIR")
          throw new AppError(409, "RESOURCE_CONFLICT", "上级路径已经是文件");
        throw error;
      }
      return this.readFileLocked(record, path);
    });
  }
  private async readFileLocked(record: SkillRecord, path: string): Promise<SkillFileView> {
    const target = await this.safeTarget(this.contentRoot(record), path);
    let info;
    try {
      info = await lstat(target);
    } catch {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "找不到该文件");
    }
    if (!info.isFile())
      throw new AppError(400, "RESOURCE_NOT_FILE", "该路径不是文件");
    const bytes = await readFile(target);
    const binary = isBinary(bytes);
    return {
      path,
      size: bytes.length,
      binary,
      encoding: binary ? "base64" : "utf8",
      content: binary ? bytes.toString("base64") : bytes.toString("utf8"),
      version: hash(bytes),
      mimeType: mimeType(path),
    };
  }
  saveFile(id: string, path: string, content: string, expectedVersion: string): Promise<SkillFileView> {
    return this.locked(async () => {
      const record = await this.readRecord(id);
      this.assertNotInUse(id);
      const target = await this.safeTarget(this.contentRoot(record), path);
      let info;
      try {
        info = await lstat(target);
      } catch {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "找不到该文件");
      }
      if (!info.isFile()) throw new AppError(400, "RESOURCE_NOT_FILE", "该路径不是文件");
      await this.checkVersion(await this.fileVersion(target), expectedVersion, "文件");
      const bytes = Buffer.from(content, "utf8");
      if (bytes.length > resourceLimits.fileBytes)
        throw new AppError(413, "RESOURCE_TOO_LARGE", "文件超过 5 MiB");
      if (path === "SKILL.md") await this.validateMainDescription(content, record.name);
      await this.atomicWrite(target, bytes);
      return this.readFileLocked(record, path);
    });
  }
  deleteTarget(
    id: string,
    path: string,
    expectedVersion: string,
  ): Promise<ResourceMutationResult> {
    return this.locked(async () => {
      const record = await this.readRecord(id);
      this.assertNotInUse(id);
      if (path === "SKILL.md")
        throw new AppError(409, "MAIN_DESCRIPTION_PROTECTED", "主说明只能随整个 Skill 一起删除");
      const root = this.contentRoot(record);
      const target = await this.safeTarget(root, path);
      let info;
      try {
        info = await lstat(target);
      } catch {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "找不到要删除的对象");
      }
      if (info.isSymbolicLink())
        throw new AppError(400, "UNSAFE_PATH", "文件路径包含不受支持的链接");
      const version = info.isDirectory()
        ? await this.directoryVersion(target)
        : await this.fileVersion(target);
      await this.checkVersion(version, expectedVersion, info.isDirectory() ? "目录" : "文件");
      await mkdir(this.removedRoot, { recursive: true, mode: 0o700 });
      const removed = join(this.removedRoot, `removed-${randomUUID()}`);
      await rename(target, removed);
      return this.cleanup(removed);
    });
  }
  deleteSkill(id: string, expectedVersion: string): Promise<ResourceMutationResult> {
    return this.locked(async () => {
      const record = await this.readRecord(id);
      this.assertNotInUse(id);
      await this.checkSkillVersion(record, expectedVersion);
      await mkdir(this.removedRoot, { recursive: true, mode: 0o700 });
      const removed = join(this.removedRoot, `${id}-${randomUUID()}`);
      await rename(this.skillRoot(id), removed);
      return this.cleanup(removed);
    });
  }
  private async cleanup(removed: string): Promise<ResourceMutationResult> {
    try {
      await rm(removed, { recursive: true, force: true });
      return { committed: true, cleanup: { ok: true } };
    } catch (error) {
      return {
        committed: true,
        cleanup: {
          ok: false,
          message: `删除已生效，但磁盘清理失败：${(error as Error).message}`,
        },
      };
    }
  }
  setRoleSkill(
    role: Role,
    skillId: string,
    selected: boolean,
    expectedVersion: number,
  ): Promise<RoleResourcesView> {
    return this.locked(async () => {
      if (!agentResourceRoles.includes(role))
        throw new AppError(400, "INVALID_ROLE", "角色无效");
      const record = await this.readRecord(skillId);
      if (record.version !== expectedVersion)
        throw new AppError(
          409,
          "RESOURCE_VERSION_CONFLICT",
          "角色选择已被其他操作更新，请重新读取后核对",
        );
      record.roles[role] = selected;
      record.version += 1;
      this.selections[skillId] = { roles: record.roles, version: record.version };
      await this.saveSelections();
      return this.roleView(role);
    });
  }
  writeInstruction(
    role: Role,
    content: string,
    expectedVersion: string,
  ): Promise<RoleResourcesView> {
    return this.locked(async () => {
      if (!agentResourceRoles.includes(role))
        throw new AppError(400, "INVALID_ROLE", "角色无效");
      const current = await this.instruction(role);
      await this.checkVersion(current.version, expectedVersion, "角色指令");
      await mkdir(dirname(this.instructionPath(role)), { recursive: true, mode: 0o700 });
      await this.atomicWrite(this.instructionPath(role), content);
      return this.roleView(role);
    });
  }
  private async roleView(role: Role): Promise<RoleResourcesView> {
    const instruction = await this.instruction(role);
    const selected = (await this.records()).filter((record) => record.roles[role]);
    return {
      role,
      skillIds: selected.map((record) => record.id),
      instruction: instruction.content,
      instructionVersion: instruction.version,
    };
  }
  projectInstructions(): Promise<ProjectInstructionsView> {
    return this.locked(() => this.projectInstructionsLocked());
  }
  private async projectInstructionsLocked(): Promise<ProjectInstructionsView> {
    const candidates = [
      "AGENTS.override.md",
      "AGENTS.md",
      "AGENTS.MD",
      "CLAUDE.md",
      "CLAUDE.MD",
    ];
    for (const candidate of candidates) {
      const path = resolve(this.config.project, candidate);
      try {
        const content = await readFile(path, "utf8");
        return { path, content, version: hash(content) };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return { path: null, content: "", version: emptyVersion };
  }
  /** Snapshot the selected resources and instruction for a new accepted call. */
  snapshot(role: Role): Promise<RoleResources> {
    return this.locked(() => this.snapshotLocked(role));
  }
  private async snapshotLocked(role: Role): Promise<RoleResources> {
    await this.ensureRoot();
    const records = (await this.records()).filter((record) => record.roles[role]);
    const selected: { id: string; name: string; version: string; dir: string }[] = [];
    for (const record of records) {
      const dir = this.contentRoot(record);
      try {
        await this.fileVersion(join(dir, "SKILL.md"));
        const version = await this.directoryVersion(dir);
        selected.push({ id: record.id, name: record.name, version, dir });
      } catch {
        // A skill whose content is missing is not loaded for the call.
      }
    }
    const instruction = await this.instruction(role);
    return {
      role,
      key: hash(
        JSON.stringify({
          role,
          skills: selected.map(({ id, name, version }) => ({ id, name, version })),
          instruction: instruction.version,
        }),
      ),
      skillIds: selected.map((skill) => skill.id),
      skillDirs: selected.map((skill) => skill.dir),
      skillVersions: selected.map((skill) => skill.version),
      instruction: instruction.content,
      instructionVersion: instruction.version,
    };
  }
  private async reserve(resources: RoleResources): Promise<() => void> {
    const tokens: string[] = [];
    for (let index = 0; index < resources.skillIds.length; index++) {
      const id = resources.skillIds[index]!;
      const record = await this.readRecord(id);
      if (resources.skillVersions && await this.directoryVersion(this.contentRoot(record)) !== resources.skillVersions[index])
        throw new AppError(409, "RESOURCE_VERSION_CONFLICT", "Skill 已更新，请重新发起调用");
      const token = randomUUID();
      this.db!.prepare("INSERT INTO leases VALUES (?, ?, ?)").run(token, process.pid, id);
      tokens.push(token);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      void this.locked(async () => {
        for (const token of tokens) this.db!.prepare("DELETE FROM leases WHERE token = ?").run(token);
      }).catch((error) => console.error("Failed to release skill lease", error));
    };
  }
  use(resources: RoleResources): Promise<() => void> {
    return this.locked(() => this.reserve(resources));
  }
  /** Snapshot and reserve resources in one serialized step. */
  acquire(role: Role): Promise<RoleResourcesLease> {
    return this.locked(async () => {
      const resources = await this.snapshotLocked(role);
      const release = await this.reserve(resources);
      return { ...resources, release };
    });
  }
  async close() {
    // Lease release is queued even after an actor has finished.
    await this.tail;
    this.db?.close();
    this.db = undefined;
  }
}
