import Fastify, { LogController, type FastifyRequest } from "fastify";
import staticPlugin from "@fastify/static";
import { z, ZodError } from "zod";
import { fileURLToPath } from "node:url";
import { exists } from "./engineering.js";
import { AppError } from "./store.js";
import type { ServiceConfig } from "./config.js";
import type { ServiceLogs } from "./logs.js";
import { isSandboxedPrototypeRead } from "./prototype-routes.js";
import { registerRuntimeRoutes } from "./routes.js";
import { bindProjectRequests, projectRuntime, projectLease, projectApiPrefix } from "./project-request.js";
import type { ProjectAccess } from "./project-runtime.js";
import { listProjectDirectories } from "./project-directories.js";
import { projectAddSchema, projectDirectorySchema, projectIdSchema, projectStopSchema } from "../shared/projects.js";
import { diagnosticAttachment } from "./diagnostic-download.js";
import { registerServiceModelRoutes } from "./service-models.js";
import { registerServiceSkillsRoutes } from "./service-skills.js";

function modelListLogPath(request: FastifyRequest) {
  const path = request.url.split("?", 1)[0];
  const route = request.routeOptions.url;
  if (route === "/api/models/list" || path === "/api/models/list") return "/api/models/list";
  const projectList = `${projectApiPrefix}/models/list`;
  if (route === projectList || /^\/api\/projects\/[^/]+\/models\/list$/.test(path ?? "")) return projectList;
}

export async function buildServer(
  config: ServiceConfig,
  projects: ProjectAccess,
  options: {
    onClose?: () => Promise<void>;
    logger?: boolean;
    logs?: ServiceLogs;
  } = {},
) {
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: "info",
            stream: process.stdout,
            redact: [
              "req.headers.authorization",
              "req.headers.cookie",
              "*.apiKey",
              "*.token",
            ],
          },
    logController: new LogController({
      disableRequestLogging: (request) => {
        const path = request.url.split("?", 1)[0];
        return path === "/api/logs/tail" || path === "/api/logs/export" || modelListLogPath(request) !== undefined;
      },
    }),
    bodyLimit: 100_000,
  });
  const allowedHosts = new Set([
    `127.0.0.1:${config.port}`,
    `localhost:${config.port}`,
  ]);
  const allowedOrigins = new Set([
    `http://127.0.0.1:${config.port}`,
    `http://localhost:${config.port}`,
  ]);
  app.addHook("onRequest", async (request) => {
    const host = request.headers.host;
    if (!host || !allowedHosts.has(host))
      throw new AppError(403, "INVALID_HOST", "服务只接受已配置的本机访问地址");
    const origin = request.headers.origin;
    if (
      origin &&
      !allowedOrigins.has(origin) &&
      !(origin === "null" && isSandboxedPrototypeRead(request))
    )
      throw new AppError(403, "INVALID_ORIGIN", "请求来源不被允许");
  });
  // The default entry log includes the raw URL before input validation runs.
  // Log only the fixed route path and outcome for credential-bearing list requests.
  app.addHook("onResponse", async (request, reply) => {
    const path = modelListLogPath(request);
    if (path) request.log.info({ path, statusCode: reply.statusCode, responseTime: reply.elapsedTime }, "model list request completed");
  });
  app.setErrorHandler((error, request, reply) => {
    const listPath = modelListLogPath(request);
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (listPath) {
      reply.header("Cache-Control", "no-store");
      if (error instanceof ZodError || (!(error instanceof AppError) && (statusCode === 400 || statusCode === 415)))
        return reply.code(statusCode === 415 ? 415 : 400).send({ code: "INVALID_INPUT", message: "模型列表查询的请求格式不正确" });
    }
    if (error instanceof ZodError)
      return reply.code(400).send({
        code: "INVALID_INPUT",
        message: error.issues[0]?.message ?? "请求格式不正确",
        details: error.issues.map((i) => ({
          path: i.path,
          message: i.message,
        })),
      });
    if (error instanceof AppError)
      return reply
        .code(error.status)
        .send({ code: error.code, message: error.message });
    if (statusCode === 413)
      return reply
        .code(413)
        .send({
          code: "REQUEST_TOO_LARGE",
          message: "消息或附件超过请求大小限制",
        });
    if (listPath) request.log.error({ path: listPath, code: "INTERNAL_ERROR" }, "model list request failed");
    else request.log.error({ err: error }, "request failed");
    return reply.code(500).send({
      code: "INTERNAL_ERROR",
      message: "操作未完成，请查看服务端诊断",
    });
  });
  app.get("/api/logs/tail", async (_request, reply) => {
    reply.header("Cache-Control", "no-store").type("text/plain; charset=utf-8");
    if (!options.logs) return reply.code(503).send("Log capture unavailable");
    try {
      const result = await options.logs.tailWithStatus();
      if (result.incomplete) reply.header("X-Log-Capture-Incomplete", "1");
      return reply.send(result.text);
    }
    catch { return reply.code(503).send("Log capture unavailable"); }
  });
  app.route({
    method: ["GET", "HEAD"], url: "/api/logs/export",
    handler: async (request, reply) => {
      const exportedAt = new Date();
      reply.header("Cache-Control", "no-store");
      if (!options.logs) return reply.code(503).send();
      let snapshot: Awaited<ReturnType<ServiceLogs["snapshot"]>>;
      try { snapshot = await options.logs.snapshot(); }
      catch { return reply.code(503).send(); }
      if (snapshot.incomplete) reply.header("X-Log-Capture-Incomplete", "1");
      if (!snapshot.size) { await snapshot.release(); return reply.code(404).send(); }
      reply.type("text/plain; charset=utf-8").header("Content-Disposition", diagnosticAttachment("pidone", "log", exportedAt)).header("Content-Length", snapshot.size);
      if (request.method === "HEAD") { await snapshot.release(); return reply.send(); }
      return reply.send(options.logs.stream(snapshot));
    },
  });
  app.get("/api/health", async () => ({ ok: true }));
  registerServiceModelRoutes(app, config, projects);
  registerServiceSkillsRoutes(app, config, projects);
  const id = (request: { params: unknown }) => projectIdSchema.parse((request.params as { projectId?: string }).projectId);
  app.get("/api/projects", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return projects.list();
  });
  app.get("/api/project-directories", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { path } = z.object({ path: projectDirectorySchema.optional() }).strict().parse(request.query);
    return listProjectDirectories(config, path);
  });
  app.post("/api/projects", async (request, reply) => reply.code(201).send(await projects.add(projectAddSchema.parse(request.body).path)));
  app.get("/api/projects/:projectId", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return projects.get(id(request));
  });
  app.post("/api/projects/:projectId/start", async request => {
    const projectId = id(request);
    z.object({}).strict().parse(request.body ?? {});
    await projects.start(projectId);
    return projects.get(projectId);
  });
  app.post("/api/projects/:projectId/stop", async request => {
    const projectId = id(request);
    await projects.stop(projectId, projectStopSchema.parse(request.body ?? {}).confirmed);
    return projects.get(projectId);
  });
  app.post("/api/projects/:projectId/remove", async (request, reply) => {
    z.object({ confirmed: z.literal(true) }).strict().parse(request.body);
    projects.remove(id(request));
    return reply.code(204).send();
  });
  await app.register(async scoped => {
    bindProjectRequests(scoped, projects);
    scoped.get("/snapshot", async request => projectRuntime(request).snapshot());
    scoped.get("/events", async (request, reply) => {
      const lease = projectLease(request);
      const store = lease.runtime.store;
      const query = z
        .object({
          after: z.string().regex(/^\d+$/).optional(),
          runtimeId: z.string().min(1).max(128).optional(),
        })
        .parse(request.query);
      // Reconnecting the browser's previous subscription must not attach its
      // old document state to a newly started instance of the same project.
      if (query.runtimeId !== undefined && query.runtimeId !== lease.runtimeId)
        throw new AppError(409, "PROJECT_NOT_RUNNING", "项目 Runtime 实例已变化，请重新读取状态");
      const after = Number(
        query.after ?? request.headers["last-event-id"] ?? "0",
      );
      if (!Number.isSafeInteger(after) || after < 0)
        throw new AppError(400, "INVALID_CURSOR", "事件游标无效");
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      let last = after;
      const sendActiveWorkers = (event: import("../shared/contracts.js").ActiveWorkersEvent) =>
        res.write(`event: active-workers\ndata: ${JSON.stringify(event)}\n\n`);
      const offActiveWorkers = store.onActiveWorkers(sendActiveWorkers);
      sendActiveWorkers({ workers: store.currentActiveWorkers() });
      const off = store.onEvent((event) => {
        if (event.seq > last) {
          last = event.seq;
          res.write(
            `id: ${event.seq}\nevent: change\ndata: ${JSON.stringify(event)}\n\n`,
          );
          // This transient event is deliberately absent from the replay below.
          const output = store.publicWorkerOutput(event);
          if (output) res.write(`event: worker-output\ndata: ${JSON.stringify(output)}\n\n`);
        }
      });
      const offDelta = store.onDelta((event) =>
        res.write(`event: delta\ndata: ${JSON.stringify(event)}\n\n`),
      );
      const sendReplyActivity = (event: import("../shared/contracts.js").ReplyActivity) =>
        res.write(`event: reply_activity\ndata: ${JSON.stringify(event)}\n\n`);
      const offReplyActivity = store.onReplyActivity(sendReplyActivity);
      for (const event of store.currentReplyActivities()) {
        sendReplyActivity(event);
        const live = store.currentChatText(event.sessionId);
        if (live) res.write(`event: delta\ndata: ${JSON.stringify(live)}\n\n`);
      }
      for (const event of store.eventList(undefined, after)) {
        last = event.seq;
        res.write(
          `id: ${event.seq}\nevent: change\ndata: ${JSON.stringify(event)}\n\n`,
        );
      }
      const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 15_000);
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        off();
        offDelta();
        offReplyActivity();
        offActiveWorkers();
        res.end();
      };
      projectLease(request).onStop(close);
      reply.raw.once("close", close);
    });
    registerRuntimeRoutes(scoped, projects);
  }, { prefix: projectApiPrefix });
  const webRoot = fileURLToPath(new URL("../../dist/web/", import.meta.url));
  if (await exists(webRoot + "index.html")) {
    await app.register(staticPlugin, { root: webRoot });
    app.setNotFoundHandler((request, reply) =>
      request.url.startsWith("/api/")
        ? reply.code(404).send({ code: "NOT_FOUND", message: "接口不存在" })
        : reply.sendFile("index.html"),
    );
  } else
    app.get("/", async (_request, reply) =>
      reply
        .code(503)
        .type("text/plain")
        .send("请先执行 pnpm build，随后启动 PiDone。"),
    );
  app.addHook("preClose", async () => {
    await projects.close();
  });
  app.addHook("onClose", async () => {
    await options.onClose?.();
  });
  return app;
}
