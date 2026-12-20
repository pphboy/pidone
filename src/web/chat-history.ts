import { replaceEqualDeep } from "@tanstack/react-query";
import type { Message, ReplyActivity, ReplySegment } from "../shared/contracts";

// History reads can finish after an SSE message. Accepted rows are durable;
// keep them and their terminal activity when merging an older response.
export function mergeChatHistory(previous: Message[] = [], incoming: Message[]): Message[] {
  const known = new Map(previous.map(row => [row.id, row]));
  const rows = incoming.map(row => {
    const existing = known.get(row.id);
    known.delete(row.id);
    return existing?.replyActivity && !row.replyActivity ? { ...row, replyActivity: existing.replyActivity } : row;
  });
  return replaceEqualDeep(previous, [...rows, ...known.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
}

export function chatReplyPlaceholder(sessionId: string, segment: ReplySegment): Message {
  return {
    id: segment.id, sessionId, anchorUserMessageId: segment.anchorUserMessageId,
    role: "assistant", type: "normal", createdAt: segment.createdAt, content: "",
    attachments: [], delivery: null, proposal: null, taskId: null, question: null, replyToQuestionId: null,
  };
}

export function currentChatReply(activity: ReplyActivity, saved: Message | undefined, text: string): Message {
  const segment = activity.segment!;
  return {
    ...chatReplyPlaceholder(activity.sessionId, segment), content: text,
    ...(saved?.id === segment.id && saved), replyActivity: activity,
  };
}

export function indexChatHistory(rows: Message[]) {
  const byId = new Map<string, Message>();
  const answers = new Map(rows.filter(row => row.replyToQuestionId).map(row => [row.replyToQuestionId!, row]));
  const questions = new Map(rows.filter(row => row.question).map(row => [row.id, row]));
  const assistantDeliveries = new Set(rows.filter(row => row.role === "assistant" && row.delivery).map(row => row.taskId));
  for (const row of rows) byId.set(row.id, row);
  return { byId, answers, questions, assistantDeliveries };
}

export function orderChatHistory(rows: Message[]): Message[] {
  const moveBefore = new Map<string, Message[]>();
  const moved = new Set<string>();
  const nextInput = new Map<string, string>();
  let previousInput: string | undefined;
  for (const row of rows) {
    if (row.role === "user" && !row.proposal && !row.replyToQuestionId) {
      if (previousInput) nextInput.set(previousInput, row.id);
      previousInput = row.id;
    }
    const next = row.anchorUserMessageId && nextInput.get(row.anchorUserMessageId);
    if (next) {
      const group = moveBefore.get(next) ?? [];
      group.push(row);
      moveBefore.set(next, group);
      moved.add(row.id);
    }
  }
  if (!moved.size) return rows;
  return rows.flatMap(row => moved.has(row.id) ? [] : [...(moveBefore.get(row.id) ?? []), row]);
}
