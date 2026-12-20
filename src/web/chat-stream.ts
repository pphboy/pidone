import type { Message, ReplyActivity, TextDelta } from "../shared/contracts";
import { useUI, withoutKeys } from "./state";

type TextUpdate = Pick<TextDelta, "sessionId" | "segment" | "text" | "snapshot">;
type FrameClock = { request(callback: () => void): number; cancel(id: number): void };
const browserFrame: FrameClock = {
  request: callback => requestAnimationFrame(callback),
  cancel: id => cancelAnimationFrame(id),
};

// One buffer per SSE subscription. Only text display waits for a paint;
// activity ownership, durable messages, alerts and the cursor do not.
export function createChatDisplay(isDeleted: (sessionId: string) => boolean, clock = browserFrame) {
  const pending = new Map<string, TextUpdate>();
  let frame: number | undefined;
  let generation = 0;
  let closed = false;
  const key = (event: TextUpdate) => event.segment?.id ?? event.sessionId;
  const canDisplay = (event: TextUpdate, state = useUI.getState()) => {
    if (closed || isDeleted(event.sessionId)) return false;
    const active = state.replyActivities[event.sessionId];
    // Legacy streams can run without activity (and may follow a terminal
    // notification); do not mix their text into an active segmented reply.
    if (!event.segment) return active?.status !== "running" || !active.segment;
    return active?.status === "running" && active.segment?.id === event.segment.id &&
      state.pendingReplyMessages[event.sessionId]?.id !== event.segment.id;
  };
  const cancelFrame = () => {
    if (frame !== undefined) clock.cancel(frame);
    frame = undefined;
    generation++;
  };
  const discard = (...keys: string[]) => {
    for (const id of keys) pending.delete(id);
    if (!pending.size) cancelFrame();
  };
  const write = (state: ReturnType<typeof useUI.getState>, legacyOnly = false) => {
    let streams = state.streams;
    for (const [id, event] of pending) {
      if ((legacyOnly && event.segment) || !canDisplay(event, state)) continue;
      const value = event.snapshot ? event.text : (streams[id] ?? "") + event.text;
      if ((streams[id] ?? "") === value) continue;
      if (streams === state.streams) streams = { ...streams };
      streams[id] = value;
    }
    pending.clear();
    return streams;
  };
  return {
    delta(event: TextDelta) {
      if (!canDisplay(event)) return;
      const id = key(event);
      const before = pending.get(id);
      pending.set(id, !before || event.snapshot ? event : { ...before, text: before.text + event.text });
      if (frame !== undefined) return;
      const ticket = generation;
      frame = clock.request(() => {
        if (closed || ticket !== generation) return;
        frame = undefined;
        const state = useUI.getState();
        const streams = write(state);
        if (streams !== state.streams) state.set({ streams });
      });
    },
    activity(activity: ReplyActivity) {
      const { sessionId, segment, message, status } = activity;
      if (closed || isDeleted(sessionId)) return;
      const state = useUI.getState();
      const previous = state.replyActivities[sessionId];
      if (previous && previous.id !== activity.id && status !== "running") return;
      const changed = previous?.id !== activity.id || previous?.segment?.id !== segment?.id;
      const stale: string[] = [];
      if (changed && previous?.segment) stale.push(previous.segment.id);
      if (segment || message || status !== "running" || (previous && previous.id !== activity.id)) stale.push(sessionId);
      if (segment && (message?.id === segment.id || status !== "running")) stale.push(segment.id);
      if (stale.length) discard(...stale);
      const settled = status === "running" && message ? message : undefined;
      state.set({
        streams: withoutKeys(state.streams, ...stale),
        replyActivities: { ...state.replyActivities, [sessionId]: activity },
        pendingReplyMessages: settled
          ? { ...state.pendingReplyMessages, [sessionId]: settled }
          : changed || status !== "running" ? withoutKeys(state.pendingReplyMessages, sessionId) : state.pendingReplyMessages,
      });
    },
    acceptMessage(message: Message) {
      // A durable change may precede the reply_activity carrying the same
      // message. Do not flash or re-append the queued partial segment.
      const { sessionId, id } = message;
      if (closed || isDeleted(sessionId)) return;
      const state = useUI.getState();
      const activity = state.replyActivities[sessionId];
      if (activity?.status !== "running" || activity.segment?.id !== id) return;
      discard(id);
      state.set({ streams: withoutKeys(state.streams, id), pendingReplyMessages: { ...state.pendingReplyMessages, [sessionId]: message } });
    },
    remove(sessionId: string) {
      const segment = useUI.getState().replyActivities[sessionId]?.segment;
      discard(sessionId, ...(segment ? [segment.id] : []));
    },
    stopLegacy(sessionId: string) {
      discard(sessionId);
      const state = useUI.getState();
      if (Object.hasOwn(state.streams, sessionId)) state.set({ streams: withoutKeys(state.streams, sessionId) });
    },
    disconnect() {
      cancelFrame();
      const state = useUI.getState();
      // Segmented text is restored by the server snapshot on reconnect.
      // Unsegmented text is not replayable; retain already received progress.
      const streams = write(state, true);
      const segments = Object.values(state.replyActivities).flatMap(activity => activity.segment ? [activity.segment.id] : []);
      state.set({ activeWorkers: null, replyActivities: {}, pendingReplyMessages: {}, streams: withoutKeys(streams, ...segments) });
    },
    close() {
      closed = true;
      cancelFrame();
      pending.clear();
    },
  };
}
