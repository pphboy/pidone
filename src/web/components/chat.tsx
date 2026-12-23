import { projectApiPath } from "../project-context";
import React, { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";
import { workspaceMessages } from "../i18n/workspace.messages";
import { chatReplyPlaceholder, currentChatReply, indexChatHistory, orderChatHistory } from "../chat-history";
import { createPortal, flushSync } from "react-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ArrowUp,
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronDown,
  Copy,
  ChartNoAxesColumnIncreasing,
  ClipboardCheck,
  FileText,
  PanelLeftOpen,
  PanelLeftClose,
  List,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Paperclip,
  Pencil,
  Pause,
  Plus,
  Search,
  Square,
  SquarePen,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button, DialogCloseButton, DialogHeader, cn } from "./ui";
import { useSessionRowInteraction } from "./session-row-interaction";
import { SessionAvatar } from "./session-avatar";
import { ChatEditor } from "./chat-editor";
import { ChatMarkdown } from "./chat-markdown";
import { ReplyActivityLine } from "./reply-activity";
import { TaskTagList } from "./task-tags";
import { PrototypeAttachments } from "./prototype-attachment";
import { MessagePreview } from "./visual-preview";
import { UserQuestion } from "./user-question";
import { ProposalReviewCard } from "./proposal-review";
import { MemoryProposals } from "./memory-proposals";
import { MainSkillAction } from "./main-skill-actions";
import type { MainSkillActionCard } from "../../shared/main-skill-actions";
import { mainSkillActionMessages as skillActionMessages } from "../i18n/main-skill-actions.messages";
import { SessionMemory } from "./memory-records";
import { isModelConfigurationError, useModelConfiguration } from "./model-settings";
import {
  api,
  ApiError,
  applySessionDeletion,
  availableMain,
  isDeletedSession,
  cacheSession,
  cacheAcceptedMessage,
  clearStoppedChat,
  refreshTaskDeliveries,
  requestVersionedReview,
  taskDeliveriesKey,
  useMainSettings,
  useMainSkillActions,
  useMessages,
} from "../api";
import { useUI, type DraftFile } from "../state";
import { messageTypeLabel, reviewAlertVersion } from "../alerts";
import { openReviewAttention } from "../message-navigation";
import { deliveryReviewShellMessages as reviewMessages } from "../i18n/delivery-review-shell.messages";
import { useI18n } from "../i18n";
import { chatUiMessages as uiMessages } from "../i18n/chat-ui.messages";
import { chatMessages as m } from "../i18n/chat.messages";
import { presentError, presentRuntimeFact } from "../presentation";
import {
  attachmentKind,
  attachmentLimits,
  imageMimeTypes,
} from "../../shared/chat";
import type { DeliveryDetail } from "../../shared/delivery";
import type {
  Attachment,
  AttachmentInput,
  ChatSession,
  ChatReference,
  Delivery,
  MainSettings,
  Message,
  ReplyActivity,
  Snapshot,
  SessionDeletionResult,
  Task,
  ThinkingLevel,
} from "../../shared/contracts";
const short = (id: string) => id.slice(0, 10);
const sizeLabel = (bytes: number, locale: string) =>
  bytes < 1024
    ? `${bytes.toLocaleString(locale)} B`
    : bytes < 1024 * 1024
      ? `${Math.ceil(bytes / 1024).toLocaleString(locale)} KiB`
      : `${(bytes / 1024 / 1024).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MiB`;
const fileUrl = (file: Attachment) =>
  projectApiPath(`/api/sessions/${file.sessionId}/attachments/${file.id}`);
type PopoverPosition = {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
};
function ThinkingMenu({
  settings,
  pending,
  unavailable,
  onChange,
  onOpen,
}: {
  settings: MainSettings | undefined;
  pending: boolean;
  unavailable: boolean;
  onChange(level: ThinkingLevel): void;
  onOpen(): void;
}) {
  const { t, locale } = useI18n();
  const thinkingLabels: Record<ThinkingLevel, string> = {
  off: t(uiMessages, "uiOff"),
  minimal: t(uiMessages, "uiMinimal"),
  low: t(uiMessages, "uiLow"),
  medium: t(uiMessages, "uiMedium"),
  high: t(uiMessages, "uiHigh"),
  xhigh: t(uiMessages, "uiExtraHigh"),
  max: t(uiMessages, "uiMaximum"),
};
  const trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null),
    restoreFocusFrame = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false),
    [position, setPosition] = useState<PopoverPosition>();
  const levels = settings?.availableThinkingLevels ?? [],
    current = settings?.effectiveThinkingLevel,
    disabled = unavailable || !settings || levels.length < 2,
    busy = pending && !!settings;
  const place = () => {
    if (!trigger.current) return;
    const rect = trigger.current.getBoundingClientRect(),
      width = Math.min(216, window.innerWidth - 16),
      left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      spaceAbove = rect.top - 14,
      spaceBelow = window.innerHeight - rect.bottom - 14,
      estimate = 44 + levels.length * 34 + 58,
      above = spaceAbove >= Math.min(estimate, 220) || spaceAbove >= spaceBelow;
    setPosition(
      above
        ? {
            left,
            bottom: window.innerHeight - rect.top + 6,
            width,
            maxHeight: Math.max(80, spaceAbove),
          }
        : {
            left,
            top: rect.bottom + 6,
            width,
            maxHeight: Math.max(80, spaceBelow),
          },
    );
  };
  const close = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) {
      cancelAnimationFrame(restoreFocusFrame.current ?? 0);
      restoreFocusFrame.current = requestAnimationFrame(() => trigger.current?.focus());
    }
  };
  const openMenu = () => {
    if (open || disabled || busy) return;
    cancelAnimationFrame(restoreFocusFrame.current ?? 0);
    place();
    setOpen(true);
    onOpen();
  };
  useEffect(() => () => cancelAnimationFrame(restoreFocusFrame.current ?? 0), []);
  useEffect(() => {
    if (!open) return;
    const focus = requestAnimationFrame(() => {
      const options =
        menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]');
      const selected = menu.current?.querySelector<HTMLElement>(
        '[role="menuitemradio"][aria-checked="true"]',
      );
      (selected ?? options?.[0])?.focus();
    });
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        menu.current?.contains(target) ||
        trigger.current?.contains(target)
      )
        return;
      setOpen(false);
    };
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && menu.current?.contains(event.target))
        return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      cancelAnimationFrame(focus);
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [open]);
  useEffect(() => {
    if (open && unavailable) setOpen(false);
  }, [open, unavailable]);
  const choose = (level: ThinkingLevel) => {
    close(true);
    if (level !== current) onChange(level);
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    const items = Array.from(
      menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ??
        [],
    );
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      close(true);
      return;
    }
    if (!items.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      (document.activeElement as HTMLElement | null)?.click();
    }
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={cn("thinking-control", open && "open")}
        aria-label={`${t(uiMessages, "uiMainThinkingLevel")}：${current ? thinkingLabels[current] : t(uiMessages, "uiLoading")}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? "main-thinking-menu" : undefined}
        aria-describedby="main-thinking-description"
        aria-busy={busy}
        aria-disabled={disabled || busy}
        disabled={disabled}
        onClick={() => (open ? close(true) : openMenu())}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            close(true);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            openMenu();
          }
        }}
      >
        <ChartNoAxesColumnIncreasing size={14} aria-hidden="true" />
        <span className="thinking-value">
          {settings ? thinkingLabels[settings.effectiveThinkingLevel] : t(uiMessages, "uiLoading")}
        </span>
        <ChevronDown size={11} className="thinking-chevron" aria-hidden="true" />
      </button>
      <span id="main-thinking-description" className="sr-only">
        {t(uiMessages, "uiSharedByAllMainSessions") }
      </span>
      {open &&
        position &&
        createPortal(
          <div
            ref={menu}
            id="main-thinking-menu"
            role="menu"
            aria-label={t(uiMessages, "uiMainThinkingLevel")}
            className="thinking-popover"
            style={{
              left: position.left,
              top: position.top,
              bottom: position.bottom,
              width: position.width,
              maxHeight: position.maxHeight,
            }}
            onKeyDown={onKeyDown}
            onPointerDown={(event) => {
              event.stopPropagation();
              if (!(event.target as Element).closest("button"))
                event.preventDefault();
            }}
          >
            <span className="thinking-popover-title" role="none">
              {t(uiMessages, "uiThinkingLevel") }
            </span>
            {levels.map((level) => (
              <button
                key={level}
                type="button"
                role="menuitemradio"
                aria-checked={level === current}
                data-level={level}
                onClick={() => choose(level)}
              >
                <span>{thinkingLabels[level]}</span>
                {level === current && (
                  <Check size={14} aria-hidden="true" />
                )}
              </button>
            ))}
            <p className="thinking-popover-note" role="none">
              {t(uiMessages, "uiSharedByAllMainSessions10") }
            </p>
          </div>,
          document.body,
        )}
    </>
  );
}

const sessionTime = (value: string, locale: string) =>
  new Date(value).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
function SessionRowAction({ label, hint = label, className, ...props }: React.ComponentProps<typeof Button> & { label: string; hint?: string }) {
  return <Button {...props} type="button" aria-label={label} data-tip={hint} className={cn("session-row-action", className)} />;
}

// Keep UI event handlers stable across memoized boundaries, with the last
// committed render's values (including deletion, focus and composer guards).
function useCurrentCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result) {
  const current = useRef(callback);
  useLayoutEffect(() => { current.current = callback; });
  return useCallback((...args: Args) => current.current(...args), []);
}

const SessionPicker = memo(function SessionPicker({
  sessionId,
  sessionTarget,
  sessions,
  visible,
  busySessionIds,
  creatingMain,
  temporary,
  onClose,
  onCreate,
  onSelect,
  onSavingChange,
}: {
  sessionId: string | null;
  sessionTarget: ChatSession["target"];
  sessions: ChatSession[];
  visible: boolean;
  busySessionIds: string[];
  creatingMain: boolean;
  temporary: boolean;
  onClose(): void;
  onCreate(): void;
  onSelect(id: string): void;
  onSavingChange(saving: boolean): void;
}) {
  const { t, locale } = useI18n();
  const [category, setCategory] = useState(sessionTarget),
    [search, setSearch] = useState("");
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ id: string; value: string; source: "rename" | "suggest" } | null>(null);
  const [renameError, setRenameError] = useState("");
  const [saving, setSaving] = useState(false);
  const [pendingSuggestionId, setPendingSuggestionId] = useState<string>();
  const [suggestionError, setSuggestionError] = useState<{ id: string; missingQuestion: boolean }>();
  const pendingSuggestion = useRef<{ id: string; controller: AbortController } | null>(null);
  const editInput = useRef<HTMLInputElement>(null);
  const focusEditor = useRef(false);
  const focusFrame = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>();
  const [deletedNotice, setDeletedNotice] = useState(false);
  const deletionRequest = useRef<string | null>(null);
  const deletionFocus = useRef<{ origin: HTMLElement; neighbors: string[]; restore: boolean } | null>(null);
  const cancelDeleteButton = useRef<HTMLButtonElement>(null);
  const interaction = useSessionRowInteraction(listRef, visible, !!editing || !!confirming);
  const resetInteraction = useEffectEvent(interaction.close);
  useLayoutEffect(() => { if (!visible) resetInteraction(); }, [visible]);
  const composingSearch = useRef(false);
  const composingName = useRef(false);
  const stopWaiting = () => {
    pendingSuggestion.current?.controller.abort();
    pendingSuggestion.current = null;
    cancelAnimationFrame(focusFrame.current);
  };
  const clearSuggestion = () => {
    stopWaiting();
    setPendingSuggestionId(undefined);
    setSuggestionError(undefined);
    if (editing?.source === "suggest" && !saving) {
      setEditing(null);
      setRenameError("");
    }
  };
  const resetSuggestionContext = useEffectEvent(clearSuggestion);
  useLayoutEffect(() => {
    resetSuggestionContext();
    return stopWaiting;
  }, [sessionId, visible]);
  const startEdit = (id: string, value: string, source: "rename" | "suggest", focus: boolean) => {
    clearSuggestion();
    interaction.close();
    composingName.current = false;
    focusEditor.current = focus;
    setRenameError("");
    setEditing({ id, value, source });
  };
  useLayoutEffect(() => {
    if (editing && focusEditor.current && !hasBlockingModal()) {
      editInput.current?.focus({ preventScroll: true });
      editInput.current?.select();
    }
    focusEditor.current = false;
  }, [editing?.id]);
  const focusIfUnchanged = (previous: Element | null, target: () => HTMLElement | null) => {
    cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(() => {
      if (!listRef.current?.getClientRects().length || hasBlockingModal()) return;
      if (document.activeElement === previous || document.activeElement === document.body) {
        target()?.focus({ preventScroll: true });
      }
    });
  };
  const returnToAction = (previous: Element | null, id: string, action: "rename" | "suggest" | "delete") =>
    focusIfUnchanged(previous, () => {
      const button = document.getElementById(`${action}-${id}`);
      if (!button) return searchRef.current;
      flushSync(() => interaction.returnTo(id));
      return button;
    });
  const endEdit = (edit: NonNullable<typeof editing>, previous: Element | null) => {
    composingName.current = false;
    setEditing(null);
    setRenameError("");
    returnToAction(previous, edit.id, edit.source);
  };
  const cancelRename = () => {
    if (!editing || saving) return;
    endEdit(editing, document.activeElement);
  };
  const suggestName = async (id: string, trigger: HTMLButtonElement) => {
    if (saving || editing || pendingSuggestion.current?.id === id) return;
    clearSuggestion();
    const request = { id, controller: new AbortController() };
    pendingSuggestion.current = request;
    setPendingSuggestionId(id);
    trigger.focus({ preventScroll: true });
    try {
      const { name } = await api<{ name: string }>(`/api/sessions/${id}/name/suggestion`, {}, { signal: request.controller.signal });
      if (pendingSuggestion.current !== request) return;
      startEdit(id, name, "suggest", document.activeElement === trigger);
    } catch (error) {
      if (pendingSuggestion.current !== request) return;
      setSuggestionError({ id, missingQuestion: error instanceof ApiError && error.code === "SESSION_NAME_NO_QUESTION" });
    } finally {
      if (pendingSuggestion.current === request) {
        pendingSuggestion.current = null;
        setPendingSuggestionId(undefined);
      }
    }
  };
  const saveRename = async () => {
    if (!editing || saving) return;
    const { id, value } = editing;
    const previous = document.activeElement;
    const name = value.trim();
    if (!name || Array.from(name).length > 100) {
      setRenameError(t(uiMessages, "uiRenameInvalid"));
      editInput.current?.focus({ preventScroll: true });
      return;
    }
    setSaving(true);
    onSavingChange(true);
    setRenameError("");
    try {
      const result = await api<ChatSession>(`/api/sessions/${id}/name`, { name }, { method: "PUT" });
      await queryClient.cancelQueries({ queryKey: ["snapshot"] });
      queryClient.setQueryData<Snapshot>(["snapshot"], (current) => current ? {
        ...current,
        sessions: current.sessions.map((row) => row.id === id ? { ...row, name: result.name } : row),
      } : current);
      endEdit(editing, previous);
      void queryClient.invalidateQueries({ queryKey: ["snapshot"] });
    } catch (error) {
      setRenameError(presentError(locale, error));
      focusIfUnchanged(previous, () => editInput.current);
    } finally {
      setSaving(false);
      onSavingChange(false);
    }
  };
  useLayoutEffect(() => {
    const relinquish = () => { if (deletionFocus.current) deletionFocus.current.restore = false; };
    if (!visible) { relinquish(); return; }
    if (!confirming) return;
    const controller = new AbortController();
    const { signal } = controller;
    document.addEventListener("focusin", (event) => {
      const intent = deletionFocus.current;
      if (intent && !intent.origin.contains(event.target as Node)) relinquish();
    }, { capture: true, signal });
    document.addEventListener("focusout", (event) => {
      const intent = deletionFocus.current;
      if (intent?.restore && !event.relatedTarget && intent.origin.contains(event.target as Node)) {
        // A blur with no next control can be deliberate or caused by removal.
        queueMicrotask(() => {
          if (intent.origin.isConnected && !intent.origin.contains(document.activeElement)) intent.restore = false;
        });
      }
    }, { capture: true, signal });
    window.addEventListener("blur", relinquish, { signal });
    return () => controller.abort();
  }, [confirming, visible]);
  const startDelete = (id: string) => {
    if (editing || confirming || deletionRequest.current) return;
    clearSuggestion();
    interaction.close();
    setDeleteError(undefined);
    setDeletedNotice(false);
    setConfirming(id);
  };
  useLayoutEffect(() => {
    if (confirming) {
      cancelDeleteButton.current?.focus({ preventScroll: true });
      cancelDeleteButton.current?.closest("[data-session-row]")?.scrollIntoView({ block: "nearest" });
    }
  }, [confirming]);
  const cancelDelete = () => {
    if (!confirming || deletionRequest.current) return;
    const previous = document.activeElement;
    deletionFocus.current = null;
    setConfirming(null);
    setDeleteError(undefined);
    returnToAction(previous, confirming, "delete");
  };
  const confirmDelete = async (id: string, trigger: HTMLButtonElement) => {
    if (confirming !== id || deletionRequest.current) return;
    const previous = document.activeElement;
    const origin = trigger.closest<HTMLElement>(".session-delete-confirm")!;
    const position = rows.findIndex(row => row.id === id);
    deletionFocus.current = {
      origin,
      neighbors: [...rows.slice(position + 1), ...rows.slice(0, position).reverse()].map(row => row.id),
      restore: origin.contains(previous) || previous === document.body,
    };
    deletionRequest.current = id;
    setDeleting(true);
    setDeleteError(undefined);
    try {
      const result = await api<SessionDeletionResult>(`/api/sessions/${encodeURIComponent(id)}/delete`, { confirmed: true });
      if (result.deletedSessionId !== id || !result.nextMainSessionId) throw new Error();
      applySessionDeletion(queryClient, result);
      setDeletedNotice(true);
    } catch (error) {
      if (!isDeletedSession(queryClient, id)) {
        setDeleteError(error);
        const intent = deletionFocus.current;
        focusIfUnchanged(previous, () => intent?.restore && deletionFocus.current === intent ? cancelDeleteButton.current : null);
        void queryClient.invalidateQueries({ queryKey: ["snapshot"] });
      }
    } finally {
      deletionRequest.current = null;
      setDeleting(false);
    }
  };
  const deleteReason = deleteError instanceof ApiError ? ({
    SESSION_DELETE_NOT_MAIN: "uiDeleteMainOnly",
    SESSION_DELETE_LAST_MAIN: "uiDeleteLastMain",
    SESSION_DELETE_BUSY: "uiDeleteBusy",
    SESSION_DELETE_PENDING_ACTION: "uiDeletePendingAction",
    SESSION_DELETE_TASK_DEPENDENCY: "uiDeleteTaskDependency",
    SESSION_NOT_FOUND: "uiDeleteMissing",
  } as const as Record<string, keyof typeof uiMessages.en>)[deleteError.code ?? ""] : undefined;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState(false);
  const copySequence = useRef(0);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    copySequence.current++;
    clearTimeout(copyTimer.current);
  }, []);
  async function copySessionId(id: string) {
    const sequence = ++copySequence.current;
    clearTimeout(copyTimer.current);
    setCopiedId(null);
    setCopyError(false);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(id);
      if (sequence !== copySequence.current) return;
      setCopiedId(id);
      copyTimer.current = setTimeout(() => setCopiedId(null), 2000);
    } catch {
      if (sequence === copySequence.current) setCopyError(true);
    }
  }
  const query = search.trim().toLowerCase();
  const editingId = editing?.id;
  const { matchingRows, rows } = useMemo(() => {
    const matches = (row: ChatSession) => !query || row.name.toLowerCase().includes(query) || (row.taskId ?? "").toLowerCase().includes(query);
    return {
      matchingRows: query ? sessions.filter(matches) : sessions,
      rows: sessions
        .filter(row => (query || row.target === category) && (matches(row) || row.id === editingId || row.id === confirming))
        .sort((a, b) => query && a.target !== b.target ? (a.target === "main" ? -1 : 1) : b.updatedAt.localeCompare(a.updatedAt)),
    };
  }, [sessions, query, category, editingId, confirming]);
  const busyIds = useMemo(() => new Set(busySessionIds), [busySessionIds]);
  const categoryLabel = category === "main" ? t(uiMessages, "uiMainConversations") : t(uiMessages, "uiTaskSessions");
  useLayoutEffect(() => {
    if (!confirming || sessions.some(row => row.id === confirming)) return;
    // HTTP and SSE update the same snapshot. Consume the local intent only
    // when that snapshot actually removes the row, not on the response itself.
    const intent = deletionFocus.current;
    deletionFocus.current = null;
    setConfirming(null);
    setDeleteError(undefined);
    if (!intent) {
      if (document.activeElement === document.body) searchRef.current?.focus({ preventScroll: true });
      return;
    }
    const list = listRef.current;
    if (!intent.restore || !visible || !list?.getClientRects().length || hasBlockingModal()) return;
    const active = document.activeElement;
    if (active !== document.body && !intent.origin.contains(active)) return;
    for (const id of intent.neighbors) {
      const title = list.querySelector<HTMLButtonElement>(`.session-row-open[data-session-id="${CSS.escape(id)}"]`);
      if (!title) continue;
      title.focus({ preventScroll: true });
      title.closest("[data-session-row]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    list.focus({ preventScroll: true });
  }, [confirming, sessions, visible]);
  useEffect(() => {
    if (editing && !sessions.some(row => row.id === editing.id)) {
      setEditing(null);
      setRenameError("");
      if (document.activeElement === document.body) searchRef.current?.focus({ preventScroll: true });
    }
  }, [editing, sessions]);
  const clearRowModes = () => {
    interaction.close();
    if (!deletionRequest.current) {
      deletionFocus.current = null;
      setConfirming(null);
      setDeleteError(undefined);
    }
  };
  // A deletion or a live name change can remove the pending row from the results.
  const pendingRowVisible = rows.some((row) => row.id === pendingSuggestionId);
  useLayoutEffect(() => {
    if (pendingSuggestionId && !pendingRowVisible) resetSuggestionContext();
  }, [pendingSuggestionId, pendingRowVisible]);
  useLayoutEffect(() => {
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (list && current) {
      const relativeTop = current.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
      list.scrollTop = Math.max(0, relativeTop - (list.clientHeight - current.offsetHeight) / 2);
    }
  }, []);
  useEffect(() => { if (!search) setCategory(sessionTarget); }, [sessionId, sessionTarget]);
  const updateSearch = (value: string) => {
    clearRowModes();
    clearSuggestion();
    setSearch(value);
    if (!value.trim()) setCategory(sessionTarget);
  };
  const selectCategory = (target: ChatSession["target"]) => {
    if (target !== category) { clearRowModes(); clearSuggestion(); }
    setCategory(target);
  };
  const selectSession = (id: string) => {
    clearRowModes();
    clearSuggestion();
    onSelect(id);
  };
  const openRow = useCurrentCallback((id: string, trigger: HTMLElement, detail: number) => {
    if (!interaction.skipOpen(trigger, detail)) selectSession(id);
  });
  const revealRow = useCurrentCallback((id: string) => { if (!editing && !confirming) interaction.reveal(id); });
  const copyRow = useCurrentCallback(copySessionId);
  const renameRow = useCurrentCallback((row: ChatSession) => startEdit(row.id, row.name, "rename", true));
  const suggestRow = useCurrentCallback(suggestName);
  const deleteRow = useCurrentCallback(startDelete);
  return (
    <aside
      id="chat-sessions"
      className="session-picker"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        const transient = interaction.owner?.input === "touch" || interaction.owner?.input === "pen";
        if (!editing && !confirming && !transient) return;
        event.stopPropagation();
        if (event.nativeEvent.isComposing || composingName.current || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        if (editing) cancelRename();
        else if (confirming) cancelDelete();
        else interaction.close();
      }}
      aria-label={t(uiMessages, "uiSessionList")}
    >
      <header className="session-picker-head">
        <h2>{t(uiMessages, "uiSessions")}</h2>
        <div>
          <Button
            aria-label={t(uiMessages, "uiNewMainSession")}
            title={t(uiMessages, "uiNewMainSession")}
            disabled={creatingMain || saving}
            onClick={onCreate}
          >
            <Plus size={16} />
          </Button>
          <Button
            aria-label={t(uiMessages, temporary ? "uiReturnToConversation" : "uiCloseSessionList")}
            title={t(uiMessages, temporary ? "uiReturnToConversation" : "uiCloseSessionList")}
            disabled={saving}
            onClick={onClose}
          >
            {temporary ? <ArrowLeft size={16} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}
          </Button>
        </div>
        <span className="chat-focus-hint create-hint" aria-hidden="true">{t(uiMessages, "uiNewMainSession")}</span>
        <span className="chat-focus-hint close-hint" aria-hidden="true">{t(uiMessages, temporary ? "uiReturnToConversation" : "uiCloseSessionList")}</span>
      </header>
      <div className="session-search">
        <Search size={14} aria-hidden="true" />
        <input
          ref={searchRef}
          aria-label={t(uiMessages, "uiSearchSessions")}
          type="search"
          value={search}
          placeholder={t(uiMessages, "uiSearchSessionNameOrTask")}
          onChange={(event) => updateSearch(event.target.value)}
          onCompositionStart={() => { composingSearch.current = true; }}
          onCompositionEnd={() => { composingSearch.current = false; }}
          onKeyDown={(event) => {
            if (!saving && event.key === "Enter" && query && matchingRows.length === 1 && !composingSearch.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
              event.preventDefault();
              selectSession(matchingRows[0]!.id);
            }
          }}
        />
        {search && (
          <button
            type="button"
            aria-label={t(uiMessages, "uiClearSearch")}
            title={t(uiMessages, "uiClearSearch")}
            onClick={() => { updateSearch(""); searchRef.current?.focus(); }}
          >
            <X size={13} />
          </button>
        )}
      </div>
      <span className="chat-focus-hint clear-hint" aria-hidden="true">{t(uiMessages, "uiClearSearch")}</span>
      <div
        className="session-categories"
        hidden={!!query}
        role="tablist"
        aria-label={t(uiMessages, "uiSessionCategories")}
      >
        {(["main", "task"] as const).map((target) => (
          <button
            key={target}
            type="button"
            role="tab"
            id={`session-tab-${target}`}
            aria-selected={category === target}
            aria-controls="session-picker-list"
            tabIndex={category === target ? 0 : -1}
            disabled={saving}
            onClick={() => selectCategory(target)}
            onKeyDown={(event) => {
              if (saving || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
                return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? "main"
                  : event.key === "End"
                    ? "task"
                    : target === "main"
                      ? "task"
                      : "main";
              selectCategory(next);
              document.getElementById(`session-tab-${next}`)?.focus();
            }}
          >
            {target === "main" ? t(uiMessages, "uiMainConversations") : t(uiMessages, "uiTaskSessions")}
          </button>
        ))}
      </div>
      <div
        ref={listRef}
        className="session-picker-list"
        id="session-picker-list"
        role={query ? "region" : "tabpanel"}
        aria-label={query ? t(uiMessages, "uiSessionList") : undefined}
        aria-labelledby={query ? undefined : `session-tab-${category}`}
        tabIndex={0}
        onScroll={interaction.scroll}
      >
        {rows.map((row, index) => {
          const current = row.id === sessionId;
          const expanded = interaction.owner?.id === row.id;
          const busy = busyIds.has(row.id);
          const generating = pendingSuggestionId === row.id;
          const localError = suggestionError?.id === row.id ? suggestionError : undefined;
          return (
            <React.Fragment key={row.id}>
              {query && (index === 0 || rows[index - 1]!.target !== row.target) && <h3 className="session-result-heading">{row.target === "main" ? t(uiMessages, "uiMainConversations") : t(uiMessages, "uiTaskSessions")}</h3>}
              <div className={cn("session-row", current && "selected")} data-session-row={row.id} data-expanded={expanded || undefined}>
                {confirming === row.id ? <>
                  <div className="session-row-line session-delete-confirm" role="group" aria-label={t(uiMessages, "uiDeleteSession", { name: row.name })} aria-busy={deleting}>
                    <SessionAvatar session={row} />
                    <div className="session-delete-target">
                      <span className="session-row-name" title={`${row.name} · ${new Date(row.updatedAt).toLocaleString(locale)}`}>{row.name}</span>
                      <p id={`delete-warning-${row.id}`} role="alert">{t(uiMessages, "uiDeleteWarning")}</p>
                    </div>
                    <div className="session-delete-actions">
                      <SessionRowAction className="session-delete-button" label={t(uiMessages, "uiConfirmDelete", { name: row.name })}
                        hint={t(uiMessages, "uiConfirmDeleteHint")} aria-disabled={deleting} aria-describedby={`delete-warning-${row.id}`}
                        onClick={(event) => void confirmDelete(row.id, event.currentTarget)}><Check size={14} aria-hidden="true" /></SessionRowAction>
                      <SessionRowAction ref={cancelDeleteButton} label={t(uiMessages, "uiCancelDelete", { name: row.name })}
                        hint={t(uiMessages, "uiCancelDeleteHint")} aria-disabled={deleting} onClick={cancelDelete}><X size={14} aria-hidden="true" /></SessionRowAction>
                    </div>
                  </div>
                  {!!deleteError && <p className="session-row-feedback" role="alert">{deleteReason ? t(uiMessages, deleteReason) : t(uiMessages, "uiDeleteFailed", { error: presentError(locale, deleteError) })}</p>}
                </> : editing?.id === row.id ? <>
                  <div className="session-row-line session-rename-editor">
                    <SessionAvatar session={row} />
                    <div className="session-rename-field" data-invalid={!!renameError}>
                      <input ref={editInput} readOnly={saving} aria-label={t(uiMessages, "uiSessionName")} value={editing.value}
                        aria-invalid={!!renameError}
                        aria-describedby={renameError ? `rename-error-${row.id}` : editing.source === "suggest" ? `suggest-note-${row.id}` : undefined}
                        onChange={(event) => { setEditing({ ...editing, value: event.target.value }); setRenameError(""); }}
                        onCompositionStart={() => { composingName.current = true; }}
                        onCompositionEnd={() => { composingName.current = false; }}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing || composingName.current || event.nativeEvent.keyCode === 229) { event.stopPropagation(); return; }
                          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelRename(); }
                          if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); void saveRename(); }
                        }} />
                      <SessionRowAction variant="primary" className="session-rename-save" label={t(uiMessages, "uiSaveName")} disabled={saving} onClick={() => void saveRename()}><Check size={14} aria-hidden="true" /></SessionRowAction>
                      <SessionRowAction label={t(uiMessages, "uiCancelRename")} disabled={saving} onClick={cancelRename}><X size={14} aria-hidden="true" /></SessionRowAction>
                    </div>
                  </div>
                  {editing.source === "suggest" && !renameError && <p className="session-row-feedback suggestion-note" id={`suggest-note-${row.id}`} role="status">{t(uiMessages, "uiSuggestedNameNote")}</p>}
                  {renameError && <p className="session-row-feedback" id={`rename-error-${row.id}`} role="alert">{renameError}</p>}
                </> : <SessionRow row={row} current={current} expanded={expanded} busy={busy} copied={copiedId === row.id}
                  saving={saving} editing={!!editing} deleting={deleting} generating={generating} suggestionError={localError}
                  onOpen={openRow} onReveal={revealRow} onCopy={copyRow} onRename={renameRow} onSuggest={suggestRow} onDelete={deleteRow} />}
              </div>
            </React.Fragment>
          );
        })}
        {!rows.length && (
          <p className="session-empty" role="status">
            {query
              ? t(uiMessages, "uiNoMatchingSessionsClearThe")
              : t(uiMessages, "noSessions", { category: categoryLabel })}
            {query && (
              <button type="button" onClick={() => { updateSearch(""); searchRef.current?.focus(); }}>
                {t(uiMessages, "uiClearSearch") }
              </button>
            )}
          </p>
        )}
      </div>
      <div className="sr-only" role="status">
        {pendingSuggestionId ? t(uiMessages, "uiSuggestingNameHint") : ""}
      </div>
      <div className="session-copy-status sr-only" role="status">
        {copiedId ? t(uiMessages, "uiSessionIdCopied") : ""}
      </div>
      {copyError && <p className="session-copy-error" role="alert">{t(uiMessages, "uiSessionIdCopyFailed")}</p>}
      <div className="sr-only" role="status">{deletedNotice ? t(uiMessages, "uiSessionDeleted") : ""}</div>
      {interaction.tip && createPortal(<div className="session-details-tip" aria-hidden="true" data-above={interaction.tip.above}
        style={{ top: interaction.tip.top, left: interaction.tip.left ?? undefined, right: interaction.tip.right ?? undefined }}>{interaction.tip.text}</div>, document.body)}
    </aside>
  );
});

const SessionRow = memo(function SessionRow({ row, current, expanded, busy, copied, saving, editing, deleting,
  generating, suggestionError, onOpen, onReveal, onCopy, onRename, onSuggest, onDelete }: {
  row: ChatSession;
  current: boolean;
  expanded: boolean;
  busy: boolean;
  copied: boolean;
  saving: boolean;
  editing: boolean;
  deleting: boolean;
  generating: boolean;
  suggestionError?: { missingQuestion: boolean };
  onOpen(id: string, target: HTMLElement, detail: number): void;
  onReveal(id: string): void;
  onCopy(id: string): void;
  onRename(row: ChatSession): void;
  onSuggest(id: string, trigger: HTMLButtonElement): void;
  onDelete(id: string): void;
}) {
  const { t, locale } = useI18n();
  const { id, name, updatedAt } = row;
  const fullTime = useMemo(() => new Date(updatedAt).toLocaleString(locale), [updatedAt, locale]);
  const time = useMemo(() => sessionTime(updatedAt, locale), [updatedAt, locale]);
  const details = `${name} · ${fullTime}`;
  return <>
    <div className="session-row-line">
      <button type="button" className="session-row-open" data-session-id={id} aria-current={current ? "true" : undefined}
        data-session-details={details} title={details} disabled={saving}
        aria-label={[name, fullTime, busy ? t(uiMessages, "uiResponding") : null].filter(Boolean).join(" · ")}
        onContextMenu={event => event.preventDefault()}
        onClick={event => onOpen(id, event.currentTarget, event.detail)}>
        <SessionAvatar session={row} />
        <span className="session-row-name">{name}</span>
        <span className="session-row-meta">
          {busy && <span className="session-row-busy"><i className="thinking-dot" role="img" aria-label={t(uiMessages, "uiResponding")} /></span>}
          {current && <span className="session-current"><Check size={14} aria-hidden="true" /></span>}
        </span>
      </button>
      <button type="button" className="session-row-time" tabIndex={-1} hidden={expanded} title={fullTime}
        aria-label={t(uiMessages, "uiShowSessionActions", { name, time: fullTime })}
        onClick={() => onReveal(id)}>
        <time dateTime={updatedAt}>{time}</time>
      </button>
      <div className="session-row-actions" hidden={!expanded}>
        <SessionRowAction className={cn("session-row-copy", copied && "copied")}
          label={t(uiMessages, "uiCopySessionId", { name })} hint={t(uiMessages, copied ? "uiSessionIdCopied" : "uiCopyIdHint")}
          onClick={() => onCopy(id)}>
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        </SessionRowAction>
        <SessionRowAction id={`rename-${id}`} className="session-row-rename"
          label={t(uiMessages, "uiRenameSession", { name })} hint={t(uiMessages, "uiRenameHint")} disabled={saving}
          onClick={() => onRename(row)}><Pencil size={14} aria-hidden="true" /></SessionRowAction>
        {row.target === "main" && <><SessionRowAction id={`suggest-${id}`} className="session-row-suggest"
          label={t(uiMessages, generating ? "uiSuggestingName" : "uiSuggestName", { name })}
          hint={t(uiMessages, generating ? "uiSuggestingNameHint" : "uiSuggestNameHint")}
          disabled={saving || editing} aria-disabled={generating} aria-busy={generating}
          aria-describedby={suggestionError ? `suggest-error-${id}` : undefined}
          onClick={event => onSuggest(id, event.currentTarget)}>
          {generating ? <LoaderCircle size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
        </SessionRowAction>
        <SessionRowAction id={`delete-${id}`} className="session-delete-button" label={t(uiMessages, "uiDeleteSession", { name })}
          hint={t(uiMessages, "uiDeleteHint")} disabled={deleting} onClick={() => onDelete(id)}><Trash2 size={14} aria-hidden="true" /></SessionRowAction></>}
      </div>
    </div>
    {suggestionError && <p className="session-row-feedback" id={`suggest-error-${id}`} role="alert">
      {t(uiMessages, suggestionError.missingQuestion ? "uiSuggestNameUnavailable" : "uiSuggestNameFailed")}
    </p>}
  </>;
});

const isMacPlatform = () =>
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || "") ||
  /Macintosh|Mac OS X/.test(navigator.userAgent || "");
const newMainShortcut = (mac: boolean) =>
  mac ? "⌘ + ⌥ + N" : "Ctrl + Alt + N";
function isModalDialog(dialog: Element) {
  if (dialog.getAttribute("aria-modal") === "true") return true;
  if (dialog.getAttribute("aria-modal") === "false") return false;
  // Radix modal content (both the shared Sheet and direct Dialog.Content)
  // hides every sibling with aria-hidden and renders an Overlay, but does not
  // expose aria-modal. A non-modal dialog leaves its siblings interactive.
  return dialog.getAttribute("data-state") === "open" &&
    Array.from(dialog.parentElement?.children ?? []).some(
      (sibling) => sibling !== dialog && sibling.getAttribute("aria-hidden") === "true",
    );
}
function hasBlockingModal() {
  if (
    Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).some(
      isModalDialog,
    )
  ) return true;
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).some(
    (dialog) => {
      try {
        return dialog.matches(":modal");
      } catch {
        // Older engines cannot report :modal; every native dialog in this app is modal.
        return true;
      }
    },
  );
}
function focusChat() {
  requestAnimationFrame(() => {
    const editor = document.getElementById("chat-draft");
    if (!editor?.getClientRects().length || hasBlockingModal()) return;
    editor.focus({ preventScroll: true });
  });
}
class FileReadError extends Error {}
function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () =>
      reject(new FileReadError(file.name));
    reader.readAsDataURL(file);
  });
}
function DraftPreview({
  item,
  onRemove,
}: {
  item: DraftFile;
  onRemove(): void;
}) {
  const { t, locale } = useI18n();
  const [url, setUrl] = useState<string>();
  const image = attachmentKind(item.file.name, item.file.type) === "image";
  useEffect(() => {
    if (!image) return;
    const next = URL.createObjectURL(item.file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [item.file, image]);
  return (
    <div className={cn("draft-file", image && "draft-image")}>
      {image ? (
        <img src={url} alt={item.file.name} />
      ) : (
        <FileText size={20} aria-hidden="true" />
      )}
      <div className="file-info">
        <strong title={item.file.name}>{item.file.name}</strong>
        <small>
          {image ? t(uiMessages, "uiImage") : item.file.name.split(".").at(-1)?.toUpperCase()} ·{" "}
          {sizeLabel(item.file.size, locale)}
        </small>
      </div>
      <Button
        type="button"
        aria-label={`${t(uiMessages, "uiRemoveAttachment")} ${item.file.name}`}
        title={t(uiMessages, "uiRemoveAttachment")}
        onClick={onRemove}
      >
        <X size={14} />
      </Button>
    </div>
  );
}
function ImageAttachmentDialog({ file, trigger, onClose }: {
  file: Attachment;
  trigger: HTMLButtonElement | null;
  onClose(): void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    dialog.current?.showModal();
    closeButton.current?.focus({ preventScroll: true });
  }, []);

  const close = () => {
    dialog.current?.close();
    onClose();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  };

  return <dialog
    ref={dialog}
    className="image-attachment-dialog"
    aria-label={file.name}
    onCancel={(event) => {
      event.preventDefault();
      close();
    }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
        close();
      }
    }}
  >
    <DialogHeader title={<h2 title={file.name}>{file.name}</h2>}>
      <DialogCloseButton ref={closeButton} label={t(uiMessages, "closeImagePreview")} onClick={close} />
    </DialogHeader>
    <div className="image-attachment-body">
      {failed ? <p role="alert">{t(uiMessages, "imagePreviewFailed")}</p> : <img src={fileUrl(file)} alt={file.name} onError={() => setFailed(true)} />}
    </div>
  </dialog>;
}
function Attachments({
  files,
  compact = false,
}: {
  files: Attachment[];
  compact?: boolean;
}) {
  const { t, locale } = useI18n();
  const [preview, setPreview] = useState<{ file: Attachment; trigger: HTMLButtonElement } | null>(null);
  if (!files.length) return null;
  return (
    <div
      className={cn("sent-attachments", compact && "compact")}
      aria-label={compact ? t(uiMessages, "uiGoalReferences") : t(uiMessages, "uiMessageAttachments")}
    >
      {files.map((file) => {
        const image = imageMimeTypes.includes(file.mimeType);
        const info = <span className="file-info"><strong title={file.name}>{file.name}</strong><small>{image ? t(uiMessages, "uiImage") : t(uiMessages, "uiTextCode")} · {sizeLabel(file.size, locale)}</small></span>;
        return image && !compact ? <button key={file.id} type="button" className="sent-file sent-image" aria-label={`${t(uiMessages, "uiViewImage")} ${file.name}`} onClick={(event) => setPreview({ file, trigger: event.currentTarget })}>
          <img src={fileUrl(file)} alt={file.name} loading="lazy" />{info}</button> :
          <a key={file.id} className="sent-file" href={fileUrl(file)} target="_blank" rel="noreferrer" aria-label={`${t(uiMessages, image ? "uiViewImage" : "uiDownloadAttachment")} ${file.name}`}><FileText size={17} aria-hidden="true" />{info}</a>;
      })}
      {preview && <ImageAttachmentDialog file={preview.file} trigger={preview.trigger} onClose={() => setPreview(null)} />}
    </div>
  );
}

type EmbeddedReviewChat = {
  taskId: string;
  sessionId: string;
  revision: number | null;
  current: boolean;
  canRequest: boolean;
  isSelected(revision: number): boolean;
};
const emptyMessages: Message[] = [];
const emptyReferences: ChatReference[] = [];
const emptyFiles: DraftFile[] = [];

export const Chat = memo(function Chat({ data, visible, source, onSourceDone, review }: {
  data: Snapshot;
  visible: boolean;
  source?: { sessionId: string; messageId: string } | null;
  onSourceDone?(ok: boolean): void;
  review?: EmbeddedReviewChat;
}) {
  const { t, locale } = useI18n();
  const query = useQueryClient();
  const ui = useUI.getInitialState(); // Commands only; view data uses narrow subscriptions below.
  const { selection, view, lastWork, temporaryOpen } = useUI(useShallow(state => ({
    selection: review?.sessionId ?? state.sessionId, view: state.view, lastWork: state.lastWork, temporaryOpen: !review && state.showSessions,
  })));
  const models = useModelConfiguration();
  const reviewTaskId = review?.taskId;
  const session = useMemo(() => selection
    ? data.sessions.find(row => row.id === selection && (!reviewTaskId || (row.target === "task" && row.taskId === reviewTaskId)))
    : data.sessions[0], [data.sessions, selection, reviewTaskId]);
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  const temporarySessions = view !== "chat" || viewport.width <= 760;
  const [standaloneSessions, setStandaloneSessions] = useState(true);
  const showSessions = !review && (temporarySessions ? temporaryOpen : standaloneSessions);
  const sessionTrigger = useRef<HTMLButtonElement>(null);
  const task = useMemo(() => data.tasks.find(row => row.id === session?.taskId), [data.tasks, session?.taskId]);
  const busy = useMemo(() => !!session && data.busySessionIds.includes(session.id), [session?.id, data.busySessionIds]);
  const taskRunning = !!task && ["running", "pausing"].includes(task.status);
  const history = useMessages(session?.id ?? null),
    messages = history.data ?? emptyMessages;
  const sessionId = session?.id ?? "";
  const skillActions = useMainSkillActions(!review && session?.target === "main" ? sessionId : null);
  const { segmentId, anchorUserMessageId, createdAt, legacyMessageId } = useUI(useShallow(state => {
    const activity = state.replyActivities[sessionId];
    const segment = activity?.status === "running" ? activity.segment : undefined;
    return { segmentId: segment?.id, anchorUserMessageId: segment?.anchorUserMessageId, createdAt: segment?.createdAt,
      legacyMessageId: !segment && activity?.status === "running" ? state.pendingReplyMessages[sessionId]?.id : undefined };
  }));
  const settings = useMainSettings(session?.target === "main");
  const deck = useRef<HTMLElement>(null),
    input = useRef<HTMLDivElement>(null),
    fileInput = useRef<HTMLInputElement>(null),
    messageList = useRef<HTMLDivElement>(null);
  const inFlight = useRef(new Set<string>());
  const creatingMainRef = useRef(false);
  const composing = useRef(false);
  const initiallyPositioned = useRef(false);
  const following = useRef(true);
  const [reviewSending, setReviewSending] = useState(false);
  const reviewInFlight = useRef(false);
  const [reviewError, setReviewError] = useState<{ revision: number; error: unknown } | null>(null);
  const [sending, setSending] = useState(new Set<string>()),
    [creatingMain, setCreatingMain] = useState(false),
    [draggingFiles, setDraggingFiles] = useState(false);
  const [inputExpanded, setInputExpanded] = useState(false);
  const [renameSaving, setRenameSaving] = useState(false);
  const sessionMode = view === "chat" ? (viewport.width <= 760 ? "narrow" : "standalone") : "split";
  const previousSessionMode = useRef(sessionMode);
  useLayoutEffect(() => {
    if (review) return;
    if (!visible || previousSessionMode.current !== sessionMode) ui.set({ showSessions: false });
    previousSessionMode.current = sessionMode;
  }, [review, visible, sessionMode]);
  const { draft, references, files, error } = useUI(useShallow(state => ({
    draft: state.drafts[sessionId] ?? "",
    references: state.references[sessionId] ?? emptyReferences,
    files: state.files[sessionId] ?? emptyFiles,
    error: state.chatErrors[sessionId],
  })));
  const setMessageError = useCallback((id: string, value: string | import("../state").ChatError, code?: string) => {
    if (!isDeletedSession(query, id)) useUI.getState().chatError(id, value, code);
  }, [query]);
  const setError = (value: string | import("../state").ChatError, id = sessionId, code?: string) => setMessageError(id, value, code);
  const historyIndex = useMemo(() => indexChatHistory(messages), [messages]);
  const byTask = useMemo(() => new Map(data.tasks.map(task => [task.id, task])), [data.tasks]);
  const pendingMain = useMemo(() => new Set(data.pendingMainActionIds), [data.pendingMainActionIds]);
  const displayed = useMemo(() => {
    let rows = messages;
    if (segmentId && anchorUserMessageId !== undefined && createdAt !== undefined && !historyIndex.byId.has(segmentId))
      rows = [...messages, chatReplyPlaceholder(sessionId, { id: segmentId, anchorUserMessageId, createdAt })];
    else if (legacyMessageId && source?.messageId !== legacyMessageId)
      rows = messages.filter(row => row.id !== legacyMessageId);
    return session?.target === "main" ? orderChatHistory(rows) : rows;
  }, [messages, historyIndex, sessionId, session?.target, segmentId, anchorUserMessageId, createdAt, legacyMessageId, source?.messageId]);
  const targetName = task ? `TaskLead · ${short(task.id)}` : "Main";
  const canAnswer = review ? review.canRequest && !reviewSending : task?.status !== "pending_review";
  const historyRows = useMemo(() => displayed.map(message => (
    <ChatMessage key={message.id} message={message} live={message.id === segmentId}
      durable={historyIndex.byId.has(message.id)} senderName={targetName}
      pending={!review && (session?.target === "main" ? pendingMain.has(message.id) : session?.pendingProposal?.id === message.proposal?.id)}
      questionPending={session?.target === "main" ? pendingMain.has(message.id) : session?.pendingQuestionId === message.id && canAnswer}
      answer={historyIndex.answers.get(message.id)} replyQuestion={message.replyToQuestionId ? historyIndex.questions.get(message.replyToQuestionId) : undefined}
      task={message.taskId ? byTask.get(message.taskId) : undefined}
      showDelivery={!review && (message.role === "assistant" || !historyIndex.assistantDeliveries.has(message.taskId))}
      onMessageError={setMessageError} />
  )), [displayed, targetName, !!review, session?.target, session?.pendingProposal?.id, session?.pendingQuestionId,
    canAnswer, pendingMain, historyIndex, byTask, setMessageError, segmentId]);
  const skillActionsAfter = useMemo(() => {
    const groups = new Map<string, MainSkillActionCard[]>();
    if (review || session?.target !== "main") return groups;
    for (const card of skillActions.data ?? []) {
      if (card.sessionId !== sessionId || historyIndex.byId.get(card.requestId)?.role !== "user") continue;
      const group = groups.get(card.requestId) ?? [];
      group.push(card);
      groups.set(card.requestId, group);
    }
    return groups;
  }, [historyIndex, review, session?.target, sessionId, skillActions.data]);
  useLayoutEffect(() => setInputExpanded(false), [sessionId]);
  useLayoutEffect(() => {
    const editor = input.current;
    if (!editor) return;
    const measure = () => {
      editor.style.height = "0px";
      editor.style.height = `${Math.max(inputExpanded ? 96 : 24, editor.scrollHeight)}px`;
    };
    measure();
    let width = editor.getBoundingClientRect().width;
    const observer = new ResizeObserver(() => {
      const nextWidth = editor.getBoundingClientRect().width;
      if (nextWidth !== width) {
        width = nextWidth;
        measure();
      }
    });
    observer.observe(editor);
    return () => observer.disconnect();
  }, [draft, inputExpanded, sessionId, viewport.height]);
  useLayoutEffect(() => {
    const list = messageList.current;
    if (source && visible && sessionId === source.sessionId && list && history.isSuccess) {
      const target = Array.from(list.querySelectorAll<HTMLElement>("[data-message-id]"))
        .find(node => node.dataset.messageId === source.messageId);
      if (target) {
        following.current = false;
        initiallyPositioned.current = true;
        target.scrollIntoView({ block: "center" });
        target.focus({ preventScroll: true });
        if (session?.target === "main" && document.activeElement === target && !target.dataset.landing) {
          target.dataset.landing = "true";
          target.addEventListener("blur", () => { delete target.dataset.landing; }, { once: true });
        }
        onSourceDone?.(true);
      } else onSourceDone?.(false);
      return;
    }
    if (!source && visible && list && history.isSuccess && (!initiallyPositioned.current || (review && following.current))) {
      list.scrollTop = list.scrollHeight;
      initiallyPositioned.current = true;
    }
  }, [source, visible, history.isSuccess, sessionId, showSessions]);
  // A descendant follows the selected stream after it commits, without
  // requiring each painted fragment to render the composer or history.
  const followBottom = useCallback(() => {
    if (!source && following.current && messageList.current && visible)
      messageList.current.scrollTop = messageList.current.scrollHeight;
  }, [source, visible]);
  useEffect(() => {
    if (session?.target === "main")
      void query.invalidateQueries({ queryKey: ["main-settings"] });
  }, [sessionId]);
  useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    if (review) return;
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
    };
  }, [!!review]);
  const send = useMutation({
    mutationFn: async (value: {
      sessionId: string;
      content: string;
      files: DraftFile[];
      references: ChatReference[];
    }) => {
      const attachments: AttachmentInput[] = await Promise.all(
        value.files.map(async ({ file }) => ({
          name: file.name,
          mimeType: file.type,
          data: await encodeFile(file),
        })),
      );
      const leading = value.content.length - value.content.trimStart().length;
      return api<{ message?: Message }>(`/api/sessions/${value.sessionId}/messages`, {
        content: value.content.trim(),
        attachments,
        references: value.references.map((ref) => ({ ...ref, start: ref.start - leading, end: ref.end - leading })),
      });
    },
    onSuccess: (result, value) => {
      if (isDeletedSession(query, value.sessionId)) return;
      if (result?.message?.sessionId === value.sessionId) cacheAcceptedMessage(query, result.message);
      ui.sent(
        value.sessionId,
        value.content,
        value.files.map((file) => file.id),
        value.references,
      );
      setError("", value.sessionId);
      void query.invalidateQueries({ queryKey: ["messages", value.sessionId] });
      void query.invalidateQueries({ queryKey: ["snapshot"] });
    },
    onError: (error, value) => {
      if (isDeletedSession(query, value.sessionId)) return;
      const configurationError = error instanceof ApiError && isModelConfigurationError(error.code);
      const message: import("../state").ChatError =
        configurationError || (error instanceof ApiError && error.status < 500)
          ? { kind: "raw", value: error }
          : error instanceof FileReadError
            ? { kind: "fileRead", value: error.message }
            : { kind: "ambiguous", value: error.message };
      setError(message, value.sessionId);
      if (configurationError) { models.openSettings(); void models.query.refetch(); }
      void query.invalidateQueries({ queryKey: ["messages", value.sessionId] });
    },
    onSettled: (_result, _error, value) => {
      inFlight.current.delete(value.sessionId);
      setSending(new Set(inFlight.current));
    },
  });
  const preference = useMutation({
    mutationFn: (value: { level: ThinkingLevel; sessionId: string }) =>
      api<MainSettings>("/api/main/settings", { thinkingLevel: value.level }),
    onSuccess: (value, variables) => {
      query.setQueryData(["main-settings"], value);
      setError("", variables.sessionId);
    },
    onError: (error, value) => setError({ kind: "raw", value: error }, value.sessionId),
  });
  const makeMain = async (commandDraft?: { sessionId: string; content: string }) => {
    // Ref check keeps every entry (button, picker, /new, shortcut) single-flight
    // even before React applies the disabled state.
    if (creatingMainRef.current) return;
    creatingMainRef.current = true;
    setCreatingMain(true);
    try {
      const next = await api<ChatSession>("/api/sessions", {});
      cacheSession(query, next);
      if (commandDraft) {
        const state = useUI.getState();
        if (!isDeletedSession(query, commandDraft.sessionId) && state.drafts[commandDraft.sessionId] === commandDraft.content &&
          !(state.references[commandDraft.sessionId] ?? []).length && !(state.files[commandDraft.sessionId] ?? []).length)
          ui.editDraft(commandDraft.sessionId, "", []);
      }
      ui.set({ sessionId: next.id, showSessions: false });
      await query.invalidateQueries({ queryKey: ["snapshot"] });
      focusChat();
    } catch (error) {
      setError({ kind: "raw", value: error });
    } finally {
      creatingMainRef.current = false;
      setCreatingMain(false);
    }
  };
  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!sessionId || renameSaving) return;
    if (event.code !== "KeyN" && event.key.toLowerCase() !== "n") return;
    const primary = isMacPlatform()
      ? event.metaKey && !event.ctrlKey
      : event.ctrlKey && !event.metaKey;
    if (!primary || !event.altKey || event.shiftKey) return;
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229 ||
      composing.current ||
      event.getModifierState("AltGraph")
    ) return;
    if (hasBlockingModal()) return;
    event.preventDefault();
    if (creatingMainRef.current) return;
    void makeMain();
  });
  useEffect(() => {
    if (!visible || review) return;
    const startComposing = () => { composing.current = true; };
    const endComposing = () => { composing.current = false; };
    document.addEventListener("compositionstart", startComposing, true);
    document.addEventListener("compositionend", endComposing, true);
    window.addEventListener("blur", endComposing);
    window.addEventListener("keydown", shortcut);
    return () => {
      // A composition that ends after the Chat hides is no longer observed;
      // reset here so reopening Chat does not leave the shortcut locked.
      composing.current = false;
      document.removeEventListener("compositionstart", startComposing, true);
      document.removeEventListener("compositionend", endComposing, true);
      window.removeEventListener("blur", endComposing);
      window.removeEventListener("keydown", shortcut);
    };
  }, [visible, !!review]);
  const closeSessions = useCurrentCallback(() => {
    if (renameSaving) return;
    if (temporarySessions) ui.set({ showSessions: false }); else setStandaloneSessions(false);
    requestAnimationFrame(() => sessionTrigger.current?.focus());
  });
  const chooseSession = useCurrentCallback((id: string) => {
    ui.set({ sessionId: id, ...(temporarySessions ? { showSessions: false } : {}) });
    if (temporarySessions) requestAnimationFrame(() => sessionTrigger.current?.focus());
  });
  const createFromPicker = useCurrentCallback(() => { void makeMain(); });
  const closeSessionsOnEscape = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" && showSessions && (event.target === sessionTrigger.current || (event.target as HTMLElement).closest('.session-picker')) && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
      event.preventDefault();
      event.stopPropagation();
      closeSessions();
    }
  };
  const picker = showSessions && <SessionPicker key={sessionMode} visible={visible} temporary={temporarySessions}
    sessionId={session?.id ?? selection} sessionTarget={session?.target ?? "main"} sessions={data.sessions}
    busySessionIds={data.busySessionIds} creatingMain={creatingMain} onClose={closeSessions} onSavingChange={setRenameSaving}
    onCreate={createFromPicker} onSelect={chooseSession} />;
  const deckClass = cn("command-deck", "docked-chat", review && "review-chat-deck", showSessions && "sessions-open", temporarySessions && "sessions-temporary", draggingFiles && "dragging-files");
  // After deletion the server-selected Main may not yet be in the snapshot.
  // Keep the open picker mounted while Chat waits for that session's data.
  if (!session) return picker ? <section ref={deck} className={deckClass} aria-label={t(uiMessages, "uiChatConsole")} onKeyDown={closeSessionsOnEscape}>{picker}</section> : null;
  const headerTargetName = session.target === "task" ? `TaskLead${session.taskId ? ` · ${short(session.taskId)}` : ""}` : "Main";
  const addFiles = (selected: File[]) => {
    const accepted: DraftFile[] = [],
      errors: Array<{ name: string; reason: "uiOnlyImagesUTF8Text" | "uiAtMost5AttachmentsPer" | "uiImagesMustNotExceed5" | "uiTextFilesMustNotExceed" | "uiTotalAttachmentSizeMustNot" }> = [];
    const current = useUI.getState().files[session.id] ?? [];
    let total = current.reduce((sum, item) => sum + item.file.size, 0);
    for (const file of selected) {
      const kind = attachmentKind(file.name, file.type);
      let reason: typeof errors[number]["reason"] | null = !kind ? "uiOnlyImagesUTF8Text" : null;
      if (current.length + accepted.length >= attachmentLimits.count)
        reason = "uiAtMost5AttachmentsPer";
      else if (
        file.size >
        (kind === "image"
          ? attachmentLimits.imageBytes
          : attachmentLimits.textBytes)
      )
        reason =
          kind === "image" ? "uiImagesMustNotExceed5" : "uiTextFilesMustNotExceed";
      else if (total + file.size > attachmentLimits.totalBytes)
        reason = "uiTotalAttachmentSizeMustNot";
      if (reason) {
        errors.push({ name: file.name, reason });
        continue;
      }
      total += file.size;
      accepted.push({ id: crypto.randomUUID(), file });
    }
    if (accepted.length) ui.addFiles(session.id, accepted);
    setError(errors.length ? { kind: "files", value: errors } : "");
  };
  const openTaskReview = () => {
    if (!task) return;
    ui.set({ selectedTask: task.id, reviewEntry: { taskId: task.id, revision: task.deliverySummary?.revision } });
  };
  const hasRichDraft = !!(references.length || files.length);
  const submitReview = async () => {
    if (!review?.canRequest || review.revision === null || !review.isSelected(review.revision) || !visible ||
        reviewInFlight.current || !useUI.getState().eventsConnected) return;
    const { taskId, revision } = review;
    const state = useUI.getState();
    const text = state.drafts[session.id] ?? "";
    if (!text.trim() || text.trim().length > 50_000 || state.references[session.id]?.length || state.files[session.id]?.length) return;
    const latestTask = query.getQueryData<Snapshot>(["snapshot"])?.tasks.find(row => row.id === taskId);
    const detail = query.getQueryState<DeliveryDetail>([...taskDeliveriesKey(taskId), revision]);
    if (state.selectedTask !== taskId || latestTask?.status !== "pending_review" || latestTask.deliverySummary?.revision !== revision || latestTask.deletedAt ||
        detail?.status !== "success" || detail.fetchStatus !== "idle" || detail.isInvalidated ||
        !detail.data?.current || !detail.data.review?.canRequest) return;
    reviewInFlight.current = true;
    setReviewSending(true);
    setReviewError(null);
    try {
      const result = await requestVersionedReview(taskId, revision, { kind: "message", content: text.trim() });
      if (result?.accepted !== true || result.revision !== revision) throw new Error();
      ui.sent(session.id, text, []);
    } catch (error) {
      setReviewError({ revision, error });
    } finally {
      try {
        // An unclear write is reconciled by reading; never replay or switch revision.
        await Promise.allSettled([
          refreshTaskDeliveries(query, taskId),
          query.invalidateQueries({ queryKey: ["messages", session.id] }),
          query.invalidateQueries({ queryKey: ["task", taskId] }),
          query.invalidateQueries({ queryKey: ["snapshot"] }),
        ]);
      } finally { reviewInFlight.current = false; setReviewSending(false); }
    }
  };
  const submit = () => {
    const state = useUI.getState(),
      content = state.drafts[session.id] ?? "",
      pending = state.files[session.id] ?? [],
      refs = state.references[session.id] ?? [];
    if (
      review || task?.status === "pending_review" || creatingMain ||
      inFlight.current.has(session.id) ||
      (!content.trim() && !pending.length)
    )
      return;
    const command = content.match(/^\/(new|resume|model|thinking)(?:\s|$)/)?.[1];
    if (command && (session.target === "main" || command === "resume" || command === "model")) {
      runCommand(command);
      return;
    }
    const role = session.target === "main" ? "main" : "taskLead";
    if (!busy && models.query.data && !models.query.data.effective[role].configured) {
      models.openSettings(input.current ?? undefined);
      return;
    }
    inFlight.current.add(session.id);
    setSending(new Set(inFlight.current));
    send.mutate({ sessionId: session.id, content, files: pending, references: refs });
  };
  const stop = async () => {
    try {
      if (task && taskRunning) {
        await api(`/api/tasks/${task.id}/pause`, {});
        if (useUI.getState().sessionId === session.id)
          ui.set({ sessionId: availableMain(query, task.originMainSessionId) });
      } else await api(`/api/sessions/${session.id}/stop`, {});
      clearStoppedChat(query, session.id);
    } catch (error) {
      setError({ kind: "raw", value: error });
    }
  };
  const runCommand = (command: string) => {
    const state = useUI.getState();
    const content = state.drafts[session.id] ?? "";
    if (!/^\/[a-z]+$/.test(content.trim()) || (state.references[session.id] ?? []).length || (state.files[session.id] ?? []).length) {
      setError({ kind: "key", value: "uiThisCommandMustBeRun" });
      return;
    }
    if (command === "thinking") {
      const control = deck.current?.querySelector<HTMLButtonElement>(".thinking-control");
      if (!control || control.disabled || control.getAttribute("aria-disabled") === "true") { setError({ kind: "key", value: "uiTheCurrentModelCannotAdjust" }); return; }
      control.click();
    } else if (command === "resume") { if (temporarySessions) ui.set({ showSessions: true }); else setStandaloneSessions(true); requestAnimationFrame(() => deck.current?.querySelector<HTMLInputElement>('.session-search input')?.focus()); }
    else if (command === "model") models.openSettings(input.current ?? undefined);
    else if (command === "new") { setError(""); void makeMain({ sessionId: session.id, content }); return; }
    ui.editDraft(session.id, "", []);
    setError("");
  };
  const mainSettings = settings.data;
  const mac = isMacPlatform();
  const newMainHint = t(uiMessages, "uiNewMainShortcutHint", {
    shortcut: newMainShortcut(mac),
  });
  const attachmentControl = <><input
              ref={fileInput}
              type="file"
              multiple
              className="sr-only"
              tabIndex={-1}
              aria-label={t(uiMessages, "uiSelectAttachments")}
              onChange={(event) => {
                addFiles(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
            /><Button
              type="button"
              className="attach-button"
              aria-label={t(uiMessages, "uiChooseFiles")}
              title={t(uiMessages, "uiUpTo5AttachmentsImages")}
              disabled={creatingMain}
              onClick={() => fileInput.current?.click()}
            >
              <Paperclip size={16} />
            </Button></>;
  const thinkingControl = session.target === "main" ? (<ThinkingMenu
                key={session.id}
                settings={mainSettings}
                pending={settings.isPending || preference.isPending}
                unavailable={!!settings.error}
                onOpen={() => { void settings.refetch({ cancelRefetch: false }); }}
                onChange={(level) => {
                  if (
                    !preference.isPending &&
                    mainSettings?.thinkingLevel !== level
                  )
                    preference.mutate({ level, sessionId: session.id });
                }}
              />) : null;
  return (
    <section
      ref={deck}
      className={deckClass}
      data-session-target={session.target}
      data-review-session={review ? session.id : undefined}
      data-review-chat-version={review?.revision ?? undefined}
      aria-label={t(uiMessages, "uiChatConsole")}
      onDragOver={(event) => {
        if (!review && event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDraggingFiles(true);
        }
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDraggingFiles(false);
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length) {
          event.preventDefault();
          if (!review) addFiles(Array.from(event.dataTransfer.files));
        }
        setDraggingFiles(false);
      }}
      onKeyDown={closeSessionsOnEscape}
    >
      {picker}
      <div className="deck-head">
        {review ? <div className="deck-identity">
          <SessionAvatar session={session} /><span className="deck-context"><b title={session.name}>{session.name}</b><span className="deck-meta"><span className="deck-recipient" title={headerTargetName}>{headerTargetName}</span>{busy && <span className="deck-activity"><i className="thinking-dot" aria-hidden="true" /><span>{t(uiMessages, "uiResponding")}</span></span>}</span></span>
        </div> : <button ref={sessionTrigger} type="button" className="deck-identity session-trigger" title={session.name} aria-label={`${t(uiMessages, "uiSessionList")}: ${session.name}`} aria-expanded={showSessions} aria-controls="chat-sessions" disabled={renameSaving} onClick={() => temporarySessions ? ui.set({ showSessions: !showSessions }) : setStandaloneSessions(!showSessions)}>
          <SessionAvatar session={session} />
          <span className="deck-context">
            <b title={session.name}>{session.name}</b>
            <span className="deck-meta">
              <span className="deck-recipient" title={headerTargetName}>{headerTargetName}</span>
              {busy && (
                <span className="deck-activity" title={t(uiMessages, "uiResponding")}>
                  <i className="thinking-dot" aria-hidden="true" />
                  <span>{t(uiMessages, "uiResponding")}</span>
                </span>
              )}
            </span>
          </span>
          <ChevronDown size={14} aria-hidden="true" className={showSessions ? "session-chevron-open" : undefined} />
        </button>}
        {!review && <><div className="deck-controls">
          {session.target === "main" && <SessionMemory key={session.id} sessionId={session.id} name={session.name} />}
          {viewport.width >= 970 && viewport.height >= 360 && (() => {
            const label = t(workspaceMessages, view === "chat" ? (lastWork === "memory" ? "splitMemory" : lastWork === "files" ? "splitFiles" : lastWork === "evolution" ? "splitEvolution" : "splitBoard") : "exitSplit");
            return <Button className="split-toggle" aria-label={label} title={label} onClick={() => view === "chat" ? ui.set({ view: lastWork, split: true }) : ui.set({ split: false })}>
              {view === "chat" ? <PanelLeftOpen size={15} aria-hidden="true" /> : <PanelLeftClose size={15} aria-hidden="true" />}
            </Button>;
          })()}
          <Button
            className="new-main-button"
            aria-label={t(uiMessages, "uiNewMainSession")}
            aria-keyshortcuts={mac ? "Meta+Alt+N" : "Control+Alt+N"}
            title={newMainHint}
            disabled={creatingMain || renameSaving}
            onClick={() => void makeMain()}
          >
            <SquarePen size={16} aria-hidden="true" />
          </Button>

        </div>
        <span className="chat-focus-hint split-hint" aria-hidden="true">{t(workspaceMessages, view === "chat" ? (lastWork === "memory" ? "splitMemory" : lastWork === "files" ? "splitFiles" : lastWork === "evolution" ? "splitEvolution" : "splitBoard") : "exitSplit")}</span>
        <span className="chat-focus-hint new-main-hint" aria-hidden="true">{newMainHint}</span>
        <span className="chat-focus-hint list-hint" aria-hidden="true">{t(uiMessages, "uiSessionList")}</span></>}
      </div>
        <div className="chat-body">
          <div ref={messageList} className="messages" tabIndex={review ? 0 : undefined} aria-label={t(uiMessages, "uiChatMessages")} onScroll={event => { const node = event.currentTarget; if (visible && node.clientHeight > 0) following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 8; }}>
            {history.isPending ? (
              <p className="chat-notice" role="status">
                {t(uiMessages, "uiLoadingMessages")}
              </p>
            ) : history.error ? (
              <p className="chat-notice" role="alert">
                {t(uiMessages, "historyFailed", { error: presentError(locale, history.error) })}
                <Button size="small" onClick={() => void history.refetch()}>
                  {t(uiMessages, "uiRetry") }
                </Button>
              </p>
            ) : (
              !messages.length && (
                <div className="empty-chat">
                  <SessionAvatar session={session} />
                  <h3>{task ? t(uiMessages, "uiTalkToTaskLead") : t(uiMessages, "uiStartWithADeliveryGoal")}</h3>
                  <p>
                    {task
                      ? t(uiMessages, "uiAskAboutProgressOrAdjust")
                      : t(uiMessages, "uiDescribeYourGoalAndOptionally")}
                  </p>
                </div>
              )
            )}
            {historyRows.map((row, index) => <React.Fragment key={row.key}>
              {row}
              {skillActionsAfter.get(displayed[index]!.id)?.map(card => <MainSkillAction key={card.id} card={card}
                readError={skillActions.isError} recheck={() => void skillActions.refetch()} />)}
            </React.Fragment>)}
            {session.target === "main" && skillActions.isError && !skillActions.data?.length && <p className="chat-notice" role="alert">
              {t(skillActionMessages, "readError")}{" "}
              <Button type="button" size="small" onClick={() => void skillActions.refetch()}>{t(skillActionMessages, "recheck")}</Button>
            </p>}
            {session.target === "main" && <ChatMemoryProposals key={session.id} sessionId={session.id} />}
            {!segmentId && <LegacyReply sessionId={session.id} busy={busy} senderName={targetName} />}
            <ChatFollowBottom sessionId={session.id} messageCount={messages.length + (skillActions.data?.length ?? 0)} showSessions={showSessions} follow={followBottom} />
          </div>
        </div>
      {!review && error?.message && (
        <div className="chat-error" role="alert">
          <span>{typeof error.message === "string" ? error.message : error.message.kind === "raw" ? presentError(locale, error.message.value) : error.message.kind === "ambiguous" ? `${t(m, "ambiguous")} ${error.message.value}` : error.message.kind === "fileRead" ? t(uiMessages, "fileReadFailed", { name: error.message.value }) : error.message.kind === "key" ? t(uiMessages, error.message.value) : error.message.value.map((item) => `${item.name}：${t(uiMessages, item.reason)}`).join("；")}</span>
          {isModelConfigurationError(error.code) && (
            <Button type="button" size="small" variant="outline" onClick={(event) => models.openSettings(event.currentTarget)}>
              {t(uiMessages, "uiConfigureModel") }
            </Button>
          )}
          <Button aria-label={t(uiMessages, "uiDismissError")} onClick={() => setError("")}>
            <X size={14} />
          </Button>
        </div>
      )}
      {review ? (review.current && review.revision !== null ? <form className="composer review-chat-composer" onSubmit={event => { event.preventDefault(); void submitReview(); }}>
        <label className="review-chat-version">{t(reviewMessages, "messageForVersion", { version: review.revision })}
          <textarea aria-label={t(m, "input")} rows={2} maxLength={50_000} value={draft} readOnly={hasRichDraft}
            onChange={event => ui.editDraft(session.id, event.currentTarget.value, [])}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault(); void submitReview();
              }
            }} />
        </label>
        {reviewError?.revision === review.revision && <p role="alert" className="task-review-chat-status">
          {reviewError.error instanceof ApiError && reviewError.error.status < 500 ? presentError(locale, reviewError.error) : t(m, "ambiguous")}
        </p>}
        <div className="review-chat-send">
          <p className="task-review-chat-status" role="status">{t(reviewMessages, hasRichDraft ? "attachedDraft" : review.canRequest ? "messageHint" : "requestUnavailable")}</p>
          <Button type="submit" variant="primary" aria-label={t(uiMessages, "uiSendMessage")} title={t(uiMessages, "uiEnterToSendShiftEnter")}
            disabled={!review.canRequest || reviewSending || hasRichDraft || !draft.trim() || draft.trim().length > 50_000}><ArrowUp size={16} aria-hidden="true" /></Button>
        </div>
      </form> : <p className="task-review-chat-status review-chat-readonly">{t(reviewMessages, "readOnly")}</p>) : task?.status === "pending_review" ?
        <div className="chat-notice review-chat-entry"><Button type="button" variant="outline" size="default" onClick={openTaskReview}>{t(reviewMessages, "openFromChat")}</Button></div> : <form
        className={cn("composer", inputExpanded && "input-expanded")}
        onPointerDown={(event) => {
          if (event.button !== 0 || !(event.target instanceof Element) ||
              input.current?.contains(event.target) ||
              event.target.closest("button, textarea, input, select, label, summary, a")) return;
          event.preventDefault();
          input.current?.focus({ preventScroll: true });
        }}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {files.length > 0 && (
          <div className="draft-files" aria-label={t(uiMessages, "uiPendingAttachments")}>
            {files.map((item) => (
              <DraftPreview
                key={item.id}
                item={item}
                onRemove={() => ui.removeFile(session.id, item.id)}
              />
            ))}
          </div>
        )}
        <ChatEditor key={session.id} sessionId={session.id} target={session.target} content={draft} references={references}
          editorRef={input} disabled={creatingMain} onChange={(value, refs) => ui.editDraft(session.id, value, refs)}
          onSubmit={submit} onCommand={runCommand} onFiles={addFiles} />
        <div className="composer-toolbar">
          <div className="composer-tools">
            {attachmentControl}{thinkingControl}
          </div>
          <div className="composer-actions">
            <Button
              type="button"
              aria-label={inputExpanded ? t(uiMessages, "uiCollapseMultilineInput") : t(uiMessages, "uiExpandMultilineInput")}
              title={inputExpanded ? t(uiMessages, "uiCollapseMultilineInput") : t(uiMessages, "uiExpandMultilineInput")}
              aria-expanded={inputExpanded}
              aria-controls="chat-draft"
              disabled={creatingMain}
              onClick={() => {
                setInputExpanded((value) => !value);
                requestAnimationFrame(() =>
                  input.current?.focus({ preventScroll: true }),
                );
              }}
            >
              {inputExpanded ? (
                <Minimize2 size={15} />
              ) : (
                <Maximize2 size={15} />
              )}
            </Button>
            {(taskRunning || busy) && (
              <Button
                type="button"
                data-composer-stop
                aria-label={taskRunning ? t(uiMessages, "uiPauseTask") : t(uiMessages, "uiStopGeneration")}
                title={taskRunning ? t(uiMessages, "uiPauseTheEntireTaskAnd") : t(uiMessages, "uiStopTheCurrentConversationAnd")}
                onClick={() => void stop()}
                disabled={task?.status === "pausing"}
              >
                {taskRunning ? <Pause size={16} /> : <Square size={14} />}
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              aria-label={t(uiMessages, "uiSendMessage")}
              title={t(uiMessages, "uiEnterToSendShiftEnter")}
              disabled={
                creatingMain ||
                sending.has(session.id) ||
                (!draft.trim() && !files.length)
              }
            >
              <ArrowUp size={16} />
            </Button>
          </div>
        </div>
        <span id="composer-shortcuts" className="sr-only">
          {t(uiMessages, "shortcuts")}
        </span>
        {!task &&
          (settings.isPending || settings.error || mainSettings?.reason) && (
            <div className="settings-note" role="status">
              {settings.isPending
                ? t(uiMessages, "uiLoadingThinkingSettings")
                : settings.error
                  ? t(uiMessages, "settingsFailed", { error: presentError(locale, settings.error) })
                  : mainSettings?.reason}
            </div>
          )}
      </form>}
      {draggingFiles && (
        <div className="file-drop-hint" aria-hidden="true">
          <Paperclip size={26} />
          <strong>{t(uiMessages, "uiDropToAddReferenceMaterials")}</strong>
          <span>{t(uiMessages, "uiImagesTextOrCodeFiles")}</span>
        </div>
      )}
    </section>
  );
});

const ChatMemoryProposals = memo(MemoryProposals);
const ChatReplyActivity = memo(ReplyActivityLine);

const LegacyReply = memo(function LegacyReply({ sessionId, busy, senderName }: {
  sessionId: string; busy: boolean; senderName: string;
}) {
  const { stream, activity, saved } = useUI(useShallow(state => ({
    stream: state.streams[sessionId], activity: state.replyActivities[sessionId], saved: state.pendingReplyMessages[sessionId],
  })));
  const running = activity?.status === "running" ? activity : null;
  const pending = useMemo<ReplyActivity>(() => ({ id: `pending-${sessionId}`, sessionId, thinkingLevel: null, status: "running", events: [] }), [sessionId]);
  if (!running && !stream && !(busy && !activity)) return null;
  const text = stream || (running && saved?.content);
  return <div className="message assistant streaming">
    <div className="message-by">{senderName}</div>
    <ChatReplyActivity activity={running ?? pending} />
    {text && <ChatMarkdown>{text}</ChatMarkdown>}
  </div>;
});

const ChatFollowBottom = memo(function ChatFollowBottom({ sessionId, messageCount, showSessions, follow }: {
  sessionId: string; messageCount: number; showSessions: boolean; follow(): void;
}) {
  const { streamKey, stream } = useUI(useShallow(state => {
    const streamKey = state.replyActivities[sessionId]?.segment?.id ?? sessionId;
    return { streamKey, stream: state.streams[streamKey] };
  }));
  useLayoutEffect(follow, [follow, sessionId, streamKey, stream, messageCount, showSessions]);
  return null;
});

export function ChatSidebar({ width, maxWidth, active }: { width: number; maxWidth: number; active: boolean }) {
  const { t } = useI18n();
  const pointer = useRef<number | null>(null);
  useEffect(() => () => { pointer.current = null; document.body.classList.remove("chat-resizing"); }, [active, maxWidth]);
  const setWidth = (value: number) => useUI.getState().set({ sidebarWidth: Math.max(320, Math.min(maxWidth, value)) });
  const endResize = () => { pointer.current = null; document.body.classList.remove("chat-resizing"); };
  if (!active) return null;
  return <div className="chat-sidebar-resize" role="separator" aria-label={t(uiMessages, "uiAdjustLeftChatWidth")} aria-orientation="vertical" aria-valuemin={320} aria-valuemax={maxWidth} aria-valuenow={width} tabIndex={0}
    onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); pointer.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); document.body.classList.add("chat-resizing"); }}
    onPointerMove={event => { if (pointer.current === event.pointerId) setWidth(event.clientX - 54); }}
    onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={endResize}
    onKeyDown={event => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); setWidth(width + (event.key === "ArrowLeft" ? -20 : 20)); } }}><span /></div>;
}

type ChatMessageProps = {
  message: Message;
  senderName: string;
  pending: boolean;
  questionPending: boolean;
  answer?: Message;
  replyQuestion?: Message;
  task?: Task;
  showDelivery: boolean;
  onMessageError(id: string, value: string | import("../state").ChatError, code?: string): void;
};

// Only the live row subscribes. Keep its DOM and activity controls mounted
// under the same message key as it becomes a durable history row.
const ChatMessage = memo(function ChatMessage({ live, durable, message, ...props }: ChatMessageProps & { live: boolean; durable: boolean }) {
  const subscribe = useCallback((notify: () => void) => live ? useUI.subscribe(notify) : () => {}, [live]);
  const select = useShallow((state: ReturnType<typeof useUI.getState>) => live ? {
    activity: state.replyActivities[message.sessionId], stream: state.streams[message.id], saved: state.pendingReplyMessages[message.sessionId],
  } : undefined);
  const reply = useSyncExternalStore(subscribe, () => select(useUI.getState()), () => select(useUI.getInitialState()));
  const saved = durable ? message : reply?.saved;
  const row = reply?.activity?.status === "running" && reply.activity.segment?.id === message.id
    ? currentChatReply(reply.activity, saved, reply.stream ?? "") : message;
  return <ChatMessageBody {...props} message={row} />;
});

function ChatMessageBody({
  message,
  senderName,
  pending,
  questionPending,
  answer,
  replyQuestion,
  task,
  showDelivery,
  onMessageError,
}: ChatMessageProps) {
  const { t, locale } = useI18n();
  const query = useQueryClient(),
    [confirming, setConfirming] = useState<"confirm" | "reject" | null>(null),
    proposal = message.role === "assistant" ? message.proposal : null,
    sameDelivery = task?.result && message.delivery && task.result.deliveryRevision === message.delivery.deliveryRevision,
    delivery = showDelivery ? (sameDelivery ? task.result : message.delivery) : null,
    // Scope cards already show status from the same pending/answer facts as their action.
    typeLabel = message.role === "assistant" && message.question?.purpose !== "task-scope"
      ? messageTypeLabel(message.type) : null;
  const onError = (value: string | import("../state").ChatError, code?: string) => onMessageError(message.sessionId, value, code);
  const time = useMemo(() => new Date(message.createdAt).toLocaleTimeString(locale, {
    hour: "2-digit", minute: "2-digit",
  }), [message.createdAt, locale]);
  const scopeReply = message.role === "user" && replyQuestion?.question?.purpose === "task-scope";
  const ordinaryUser = message.role === "user" && !message.preview && !message.question && !message.proposal && !replyQuestion && !message.replyActivity;
  const confirm = async (action: "confirm" | "reject") => {
    setConfirming(action);
    onError("");
    try {
      await api(`/api/sessions/${message.sessionId}/confirm`, {
        proposalId: proposal!.id,
        action,
      });
      await Promise.all([
        query.invalidateQueries({ queryKey: ["snapshot"] }),
        query.invalidateQueries({ queryKey: ["messages", message.sessionId] }),
      ]);
    } catch (error) {
      onError({ kind: "raw", value: error }, error instanceof ApiError ? error.code : undefined);
    } finally {
      setConfirming(null);
    }
  };
  return (
    <div className={cn("message", message.role, ordinaryUser && "ordinary-user")} data-message-id={message.id} tabIndex={-1}>
      <div className="message-by">
        {message.role === "user"
          ? t(m, "you")
          : message.role === "system"
            ? t(m, "update")
            : senderName}
        {typeLabel && (
          <span
            className={cn("message-type", message.type)}
            title={
              message.type === "attention"
                ? t(m, "attentionHint")
                : t(m, "completionHint")
            }
          >
            {typeLabel}
          </span>
        )}
        <time>{time}</time>
      </div>
      {message.replyActivity && <ChatReplyActivity activity={message.replyActivity} />}
      {replyQuestion && !scopeReply && (
        <div className="reply-reference">{t(m, "reply")}{replyQuestion.content}</div>
      )}
      {message.reviewAttention && message.role === "assistant" && message.type === "attention" && message.taskId === message.reviewAttention.taskId
        ? <ReviewAttentionCard attention={message.reviewAttention} />
        : message.preview ? <MessagePreview message={message} /> : message.question ? (
        <UserQuestion
          message={message}
          question={message.question}
          answer={answer}
          pending={questionPending && !answer}
          senderName={senderName}
          onError={onError}
        />
      ) : proposal?.review ? (
        pending ? <ChatMarkdown>{t(m, "proposalPending")}</ChatMarkdown> : null
      ) : (
        <ChatMarkdown user={ordinaryUser}>{scopeReply ? t(m, "approveScope")
          : message.role === "user" && message.proposal?.review ? t(m, "proposalCreate")
          : message.role === "system" ? presentRuntimeFact(locale, message.content) : message.content}</ChatMarkdown>
      )}
      <Attachments files={message.attachments ?? []} />
      {proposal?.review ? (
        <ProposalReviewCard key={`${message.sessionId}:${proposal.id}`} sessionId={message.sessionId} proposal={proposal} pending={pending}>
          <TaskTagList tags={proposal.tags} className="goal-tags" />
          <Attachments files={proposal.attachments ?? []} compact />
        </ProposalReviewCard>
      ) : proposal && (
        <div
          className="question-card goal-question"
          data-proposal-id={proposal.id}
        >
          <div className="question-body">
            <fieldset>
              <legend className="question-title">{proposal.title}</legend>
              <p className="question-hint">
                {proposal.taskId ? t(m, "goalChange") : t(m, "deliveryGoal")}
              </p>
              {proposal.taskId && <p className="question-hint">{t(uiMessages, proposal.verification === "non_application" ? "proposalVerifyMaterials" : "proposalVerifyWeb")}</p>}
              <TaskTagList tags={proposal.tags} className="goal-tags" />
              <div className="task-summary">
                <p>{proposal.goal}</p>
              </div>
              <ul className="criteria">
                {proposal.criteria.map((criterion, index) => (
                  <li key={index}>
                    <Check size={12} aria-hidden="true" />
                    {criterion}
                  </li>
                ))}
              </ul>
            </fieldset>
            <Attachments files={proposal.attachments ?? []} compact />
            <PrototypeAttachments items={proposal.prototypes} inChat />
          </div>
          <div className="question-footer action-footer">
            <span className="selection-hint">
              {proposal.taskId ? t(m, pending ? "autoExecute" : "handled") : t(m, "legacyProposal")}
            </span>
            <div className="action-group">
              <Button
                type="button"
                size="default"
                className="question-action"
                variant="outline"
                aria-label={proposal.taskId ? t(m, "deferChange") : t(m, "deferCreate")}
                title={proposal.taskId ? t(m, "deferChange") : t(m, "deferCreate")}
                onClick={() => void confirm("reject")}
                disabled={!pending || confirming !== null}
              >
                {proposal.taskId ? t(m, "deferChangeShort") : t(m, "deferCreateShort")}
              </Button>
              <Button
                type="button"
                size="default"
                className="question-action"
                variant="primary"
                aria-label={t(m, "confirmGoal")}
                title={t(m, "confirmGoal")}
                onClick={() => void confirm("confirm")}
                disabled={!proposal.taskId || !pending || confirming !== null}
              >
                <CheckCheck size={16} />
                {proposal.taskId ? t(m, "confirmChange") : t(m, "confirmCreate")}
              </Button>
            </div>
          </div>
        </div>
      )}
      {message.delivery && delivery && (
        <DeliveryView delivery={delivery} taskId={message.taskId} />
      )}
    </div>
  );
}
function ReviewAttentionCard({ attention }: { attention: NonNullable<Message["reviewAttention"]> }) {
  const { t, locale } = useI18n();
  const [opening, setOpening] = useState(false);
  const [missing, setMissing] = useState(false);
  const open = async () => {
    setOpening(true); setMissing(false);
    try { setMissing(!(await openReviewAttention(attention))); }
    catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) setMissing(true); }
    finally { setOpening(false); }
  };
  return <section className="review-attention" data-review-attention={attention.revision} data-review-task={attention.taskId}>
    <div className="review-attention-head"><ClipboardCheck size={16} aria-hidden="true" /><strong>{attention.taskTitle}</strong><span>{reviewAlertVersion(attention.revision, locale)}</span></div>
    <p>{attention.summary}</p>
    {!!attention.keyEvidence.length && <ul>{attention.keyEvidence.map(item => <li key={item.id}>{item.title}</li>)}</ul>}
    <div className="review-attention-actions">
      <span>{t(reviewMessages, "evidenceCount", { count: attention.evidenceCount.toLocaleString(locale) })}</span>
      <Button type="button" variant="outline" size="default" disabled={opening} onClick={() => void open()}>{t(reviewMessages, "open", { version: attention.revision })}</Button>
    </div>
    {missing && <p role="status">{t(reviewMessages, "unavailable")}</p>}
  </section>;
}
function DeliveryView({
  delivery,
  taskId,
}: {
  delivery: Delivery;
  taskId: string | null;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="delivery">
      <div>
        <CheckCheck size={16} />
        <strong>{t(m, "delivered")}</strong>
        <span>{t(m, "version", { version: delivery.mergeSha.slice(0, 8) })}</span>
      </div>
      {delivery.kind !== "materials" && (
        delivery.deliveryRevision === undefined && delivery.previewStatus === "running" ? (
          <a
            href={delivery.url}
            target="_blank"
            rel="noreferrer"
            className="open-delivery"
          >
            {t(m, "openApp")} <ArrowUpRight size={15} />
          </a>
        ) : delivery.deliveryRevision === undefined ? (
          <p>{t(m, "stoppedApp")}</p>
        ) : null
      )}
      <small>{t(m, "checks", { count: delivery.checks.length.toLocaleString(locale) })}</small>
      {taskId && (
        <Button
          title={t(m, "viewTask")}
          aria-label={t(m, "viewDelivery")}
          onClick={() => useUI.getState().set({ selectedTask: taskId, reviewEntry: { taskId, revision: delivery.deliveryRevision } })}
        >
          <List size={14} />
        </Button>
      )}
    </div>
  );
}
