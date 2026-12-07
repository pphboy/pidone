import { describe, expect, it, vi } from "vitest";
import { createAgentSession, ModelRuntime, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { serverConfig, loadSettings } from "../src/server/config.js";
import { Store, registerSecret } from "../src/server/store.js";
import { tempDir, taskFixture } from "./helpers.js";
import type { ReplyActivity } from "../src/shared/contracts.js";

describe("public reply activity", () => {
  it.each(["main", "taskLead"] as const)("tracks %s SDK events and persists only allowlisted data", async (role) => {
    const root = await tempDir(), store = new Store(":memory:");
    const config = serverConfig(root, await tempDir(), 4310);
    await loadSettings(config);
    const models = await ModelRuntime.create({ refreshOnCreate: false });
    models.registerProvider("reply-test", { baseUrl: "http://127.0.0.1:9", apiKey: "offline", api: "anthropic-messages", models: [{ id: "fixture", name: "fixture", reasoning: false, input: ["text"], contextWindow: 32000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
    let listener!: (event: AgentSessionEvent) => void;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const create: typeof createAgentSession = async (options) => {
      const result = await createAgentSession(options);
      vi.spyOn(result.session, "subscribe").mockImplementation((fn) => { listener = fn; return () => {}; });
      vi.spyOn(result.session, "prompt").mockImplementation((_text, options) => {
        options?.preflightResult?.("started");
        return gate;
      });
      return result;
    };
    const factory = new AgentFactory(config, store, create, { models, provider: "reply-test", model: "fixture" });
    const task = role === "taskLead" ? store.insertTask(taskFixture(store)) : null;
    const session = store.createSession("Chat", task?.id);
    const actor = await factory.createActor({ role, taskId: task?.id ?? null, sessionId: session.id, name: role, cwd: root, tools: [] });
    const snapshots: ReplyActivity[] = [], deltas: string[] = [];
    store.onReplyActivity((event) => snapshots.push(event));
    store.onDelta((event) => deltas.push(event.text));
    const running = actor.run("hello");
    await vi.waitFor(() => expect(snapshots).toHaveLength(1));
    const emit = (event: unknown) => listener(event as AgentSessionEvent);
    const secret = "unit-only-chat-credential";
    registerSecret(secret);
    const message = { role: "assistant", content: [{ type: "text", text: `visible ${secret} unit` }] };
    emit({ type: "message_update", message, assistantMessageEvent: { type: "thinking_delta", delta: "PRIVATE_THOUGHT" } });
    expect(snapshots).toHaveLength(1);
    emit({ type: "tool_execution_start", toolName: "bash", toolCallId: "call", args: { command: "SECRET_ARGUMENT" } });
    emit({ type: "tool_execution_end", toolName: "bash", toolCallId: "call", result: { content: [{ type: "text", text: "SECRET_OUTPUT" }] }, isError: false });
    const delta = (text: string) => emit({ type: "message_update", message, assistantMessageEvent: { type: "text_delta", delta: text } });
    delta("visible unit-only-");
    expect(deltas.join("")).toBe("visible ");
    delta("chat-credential unit");
    expect(deltas.join("")).toBe("visible [REDACTED] ");
    emit({ type: "message_end", message });
    expect(deltas.join("")).toBe("visible [REDACTED] unit");
    expect(snapshots.at(-1)).toMatchObject({ status: "running", message: { role: "assistant", content: "visible [REDACTED] unit" } });
    expect(snapshots.at(-1)?.id).toBe(snapshots[0]?.id);
    release(); await running;
    const last = snapshots.at(-1)!;
    expect(last).toMatchObject({ sessionId: session.id, status: "completed", events: [{ kind: "started" }, { kind: "tool_start", tool: "command" }, { kind: "tool_end", tool: "command" }, { kind: "text" }, { kind: "completed" }], message: { content: "visible [REDACTED] unit" } });
    expect(store.messages(session.id)[0]?.replyActivity).toEqual(expect.objectContaining({ id: last.id, status: "completed" }));
    expect(JSON.stringify(snapshots)).not.toMatch(/PRIVATE_THOUGHT|SECRET_ARGUMENT|SECRET_OUTPUT/);
    expect(store.currentReplyActivities()).toEqual([]);
    vi.mocked(actor.sdk.prompt).mockImplementationOnce(async (_text, options) => {
      options?.preflightResult?.("started");
      throw new Error("SECRET_FAILURE");
    });
    await expect(actor.run("fails")).rejects.toThrow("SECRET_FAILURE");
    expect(snapshots.at(-1)).toMatchObject({ status: "failed", events: [{ kind: "started" }, { kind: "failed" }], message: { content: "" } });
    expect(JSON.stringify(snapshots)).not.toContain("SECRET_FAILURE");
    vi.mocked(actor.sdk.prompt).mockImplementationOnce(async (_text, options) => {
      options?.preflightResult?.("started");
      throw new DOMException("stopped", "AbortError");
    });
    await expect(actor.run("stops")).rejects.toThrow();
    expect(snapshots.at(-1)).toMatchObject({ status: "paused", events: [{ kind: "started" }, { kind: "paused" }], message: { content: "" } });
    expect(store.currentReplyActivities()).toEqual([]);
    if (role === "main") {
      const user = store.message(session.id, "user", "same");
      store.message(session.id, "user", "same");
      let stop!: () => void;
      const blocked = new Promise<void>((_, reject) => { stop = () => reject(new DOMException("Stopped", "AbortError")); });
      vi.mocked(actor.sdk.prompt).mockImplementationOnce(() => blocked);
      const turn = actor.run("initial");
      await vi.waitFor(() => expect(snapshots.at(-1)?.status).toBe("running"));
      vi.mocked(actor.sdk.prompt).mockImplementationOnce(async (text, options) => {
        await actor.sdk.steer(text, options?.images);
        options?.preflightResult?.("queued");
      });
      const busy = vi.spyOn(actor.sdk, "isIdle", "get").mockReturnValue(false);
      await actor.run("same", "steer", [], { userMessageId: user.id, started() {} });
      busy.mockRestore();
      const queued = actor.sdk.agent.peekQueuedMessages()[0]!;
      emit({ type: "message_start", message: queued });
      const ids: string[] = [];
      for (const text of ["first part", "second part"]) {
        const part = { role: "assistant", content: [{ type: "text", text }] };
        emit({ type: "message_update", message: part, assistantMessageEvent: { type: "text_delta", delta: text } });
        const segment = snapshots.at(-1)?.segment!;
        expect(segment.anchorUserMessageId).toBe(user.id);
        expect(store.currentChatText(session.id)).toMatchObject({ segment, text, snapshot: true });
        emit({ type: "message_end", message: part });
        expect(store.currentChatText(session.id)).toBeUndefined();
        ids.push(segment.id);
      }
      delta("unfinished unit-only-");
      expect(store.currentChatText(session.id)?.text).toBe("unfinished ");
      delta("chat-credential unit");
      expect(store.currentChatText(session.id)?.text).toBe("unfinished [REDACTED] ");
      const partialId = snapshots.at(-1)!.segment!.id;
      ids.push(partialId);
      stop(); await expect(turn).rejects.toThrow();
      expect(snapshots.at(-1)).toMatchObject({ status: "paused", message: { id: partialId, content: "unfinished [REDACTED] unit", anchorUserMessageId: user.id } });
      expect(new Set(ids).size).toBe(3);
      expect(store.messages(session.id).filter(row => row.anchorUserMessageId === user.id).map(row => row.id)).toEqual(ids);
    }
    actor.dispose(); store.close();
  });
});
