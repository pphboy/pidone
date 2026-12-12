import Database from "better-sqlite3";
import { mkdirSync, realpathSync, chmodSync, lstatSync } from "node:fs";
import { join, relative } from "node:path";
import { AppError, newId, now } from "./store.js";
import type { ServiceConfig } from "./config.js";
import { projectIdSchema } from "../shared/projects.js";

export interface RepositoryIdentity {
  root: string;
  commonDir: string;
}

export interface ProjectRegistration extends RepositoryIdentity {
  id: string;
  removedAt: string | null;
}

export function samePath(a: string, b: string) {
  return relative(a, b) === "";
}

export function prepareServiceRoot(config: ServiceConfig): ServiceConfig {
  mkdirSync(config.root, { recursive: true, mode: 0o700 });
  // Match the native realpath used by project data checks, including Windows short names.
  const root = realpathSync.native(config.root);
  return { ...config, root };
}

/** Kernel-backed SQLite write lock lives in its own file, independent of registry transactions. */
export function acquireServiceOwnership(config: ServiceConfig) {
  const path = join(config.root, ".server-lock.sqlite");
  const item = lstatSync(path, { throwIfNoEntry: false });
  if (item && !item.isFile()) throw new AppError(503, "SERVICE_ROOT", "PiDone 运行权文件不可用");
  const db = new Database(path, { timeout: 0 });
  try {
    db.exec("BEGIN IMMEDIATE");
    chmodSync(path, 0o600);
  } catch (error) {
    db.close();
    if ((error as { code?: string }).code?.startsWith("SQLITE_BUSY"))
      throw new AppError(409, "SERVICE_ALREADY_RUNNING", "此数据目录已有 PiDone 服务正在运行");
    throw error;
  }
  return () => { if (db.open) db.close(); };
}

export class ProjectRegistry {
  private readonly db: Database.Database;
  constructor(readonly config: ServiceConfig) {
    const path = join(config.root, "projects.sqlite");
    const item = lstatSync(path, { throwIfNoEntry: false });
    if (item && !item.isFile()) throw new AppError(503, "SERVICE_ROOT", "项目登记库不可用");
    this.db = new Database(path);
    try {
      chmodSync(path, 0o600);
      this.db.exec("CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, root TEXT NOT NULL UNIQUE, commonDir TEXT NOT NULL UNIQUE, removedAt TEXT, createdAt TEXT NOT NULL)");
    } catch (error) { this.db.close(); throw error; }
  }
  list(): ProjectRegistration[] {
    return this.db.prepare("SELECT id,root,commonDir,removedAt FROM projects WHERE removedAt IS NULL ORDER BY createdAt,id").all() as ProjectRegistration[];
  }
  get(id: string): ProjectRegistration {
    projectIdSchema.parse(id);
    const row = this.db.prepare("SELECT id,root,commonDir,removedAt FROM projects WHERE id=?").get(id) as ProjectRegistration | undefined;
    if (!row || row.removedAt)
      throw new AppError(404, row ? "PROJECT_REMOVED" : "PROJECT_NOT_FOUND", row ? "项目已移除登记" : "项目不存在");
    return row;
  }
  register(identity: RepositoryIdentity): ProjectRegistration {
    const { root, commonDir } = identity;
    return this.db.transaction(() => {
      const rows = this.db.prepare("SELECT id,root,commonDir,removedAt FROM projects").all() as ProjectRegistration[];
      const sameRoot = rows.find(row => samePath(row.root, root));
      const sharedRepository = rows.find(row => samePath(row.commonDir, commonDir));
      if (sameRoot) {
        if (!samePath(sameRoot.commonDir, commonDir))
          throw new AppError(409, "PROJECT_BINDING_CHANGED", "该路径的 Git 元数据归属已变化，不能自动关联原项目数据");
        if (!sameRoot.removedAt) throw new AppError(409, "PROJECT_EXISTS", "该 Git 仓库已经登记");
        this.db.prepare("UPDATE projects SET removedAt=NULL WHERE id=?").run(sameRoot.id);
        return { ...sameRoot, removedAt: null };
      }
      if (sharedRepository) throw new AppError(409, "PROJECT_EXISTS", "该仓库的 Git 元数据已关联另一个项目工作目录");
      const row = { id: newId("P"), root, commonDir, removedAt: null };
      this.db.prepare("INSERT INTO projects VALUES (?,?,?,NULL,?)").run(row.id, root, commonDir, now());
      return row;
    })();
  }
  remove(id: string) {
    this.get(id);
    this.db.prepare("UPDATE projects SET removedAt=? WHERE id=?").run(now(), id);
  }
  close() { this.db.close(); }
}
