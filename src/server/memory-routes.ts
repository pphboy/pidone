import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { AppError, type Store } from "./store.js";
import { projectRuntime } from "./project-request.js";
import { projectIdSchema } from "../shared/projects.js";
import { memoryCreateSchema, memoryDeleteSchema, memorySearchSchema, memoryUpdateSchema } from "../shared/memory.js";

const params = z.object({ projectId: projectIdSchema, id: z.string().regex(/^[A-Za-z0-9-]+$/) }).strict();
const memoryListQuery = memorySearchSchema.extend({ view: z.literal("library").optional() });
/** Register with the same instance used by Runtime; caller owns its lifecycle. */
export function registerMemoryRoutes(app: FastifyInstance) {
  const mainSession = (store: Store, id: string) => {
    if (store.session(id).target !== "main") throw new AppError(403, "MEMORY_FORBIDDEN", "此操作仅适用于 Main 会话");
  };
  app.get("/sessions/:id/memory", (request, reply) => {
    const { memory, store } = projectRuntime(request);
    const { id } = params.parse(request.params);
    z.object({}).strict().parse(request.query);
    mainSession(store, id);
    reply.header("Cache-Control", "no-store");
    return store.memoryHistory.query({ sessionId: id }, memory);
  });
  app.get("/sessions/:id/memory-proposals", (request, reply) => {
    const runtime = projectRuntime(request);
    const memory = runtime.memory;
    const store = runtime.store;
    const { id } = params.parse(request.params);
    mainSession(store, id);
    reply.header("Cache-Control", "no-store");
    return memory.pendingProposals(id);
  });
  app.post("/sessions/:id/memory-proposals/:proposalId/decision", (request) => {
    const runtime = projectRuntime(request);
    const memory = runtime.memory;
    const store = runtime.store;
    const { id, proposalId } = z.object({ projectId: projectIdSchema, id: z.string().regex(/^[A-Za-z0-9-]+$/), proposalId: z.string().regex(/^[A-Za-z0-9-]+$/) }).strict().parse(request.params);
    const { accept } = z.object({ accept: z.boolean() }).strict().parse(request.body);
    mainSession(store, id);
    return { entry: memory.decide(proposalId, id, accept) };
  });
  app.get("/memory", (request, reply) => {
    const { memory } = projectRuntime(request);
    reply.header("Cache-Control", "no-store");
    const { view, ...filters } = memoryListQuery.parse(request.query);
    return view === "library" ? memory.searchLibrary(filters) : memory.search(filters);
  });
  app.get("/memory/:id", (request, reply) => {
    const runtime = projectRuntime(request);
    const memory = runtime.memory;
    const store = runtime.store;
    reply.header("Cache-Control", "no-store");
    return memory.get(params.parse(request.params).id);
  });
  app.post("/memory", (request, reply) => {
    const runtime = projectRuntime(request);
    const memory = runtime.memory;
    return reply.code(201).send(memory.create(memoryCreateSchema.parse(request.body)));
  });
  app.put("/memory/:id", (request) => {
    const runtime = projectRuntime(request);
    const memory = runtime.memory;
    return memory.update(params.parse(request.params).id, memoryUpdateSchema.parse(request.body));
  });
  app.delete("/memory/:id", (request, reply) => {
    const runtime = projectRuntime(request);
    const memory = runtime.memory;
    memory.delete(params.parse(request.params).id, memoryDeleteSchema.parse(request.body).expectedVersion);
    return reply.code(204).send();
  });
  app.get("/tasks/:id/memory", (request, reply) => {
    const runtime = projectRuntime(request);
    const memory = runtime.memory;
    const store = runtime.store;
    const { id } = params.parse(request.params);
    store.task(id);
    reply.header("Cache-Control", "no-store");
    const { view } = z.object({ view: z.literal("records").optional() }).strict().parse(request.query);
    return view ? store.memoryHistory.query({ taskId: id }, memory) : store.memoryHistory.snapshots(id, memory);
  });
}
