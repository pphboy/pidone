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
import { projectRuntime, projectLease } from "./project-request.js";
import { notifyProjectResourceChange, type ProjectAccess } from "./project-runtime.js";
import { exportTasks } from "./task-export.js";
import { diagnosticAttachment } from "./diagnostic-download.js";
import { attachmentPath, requireReadableAttachments } from "./attachments.js";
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
export function registerRuntimeRoutes(app: FastifyInstance, projects: ProjectAccess) {
  registerPrototypeRoutes(app);
  registerMemoryRoutes(app);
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
  const settingsChanged = (runtime: Runtime) => {
    notifyProjectResourceChange(runtime, "models", "全局模型配置已更新");
    projects.broadcast("models", runtime);
  };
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
  app.get("/model-settings", (request) => {
    const runtime = projectRuntime(request);
    z.object({}).strict().parse(request.query);
    return runtime.factory.modelSettings();
  });
  app.post("/models", (request) => {
    const runtime = projectRuntime(request);
    const result = runtime.factory.modelSettingsStore.save(modelSaveSchema.parse(request.body));
    settingsChanged(runtime); return result;
  });
  app.post("/model-settings", (request) => {
    const runtime = projectRuntime(request);
    const result = runtime.factory.modelSettingsStore.assign(modelAssignmentsSchema.parse(request.body));
    settingsChanged(runtime); return result;
  });
  app.post("/models/test", async (request, reply) => {
    const runtime = projectRuntime(request);
    const draft = runtime.factory.modelSettingsStore.draft(modelTestSchema.parse(request.body));
    const controller = new AbortController();
    const abort = () => controller.abort();
    const close = () => { if (!reply.raw.writableFinished) abort(); };
    projectLease(request).onStop(abort);
    request.raw.once("aborted", abort); reply.raw.once("close", close);
    try {
      return await testModelConnection(draft, {
        signal: controller.signal,
        fetch: runtime.factory.modelTransport.fetchFor(draft),
      });
    }
    finally { request.raw.off("aborted", abort); reply.raw.off("close", close); }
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
  app.get("/message-center", (request, reply) => {
    const store = projectRuntime(request).store;
    const { cursor } = z.object({ cursor: z.string().min(1).max(1024).optional() }).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    return store.messageCenter(cursor);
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
      store.session(id);
      const file = store.attachment(attachmentId);
      if (file.sessionId !== id)
        throw new AppError(404, "ATTACHMENT_NOT_FOUND", "找不到该会话的附件");
      requireReadableAttachments(runtime.config.dataDir, [file]);
      const bytes = await readFile(await existingWithin(runtime.config.dataDir,
        attachmentPath(runtime.config.dataDir, file.id)));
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
    const result = await runtime.confirm(id, body.proposalId, body.action);
    return reply.code(202).send(result);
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
      .catch((error) => store.message(id, "system", errorText(error))));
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
    if (!check) throw new AppError(404, "CHECK_NOT_FOUND", "找不到该验证结果");
    if (check.kind !== "browser" || check.exitCode !== 0)
      return reply.type("text/plain").send(check.output);
    const root = join(runtime.config.dataDir, "reports", id);
    const path = await existingWithin(runtime.config.dataDir, join(root, `${checkId}.png`));
    return reply.type("image/png").send(await readFile(path));
  });
}
