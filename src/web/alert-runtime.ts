import { currentProjectId } from "./project-context";
import { create } from "zustand";
import type {
  ChatSession,
  Message,
  TaskEvent,
} from "../shared/contracts";
import { MessageAlerts, alertSummary, alertTitle } from "./alerts";
import { openSource } from "./message-navigation";

export type NotificationStatus =
  | "unsupported"
  | "default"
  | "granted"
  | "denied"
  | "unavailable";
export type SoundStatus = "unknown" | "ready" | "unsupported" | "unavailable";
type StorageStatus = "read" | "write" | null;

interface AlertState {
  enabled: boolean;
  preparing: boolean;
  notification: NotificationStatus;
  sound: SoundStatus;
  storageError: StorageStatus;
}

// Only the user's on/off choice is stored; permissions, capabilities, audio
// objects, messages and credentials are deliberately kept out of this record.
const ALERTS_KEY = "pidone-alerts";
const ALERTS_VERSION = 0;

interface StoredAlerts {
  state: { enabled: boolean };
  version: number;
}

function parseStoredAlerts(raw: string | null): boolean | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const record = value as { state?: unknown; version?: unknown };
    if (record.version !== ALERTS_VERSION) return null;
    if (typeof record.state !== "object" || record.state === null)
      return null;
    const enabled = (record.state as { enabled?: unknown }).enabled;
    return typeof enabled === "boolean" ? enabled : null;
  } catch {
    return null;
  }
}

function readAlertPreference(): { enabled: boolean; failed: boolean } {
  if (typeof window === "undefined") return { enabled: false, failed: false };
  try {
    return {
      enabled: parseStoredAlerts(window.localStorage.getItem(ALERTS_KEY)) ?? false,
      failed: false,
    };
  } catch {
    return { enabled: false, failed: true };
  }
}

function writeAlertPreference(enabled: boolean): boolean {
  if (typeof window === "undefined") return false;
  try {
    const record: StoredAlerts = { state: { enabled }, version: ALERTS_VERSION };
    window.localStorage.setItem(ALERTS_KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

function initialNotification(): NotificationStatus {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

let audio: AudioContext | null = null;
const liveNotifications = new Set<Notification>();

function closeAudio() {
  if (!audio) return;
  const context = audio;
  audio = null;
  void context.close().catch(() => {});
}

function playTone(context: AudioContext) {
  const start = context.currentTime;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(880, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.08, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + 0.32);
}

// Restore inspects a fresh context without playing anything. A context that is
// already running can deliver later alerts; one that needs user activation is
// closed and reported as pending instead of waiting on a suspended resume().
function inspectAudio(): SoundStatus {
  if (typeof window === "undefined" || typeof AudioContext === "undefined")
    return "unsupported";
  try {
    const context = new AudioContext();
    if (context.state === "running") {
      audio = context;
      return "ready";
    }
    void context.close().catch(() => {});
    return "unknown";
  } catch {
    return "unavailable";
  }
}

const restored = readAlertPreference();

export const useAlertState = create<AlertState>(() => ({
  enabled: restored.enabled,
  preparing: false,
  notification: initialNotification(),
  sound: restored.enabled ? inspectAudio() : "unknown",
  storageError: restored.failed ? "read" : null,
}));

function requestNotifications(): Promise<NotificationStatus> {
  if (typeof Notification === "undefined")
    return Promise.resolve("unsupported");
  if (Notification.permission !== "default")
    return Promise.resolve(Notification.permission);
  try {
    return Notification.requestPermission().catch(() => "unavailable" as const);
  } catch {
    return Promise.resolve("unavailable");
  }
}

async function prepareAudio(): Promise<SoundStatus> {
  if (typeof window === "undefined" || typeof AudioContext === "undefined")
    return "unsupported";
  try {
    closeAudio();
    audio = new AudioContext();
    await audio.resume();
    playTone(audio);
    return "ready";
  } catch {
    closeAudio();
    return "unavailable";
  }
}

let alertProject: string | undefined;
let alertRuntimeId: string | undefined;
function deliverAlert(message: Message, sessionName: string) {
  const state = useAlertState.getState();
  if (!state.enabled) return;
  if (state.notification === "granted" && typeof Notification !== "undefined") {
    try {
      const notification = new Notification(alertTitle(message, sessionName, alertProject), {
        body: alertSummary(message.content, 180),
        tag: currentProjectId ? currentProjectId + ":" + message.id : message.id,
        silent: true,
      });
      liveNotifications.add(notification);
      notification.onclick = () => {
        window.focus();
        void openSource(message.sessionId, message.id).then(found => {
          if (!found) window.dispatchEvent(new CustomEvent("message-source-unavailable", { detail: message.id }));
        }).catch(() => {});
        liveNotifications.delete(notification);
        notification.close();
      };
    } catch {
      useAlertState.setState({ notification: "unavailable" });
    }
  }
  if (state.sound === "ready" && audio) {
    try {
      playTone(audio);
    } catch {
      closeAudio();
      useAlertState.setState({ sound: "unavailable" });
    }
  }
}

export const messageAlerts = new MessageAlerts(({ message, sessionName }) =>
  deliverAlert(message, sessionName),
);
// Apply the restored choice to the runtime before SSE subscription starts so
// the UI and actual delivery agree from the first event.
messageAlerts.setEnabled(restored.enabled);

export function setAlertCursor(seq: number, runtimeId: string) {
  if (alertRuntimeId !== runtimeId) { alertRuntimeId = runtimeId; messageAlerts.resetCursor(seq); }
  else messageAlerts.setInitialCursor(seq);
}

export function handleAlertEvent(event: TaskEvent, sessions: ChatSession[], project?: string) {
  alertProject = project;
  messageAlerts.handle(
    event,
    sessions.find((session) => session.id === event.sessionId),
  );
}

export async function enableAlerts() {
  if (useAlertState.getState().preparing) return;
  const wasEnabled = useAlertState.getState().enabled;
  messageAlerts.setEnabled(true);
  useAlertState.setState({
    enabled: true,
    preparing: true,
    // Retrying capabilities does not repeat an unchanged choice; only an
    // actual successful write clears a previous storage warning.
    ...(wasEnabled
      ? {}
      : { storageError: writeAlertPreference(true) ? null : "write" }),
  });
  // Start both capabilities inside the same user gesture before awaiting.
  const notification = requestNotifications();
  const sound = await prepareAudio();
  useAlertState.setState({ notification: await notification, sound, preparing: false });
}

export function disableAlerts() {
  const wasEnabled = useAlertState.getState().enabled;
  messageAlerts.setEnabled(false);
  useAlertState.setState({
    enabled: false,
    sound: "unknown",
    ...(wasEnabled
      ? { storageError: writeAlertPreference(false) ? null : "write" }
      : {}),
  });
  closeAudio();
}

if (typeof window !== "undefined")
  window.addEventListener("pagehide", () => {
    closeAudio();
    for (const notification of liveNotifications) notification.close();
    liveNotifications.clear();
  });
