import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  answerInput,
  confirmInput,
  createSessionInput,
  messageInput,
  attachmentLimits,
  imageMimeTypes,
  thinkingLevelSchema,
} from "../shared/contracts.js";
import { AppError, errorText } from "./store.js";
import { existingWithin } from "./engineering.js";
import type { Runtime } from "./runtime.js";
import { attachmentPath } from "./attachments.js";
import { readEvolution } from "./evolution.js";
import { modelAssignmentsSchema, modelSaveSchema, modelTestSchema } from "../shared/model-settings.js";
import { testModelConnection } from "./model-test.js";

const idParams = z.object({ id: z.string().regex(/^[A-Za-z0-9-]+$/) });
export function registerRuntimeRoutes(app: FastifyInstance, runtime: Runtime) {
  const store = runtime.store;
  const settingsChanged = () => store.event({ kind: "system", summary: "全局模型配置已更新",
    data: { modelSettings: true, mainSettings: true } });
  app.get("/api/model-settings", (request) => {
    z.object({}).strict().parse(request.query);
    return runtime.factory.modelSettings();
  });
  app.post("/api/models", (request) => {
    const result = runtime.factory.modelSettingsStore.save(modelSaveSchema.parse(request.body));
    settingsChanged(); return result;
  });
  app.post("/api/model-settings", (request) => {
    const result = runtime.factory.modelSettingsStore.assign(modelAssignmentsSchema.parse(request.body));
    settingsChanged(); return result;
  });
  app.post("/api/models/test", async (request, reply) => {
    const draft = runtime.factory.modelSettingsStore.draft(modelTestSchema.parse(request.body));
    const controller = new AbortController();
    const abort = () => controller.abort();
    const close = () => { if (!reply.raw.writableFinished) abort(); };
    request.raw.once("aborted", abort); reply.raw.once("close", close);
    try { return await testModelConnection(draft, { signal: controller.signal }); }
    finally { request.raw.off("aborted", abort); reply.raw.off("close", close); }
  });
  app.get("/api/evolution", (request) => {
    z.object({}).strict().parse(request.query);
    return readEvolution(runtime.config, store, runtime.runner);
  });
  app.post("/api/sessions", async (request, reply) => {
    const body = createSessionInput.parse(request.body);
    const session = store.createSession(
      body.name ??
        (body.taskId
          ? store.task(body.taskId).title
          : `Main · 讨论 ${store.sessions().filter((s) => s.target === "main").length + 1}`),
      body.taskId,
    );
    return reply.code(201).send(session);
  });
  app.get("/api/sessions/:id/messages", async (request) =>
    store.messages(idParams.parse(request.params).id),
  );
  app.post(
    "/api/sessions/:id/messages",
    { bodyLimit: attachmentLimits.requestBytes },
    async (request, reply) => {
      const { id } = idParams.parse(request.params),
        { content, attachments } = messageInput.parse(request.body);
      const result = await runtime.send(id, content, attachments);
      return reply.code(202).send({ accepted: true, ...result });
    },
  );
  app.get(
    "/api/sessions/:id/attachments/:attachmentId",
    async (request, reply) => {
      const { id, attachmentId } = z
        .object({
          id: idParams.shape.id,
          attachmentId: z.string().regex(/^A-[a-f0-9]+$/),
        })
        .parse(request.params);
      store.session(id);
      const file = store.attachment(attachmentId);
      if (file.sessionId !== id)
        throw new AppError(404, "ATTACHMENT_NOT_FOUND", "找不到该会话的附件");
      const bytes = await readFile(
        attachmentPath(runtime.config.dataDir, file.id),
      );
      return reply
        .header("X-Content-Type-Options", "nosniff")
        .header(
          "Content-Disposition",
          `${imageMimeTypes.includes(file.mimeType) ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name).replaceAll("'", "%27")}`,
        )
        .type(file.mimeType)
        .send(bytes);
    },
  );
  app.get("/api/main/settings", () => runtime.factory.mainSettings());
  app.post("/api/main/settings", async (request) => {
    const { thinkingLevel } = z
      .object({ thinkingLevel: thinkingLevelSchema })
      .strict()
      .parse(request.body);
    return runtime.setMainThinkingLevel(thinkingLevel);
  });
  app.post("/api/sessions/:id/confirm", async (request, reply) => {
    const { id } = idParams.parse(request.params),
      body = confirmInput.parse(request.body);
    const result = await runtime.confirm(id, body.proposalId, body.action);
    return reply.code(202).send(result);
  });
  app.post("/api/sessions/:id/answers", async (request, reply) => {
    const { id } = idParams.parse(request.params),
      body = answerInput.parse(request.body);
    const result = await runtime.answer(id, body);
    return reply.code(202).send(result);
  });
  app.post("/api/sessions/:id/stop", async (request, reply) => {
    const { id } = idParams.parse(request.params);
    store.session(id);
    void runtime
      .stopSession(id)
      .catch((error) => store.message(id, "system", errorText(error)));
    return reply.code(202).send({ accepted: true });
  });
  app.get("/api/tasks/trash", (request) => {
    z.object({}).strict().parse(request.query);
    return runtime.trash();
  });
  app.get("/api/tasks/:id", async (request) =>
    runtime.view(idParams.parse(request.params).id),
  );
  app.get("/api/tasks/:id/monitor", async (request) =>
    runtime.monitor(idParams.parse(request.params).id),
  );
  app.post("/api/tasks/:id/pause", async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const task = store.task(id);
    if (task.status === "completed")
      throw new AppError(
        409,
        "TASK_COMPLETED",
        "Task 已完成，后续修改请通过 Main 创建关联任务",
      );
    void runtime
      .pause(id)
      .catch((error) =>
        store.message(
          task.originMainSessionId,
          "system",
          `暂停未确认：${errorText(error)}`,
          { taskId: id },
        ),
      );
    return reply.code(202).send({ accepted: true });
  });
  app.post("/api/tasks/:id/resume", async (request) =>
    runtime.resume(idParams.parse(request.params).id),
  );
  app.post("/api/tasks/:id/delete", async (request) =>
    runtime.deleteTask(idParams.parse(request.params).id),
  );
  app.post("/api/tasks/:id/restore", async (request) =>
    runtime.restoreTask(idParams.parse(request.params).id),
  );
  app.post("/api/tasks/:id/purge", async (request) => {
    const { id } = idParams.parse(request.params);
    const { confirmed } = z
      .object({ confirmed: z.literal(true) })
      .strict()
      .parse(request.body);
    return runtime.purgeTask(id, confirmed);
  });
  app.get("/api/tasks/:id/reports/:checkId", async (request, reply) => {
    const { id, checkId } = z
      .object({
        id: z.string().regex(/^[A-Za-z0-9-]+$/),
        checkId: z.string().regex(/^[A-Za-z0-9-]+$/),
      })
      .parse(request.params);
    const check = store.checks(id).find((value) => value.id === checkId);
    if (!check) throw new AppError(404, "CHECK_NOT_FOUND", "找不到该验证结果");
    if (check.kind !== "browser" || check.exitCode !== 0)
      return reply.type("text/plain").send(check.output);
    const root = join(runtime.config.dataDir, "reports", id);
    const path = await existingWithin(root, `${checkId}.png`);
    return reply.type("image/png").send(await readFile(path));
  });
}
