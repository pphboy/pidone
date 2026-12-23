import { registerPrototypeRoutes } from "./prototype-routes.js";
import { registerMemoryRoutes } from "./memory-routes.js";
import { listProjectFiles, readProjectFile, searchProjectFiles } from "./project-files.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  answerInput,
  confirmInput,
  createSessionInput,
  renameSessionInput,
  deleteSessionInput,
  messageInput,
  attachmentLimits,
  imageMimeTypes,
  thinkingLevelSchema,
} from "../shared/contracts.js";
import { AppError, errorText } from "./store.js";
import { ExecutionSelectionError } from "./execution-presets.js";
import { existingWithin } from "./engineering.js";
import type { Runtime } from "./runtime.js";
import { projectRuntime, projectLease, untilRequestCloses } from "./project-request.js";
import { notifyProjectResourceChange, type ProjectAccess } from "./project-runtime.js";
import { exportTasks } from "./task-export.js";
import { diagnosticAttachment } from "./diagnostic-download.js";
import { attachmentPath, requireReadableAttachments } from "./attachments.js";
import { readEvolution } from "./evolution.js";
import { registerModelRoutes } from "./model-routes.js";
import { registerExecutionPresetRoutes } from "./execution-preset-routes.js";
import { projectModelUsage } from "./model-usage.js";
import {
  fileCreateSchema,
  fileSaveSchema,
  resourcePathSchema,
  roleInstructionSchema,
  roleSkillSchema,
  skillCreateSchema,
  skillDeleteSchema,
  skillImportSchema,
  targetDeleteSchema,
} from "../shared/agent-resources.js";
import { roleSchema } from "../shared/contracts.js";
import { projectIdSchema } from "../shared/projects.js";
import {
  deliveryDecisionInputSchema, deliveryEvidenceParamsSchema, deliveryRequestInputSchema, deliveryVersionParamsSchema,
} from "../shared/delivery.js";
import { DeliveryDecisionCredentials, currentDeliveryReview } from "./delivery-credentials.js";
import { skillActionDecisionSchema } from "../shared/main-skill-actions.js";

const idParams = z.object({ id: z.string().regex(/^[A-Za-z0-9-]+$/) });
const deliveryPath = "/tasks/:id/deliveries";
const listDeliveryParams = z.strictObject({ projectId: projectIdSchema, id: deliveryVersionParamsSchema.shape.id });
const versionDeliveryParams = deliveryVersionParamsSchema.extend({ projectId: projectIdSchema });
const evidenceDeliveryParams = deliveryEvidenceParamsSchema.extend({ projectId: projectIdSchema });
const emptyQuery = z.strictObject({});
const evidenceQuery = z.strictObject({ download: z.literal("1").optional() });

function deliveryInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  // Never reflect a malformed credential (including as an extra property name).
  if (!result.success) throw new AppError(400, "INVALID_INPUT", "验收请求格式不正确");
  return result.data;
}

function assertWorkbenchOrigin(request: FastifyRequest, message = "验收操作仅接受同源工作台请求") {
  // app.ts has already validated the local Host. The supported HTTPS proxy maps
  // its own trusted origin to this exact upstream Host; never trust forwarded headers.
  if (request.headers.origin !== `http://${request.headers.host}`)
    throw new AppError(403, "INVALID_ORIGIN", message);
}

function registerDeliveryRoutes(app: FastifyInstance) {
  const credentials = new DeliveryDecisionCredentials();
  const decisionScope = (request: FastifyRequest, projectId: string, taskId: string, revision: number) => {
    const { runtime, runtimeId } = projectLease(request);
    const identity = currentDeliveryReview(runtime.store, taskId, revision);
    return identity && { ...identity, projectId, runtimeId, taskId, revision };
  };
  const noStore = "private, no-store";
  const workbenchOnly = {
    onRequest: async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header("Cache-Control", noStore);
      assertWorkbenchOrigin(request);
    },
    errorHandler: (error: Error & { code?: string }, request: FastifyRequest, reply: FastifyReply) => {
      if (error.code === "FST_ERR_CTP_INVALID_JSON_BODY" || error.code === "FST_ERR_CTP_EMPTY_JSON_BODY")
        return reply.code(400).send({ code: "INVALID_INPUT", message: "验收请求格式不正确" });
      return app.errorHandler(error, request, reply);
    },
  };
  app.get(deliveryPath, (request, reply) => {
    reply.header("Cache-Control", noStore);
    const { id } = deliveryInput(listDeliveryParams, request.params);
    deliveryInput(emptyQuery, request.query);
    return projectRuntime(request).deliveryList(id);
  });
  app.get(`${deliveryPath}/:revision`, { exposeHeadRoute: false }, async (request, reply) => {
    reply.header("Cache-Control", noStore);
    if (request.headers.origin !== undefined) assertWorkbenchOrigin(request);
    const { projectId, id, revision } = deliveryInput(versionDeliveryParams, request.params);
    deliveryInput(emptyQuery, request.query);
    const { version, current, review } = await projectRuntime(request).deliveryDetail(id, revision);
    const scope = current && review && decisionScope(request, projectId, id, revision);
    return { version, current, review: scope && review ? {
      canApprove: review.canApprove,
      canRequestChanges: review.canRequestChanges,
      canRequest: review.canRequest,
      blockedReason: review.blockedReason,
      decisionToken: review.canApprove || review.canRequestChanges ? credentials.issue(scope) : null,
    } : null };
  });
  app.get(`${deliveryPath}/:revision/evidence/:evidenceId`, async (request, reply) => {
    reply.header("Cache-Control", noStore);
    const { id, revision, evidenceId } = deliveryInput(evidenceDeliveryParams, request.params);
    const { download } = deliveryInput(evidenceQuery, request.query);
    const { bytes, headers } = await projectRuntime(request).readDeliveryEvidence(id, revision, evidenceId, download === "1");
    return reply.type(headers["content-type"])
      .header("Content-Disposition", headers["content-disposition"])
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "sandbox; default-src 'none'")
      .send(bytes);
  });
  app.post(`${deliveryPath}/:revision/decision`, workbenchOnly, async (request, reply) => {
    const { projectId, id, revision } = deliveryInput(versionDeliveryParams, request.params);
    deliveryInput(emptyQuery, request.query);
    const body = deliveryInput(deliveryDecisionInputSchema, request.body);
    const assertToken = () => credentials.require(body.decisionToken, decisionScope(request, projectId, id, revision));
    assertToken();
    // Only a typed action crosses into Runtime. Never pass the HTTP credential
    // to state, tools or conversation code. Runtime calls assertToken at its CAS.
    const action = body.decision === "approve" ? { decision: body.decision } : { decision: body.decision, feedback: body.feedback };
    return reply.code(202).send(await projectRuntime(request).deliveryDecision(id, revision, action, assertToken));
  });
  app.post(`${deliveryPath}/:revision/request`, workbenchOnly, async (request, reply) => {
    const { id, revision } = deliveryInput(versionDeliveryParams, request.params);
    deliveryInput(emptyQuery, request.query);
    const input = deliveryInput(deliveryRequestInputSchema, request.body);
    return reply.code(202).send(await projectRuntime(request).deliveryRequest(id, revision, input));
  });
}
export function registerRuntimeRoutes(app: FastifyInstance, projects: ProjectAccess) {
  registerPrototypeRoutes(app);
  registerMemoryRoutes(app);
  registerDeliveryRoutes(app);
  registerExecutionPresetRoutes(app);
  const projectWorktrees = (runtime: Runtime) => [...runtime.store.listTasks(), ...runtime.store.listTrash()]
    .flatMap(task => task.worktree ? [task.worktree] : []);
  app.get("/project/files", (request, reply) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    const { path } = z.object({ path: z.string().max(4096).default("") }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return listProjectFiles(runtime.config, path, projectWorktrees(runtime));
  });
  app.get("/project/search", (request, reply) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    const { q } = z.object({ q: z.string().max(256) }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return searchProjectFiles(runtime.config, q, projectWorktrees(runtime));
  });
  app.get("/project/file", (request, reply) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    const { path } = z.object({ path: z.string().max(4096) }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return readProjectFile(runtime.config, path, projectWorktrees(runtime));
  });
  const resourcesChanged = (runtime: Runtime, summary: string, shared = true) => {
    notifyProjectResourceChange(runtime, "skills", summary);
    if (shared) projects.broadcast("skills", runtime);
  };
  const skillParams = z.object({ id: z.string().regex(/^S-[a-z0-9]+$/) });
  const roleParams = z.object({ role: roleSchema });
  app.get("/model-usage", (request) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    z.object({}).strict().parse(request.query);
    let config = null;
    try { config = runtime.factory.modelSettingsStore.read(); } catch { /* Usage remains independently available. */ }
    return projectModelUsage(store, config);
  });
  registerModelRoutes(app, "", (request) => {
    const lease = projectLease(request);
    const { runtime } = lease;
    return {
      store: runtime.factory.modelSettingsStore,
      transport: runtime.factory.modelTransport,
      piDir: runtime.config.piDir,
      readProject: () => runtime.factory.modelSettings(),
      changed: () => {
        notifyProjectResourceChange(runtime, "models", "全局模型配置已更新");
        projects.broadcast("models", runtime);
      },
      onStop: lease.onStop,
    };
  });
  app.get("/evolution", (request) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    z.object({}).strict().parse(request.query);
    return readEvolution(runtime.config, store, runtime.runner);
  });
  app.post("/sessions", async (request, reply) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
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
  app.put("/sessions/:id/name", (request) => {
    const { id } = idParams.parse(request.params);
    const { name } = renameSessionInput.parse(request.body);
    return projectRuntime(request).store.renameSession(id, name);
  });
  app.post("/sessions/:id/delete", (request, reply) => {
    const { id } = idParams.parse(request.params);
    emptyQuery.parse(request.query);
    deleteSessionInput.parse(request.body);
    reply.header("Cache-Control", "no-store");
    return projectRuntime(request).deleteMainSession(id);
  });
  const invalidSuggestionRequest = () => new AppError(400, "INVALID_INPUT", "名称候选请求不接受输入参数");
  app.post("/sessions/:id/name/suggestion", {
    errorHandler(error: Error & { statusCode?: number }, request, reply) {
      // Parsing errors can include submitted input. Keep the same safe error shape.
      if (!(error instanceof AppError) && (error.statusCode === 400 || error.statusCode === 415))
        return app.errorHandler(invalidSuggestionRequest(), request, reply);
      return app.errorHandler(error, request, reply);
    },
  }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { id } = idParams.parse(request.params);
    if (!emptyQuery.safeParse(request.query).success || !emptyQuery.optional().safeParse(request.body).success)
      throw invalidSuggestionRequest();
    const { runtime, onStop } = projectLease(request);
    return untilRequestCloses(request, reply, onStop, signal => runtime.suggestSessionName(id, signal));
  });
  app.get("/message-center", (request, reply) => {
    const store = projectRuntime(request).store;
    const { cursor } = z.object({ cursor: z.string().min(1).max(1024).optional() }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return store.messageCenter(cursor);
  });
  app.get("/sessions/:id/skill-actions", (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    emptyQuery.parse(request.query);
    return projectRuntime(request).listMainSkillActions(idParams.extend({ projectId: projectIdSchema }).strict().parse(request.params).id);
  });
  app.post("/sessions/:id/skill-actions/:cardId/decision", {
    onRequest: async (request, reply) => {
      reply.header("Cache-Control", "private, no-store");
      assertWorkbenchOrigin(request, "Skill 决定仅接受同源工作台请求");
      // Unlike a plain Origin header, page JavaScript cannot set Sec-Fetch-Site.
      // The trusted local proxy preserves it while mapping the Origin/Host pair.
      if (request.headers["sec-fetch-site"] !== "same-origin")
        throw new AppError(403, "INVALID_ORIGIN", "Skill 决定仅接受同源工作台请求");
    },
  }, async (request) => {
    const { id, cardId } = idParams.extend({ projectId: projectIdSchema, cardId: z.string().regex(/^SC-[a-f0-9]{12}$/) }).strict().parse(request.params);
    emptyQuery.parse(request.query);
    const runtime = projectRuntime(request);
    const card = await runtime.decideMainSkillAction(id, cardId, skillActionDecisionSchema.parse(request.body));
    if (card.result?.steps.some(step => step.step !== "use_once" && (step.status === "succeeded" || step.status === "unknown"))) {
      const shared = card.result.steps.some(step => step.step === "load_global" && (step.status === "succeeded" || step.status === "unknown"));
      try { resourcesChanged(runtime, "Main Skill 选择已更新，请重新核对", shared); }
      catch (error) { request.log.warn({ err: error }, "Skill settings invalidation failed"); }
    }
    return card;
  });
  app.get("/sessions/:id/messages", async (request) =>
    projectRuntime(request).store.messages(idParams.parse(request.params).id),
  );
  app.get("/sessions/:id/proposals/:proposalId/change", (request, reply) => {
    const runtime = projectRuntime(request);
    const { id, proposalId } = idParams.extend({ proposalId: z.string().regex(/^P-[a-f0-9]+$/) }).parse(request.params);
    reply.header("Cache-Control", "no-store");
    return runtime.readProposalChange(id, proposalId);
  });
  app.get("/sessions/:id/proposals/:proposalId/file", (request, reply) => {
    const runtime = projectRuntime(request);
    const { id, proposalId } = idParams.extend({ proposalId: z.string().regex(/^P-[a-f0-9]+$/) }).parse(request.params);
    const { path } = z.object({ path: z.string().min(1).max(4096) }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return runtime.readProposalFile(id, proposalId, path);
  });
  app.get("/sessions/:id/previews/:messageId", (request, reply) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    const { id, messageId } = idParams.extend({ messageId: z.string().regex(/^msg-[a-f0-9]+$/) }).parse(request.params);
    return reply.header("X-Content-Type-Options", "nosniff").header("Cache-Control", "no-store")
      .send(store.visualPreview(id, messageId));
  });
  app.get("/sessions/:id/candidates", async (request) => {
    const runtime = projectRuntime(request);
    const { kind, q } = z.object({ kind: z.enum(["file", "skill"]), q: z.string().max(500).default("") }).strict().parse(request.query);
    return runtime.chatCandidates(idParams.parse(request.params).id, kind, q);
  });
  app.post(
    "/sessions/:id/messages",
    { bodyLimit: attachmentLimits.requestBytes },
    async (request, reply) => {
      const runtime = projectRuntime(request);
      const { id } = idParams.parse(request.params),
        { content, attachments, references } = messageInput.parse(request.body);
      const result = await runtime.send(id, content, attachments, references);
      return reply.code(202).send({ accepted: true, ...result });
    },
  );
  app.get(
    "/sessions/:id/attachments/:attachmentId",
    async (request, reply) => {
      const runtime = projectRuntime(request);
      const store = runtime.store;
      const { id, attachmentId } = z
        .object({
          id: idParams.shape.id,
          attachmentId: z.string().regex(/^A-[a-f0-9]+$/),
        })
        .parse(request.params);
      const file = store.sessionAttachment(id, attachmentId);
      requireReadableAttachments(runtime.config.dataDir, [file]);
      const bytes = await readFile(await existingWithin(runtime.config.dataDir,
        attachmentPath(runtime.config.dataDir, file.id)));
      // The owner may have been removed while the file read was in flight.
      store.sessionAttachment(id, attachmentId);
      return reply
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header(
          "Content-Disposition",
          `${imageMimeTypes.includes(file.mimeType) ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name).replaceAll("'", "%27")}`,
        )
        .type(file.mimeType)
        .send(bytes);
    },
  );
  app.get("/main/settings", (request) => {
    const runtime = projectRuntime(request);
    return runtime.factory.mainSettings();
  });
  app.post("/main/settings", async (request) => {
    const runtime = projectRuntime(request);
    const { thinkingLevel } = z
      .object({ thinkingLevel: thinkingLevelSchema })
      .strict()
      .parse(request.body);
    return runtime.setMainThinkingLevel(thinkingLevel);
  });
  app.get("/tasklead/settings", request => projectRuntime(request).factory.taskLeadSettings());
  app.put("/tasklead/settings", async (request) => {
    const runtime = projectRuntime(request);
    const { thinkingLevel } = z
      .object({ thinkingLevel: thinkingLevelSchema })
      .strict()
      .parse(request.body);
    return runtime.setTaskLeadThinkingLevel(thinkingLevel);
  });
  app.post("/sessions/:id/confirm", async (request, reply) => {
    const runtime = projectRuntime(request);
    const { id } = idParams.parse(request.params),
      body = confirmInput.parse(request.body);
    try {
      const result = await runtime.confirm(id, body.proposalId, body.action, body.approval, body.team);
      return reply.code(202).send(result);
    } catch (error) {
      if (!(error instanceof ExecutionSelectionError)) throw error;
      return reply.code(error.status).send({ code: error.code, message: error.message, issues: error.issues });
    }
  });
  app.post("/sessions/:id/answers", async (request, reply) => {
    const runtime = projectRuntime(request);
    const { id } = idParams.parse(request.params),
      body = answerInput.parse(request.body);
    const result = await runtime.answer(id, body);
    return reply.code(202).send(result);
  });
  app.post("/sessions/:id/stop", async (request, reply) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    const { id } = idParams.parse(request.params);
    store.session(id);
    void runtime.trackOperation(runtime.stopSession(id)
      .catch((error) => { if (store.hasSession(id)) store.message(id, "system", errorText(error)); }));
    return reply.code(202).send({ accepted: true });
  });
  app.post("/tasks/export", (request, reply) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    const exportedAt = new Date();
    const { taskIds } = z.object({ taskIds: z.array(idParams.shape.id).min(1) }).strict().parse(request.body);
    const stream = exportTasks(runtime, taskIds);
    void runtime.trackOperation(new Promise<void>(resolve => stream.once("close", resolve)));
    projectLease(request).onStop(() => stream.destroy());
    return reply.type("application/zip").header("Cache-Control", "no-store")
      .header("Content-Disposition", diagnosticAttachment("pidone-tasks", "zip", exportedAt)).send(stream);
  });
  app.get("/tasks/trash", (request) => {
    const runtime = projectRuntime(request);
    z.object({}).strict().parse(request.query);
    return runtime.trash();
  });
  app.get("/tasks/:id", async (request) =>
    {
    const runtime = projectRuntime(request);
    return runtime.view(idParams.parse(request.params).id);
  },
  );
  app.get("/tasks/:id/change", async (request, reply) => {
    const runtime = projectRuntime(request);
    const { id } = idParams.parse(request.params);
    reply.header("Cache-Control", "no-store");
    return runtime.changeDirectory(id);
  });
  app.get("/tasks/:id/change/file", async (request, reply) => {
    const runtime = projectRuntime(request);
    const { id } = idParams.parse(request.params);
    const { path, version } = z.object({
      path: z.string().min(1).max(4096),
      version: z.string().min(1).max(1024),
    }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return runtime.changeFile(id, path, version);
  });
  app.get("/tasks/:id/monitor", async (request) =>
    projectRuntime(request).monitor(idParams.parse(request.params).id),
  );
  app.get("/tasks/:id/monitor/team", (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return projectRuntime(request).teamMonitor(idParams.parse(request.params).id);
  });
  app.get("/tasks/:id/monitor/executions/:executionId", (request, reply) => {
    const { id, executionId } = z.object({ id: z.string().min(1), executionId: z.string().min(1) }).parse(request.params);
    reply.header("Cache-Control", "no-store");
    return projectRuntime(request).executionMonitor(id, executionId);
  });
  app.get("/tasks/:id/skill-usage", async (request) =>
    {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    return store.skillUsage(idParams.parse(request.params).id);
  },
  );
  app.post("/tasks/:id/pause", async (request, reply) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    const { id } = idParams.parse(request.params);
    const task = store.task(id);
    if (task.status === "completed")
      throw new AppError(
        409,
        "TASK_COMPLETED",
        "Task 已完成，后续修改请通过 Main 创建关联任务",
      );
    void runtime.trackOperation(runtime.pause(id)
      .catch((error) =>
        store.message(
          task.originMainSessionId,
          "system",
          `暂停未确认：${errorText(error)}`,
          { taskId: id },
        ),
      ));
    return reply.code(202).send({ accepted: true });
  });
  app.post("/tasks/:id/resume", async (request) =>
    {
    const runtime = projectRuntime(request);
    return runtime.resume(idParams.parse(request.params).id);
  },
  );
  app.post("/tasks/:id/delete", async (request) =>
    {
    const runtime = projectRuntime(request);
    return runtime.deleteTask(idParams.parse(request.params).id);
  },
  );
  app.post("/tasks/:id/restore", async (request) =>
    {
    const runtime = projectRuntime(request);
    return runtime.restoreTask(idParams.parse(request.params).id);
  },
  );
  app.post("/tasks/:id/purge", async (request) => {
    const runtime = projectRuntime(request);
    const { id } = idParams.parse(request.params);
    const { confirmed } = z
      .object({ confirmed: z.literal(true) })
      .strict()
      .parse(request.body);
    return runtime.purgeTask(id, confirmed);
  });
  app.post("/agent-resources/refresh", async (request) => {
    const runtime = projectRuntime(request);
    const result = await runtime.factory.resources.refreshProject();
    resourcesChanged(runtime, "Skills 已刷新");
    return result;
  });
  app.get("/agent-resources", (request) => {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    return resources.list();
  });
  app.get("/agent-resources/skills/:id", async (request) =>
    {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    return resources.detail(skillParams.parse(request.params).id);
  },
  );
  app.get("/agent-resources/skills/:id/file", async (request) => {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    const { id } = skillParams.parse(request.params);
    const { path } = z.object({ path: resourcePathSchema }).strict().parse(request.query);
    return resources.readFile(id, path);
  });
  app.post("/agent-resources/skills", async (request) => {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    const result = await resources.createSkill(skillCreateSchema.parse(request.body));
    resourcesChanged(runtime, "项目 Skill 已创建");
    return result;
  });
  app.post(
    "/agent-resources/import",
    { bodyLimit: attachmentLimits.requestBytes },
    async (request) => {
      const runtime = projectRuntime(request);
      const resources = runtime.factory.resources;
      const result = await resources.importSkill(skillImportSchema.parse(request.body));
      resourcesChanged(runtime, "项目 Skill 目录已导入");
      return result;
    },
  );
  app.post("/agent-resources/skills/:id/files", async (request) => {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    const { id } = skillParams.parse(request.params);
    const input = fileCreateSchema.parse(request.body);
    const result = await resources.createFile(id, input.path, input.content);
    resourcesChanged(runtime, "Skill 文件已创建");
    return result;
  });
  app.post("/agent-resources/skills/:id/file", async (request) => {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    const { id } = skillParams.parse(request.params);
    const input = fileSaveSchema.parse(request.body);
    const result = await resources.saveFile(id, input.path, input.content, input.expectedVersion);
    resourcesChanged(runtime, "Skill 文件已保存");
    return result;
  });
  app.post("/agent-resources/skills/:id/delete", async (request) => {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    const { id } = skillParams.parse(request.params);
    const input = targetDeleteSchema.parse(request.body);
    const result = await resources.deleteTarget(id, input.path, input.expectedVersion);
    resourcesChanged(runtime, "Skill 文件或目录已删除");
    return result;
  });
  app.post("/agent-resources/skills/:id/delete-skill", async (request) => {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    const { id } = skillParams.parse(request.params);
    const input = skillDeleteSchema.parse(request.body);
    const result = await resources.deleteSkill(id, input.expectedVersion);
    resourcesChanged(runtime, "项目 Skill 已删除");
    return result;
  });
  app.post("/agent-resources/roles/:role/skills", async (request) => {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    const { role } = roleParams.parse(request.params);
    const input = roleSkillSchema.parse(request.body);
    const result = await resources.setRoleSkill(
      role,
      input.skillId,
      input.selected,
      input.expectedVersion,
      input.replace,
    );
    resourcesChanged(runtime, "角色 Skill 选择已保存", false);
    return result;
  });
  app.post("/agent-resources/roles/:role/instructions", async (request) => {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    const { role } = roleParams.parse(request.params);
    const input = roleInstructionSchema.parse(request.body);
    const result = await resources.writeInstruction(
      role,
      input.content,
      input.expectedVersion,
    );
    resourcesChanged(runtime, "角色指令已保存", false);
    return result;
  });
  app.get("/agent-resources/project-instructions", (request) =>
    {
    const runtime = projectRuntime(request);
    const resources = runtime.factory.resources;
    return resources.projectInstructions();
  },
  );
  app.get("/tasks/:id/reports/:checkId", async (request, reply) => {
    const runtime = projectRuntime(request);
    const store = runtime.store;
    const { id, checkId } = z
      .object({
        id: z.string().regex(/^[A-Za-z0-9-]+$/),
        checkId: z.string().regex(/^[A-Za-z0-9-]+$/),
      })
      .parse(request.params);
    const check = store.checks(id).find((value) => value.id === checkId);
    // Phase-bound materials only use the versioned, integrity-checked reader.
    // Keep the old report interface for unclassified legacy records.
    if (!check || check.phase) throw new AppError(404, "CHECK_NOT_FOUND", "找不到该验证结果");
    if (check.kind !== "browser" || check.exitCode !== 0)
      return reply.type("text/plain").send(check.output);
    const root = join(runtime.config.dataDir, "reports", id);
    const path = await existingWithin(runtime.config.dataDir, join(root, `${checkId}.png`));
    return reply.type("image/png").send(await readFile(path));
  });
}
