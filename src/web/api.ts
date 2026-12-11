import { useEffect } from "react";
import {
  useQuery,
  useQueryClient,
  queryOptions,
  replaceEqualDeep,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  ActiveWorkersEvent,
  ChatSession,
  Execution,
  Message,
  MainSettings,
  Snapshot,
  Task,
  TaskElapsed,
  TaskEvent,
  TaskMonitorView,
  TaskView,
  TextDelta,
  ReplyActivity,
  EvolutionView,
} from "../shared/contracts";
import { useUI } from "./state";
import { mergeChatHistory } from "./chat-history";
import { projectApiPath, refreshProjectStatus } from "./project-context";
import { handleAlertEvent, setAlertCursor } from "./alert-runtime";
import { receiveEvolutionWorkerOutput, setEvolutionConnected, type EvolutionWorkerOutput } from "./evolution-activity";
import { setTaskElapsedConnected } from "./task-elapsed";
import type { ModelSettings } from "../shared/model-settings";
import type {
  AgentResourcesView,
  ProjectSkillDetail,
  SkillFileView,
} from "../shared/agent-resources";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}
export async function serviceApi<T>(path: string, body?: unknown, options: { signal?: AbortSignal; method?: "POST" | "PUT" } = {}): Promise<T> {
  const response = await fetch(
    path,
    body === undefined
      ? { signal: options.signal }
      : {
          method: options.method ?? "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: options.signal,
        },
  );
  const value = response.status === 204 ? undefined : await response.json();
  if (!response.ok)
    throw new ApiError(response.status, value.message ?? "", value.code);
  return value as T;
}
export async function api<T>(path: string, body?: unknown, options: { signal?: AbortSignal; method?: "POST" | "PUT" } = {}): Promise<T> {
  try { return await serviceApi<T>(projectApiPath(path), body, options); }
  catch (error) {
    if (error instanceof ApiError && ["PROJECT_NOT_RUNNING", "PROJECT_REMOVED", "PROJECT_NOT_FOUND"].includes(error.code ?? "")) refreshProjectStatus();
    throw error;
  }
}
export const useSnapshot = () =>
  useQuery({
    queryKey: ["snapshot"],
    queryFn: () => api<Snapshot>("/api/snapshot"),
    staleTime: 1000,
    structuralSharing: (previous, incoming) =>
      mergeSnapshotElapsed(previous as Snapshot | undefined, incoming as Snapshot),
  });
export const evolutionQueryOptions = (enabled: boolean) => queryOptions({
  queryKey: ["evolution"],
  queryFn: () => api<EvolutionView>("/api/evolution"),
  enabled,
  retry: false,
  refetchOnWindowFocus: false,
});
export const useEvolution = (enabled: boolean) => useQuery(evolutionQueryOptions(enabled));
export function refreshEvolution(query: QueryClient, event: TaskEvent) {
  const taskPatch = event.data.task as Record<string, unknown> | undefined;
  // A timing-only patch carries no topology or status fact, so it must not
  // reload history or disturb the evolution view.
  const timingOnly = !!taskPatch && "elapsed" in taskPatch &&
    Object.keys(taskPatch).every((key) => key === "id" || key === "elapsed");
  if (
    event.taskId &&
    ((event.kind === "task" &&
      (event.data.task || event.data.purged) &&
      !timingOnly) ||
      event.kind === "delivery")
  )
    void query.invalidateQueries({ queryKey: ["evolution"] });
}
export const useMessages = (id: string | null) =>
  useQuery({
    queryKey: ["messages", id],
    queryFn: ({ signal }) => api<Message[]>(`/api/sessions/${id}/messages`, undefined, { signal }),
    structuralSharing: (before, after) => mergeChatHistory(before as Message[] | undefined, after as Message[]),
    enabled: !!id,
  });
export function cacheAcceptedMessage(query: QueryClient, message: Message) {
  query.setQueryData<Message[]>(["messages", message.sessionId], rows =>
    rows?.some(row => row.id === message.id) ? rows : [...(rows ?? []), message]);
}
export const useMainSettings = (enabled: boolean) =>
  useQuery({
    queryKey: ["main-settings"],
    queryFn: () => api<MainSettings>("/api/main/settings"),
    enabled,
    refetchOnWindowFocus: true,
  });
export const useModelSettings = () => useQuery({
  queryKey: ["model-settings"], queryFn: () => api<ModelSettings>("/api/model-settings"),
  staleTime: 1000, refetchOnWindowFocus: true,
});
export const useAgentResources = (enabled = true) => useQuery({
  queryKey: ["agent-resources"],
  queryFn: ({ signal }) => api<AgentResourcesView>("/api/agent-resources", undefined, { signal }),
  enabled,
  staleTime: 1000,
  refetchOnWindowFocus: true,
});
export const useProjectSkill = (id: string | null) => useQuery({
  queryKey: ["agent-resources", "skill", id],
  queryFn: ({ signal }) => api<ProjectSkillDetail>(`/api/agent-resources/skills/${id}`, undefined, { signal }),
  enabled: !!id,
  retry: false,
});
export const useSkillFile = (id: string | null, path: string) => useQuery({
  queryKey: ["agent-resources", "file", id, path],
  queryFn: ({ signal }) => api<SkillFileView>(
    `/api/agent-resources/skills/${id}/file?path=${encodeURIComponent(path)}`,
    undefined,
    { signal },
  ),
  enabled: !!id && !!path,
  retry: false,
});
export const useTask = (id: string | null) =>
  useQuery({
    queryKey: ["task", id],
    queryFn: ({ signal }) =>
      api<TaskView>(`/api/tasks/${id}`, undefined, { signal }),
    enabled: !!id,
    structuralSharing: (previous, incoming) =>
      mergeTaskView(previous as TaskView | undefined, incoming as TaskView),
  });
// Only queried while the settings recycle bin is open.
export const useTrash = (enabled: boolean) =>
  useQuery({
    queryKey: ["trash"],
    queryFn: ({ signal }) => api<Task[]>("/api/tasks/trash", undefined, { signal }),
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
  });
// Enabled only while the monitor dialog is open; closing cancels the request.
export const useTaskMonitor = (id: string | null, enabled: boolean) =>
  useQuery({
    queryKey: ["task-monitor", id],
    queryFn: ({ signal }) =>
      api<TaskMonitorView>(`/api/tasks/${id}/monitor`, undefined, { signal }),
    enabled: !!id && enabled,
    retry: false,
    refetchOnWindowFocus: false,
  });

// Numeric notifications only refresh the matching monitor query. Public
// activity boundaries, checks and delivery also refresh detail evidence.
export function monitorRefreshEvent(event: TaskEvent) {
  if (!event.taskId || event.data.monitorChanged) return false;
  if (event.kind === "test" || event.kind === "delivery") return true;
  if (event.kind === "agent" && event.data.execution) return true;
  return (
    !event.data.hideFromLog &&
    (event.data.phase === "start" || event.data.phase === "end")
  );
}
// Hidden numeric notifications touch only the matching monitor query. Returning
// `monitor-only` keeps them out of the task log, chat, alerts and evolution.
export function applyMonitorEvent(
  query: QueryClient,
  event: TaskEvent,
): "monitor-only" | "monitor" | "none" {
  if (event.data.monitorChanged) {
    if (event.taskId)
      void query.invalidateQueries({
        queryKey: ["task-monitor", event.taskId],
      });
    return "monitor-only";
  }
  if (monitorRefreshEvent(event)) {
    void query.invalidateQueries({
      queryKey: ["task-monitor", event.taskId],
    });
    return "monitor";
  }
  return "none";
}

// A newer elapsed fact can arrive from a detail response, the snapshot query or
// a replayed task event. Revision alone orders them; this map only remembers
// what the server already sent so an in-flight response cannot restore an older
// running anchor. It is not a timer or a persisted second ledger.
const observedElapsed = new Map<string, TaskElapsed>();
function mergeTaskElapsed(
  taskId: string,
  ...facts: (TaskElapsed | undefined)[]
): TaskElapsed | undefined {
  let newest: TaskElapsed | undefined;
  for (const fact of facts) {
    if (!fact || !Number.isSafeInteger(fact.revision)) continue;
    if (!newest || fact.revision > newest.revision) newest = fact;
  }
  const known = observedElapsed.get(taskId);
  if (newest && (!known || newest.revision > known.revision))
    observedElapsed.set(taskId, newest);
  return observedElapsed.get(taskId) ?? newest;
}
// The snapshot query and the open detail query each carry their own Task copy.
// Keep the newest elapsed fact across them without changing other snapshot data.
export function mergeSnapshotElapsed(
  previous: Snapshot | undefined,
  incoming: Snapshot,
): Snapshot {
  for (const task of previous?.tasks ?? [])
    mergeTaskElapsed(task.id, task.elapsed);
  let changed = false;
  const tasks = incoming.tasks.map((task) => {
    const elapsed = mergeTaskElapsed(task.id, task.elapsed);
    if (elapsed === task.elapsed) return task;
    changed = true;
    return { ...task, elapsed };
  });
  return replaceEqualDeep(previous, changed ? { ...incoming, tasks } : incoming);
}

// Merge server query responses with newer SSE facts, including responses that
// were already in flight when those facts arrived. This is one Query cache.
// Task events are the newest task facts available without a tag-specific
// version. Ignore foreign tasks and events that predate the response.
function newerTags(events: TaskEvent[], taskId: string, afterSeq: number) {
  let tags: string[] | undefined;
  for (const event of events) {
    if (event.seq <= afterSeq) continue;
    const patch = event.data.task as Partial<Task> | undefined;
    if (patch?.id !== taskId || !Array.isArray(patch.tags)) continue;
    tags = patch.tags;
  }
  return tags;
}
// Legacy task events omit deletedAt entirely; an explicit null is a restore
// fact and must win over earlier deletion state.
function newerDeletedAt(
  events: TaskEvent[],
  taskId: string,
  afterSeq: number,
): string | null | undefined {
  let deletedAt: string | null | undefined;
  for (const event of events) {
    if (event.seq <= afterSeq) continue;
    const patch = event.data.task as Partial<Task> | undefined;
    if (patch?.id !== taskId || !("deletedAt" in patch)) continue;
    deletedAt = patch.deletedAt ?? null;
  }
  return deletedAt;
}

export function mergeTaskView(
  previous: TaskView | undefined,
  incoming: TaskView,
): TaskView {
  if (!previous || previous.id !== incoming.id) {
    const elapsed = mergeTaskElapsed(incoming.id, incoming.elapsed);
    return elapsed === incoming.elapsed ? incoming : { ...incoming, elapsed };
  }
  const events = [
    ...new Map(
      [...previous.events, ...incoming.events].map((event) => [
        event.seq,
        event,
      ]),
    ).values(),
  ]
    .sort((a, b) => a.seq - b.seq)
    .slice(-500);
  const executions = new Map(
    incoming.executions.map((execution) => [execution.id, execution]),
  );
  for (const execution of previous.executions) {
    const row = executions.get(execution.id);
    if (!row || execution.updatedAt > row.updatedAt)
      executions.set(execution.id, execution);
  }
  const incomingSeq = incoming.events.at(-1)?.seq ?? 0,
    previousSeq = previous.events.at(-1)?.seq ?? 0;
  for (const event of events) {
    const execution = event.data.execution as Execution | undefined;
    if (execution?.taskId === incoming.id && event.seq > incomingSeq)
      executions.set(execution.id, execution);
  }
  const deletedAtFact = newerDeletedAt(events, incoming.id, incomingSeq),
    deletedAt =
      deletedAtFact !== undefined
        ? deletedAtFact
        : incomingSeq < previousSeq
          ? previous.deletedAt
          : incoming.deletedAt !== undefined
            ? incoming.deletedAt
            : previous.deletedAt;
  return {
    ...incoming,
    // Revisions order timing facts independently of the bounded event window.
    elapsed: mergeTaskElapsed(
      incoming.id,
      previous.elapsed,
      incoming.elapsed,
    ),
    // A legacy event or an older in-flight response may omit tags or carry the
    // value read before a newer tag event. Newer task events win; otherwise an
    // older response must not roll back the cache's known tag fact.
    tags:
      newerTags(events, incoming.id, incomingSeq) ??
      (incomingSeq < previousSeq
        ? (previous.tags ?? incoming.tags)
        : (incoming.tags ?? previous.tags)) ??
      [],
    deletedAt,
    events,
    executions: [...executions.values()].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    ),
  };
}

export function applyTaskEvent(query: QueryClient, event: TaskEvent) {
  if (!event.taskId) return;
  const eventTask = event.data.task as Partial<Task> | undefined;
  if (eventTask?.id === event.taskId)
    mergeTaskElapsed(event.taskId, eventTask.elapsed);
  query.setQueryData<TaskView>(["task", event.taskId], (current) => {
    if (!current) return undefined;
    const execution = event.data.execution as Execution | undefined;
    const executions =
      execution?.taskId === current.id
        ? [
            ...current.executions.filter((row) => row.id !== execution.id),
            execution,
          ].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        : current.executions;
    const patch = event.data.task as TaskView | undefined;
    const incoming = {
      ...current,
      ...(patch?.id === current.id ? patch : {}),
      executions,
      events: [event],
    };
    // Duplicate replay events must not roll a newer execution back.
    if (current.events.some((row) => row.seq === event.seq)) return current;
    return mergeTaskView(current, incoming);
  });
}
// Recycle membership changes the normal snapshot, trash list and evolution.
// Hidden task sessions leave selection without deleting their chat history.
export function applyRecycleEvent(query: QueryClient, event: TaskEvent) {
  if (!event.taskId) return;
  const patch = event.data.task as Partial<Task> | undefined;
  if (!patch || !Object.prototype.hasOwnProperty.call(patch, "deletedAt")) return;
  void query.invalidateQueries({ queryKey: ["trash"] });
  if (patch.deletedAt)
    query.setQueryData<Snapshot>(["snapshot"], (current) =>
      current
        ? {
            ...current,
            tasks: current.tasks.filter((task) => task.id !== event.taskId),
            sessions: current.sessions.filter(
              (session) => session.taskId !== event.taskId,
            ),
          }
        : current,
    );
}
// The final purge fact must not let a cached or in-flight detail resurrect the
// task. Its session records stay server-side but leave the snapshot selection.
export function applyPurgeEvent(query: QueryClient, event: TaskEvent) {
  if (!event.data.purged || !event.taskId) return;
  const id = event.taskId;
  void query.cancelQueries({ queryKey: ["task", id] });
  void query.cancelQueries({ queryKey: ["task-monitor", id] });
  query.removeQueries({ queryKey: ["task", id] });
  query.removeQueries({ queryKey: ["task-monitor", id] });
  query.setQueryData<Snapshot>(["snapshot"], (current) =>
    current
      ? {
          ...current,
          tasks: current.tasks.filter((task) => task.id !== id),
          sessions: current.sessions.filter((session) => session.taskId !== id),
        }
      : current,
  );
  // Remove the remembered fact after the snapshot update, whose structural
  // sharing still sees the purged task in the previous cache value.
  observedElapsed.delete(id);
  void query.invalidateQueries({ queryKey: ["trash"] });
}
export function cacheSession(query: QueryClient, session: ChatSession) {
  query.setQueryData<Snapshot>(["snapshot"], (current) =>
    current
      ? {
          ...current,
          sessions: current.sessions.some((row) => row.id === session.id)
            ? current.sessions
            : [...current.sessions, session],
        }
      : current,
  );
}
export function useEvents(after: number | undefined, runtimeId: string) {
  const query = useQueryClient();
  useEffect(() => {
    if (after === undefined) return;
    setAlertCursor(after, runtimeId);
    const events = new EventSource(projectApiPath(`/api/events?after=${after}&runtimeId=${encodeURIComponent(runtimeId)}`));
    let closed = false;
    let openGeneration = 0;
    const setElapsedConnected = (connected: boolean) => {
      if (!closed) setTaskElapsedConnected(connected);
    };
    events.addEventListener("active-workers", (message) => {
      useUI.getState().set({ activeWorkers: JSON.parse(message.data) as ActiveWorkersEvent });
    });
    events.addEventListener("worker-output", (message) => {
      receiveEvolutionWorkerOutput(JSON.parse(message.data) as EvolutionWorkerOutput);
    });
    events.onerror = () => {
      openGeneration++;
      refreshProjectStatus();
      setEvolutionConnected(false);
      setElapsedConnected(false);
      const state = useUI.getState();
      const streams = { ...state.streams };
      for (const activity of Object.values(state.replyActivities)) {
        if (activity.segment) delete streams[activity.segment.id];
      }
      state.set({ activeWorkers: null, replyActivities: {}, pendingReplyMessages: {}, streams });
    };
    events.addEventListener("change", (message) => {
      const event = JSON.parse(message.data) as TaskEvent;
      if (applyMonitorEvent(query, event) === "monitor-only") return;
      applyPurgeEvent(query, event);
      applyRecycleEvent(query, event);
      applyTaskEvent(query, event);
      refreshEvolution(query, event);
      if (event.data.mainSettings)
        void query.invalidateQueries({ queryKey: ["main-settings"] });
      if (event.data.modelSettings) {
        void query.invalidateQueries({ queryKey: ["model-settings"] });
        void query.invalidateQueries({ queryKey: ["tasklead-settings"] });
      }
      if (event.data.taskLeadSettings)
        void query.invalidateQueries({ queryKey: ["tasklead-settings"] });
      if (event.data.agentResources)
        void query.invalidateQueries({ queryKey: ["agent-resources"] });
      const chatMessage = event.data.message as Message | undefined;
      const incremental =
        event.data.phase === "update" ||
        event.data.phase === "start" ||
        event.data.phase === "settled";
      if (!incremental && event.kind !== "tool" && event.kind !== "error") {
        void query.invalidateQueries({ queryKey: ["snapshot"] });
        void query.invalidateQueries({ queryKey: ["message-center"] });
      }
      if (event.sessionId && event.data.previewUpdated)
        void query.invalidateQueries({ queryKey: ["messages", event.sessionId] });
      handleAlertEvent(
        event,
        query.getQueryData<Snapshot>(["snapshot"])?.sessions ?? [],
        query.getQueryData<Snapshot>(["snapshot"])?.project,
      );
      if (event.sessionId && chatMessage && !event.data.logOnly) {
        cacheAcceptedMessage(query, chatMessage);
        void query.invalidateQueries({
          queryKey: ["messages", event.sessionId],
        });
      }
      if (
        event.taskId &&
        !incremental &&
        !event.data.execution &&
        !event.data.logOnly
      )
        void query.invalidateQueries({ queryKey: ["task", event.taskId] });
    });
    events.addEventListener("reply_activity", (message) => {
      const activity = JSON.parse(message.data) as ReplyActivity;
      if (activity.message) {
        const finalMessage = activity.message;
        query.setQueryData<Message[]>(["messages", activity.sessionId], (current) =>
          current?.some((item) => item.id === finalMessage.id)
            ? current.map((item) => item.id === finalMessage.id ? finalMessage : item)
            : [...(current ?? []), finalMessage],
        );
        if (activity.status !== "running") void query.invalidateQueries({ queryKey: ["messages", activity.sessionId] });
      }
      const state = useUI.getState();
      const previous = state.replyActivities[activity.sessionId];
      if (previous && previous.id !== activity.id && activity.status !== "running") return;
      if (previous?.segment && previous.segment.id !== activity.segment?.id) state.clearStream(previous.segment.id);
      if (activity.message || activity.status !== "running") state.clearStream(activity.segment?.id ?? activity.sessionId);
      state.set({
        replyActivities: { ...state.replyActivities, [activity.sessionId]: activity },
        ...(activity.message && activity.status === "running"
          ? { pendingReplyMessages: { ...state.pendingReplyMessages, [activity.sessionId]: activity.message } }
          : activity.status !== "running" || previous?.id !== activity.id || previous?.segment?.id !== activity.segment?.id
            ? { pendingReplyMessages: { ...state.pendingReplyMessages, [activity.sessionId]: undefined } } : {}),
      });
    });
    events.addEventListener("delta", (message) => {
      const event = JSON.parse(message.data) as TextDelta;
      const state = useUI.getState();
      if (event.segment) {
        const active = state.replyActivities[event.sessionId];
        if (active?.status !== "running" || active.segment?.id !== event.segment.id || state.pendingReplyMessages[event.sessionId]?.id === event.segment.id) return;
      }
      state.delta(event.segment?.id ?? event.sessionId, event.text, event.snapshot);
    });
    events.onopen = () => {
      setEvolutionConnected(true);
      // A reconnect stays frozen until the reads that carry the server's elapsed
      // facts settle. Replayed events still merge by revision in the meantime, so
      // an older running fact cannot win over a newer stop or resume.
      const generation = ++openGeneration;
      const resume = () => {
        if (generation === openGeneration) setElapsedConnected(true);
      };
      const timingReads = Promise.all([
        query.invalidateQueries({ queryKey: ["snapshot"] }),
        query.invalidateQueries({ queryKey: ["task"], refetchType: "active" }),
      ]);
      void timingReads.then(resume, resume);
      void query.invalidateQueries({ queryKey: ["messages"], refetchType: "active" });
      void query.invalidateQueries({ queryKey: ["evolution"] });
      void query.invalidateQueries({ queryKey: ["message-center"] });
      void query.invalidateQueries({ queryKey: ["main-settings"] });
      void query.invalidateQueries({ queryKey: ["tasklead-settings"] });
    };
    return () => {
      closed = true;
      openGeneration++;
      events.close();
      setEvolutionConnected(false);
      setTaskElapsedConnected(false);
      useUI.getState().set({ activeWorkers: null });
    };
  }, [after === undefined, query, runtimeId]);
}
