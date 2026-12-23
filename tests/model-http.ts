type TokenUsage = { input: number; output: number };

function anthropicResponse(block: unknown, deltas: unknown[], ending: string | { type: string; message: string }, usage: TokenUsage = { input: 1, output: 1 }) {
  const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  const content = [event("message_start", { type: "message_start", message: { id: "test-message", type: "message", role: "assistant", model: "test-model", content: [], usage: { input_tokens: usage.input, output_tokens: 0 } } }),
    event("content_block_start", { type: "content_block_start", index: 0, content_block: block }),
    ...deltas.map(delta => event("content_block_delta", { type: "content_block_delta", index: 0, delta })),
    event("content_block_stop", { type: "content_block_stop", index: 0 })].join("");
  if (typeof ending !== "string") return content + event("error", { type: "error", error: ending });
  return content +
    event("message_delta", { type: "message_delta", delta: { stop_reason: ending, stop_sequence: null }, usage: { output_tokens: usage.output } }) +
    event("message_stop", { type: "message_stop" });
}

export function anthropicTextResponse(text: string | string[] = "OK", stopReason: "end_turn" | "max_tokens" = "end_turn", usage?: TokenUsage) {
  return anthropicResponse({ type: "text", text: "" }, (Array.isArray(text) ? text : [text]).map(chunk => ({ type: "text_delta", text: chunk })), stopReason, usage);
}

export const sessionNamingFixture = {
  model: "offline-session-naming",
  prompt: "请讨论如何让工作台在 Main 仍运行时就显示首问的自动标题。只讨论方案，不创建任务。",
  title: "首问标题提前显示",
  firstText: "先显示一个简短的临时名称。",
  lastText: "收到成功响应头后独立概括首问，不阻塞回复。",
  delays: { headers: 3500, bodyAfterHeaders: 3500, endAfterHeaders: 7000, title: 1500 },
  mainUsage: { input: 31, output: 13 },
  titleUsage: { input: 7, output: 3 },
} as const;

export const sessionSuggestionFixture = {
  model: "offline-session-suggestion",
  name: "受控演示 · 已手动命名的历史会话：为工作台的会话列表整理更紧凑、清楚且可用键盘操作的名称",
  prompt: "怎么在窄栏用键盘编辑会话名，同时保留正在发送的草稿？",
  title: "窄栏会话名与键盘编辑",
  usage: { input: 7, output: 3 },
} as const;

export function anthropicInterruptedText(text: string) {
  return anthropicResponse({ type: "text", text: "" }, [{ type: "text_delta", text }],
    { type: "overloaded_error", message: "overloaded, try again later" });
}

export function anthropicToolResponse(name: string, input: unknown, stopReason: "tool_use" | "max_tokens" = "tool_use", id = "toolu_fixture") {
  return anthropicResponse({ type: "tool_use", id, name, input: {} },
    [{ type: "input_json_delta", partial_json: JSON.stringify(input) }], stopReason);
}
