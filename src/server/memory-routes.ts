import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { AppError, type Store } from "./store.js";
import { MemoryService } from "./memory.js";
import { memoryCreateSchema, memoryDeleteSchema, memorySearchSchema, memoryUpdateSchema } from "../shared/memory.js";

const params = z.object({ id: z.string().regex(/^[A-Za-z0-9-]+$/) }).strict();
/** Register with the same instance used by Runtime; caller owns its lifecycle. */
export function registerMemoryRoutes(app: FastifyInstance, memory: MemoryService, store: Store) {
  const mainSession = (id: string) => {
    if (store.session(id).target !== "main") throw new AppError(403, "MEMORY_FORBIDDEN", "仅 Main 会话可确认记忆提案");
  };
  app.get("/api/sessions/:id/memory-proposals", (request, reply) => {
    const { id } = params.parse(request.params);
    mainSession(id);
    reply.header("Cache-Control", "no-store");
    return memory.pendingProposals(id);
  });
  app.post("/api/sessions/:id/memory-proposals/:proposalId/decision", (request) => {
    const { id, proposalId } = z.object({ id: z.string().regex(/^[A-Za-z0-9-]+$/), proposalId: z.string().regex(/^[A-Za-z0-9-]+$/) }).strict().parse(request.params);
    const { accept } = z.object({ accept: z.boolean() }).strict().parse(request.body);
    mainSession(id);
    return { entry: memory.decide(proposalId, id, accept) };
  });
  app.get("/api/memory", (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return memory.search(memorySearchSchema.parse(request.query));
  });
  app.get("/api/memory/:id", (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return memory.get(params.parse(request.params).id);
  });
  app.post("/api/memory", (request, reply) => reply.code(201).send(memory.create(memoryCreateSchema.parse(request.body))));
  app.put("/api/memory/:id", (request) => memory.update(params.parse(request.params).id, memoryUpdateSchema.parse(request.body)));
  app.delete("/api/memory/:id", (request, reply) => {
    memory.delete(params.parse(request.params).id, memoryDeleteSchema.parse(request.body).expectedVersion);
    return reply.code(204).send();
  });
  app.get("/api/tasks/:id/memory", (request, reply) => {
    const { id } = params.parse(request.params);
    store.task(id);
    reply.header("Cache-Control", "no-store");
    return memory.snapshots(id);
  });
}
