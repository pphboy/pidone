import { create } from "zustand";
import type {
  ChatSession,
  Message,
  TaskEvent,
} from "../shared/contracts";
import { MessageAlerts, alertSummary, alertTitle } from "./alerts";
import { useUI } from "./state";

export type NotificationStatus =
  | "unsupported"
  | "default"
  | "granted"
  | "denied"
  | "unavailable";
export type SoundStatus = "unknown" | "ready" | "unsupported" | "unavailable";

interface AlertState {
  enabled: boolean;
  preparing: boolean;
  notification: NotificationStatus;
  sound: SoundStatus;
}

function initialNotification(): NotificationStatus {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

export const useAlertState = create<AlertState>(() => ({
  enabled: false,
  preparing: false,
  notification: initialNotification(),
  sound: "unknown",
}));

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

function deliverAlert(message: Message, sessionName: string) {
  const state = useAlertState.getState();
  if (!state.enabled) return;
  if (state.notification === "granted" && typeof Notification !== "undefined") {
    try {
      const notification = new Notification(alertTitle(message, sessionName), {
        body: alertSummary(message.content, 180),
        tag: message.id,
        silent: true,
      });
      liveNotifications.add(notification);
      notification.onclick = () => {
        window.focus();
        useUI.getState().set({
          sessionId: message.sessionId,
          expanded: true,
          selectedTask: null,
        });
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

export function setAlertCursor(seq: number) {
  messageAlerts.setInitialCursor(seq);
}

export function handleAlertEvent(event: TaskEvent, sessions: ChatSession[]) {
  messageAlerts.handle(
    event,
    sessions.find((session) => session.id === event.sessionId),
  );
}

export async function enableAlerts() {
  if (useAlertState.getState().preparing) return;
  messageAlerts.setEnabled(true);
  useAlertState.setState({ enabled: true, preparing: true });
  // Start both capabilities inside the same user gesture before awaiting.
  const notification = requestNotifications();
  const sound = await prepareAudio();
  useAlertState.setState({ notification: await notification, sound, preparing: false });
}

export function disableAlerts() {
  messageAlerts.setEnabled(false);
  useAlertState.setState({ enabled: false, sound: "unknown" });
  closeAudio();
}

if (typeof window !== "undefined")
  window.addEventListener("pagehide", () => {
    closeAudio();
    for (const notification of liveNotifications) notification.close();
    liveNotifications.clear();
  });
