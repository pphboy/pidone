import { expect, it } from "vitest";
import type { Message, ReplyActivity } from "../src/shared/contracts.js";
import { currentChatReply, indexChatHistory, mergeChatHistory, orderChatHistory } from "../src/web/chat-history.js";

it("keeps live, completed and replayed segments at the same input boundary across a stale history read", () => {
  const a: Message = { id: "a", sessionId: "main", content: "A", role: "user", createdAt: "1", type: "normal",
    taskId: null, attachments: [], question: null, replyToQuestionId: null, proposal: null, delivery: null };
  const b = { ...a, id: "b", createdAt: "2" }, c = { ...b, id: "c" };
  const active: ReplyActivity = { id: "activity", sessionId: a.sessionId, status: "running", events: [], thinkingLevel: null,
    segment: { id: "reply-a", anchorUserMessageId: a.id, createdAt: "3" } };
  const live = currentChatReply(active, undefined, "half");
  const done = { ...live, content: "complete", replyActivity: { ...active, status: "completed" as const } };
  const notice = { ...a, id: "notice", role: "system" as const };
  const expected = ["a", "notice", "reply-a", "b", "c"];
  const old = [a, notice, b, c];
  expect(orderChatHistory([...old, live]).map(row => row.id)).toEqual(expected);
  const stale = mergeChatHistory([...old, done], [a, notice, b]);
  const replay = mergeChatHistory(stale, [{ ...done, replyActivity: undefined }]);
  expect(orderChatHistory(replay).map(row => row.id)).toEqual(expected);
  expect(replay.find(row => row.id === live.id)).toMatchObject({ content: "complete", replyActivity: { status: "completed" } });
});

it("keeps message identities for memoized history and indexes the real changes", () => {
  const first: Message = { id: "question", sessionId: "main", content: "Question", role: "assistant", type: "normal", createdAt: "1",
    question: { kind: "text" }, taskId: null, attachments: [], replyToQuestionId: null, proposal: null, delivery: null };
  const answer: Message = { ...first, id: "answer", role: "user", content: "Answer", createdAt: "2", question: null, replyToQuestionId: first.id };
  const previous = [first];
  expect(mergeChatHistory(previous, structuredClone(previous))).toBe(previous);
  const next = mergeChatHistory(previous, [structuredClone(first), answer]);
  expect(next).not.toBe(previous);
  expect(next[0]).toBe(first);
  const index = indexChatHistory(next);
  expect(index.questions.get("question")).toBe(first);
  expect(index.answers.get("question")).toBe(answer);
  expect(index.byId.get("answer")).toBe(answer);
});
