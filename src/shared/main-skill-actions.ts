import { z } from "zod";
import type { SkillScope, SkillSource } from "./agent-resources.js";

export const mainSkillActionSchema = z.enum(["use_once", "load_global", "enable_main", "load_and_enable_main"]);
export type MainSkillAction = z.infer<typeof mainSkillActionSchema>;

export const searchSkillsSchema = z.object({
  query: z.string().trim().max(256).optional(),
  scope: z.enum(["current", "library", "discovered", "all"]).optional(),
  refresh: z.boolean().optional(),
}).strict();
export type SearchSkillsInput = z.infer<typeof searchSkillsSchema>;

export const proposeSkillActionSchema = z.object({
  skillId: z.string().regex(/^S-[a-z0-9]{1,65}$/),
  action: mainSkillActionSchema.optional(),
  resume: z.boolean().optional(),
}).strict();
export type ProposeSkillActionInput = z.infer<typeof proposeSkillActionSchema>;

export const skillActionDecisionSchema = z.union([
  z.object({ action: mainSkillActionSchema }).strict(),
  z.object({ reject: z.literal(true) }).strict(),
]);
export type SkillActionDecision = z.infer<typeof skillActionDecisionSchema>;

export interface MainSkillSource {
  id: string;
  name: string;
  ownership: "managed" | "external";
  scope: SkillScope;
  sources: SkillSource[];
  directory: string;
  /** Imported folder name, if applicable. */
  sourceDirectory: string;
}

export type MainSkillInvocation = "on_demand" | "explicit_only";
export interface MainSkillSearchEntry extends Omit<MainSkillSource, "scope" | "directory"> {
  scope: SkillScope | null;
  directory: string | null;
  description: string;
  discovered: boolean;
  inLibrary: boolean;
  loadedGlobally: boolean;
  assignedToMain: boolean;
  available: boolean;
  assignable: boolean;
  invocation: MainSkillInvocation | null;
  /** The resources accepted for this call, not what would be accepted now. */
  current: { directory: string; invocation: MainSkillInvocation | null; indexed: boolean | null } | null;
  pending: "enable" | "disable" | "update" | null;
}
export interface MainSkillSearchResult {
  skills: MainSkillSearchEntry[];
  moreMatches: boolean;
  scanStatus: Record<SkillScope, "ready" | "partial" | "failed" | null>;
}

export interface MainSkillActionOption {
  action: MainSkillAction;
  resume: boolean;
  /** Only persistent Main assignment options can replace another selection. */
  replacement?: MainSkillSource;
}
export interface MainSkillActionStep {
  step: "use_once" | "load_global" | "enable_main";
  /** For use_once, succeeded authorizes the use; it does not mean the model ran. */
  status: "succeeded" | "failed" | "unknown" | "skipped";
  /** A retained matching Main reference resumed when the global load committed. */
  unchanged?: true;
  code?: string;
}
export interface MainSkillActionResult { steps: MainSkillActionStep[] }
export interface MainSkillActionContinuation {
  status: "queued" | "running" | "completed" | "failed";
  code?: string;
}
export interface MainSkillActionCard {
  id: string;
  sessionId: string;
  requestId: string;
  createdAt: string;
  target: MainSkillSource;
  options: MainSkillActionOption[];
  status: "pending" | "applying" | "resolved" | "rejected" | "expired";
  decidedAt?: string;
  action?: MainSkillAction;
  result?: MainSkillActionResult;
  continuation?: MainSkillActionContinuation;
}
