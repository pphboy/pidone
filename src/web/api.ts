import { useEffect } from "react";
import { refreshTeamEvent } from "./task-team-query";
import {
  useQuery,
  useQueryClient,
  queryOptions,
  replaceEqualDeep,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  ActiveWorkersEvent,
  ChatSession,
  Execution,
  Message,
  MessageCenterPage,
  MainSettings,
  Snapshot,
  SessionDeletionResult,
  Task,
  TaskElapsed,
  TaskEvent,
  TaskMonitorView,
  TaskView,
  Check,
  TextDelta,
  ReplyActivity,
  EvolutionView,
} from "../shared/contracts";
import type { DeliveryList, DeliveryOperationAccepted, DeliveryRequestInput } from "../shared/delivery";
import { clearDeletedSession, useUI } from "./state";
import { mergeChatHistory } from "./chat-history";
import { createChatDisplay } from "./chat-stream";
import { projectApiPath, refreshProjectStatus } from "./project-context";
import { handleAlertEvent, setAlertCursor } from "./alert-runtime";
import { receiveEvolutionWorkerOutput, setEvolutionConnected, type EvolutionWorkerOutput } from "./evolution-activity";
import { setTaskElapsedConnected } from "./task-elapsed";
import { captureReadEvent, readWithEventChanges, scheduleEventRead, taskDetailKey } from "./task-detail-query";
import type { ModelSettings } from "../shared/model-settings";
import type { MainSkillActionCard, SkillActionDecision } from "../shared/main-skill-actions";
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
export const mainSkillActionsKey = (id?: string) => id ? ["main-skill-actions", id] as const : ["main-skill-actions"] as const;
const mainSkillActionsPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}/skill-actions`;
export function useMainSkillActions(id: string | null) {
  return useQuery({
    queryKey: mainSkillActionsKey(id ?? undefined),
    queryFn: ({ signal }) => api<MainSkillActionCard[]>(mainSkillActionsPath(id!), undefined, { signal }),
    enabled: !!id,
    retry: false,
  });
}
export const submitMainSkillDecision = (sessionId: string, cardId: string, decision: SkillActionDecision) =>
  api<unknown>(`${mainSkillActionsPath(sessionId)}/${encodeURIComponent(cardId)}/decision`, decision);
export const taskDeliveriesKey = (taskId?: string) => taskId ? ["task-deliveries", taskId] as const : ["task-deliveries"] as const;
const taskDeliveriesPath = (taskId: string) => `/api/tasks/${encodeURIComponent(taskId)}/deliveries`;
export const readTaskDeliveries = (taskId: string, signal?: AbortSignal) =>
  api<DeliveryList>(taskDeliveriesPath(taskId), undefined, { signal });
export const requestVersionedReview = (taskId: string, revision: number, input: DeliveryRequestInput) =>
  api<DeliveryOperationAccepted>(`${taskDeliveriesPath(taskId)}/${revision}/request`, input);

const snapshotKey = ["snapshot"] as const;

export function snapshotQueryOptions(query: QueryClient) {
  return queryOptions({
    queryKey: snapshotKey,
    queryFn: ({ signal }) => {
      const taskChanges = new Map<string, TaskEvent[]>();
      return readWithEventChanges(query, snapshotKey, signal, async () => {
        const incoming = await readSnapshot(query, signal);
        return mergeSnapshotTaskEvents(incoming, taskChanges);
      }, incoming => incoming.lastSeq, event => {
        if (!event.taskId) return;
        const changes = taskChanges.get(event.taskId) ?? [];
        changes.push(event);
        taskChanges.set(event.taskId, changes);
      });
    },
    staleTime: 1000,
    structuralSharing: (previous, incoming) =>
      mergeSnapshotElapsed(previous as Snapshot | undefined, incoming as Snapshot, query),
  });
}

export function useSnapshot() {
  return useQuery(snapshotQueryOptions(useQueryClient()));
}

async function readSnapshot(query: QueryClient, signal: AbortSignal) {
  const atRequest = query.getQueryData<Snapshot>(snapshotKey);
  const incoming = await api<Snapshot>("/api/snapshot", undefined, { signal });
  signal.throwIfAborted();
  const before = query.getQueryData<Snapshot>(snapshotKey);
  const remaining = new Set(incoming.sessions.map(row => row.id));
  // Reconnect may have missed the event entirely. Only an authoritative,
  // non-older snapshot can establish that a previously known Main is gone.
  if (atRequest && before && incoming.lastSeq >= before.lastSeq) {
    const previous = new Set(before.sessions.map(row => row.id));
    for (const row of atRequest.sessions) {
      if (row.target === "main" && previous.has(row.id) && !remaining.has(row.id)) {
        const next = nearestMain(before, row.id, id => remaining.has(id) && !isDeletedSession(query, id));
        recordSessionDeletion(query, row.id, next ?? availableMain(query, undefined, incoming));
      }
    }
    const selected = useUI.getState().sessionId;
    // A confirmed replacement can be newer than our cached list. If it
    // also disappeared before this authoritative read, use a survivor.
    if (selected && !previous.has(selected) && !remaining.has(selected) &&
        [...(deletedSessions.get(query)?.values() ?? [])].includes(selected)) {
      recordSessionDeletion(query, selected, availableMain(query, undefined, incoming));
    }
  }
  // A create response can append a fresh session while this read is in
  // flight. A response based on the older list must not hide that row.
  const requested = new Set(atRequest?.sessions.map(row => row.id));
  const appended = before?.sessions.filter(row => row.target === "main" && !remaining.has(row.id) && !requested.has(row.id)) ?? [];
  return filterDeletedSessions(query, appended.length ? { ...incoming, sessions: [...incoming.sessions, ...appended] } : incoming);
}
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
  if (isDeletedSession(query, message.sessionId)) return;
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
  queryKey: ["model-settings"], queryFn: ({ signal }) => api<ModelSettings>("/api/model-settings", undefined, { signal }),
  staleTime: 1000, refetchOnWindowFocus: true,
});
export const globalModelSettingsKey = ["global-model-settings"] as const;
export const useGlobalModelSettings = () => useQuery({
  queryKey: globalModelSettingsKey,
  queryFn: ({ signal }) => serviceApi<ModelSettings>("/api/model-settings", undefined, { signal }),
  retry: false,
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
export const taskQueryOptions = (id: string | null) => queryOptions({
  queryKey: taskDetailKey(id),
  enabled: !!id,
  structuralSharing: (before, after) => shareTaskView(before as TaskView | undefined, after as TaskView),
  queryFn: ({ client, queryKey, signal }) => {
    const events: TaskEvent[] = [];
    const facts: TaskEvent[] = [];
    return readWithEventChanges(client, queryKey, signal, async () => {
      const incoming = await api<TaskView>(`/api/tasks/${encodeURIComponent(id!)}`, undefined, { signal });
      signal.throwIfAborted();
      if (incoming.id !== id) throw new Error("Unexpected task detail identity");
      const previous = client.getQueryData<TaskView>(queryKey);
      return mergeTaskView(previous, incoming, events, facts, client);
    }, incoming => incoming.checklistSeq, event => {
      // Initial reads have no cached view to append to yet. The observed event
      // window is bounded just like the cached log. Keep authoritative patches
      // through the request even when many log chunks push them out of it.
      if (events.length === 500) events.shift();
      events.push(event);
      if (taskPatch(event) || executionFact(event) || checkFact(event)) facts.push(event);
    });
  },
});
export const useTask = (id: string | null) => useQuery(taskQueryOptions(id));
export async function readTaskForNavigation(client: QueryClient, id: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const options = taskQueryOptions(id);
  const cancel = () => {
    const task = client.getQueryCache().find(options);
    // Navigation owns an otherwise unobserved read. Never abort a shared
    // request that a card or open detail still needs.
    if (task && !task.isActive()) void client.cancelQueries({ queryKey: options.queryKey, exact: true });
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await client.fetchQuery(options);
  } finally {
    signal.removeEventListener("abort", cancel);
    signal.throwIfAborted();
  }
}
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
  if (event.kind === "task" && event.data.executionStrategy) return true;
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

// Detail and snapshot share existing elapsed facts by revision within a project
// Runtime. A new project client never inherits another client's running anchor.
const observedElapsed = new WeakMap<QueryClient, Map<string, TaskElapsed>>();
function newestElapsed(...facts: (TaskElapsed | undefined)[]) {
  let newest: TaskElapsed | undefined;
  for (const fact of facts) {
    if (!fact || !Number.isSafeInteger(fact.revision)) continue;
    if (!newest || fact.revision > newest.revision) newest = fact;
  }
  return newest;
}
function retainElapsed(client: QueryClient | undefined, taskId: string, ...facts: (TaskElapsed | undefined)[]) {
  if (!client) return newestElapsed(...facts);
  let tasks = observedElapsed.get(client);
  if (!tasks) observedElapsed.set(client, tasks = new Map());
  const newest = newestElapsed(tasks.get(taskId), ...facts);
  if (newest) tasks.set(taskId, newest);
  return newest;
}
// The snapshot query and the open detail query each carry their own Task copy.
// Keep the newest elapsed fact across them without changing other snapshot data.
export function mergeSnapshotElapsed(
  previous: Snapshot | undefined,
  incoming: Snapshot,
  client?: QueryClient,
): Snapshot {
  const previousElapsed = new Map(previous?.tasks.map(task => [task.id, task.elapsed]));
  // Preserve a newer server snapshot (including resolved review actions) when
  // an earlier request arrives late. Elapsed facts still have their own revision.
  const snapshot = previous && previous.lastSeq > incoming.lastSeq ? previous : incoming;
  const incomingElapsed = snapshot === previous ? new Map(incoming.tasks.map(task => [task.id, task.elapsed])) : undefined;
  let changed = false;
  const tasks = snapshot.tasks.map((task) => {
    const elapsed = retainElapsed(client, task.id, previousElapsed.get(task.id), incomingElapsed?.get(task.id), task.elapsed);
    if (elapsed === task.elapsed) return task;
    changed = true;
    return { ...task, elapsed };
  });
  return replaceEqualDeep(previous, changed ? { ...snapshot, tasks } : snapshot);
}

function taskPatch(event: TaskEvent) {
  const patch = event.data.task as Partial<TaskView> | undefined;
  return patch?.id === event.taskId ? patch : undefined;
}
function executionFact(event: TaskEvent) {
  const execution = event.data.execution as Execution | undefined;
  return execution?.id && execution.taskId === event.taskId ? execution : undefined;
}
function checkFact(event: TaskEvent) {
  const check = event.data.check as Check | undefined;
  return check?.id && check.taskId === event.taskId ? check : undefined;
}
function mergeEvents(id: string, ...windows: TaskEvent[][]) {
  const bySeq = new Map<number, TaskEvent>();
  for (const events of windows)
    for (const event of events) if (event.taskId === id) bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}
function shareTaskView(previous: TaskView | undefined, incoming: TaskView): TaskView {
  if (!previous || previous.id !== incoming.id || previous === incoming) return incoming;
  const { events: oldEvents, ...oldFields } = previous;
  const { events: newEvents, ...newFields } = incoming;
  const fields = replaceEqualDeep(oldFields, newFields);
  let events = oldEvents;
  if (oldEvents !== newEvents) {
    // Both windows are ordered by seq. A bounded append shifts most rows left;
    // comparing by position would deep-compare hundreds of mismatched events.
    // Still compare the same seq when a server read supplied a new payload.
    let oldIndex = 0;
    let unchanged = oldEvents.length === newEvents.length;
    const shared = newEvents.map((event, index) => {
      while (oldIndex < oldEvents.length && oldEvents[oldIndex]!.seq < event.seq) oldIndex++;
      const old = oldEvents[oldIndex];
      const row = old?.seq === event.seq ? replaceEqualDeep(old, event) : event;
      if (row !== oldEvents[index]) unchanged = false;
      return row;
    });
    if (!unchanged) events = shared;
  }
  return fields === oldFields && events === oldEvents ? previous : { ...fields, events };
}
function mergeSnapshotTaskEvents(incoming: Snapshot, changes: Map<string, TaskEvent[]>): Snapshot {
  if (!changes.size) return incoming;
  const removed = new Set<string>();
  const tasks = incoming.tasks.flatMap(task => {
    const events = changes.get(task.id);
    if (!events) return [task];
    let next = task;
    for (const event of mergeEvents(task.id, events)) {
      if (event.seq <= incoming.lastSeq) continue;
      if (event.data.purged) { removed.add(task.id); return []; }
      const patch = taskPatch(event);
      if (patch) next = withTaskPatch(next, patch);
    }
    if (!next.deletedAt) return [next];
    removed.add(task.id);
    return [];
  });
  return { ...incoming, tasks, sessions: removed.size ? incoming.sessions.filter(row => !row.taskId || !removed.has(row.taskId)) : incoming.sessions };
}

function withTaskPatch<T extends Task>(task: T, patch: Partial<TaskView>): T {
  // Task patches do not determine checklist freshness or replace collections.
  const { events: _events, todos: _todos, checklistSeq: _seq, checks: _checks, executions: _executions, ...fields } = patch;
  return { ...task, ...fields, elapsed: newestElapsed(task.elapsed, patch.elapsed) };
}
function newerExecution(previous: Execution | undefined, incoming: Execution) {
  // A TaskLead may run again under the same ID. Compare update time and use
  // event order for ties instead of treating terminal as permanently terminal.
  return previous && previous.updatedAt > incoming.updatedAt ? previous : incoming;
}
function executionOrder(a: Execution, b: Execution) { return a.createdAt.localeCompare(b.createdAt); }

export function mergeTaskView(
  previous: TaskView | undefined,
  incoming: TaskView,
  observed: TaskEvent[] = [],
  facts: TaskEvent[] = [],
  client?: QueryClient,
): TaskView {
  if (previous?.id !== incoming.id) previous = undefined;
  const elapsed = retainElapsed(client, incoming.id, previous?.elapsed, incoming.elapsed);
  if (!previous && !observed.length && !facts.length)
    return elapsed === incoming.elapsed ? incoming : { ...incoming, elapsed };
  const oldEvents = previous?.events ?? [];
  const incomingSeq = incoming.events.at(-1)?.seq ?? 0;
  const older = incomingSeq < (oldEvents.at(-1)?.seq ?? 0);
  const window = mergeEvents(incoming.id, oldEvents, incoming.events, observed).slice(-500);
  const executions = new Map(previous?.executions.map(row => [row.id, row]));
  for (const row of incoming.executions) {
    if (row.taskId !== incoming.id) continue;
    const prior = executions.get(row.id);
    if (!prior || row.updatedAt > prior.updatedAt || (!older && row.updatedAt === prior.updatedAt))
      executions.set(row.id, row);
  }
  // Checks are append-only until purge. An unseen check in the late response
  // is still useful, but must not remove an already observed result.
  const checks = new Map(previous?.checks.map(row => [row.id, row]));
  for (const row of incoming.checks) if (row.taskId === incoming.id) checks.set(row.id, row);
  const base = older && previous!.updatedAt >= incoming.updatedAt ? previous! : incoming;
  let task: TaskView = {
    ...base,
    tags: (older ? previous?.tags : incoming.tags) ?? incoming.tags ?? previous?.tags ?? [],
    deletedAt: older && previous?.deletedAt !== undefined
      ? previous.deletedAt : incoming.deletedAt !== undefined ? incoming.deletedAt : previous?.deletedAt ?? null,
    elapsed,
  };
  // Task, members and checks are read synchronously at the end of Runtime.view.
  // Only the async checklist has its own, earlier watermark.
  const checklist = previous && (previous.checklistSeq ?? 0) > (incoming.checklistSeq ?? 0) ? previous : incoming;
  task = { ...task, todos: checklist.todos, checklistSeq: checklist.checklistSeq, artifacts: checklist.artifacts };
  for (const event of mergeEvents(incoming.id, oldEvents, observed, facts)) {
    if (event.seq <= incomingSeq) continue;
    const patch = taskPatch(event);
    if (patch) task = withTaskPatch(task, patch);
    const execution = executionFact(event);
    if (execution) executions.set(execution.id, newerExecution(executions.get(execution.id), execution));
    const check = checkFact(event);
    if (check) checks.set(check.id, check);
  }
  return { ...task, events: window, executions: [...executions.values()].sort(executionOrder), checks: [...checks.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) };
}

export function applyTaskEvent(query: QueryClient, event: TaskEvent) {
  if (!event.taskId) return;
  const id = event.taskId, key = taskDetailKey(id);
  const patch = taskPatch(event);
  const elapsed = patch ? retainElapsed(query, id, patch.elapsed) : undefined;
  const current = query.getQueryData<TaskView>(key);
  if (current?.events.some(row => row.seq === event.seq)) return false;
  captureReadEvent(query, key, event);
  if (!current || current.id !== id) return;
  const inOrder = event.seq > (current.events.at(-1)?.seq ?? 0);
  // Replayed history may fill a log gap but cannot change a known task/member.
  const events = (inOrder ? [...current.events, event] : mergeEvents(id, current.events, [event])).slice(-500);
  if (!inOrder && !events.includes(event)) return false;
  let next = inOrder && patch ? withTaskPatch(current, patch) : current;
  const execution = inOrder && executionFact(event);
  if (execution) {
    const row = current.executions.find(row => row.id === execution.id);
    if (newerExecution(row, execution) === execution)
      next = { ...next, executions: [...current.executions.filter(row => row.id !== execution.id), execution].sort(executionOrder) };
  }
  const check = checkFact(event);
  if (check && !current.checks.some(row => row.id === check.id)) next = { ...next, checks: [...current.checks, check] };
  query.setQueryData<TaskView>(key, { ...next, events, elapsed: newestElapsed(next.elapsed, elapsed) });
}
// Recycle membership changes the normal snapshot, trash list and evolution.
// Hidden task sessions leave selection without deleting their chat history.
export function applyRecycleEvent(query: QueryClient, event: TaskEvent) {
  const patch = taskPatch(event);
  if (!patch || !("deletedAt" in patch)) return;
  const current = query.getQueryData<Snapshot>(snapshotKey);
  // Store emits full Task facts; ordinary patches also carry deletedAt:null.
  // Only actual membership changes (not every progress patch) affect trash.
  const visible = current?.tasks.some(row => row.id === event.taskId);
  if (current && visible === !patch.deletedAt) return;
  void query.invalidateQueries({ queryKey: ["trash"] });
  if (patch.deletedAt) applySnapshotTaskEvent(query, event);
  return !!patch.deletedAt;
}
function applySnapshotTaskEvent(query: QueryClient, event: TaskEvent) {
  if (!event.taskId) return;
  const current = query.getQueryData<Snapshot>(snapshotKey);
  if (!current || event.seq <= current.lastSeq || !current.tasks.some(row => row.id === event.taskId)) return;
  query.setQueryData(snapshotKey, mergeSnapshotTaskEvents(current, new Map([[event.taskId, [event]]])));
}
// The final purge fact must not let a cached or in-flight detail resurrect the
// task. Its session records stay server-side but leave the snapshot selection.
export function applyPurgeEvent(query: QueryClient, event: TaskEvent) {
  if (!event.data.purged || !event.taskId) return;
  const id = event.taskId;
  void query.cancelQueries({ queryKey: taskDetailKey(id) });
  void query.cancelQueries({ queryKey: ["task-monitor", id] });
  query.removeQueries({ queryKey: taskDetailKey(id) });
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
  observedElapsed.get(query)?.delete(id);
  void query.invalidateQueries({ queryKey: ["trash"] });
}
// Session IDs are never reused. Remember deletion facts for this project client
// so late reads, replayed events and superseded writes cannot restore them.
const deletedSessions = new WeakMap<QueryClient, Map<string, string | null>>();
export const isDeletedSession = (query: QueryClient, id: string) => deletedSessions.get(query)?.has(id) ?? false;
const filterDeletedSessions = (query: QueryClient, snapshot: Snapshot): Snapshot => ({
  ...snapshot,
  sessions: snapshot.sessions.filter(row => !isDeletedSession(query, row.id)),
  busySessionIds: snapshot.busySessionIds.filter(id => !isDeletedSession(query, id)),
});
function nearestMain(snapshot: Snapshot | undefined, id: string, available: (id: string) => boolean) {
  const order = snapshot?.sessions.filter(row => row.target === "main")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) ?? [];
  const position = order.findIndex(row => row.id === id);
  if (position < 0) return undefined;
  return [...order.slice(position + 1), ...order.slice(0, position).reverse()].find(row => available(row.id))?.id;
}
export function availableMain(query: QueryClient, preferred?: string | null, snapshot = query.getQueryData<Snapshot>(["snapshot"])) {
  const main = snapshot?.sessions.filter(row => row.target === "main" && !isDeletedSession(query, row.id)) ?? [];
  return main.find(row => row.id === preferred)?.id ?? main[0]?.id ?? null;
}
export function filterDeletedMessageCenterPage(query: QueryClient, page: MessageCenterPage): MessageCenterPage {
  return {
    ...page,
    pending: page.pending.filter(item => !isDeletedSession(query, item.sessionId)),
    history: page.history.filter(item => !isDeletedSession(query, item.sessionId)),
  };
}
function recordSessionDeletion(query: QueryClient, id: string, next: string | null) {
  let known = deletedSessions.get(query);
  if (!known) deletedSessions.set(query, known = new Map());
  if (known.has(id)) return;
  known.set(id, next);
  clearDeletedSession(id, next);
  const sessionQuery = { predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
    queryKey[1] === id && ["messages", "visual-preview", "memory-proposals", "main-skill-actions"].includes(String(queryKey[0])) };
  void query.cancelQueries(sessionQuery);
  query.removeQueries(sessionQuery);
  void query.cancelQueries({ queryKey: ["message-center"] });
  query.setQueryData<InfiniteData<MessageCenterPage>>(["message-center"], current => current && ({
    ...current, pages: current.pages.map(page => filterDeletedMessageCenterPage(query, page)),
  }));
  void query.invalidateQueries({ queryKey: ["message-center"] });
}
export function applySessionDeletion(query: QueryClient, { deletedSessionId: id, nextMainSessionId }: SessionDeletionResult) {
  if (isDeletedSession(query, id)) return;
  const before = query.getQueryData<Snapshot>(["snapshot"]);
  let next: string | null = nextMainSessionId;
  const known = deletedSessions.get(query);
  while (next && known?.has(next)) next = known.get(next) ?? null;
  // The server's next Main may have been created by another client since our
  // last snapshot. Do not replace a valid server choice with a stale neighbor.
  if (!next || next === id) {
    next = nearestMain(before, id, candidate => !isDeletedSession(query, candidate))
      ?? before?.sessions.find(row => row.target === "main" && row.id !== id && !isDeletedSession(query, row.id))?.id ?? null;
  }
  // Cancel first: Query cancellation can restore the pre-fetch cache value.
  void query.cancelQueries({ queryKey: ["snapshot"] });
  recordSessionDeletion(query, id, next);
  query.setQueryData<Snapshot>(["snapshot"], current => current && filterDeletedSessions(query, current));
  void query.invalidateQueries({ queryKey: ["snapshot"] });
}
export function cacheSession(query: QueryClient, session: ChatSession) {
  if (isDeletedSession(query, session.id)) return;
  // Do not let a read that began before this create response erase the row.
  if (session.target === "main") void query.cancelQueries({ queryKey: ["snapshot"] });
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
// Reads for the affected task only; invalidate list and all cached versions.
// Cancel an in-flight older read, including the first load with no cached data.
export async function refreshTaskDeliveries(query: QueryClient, taskId?: string) {
  const queryKey = taskDeliveriesKey(taskId);
  const cancelled = query.cancelQueries({ queryKey });
  // Mark stale before yielding, so a still-rendered composer cannot act in
  // the interval between a change event and its refetch.
  void query.invalidateQueries({ queryKey, refetchType: "none" });
  await cancelled;
  await query.invalidateQueries({ queryKey });
}

export function deliveryRefreshTaskId(event: TaskEvent, sessions?: ChatSession[]) {
  if (event.data.monitorChanged || event.data.teamChanged || event.data.logOnly) return;
  if (event.taskId) {
    const task = event.data.task as Partial<Task> | undefined;
    const versionChanged = task?.id === event.taskId && ("deliverySummary" in task || "deletedAt" in task || "goalRevision" in task);
    if (versionChanged || event.data.preview || event.data.previewUpdated || event.data.deliveryRevision || event.data.purged || event.kind === "test" || event.kind === "delivery")
      return event.taskId;
  }
  // A system notification from an existing TaskLead session can mark the
  // completion/cancellation of a conversation even without a Task patch.
  if (event.kind === "system" && event.sessionId)
    return sessions?.find(row => row.id === event.sessionId && row.target === "task")?.taskId ?? undefined;
}

// Keep hidden telemetry on the narrow team/monitor path, never TaskView.
export function applyTeamNotification(query: QueryClient, event: TaskEvent): boolean {
  refreshTeamEvent(query, event);
  return applyMonitorEvent(query, event) === "monitor-only" || !!(event.data.hideFromLog && event.data.teamChanged);
}
const chatDisplays = new WeakMap<QueryClient, ReturnType<typeof createChatDisplay>>();
export function clearStoppedChat(query: QueryClient, sessionId: string) {
  // The HTTP acceptance is not a terminal reply fact. Preserve segmented
  // text until the server settles it; keep the old no-segment stop behavior.
  chatDisplays.get(query)?.stopLegacy(sessionId);
}

function incrementalEvent(event: TaskEvent) {
  return event.data.phase === "update" || event.data.phase === "start" || event.data.phase === "settled";
}
function changesSnapshot(event: TaskEvent) {
  if (incrementalEvent(event) || event.data.logOnly) return false;
  const execution = executionFact(event);
  return !!(taskPatch(event) || event.data.purged || event.kind === "delivery" ||
    (execution && execution.role !== "worker") ||
    (event.sessionId && ((event.kind === "system" && !event.data.phase) || event.data.message || event.data.previewUpdated)));
}
function needsTaskRead(event: TaskEvent) {
  if (!event.taskId || incrementalEvent(event) || event.data.logOnly || event.data.purged) return false;
  const execution = executionFact(event);
  const patch = taskPatch(event);
  const timingOnly = patch?.elapsed && Object.keys(patch).every(key => key === "id" || key === "elapsed");
  // Activity boundaries can have changed files even on a failed tool call.
  // Member facts and pure logging need no read, but completion can change the
  // plan, and work item settlement can change execution data not in its event.
  return event.data.phase === "end" || event.kind === "test" || event.kind === "delivery" ||
    !!((patch && !timingOnly) || event.data.executionStrategy || event.data.workItemStatus || event.data.preview || event.data.previewUpdated ||
      (execution && execution.status !== "running"));
}

/** Public change path shared by the SSE listener and cache regression tests. */
export function applyTaskChange(query: QueryClient, event: TaskEvent) {
  if (applyTeamNotification(query, event)) return false;
  applyPurgeEvent(query, event);
  const patch = taskPatch(event);
  const refreshSnapshot = changesSnapshot(event);
  if (patch || refreshSnapshot) {
    const snapshot = query.getQueryData<Snapshot>(snapshotKey);
    if (!snapshot || event.seq > snapshot.lastSeq) {
      if (patch || event.data.purged) captureReadEvent(query, snapshotKey, event);
      const recycled = patch && applyRecycleEvent(query, event);
      if (!recycled && !event.data.purged && patch) applySnapshotTaskEvent(query, event);
      if (refreshSnapshot) scheduleEventRead(query, snapshotKey, event.seq);
    }
  }
  if (!event.data.purged) {
    const duplicate = applyTaskEvent(query, event) === false;
    if (!duplicate && needsTaskRead(event)) scheduleEventRead(query, taskDetailKey(event.taskId), event.seq);
  }
  return true;
}

async function refreshAfterReconnect(query: QueryClient, queryKey: readonly unknown[], reconnecting: boolean) {
  // A request from the previous connection is not the reconnect calibration,
  // even if no data was cached yet. On initial open, share the first load.
  if (reconnecting) await query.cancelQueries({ queryKey });
  return query.invalidateQueries({ queryKey, refetchType: "active" }, { cancelRefetch: false });
}

export function useEvents(after: number | undefined, runtimeId: string) {
  const query = useQueryClient();
  useEffect(() => {
    if (after !== undefined) return connectProjectEvents(query, after, runtimeId);
  }, [after === undefined, query, runtimeId]);
}

export function connectProjectEvents(query: QueryClient, after: number, runtimeId: string) {
    setAlertCursor(after, runtimeId);
    const events = new EventSource(projectApiPath(`/api/events?after=${after}&runtimeId=${encodeURIComponent(runtimeId)}`));
    let closed = false;
    let openGeneration = 0;
    const chatDisplay = createChatDisplay(id => isDeletedSession(query, id));
    chatDisplays.set(query, chatDisplay);
    const setConnected = (connected: boolean) => {
      if (!closed) useUI.getState().set({ eventsConnected: connected });
    };
    events.addEventListener("active-workers", (message) => {
      if (closed) return;
      useUI.getState().set({ activeWorkers: JSON.parse(message.data) as ActiveWorkersEvent });
    });
    events.addEventListener("worker-output", (message) => {
      receiveEvolutionWorkerOutput(JSON.parse(message.data) as EvolutionWorkerOutput);
    });
    events.onerror = () => {
      if (closed) return;
      openGeneration++;
      refreshProjectStatus();
      setEvolutionConnected(false);
      setTaskElapsedConnected(false);
      setConnected(false);
      chatDisplay.disconnect();
    };
    let lastChange = after;
    events.addEventListener("change", (message) => {
      if (closed) return;
      const event = JSON.parse(message.data) as TaskEvent;
      // The server replays from the original connection cursor on reconnect.
      // Deduplicate the native transport before side effects, not local replay.
      const seq = Number(message.lastEventId);
      if (Number.isSafeInteger(seq) && seq > 0) {
        if (seq <= lastChange) return;
        lastChange = seq;
      }
      const deletion = event.data.sessionDeleted as SessionDeletionResult | undefined;
      if (deletion) { chatDisplay.remove(deletion.deletedSessionId); applySessionDeletion(query, deletion); return; }
      if (event.sessionId && isDeletedSession(query, event.sessionId)) return;
      if (!applyTaskChange(query, event)) return;
      const reviewTask = deliveryRefreshTaskId(event, query.getQueryData<Snapshot>(["snapshot"])?.sessions);
      if (reviewTask) void refreshTaskDeliveries(query, reviewTask);
      refreshEvolution(query, event);
      if (event.data.mainSettings)
        void query.invalidateQueries({ queryKey: ["main-settings"] });
      if (event.data.modelSettings) {
        void query.invalidateQueries({ queryKey: ["model-settings"] });
        void query.invalidateQueries({ queryKey: ["tasklead-settings"] });
      }
      if (event.data.taskLeadSettings)
        void query.invalidateQueries({ queryKey: ["tasklead-settings"] });
      if (event.data.agentResources) {
        void query.invalidateQueries({ queryKey: ["agent-resources"] });
        void query.invalidateQueries({ queryKey: ["global-skills"] });
      }
      if (event.sessionId && event.data.mainSkillActions)
        void query.invalidateQueries({ queryKey: mainSkillActionsKey(event.sessionId) });
      const chatMessage = event.data.message as Message | undefined;
      if (!event.data.logOnly && (chatMessage || event.kind === "delivery" || (event.kind === "system" && event.sessionId)))
        void query.invalidateQueries({ queryKey: ["message-center"] });
      if (event.sessionId && event.data.previewUpdated)
        void query.invalidateQueries({ queryKey: ["messages", event.sessionId] });
      handleAlertEvent(
        event,
        query.getQueryData<Snapshot>(["snapshot"])?.sessions ?? [],
        query.getQueryData<Snapshot>(["snapshot"])?.project,
      );
      if (event.sessionId && chatMessage && !event.data.logOnly) {
        cacheAcceptedMessage(query, chatMessage);
        chatDisplay.acceptMessage(chatMessage);
        void query.invalidateQueries({
          queryKey: ["messages", event.sessionId],
        });
      }
    });
    events.addEventListener("reply_activity", (message) => {
      if (closed) return;
      const activity = JSON.parse(message.data) as ReplyActivity;
      if (isDeletedSession(query, activity.sessionId)) return;
      if (activity.message) {
        const finalMessage = activity.message;
        query.setQueryData<Message[]>(["messages", activity.sessionId], (current) =>
          current?.some((item) => item.id === finalMessage.id)
            ? current.map((item) => item.id === finalMessage.id ? finalMessage : item)
            : [...(current ?? []), finalMessage],
        );
        if (activity.status !== "running") void query.invalidateQueries({ queryKey: ["messages", activity.sessionId] });
      }
      const previous = useUI.getState().replyActivities[activity.sessionId];
      if (previous && previous.id !== activity.id && activity.status !== "running") return;
      if (previous?.id !== activity.id || previous.status !== activity.status) {
        const taskId = query.getQueryData<Snapshot>(["snapshot"])?.sessions.find(row => row.id === activity.sessionId && row.target === "task")?.taskId;
        if (taskId) void refreshTaskDeliveries(query, taskId);
      }
      chatDisplay.activity(activity);
    });
    events.addEventListener("delta", (message) => {
      chatDisplay.delta(JSON.parse(message.data) as TextDelta);
    });
    events.onopen = () => {
      if (closed) return;
      setEvolutionConnected(true);
      // A reconnect stays frozen until the reads that carry the server's elapsed
      // facts settle. Replayed events still merge by revision in the meantime, so
      // an older running fact cannot win over a newer stop or resume.
      const reconnecting = openGeneration !== 0;
      const generation = ++openGeneration;
      const resume = () => {
        if (!closed && generation === openGeneration) setTaskElapsedConnected(true);
      };
      const timingReads = Promise.all([
        refreshAfterReconnect(query, snapshotKey, reconnecting),
        refreshAfterReconnect(query, taskDetailKey(), reconnecting),
      ]);
      void timingReads.then(resume, resume);
      void Promise.allSettled([timingReads, refreshTaskDeliveries(query)]).then(() => {
        if (generation === openGeneration) setConnected(true);
      });
      void query.invalidateQueries({ queryKey: ["messages"], refetchType: "active" });
      void query.invalidateQueries({ queryKey: mainSkillActionsKey(), refetchType: "active" });
      void query.invalidateQueries({ queryKey: ["evolution"] });
      void query.invalidateQueries({ queryKey: ["task-team"], refetchType: "active" });
      void query.invalidateQueries({ queryKey: ["task-execution-detail"], refetchType: "active" });
      void query.invalidateQueries({ queryKey: ["message-center"] });
      void query.invalidateQueries({ queryKey: ["main-settings"] });
      void query.invalidateQueries({ queryKey: ["tasklead-settings"] });
    };
    return () => {
      closed = true;
      openGeneration++;
      events.close();
      chatDisplay.close();
      chatDisplays.delete(query);
      setEvolutionConnected(false);
      setTaskElapsedConnected(false);
      useUI.getState().set({ activeWorkers: null, eventsConnected: false });
    };
}
