import Database from "better-sqlite3";
import { chmodSync, mkdirSync, openSync, closeSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  contextSchema, defaultContext, modelAssignmentsSchema, modelConnectionSchema, modelDeleteSchema, modelListSchema, modelRolesSchema, modelSaveSchema, modelTestSchema,
  type ModelAssignments, type ModelDelete, type ModelListRequest, type ModelSave, type ModelSettings, type ModelTest,
} from "../shared/model-settings.js";
import { connectionWindow } from "./model-runtime.js";
import { modelListTarget, sameModelListDestination } from "./model-list-target.js";
import { managedKeyMatches, validateManagedKey } from "./model-credentials.js";
import { roleSchema } from "../shared/contracts.js";
import { AppError, newId } from "./store.js";
import {
  executionPresetFieldsSchema, executionPresetSchema, type ExecutionPreset, type ExecutionPresetFields, type ManagedExecutionModel,
} from "../shared/execution-presets.js";

const recordSchema = modelConnectionSchema.extend({ id: z.string().min(1), apiKey: z.string().min(1) });
const configurationSchema = z.object({
  context: contextSchema.partial().default({}).transform(value => ({ ...defaultContext, ...value })),
  models: z.array(recordSchema), defaultModelId: z.string().nullable(), roles: modelRolesSchema,
}).strict();
export type StoredModel = z.infer<typeof recordSchema>;
export type ModelConfiguration = z.infer<typeof configurationSchema> & { revision: number };

/** Identity deliberately excludes keys, headers, URL userinfo/query/fragment, and context policy. */
export function executionModelFingerprint(parts: string[], baseUrl: string): string {
  const url = new URL(baseUrl);
  return createHash("sha256").update(JSON.stringify([...parts, url.protocol, url.host, url.pathname])).digest("hex");
}

export function managedExecutionModel(record: StoredModel): ManagedExecutionModel {
  return { source: "managed", connectionId: record.id,
    fingerprint: executionModelFingerprint([record.protocol, record.modelId], record.baseUrl) };
}

type PresetRow = { id: string; version: number; value: string };
const presetFromRow = (row: PresetRow): ExecutionPreset => executionPresetSchema.parse({
  ...executionPresetFieldsSchema.parse(JSON.parse(row.value)), id: row.id, version: row.version,
});
const presetNameKey = (name: string) => name.normalize("NFC").toLowerCase();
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
    return { ...value, revision: row.revision };
  }
  read(): ModelConfiguration {
    return this.guard(() => this.readConfiguration(this.database()));
  }
  private savedKeySnapshot() {
    return this.guard(() => {
      if (!statSync(this.path, { throwIfNoEntry: false })) return [];
      const db = new Database(this.path, { readonly: true, fileMustExist: true });
      try { return this.readConfiguration(db).models.map(model => model.apiKey); }
      finally { db.close(); }
    });
  }
  savedKeysForExport(): string[] { return this.savedKeySnapshot().flatMap(managedKeyMatches); }
  // These existing projections include business content. Don't add resolved
  // secrets to their match set; model errors are cleaned with the request key.
  savedKeyInputs(): string[] { return this.savedKeySnapshot(); }
  public(config = this.read()): ModelSettings {
    const effective = Object.fromEntries(roleSchema.options.map((role) => {
      const model = config.models.find((row) => row.id === (config.roles[role] ?? config.defaultModelId));
      return [role, model ? { configured: true, model: `${model.protocol}/${model.modelId}`, reason: null }
        : { configured: false, model: null, reason: "请先配置默认模型" }];
    })) as ModelSettings["effective"];
    return {
      revision: config.revision, context: config.context, source: config.defaultModelId ? "global" : "unconfigured",
      models: config.models.map(record => {
        const { apiKey, ...model } = record;
        return { ...model, hasApiKey: !!apiKey, ...connectionWindow(record, config.context.defaultWindow) };
      }),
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
    return this.modify(input.expectedRevision, (config) => {
      const previous = input.id ? config.models.find((model) => model.id === input.id) : undefined;
      if (input.id && !previous) throw new AppError(404, "MODEL_NOT_FOUND", "找不到该模型连接");
      const apiKey = input.apiKey ?? previous?.apiKey;
      if (!apiKey) throw new AppError(400, "API_KEY_REQUIRED", "请填写 API Key");
      validateManagedKey(apiKey);
      const model: StoredModel = { id: previous?.id ?? newId("MC"), protocol: input.protocol,
        baseUrl: input.baseUrl, modelId: input.modelId, apiKey,
        contextWindow: input.contextWindow === undefined ? previous?.contextWindow : input.contextWindow };
      config.models = previous ? config.models.map((row) => row.id === model.id ? model : row) : [...config.models, model];
      if (!config.defaultModelId || input.assignTo === "default") config.defaultModelId = model.id;
      if (input.assignTo && input.assignTo !== "default") config.roles[input.assignTo] = model.id;
    });
  }
  delete(value: ModelDelete): ModelSettings {
    const input = modelDeleteSchema.parse(value);
    return this.modify(input.expectedRevision, config => {
      if (!config.models.some(model => model.id === input.id)) throw new AppError(404, "MODEL_NOT_FOUND", "找不到该模型连接");
      if (config.models.length === 1) throw new AppError(409, "MODEL_DELETE_LAST", "请先添加替代模型");
      if (config.defaultModelId === input.id || Object.values(config.roles).includes(input.id))
        throw new AppError(409, "MODEL_DELETE_ASSIGNED", "请先调整模型分配");
      config.models = config.models.filter(model => model.id !== input.id);
    });
  }
  assign(value: ModelAssignments): ModelSettings {
    const input = modelAssignmentsSchema.parse(value);
    return this.modify(input.expectedRevision, (config) => {
      if (input.context) config.context = { ...config.context, ...input.context };
      if (input.defaultModelId === undefined && !Object.keys(input.roles ?? {}).length) return;
      if (!config.defaultModelId) throw new AppError(400, "MODEL_CONFIGURATION_REQUIRED", "请先配置默认模型");
      if (input.defaultModelId !== undefined) config.defaultModelId = input.defaultModelId;
      config.roles = { ...config.roles, ...input.roles };
    });
  }
  draft(value: ModelTest) {
    const input = modelTestSchema.parse(value);
    const config = this.read();
    const previous = input.id ? config.models.find((model) => model.id === input.id) : undefined;
    if (input.id && !previous) throw new AppError(404, "MODEL_NOT_FOUND", "找不到该模型连接");
    const apiKey = input.apiKey ?? previous?.apiKey;
    if (!apiKey) throw new AppError(400, "API_KEY_REQUIRED", "请填写 API Key");
    const connection: StoredModel = { id: previous?.id ?? newId("MT"), protocol: input.protocol,
      baseUrl: input.baseUrl, modelId: input.modelId, apiKey,
      contextWindow: input.contextWindow === undefined ? previous?.contextWindow : input.contextWindow };
    return { connection, previousKey: previous?.apiKey, defaultWindow: config.context.defaultWindow };
  }
  listDraft(value: ModelListRequest) {
    const input = modelListSchema.parse(value);
    // Read a single snapshot of the named connection without initializing or
    // writing the model library. New connections never need to open it.
    const previous = input.id === undefined ? undefined : this.guard(() => {
      if (!statSync(this.path, { throwIfNoEntry: false })) return undefined;
      const db = new Database(this.path, { readonly: true, fileMustExist: true });
      try { return this.readConfiguration(db).models.find(model => model.id === input.id); }
      finally { db.close(); }
    });
    if (input.id !== undefined && !previous) throw new AppError(404, "MODEL_NOT_FOUND", "找不到该模型连接");
    const target = modelListTarget(input);
    if (input.apiKey === undefined && previous && !sameModelListDestination(previous, input, target))
      throw new AppError(400, "MODEL_LIST_KEY_REQUIRED_FOR_ADDRESS", "请为此 API 地址填写新的 API Key");
    const apiKey = input.apiKey ?? previous?.apiKey;
    if (!apiKey) throw new AppError(400, "API_KEY_REQUIRED", "请填写 API Key");
    return { target, protocol: input.protocol, baseUrl: input.baseUrl, apiKey, previousKey: previous?.apiKey };
  }
  private withPresets<T>(action: (db: Database.Database) => T): T {
    try {
      const db = this.database();
      db.exec(`CREATE TABLE IF NOT EXISTS execution_presets (
        id TEXT PRIMARY KEY, name_key TEXT NOT NULL UNIQUE, version INTEGER NOT NULL, value TEXT NOT NULL
      )`);
      return action(db);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(503, "EXECUTION_PRESETS_UNAVAILABLE", "无法读取或保存执行方案，请检查本机配置目录及权限");
    }
  }
  listExecutionPresets(): ExecutionPreset[] {
    return this.withPresets(db => (db.prepare("SELECT id, version, value FROM execution_presets ORDER BY name_key, id").all() as PresetRow[]).map(presetFromRow));
  }
  saveExecutionPreset(fields: ExecutionPresetFields, previous?: { id: string; expectedVersion: number }): ExecutionPreset {
    const value = executionPresetFieldsSchema.parse(fields);
    return this.withPresets(db => db.transaction(() => {
      if (previous) this.requirePresetVersion(db, previous.id, previous.expectedVersion);
      const id = previous?.id ?? newId("EP");
      const version = previous ? previous.expectedVersion + 1 : 1;
      const key = presetNameKey(value.name);
      if (db.prepare("SELECT 1 FROM execution_presets WHERE name_key = ? AND id != ?").get(key, id))
        throw new AppError(409, "EXECUTION_PRESET_NAME_CONFLICT", "已有同名执行方案，请使用其他名称");
      if (previous) db.prepare("UPDATE execution_presets SET name_key = ?, version = ?, value = ? WHERE id = ?")
        .run(key, version, JSON.stringify(value), id);
      else db.prepare("INSERT INTO execution_presets VALUES (?, ?, ?, ?)").run(id, key, version, JSON.stringify(value));
      return { ...value, id, version };
    }).immediate());
  }
  private requirePresetVersion(db: Database.Database, id: string, expectedVersion: number) {
    const current = db.prepare("SELECT version FROM execution_presets WHERE id = ?").get(id) as { version: number } | undefined;
    if (current?.version !== expectedVersion)
      throw new AppError(409, "EXECUTION_PRESET_VERSION_CONFLICT", "方案已被修改或删除，请重新读取并核对后保存");
  }
  deleteExecutionPreset(id: string, expectedVersion: number) {
    this.withPresets(db => db.transaction(() => {
      this.requirePresetVersion(db, id, expectedVersion);
      db.prepare("DELETE FROM execution_presets WHERE id = ?").run(id);
    }).immediate());
  }
  close() { this.db?.close(); this.db = undefined; }
}
