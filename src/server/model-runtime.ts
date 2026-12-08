import { createHash } from "node:crypto";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore, InMemoryModelsStore } from "@earendil-works/pi-ai";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { StoredModel } from "./model-settings.js";
import { registerSecret } from "./store.js";

// This marker lives on role-specific model copies, never on the shared registry model.
const mainManaged = Symbol("mainManaged");
type MainManagedModel = Model<Api> & { [mainManaged]?: true };

export function mainManagedModel(model: Model<Api>): Model<Api> {
  const map = model.thinkingLevelMap ?? {};
  return {
    ...model,
    [mainManaged]: true,
    thinkingLevelMap: {
      ...map,
      off: map.off ?? undefined,
      minimal: model.api === "anthropic-messages" ? (map.minimal ?? undefined) : "minimal",
      low: model.api === "anthropic-messages" ? (map.low ?? undefined) : "low",
      medium: model.api === "anthropic-messages" ? (map.medium ?? undefined) : "medium",
      high: model.api === "anthropic-messages" ? (map.high ?? undefined) : "high",
      xhigh: model.api === "anthropic-messages" ? (map.xhigh ?? "xhigh") : "xhigh",
      max: model.api === "anthropic-messages" ? (map.max ?? "max") : "max",
    },
  } as MainManagedModel;
}

export const supportedModelApis = new Set(["anthropic-messages", "openai-completions", "openai-responses"]);
export const managedProviderId = (record: StoredModel) => `pidone-${record.id}`;
export const modelConnectionKey = (record: StoredModel) => createHash("sha256")
  .update(JSON.stringify(record)).digest("hex");

/** Native provider the SDK would use for a stored connection, if any. */
export function managedNativeProviderId(record: StoredModel): "opencode-go" | "opencode" | undefined {
  const url = new URL(record.baseUrl);
  if (url.hostname !== "opencode.ai") return undefined;
  return /(?:^|\/)go(?:\/|$)/.test(url.pathname) ? "opencode-go" : "opencode";
}

/** The managed OpenCode Go route that needs the server-side connection policy. */
export const isManagedGoConnection = (record: StoredModel) =>
  managedNativeProviderId(record) === "opencode-go";

export async function createManagedModelRuntime(records: StoredModel[]) {
  const runtime = await ModelRuntime.create({
    modelsPath: null, credentials: new InMemoryCredentialStore(), modelsStore: new InMemoryModelsStore(),
    refreshOnCreate: false, allowModelNetwork: false,
  });
  for (const record of records) {
    registerSecret(record.apiKey);
    const id = managedProviderId(record);
    const api = record.protocol === "anthropic" ? "anthropic-messages" : "openai-completions";
    const nativeId = managedNativeProviderId(record);
    const native = nativeId ? runtime.getProvider(nativeId) : undefined;
    const known = runtime.getModel(nativeId ?? record.protocol, record.modelId);
    const sameApi = known?.api === api ? known : undefined;
    runtime.registerProvider(id, {
      name: record.modelId, baseUrl: record.baseUrl, apiKey: record.apiKey, api,
      authHeader: !!native,
      // The SDK's extension/native registration APIs replace each other. Delegate
      // transport explicitly so a private connection keeps native routing hooks.
      streamSimple: (model, context, options) => {
        // SDK budget mode collapses xhigh/max to high before looking up budgets.
        // Override that one lookup per request; the SDK still clamps against the
        // model and estimated remaining context and reserves 1024 answer tokens.
        if ((model as MainManagedModel)[mainManaged] && model.api === "anthropic-messages" && !(model as Model<"anthropic-messages">).compat?.forceAdaptiveThinking) {
          const target = options?.reasoning === "high" ? 16_384
            : options?.reasoning === "xhigh" ? 32_768
            : options?.reasoning === "max" ? 65_536 : undefined;
          if (target !== undefined)
            options = { ...options, thinkingBudgets: { ...options?.thinkingBudgets, high: target } };
        }
        return native ? native.streamSimple(model, context, options) : streamSimple(model, context, options);
      },
      models: [{
        id: record.modelId, name: record.modelId, api, reasoning: true, input: ["text", "image"],
        contextWindow: known?.contextWindow ?? 128_000, maxTokens: known?.maxTokens ?? 16_384,
        thinkingLevelMap: sameApi?.thinkingLevelMap, compat: sameApi?.compat,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      }],
    });
  }
  return runtime;
}
