import { z } from "zod";

export const projectIdSchema = z.string().regex(/^P-[a-f0-9]{12}$/);
export const projectDirectorySchema = z.string().min(1).max(4096).refine(path => !path.includes("\0"));
export const projectAddSchema = z.object({ path: projectDirectorySchema }).strict();
export const projectStopSchema = z.object({ confirmed: z.boolean().default(false) }).strict();

export type ProjectRuntimeStatus = "unloaded" | "starting" | "running" | "stopping" | "stopped" | "failed";
export type ProjectPreparation = "commit" | "openspec" | "branch";

export interface ProjectSummary {
  id: string;
  name: string;
  path: string;
  status: ProjectRuntimeStatus;
  runtimeId: string | null;
  activeTasks: number | null;
  activeSessions: number | null;
  active: boolean;
  preparation: ProjectPreparation[];
  error: string | null;
  errorCode?: string;
}

export interface ProjectDirectories {
  path: string;
  parent: string | null;
  entries: { name: string; path: string }[];
  limited: boolean;
}
