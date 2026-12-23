import { z } from "zod";
import { roleSchema, type Role } from "./contracts.js";

const windowSchema = z.number().int().positive().safe();
export const contextSchema = z.object({
  defaultWindow: windowSchema,
  autoCompact: z.boolean(),
  thresholdPercent: z.number().int().min(1).max(99),
}).strict();
export type ContextSettings = z.infer<typeof contextSchema>;
export const defaultContext: ContextSettings = { defaultWindow: 256_000, autoCompact: true, thresholdPercent: 80 };

export const modelProtocolSchema = z.enum(["anthropic", "openai"]);
export const modelConnectionSchema = z.object({
  protocol: modelProtocolSchema,
  contextWindow: windowSchema.nullable().optional(),
  baseUrl: z.string().trim().refine((value) => {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.hash;
    } catch { return false; }
  }, "请填写不含账号或片段的 HTTP(S) API 地址"),
  modelId: z.string().trim().min(1, "请填写模型 ID"),
  apiKey: z.string().trim().min(1, "请填写 API Key").optional(),
}).strict();
export const modelSaveSchema = modelConnectionSchema.extend({
  id: z.string().min(1).optional(),
  expectedRevision: z.number().int().nonnegative(),
  assignTo: z.union([roleSchema, z.literal("default")]).optional(),
}).strict();
export const modelDeleteSchema = z.object({ id: z.string().min(1), expectedRevision: z.number().int().nonnegative().safe() }).strict();
export type ModelDelete = z.infer<typeof modelDeleteSchema>;
export const modelTestSchema = modelConnectionSchema.extend({ id: z.string().min(1).optional() }).strict();
export const modelListSchema = modelTestSchema.pick({ protocol: true, baseUrl: true, id: true, apiKey: true }).strict();
const reference = z.string().min(1).nullable();
export const modelRolesSchema = z.object({ main: reference, taskLead: reference, worker: reference }).strict();
export const modelAssignmentsSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  defaultModelId: z.string().min(1).optional(),
  roles: modelRolesSchema.partial().optional(),
  context: contextSchema.partial().refine(value => Object.keys(value).length > 0).optional(),
}).strict().refine((input) => input.context !== undefined || input.defaultModelId !== undefined || Object.keys(input.roles ?? {}).length > 0,
  "请选择要更新的默认模型或角色");

export type ModelProtocol = z.infer<typeof modelProtocolSchema>;
export type ModelSave = z.infer<typeof modelSaveSchema>;
export type ModelTest = z.infer<typeof modelTestSchema>;
export type ModelListRequest = z.infer<typeof modelListSchema>;
export interface ModelListResponse { modelIds: string[] }
export type ModelAssignments = z.infer<typeof modelAssignmentsSchema>;
export type ModelRoles = z.infer<typeof modelRolesSchema>;
export interface ModelConnection {
  id: string;
  protocol: ModelProtocol;
  baseUrl: string;
  modelId: string;
  hasApiKey: boolean;
  contextWindow?: number | null;
  effectiveWindow: number;
  windowSource: "override" | "catalog" | "default";
  catalogWindow: number | null;
}
export interface ModelReadiness {
  configured: boolean;
  model: string | null;
  reason: string | null;
}
export interface ModelSettings {
  revision: number;
  context: ContextSettings;
  source: "global" | "legacy" | "unconfigured";
  models: ModelConnection[];
  defaultModelId: string | null;
  roles: ModelRoles;
  effective: Record<Role, ModelReadiness>;
}

// Avoid rounding before the comparison, including safe integers near 2^53.
export function compactionThreshold(window: number, percent: number) {
  return Number((BigInt(window) * BigInt(percent) + 99n) / 100n);
}
