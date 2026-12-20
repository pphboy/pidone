import type { ActiveWorkersEvent, ReplyActivity, TaskEvent, TextDelta } from "../../src/shared/contracts.js";

export const workbenchBench = {
  mainCount: 124, taskCount: 100, messageCount: 15, logCount: 500,
  projectId: "P-000000000001", viewport: { width: 1440, height: 1000 },
  text: "bench stream line 0123456789 ".repeat(89) + "BENCH-STREAM-END",
  taskOutputCount: 41, toolEnds: 7, workerUpdates: 6, taskOutputPaceMs: 251,
  backgroundMessage: "Background bench anchor", switchMessage: "Alternate bench history marker",
  initialLogMarker: "BENCH-LARGE-499", search: "BENCH-PAIR",
} as const;

export type WorkbenchSeed = {
  current: string; alternate: string; background: string;
  largeTask: string; pairedTaskSession: string; avatarOnlyTask: string;
  leadName: string; leadId: string;
  actor: ActiveWorkersEvent["workers"][number];
  activity: ReplyActivity & { segment: NonNullable<ReplyActivity["segment"]> };
  initialLogSeq: number;
};

export type ReplayFrame = ({ kind: "delta"; data: TextDelta }
  | { kind: "active-workers"; data: ActiveWorkersEvent }
  | { kind: "reply_activity"; data: ReplyActivity }
  | { kind: "change"; data: TaskEvent }) & { offset?: number };

export function textPieces(count: 1 | 90) {
  return Array.from({ length: count }, (_, index) => workbenchBench.text.slice(
    Math.floor(index * workbenchBench.text.length / count),
    Math.floor((index + 1) * workbenchBench.text.length / count),
  ));
}

export function taskOutput(seed: WorkbenchSeed, index: number, label: string): Omit<TaskEvent, "seq" | "createdAt"> {
  const tool = index < 35; // seven five-event tool lifecycles; then six worker messages.
  const stage = index % 5;
  const toolEnd = tool && stage === 4;
  return {
    taskId: seed.largeTask, sessionId: null,
    actorId: tool ? seed.leadId : seed.actor.id,
    role: tool ? "taskLead" : "worker", model: "fixture/workbench",
    kind: tool ? "tool" : "message",
    summary: `${label}-${index}`,
    data: {
      phase: tool ? (toolEnd ? "end" : stage === 0 ? "start" : "update") : "update",
      ...(tool && { activityId: `${label}-tool-${Math.floor(index / 5)}`, toolName: "bash" }),
      ...(toolEnd && { streamed: true }),
      ...(stage !== 0 || !tool ? { output: `${label}-${index} public output` } : {}),
    },
  };
}
