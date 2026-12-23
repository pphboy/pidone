import type { ModelListResponse } from "../shared/model-settings.js";
import { credentialFilter, diagnosticKeyForms, managedKeyMatches, resolveManagedKey } from "./model-credentials.js";
import type { ModelSettingsStore } from "./model-settings.js";
import { fetchSingleModelRequest } from "./model-transport.js";
import { AppError } from "./store.js";

type ListDraft = ReturnType<ModelSettingsStore["listDraft"]>;
const listUnavailable = () => new AppError(502, "MODEL_LIST_UNAVAILABLE", "供应商模型列表不可用，可继续手动填写模型 ID");
const maxListBytes = 4 * 1024 * 1024;

/** Bound the decoded body as well as the time allowed for an untrusted list. */
async function readList(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const decoder = new TextDecoder();
  let size = 0, text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxListBytes) return undefined;
      text += decoder.decode(chunk.value, { stream: true });
    }
    try { return JSON.parse(text + decoder.decode()) as unknown; }
    catch { return undefined; }
  } finally { reader.releaseLock(); }
}

function safeModelIds(value: unknown, keys: string[]): string[] {
  const data = (value as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) throw listUnavailable();
  const filter = credentialFilter(keys.flatMap(diagnosticKeyForms));
  const ids = new Set<string>();
  for (const item of data) {
    const id = (item as { id?: unknown } | null)?.id;
    if (typeof id === "string" && id.trim() && !/[\r\n]/.test(id) && !filter.contains(id)) ids.add(id);
  }
  if (data.length > 0 && ids.size === 0) throw listUnavailable();
  return [...ids];
}

export async function fetchModelList(draft: ListDraft, options: {
  signal: AbortSignal;
  fetch?: typeof fetch;
}): Promise<ModelListResponse> {
  const apiKey = resolveManagedKey(draft.apiKey);
  const previous = draft.previousKey === draft.apiKey ? [] : managedKeyMatches(draft.previousKey);
  const deadline = AbortSignal.timeout(30_000);
  const signal = AbortSignal.any([options.signal, deadline]);
  const headers = new Headers({ accept: "application/json" });
  let response: Response | undefined;
  let body: unknown;
  try {
    signal.throwIfAborted();
    if (draft.protocol === "anthropic") {
      headers.set("x-api-key", apiKey);
      headers.set("anthropic-version", "2023-06-01");
    } else {
      headers.set("authorization", `Bearer ${apiKey}`);
    }
    response = await (options.fetch ?? fetchSingleModelRequest)(draft.target, {
      method: "GET", headers, signal, redirect: "manual", cache: "no-store",
    });
    signal.throwIfAborted();
    if (response.ok) body = await readList(response);
    signal.throwIfAborted();
  } catch {
    if (options.signal.aborted) throw new AppError(499, "MODEL_LIST_CANCELLED", "已取消获取模型列表");
    if (deadline.aborted) throw new AppError(504, "MODEL_LIST_TIMEOUT", "获取模型列表超时，请稍后重试或手动填写");
    throw new AppError(502, "MODEL_LIST_NETWORK", "无法完成供应商模型列表请求，请检查网络或 API 地址");
  } finally {
    // Release an unread error/redirect or a body that exceeded the limit.
    await response?.body?.cancel().catch(() => {});
  }
  if (response.status === 401 || response.status === 403)
    throw new AppError(502, "MODEL_LIST_AUTH", "供应商拒绝访问模型列表，请检查 API Key 及权限");
  if (!response.ok) throw listUnavailable();
  return { modelIds: safeModelIds(body, [draft.apiKey, apiKey, ...previous]) };
}
