function anthropicResponse(block: unknown, deltas: unknown[], stopReason: string) {
  const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  return [event("message_start", { type: "message_start", message: { id: "test-message", type: "message", role: "assistant", model: "test-model", content: [], usage: { input_tokens: 1, output_tokens: 0 } } }),
    event("content_block_start", { type: "content_block_start", index: 0, content_block: block }),
    ...deltas.map(delta => event("content_block_delta", { type: "content_block_delta", index: 0, delta })),
    event("content_block_stop", { type: "content_block_stop", index: 0 }),
    event("message_delta", { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 1 } }),
    event("message_stop", { type: "message_stop" })].join("");
}

export function anthropicTextResponse(text: string | string[] = "OK") {
  return anthropicResponse({ type: "text", text: "" }, (Array.isArray(text) ? text : [text]).map(chunk => ({ type: "text_delta", text: chunk })), "end_turn");
}

export function anthropicToolResponse(name: string, input: unknown) {
  return anthropicResponse({ type: "tool_use", id: "toolu_fixture", name, input: {} },
    [{ type: "input_json_delta", partial_json: JSON.stringify(input) }], "tool_use");
}
