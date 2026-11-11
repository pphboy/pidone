import { createHash } from "node:crypto";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore, InMemoryModelsStore } from "@earendil-works/pi-ai";
import type { StoredModel } from "./model-settings.js";
import { registerSecret } from "./store.js";

export const supportedModelApis = new Set(["anthropic-messages", "openai-completions", "openai-responses"]);
export const managedProviderId = (record: StoredModel) => `pidone-${record.id}`;
export const modelConnectionKey = (record: StoredModel) => createHash("sha256")
  .update(JSON.stringify(record)).digest("hex");

export async function createManagedModelRuntime(records: StoredModel[]) {
  const runtime = await ModelRuntime.create({
    modelsPath: null, credentials: new InMemoryCredentialStore(), modelsStore: new InMemoryModelsStore(),
    refreshOnCreate: false, allowModelNetwork: false,
  });
  for (const record of records) {
    registerSecret(record.apiKey);
    const id = managedProviderId(record);
    const api = record.protocol === "anthropic" ? "anthropic-messages" : "openai-completions";
    const url = new URL(record.baseUrl);
    const nativeId = url.hostname === "opencode.ai"
      ? /(?:^|\/)go(?:\/|$)/.test(url.pathname) ? "opencode-go" : "opencode" : undefined;
    const native = nativeId ? runtime.getProvider(nativeId) : undefined;
    const known = runtime.getModel(nativeId ?? record.protocol, record.modelId);
    const sameApi = known?.api === api ? known : undefined;
    runtime.registerProvider(id, {
      name: record.modelId, baseUrl: record.baseUrl, apiKey: record.apiKey, api,
      authHeader: !!native,
      // The SDK's extension/native registration APIs replace each other. Delegate
      // transport explicitly so a private connection keeps native routing hooks.
      streamSimple: native ? (model, context, options) => native.streamSimple(model, context, options) : undefined,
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
