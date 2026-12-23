import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  cp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import Database from "better-sqlite3";
import { loadSkills, loadSkillsFromDir } from "@earendil-works/pi-coding-agent";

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
import { ExternalSkillsDiscovery, externalRoots, type ExternalScan } from "./external-skills.js";
import { readSkillMaterial } from "./chat-candidates.js";
import type {
  MainSkillAction, MainSkillActionOption, MainSkillActionResult, MainSkillActionStep,
  MainSkillInvocation, MainSkillSearchEntry, MainSkillSearchResult, MainSkillSource,
  ProposeSkillActionInput, SearchSkillsInput,
} from "../shared/main-skill-actions.js";
import { ExternalSkillCache } from "./external-skill-cache.js";
import type { DiscoveredSkillsView, GlobalSkillSummary } from "../shared/agent-resources.js";
import {
  executionRoles, type ExecutionRole, type ExecutionSelectionIssue, type ExecutionSkillDefaults,
  type ExecutionSkillIssue, type ExecutionSkillOption,
} from "../shared/execution-presets.js";

interface IndexedSkill extends ExecutionSkillOption {
  dir: string;
  external: boolean;
  version: string;
  invocation: MainSkillInvocation;
  sourceDirectory: string;
}

type ExecutionSkillCheck = IndexedSkill | ExecutionSkillIssue;

interface SkillRecord {
  id: string;
  name: string;
  sourceDirectory: string;
  roles: Record<Role, boolean>;
  version: number;
}

interface MainSkillIdentity {
  source: MainSkillSource;
  version: string;
  mainVersion: string;
  /** Canonical entry path and filesystem identity, not a user-provided path. */
  entryPath: string;
  directoryKey: string;
  entryKey: string;
}

/** Internal, serializable card data. Only target and options are public. */
export interface MainSkillActionPlan {
  projectKey: string;
  target: MainSkillSource;
  options: MainSkillActionOption[];
  identity: MainSkillIdentity;
  selectionVersion: number;
  globalRevision: number;
  replacement?: { identity: MainSkillIdentity; selectionVersion: number };
}

/** Issued only after the original action succeeds; never sent to the browser or model. */
export interface MainSkillMaterialAuthorization {
  projectKey: string;
  mode: "once" | "enabled";
  identity: MainSkillIdentity;
}

export interface MainSkillActionApplication {
  result: MainSkillActionResult;
  authorization?: MainSkillMaterialAuthorization;
}

interface MainSkillCandidate {
  source: MainSkillSource;
  description: string;
  invocation: MainSkillInvocation | null;
  live: boolean;
  assignable: boolean;
}

interface GlobalSelection { revision: number; skills: GlobalSkillSummary[] }

export interface RoleResources {
  role: Role;
  key: string;
  skillIds: string[];
  skillDirs: string[];
  skillVersions?: string[];
  skillCatalog?: { id: string; name: string; description: string }[];
  /** Management projection only; does not expand the $ candidates or actor index. */
  mainSkillSources?: { source: MainSkillSource; invocation: MainSkillInvocation; indexed: boolean }[];
  /** Explicit selections only: invalid items excluded from this call's index. */
  skillIssues?: ExecutionSkillIssue[];
  readAcceptedExternalFile?: (id: string, relative: string) => Promise<string>;
  resolveAcceptedExternalFile?: (id: string, relative: string) => Promise<string>;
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
const mainSkillSearchLimit = 40;
const mainSkillConflict = () => new AppError(409, "RESOURCE_VERSION_CONFLICT", "Skill 或选择已更新，请重新查询并核对来源");
const mainSkillNotAvailable = () => new AppError(409, "SKILL_ACTION_UNAVAILABLE", "该来源不可用或不符合此操作的条件");
const invocation = (disabled: boolean): MainSkillInvocation => disabled ? "explicit_only" : "on_demand";

function sameData(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
function sameExternalSource(a: GlobalSkillSummary, b: GlobalSkillSummary) {
  return a.id === b.id && a.name === b.name && a.directory === b.directory && a.scope === b.scope;
}
function mainSkillSource({ id, name, scope, ownership, sources, directory, sourceDirectory }: GlobalSkillSummary): MainSkillSource {
  return { id, name, scope, ownership, sources: [...sources].sort(), directory, sourceDirectory };
}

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
  private readonly projectRoot?: string;
  private readonly skillsRoot: string;
  get root(): string {
    if (!this.projectRoot) throw new Error("Project resources require project configuration");
    return this.projectRoot;
  }
  private get instructionsRoot(): string { return join(this.root, "instructions"); }
  private readonly stagingRoot: string;
  private readonly removedRoot: string;
  private tail: Promise<void> = Promise.resolve();
  private get selectionsPath(): string { return join(this.root, "skill-selections.json"); }
  private db?: Database.Database;
  private selections: Record<string, { roles: Record<Role, boolean>; version: number; external?: GlobalSkillSummary }> = {};
  private migrationWarnings: string[] = [];
  private readonly globalCache: ExternalSkillCache;
  private readonly projectCache?: ExternalSkillCache;

  constructor(readonly config: ServerConfig | { globalSkillsDir: string }) {
    this.projectRoot = "dataDir" in config ? join(config.dataDir, "agent-resources") : undefined;
    this.globalCache = ("globalSkillCache" in config ? config.globalSkillCache : undefined) ?? new ExternalSkillCache(new ExternalSkillsDiscovery("global", externalRoots({ scope: "global" })));
    if ("project" in config) this.projectCache = ("projectSkillCache" in config ? config.projectSkillCache : undefined) ?? new ExternalSkillCache(new ExternalSkillsDiscovery("project", externalRoots({ scope: "project", projectRoot: config.project }), config.project));
    const globalRoot = config.globalSkillsDir ?? join(homedir(), ".pidone", "agent-resources");
    this.skillsRoot = join(globalRoot, "skills");
    this.stagingRoot = join(globalRoot, ".staging");
    this.removedRoot = join(globalRoot, ".removed");
  }

  private locked<T>(action: () => Promise<T>, initializeSelections = true): Promise<T> {
    const coordinate = () => this.coordinated(action, initializeSelections);
    const run = this.tail.then(coordinate, coordinate);
    this.tail = run.then(
      () => {},
      () => {},
    );
    return run;
  }
  private async coordinated<T>(action: () => Promise<T>, initializeSelections: boolean): Promise<T> {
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
      if ("dataDir" in this.config) await this.loadSelections(initializeSelections);
      const result = await action();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      if (db.inTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
  private async readSelections(): Promise<{ selections: AgentResources["selections"]; warnings: string[] } | undefined> {
    try { return JSON.parse(await readFile(this.selectionsPath, "utf8")); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    }
  }
  private async loadSelections(initialize: boolean) {
    const data = await this.readSelections();
    if (data) {
      this.selections = data.selections;
      this.migrationWarnings = data.warnings;
      return;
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
    const legacyIds = entries.filter((item) => skillIdPattern.test(item));
    if (!initialize) {
      if (legacyIds.length) throw mainSkillConflict(); // Never migrate while querying or deciding a card.
      return;
    }
    for (const id of legacyIds) {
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
  private async saveSelections(selections = this.selections) {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await this.atomicWrite(this.selectionsPath, JSON.stringify({ selections, warnings: this.migrationWarnings }, null, 2) + "\n");
    this.selections = selections;
  }
  private async ensureRoot() {
    await Promise.all(
      [this.skillsRoot, ...(this.projectRoot ? [this.instructionsRoot] : []), this.stagingRoot, this.removedRoot].map(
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
  private async summary(record: SkillRecord, tree?: ResourceFileNode): Promise<ProjectSkillSummary & { contentVersion: string; fileCount: number }> {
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
      ownership: "managed",
      scope: "global",
      sources: ["pidone"],
      directory: root,
      available: true,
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

  private get globalSelectionPath(): string { return join(dirname(this.skillsRoot), "external-selection.json"); }
  private async globalSelection(): Promise<GlobalSelection> {
    try {
      const value = JSON.parse(await readFile(this.globalSelectionPath, "utf8"));
      if (!Number.isSafeInteger(value.revision) || value.revision < 0 || !Array.isArray(value.skills)) throw new Error("Invalid external selection");
      return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { revision: 0, skills: [] };
      throw error;
    }
  }
  private async saveGlobalSelection(value: GlobalSelection) {
    await this.atomicWrite(this.globalSelectionPath, JSON.stringify(value, null, 2) + "\n");
  }
  private async discoveredLocked(): Promise<DiscoveredSkillsView> {
    const scan = await this.globalCache.read();
    const selection = await this.globalSelection();
    const discovered = new Map(scan.skills.map(skill => [skill.id, skill]));
    const savedById = new Map(selection.skills.map(skill => [skill.id, skill]));
    const skills: GlobalSkillSummary[] = scan.skills.map(skill => {
      const saved = savedById.get(skill.id);
      return saved && saved.name !== skill.name ? { ...saved, available: false } : this.externalMetadata(skill);
    });
    for (const saved of selection.skills) {
      if (!discovered.has(saved.id)) skills.push({ ...saved, available: false });
    }
    return { skills, loadedIds: selection.skills.map(skill => skill.id), revision: selection.revision, scanStatus: scan.scanStatus };
  }
  discovered(): Promise<DiscoveredSkillsView> { return this.locked(() => this.discoveredLocked()); }
  refreshGlobal(): Promise<DiscoveredSkillsView> {
    return this.locked(async () => { await this.globalCache.refresh(); return this.discoveredLocked(); });
  }
  loadGlobal(ids: string[], expectedRevision: number) {
    return this.locked(async () => {
      const current = await this.globalSelection();
      await this.globalCache.read();
      if (current.revision !== expectedRevision) throw new AppError(409, "RESOURCE_VERSION_CONFLICT", "全局加载选择已更新，请重新读取");
      const old = new Map(current.skills.map(skill => [skill.id, skill]));
      const next: GlobalSkillSummary[] = [];
      for (const id of ids) {
        const resolved = await this.globalCache.discovery.resolve(id);
        const saved = old.get(id);
        if (!resolved && !saved) throw new AppError(409, "SKILL_NOT_FOUND", "Skill 不可用，请重新扫描");
        next.push(resolved && (!saved || saved.name === resolved.name) ? this.externalMetadata(resolved) : saved!);
      }
      await this.saveGlobalSelection({ revision: current.revision + 1, skills: next });
      return { ...await this.discoveredLocked(), addedCount: ids.filter(id => !old.has(id)).length };
    });
  }
  private externalMetadata(skill: GlobalSkillSummary): GlobalSkillSummary {
    const { id, name, description, ownership, scope, sources, directory, sourceDirectory } = skill;
    return { id, name, description, ownership, scope, sources, directory, sourceDirectory, available: true };
  }
  private projectExternal(skill: GlobalSkillSummary): ProjectSkillSummary {
    const selection = this.selections[skill.id];
    return { ...skill, roles: agentResourceRoles.filter(role => selection?.roles?.[role]), selectionVersion: selection?.version ?? 0 };
  }
  private async externalSummariesLocked(project: boolean): Promise<ProjectSkillSummary[]> {
    const selection = await this.globalSelection();
    await this.globalCache.read();
    const entries: GlobalSkillSummary[] = [];
    for (const saved of selection.skills) {
      const live = await this.globalCache.discovery.resolve(saved.id);
      const projectSelection = project ? this.selections[saved.id] : undefined;
      const projectSaved = projectSelection && agentResourceRoles.some(role => projectSelection.roles[role]) ? projectSelection.external : undefined;
      entries.push(live && live.name === saved.name && (!projectSaved || projectSaved.name === live.name) ? this.externalMetadata(live) : { ...(projectSaved ?? saved), available: false });
    }
    if (project && this.projectCache) {
      const scan = await this.projectCache.read();
      for (const item of scan.skills) {
        const live = await this.projectCache.discovery.resolve(item.id);
        if (live) {
          const selected = this.selections[item.id];
          const saved = selected && agentResourceRoles.some(role => selected.roles[role]) ? selected.external : undefined;
          entries.push(saved && saved.name !== live.name ? { ...saved, available: false } : this.externalMetadata(live));
        }
      }
      const ids = new Set(entries.map(item => item.id));
      for (const [id, selected] of Object.entries(this.selections)) {
        if (selected.external && agentResourceRoles.some(role => selected.roles[role]) && !ids.has(id)) entries.push({ ...selected.external, available: false });
      }
    }
    return entries.map(item => this.projectExternal(item));
  }
  refreshProject(): Promise<AgentResourcesView> {
    return this.locked(async () => { await this.globalCache.refresh(); await this.projectCache?.refresh(); }).then(() => this.list());
  }
  private async resolveExternalLocked(id: string, options?: { accepted?: boolean; expectedName?: string; explicit?: boolean }): Promise<GlobalSkillSummary & { disableModelInvocation: boolean }> {
    const global = await this.globalCache.read();
    const project = await this.projectCache?.read();
    const cache = global.skills.some(item => item.id === id) ? this.globalCache : project?.skills.some(item => item.id === id) ? this.projectCache : undefined;
    if (!cache) throw new AppError(404, "SKILL_NOT_FOUND", "Skill 不可用，请重新扫描");
    const selection = this.selections[id];
    const selectedExternal = selection && agentResourceRoles.some(role => selection.roles[role]) ? selection.external : undefined;
    const saved = cache === this.globalCache ? (await this.globalSelection()).skills.find(item => item.id === id) : selectedExternal;
    if (cache === this.globalCache && !options?.accepted && !saved)
      throw new AppError(404, options?.explicit ? "SKILL_NOT_LOADED" : "SKILL_NOT_FOUND", "Skill 未加载");
    const live = await cache.discovery.resolve(id);
    const projectSaved = selectedExternal;
    if (!live || (!options?.accepted && ((saved && saved.name !== live.name) || (projectSaved && projectSaved.name !== live.name))) || (options?.expectedName && options.expectedName !== live.name)) throw new AppError(404, "SKILL_NOT_FOUND", "Skill 不可用");
    return { ...this.externalMetadata(live), disableModelInvocation: live.disableModelInvocation };
  }
  resolveExternal(id: string, options?: { accepted?: boolean; expectedName?: string }): Promise<GlobalSkillSummary> {
    return this.locked(async () => this.externalMetadata(await this.resolveExternalLocked(id, options)));
  }
  private async resolveExternalFileLocked(id: string, relative: string, options?: { accepted?: boolean; expectedName?: string }): Promise<string> {
    resourcePathSchema.parse(relative);
    const skill = await this.resolveExternalLocked(id, options);
    const cache = skill.scope === "global" ? this.globalCache : this.projectCache;
    const target = await cache?.discovery.resolveFile(id, relative);
    if (!target) throw new AppError(404, "RESOURCE_NOT_FOUND", "找不到该文件");
    return target;
  }
  resolveExternalFile(id: string, relative: string, options?: { accepted?: boolean; expectedName?: string }): Promise<string> {
    return this.locked(() => this.resolveExternalFileLocked(id, relative, options));
  }
  private async externalTree(id: string, root: string, relative: string): Promise<ResourceFileNode> {
    const current = await this.resolveExternalLocked(id);
    if (current.directory !== root) throw new AppError(404, "SKILL_NOT_FOUND", "Skill 不可用");
    const dir = relative ? await this.safeTarget(root, relative) : root;
    const children: ResourceFileNode[] = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (!resourcePathSchema.safeParse(child).success) continue;
      if (entry.isSymbolicLink()) {
        if (child === "SKILL.md") {
          const target = await this.resolveExternalFileLocked(id, child);
          const info = await lstat(target);
          children.push({ name: entry.name, path: child, kind: "file", size: info.size, version: hash(`${info.size}:${info.mtimeMs}`) });
        }
        continue;
      }
      if (entry.isDirectory()) children.push(await this.externalTree(id, root, child));
      else if (entry.isFile()) {
        const info = await lstat(join(dir, entry.name));
        if (!info.isFile()) continue;
        children.push({ name: entry.name, path: child, kind: "file", size: info.size, version: hash(`${info.size}:${info.mtimeMs}`) });
      }
    }
    children.sort((a, b) => a.path === "SKILL.md" ? -1 : b.path === "SKILL.md" ? 1 : a.kind !== b.kind ? (a.kind === "directory" ? -1 : 1) : a.name.localeCompare(b.name));
    return { name: relative ? basename(relative) : basename(root), path: relative, kind: "directory", version: hash(children.map(child => `${child.name}:${child.version}`).join("\n")), children };
  }
  library(): Promise<{ skills: Omit<ProjectSkillSummary, "roles" | "selectionVersion">[] }> {
    return this.locked(async () => {
      const skills = [...await Promise.all((await this.records()).map(record => this.summary(record))), ...await this.externalSummariesLocked(false)];
      skills.sort((a, b) => a.name.localeCompare(b.name));
      return { skills: skills.map(({ roles: _roles, selectionVersion: _version, ...skill }) => skill) };
    });
  }
  list(): Promise<AgentResourcesView> {
    void this.root;
    return this.locked(async () => {
      await this.ensureRoot();
      const skills = (await this.records()).map((record) => this.summary(record));
      const summaries = [...await Promise.all(skills), ...await this.externalSummariesLocked(true)];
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
      if (id.startsWith("S-x")) {
        const skill = await this.resolveExternalLocked(id);
        const tree = await this.externalTree(id, skill.directory, "");
        return { ...this.projectExternal(skill), tree };
      }
      const record = await this.readRecord(id);
      const tree = await this.walk(this.contentRoot(record), "");
      return { ...(await this.summary(record, tree)), tree };
    });
  }
  readFile(id: string, path: string): Promise<SkillFileView> {
    return this.locked(async () => {
      if (id.startsWith("S-x")) {
        const target = await this.resolveExternalFileLocked(id, path);
        return this.readTargetFile(target, path);
      }
      const record = await this.readRecord(id);
      return this.readFileLocked(record, path);
    });
  }
  createSkill(input: SkillCreateInput): Promise<ProjectSkillSummary & { contentVersion: string; fileCount: number }> {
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
  importSkill(input: SkillImportInput): Promise<ProjectSkillSummary & { contentVersion: string; fileCount: number }> {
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
    return this.readTargetFile(target, path);
  }
  private async readTargetFile(target: string, path: string): Promise<SkillFileView> {
    let info;
    try {
      info = await lstat(target);
    } catch {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "找不到该文件");
    }
    if (!info.isFile())
      throw new AppError(400, "RESOURCE_NOT_FILE", "该路径不是文件");
    if (info.size > resourceLimits.fileBytes) throw new AppError(413, "RESOURCE_TOO_LARGE", "文件超过 5 MiB");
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
    replace?: { skillId: string; expectedVersion: number },
  ): Promise<RoleResourcesView> {
    void this.root;
    return this.locked(async () => {
      if (!agentResourceRoles.includes(role)) throw new AppError(400, "INVALID_ROLE", "角色无效");
      const conflict = () => new AppError(409, "RESOURCE_VERSION_CONFLICT", "角色选择已更新或同名 Skill 需要确认替换，请重新读取后核对");
      const records = await this.records();
      const external = await this.externalSummariesLocked(true);
      const managed = records.find(item => item.id === skillId);
      const existing = this.selections[skillId];
      if ((existing?.version ?? 0) !== expectedVersion) throw conflict();
      if (replace && (!selected || replace.skillId === skillId)) throw conflict();
      let target = external.find(item => item.id === skillId);
      // Unavailable selections can always be removed, but saved metadata never grants access.
      if (!managed && !target && !(existing && !selected)) throw new AppError(404, "SKILL_NOT_FOUND", "Skill 不可用");
      if (selected && !managed) {
        const live = await this.resolveExternalLocked(skillId);
        target = this.projectExternal(live);
      }
      const name = managed?.name ?? target?.name ?? existing?.external?.name;
      const same = [
        ...records.filter(item => item.id !== skillId && item.roles[role] && item.name === name).map(item => item.id),
        ...external.filter(item => item.id !== skillId && item.roles.includes(role) && item.name === name).map(item => item.id),
      ];
      if (selected) {
        if (replace) {
          const old = this.selections[replace.skillId];
          if (same.length !== 1 || same[0] !== replace.skillId || !old?.roles[role] || old.version !== replace.expectedVersion) throw conflict();
        } else if (same.length) throw conflict();
      }
      await this.saveSelections(this.nextRoleSkill(role, skillId, selected,
        !managed ? target ?? existing?.external : undefined, replace?.skillId));
      return this.roleView(role);
    });
  }
  private nextRoleSkill(role: Role, skillId: string, selected: boolean, external?: GlobalSkillSummary, replaceId?: string) {
    const next = { ...this.selections };
    if (replaceId) {
      const old = next[replaceId]!;
      next[replaceId] = { ...old, roles: { ...old.roles, [role]: false }, version: old.version + 1 };
    }
    const existing = next[skillId];
    next[skillId] = {
      roles: { ...emptyRoles(), ...existing?.roles, [role]: selected },
      version: (existing?.version ?? 0) + 1,
      ...(external && { external: this.externalMetadata(external) }),
    };
    return next;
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
    const selected = Object.entries(this.selections).filter(([, value]) => value.roles[role]);
    return {
      role,
      skillIds: selected.map(([id]) => id),
      instruction: instruction.content,
      instructionVersion: instruction.version,
    };
  }
  projectInstructions(): Promise<ProjectInstructionsView> {
    return this.locked(() => this.projectInstructionsLocked());
  }
  private async projectInstructionsLocked(): Promise<ProjectInstructionsView> {
    if (!("project" in this.config)) throw new Error("Project resources require project configuration");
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
  /** Available options and raw role assignments (including stale IDs, for correction). */
  executionSkillCandidates(): Promise<{ skills: ExecutionSkillOption[]; defaults: ExecutionSkillDefaults; issues: ExecutionSelectionIssue[] }> {
    return this.locked(async () => {
      const managed = await this.hasManagedLibrary() ? await this.records() : [];
      const external = await this.externalSummariesLocked(true);
      const options: ExecutionSkillOption[] = [
        ...managed.filter(record => skillNameSchema.safeParse(record.name).success)
          .map(record => ({ id: record.id, name: record.name, description: "", scope: "global" as const, sources: ["pidone" as const], available: false })),
        ...external.map(({ id, name, description, scope, sources }) => ({ id, name, description, scope, sources, available: false })),
      ];
      const assigned = (role: ExecutionRole) => Object.entries(this.selections).filter(([, value]) => value.roles[role]).map(([id]) => id);
      const ids = new Set([...options.map(skill => skill.id), ...assigned("taskLead"), ...assigned("worker")]);
      const checks = await this.checkExecutionSkills([...ids], false);
      const checked = new Map(checks.map(check => ["code" in check ? check.skillId : check.id, check]));
      const skills = options.map(option => {
        const check = checked.get(option.id);
        if (!check || "code" in check) return option;
        const { id, name, description, scope, sources, available } = check;
        return { id, name, description, scope, sources, available };
      }).sort((a, b) => a.name.localeCompare(b.name));
      const projectIds = new Set(skills.filter(skill => skill.scope === "project").map(skill => skill.id));
      const issues: ExecutionSelectionIssue[] = [];
      const defaultsFor = (role: ExecutionRole) => {
        const skillIds = assigned(role);
        const { issues: invalid } = this.validExecutionSkills(skillIds.map(id => checked.get(id)!));
        issues.push(...invalid.map(issue => ({ role, kind: "skill" as const, ...issue })));
        return { skillIds, projectSkillIds: skillIds.filter(id => projectIds.has(id)) };
      };
      return { skills, defaults: { taskLead: defaultsFor("taskLead"), worker: defaultsFor("worker") }, issues };
    });
  }
  /** Validate a team together against the current legal library, not project role membership. */
  validateExecutionSkills(selection: Record<ExecutionRole, readonly string[]>, globalOnly = false): Promise<ExecutionSelectionIssue[]> {
    return this.locked(async () => {
      const ids = [...new Set([...selection.taskLead, ...selection.worker])];
      const checked = new Map((await this.checkExecutionSkills(ids, false, globalOnly))
        .map(check => ["code" in check ? check.skillId : check.id, check]));
      return executionRoles.flatMap(role => this.validExecutionSkills(selection[role].map(id => checked.get(id)!)).issues
        .map(issue => ({ role, kind: "skill" as const, ...issue })));
    });
  }
  private mainProjectKey(): string {
    if (!("project" in this.config)) throw new Error("Project resources require project configuration");
    return JSON.stringify([this.config.project, this.root]);
  }
  private async mainSkillScan(cache: ExternalSkillCache | undefined, refresh = false): Promise<ExternalScan> {
    if (!cache) return { skills: [], scanStatus: "ready" };
    try { return await (refresh ? cache.refresh() : cache.read()); }
    catch { return { skills: [], scanStatus: "failed" }; }
  }
  private async mainSkillCandidate(id: string, saved?: GlobalSkillSummary, cached?: GlobalSkillSummary, previous?: MainSkillSource): Promise<MainSkillCandidate | undefined> {
    const assigned = this.selections[id];
    const projectSaved = assigned && agentResourceRoles.some(role => assigned.roles[role]) ? assigned.external : undefined;
    if (id.startsWith("S-x")) {
      const fallback = projectSaved ?? saved ?? cached;
      const cache = (cached ?? fallback ?? previous)?.scope === "global" ? this.globalCache : this.projectCache;
      const live = await cache?.discovery.resolve(id);
      const available = !!live && (!saved || sameExternalSource(saved, live)) && (!projectSaved || sameExternalSource(projectSaved, live));
      const metadata = available ? live : fallback;
      if (!metadata) return undefined;
      return { source: mainSkillSource(metadata), description: metadata.description, live: available,
        invocation: available ? invocation(live.disableModelInvocation) : null,
        assignable: available && (live.scope === "project" || !!saved) };
    }
    const managed = await this.hasManagedLibrary() ? await this.checkedManagedRecord(id).catch(() => undefined) : undefined;
    if (!managed) return undefined;
    const directory = this.contentRoot(managed);
    const checked = await this.checkManagedSkill(id, false, managed, true).catch(() => undefined);
    return { source: mainSkillSource({ id, name: managed.name, scope: "global", ownership: "managed", sources: ["pidone"],
      directory, sourceDirectory: managed.sourceDirectory, description: "", available: !!checked }),
      description: checked?.description ?? "", invocation: checked?.invocation ?? null, live: !!checked, assignable: !!checked };
  }
  /** Inventory only: never returns the role instruction, complete Skill text or an authorization. */
  searchMainSkills(accepted: RoleResources, input: SearchSkillsInput): Promise<MainSkillSearchResult> {
    if (accepted.role !== "main") throw new AppError(400, "INVALID_ROLE", "仅 Main 可查询此清单");
    return this.locked(async () => {
      const scope = input.scope ?? "current";
      const global = await this.globalSelection();
      const assigned = Object.entries(this.selections).filter(([, selected]) => selected.roles.main).map(([id]) => id);
      const current = new Map(accepted.mainSkillSources?.map(item => [item.source.id, item]));
      const acceptedIds = new Set(accepted.mainSkillSources ? current.keys() : accepted.skillIds);
      const inventory = scope === "discovered" || scope === "all";
      const library = scope === "library" || scope === "all";
      const [globalScan, projectScan] = await Promise.all([
        input.refresh || inventory || library || assigned.some(id => id.startsWith("S-x")) ? this.mainSkillScan(this.globalCache, input.refresh) : undefined,
        inventory || (scope === "current" && (input.refresh || assigned.some(id => this.selections[id]?.external?.scope === "project"))) ? this.mainSkillScan(this.projectCache, input.refresh) : undefined,
      ]);
      const cached = new Map([...(globalScan?.skills ?? []), ...(projectScan?.skills ?? [])].map(skill => [skill.id, skill]));
      const managed = library ? (await this.records()).map(record => record.id) : [];
      const loaded = new Map(global.skills.map(skill => [skill.id, skill]));
      const ids = new Set([
        ...(scope === "current" || scope === "all" ? [...assigned, ...accepted.skillIds] : []),
        ...(library ? [...managed, ...loaded.keys()] : []),
        ...(inventory ? cached.keys() : []),
      ]);
      const skills: MainSkillSearchEntry[] = [];
      const positions = new Map(accepted.skillIds.map((id, index) => [id, index]));
      const previousCatalog = new Map(accepted.skillCatalog?.map(skill => [skill.id, skill]));
      const query = (input.query ?? "").toLowerCase();
      for (const id of ids) {
        const snapshot = current.get(id);
        const candidate = await this.mainSkillCandidate(id, loaded.get(id), cached.get(id), snapshot?.source);
        const fromSnapshot = acceptedIds.has(id);
        const directory = accepted.skillDirs[positions.get(id) ?? -1];
        const previous = previousCatalog.get(id);
        const source = candidate?.source ?? snapshot?.source;
        const name = source?.name ?? previous?.name ?? id;
        const description = candidate?.live ? candidate.description : (candidate?.description || previous?.description || "");
        if (![id, name, description, source?.directory, source?.sourceDirectory, directory].some(value => value?.toLowerCase().includes(query))) continue;
        const assignedToMain = this.selections[id]?.roles.main ?? false;
        const assignable = candidate?.assignable ?? false;
        const pending = fromSnapshot && (!assignedToMain || !assignable) ? "disable"
          : !fromSnapshot && assignedToMain && assignable ? "enable"
          : fromSnapshot && (candidate?.invocation !== snapshot?.invocation || candidate?.description !== previous?.description || candidate?.source.directory !== directory) ? "update" : null;
        skills.push({ id, name, description: description.slice(0, 1024),
          ownership: source?.ownership ?? (id.startsWith("S-x") ? "external" : "managed"),
          scope: source?.scope ?? (!id.startsWith("S-x") ? "global" : null),
          sources: source?.sources ?? [], directory: source?.directory ?? directory ?? null, sourceDirectory: source?.sourceDirectory ?? "",
          discovered: cached.has(id), inLibrary: loaded.has(id) || candidate?.source.ownership === "managed", loadedGlobally: loaded.has(id),
          assignedToMain, available: candidate?.live ?? false, assignable, invocation: candidate?.invocation ?? null,
          current: fromSnapshot && directory ? { directory, invocation: snapshot?.invocation ?? null, indexed: snapshot?.indexed ?? null } : null, pending,
        });
      }
      skills.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      return { skills: skills.slice(0, mainSkillSearchLimit), moreMatches: skills.length > mainSkillSearchLimit,
        scanStatus: { global: globalScan?.scanStatus ?? null, project: projectScan?.scanStatus ?? null } };
    }, false);
  }
  private async checkedMainSkill(identitySource: MainSkillSource): Promise<MainSkillIdentity> {
    const { id, directory, scope, ownership, name } = identitySource;
    let main: string;
    let version: string;
    if (ownership === "external") {
      const cache = scope === "global" ? this.globalCache : this.projectCache;
      const file = await cache?.discovery.resolveFile(id, "SKILL.md");
      if (!file) throw mainSkillNotAvailable();
      main = file;
      version = "";
    } else {
      const checked = await this.checkManagedSkill(id, true, undefined, true);
      if (checked.dir !== directory || checked.name !== name) throw mainSkillNotAvailable();
      main = join(directory, "SKILL.md");
      version = checked.version;
    }
    const dirInfo = await lstat(directory), entryInfo = await lstat(main);
    if (!dirInfo.isDirectory() || !entryInfo.isFile() || entryInfo.size > resourceLimits.fileBytes) throw mainSkillNotAvailable();
    if (ownership === "external" && this.nativeSkill(join(directory, "SKILL.md"))?.name !== name) throw mainSkillNotAvailable();
    const entry = await this.readTargetFile(main, "SKILL.md");
    if (entry.binary) throw mainSkillNotAvailable();
    const fileKey = ({ dev, ino, birthtimeMs }: typeof entryInfo) => `${dev}:${ino}:${birthtimeMs}`;
    return { source: identitySource, version: version || entry.version, mainVersion: entry.version,
      entryPath: await realpath(main), directoryKey: fileKey(dirInfo), entryKey: fileKey(entryInfo) };
  }
  private async mainSkillActionPlan(input: ProposeSkillActionInput, global: GlobalSelection): Promise<MainSkillActionPlan> {
    const projectKey = this.mainProjectKey();
    const { skillId, action, resume } = input;
    const [globalScan, projectScan] = await Promise.all([this.mainSkillScan(this.globalCache), this.mainSkillScan(this.projectCache)]);
    const scans = new Map([...globalScan.skills, ...projectScan.skills].map(item => [item.id, item]));
    const candidateFor = (id: string) => this.mainSkillCandidate(id, global.skills.find(skill => skill.id === id), scans.get(id));
    const target = await candidateFor(skillId);
    if (!target?.live) throw mainSkillNotAvailable();
    const identity = await this.checkedMainSkill(target.source);
    const selected = this.selections[skillId];
    const assigned = selected?.roles.main ?? false;
    const canLoad = target.source.ownership === "external" && target.source.scope === "global" && !target.assignable;
    const options: MainSkillActionOption[] = [];
    const wants = (candidate: MainSkillAction) => !action || action === candidate;
    if (!assigned && target.assignable && wants("use_once")) options.push({ action: "use_once", resume: true });
    if (canLoad && wants("load_global")) options.push({ action: "load_global", resume: false });
    let replacement: MainSkillActionPlan["replacement"];
    const projectAction = canLoad ? "load_and_enable_main" : "enable_main";
    if ((canLoad || (target.assignable && !assigned)) && wants(projectAction)) {
      const same: string[] = [];
      for (const [id, item] of Object.entries(this.selections)) {
        if (id === skillId || !item.roles.main) continue;
        const record = item.external ?? (!id.startsWith("S-x") && await this.checkedManagedRecord(id).catch(() => undefined));
        if (record && record.name === target.source.name) same.push(id);
      }
      let canEnable = same.length === 0;
      if (same.length === 1 && !assigned) {
        const oldId = same[0]!;
        const oldCandidate = await candidateFor(oldId);
        if (oldCandidate?.live) {
          const oldIdentity = await this.checkedMainSkill(oldCandidate.source).catch(() => undefined);
          if (oldIdentity) {
            replacement = { identity: oldIdentity, selectionVersion: this.selections[oldId]!.version };
            canEnable = true;
          }
        }
      }
      if (canEnable) options.push({ action: projectAction, resume: resume === true,
        ...(replacement && { replacement: replacement.identity.source }) });
    }
    if (!options.length) throw mainSkillNotAvailable();
    return { projectKey, target: target.source, options, identity, selectionVersion: selected?.version ?? 0,
      globalRevision: global.revision, ...(replacement && { replacement }) };
  }
  prepareMainSkillAction(input: ProposeSkillActionInput): Promise<MainSkillActionPlan> {
    return this.locked(async () => this.mainSkillActionPlan(input, await this.globalSelection()), false);
  }
  /** A file write can fail after publishing. Determine what is on disk; never retry the write. */
  private async mainSkillCommit<T>(step: MainSkillActionStep["step"], before: T, next: T,
    save: (value: T) => Promise<void>, inspect: () => Promise<T>): Promise<MainSkillActionStep> {
    try { await save(next); }
    catch {
      try {
        const actual = await inspect();
        if (sameData(actual, next)) return { step, status: "succeeded" };
        if (sameData(actual, before)) return { step, status: "failed", code: "RESOURCE_SAVE_FAILED" };
      } catch { /* Cannot tell whether the file was published. */ }
      return { step, status: "unknown", code: "RESOURCE_SAVE_UNKNOWN" };
    }
    return { step, status: "succeeded" };
  }
  /** Called once for a server-owned plan after the original card's user decision is claimed. */
  async applyMainSkillAction(plan: MainSkillActionPlan, action: MainSkillAction): Promise<MainSkillActionApplication> {
    const order: MainSkillActionStep["step"][] = action === "load_and_enable_main" ? ["load_global", "enable_main"] : [action];
    const steps: MainSkillActionStep[] = [];
    let authorization: MainSkillMaterialAuthorization | undefined;
    try {
      await this.locked(async () => {
        const requested = plan.options.find(option => option.action === action);
        if (!requested || plan.projectKey !== this.mainProjectKey()) throw mainSkillConflict();
        const global = await this.globalSelection();
        const load = order.includes("load_global"), enable = order.includes("enable_main");
        const externalGlobal = plan.target.ownership === "external" && plan.target.scope === "global";
        const oldSource = enable ? plan.replacement?.identity.source : undefined;
        if ((load || externalGlobal || oldSource?.scope === "global" && oldSource.ownership === "external")
          && plan.globalRevision !== global.revision) throw mainSkillConflict();
        const fresh = await this.mainSkillActionPlan({ skillId: plan.target.id, action, resume: requested.resume }, global);
        if (!sameData(fresh.identity, plan.identity) || fresh.selectionVersion !== plan.selectionVersion
          || (enable && !sameData(fresh.replacement, plan.replacement))) throw mainSkillConflict();
        const selected = this.selections[plan.target.id]?.roles.main ?? false;
        const cache = externalGlobal ? this.globalCache : this.projectCache;
        const metadata = plan.target.ownership === "external" ? await cache?.discovery.resolve(plan.target.id) : undefined;
        if (plan.target.ownership === "external" && (!metadata || !sameData(mainSkillSource(metadata), plan.target))) throw mainSkillConflict();
        // Compute both writes before publishing either one. Existing references to the
        // exact identity are restored by loading; do not create a second assignment.
        const before = this.selections;
        const nextRole = enable && !selected ? this.nextRoleSkill("main", plan.target.id, true, metadata ?? undefined, plan.replacement?.identity.source.id) : undefined;
        if (load) {
          const next = { revision: global.revision + 1, skills: [...global.skills, this.externalMetadata(metadata!)] };
          const result = await this.mainSkillCommit("load_global", global, next,
            value => this.saveGlobalSelection(value), () => this.globalSelection());
          steps.push(result);
          if (result.status !== "succeeded") {
            if (enable) steps.push({ step: "enable_main", status: "skipped" });
            return;
          }
        }
        if (enable) {
          // External directory owners are not participants in our lock. After
          // the global write, check both identities again before project save.
          if (load && (!sameData(fresh.identity, await this.checkedMainSkill(fresh.target)) ||
              (oldSource && !sameData(fresh.replacement?.identity, await this.checkedMainSkill(oldSource))))) throw mainSkillConflict();
          steps.push(nextRole ? await this.mainSkillCommit("enable_main", before, nextRole,
            value => this.saveSelections(value), async () => (await this.readSelections())?.selections ?? {})
            : { step: "enable_main", status: "succeeded", unchanged: true });
        }
        if (action === "use_once") steps.push({ step: action, status: "succeeded" });
        if (requested.resume && steps.every(step => step.status === "succeeded")) authorization = {
          projectKey: plan.projectKey, mode: action === "use_once" ? "once" : "enabled", identity: fresh.identity,
        };
      }, false);
    } catch (error) {
      // Selection files are not part of SQLite's coordination transaction. A
      // post-write coordination error cannot undo a known file commit.
      if (steps.length < order.length) {
        steps.push({ step: order[steps.length]!, status: "failed", code: error instanceof AppError ? error.code : "SKILL_ACTION_UNAVAILABLE" });
        for (const step of order.slice(steps.length)) steps.push({ step, status: "skipped" });
      }
    }
    return { result: { steps }, ...(authorization && { authorization }) };
  }
  /** Isolated materials for one accepted continuation. Do not pass them to actor creation or $ candidates. */
  acquireMainSkillMaterial(authorization: MainSkillMaterialAuthorization, accepted?: RoleResources): Promise<{
    material: Awaited<ReturnType<typeof readSkillMaterial>>; release: () => void;
  }> {
    return this.locked(async () => {
      if (authorization.projectKey !== this.mainProjectKey() || (accepted && accepted.role !== "main")) throw mainSkillConflict();
      const { source } = authorization.identity;
      const global = await this.globalSelection();
      const [globalScan, projectScan] = await Promise.all([this.mainSkillScan(this.globalCache), this.mainSkillScan(this.projectCache)]);
      const cached = [...globalScan.skills, ...projectScan.skills].find(skill => skill.id === source.id);
      const target = await this.mainSkillCandidate(source.id, global.skills.find(skill => skill.id === source.id), cached);
      if (!target?.assignable) throw mainSkillNotAvailable();
      const identity = await this.checkedMainSkill(target.source);
      if (!sameData(identity, authorization.identity)) throw mainSkillConflict();
      if (authorization.mode === "enabled") {
        const index = accepted?.skillIds.indexOf(source.id) ?? -1;
        if (!this.selections[source.id]?.roles.main || index < 0 || accepted?.skillDirs[index] !== source.directory
          || accepted.skillVersions?.[index] !== identity.version) throw mainSkillConflict();
      }
      const resources: RoleResources = {
        role: "main", key: "", instruction: "", instructionVersion: "", skillIds: [source.id], skillDirs: [source.directory],
        skillVersions: [identity.version], skillCatalog: [{ id: source.id, name: source.name, description: target.description }],
      };
      const release = await this.reserve(resources);
      // If reading fails, the enclosing coordination transaction rolls back the managed lease.
      const material = await readSkillMaterial(resources, source.id, source.name, async () => {
        const current = await this.checkedMainSkill(target.source);
        if (!sameData(identity, current)) throw mainSkillConflict();
        const file = await this.readTargetFile(current.entryPath, "SKILL.md");
        if (file.binary || file.version !== identity.mainVersion) throw mainSkillConflict();
        return file.content;
      });
      return { material, release };
    }, false);
  }
  private async hasManagedLibrary() {
    try {
      return (await lstat(dirname(this.skillsRoot))).isDirectory() && (await lstat(this.skillsRoot)).isDirectory();
    } catch { return false; }
  }
  private async checkExecutionSkills(ids: readonly string[], includeVersion: boolean, globalOnly = false): Promise<ExecutionSkillCheck[]> {
    const managedLibraryAvailable = ids.some(id => !id.startsWith("S-x")) && await this.hasManagedLibrary();
    return Promise.all(ids.map(async (id): Promise<ExecutionSkillCheck> => {
      let name: string | undefined;
      try {
        if (id.startsWith("S-x")) {
          name = this.selections[id]?.external?.name;
          const skill = await this.resolveExternalLocked(id, { explicit: true });
          name = skill.name;
          if (globalOnly && skill.scope !== "global") return { code: "SKILL_PROJECT_ONLY", skillId: id, name };
          const cache = skill.scope === "global" ? this.globalCache : this.projectCache;
          const file = await cache?.discovery.resolveFile(id, "SKILL.md");
          if (!file) throw new Error("Missing Skill entry point");
          const native = this.nativeSkill(join(skill.directory, "SKILL.md"));
          if (!native || native.name !== name) throw new Error("Invalid external Skill entry point");
          return { id, name, description: native.description, scope: skill.scope, sources: skill.sources,
            available: true, dir: skill.directory, external: true, version: includeVersion ? await this.fileVersion(file) : "",
            invocation: invocation(native.disableModelInvocation), sourceDirectory: skill.sourceDirectory };
        }
        if (!managedLibraryAvailable) throw new Error("Invalid managed Skill directory");
        const record = await this.checkedManagedRecord(id);
        name = record.name;
        return await this.checkManagedSkill(id, includeVersion, record);
      } catch (error) {
        return { code: error instanceof AppError && error.code === "SKILL_NOT_LOADED" ? "SKILL_NOT_LOADED" : "SKILL_UNAVAILABLE",
          skillId: id, ...(name && { name }) };
      }
    }));
  }
  private async checkedManagedRecord(id: string): Promise<SkillRecord> {
    if (!(await lstat(this.skillRoot(id))).isDirectory() || !(await lstat(this.recordPath(id))).isFile())
      throw new Error("Invalid managed Skill directory");
    const record = await this.readRecord(id);
    const name = skillNameSchema.parse(record.name);
    if (name !== record.name) throw new Error("Invalid managed Skill name");
    return record;
  }
  private async checkManagedSkill(id: string, includeVersion: boolean, record?: SkillRecord, bounded = false): Promise<IndexedSkill> {
    record ??= await this.checkedManagedRecord(id);
    const name = record.name;
    const dir = this.contentRoot(record), main = join(dir, "SKILL.md");
    for (const path of [dirname(dir), dir, main]) {
      const info = await lstat(path);
      if (path === main ? !info.isFile() || (bounded && info.size > resourceLimits.fileBytes) : !info.isDirectory())
        throw new Error("Unexpected managed Skill path");
    }
    const meta = this.nativeSkill(main);
    if (!meta || meta.name !== name) throw new Error("Invalid managed Skill entry point");
    return { id, name, description: meta.description, scope: "global", sources: ["pidone"],
      available: true, dir, external: false, version: includeVersion ? await this.directoryVersion(dir) : "",
      invocation: invocation(meta.disableModelInvocation), sourceDirectory: record.sourceDirectory };
  }
  private nativeSkill(path: string) {
    if (!("project" in this.config)) throw new Error("Project resources require project configuration");
    return loadSkills({ cwd: this.config.project, agentDir: this.config.piDir, skillPaths: [path], includeDefaults: false }).skills[0];
  }
  private validExecutionSkills(checks: ExecutionSkillCheck[]) {
    const selected: IndexedSkill[] = [], issues: ExecutionSkillIssue[] = [];
    const counts = new Map<string, number>();
    for (const check of checks) if (!("code" in check)) counts.set(check.name, (counts.get(check.name) ?? 0) + 1);
    for (const check of checks) {
      if ("code" in check) issues.push(check);
      else if (counts.get(check.name)! > 1) issues.push({ code: "SKILL_NAME_CONFLICT", skillId: check.id, name: check.name });
      else selected.push(check);
    }
    return { selected, issues };
  }
  /** Snapshot the selected resources and instruction for a new accepted call. */
  snapshot(role: Role, skillIds?: readonly string[]): Promise<RoleResources> {
    void this.root;
    return this.locked(() => this.snapshotLocked(role, skillIds));
  }
  private async snapshotLocked(role: Role, skillIds?: readonly string[]): Promise<RoleResources> {
    if (skillIds !== undefined) {
      const { selected, issues } = this.validExecutionSkills(await this.checkExecutionSkills(skillIds, true));
      return this.roleSnapshot(role, selected, issues);
    }
    await this.ensureRoot();
    const records = (await this.records()).filter((record) => record.roles[role]);
    const selected: IndexedSkill[] = [];
    for (const record of records) {
      const dir = this.contentRoot(record);
      try {
        await this.fileVersion(join(dir, "SKILL.md"));
        const version = await this.directoryVersion(dir);
        const meta = await this.skillMeta(record);
        selected.push({ id: record.id, name: meta.name, description: meta.description, version, dir, external: false,
          scope: "global", sources: ["pidone"], available: true, sourceDirectory: record.sourceDirectory,
          invocation: invocation(meta.disableModelInvocation) });
      } catch {
        // A skill whose content is missing is not loaded for the call.
      }
    }
    for (const [id, selection] of Object.entries(this.selections)) {
      if (!selection.roles[role] || !selection.external) continue;
      try {
        const skill = await this.resolveExternalLocked(id);
        const file = await this.resolveExternalFileLocked(id, "SKILL.md");
        const version = await this.fileVersion(file);
        selected.push({ id, name: skill.name, description: skill.description, version, dir: skill.directory, external: true,
          scope: skill.scope, sources: skill.sources, available: true, sourceDirectory: skill.sourceDirectory,
          invocation: invocation(skill.disableModelInvocation) });
      } catch {
        // Unavailable external selections remain saved but are not enabled.
      }
    }
    return this.roleSnapshot(role, selected);
  }
  private async roleSnapshot(role: Role, selected: IndexedSkill[], skillIssues?: ExecutionSkillIssue[]): Promise<RoleResources> {
    const external = new Map(selected.filter(skill => skill.external).map(skill => [skill.id, skill]));
    const instruction = await this.instruction(role);
    const seenNames = new Set<string>();
    const resolveAcceptedExternalFile = (id: string, relative: string) => this.locked(async () => {
      const skill = external.get(id);
      if (!skill) throw new AppError(404, "SKILL_NOT_FOUND", "Skill 不属于已受理快照");
      const options = { accepted: true, expectedName: skill.name };
      const live = await this.resolveExternalLocked(id, options);
      if (live.directory !== skill.dir) throw new AppError(404, "SKILL_NOT_FOUND", "Skill 不可用");
      return this.resolveExternalFileLocked(id, relative, options);
    });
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
      skillCatalog: selected.map(({ id, name, description }) => ({ id, name, description })),
      ...(role === "main" && { mainSkillSources: selected.map(skill => {
        const indexed = !seenNames.has(skill.name) && skill.invocation === "on_demand";
        seenNames.add(skill.name);
        return { source: mainSkillSource({ ...skill, directory: skill.dir, ownership: skill.external ? "external" : "managed" }),
          invocation: skill.invocation, indexed };
      }) }),
      ...(skillIssues && { skillIssues }),
      resolveAcceptedExternalFile,
      readAcceptedExternalFile: async (id, relative) => readFile(await resolveAcceptedExternalFile(id, relative), "utf8"),
      instruction: instruction.content,
      instructionVersion: instruction.version,
    };
  }
  private async reserve(resources: RoleResources): Promise<() => void> {
    const managedIds: string[] = [];
    for (let index = 0; index < resources.skillIds.length; index++) {
      const id = resources.skillIds[index]!;
      if (id.startsWith("S-x")) {
        const name = resources.skillCatalog?.find(skill => skill.id === id)?.name;
        if (!name) throw new AppError(409, "RESOURCE_VERSION_CONFLICT", "Skill 快照无效");
        const live = await this.resolveExternalLocked(id, { accepted: true, expectedName: name });
        if (live.directory !== resources.skillDirs[index]) throw new AppError(409, "RESOURCE_VERSION_CONFLICT", "Skill 已更新，请重新发起调用");
        continue;
      }
      const record = await this.readRecord(id);
      if (resources.skillVersions && await this.directoryVersion(this.contentRoot(record)) !== resources.skillVersions[index])
        throw new AppError(409, "RESOURCE_VERSION_CONFLICT", "Skill 已更新，请重新发起调用");
      managedIds.push(id);
    }
    const tokens: string[] = [];
    for (const id of managedIds) {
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
    void this.root;
    return this.locked(() => this.reserve(resources));
  }
  /** Snapshot and reserve resources in one serialized step. */
  acquire(role: Role, skillIds?: readonly string[]): Promise<RoleResourcesLease> {
    void this.root;
    return this.locked(async () => {
      const resources = await this.snapshotLocked(role, skillIds);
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
