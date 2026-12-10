import { registerPrototypeRoutes } from "./prototype-routes.js";
import { registerMemoryRoutes } from "./memory-routes.js";
import { listProjectFiles, readProjectFile, searchProjectFiles } from "./project-files.js";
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
import { exportTasks } from "./task-export.js";
import { diagnosticAttachment } from "./diagnostic-download.js";
import { attachmentPath } from "./attachments.js";
import { readEvolution } from "./evolution.js";
import { modelAssignmentsSchema, modelSaveSchema, modelTestSchema } from "../shared/model-settings.js";
import { testModelConnection } from "./model-test.js";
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

const idParams = z.object({ id: z.string().regex(/^[A-Za-z0-9-]+$/) });
export function registerRuntimeRoutes(app: FastifyInstance, runtime: Runtime) {
  registerPrototypeRoutes(app, runtime);
  registerMemoryRoutes(app, runtime.memory, runtime.store);
  const projectWorktrees = () => [...runtime.store.listTasks(), ...runtime.store.listTrash()]
    .flatMap(task => task.worktree ? [task.worktree] : []);
  app.get("/api/project/files", (request, reply) => {
    const { path } = z.object({ path: z.string().max(4096).default("") }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return listProjectFiles(runtime.config, path, projectWorktrees());
  });
  app.get("/api/project/search", (request, reply) => {
    const { q } = z.object({ q: z.string().max(256) }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return searchProjectFiles(runtime.config, q, projectWorktrees());
  });
  app.get("/api/project/file", (request, reply) => {
    const { path } = z.object({ path: z.string().max(4096) }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return readProjectFile(runtime.config, path, projectWorktrees());
  });
  const store = runtime.store;
  const resources = runtime.factory.resources;
  const settingsChanged = () => store.event({ kind: "system", summary: "全局模型配置已更新",
    data: { modelSettings: true, mainSettings: true } });
  const resourcesChanged = (summary: string) =>
    store.event({ kind: "system", summary, data: { agentResources: true } });
  const skillParams = z.object({ id: z.string().regex(/^S-[a-z0-9]+$/) });
  const roleParams = z.object({ role: roleSchema });
  app.get("/api/model-usage", (request) => {
    z.object({}).strict().parse(request.query);
    let config = null;
    try { config = runtime.factory.modelSettingsStore.read(); } catch { /* Usage remains independently available. */ }
    return projectModelUsage(store, config);
  });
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
    try {
      return await testModelConnection(draft, {
        signal: controller.signal,
        fetch: runtime.factory.modelTransport.fetchFor(draft),
      });
    }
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
  app.get("/api/message-center", (request, reply) => {
    const { cursor } = z.object({ cursor: z.string().min(1).max(1024).optional() }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return store.messageCenter(cursor);
  });
  app.get("/api/sessions/:id/messages", async (request) =>
    store.messages(idParams.parse(request.params).id),
  );
  app.get("/api/sessions/:id/proposals/:proposalId/change", (request, reply) => {
    const { id, proposalId } = idParams.extend({ proposalId: z.string().regex(/^P-[a-f0-9]+$/) }).parse(request.params);
    reply.header("Cache-Control", "no-store");
    return runtime.readProposalChange(id, proposalId);
  });
  app.get("/api/sessions/:id/proposals/:proposalId/file", (request, reply) => {
    const { id, proposalId } = idParams.extend({ proposalId: z.string().regex(/^P-[a-f0-9]+$/) }).parse(request.params);
    const { path } = z.object({ path: z.string().min(1).max(4096) }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return runtime.readProposalFile(id, proposalId, path);
  });
  app.get("/api/sessions/:id/previews/:messageId", (request, reply) => {
    const { id, messageId } = idParams.extend({ messageId: z.string().regex(/^msg-[a-f0-9]+$/) }).parse(request.params);
    return reply.header("X-Content-Type-Options", "nosniff").header("Cache-Control", "no-store")
      .send(store.visualPreview(id, messageId));
  });
  app.get("/api/sessions/:id/candidates", async (request) => {
    const { kind, q } = z.object({ kind: z.enum(["file", "skill"]), q: z.string().max(500).default("") }).strict().parse(request.query);
    return runtime.chatCandidates(idParams.parse(request.params).id, kind, q);
  });
  app.post(
    "/api/sessions/:id/messages",
    { bodyLimit: attachmentLimits.requestBytes },
    async (request, reply) => {
      const { id } = idParams.parse(request.params),
        { content, attachments, references } = messageInput.parse(request.body);
      const result = await runtime.send(id, content, attachments, references);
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
  app.get("/api/tasklead/settings", () => runtime.factory.taskLeadSettings());
  app.put("/api/tasklead/settings", async (request) => {
    const { thinkingLevel } = z
      .object({ thinkingLevel: thinkingLevelSchema })
      .strict()
      .parse(request.body);
    return runtime.setTaskLeadThinkingLevel(thinkingLevel);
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
  app.post("/api/tasks/export", (request, reply) => {
    const exportedAt = new Date();
    const { taskIds } = z.object({ taskIds: z.array(idParams.shape.id).min(1) }).strict().parse(request.body);
    const stream = exportTasks(runtime, taskIds);
    return reply.type("application/zip").header("Cache-Control", "no-store")
      .header("Content-Disposition", diagnosticAttachment("pidone-tasks", "zip", exportedAt)).send(stream);
  });
  app.get("/api/tasks/trash", (request) => {
    z.object({}).strict().parse(request.query);
    return runtime.trash();
  });
  app.get("/api/tasks/:id", async (request) =>
    runtime.view(idParams.parse(request.params).id),
  );
  app.get("/api/tasks/:id/change", async (request, reply) => {
    const { id } = idParams.parse(request.params);
    reply.header("Cache-Control", "no-store");
    return runtime.changeDirectory(id);
  });
  app.get("/api/tasks/:id/change/file", async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const { path, version } = z.object({
      path: z.string().min(1).max(4096),
      version: z.string().min(1).max(1024),
    }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return runtime.changeFile(id, path, version);
  });
  app.get("/api/tasks/:id/monitor", async (request) =>
    runtime.monitor(idParams.parse(request.params).id),
  );
  app.get("/api/tasks/:id/skill-usage", async (request) =>
    store.skillUsage(idParams.parse(request.params).id),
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
  app.get("/api/agent-resources", () => resources.list());
  app.get("/api/agent-resources/skills/:id", async (request) =>
    resources.detail(skillParams.parse(request.params).id),
  );
  app.get("/api/agent-resources/skills/:id/file", async (request) => {
    const { id } = skillParams.parse(request.params);
    const { path } = z.object({ path: resourcePathSchema }).strict().parse(request.query);
    return resources.readFile(id, path);
  });
  app.post("/api/agent-resources/skills", async (request) => {
    const result = await resources.createSkill(skillCreateSchema.parse(request.body));
    resourcesChanged("项目 Skill 已创建");
    return result;
  });
  app.post(
    "/api/agent-resources/import",
    { bodyLimit: attachmentLimits.requestBytes },
    async (request) => {
      const result = await resources.importSkill(skillImportSchema.parse(request.body));
      resourcesChanged("项目 Skill 目录已导入");
      return result;
    },
  );
  app.post("/api/agent-resources/skills/:id/files", async (request) => {
    const { id } = skillParams.parse(request.params);
    const input = fileCreateSchema.parse(request.body);
    const result = await resources.createFile(id, input.path, input.content);
    resourcesChanged("Skill 文件已创建");
    return result;
  });
  app.post("/api/agent-resources/skills/:id/file", async (request) => {
    const { id } = skillParams.parse(request.params);
    const input = fileSaveSchema.parse(request.body);
    const result = await resources.saveFile(id, input.path, input.content, input.expectedVersion);
    resourcesChanged("Skill 文件已保存");
    return result;
  });
  app.post("/api/agent-resources/skills/:id/delete", async (request) => {
    const { id } = skillParams.parse(request.params);
    const input = targetDeleteSchema.parse(request.body);
    const result = await resources.deleteTarget(id, input.path, input.expectedVersion);
    resourcesChanged("Skill 文件或目录已删除");
    return result;
  });
  app.post("/api/agent-resources/skills/:id/delete-skill", async (request) => {
    const { id } = skillParams.parse(request.params);
    const input = skillDeleteSchema.parse(request.body);
    const result = await resources.deleteSkill(id, input.expectedVersion);
    resourcesChanged("项目 Skill 已删除");
    return result;
  });
  app.post("/api/agent-resources/roles/:role/skills", async (request) => {
    const { role } = roleParams.parse(request.params);
    const input = roleSkillSchema.parse(request.body);
    const result = await resources.setRoleSkill(
      role,
      input.skillId,
      input.selected,
      input.expectedVersion,
    );
    resourcesChanged("角色 Skill 选择已保存");
    return result;
  });
  app.post("/api/agent-resources/roles/:role/instructions", async (request) => {
    const { role } = roleParams.parse(request.params);
    const input = roleInstructionSchema.parse(request.body);
    const result = await resources.writeInstruction(
      role,
      input.content,
      input.expectedVersion,
    );
    resourcesChanged("角色指令已保存");
    return result;
  });
  app.get("/api/agent-resources/project-instructions", () =>
    resources.projectInstructions(),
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
