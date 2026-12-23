import { randomUUID } from "node:crypto";
import { createManagedModelRuntimeFromSnapshots, managedProviderId, snapshotManagedConnection } from "./model-runtime.js";
import type { StoredModel } from "./model-settings.js";
import { AppError, errorText } from "./store.js";
import { managedKeyMatches, modelDiagnostic } from "./model-credentials.js";

/**
 * Only transport-level failures that prove the request never reached an HTTP
 * response are reported as connection failures. Provider retry text or an
 * upstream body can contain the same words, so the message is never inspected.
 */
const CONNECT_ERROR_CODES = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "ERR_SOCKET_CONNECTION_TIMEOUT",
  "UND_ERR_PRX_CONN",
  "UND_ERR_PRX_TLS",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

function isConnectError(error: unknown, depth = 0): boolean {
  if (depth > 4 || !error || typeof error !== "object") return false;
  const value = error as { code?: string; syscall?: string; cause?: unknown };
  if (value.code && CONNECT_ERROR_CODES.has(value.code)) return true;
  if (value.syscall === "connect" && value.code === "ETIMEDOUT") return true;
  // Node can aggregate the failures from its per-address connect attempts.
  return (error instanceof AggregateError && error.errors.some((nested) => isConnectError(nested, depth + 1)))
    || isConnectError(value.cause, depth + 1);
}

export interface TestModelConnectionOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  previousKey?: string;
  defaultWindow?: number;
  /** Server-side transport chosen for this connection, if any. */
  fetch?: typeof fetch;
}

export async function testModelConnection(connection: StoredModel, options: TestModelConnectionOptions = {}) {
  const snapshot = snapshotManagedConnection(connection);
  const previous = options.previousKey === connection.apiKey ? [] : managedKeyMatches(options.previousKey);
  const timeoutMs = options.timeoutMs ?? 30_000;
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  let status: number | undefined;
  let receivedResponse = false;
  let connectFailure = false;
  const fetcher = options.fetch;
  const trackedFetch: typeof fetch | undefined = fetcher && (async (input, init) => {
    try {
      const response = await fetcher(input, init);
      receivedResponse = true;
      return response;
    } catch (error) {
      connectFailure ||= isConnectError(error);
      throw error;
    }
  });
  try {
    signal.throwIfAborted();
    const runtime = await createManagedModelRuntimeFromSnapshots([snapshot], options.defaultWindow);
    signal.throwIfAborted();
    const model = runtime.getModel(managedProviderId(connection), connection.modelId)!;
    const result = await runtime.completeSimple(model, {
      messages: [{ role: "user", content: "Reply only OK.", timestamp: Date.now() }],
    }, {
      signal, timeoutMs, maxRetries: 0, maxTokens: 32, sessionId: randomUUID(),
      ...(trackedFetch ? { fetch: trackedFetch } : {}),
      onResponse: (response) => { status = response.status; },
    });
    signal.throwIfAborted();
    if (!["stop", "length"].includes(result.stopReason) || !result.content.some((part) => part.type === "text" && part.text.trim()))
      throw new Error(result.errorMessage ?? "模型没有返回有效文本响应");
    return { success: true as const, message: "连接测试成功" };
  } catch (error) {
    if (options.signal?.aborted) throw new AppError(499, "MODEL_TEST_CANCELLED", "连接测试已取消");
    if (deadline.aborted) throw new AppError(504, "MODEL_TEST_TIMEOUT", "");
    // A response was received: HTTP status and stream errors keep their
    // existing mapping even when their text mentions a connection timeout.
    if (connectFailure && !receivedResponse) throw new AppError(502, "MODEL_TEST_CONNECT", "");
    const message = errorText(error);
    const detail = modelDiagnostic(message, connection.apiKey, snapshot.requestKey, ...previous).slice(0, 500);
    if (status === 401 || status === 403 || /\b(401|403)\b|unauthori[sz]ed|authentication/i.test(message))
      throw new AppError(502, "MODEL_TEST_AUTH", `认证失败，请检查 API Key：${detail}`);
    if (status === 404 || /\b404\b|model.*(not found|does not exist|unavailable)/i.test(message))
      throw new AppError(502, "MODEL_TEST_MODEL", `模型或 API 地址不可用：${detail}`);
    throw new AppError(502, "MODEL_TEST_FAILED", `连接测试失败：${detail}`);
  }
}
