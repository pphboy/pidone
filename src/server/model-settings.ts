import Database from "better-sqlite3";
import { chmodSync, mkdirSync, openSync, closeSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import {
  modelAssignmentsSchema, modelConnectionSchema, modelRolesSchema, modelSaveSchema, modelTestSchema,
  type ModelAssignments, type ModelSave, type ModelSettings, type ModelTest,
} from "../shared/model-settings.js";
import { roleSchema } from "../shared/contracts.js";
import { AppError, newId, registerSecret } from "./store.js";

const recordSchema = modelConnectionSchema.extend({ id: z.string().min(1), apiKey: z.string().min(1) });
const configurationSchema = z.object({
  models: z.array(recordSchema), defaultModelId: z.string().nullable(), roles: modelRolesSchema,
}).strict();
export type StoredModel = z.infer<typeof recordSchema>;
export type ModelConfiguration = z.infer<typeof configurationSchema> & { revision: number };
const empty = () => ({ models: [] as StoredModel[], defaultModelId: null as string | null,
  roles: { main: null, taskLead: null, worker: null } });

export class ModelSettingsStore {
  private db?: Database.Database;
  constructor(readonly path: string) {}

  private database() {
    if (this.db) return this.db;
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    chmodSync(dirname(this.path), 0o700);
    const file = openSync(this.path, "a", 0o600);
    closeSync(file);
    chmodSync(this.path, 0o600);
    const db = new Database(this.path);
    try {
      db.exec("CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL, value TEXT NOT NULL)");
      db.prepare("INSERT OR IGNORE INTO settings VALUES (1, 0, ?)").run(JSON.stringify(empty()));
      this.db = db;
      return db;
    } catch (error) { db.close(); throw error; }
  }
  private guard<T>(action: () => T): T {
    try { return action(); }
    catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(503, "MODEL_SETTINGS_UNAVAILABLE", "无法读取或保存全局模型配置，请检查本机配置目录及权限");
    }
  }
  private references(config: z.infer<typeof configurationSchema>, status: number) {
    const ids = new Set(config.models.map((model) => model.id));
    const refs = [config.defaultModelId, ...Object.values(config.roles)].filter((id) => id !== null);
    if (ids.size !== config.models.length || (config.models.length > 0 && !config.defaultModelId) || refs.some((id) => !ids.has(id)))
      throw new AppError(status, "INVALID_MODEL_REFERENCE", "模型配置引用无效，请重新读取后选择");
  }
  private readConfiguration(db: Database.Database): ModelConfiguration {
    const row = db.prepare("SELECT revision, value FROM settings WHERE id = 1").get() as { revision: number; value: string };
    const value = configurationSchema.parse(JSON.parse(row.value));
    this.references(value, 503);
    for (const model of value.models) registerSecret(model.apiKey);
    return { ...value, revision: row.revision };
  }
  read(): ModelConfiguration {
    return this.guard(() => this.readConfiguration(this.database()));
  }
  registerSavedSecrets(): void {
    this.guard(() => {
      if (!statSync(this.path, { throwIfNoEntry: false })) return;
      const db = new Database(this.path, { readonly: true, fileMustExist: true });
      try { this.readConfiguration(db); }
      finally { db.close(); }
    });
  }
  public(config = this.read()): ModelSettings {
    const effective = Object.fromEntries(roleSchema.options.map((role) => {
      const model = config.models.find((row) => row.id === (config.roles[role] ?? config.defaultModelId));
      return [role, model ? { configured: true, model: `${model.protocol}/${model.modelId}`, reason: null }
        : { configured: false, model: null, reason: "请先配置默认模型" }];
    })) as ModelSettings["effective"];
    return {
      revision: config.revision, source: config.defaultModelId ? "global" : "unconfigured",
      models: config.models.map(({ apiKey, ...model }) => ({ ...model, hasApiKey: !!apiKey })),
      defaultModelId: config.defaultModelId, roles: config.roles, effective,
    };
  }
  private modify(revision: number, change: (config: ModelConfiguration) => void) {
    return this.guard(() => this.database().transaction(() => {
      const config = this.read();
      if (config.revision !== revision)
        throw new AppError(409, "MODEL_SETTINGS_CONFLICT", "其他项目已更新模型配置，输入已保留，请重新读取并核对后保存");
      change(config);
      this.references(config, 400);
      const { revision: current, ...value } = config;
      this.database().prepare("UPDATE settings SET revision = ?, value = ? WHERE id = 1")
        .run(current + 1, JSON.stringify(value));
      return this.public();
    }).immediate());
  }
  save(value: ModelSave): ModelSettings {
    const input = modelSaveSchema.parse(value);
    if (input.apiKey) registerSecret(input.apiKey);
    return this.modify(input.expectedRevision, (config) => {
      const previous = input.id ? config.models.find((model) => model.id === input.id) : undefined;
      if (input.id && !previous) throw new AppError(404, "MODEL_NOT_FOUND", "找不到该模型连接");
      const apiKey = input.apiKey ?? previous?.apiKey;
      if (!apiKey) throw new AppError(400, "API_KEY_REQUIRED", "请填写 API Key");
      const model: StoredModel = { id: previous?.id ?? newId("MC"), protocol: input.protocol,
        baseUrl: input.baseUrl, modelId: input.modelId, apiKey };
      config.models = previous ? config.models.map((row) => row.id === model.id ? model : row) : [...config.models, model];
      if (!config.defaultModelId || input.assignTo === "default") config.defaultModelId = model.id;
      if (input.assignTo && input.assignTo !== "default") config.roles[input.assignTo] = model.id;
    });
  }
  assign(value: ModelAssignments): ModelSettings {
    const input = modelAssignmentsSchema.parse(value);
    return this.modify(input.expectedRevision, (config) => {
      if (!config.defaultModelId) throw new AppError(400, "MODEL_CONFIGURATION_REQUIRED", "请先配置默认模型");
      if (input.defaultModelId !== undefined) config.defaultModelId = input.defaultModelId;
      config.roles = { ...config.roles, ...input.roles };
    });
  }
  draft(value: ModelTest): StoredModel {
    const input = modelTestSchema.parse(value);
    const previous = input.id ? this.read().models.find((model) => model.id === input.id) : undefined;
    if (input.id && !previous) throw new AppError(404, "MODEL_NOT_FOUND", "找不到该模型连接");
    const apiKey = input.apiKey ?? previous?.apiKey;
    if (!apiKey) throw new AppError(400, "API_KEY_REQUIRED", "请填写 API Key");
    registerSecret(apiKey);
    return { id: previous?.id ?? newId("MT"), protocol: input.protocol, baseUrl: input.baseUrl, modelId: input.modelId, apiKey };
  }
  close() { this.db?.close(); this.db = undefined; }
}
