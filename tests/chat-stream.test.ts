import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Message, ReplyActivity, ReplySegment } from "../src/shared/contracts";
import { createChatDisplay } from "../src/web/chat-stream";
import { clearDeletedSession, useUI } from "../src/web/state";

const segment = (id: string): ReplySegment => ({ id, anchorUserMessageId: `input-${id}`, createdAt: "2026-05-01" });
const activity = (sessionId: string, segment?: ReplySegment): ReplyActivity => ({
  id: `reply-${sessionId}`, sessionId, status: "running", events: [], thinkingLevel: null, segment,
});
const saved = (sessionId: string, id: string): Message => ({
  sessionId, id, content: "authoritative body", role: "assistant", type: "normal", createdAt: "2026-05-01",
  attachments: [], delivery: null, proposal: null, question: null, replyToQuestionId: null, taskId: null,
});
const streams = () => useUI.getState().streams;

function setup() {
  const frames: Array<() => void> = [];
  const cancel = vi.fn();
  const deleted = new Set<string>();
  const display = createChatDisplay(id => deleted.has(id), { request: callback => frames.push(callback), cancel });
  return { display, frames, cancel, deleted,
    text: (sessionId: string, text: string, segment?: ReplySegment, snapshot?: true) => display.delta({ sessionId, actorId: "actor", text, segment, snapshot }),
  };
}

beforeEach(() => useUI.getState().set({ sessionId: null, streams: {}, replyActivities: {}, pendingReplyMessages: {} }));

describe("SSE text display batching", () => {
  it("uses one frame and one store publication for a burst; preserves append/snapshot order and session switching", () => {
    const { display, frames, text } = setup();
    const a = segment("A"), b = segment("B");
    display.activity(activity("main", a));
    display.activity(activity("other", b));
    useUI.getState().set({ sessionId: "main" });
    text("main", "discard A", a);
    for (let i = 0; i < 89; i++) text("other", "a", b);
    text("other", "b", b);
    useUI.getState().set({ sessionId: "other" });
    text("main", "new ", a, true);
    text("main", "A", a);
    text("legacy", "unsegmented");
    text("main", "foreign segment", b);
    expect(frames).toHaveLength(1);
    expect(streams()).toEqual({});
    const publish = vi.fn();
    const unwatch = useUI.subscribe((next, prev) => { if (next.streams !== prev.streams) publish(next.streams); });
    frames[0]!();
    expect(publish).toHaveBeenCalledExactlyOnceWith({ A: "new A", B: "a".repeat(89) + "b", legacy: "unsegmented" });
    text("main", " again", a);
    frames[1]!();
    expect(streams().A).toBe("new A again");
    unwatch();
  });

  it("keeps activity current before paint and cancels an old segment even when its frame callback was already queued", () => {
    const { display, text, frames, cancel } = setup();
    const a = segment("A"), b = segment("B");
    display.activity(activity("main", a));
    text("main", "obsolete", a);
    display.activity({ ...activity("main", a), events: [{ kind: "text" }, { kind: "tool_start", tool: "read" }] });
    expect(useUI.getState().replyActivities.main?.events).toHaveLength(2);
    expect(frames).toHaveLength(1);
    display.activity(activity("main", b));
    expect(cancel).toHaveBeenCalledWith(1);
    text("main", "new wrong segment text", a);
    text("main", "current partial", b);
    frames[0]!();
    expect(streams()).toEqual({});
    frames[1]!();
    expect(streams()).toEqual({ B: "current partial" });
  });

  it("does not paint partial text after a durable message arrives ahead of the running activity update", () => {
    const { display, frames, text } = setup();
    const at = activity("main", segment("A"));
    const message = saved("main", "A");
    display.activity(at);
    text("main", "older", at.segment);
    frames[0]!();
    text("main", " oldest still queued", at.segment);
    display.acceptMessage(message);
    display.activity({ ...at, events: [{ kind: "text" }] });
    text("main", "late duplicate", at.segment);
    frames[1]!();
    expect(streams()).toEqual({});
    expect(useUI.getState().pendingReplyMessages.main).toBe(message);
    display.activity({ ...at, message });
    expect(useUI.getState().pendingReplyMessages.main).toBe(message);
    display.activity({ ...at, message, status: "completed" });
    expect(useUI.getState().pendingReplyMessages.main).toBeUndefined();
    expect(useUI.getState().replyActivities.main?.message).toBe(message);
  });

  it.each(["paused", "failed"] as const)("keeps the server's %s text and ignores a cancelled or late frame", status => {
    const { display, frames, text } = setup();
    const at = activity("main", segment("A"));
    display.activity(at);
    text("main", "unpainted", at.segment);
    display.stopLegacy("main"); // acceptance alone is not a terminal fact
    expect(frames).toHaveLength(1);
    const message = saved("main", "A");
    display.activity({ ...at, status, message, events: [{ kind: status }] });
    frames[0]!();
    text("main", "too late", at.segment);
    expect(frames).toHaveLength(1);
    expect(streams()).toEqual({});
    expect(useUI.getState().replyActivities.main).toMatchObject({ status, message });
  });

  it("drops deleted sessions without dropping unrelated pending updates and clears a stopped legacy frame", () => {
    const { display, frames, deleted, text } = setup();
    const at = activity("main", segment("A"));
    display.activity(at);
    text("main", "not paintable", at.segment);
    text("main", "legacy should not replace segmented text");
    text("legacy", "stopped");
    text("other", "keep");
    display.stopLegacy("legacy");
    // HTTP/snapshot deletion can reach the shared store outside the SSE handler.
    deleted.add("main");
    clearDeletedSession("main", "other");
    frames[0]!();
    display.activity(at);
    expect(streams()).toEqual({ other: "keep" });
    expect(useUI.getState().replyActivities.main).toBeUndefined();
  });

  it("does not transfer pending legacy text when a different reply starts in the same session", () => {
    const { display, frames, text } = setup();
    const previous = activity("legacy");
    display.activity(previous);
    text("legacy", "old reply");
    display.activity({ ...previous, id: "new reply" });
    text("legacy", "fresh text");
    frames[0]!();
    expect(streams()).toEqual({});
    frames[1]!();
    expect(streams()).toEqual({ legacy: "fresh text" });
  });

  it("retains undisplayed legacy text on disconnect, replaces segmented text on reconnect, then invalidates on cleanup", () => {
    const { display, frames, text } = setup();
    const at = activity("main", segment("A"));
    display.activity(at);
    text("main", "old connection", at.segment);
    frames[0]!();
    text("main", "not painted", at.segment);
    text("legacy", "not replayable");
    display.disconnect();
    expect(streams()).toEqual({ legacy: "not replayable" });
    display.activity(at);
    text("main", "server replacement ", at.segment, true);
    text("main", "and next delta", at.segment);
    frames[1]!();
    expect(streams().A).toBeUndefined();
    frames[2]!();
    expect(streams().A).toBe("server replacement and next delta");
    text("main", " stale cleanup", at.segment);
    display.close();
    frames[3]!();
    expect(streams().A).toBe("server replacement and next delta");
  });
});
