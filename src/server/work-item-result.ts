import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { z } from "zod";
import { AppError } from "./store.js";

const schema = z.strictObject({
  status: z.enum(["completed", "failed", "blocked"]),
  summary: z.string().trim().min(1),
});
export type WorkItemResult = z.infer<typeof schema>;
export const workItemResultJsonSchema = z.toJSONSchema(schema);
const name = "submit_work_item_result";

function validate(value: unknown) {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const reasons = parsed.error.issues.map(issue => {
    if (issue.code === "unrecognized_keys") return "移除额外字段，只允许 status、summary";
    if (issue.path[0] === "status") return "status 必须是 completed、failed 或 blocked";
    if (issue.path[0] === "summary") return "summary 必须是非空字符串";
    return "请提供包含 status 和 summary 的对象";
  });
  throw new Error(reasons.join("。"));
}

// One instance per admitted WorkItem. No project, job or actor selectors are
// accepted from the model, and no candidate is durable until pool settlement.
export class WorkItemSubmission {
  private attempted = false;
  private current?: { id: string; report: WorkItemResult };
  private problem?: string;
  private accepted?: { id: string; report: WorkItemResult };
  private confirmed = false;

  constructor(private readonly checkCurrent: () => void) {}

  observe(message: Pick<AssistantMessage, "content" | "stopReason">, invalidArguments = false) {
    this.current = undefined;
    const calls = message.content.filter(part => part.type === "toolCall");
    const call = calls.find(part => part.name === name);
    if (!call || this.accepted) return;
    this.attempted = true;
    this.problem = undefined;
    if (calls.length !== 1) this.problem = "结果必须单独提交，每轮只能有一次工具调用";
    else if (message.stopReason !== "toolUse") this.problem = "提交未完整结束，请重新单独提交";
    else if (invalidArguments) this.problem = "参数 JSON 不完整或不一致，请重新单独提交";
    else {
      try {
        const report = validate(call.arguments);
        this.current = { id: call.id, report };
      } catch (error) {
        this.problem = (error as Error).message;
      }
    }
  }

  readonly tool: ToolDefinition = {
    name, label: name, description: "单独提交本项状态和非空摘要，受理后结束本次工作，结算由调度器确认",
    parameters: Type.Unsafe(workItemResultJsonSchema),
    executionMode: "sequential",
    // Check raw arguments before the SDK coerces values or echoes invalid input.
    prepareArguments: args => {
      if (this.problem) throw new Error(this.problem);
      return validate(args);
    },
    execute: async (id, args, signal) => {
      signal?.throwIfAborted();
      this.checkCurrent();
      const report = validate(args);
      const candidate = this.accepted ?? this.current;
      if (!candidate || candidate.id !== id || report.status !== candidate.report.status ||
          report.summary !== candidate.report.summary)
        throw new Error(this.problem ?? "请在当前分工中单独提交一份完整结果");
      this.accepted = candidate;
      return { content: [{ type: "text", text: '{"accepted":true}' }], details: {} };
    },
  };

  finishTurn(results: readonly Pick<ToolResultMessage, "toolCallId" | "isError" | "toolName">[]) {
    if (!this.accepted) return false;
    const [result] = results;
    if (results.length === 1 && result?.toolName === name && result.toolCallId === this.accepted.id && !result.isError)
      this.confirmed = true;
    return this.confirmed;
  }

  get closed() {
    return this.confirmed;
  }

  checkGeneration() {
    if (!this.confirmed) return;
    // A new request after the receipt means the session failed to settle.
    // Keep the gate closed even if an extension catches the SDK error.
    this.accepted = undefined;
    throw new AppError(409, "WORK_ITEM_CLOSED", "分工报告已受理，不能继续生成");
  }

  result() {
    if (!this.attempted) return undefined;
    if (!this.confirmed || !this.accepted)
      throw new AppError(502, "INVALID_WORK_ITEM_RESULT", this.problem ?? "Worker 尝试提交但未取得有效回执");
    return this.accepted.report;
  }
}

export function parseWorkItemResult(reply: string) {
  let value: unknown;
  try { value = JSON.parse(reply); }
  catch {
    const body = reply.trim()
      .replace(/^(?:JSON final report:|Done\. Final structured result\.)[ \t]*\r?\n/, "").trim();
    const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i.exec(body);
    try { value = JSON.parse(fenced?.[1] ?? body); }
    catch { /* The entire unwrapped body must be a single report. */ }
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new AppError(502, "INVALID_WORK_ITEM_RESULT", "Worker 未返回有效的 WorkItem 状态和摘要");
  return parsed.data;
}
