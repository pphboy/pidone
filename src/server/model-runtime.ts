import { createHash } from "node:crypto";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore, InMemoryModelsStore } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { defaultContext, type ModelConnection } from "../shared/model-settings.js";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { StoredModel } from "./model-settings.js";
import { resolveManagedKey } from "./model-credentials.js";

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
export type ManagedConnectionSnapshot = { record: StoredModel; requestKey: string };
export const snapshotManagedConnection = (record: StoredModel): ManagedConnectionSnapshot =>
  ({ record, requestKey: resolveManagedKey(record.apiKey) });
export const modelConnectionKey = ({ record, requestKey }: ManagedConnectionSnapshot) => createHash("sha256")
  .update(JSON.stringify([record, requestKey])).digest("hex");

/** Native provider the SDK would use for a stored connection, if any. */
export function managedNativeProviderId(record: Pick<StoredModel, "baseUrl">): "opencode-go" | "opencode" | undefined {
  const url = new URL(record.baseUrl);
  if (url.hostname !== "opencode.ai") return undefined;
  return /(?:^|\/)go(?:\/|$)/.test(url.pathname) ? "opencode-go" : "opencode";
}

/** The managed OpenCode Go route that needs the server-side connection policy. */
export const isManagedGoConnection = (record: Pick<StoredModel, "baseUrl">) =>
  managedNativeProviderId(record) === "opencode-go";

export function connectionWindow(record: StoredModel, fallback: number): Pick<ModelConnection, "effectiveWindow" | "windowSource" | "catalogWindow"> {
  const provider = managedNativeProviderId(record) ?? record.protocol;
  const window = getBuiltinModels(provider).find(m => m.id === record.modelId)?.contextWindow;
  const catalogWindow = window && window > 0 ? window : null;
  return {
    effectiveWindow: record.contextWindow ?? catalogWindow ?? fallback,
    windowSource: record.contextWindow != null ? "override" : catalogWindow ? "catalog" : "default",
    catalogWindow,
  };
}

export async function createManagedModelRuntime(records: StoredModel[], fallback?: number) {
  return createManagedModelRuntimeFromSnapshots(records.map(snapshotManagedConnection), fallback);
}

export async function createManagedModelRuntimeFromSnapshots(snapshots: ManagedConnectionSnapshot[], fallback = defaultContext.defaultWindow) {
  const credentials = new InMemoryCredentialStore();
  // The SDK resolves config.apiKey as a template/command. Its credential-store
  // branch accepts API keys literally and still applies provider authHeader.
  for (const { record, requestKey } of snapshots)
    await credentials.modify(managedProviderId(record), async () => ({ type: "api_key", key: requestKey }));
  const runtime = await ModelRuntime.create({
    modelsPath: null, credentials, modelsStore: new InMemoryModelsStore(),
    refreshOnCreate: false, allowModelNetwork: false,
  });
  for (const { record } of snapshots) {
    const id = managedProviderId(record);
    const api = record.protocol === "anthropic" ? "anthropic-messages" : "openai-completions";
    const nativeId = managedNativeProviderId(record);
    const native = nativeId ? runtime.getProvider(nativeId) : undefined;
    const known = runtime.getModel(nativeId ?? record.protocol, record.modelId);
    const sameApi = known?.api === api ? known : undefined;
    runtime.registerProvider(id, {
      name: record.modelId, baseUrl: record.baseUrl, api,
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
        contextWindow: connectionWindow(record, fallback).effectiveWindow, maxTokens: known?.maxTokens ?? 16_384,
        thinkingLevelMap: sameApi?.thinkingLevelMap, compat: sameApi?.compat,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      }],
    });
  }
  return runtime;
}
