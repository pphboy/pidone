import type { TaskElapsed } from "../shared/contracts";
import { translate, type Locale } from "./i18n";
import { elapsedMessages } from "./i18n/elapsed.messages";

/** The server is authoritative; these helpers only project and format it. */
export type TaskElapsedReading = {
  state: "recorded" | "not-started" | "not-recorded";
  milliseconds: number | null;
  seconds: number | null;
  running: boolean;
};

const TICK_MS = 1000;

export function elapsedSeconds(milliseconds: number): number {
  return Math.floor(Math.max(0, milliseconds) / 1000);
}

/**
 * Read one elapsed value at a fixed instant. While `runningSince` is set the
 * accumulated value is the base for this interval; otherwise it is final.
 * Missing data is not a recorded zero.
 */
export function readTaskElapsed(elapsed: TaskElapsed | undefined, now: number): TaskElapsedReading {
  if (!elapsed) return { state: "not-recorded", milliseconds: null, seconds: null, running: false };
  if (elapsed.state === "not-started") return { state: "not-started", milliseconds: null, seconds: null, running: false };
  const base = Number.isFinite(elapsed.accumulatedMs) ? Math.max(0, elapsed.accumulatedMs) : 0;
  const since = elapsed.runningSince ? Date.parse(elapsed.runningSince) : Number.NaN;
  const running = Number.isFinite(since);
  const current = Number.isFinite(now) ? now : Date.now();
  const milliseconds = base + (running ? Math.max(0, current - since) : 0);
  return {
    state: "recorded",
    milliseconds,
    seconds: elapsedSeconds(milliseconds),
    running,
  };
}

export function isTaskElapsedRunning(elapsed: TaskElapsed | undefined): boolean {
  return elapsed?.state === "recorded" && !!elapsed.runningSince && Number.isFinite(Date.parse(elapsed.runningSince));
}

/** Compact `HH:MM:SS`, with hours allowed to grow beyond 24. */
export function elapsedClock(milliseconds: number): string {
  const total = elapsedSeconds(milliseconds);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}

/** Worded duration for the shared detail; single seconds remain visible at zero. */
export function elapsedDuration(milliseconds: number, locale: Locale): string {
  const total = elapsedSeconds(milliseconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = total % 60;
  const parts: string[] = [];
  if (hours) parts.push(translate(locale, elapsedMessages, "hours", { hours }));
  if (hours || minutes) parts.push(translate(locale, elapsedMessages, "minutes", { minutes }));
  parts.push(translate(locale, elapsedMessages, "seconds", { seconds }));
  return parts.join(" ");
}

type Listener = () => void;

/**
 * One clock for every visible running readout. The interval starts only while
 * something is subscribed and connected, so paused/absent readouts never
 * re-render. Disconnecting keeps the last estimate; reconnecting resumes from
 * the current server projection on the next tick.
 */
export function createTaskElapsedClock(now: () => number = Date.now) {
  let connected = true;
  let current = now();
  let interval: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<Listener>();
  const notify = () => { for (const listener of listeners) listener(); };
  const stop = () => {
    if (interval !== null) {
      clearInterval(interval);
      interval = null;
    }
  };
  const ensure = () => {
    if (!connected || !listeners.size) {
      stop();
      return;
    }
    if (interval !== null) return;
    current = now();
    interval = setInterval(() => {
      current = now();
      notify();
    }, TICK_MS);
  };
  return {
    setConnected(next: boolean) {
      if (next === connected) return;
      connected = next;
      current = now();
      if (connected) ensure();
      else stop();
      // A disconnect freezes the latest estimate; a reconnect lets visible
      // readouts advance again from their current server facts.
      notify();
    },
    getNow: () => current,
    subscribe(listener: Listener) {
      listeners.add(listener);
      ensure();
      return () => {
        listeners.delete(listener);
        ensure();
      };
    },
  };
}

const clock = createTaskElapsedClock();

/** Called from the API event lifecycle; see `src/web/api.ts`. */
export function setTaskElapsedConnected(connected: boolean): void {
  clock.setConnected(connected);
}

export function subscribeTaskElapsed(listener: Listener): () => void {
  return clock.subscribe(listener);
}

export function getTaskElapsedNow(): number {
  return clock.getNow();
}
