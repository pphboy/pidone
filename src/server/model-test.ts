import { randomUUID } from "node:crypto";
import { createManagedModelRuntime, managedProviderId } from "./model-runtime.js";
import type { StoredModel } from "./model-settings.js";
import { AppError, errorText, registerSecret } from "./store.js";

export async function testModelConnection(connection: StoredModel, options: { signal?: AbortSignal; timeoutMs?: number } = {}) {
  registerSecret(connection.apiKey);
  const timeoutMs = options.timeoutMs ?? 30_000;
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  let status: number | undefined;
  try {
    signal.throwIfAborted();
    const runtime = await createManagedModelRuntime([connection]);
    signal.throwIfAborted();
    const model = runtime.getModel(managedProviderId(connection), connection.modelId)!;
    const result = await runtime.completeSimple(model, {
      messages: [{ role: "user", content: "Reply only OK.", timestamp: Date.now() }],
    }, {
      signal, timeoutMs, maxRetries: 0, maxTokens: 32, sessionId: randomUUID(),
      onResponse: (response) => { status = response.status; },
    });
    signal.throwIfAborted();
    if (!["stop", "length"].includes(result.stopReason) || !result.content.some((part) => part.type === "text" && part.text.trim()))
      throw new Error(result.errorMessage ?? "模型没有返回有效文本响应");
    return { success: true as const, message: "连接测试成功" };
  } catch (error) {
    if (deadline.aborted) throw new AppError(504, "MODEL_TEST_TIMEOUT", "连接测试超时，请检查 API 地址后重试");
    if (options.signal?.aborted) throw new AppError(499, "MODEL_TEST_CANCELLED", "连接测试已取消");
    const detail = errorText(error).slice(0, 500);
    if (status === 401 || status === 403 || /\b(401|403)\b|unauthori[sz]ed|authentication/i.test(detail))
      throw new AppError(502, "MODEL_TEST_AUTH", `认证失败，请检查 API Key：${detail}`);
    if (status === 404 || /\b404\b|model.*(not found|does not exist|unavailable)/i.test(detail))
      throw new AppError(502, "MODEL_TEST_MODEL", `模型或 API 地址不可用：${detail}`);
    throw new AppError(502, "MODEL_TEST_FAILED", `连接测试失败：${detail}`);
  }
}
