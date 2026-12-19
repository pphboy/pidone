import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryModelsStore, type CredentialStore, type ModelsStoreEntry } from "@earendil-works/pi-ai";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { roleSchema } from "../shared/contracts.js";
import type { ModelReadiness, ModelSettings } from "../shared/model-settings.js";
import { supportedModelApis } from "./model-runtime.js";
import type { ModelSettingsStore } from "./model-settings.js";
import { AppError } from "./store.js";

const defaultsSchema = z.object({ defaultProvider: z.string().optional(), defaultModel: z.string().optional() });
const catalogCacheSchema = z.record(z.string(), z.looseObject({
  models: z.array(z.looseObject({ id: z.string(), provider: z.string(), api: z.string() })),
  lastModified: z.number().optional(),
}));

async function optionalJson(path: string): Promise<unknown> {
  let content: string;
  try { content = await readFile(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  return JSON.parse(content.replace(/^\uFEFF/, ""));
}
const unavailable = (message: string) => new AppError(503, "MODEL_SETTINGS_UNAVAILABLE", message);

export const piModelPaths = (piDir: string) => ({ authPath: join(piDir, "auth.json"), modelsPath: join(piDir, "models.json") });

export async function readPiModelDefaults(piDir: string, prefix = ""): Promise<z.infer<typeof defaultsSchema>> {
  try { return defaultsSchema.parse(await optionalJson(join(piDir, "settings.json"))); }
  catch { throw unavailable(`${prefix}无法读取既有 Pi 模型设置，请检查本机配置`); }
}

export async function resolveLegacyModel(
  models: () => Promise<ModelRuntime>, provider: string | undefined, modelId: string | undefined, prefix = "", signal?: AbortSignal,
) {
  if (!provider || !modelId)
    throw new AppError(400, "MODEL_CONFIGURATION_REQUIRED", `${prefix}请先配置默认模型`);
  const modelRuntime = await models();
  signal?.throwIfAborted();
  const model = modelRuntime.getModel(provider, modelId);
  if (!model)
    throw new AppError(400, "MODEL_CONFIGURATION_REQUIRED", `${prefix}Pi 没有找到已配置模型 ${provider}/${modelId}`);
  if (!supportedModelApis.has(model.api))
    throw new AppError(400, "MODEL_INTERFACE_UNSUPPORTED", `${prefix}仅支持 Anthropic 和 OpenAI 兼容接口，请打开模型设置`);
  if (!await modelRuntime.checkAuth(model.provider, { signal }))
    throw new AppError(400, "MODEL_CONFIGURATION_REQUIRED", `${prefix}模型缺少认证配置，请打开模型设置`);
  return { model, modelRuntime };
}

async function offlinePiModels(piDir: string, provider?: string) {
  const { authPath, modelsPath } = piModelPaths(piDir);
  // The pinned SDK's passive credential reader (also used by `pi auth check
  // --no-refresh`) isn't re-exported. Unlike its default file store, it reports
  // malformed credentials and doesn't create auth.json or run key commands.
  const authStorageUrl = new URL("./core/auth-storage.js", import.meta.resolve("@earendil-works/pi-coding-agent"));
  const { ReadOnlyAuthStorage } = await import(authStorageUrl.href) as { ReadOnlyAuthStorage: new (path: string) => CredentialStore };
  const credentials = new ReadOnlyAuthStorage(authPath);
  await credentials.list();
  // Let the SDK restore cached models without touching its on-disk, writable store.
  const cache = catalogCacheSchema.parse(await optionalJson(join(piDir, "models-store.json")));
  const modelsStore = new InMemoryModelsStore();
  const cached = provider && Object.hasOwn(cache, provider) ? cache[provider] : undefined;
  if (provider && cached) await modelsStore.write(provider, cached as unknown as ModelsStoreEntry);
  const runtime = await ModelRuntime.create({ credentials, modelsPath, modelsStore, refreshOnCreate: false, allowModelNetwork: false });
  if (runtime.getError()) throw Error("Invalid Pi model catalog");
  if (provider && cached) {
    const { errors } = await runtime.refresh({ providers: [provider], allowNetwork: false });
    if (errors.size || runtime.getError()) throw Error("Invalid Pi model catalog cache");
  }
  return runtime;
}

/** Read only the user's Pi defaults; project profiles are not part of this query. */
export async function userModelSettings(store: ModelSettingsStore, piDir: string): Promise<ModelSettings> {
  const settings = store.public();
  if (settings.source === "global") return settings;
  const defaults = await readPiModelDefaults(piDir);
  let readiness: ModelReadiness;
  try {
    const runtime = await offlinePiModels(piDir, defaults.defaultProvider);
    const { model } = await resolveLegacyModel(async () => runtime, defaults.defaultProvider, defaults.defaultModel);
    readiness = { configured: true, model: `${model.provider}/${model.id}`, reason: null };
  } catch (error) {
    if (error instanceof AppError && ["MODEL_CONFIGURATION_REQUIRED", "MODEL_INTERFACE_UNSUPPORTED"].includes(error.code))
      readiness = { configured: false, model: null, reason: error.message };
    else throw unavailable("无法读取既有 Pi 模型或认证配置，请检查本机配置");
  }
  const effective = Object.fromEntries(roleSchema.options.map(role => [role, readiness])) as ModelSettings["effective"];
  return { ...settings, source: readiness.configured ? "legacy" : "unconfigured", effective };
}
