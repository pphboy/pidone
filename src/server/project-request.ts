import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { projectIdSchema } from "../shared/projects.js";
import { AppError } from "./store.js";
import type { ProjectAccess, ProjectLease } from "./project-runtime.js";

export const projectApiPrefix = "/api/projects/:projectId";
declare module "fastify" {
  interface FastifyRequest { projectLease?: ProjectLease; }
}

export function projectLease(request: FastifyRequest): ProjectLease {
  if (!request.projectLease) throw new AppError(409, "PROJECT_NOT_RUNNING", "项目 Runtime 不可用");
  return request.projectLease;
}
export const projectRuntime = (request: FastifyRequest) => projectLease(request).runtime;

/** Cancel short HTTP work on owner shutdown or a disconnect, including after the request body has arrived. */
export async function untilRequestCloses<T>(request: FastifyRequest, reply: FastifyReply,
  onStop: ProjectLease["onStop"], run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const close = () => { if (!reply.raw.writableFinished) abort(); };
  const offStop = onStop(abort);
  request.raw.once("aborted", abort);
  reply.raw.once("close", close);
  if (request.raw.aborted) abort();
  if (reply.raw.destroyed) close();
  try { return await run(controller.signal); }
  finally {
    offStop();
    request.raw.off("aborted", abort);
    reply.raw.off("close", close);
  }
}

/** One explicit immutable handle for the handler and the entire response stream. */
export function bindProjectRequests(app: FastifyInstance, access: ProjectAccess) {
  app.decorateRequest("projectLease", undefined);
  app.addHook("onRoute", route => {
    const handler = route.handler;
    route.handler = async function (request, reply) {
      // Fastify's generated HEAD route may reuse the already wrapped handler.
      if (request.projectLease) return handler.call(this, request, reply);
      const id = projectIdSchema.parse((request.params as { projectId?: string }).projectId);
      const lease = access.acquire(id, !["GET", "HEAD"].includes(request.method));
      request.projectLease = lease;
      let handlerDone = false, responseDone = false;
      const release = () => { if (handlerDone && responseDone) lease.release(); };
      const finish = () => {
        responseDone = true;
        reply.raw.off("finish", finish);
        reply.raw.off("close", finish);
        release();
      };
      reply.raw.once("finish", finish);
      reply.raw.once("close", finish);
      try { return await handler.call(this, request, reply); }
      finally {
        handlerDone = true;
        if (reply.raw.writableFinished || reply.raw.destroyed) responseDone = true;
        release();
      }
    };
  });
}
