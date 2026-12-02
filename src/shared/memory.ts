import { z } from "zod";
import { roleSchema } from "./contracts.js";

export const memoryScopeSchema = z.enum(["project", "global"]);
export const memoryTypeSchema = z.enum(["fact", "preference", "decision", "procedure"]);
export const memoryFieldsSchema = z.object({ title: z.string().trim().min(1).max(500), content: z.string().max(50000), type: memoryTypeSchema }).strict();
export const memoryCreateSchema = memoryFieldsSchema.extend({ role: roleSchema, scope: memoryScopeSchema }).strict();
export const memoryUpdateSchema = memoryFieldsSchema.extend({ expectedVersion: z.number().int().positive() }).strict();
export const memoryDeleteSchema = z.object({ expectedVersion: z.number().int().positive() }).strict();
export const memorySearchSchema = z.object({ role: roleSchema, scope: memoryScopeSchema.optional(), type: memoryTypeSchema.optional(), q: z.string().max(500).default("") }).strict();
export type MemoryCreate = z.infer<typeof memoryCreateSchema>;
export type MemoryUpdate = z.infer<typeof memoryUpdateSchema>;
export type MemorySearch = z.infer<typeof memorySearchSchema>;
export type MemoryEntry = MemoryCreate & { id: string; version: number; createdAt: string; updatedAt: string };
export type MemorySummary = Omit<MemoryEntry, "content">;
export type MemorySnapshot = { id: string; taskId: string; sessionId: string; callId: string; entry: MemoryEntry; readAt: string; available: boolean };
export type MemoryProposal = { id: string; sessionId: string; operation: "create" | "update" | "delete"; before: MemoryEntry | null; after: MemoryCreate | null; expiresAt: string; status: "pending" | "accepted" | "rejected" };
