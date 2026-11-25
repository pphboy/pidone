import { z } from "zod";

import { roleSchema, type Role } from "./contracts.js";

export const agentResourceRoles = roleSchema.options;
export type AgentResourceRole = Role;

export const resourceLimits = {
  importBytes: 12 * 1024 * 1024,
  importFiles: 2000,
  fileBytes: 5 * 1024 * 1024,
} as const;

export const skillNameSchema = z
  .string()
  .trim()
  .min(1, "请填写 Skill 名称")
  .max(64, "Skill 名称不能超过 64 个字符")
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    "Skill 名称只能包含小写字母、数字和中划线，且不能以中划线开头或结尾",
  );
export const skillDescriptionSchema = z
  .string()
  .trim()
  .min(1, "请填写 Skill 描述")
  .max(1024, "Skill 描述不能超过 1024 个字符");
export const resourcePathSchema = z
  .string()
  .min(1, "请填写文件路径")
  .max(1024, "文件路径过长")
  .superRefine((value, context) => {
    if (/[\u0000-\u001f\\]/.test(value)) {
      context.addIssue({ code: "custom", message: "文件路径包含无效字符" });
      return;
    }
    if (value.startsWith("/")) {
      context.addIssue({ code: "custom", message: "请使用 Skill 内的相对路径" });
      return;
    }
    if (
      value
        .split("/")
        .some((part) => !part || part === "." || part === "..")
    )
      context.addIssue({ code: "custom", message: "文件路径不能越出 Skill 目录" });
  });

export const skillCreateSchema = z
  .object({
    name: skillNameSchema,
    description: skillDescriptionSchema,
  })
  .strict();
export type SkillCreateInput = z.infer<typeof skillCreateSchema>;

export const skillImportSchema = z
  .object({
    files: z
      .array(
        z
          .object({
            path: resourcePathSchema,
            data: z.string().min(0),
          })
          .strict(),
      )
      .min(1, "请选择包含 SKILL.md 的 Skill 目录")
      .max(resourceLimits.importFiles),
  })
  .strict();
export type SkillImportInput = z.infer<typeof skillImportSchema>;

export const fileCreateSchema = z
  .object({
    path: resourcePathSchema,
    content: z.string().max(resourceLimits.fileBytes),
  })
  .strict();
export type FileCreateInput = z.infer<typeof fileCreateSchema>;
export const fileSaveSchema = fileCreateSchema
  .extend({ expectedVersion: z.string().min(1) })
  .strict();
export type FileSaveInput = z.infer<typeof fileSaveSchema>;

export const targetDeleteSchema = z
  .object({
    path: resourcePathSchema,
    expectedVersion: z.string().min(1),
    confirmed: z.literal(true),
  })
  .strict();
export type TargetDeleteInput = z.infer<typeof targetDeleteSchema>;
export const skillDeleteSchema = z
  .object({
    expectedVersion: z.string().min(1),
    confirmed: z.literal(true),
  })
  .strict();
export type SkillDeleteInput = z.infer<typeof skillDeleteSchema>;

export const roleSkillSchema = z
  .object({
    skillId: z.string().min(1),
    selected: z.boolean(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();
export type RoleSkillInput = z.infer<typeof roleSkillSchema>;

export const roleInstructionSchema = z
  .object({
    content: z.string().max(100_000),
    expectedVersion: z.string().min(1),
  })
  .strict();
export type RoleInstructionInput = z.infer<typeof roleInstructionSchema>;

export interface ResourceFileNode {
  name: string;
  /** Posix path relative to the Skill root; directories omit the trailing slash. */
  path: string;
  kind: "file" | "directory";
  version: string;
  size?: number;
  binary?: boolean;
  children?: ResourceFileNode[];
}

export interface ProjectSkillSummary {
  id: string;
  name: string;
  description: string;
  /** Name of the folder the user selected when importing; empty for created Skills. */
  sourceDirectory: string;
  roles: Role[];
  /** Version of the role-selection metadata in `resource.json`. */
  selectionVersion: number;
  /** Content version of the whole Skill directory. */
  contentVersion: string;
  fileCount: number;
}

export interface ProjectSkillDetail extends ProjectSkillSummary {
  tree: ResourceFileNode;
}

export interface SkillFileView {
  path: string;
  size: number;
  binary: boolean;
  encoding: "utf8" | "base64";
  content: string;
  version: string;
  mimeType: string;
}

export interface RoleResourcesView {
  role: Role;
  skillIds: string[];
  instruction: string;
  instructionVersion: string;
}

export interface ProjectInstructionsView {
  /** Absolute path of the discovered project instruction file, or null. */
  path: string | null;
  content: string;
  version: string;
}

export interface AgentResourcesView {
  skills: ProjectSkillSummary[];
  roles: RoleResourcesView[];
  projectInstructions: ProjectInstructionsView;
  migrationWarnings?: string[];
}

export interface ResourceMutationResult {
  committed: true;
  /** False when the namespace change succeeded but disk cleanup failed. */
  cleanup: { ok: boolean; message?: string };
}
