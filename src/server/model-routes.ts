import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { modelAssignmentsSchema, modelDeleteSchema, modelListSchema, modelSaveSchema, modelTestSchema, type ModelSettings } from "../shared/model-settings.js";
import type { ModelSettingsStore } from "./model-settings.js";
import { userModelSettings } from "./legacy-models.js";
import { fetchModelList } from "./model-list.js";
import { AppError } from "./store.js";
import { testModelConnection } from "./model-test.js";
import type { ModelTransport } from "./model-transport.js";
import { untilRequestCloses } from "./project-request.js";

interface ModelRouteContext {
  store: ModelSettingsStore;
  transport: ModelTransport;
  piDir: string;
  readProject?(): Promise<ModelSettings>;
  changed(): void;
  onStop(cancel: () => void): () => void;
}

/** Both scopes use the same contract; only their readiness source and lifetime differ. */
export function registerModelRoutes(app: FastifyInstance, prefix: string, context: (request: FastifyRequest) => ModelRouteContext) {
  app.get(`${prefix}/model-settings`, (request, reply) => {
    z.object({}).strict().parse(request.query);
    reply.header("Cache-Control", "no-store");
    const { store, piDir, readProject } = context(request);
    return readProject ? readProject() : userModelSettings(store, piDir);
  });
  app.post(`${prefix}/models`, (request) => {
    const { store, changed } = context(request);
    const result = store.save(modelSaveSchema.parse(request.body));
    changed();
    return result;
  });
  app.post(`${prefix}/models/delete`, (request) => {
    const input = modelDeleteSchema.safeParse(request.body);
    if (!input.success || !z.object({}).strict().safeParse(request.query).success)
      throw new AppError(400, "INVALID_INPUT", "模型删除请求格式不正确");
    const { store, changed } = context(request);
    const result = store.delete(input.data);
    changed();
    return result;
  });
  app.post(`${prefix}/model-settings`, async (request) => {
    const { store, changed, piDir, readProject } = context(request);
    const input = modelAssignmentsSchema.parse(request.body);
    // Project readiness tolerates partial failures and may use a cached SDK.
    // Validate the shared Pi files offline before either entry commits a policy.
    const shared = input.context ? await userModelSettings(store, piDir) : undefined;
    const prior = shared && !shared.defaultModelId && readProject ? await readProject() : shared;
    const result = store.assign(input);
    changed();
    return prior && !result.defaultModelId
      ? { ...result, source: prior.source, effective: prior.effective }
      : result;
  });
  app.post(`${prefix}/models/test`, async (request, reply) => {
    const { store, transport, onStop } = context(request);
    const { connection, previousKey, defaultWindow } = store.draft(modelTestSchema.parse(request.body));
    return untilRequestCloses(request, reply, onStop, signal => testModelConnection(connection, {
      signal, previousKey, defaultWindow, fetch: transport.fetchFor(connection),
    }));
  });
  app.post(`${prefix}/models/list`, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { store, transport, onStop } = context(request);
    const input = modelListSchema.safeParse(request.body);
    // Strict-schema diagnostics can echo submitted field names. Do not return
    // them from this route, and never accept a Key in URL parameters.
    if (!input.success || !z.object({}).strict().safeParse(request.query).success)
      throw new AppError(400, "INVALID_INPUT", "模型列表查询的接口类型、API 地址或凭据格式不正确");
    const draft = store.listDraft(input.data);
    return untilRequestCloses(request, reply, onStop, signal => fetchModelList(draft, {
      signal, fetch: transport.fetchFor(draft, { singleRequest: true }),
    }));
  });
}
