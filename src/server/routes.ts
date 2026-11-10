import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  confirmInput,
  createSessionInput,
  messageInput,
} from "../shared/contracts.js";
import { AppError, errorText } from "./store.js";
import { existingWithin } from "./engineering.js";
import type { Runtime } from "./runtime.js";

const idParams = z.object({ id: z.string().regex(/^[A-Za-z0-9-]+$/) });
export function registerRuntimeRoutes(app: FastifyInstance, runtime: Runtime) {
  const store = runtime.store;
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
  app.post("/api/sessions/:id/messages", async (request, reply) => {
    const { id } = idParams.parse(request.params),
      { content } = messageInput.parse(request.body);
    await runtime.send(id, content);
    return reply.code(202).send({ accepted: true });
  });
  app.post("/api/sessions/:id/confirm", async (request, reply) => {
    const { id } = idParams.parse(request.params),
      body = confirmInput.parse(request.body);
    const result = await runtime.confirm(id, body.proposalId);
    return reply.code(202).send(result);
  });
  app.post("/api/sessions/:id/stop", async (request, reply) => {
    const { id } = idParams.parse(request.params),
      session = store.session(id);
    if (session.target !== "main")
      throw new AppError(400, "USE_TASK_PAUSE", "Task 会话应使用暂停任务");
    void runtime
      .stopMain(id)
      .catch((error) => store.message(id, "system", errorText(error)));
    return reply.code(202).send({ accepted: true });
  });
  app.get("/api/tasks/:id", async (request) =>
    runtime.view(idParams.parse(request.params).id),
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
