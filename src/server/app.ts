import Fastify, { LogController } from "fastify";
import staticPlugin from "@fastify/static";
import { z, ZodError } from "zod";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { exists } from "./engineering.js";
import { AppError, Store } from "./store.js";
import { ModelSettingsStore } from "./model-settings.js";
import type { ServerConfig } from "./config.js";
import type { Snapshot } from "../shared/contracts.js";
import type { ServiceLogs } from "./logs.js";
import { isSandboxedPrototypeRead } from "./prototype-routes.js";
import { diagnosticAttachment } from "./diagnostic-download.js";

export async function buildServer(
  config: ServerConfig,
  store: Store,
  options: {
    snapshot?: () => Snapshot;
    onClose?: () => Promise<void>;
    logger?: boolean;
    logs?: ServiceLogs;
  } = {},
) {
  // Replay may be the first request after restart, before any model is resolved.
  const models = new ModelSettingsStore(config.globalModelSettingsFile);
  store.useSavedExecutionSecrets(() => models.registerSavedSecrets());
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
      disableRequestLogging: (request) => request.url.split("?")[0] === "/api/logs/tail" || request.url.split("?")[0] === "/api/logs/export",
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
  app.setErrorHandler((error, request, reply) => {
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
    if ((error as { statusCode?: number }).statusCode === 413)
      return reply
        .code(413)
        .send({
          code: "REQUEST_TOO_LARGE",
          message: "消息或附件超过请求大小限制",
        });
    request.log.error({ err: error }, "request failed");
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
  app.get("/api/health", async () => ({
    ok: true,
    project: basename(config.project),
  }));
  app.get(
    "/api/snapshot",
    async () =>
      options.snapshot?.() ?? {
        project: basename(config.project),
        sessions: store.visibleSessions(),
        tasks: store.listTasks(),
        busySessionIds: store
          .executions()
          .filter((e) => e.status === "running")
          .map((e) => e.sessionId),
        lastSeq: store.lastSeq,
      },
  );
  const streams = new Set<() => void>();
  app.get("/api/events", async (request, reply) => {
    const query = z
      .object({ after: z.string().regex(/^\d+$/).optional() })
      .parse(request.query);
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
    const close = () => {
      clearInterval(heartbeat);
      off();
      offDelta();
      offReplyActivity();
      offActiveWorkers();
      streams.delete(close);
      res.end();
    };
    streams.add(close);
    request.raw.on("close", close);
  });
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
    for (const close of [...streams]) close();
  });
  app.addHook("onClose", async () => {
    await options.onClose?.();
  });
  return app;
}
