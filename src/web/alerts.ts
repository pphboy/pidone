import type {
  ChatSession,
  Message,
  MessageType,
  TaskEvent,
} from "../shared/contracts";

import { getLocale, translate } from "./i18n";
import { chatMessages } from "./i18n/chat.messages";

export interface AlertTarget {
  message: Message;
  sessionName: string;
}

export type AlertDelivery = (target: AlertTarget) => void;

export function messageTypeLabel(type: MessageType): string | null {
  if (type === "completion") return translate(getLocale(), chatMessages, "completion");
  if (type === "attention") return translate(getLocale(), chatMessages, "attention");
  return null;
}

export function alertSummary(content: string, limit = 180): string {
  const text = content.replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

export function alertTitle(message: Message, sessionName: string, project?: string): string {
  return `PiDone${project ? " · " + project : ""} · ${messageTypeLabel(message.type) ?? translate(getLocale(), chatMessages, "message")} · ${sessionName}`;
}

// Decides which persisted Main messages deserve a browser alert. The instance
// lives for the page lifetime so reconnects, history reads and messages that
// arrive while alerts are off never produce a late notification.
export class MessageAlerts {
  private readonly seen = new Set<string>();
  private initialSeq: number;
  private cursorReady = false;
  private enabled = false;
  constructor(
    private readonly deliver: AlertDelivery,
    initialSeq = 0,
  ) {
    this.initialSeq = initialSeq;
  }
  setInitialCursor(seq: number) {
    if (this.cursorReady) return;
    this.cursorReady = true;
    this.initialSeq = seq;
  }
  resetCursor(seq: number) { this.initialSeq = seq; this.cursorReady = true; this.seen.clear(); }
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
  }
  handle(event: TaskEvent, session: ChatSession | undefined) {
    if (event.kind !== "message" || event.data.logOnly) return;
    const message = event.data.message as Message | undefined;
    if (!message?.id) return;
    if (event.sessionId !== message.sessionId) return;
    // Trust explicit Main provenance, not a bare assistant role. The server
    // includes the name so a session that arrived after the snapshot cache
    // still gets a correctly titled alert; old events fall back to the cache.
    if (event.role !== "main" || message.role !== "assistant") return;
    if (session && session.target !== "main") return;
    const sessionName =
      session?.name ??
      (typeof event.data.sessionName === "string"
        ? event.data.sessionName
        : undefined);
    if (!sessionName) return;
    if (event.seq <= this.initialSeq) return;
    if (this.seen.has(message.id)) return;
    this.seen.add(message.id);
    if (!this.enabled) return;
    if (message.type !== "completion" && message.type !== "attention") return;
    this.deliver({ message, sessionName });
  }
}
