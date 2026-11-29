import { useCallback, useEffect, useSyncExternalStore } from "react";

export interface EvolutionWorkerOutput { taskId: string; workerId: string; text: string; seq: number }
export interface EvolutionActivity { workerId: string; text: string; seq: number; pulse: number }

type Listener = () => void;
const listeners = new Map<string, Set<Listener>>();
const activities = new Map<string, EvolutionActivity>();
const pending = new Map<string, EvolutionWorkerOutput>();
const connectionListeners = new Set<Listener>();
let connected = false;
let sessions = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const notifyConnection = () => connectionListeners.forEach((listener) => listener());
const notifyTask = (id: string) => listeners.get(id)?.forEach((listener) => listener());

// A single bounded batch replaces intermediate fragments rather than queueing
// animations. No canvas-wide state or query is touched by worker output.
export function receiveEvolutionWorkerOutput(output: EvolutionWorkerOutput) {
  if (!sessions || !connected || !output || typeof output.taskId !== "string" || !output.taskId ||
      typeof output.workerId !== "string" || !output.workerId || typeof output.text !== "string" || !Number.isSafeInteger(output.seq)) return;
  const text = output.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).at(-1);
  if (!text) return;
  if (output.seq <= (pending.get(output.taskId)?.seq ?? activities.get(output.taskId)?.seq ?? -1)) return;
  pending.set(output.taskId, { ...output, text });
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    for (const [id, value] of pending) {
      const previous = activities.get(id);
      activities.set(id, { workerId: value.workerId, text: value.text, seq: value.seq, pulse: (previous?.pulse ?? 0) + 1 });
      notifyTask(id);
    }
    pending.clear();
  }, 400);
}

export function setEvolutionConnected(value: boolean) {
  if (connected === value) return;
  connected = value;
  if (!value) {
    clearTimeout(timer);
    timer = undefined;
    pending.clear();
  }
  notifyConnection();
}

export function openEvolutionActivitySession() {
  sessions++;
  return () => {
    if (--sessions) return;
    clearTimeout(timer);
    timer = undefined;
    pending.clear();
    // Keep the last received value for a detail round-trip. It is a static
    // baseline on remount; a newer history response wins by sequence.
  };
}

export function useEvolutionActivitySession(enabled: boolean): boolean {
  useEffect(() => enabled ? openEvolutionActivitySession() : undefined, [enabled]);
  return useSyncExternalStore(
    (listener) => { connectionListeners.add(listener); return () => { connectionListeners.delete(listener); }; },
    () => enabled && connected,
    () => false,
  );
}

export function subscribeEvolutionActivity(taskId: string, listener: Listener) {
  let set = listeners.get(taskId);
  if (!set) listeners.set(taskId, set = new Set());
  set.add(listener);
  return () => { set.delete(listener); if (!set.size) listeners.delete(taskId); };
}
export function getEvolutionActivity(taskId: string) { return activities.get(taskId); }

export function useEvolutionActivity(taskId: string): EvolutionActivity | undefined {
  const subscribe = useCallback((listener: Listener) => subscribeEvolutionActivity(taskId, listener), [taskId]);
  const snapshot = useCallback(() => getEvolutionActivity(taskId), [taskId]);
  return useSyncExternalStore(subscribe, snapshot, () => undefined);
}
