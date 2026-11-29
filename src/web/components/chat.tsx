import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ArrowUp,
  Check,
  CheckCheck,
  ChevronDown,
  ChartNoAxesColumnIncreasing,
  FileText,
  GripHorizontal,
  GripVertical,
  PanelLeftClose,
  PanelLeftOpen,
  PanelsTopLeft,
  List,
  Maximize2,
  Minimize2,
  MessageSquare,
  Paperclip,
  Pause,
  Plus,
  Search,
  Square,
  X,
} from "lucide-react";
import { Button, cn } from "./ui";
import { SessionAvatar } from "./session-avatar";
import { ChatEditor } from "./chat-editor";
import { ChatMarkdown } from "./chat-markdown";
import { ReplyActivityLine } from "./reply-activity";
import { TaskTagList } from "./task-tags";
import { PrototypeAttachments } from "./prototype-attachment";
import { MessagePreview } from "./visual-preview";
import { UserQuestion } from "./user-question";
import { useModelConfiguration } from "./model-settings";
import {
  api,
  ApiError,
  cacheSession,
  useMainSettings,
  useMessages,
} from "../api";
import { useUI, type DraftFile } from "../state";
import { messageTypeLabel } from "../alerts";
import { useI18n } from "../i18n";
import { chatUiMessages as uiMessages } from "../i18n/chat-ui.messages";
import { chatMessages as m } from "../i18n/chat.messages";
import { presentError } from "../presentation";
import {
  attachmentKind,
  attachmentLimits,
  imageMimeTypes,
} from "../../shared/chat";
import type {
  Attachment,
  AttachmentInput,
  ChatSession,
  ChatReference,
  Delivery,
  MainSettings,
  Message,
  Snapshot,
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
  `/api/sessions/${file.sessionId}/attachments/${file.id}`;
const isModelConfigurationError = (code?: string) => [
  "MODEL_CONFIGURATION_REQUIRED",
  "MODEL_INTERFACE_UNSUPPORTED",
  "MODEL_SETTINGS_UNAVAILABLE",
  "INVALID_MODEL_REFERENCE",
].includes(code ?? "");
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
function SessionPicker({
  session,
  sessions,
  busySessionIds,
  creatingMain,
  onClose,
  onCreate,
  onSelect,
}: {
  session: ChatSession;
  sessions: ChatSession[];
  busySessionIds: string[];
  creatingMain: boolean;
  onClose(): void;
  onCreate(): void;
  onSelect(id: string): void;
}) {
  const { t, locale } = useI18n();
  const [category, setCategory] = useState<ChatSession["target"]>(
      session.target,
    ),
    [search, setSearch] = useState("");
  const query = search.trim().toLowerCase(),
    matches = (row: ChatSession) =>
      !query ||
      row.name.toLowerCase().includes(query) ||
      (row.taskId ?? "").toLowerCase().includes(query),
    rows = sessions
      .filter((row) => row.target === category && matches(row))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    categoryLabel = category === "main" ? t(uiMessages, "uiMainConversations") : t(uiMessages, "uiTaskSessions");
  return (
    <aside
      id="chat-sessions"
      className="session-picker"
      aria-label={t(uiMessages, "uiSessionList")}
    >
      <header className="session-picker-head">
        <h2>{t(uiMessages, "uiSessions")}</h2>
        <div>
          <Button
            aria-label={t(uiMessages, "uiNewMainSession")}
            title={t(uiMessages, "uiNewMainSession")}
            disabled={creatingMain}
            onClick={onCreate}
          >
            <Plus size={16} />
          </Button>
          <Button
            aria-label={t(uiMessages, "uiCloseSessionList")}
            title={t(uiMessages, "uiReturnToConversation")}
            onClick={onClose}
          >
            <X size={14} />
          </Button>
        </div>
      </header>
      <div className="session-search">
        <Search size={14} aria-hidden="true" />
        <input
          aria-label={t(uiMessages, "uiSearchSessions")}
          type="search"
          value={search}
          placeholder={t(uiMessages, "uiSearchSessionNameOrTask")}
          onChange={(event) => setSearch(event.target.value)}
        />
        {search && (
          <button
            type="button"
            aria-label={t(uiMessages, "uiClearSearch")}
            title={t(uiMessages, "uiClearSearch")}
            onClick={() => setSearch("")}
          >
            <X size={13} />
          </button>
        )}
      </div>
      <div
        className="session-categories"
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
            onClick={() => setCategory(target)}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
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
              setCategory(next);
              document.getElementById(`session-tab-${next}`)?.focus();
            }}
          >
            {target === "main" ? t(uiMessages, "uiMainConversations") : t(uiMessages, "uiTaskSessions")}
          </button>
        ))}
      </div>
      <div
        className="session-picker-list"
        id="session-picker-list"
        role="tabpanel"
        aria-labelledby={`session-tab-${category}`}
        tabIndex={0}
      >
        {rows.map((row) => (
          <button
            className={cn(
              "session-row",
              row.id === session.id && "selected",
            )}
            key={row.id}
            data-session-id={row.id}
            aria-current={row.id === session.id ? "true" : undefined}
            title={row.name}
            onClick={() => onSelect(row.id)}
          >
            <SessionAvatar session={row} />
            <span className="session-row-name">{row.name}</span>
            <span className="session-row-meta">
              {busySessionIds.includes(row.id) && (
                <i
                  className="thinking-dot"
                  role="img"
                  aria-label={t(uiMessages, "uiResponding")}
                />
              )}
              {row.id === session.id ? (
                <span className="session-current">
                  <Check size={14} aria-hidden="true" />
                  <span className="sr-only">{t(uiMessages, "uiCurrentSession")}</span>
                </span>
              ) : (
                <time
                  dateTime={row.updatedAt}
                  title={new Date(row.updatedAt).toLocaleString(locale)}
                >
                  {sessionTime(row.updatedAt, locale)}
                </time>
              )}
            </span>
          </button>
        ))}
        {!rows.length && (
          <p className="session-empty" role="status">
            {query
              ? t(uiMessages, "uiNoMatchingSessionsClearThe")
              : t(uiMessages, "noSessions", { category: categoryLabel })}
            {query && (
              <button type="button" onClick={() => setSearch("")}>
                {t(uiMessages, "uiClearSearch") }
              </button>
            )}
          </p>
        )}
      </div>
    </aside>
  );
}

function windowBounds(element: HTMLElement, offset: { x: number; y: number }) {
  const rect = element.getBoundingClientRect();
  const top = Math.max(8, (document.querySelector(".project-header")?.getBoundingClientRect().bottom ?? 0) + 8);
  return {
    minX: offset.x + 8 - rect.left,
    maxX: offset.x + window.innerWidth - 8 - rect.right,
    minY: offset.y + top - rect.top,
    maxY: offset.y + window.innerHeight - 8 - rect.bottom,
    maxHeight: Math.max(0, rect.bottom - top),
  };
}
function focusChat() {
  requestAnimationFrame(() => document.getElementById("chat-draft")?.focus({ preventScroll: true }));
}
function placeChat(placement: "floating" | "left") {
  useUI.getState().set({ chatPlacement: placement, expanded: true, showSessions: false });
  focusChat();
}
function PlacementButton() {
  const { t, locale } = useI18n();
  const docked = useUI(state => state.chatPlacement === "left");
  return <Button type="button" className="chat-placement-button" aria-label={docked ? t(uiMessages, "uiSwitchToFloating") : t(uiMessages, "uiDockLeft")} title={docked ? t(uiMessages, "uiSwitchToFloating") : t(uiMessages, "uiDockLeft")} onClick={() => placeChat(docked ? "floating" : "left")}>
    {docked ? <PanelsTopLeft size={15} /> : <PanelLeftOpen size={15} />}
  </Button>;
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
    <header className="image-attachment-header">
      <h2 title={file.name}>{file.name}</h2>
      <button ref={closeButton} type="button" aria-label={t(uiMessages, "closeImagePreview")} title={t(uiMessages, "closeImagePreview")} onClick={close}><X size={20} aria-hidden="true" /></button>
    </header>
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

export function Chat({ data }: { data: Snapshot }) {
  const { t, locale } = useI18n();
  const ui = useUI(),
    query = useQueryClient();
  const models = useModelConfiguration();
  const docked = ui.chatPlacement === "left";
  const compact = !docked && !ui.expanded;
  const session = ui.sessionId
    ? data.sessions.find((row) => row.id === ui.sessionId)
    : data.sessions[0];
  const task = data.tasks.find((row) => row.id === session?.taskId),
    busy = !!session && data.busySessionIds.includes(session.id),
    taskRunning = !!task && ["running", "pausing"].includes(task.status);
  const history = useMessages(session?.id ?? null),
    messages = history.data ?? [];
  const answers = new Map(
      messages
        .filter((message) => message.replyToQuestionId)
        .map((message) => [message.replyToQuestionId!, message]),
    ),
    questions = new Map(
      messages
        .filter((message) => message.question)
        .map((message) => [message.id, message]),
    );
  const assistantDeliveries = new Set(
    messages
      .filter((message) => message.role === "assistant" && message.delivery)
      .map((message) => message.taskId),
  );
  const settings = useMainSettings(session?.target === "main");
  const deck = useRef<HTMLElement>(null),
    input = useRef<HTMLDivElement>(null),
    fileInput = useRef<HTMLInputElement>(null),
    messageList = useRef<HTMLDivElement>(null);
  const inFlight = useRef(new Set<string>());
  const [sending, setSending] = useState(new Set<string>()),
    [creatingMain, setCreatingMain] = useState(false),
    [draggingFiles, setDraggingFiles] = useState(false);
  const [inputExpanded, setInputExpanded] = useState(false);
  const [movingWindow, setMovingWindow] = useState(false);
  const [viewport, setViewport] = useState({
    width: window.innerWidth,
    height: window.innerHeight,
  });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number; pointerId: number } | null>(
    null,
  );
  const resize = useRef<{ y: number; height: number } | null>(null);
  const sessionId = session?.id ?? "",
    draft = ui.drafts[sessionId] ?? "",
    references = ui.references[sessionId] ?? [],
    files = ui.files[sessionId] ?? [];
  const error = ui.chatErrors[sessionId];
  const setError = (value: string | import("../state").ChatError, id = sessionId, code?: string) => ui.chatError(id, value, code);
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
    if (messageList.current)
      messageList.current.scrollTop = messageList.current.scrollHeight;
  }, [
    messages.length,
    ui.streams[sessionId],
    ui.expanded,
    ui.showSessions,
    sessionId,
  ]);
  useEffect(() => {
    if (session?.pendingProposal) ui.set({ expanded: true });
  }, [session?.pendingProposal?.id]);
  useEffect(() => {
    if (session?.target === "main")
      void query.invalidateQueries({ queryKey: ["main-settings"] });
  }, [sessionId]);
  useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    const move = (event: PointerEvent) => {
      if (!deck.current || (!drag.current && !resize.current)) return;
      if (drag.current && event.pointerId !== drag.current.pointerId) return;
      const { minX, maxX, minY, maxY, maxHeight } = windowBounds(deck.current, useUI.getState().offset);
      if (drag.current)
        ui.set({
          offset: {
            x: Math.max(
              minX,
              Math.min(maxX, drag.current.ox + event.clientX - drag.current.x),
            ),
            y: Math.max(minY, Math.min(maxY, drag.current.oy + event.clientY - drag.current.y)),
          },
        });
      if (resize.current)
        ui.set({
          height: Math.max(
            300,
            Math.min(
              maxHeight,
              resize.current.height + resize.current.y - event.clientY,
            ),
          ),
        });
    };
    const up = () => {
      drag.current = null;
      resize.current = null;
      setMovingWindow(false);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [ui.set]);
  useLayoutEffect(() => {
    if (docked) {
      drag.current = null;
      resize.current = null;
      setMovingWindow(false);
      return;
    }
    if (!deck.current) return;
    const { minX, maxX, minY, maxY } = windowBounds(deck.current, ui.offset);
    const x = Math.max(minX, Math.min(maxX, ui.offset.x));
    const y = Math.max(minY, Math.min(maxY, ui.offset.y));
    if (x !== ui.offset.x || y !== ui.offset.y) ui.set({ offset: { x, y } });
  }, [
    docked,
    busy,
    taskRunning,
    ui.expanded,
    ui.height,
    viewport,
    sessionId,
    draft,
    inputExpanded,
    ui.files[sessionId],
    error,
    locale,
    settings.isPending,
    settings.error,
    settings.data?.reason,
  ]);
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
      return api(`/api/sessions/${value.sessionId}/messages`, {
        content: value.content.trim(),
        attachments,
        references: value.references.map((ref) => ({ ...ref, start: ref.start - leading, end: ref.end - leading })),
      });
    },
    onSuccess: (_result, value) => {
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
  if (!session) return null;
  const stream = ui.streams[session.id] ?? "",
    activity = ui.replyActivities[session.id],
    runningActivity = activity?.status === "running" ? activity : null,
    pendingReply = runningActivity ? ui.pendingReplyMessages[session.id] : undefined,
    targetName = task ? `TaskLead · ${short(task.id)}` : "Main";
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
    if (accepted.length) {
      ui.addFiles(session.id, accepted);
      ui.set({ expanded: true });
    }
    setError(errors.length ? { kind: "files", value: errors } : "");
  };
  const submit = () => {
    const state = useUI.getState(),
      content = state.drafts[session.id] ?? "",
      pending = state.files[session.id] ?? [],
      refs = state.references[session.id] ?? [];
    if (
      creatingMain ||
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
    ui.set({ expanded: true });
    send.mutate({ sessionId: session.id, content, files: pending, references: refs });
  };
  const stop = async () => {
    try {
      if (task && taskRunning) {
        await api(`/api/tasks/${task.id}/pause`, {});
        ui.set({ sessionId: task.originMainSessionId, expanded: true });
      } else await api(`/api/sessions/${session.id}/stop`, {});
      ui.clearStream(session.id);
    } catch (error) {
      setError({ kind: "raw", value: error });
    }
  };
  const makeMain = async (commandDraft?: { sessionId: string; content: string }) => {
    setCreatingMain(true);
    try {
      const next = await api<ChatSession>("/api/sessions", {});
      cacheSession(query, next);
      if (commandDraft) {
        const state = useUI.getState();
        if (state.drafts[commandDraft.sessionId] === commandDraft.content &&
          !(state.references[commandDraft.sessionId] ?? []).length && !(state.files[commandDraft.sessionId] ?? []).length)
          ui.editDraft(commandDraft.sessionId, "", []);
      }
      ui.set({ sessionId: next.id, expanded: true, showSessions: false });
      await query.invalidateQueries({ queryKey: ["snapshot"] });
      focusChat();
    } catch (error) {
      setError({ kind: "raw", value: error });
    } finally {
      setCreatingMain(false);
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
    } else if (command === "resume") ui.set({ expanded: true, showSessions: true });
    else if (command === "model") models.openSettings(input.current ?? undefined);
    else if (command === "new") { setError(""); void makeMain({ sessionId: session.id, content }); return; }
    ui.editDraft(session.id, "", []);
    setError("");
  };
  const closeSessions = () => {
    ui.set({ showSessions: false });
    focusChat();
  };
  const chooseSession = (id: string) => {
    ui.set({ sessionId: id, showSessions: false });
    focusChat();
  };
  const deckHeight = Math.min(ui.height, viewport.height - 90);
  const beginDrag = (event: React.PointerEvent) => {
    if (event.button !== 0 || docked) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setMovingWindow(true);
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      ox: ui.offset.x,
      oy: ui.offset.y,
      pointerId: event.pointerId,
    };
  };
  const beginTitleDrag = (event: React.PointerEvent) => {
    if ((event.target as Element).closest("button, input, textarea, select, label, a, summary")) return;
    beginDrag(event);
  };
  const nudgeWindow = (event: React.KeyboardEvent) => {
    if (!deck.current || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const offset = useUI.getState().offset, bounds = windowBounds(deck.current, offset);
    ui.set({ offset: {
      x: Math.max(bounds.minX, Math.min(bounds.maxX, offset.x + (event.key === "ArrowLeft" ? -10 : event.key === "ArrowRight" ? 10 : 0))),
      y: Math.max(bounds.minY, Math.min(bounds.maxY, offset.y + (event.key === "ArrowUp" ? -10 : event.key === "ArrowDown" ? 10 : 0))),
    } });
  };
  const collapse = () => {
    ui.set({ expanded: false, showSessions: false });
    if (docked) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.chat-rail button')?.focus());
  };
  const mainSettings = settings.data;
  const sessionControl = compact ? (<Button type="button" className="session-toggle" aria-label={t(uiMessages, "uiSessionList")}
                aria-description={t(uiMessages, "currentSession", { name: session.name })} title={t(uiMessages, "switchSession", { name: session.name })}
                aria-expanded={ui.showSessions} aria-controls="chat-sessions"
                onClick={() => ui.set({ expanded: true, showSessions: true })}>
                <SessionAvatar session={session} /><span>{task ? "TaskLead" : "Main"}</span><ChevronDown size={11} />
              </Button>) : null;
  const historyControl = (<Button type="button" className="history-toggle" aria-label={t(uiMessages, "uiViewConversation")} title={t(uiMessages, "uiExpandFullConversation")}
                aria-expanded={false} onClick={() => ui.set({ expanded: true })}>
                <MessageSquare size={15} /><span>{t(uiMessages, "uiViewConversation")}</span>
              </Button>);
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
  const moveControl = <Button type="button" className="chat-move" aria-label={t(uiMessages, "uiMoveChatWindow")} title={t(uiMessages, "uiDragTheChatWindowUse")} onPointerDown={beginDrag} onKeyDown={nudgeWindow}>{ui.expanded ? <GripVertical size={15} /> : <GripHorizontal size={16} />}</Button>;
  return (
    <section
      ref={deck}
      className={cn(
        "command-deck",
        ui.expanded && "expanded",
        draggingFiles && "dragging-files",
        docked && "docked-chat",
        compact && "compact-chat",
        movingWindow && "moving-window",
      )}
      aria-label={t(uiMessages, "uiChatConsole")}
      style={{
        transform: docked ? undefined : `translate(calc(-50% + ${ui.offset.x}px), ${ui.offset.y}px)`,
        height: !docked && ui.expanded ? deckHeight : undefined,
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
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
          addFiles(Array.from(event.dataTransfer.files));
        }
        setDraggingFiles(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && ui.showSessions) {
          closeSessions();
        }
      }}
    >
      {ui.expanded && !docked && (
        <div
          className="deck-resize"
          title={t(uiMessages, "uiAdjustChatHeight")}
          onPointerDown={(event) => {
            event.preventDefault();
            resize.current = { y: event.clientY, height: ui.height };
          }}
        >
          <span />
        </div>
      )}
      {ui.expanded && <div className="deck-head">
        <div className={cn("deck-identity", !docked && "chat-title-drag")} onPointerDown={!docked ? beginTitleDrag : undefined} title={!docked ? t(uiMessages, "uiDragTitleToMoveWindow") : undefined}>
          {!docked && moveControl}
          <SessionAvatar session={session} />
          <div className="deck-context">
            <b title={targetName}>{targetName}</b>
            {session.name !== targetName && <span title={session.name}>{session.name}</span>}
          </div>
          {busy && (
            <span className="deck-activity">
              <i className="thinking-dot" />
              {t(uiMessages, "uiResponding") }
            </span>
          )}
        </div>
        <div className="deck-controls">
          <PlacementButton />
          <Button
            aria-label={t(uiMessages, "uiSessionList")}
            title={t(uiMessages, "uiSessionList")}
            aria-expanded={ui.expanded && ui.showSessions}
            aria-controls="chat-sessions"
            onClick={() =>
              ui.set({ expanded: true, showSessions: !ui.showSessions })
            }
          >
            <MessageSquare size={16} />
          </Button>
          <Button
            aria-label={docked ? t(uiMessages, "uiCollapseLeftConversation") : t(uiMessages, "uiCollapseChat")}
            title={docked && viewport.width < 960 ? t(uiMessages, "uiBackToBoard") : docked ? t(uiMessages, "uiCollapseLeftConversation") : t(uiMessages, "uiCollapseChat")}
            onClick={collapse}
          >
            {docked ? <PanelLeftClose size={17} /> : <ChevronDown size={17} />}
          </Button>
          {ui.expanded && !docked && (
            <Button
              aria-label={t(uiMessages, "uiMaximizeChat")}
              title={t(uiMessages, "uiMaximizeChat")}
              onClick={() =>
                ui.set({
                  height:
                    ui.height > viewport.height - 150
                      ? 420
                      : viewport.height - 100,
                  offset: { x: 0, y: 0 },
                })
              }
            >
              <Maximize2 size={15} />
            </Button>
          )}
        </div>
      </div>}
      {ui.expanded && (
        <div className="chat-body">
          {ui.showSessions ? (
            <SessionPicker
              session={session}
              sessions={data.sessions}
              busySessionIds={data.busySessionIds}
              creatingMain={creatingMain}
              onClose={closeSessions}
              onCreate={() => void makeMain()}
              onSelect={chooseSession}
            />
          ) : (
          <div ref={messageList} className="messages" aria-label={t(uiMessages, "uiChatMessages")}>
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
            {messages.filter((message) => message.id !== pendingReply?.id).map((message) => (
              <ChatMessage
                key={message.id}
                message={message}
                senderName={targetName}
                pending={session.pendingProposal?.id === message.proposal?.id}
                questionPending={session.pendingQuestionId === message.id}
                answer={answers.get(message.id)}
                replyQuestion={
                  message.replyToQuestionId
                    ? questions.get(message.replyToQuestionId)
                    : undefined
                }
                tasks={data.tasks}
                showDelivery={
                  message.role === "assistant" ||
                  !assistantDeliveries.has(message.taskId)
                }
                onError={(value, code) => setError(value, message.sessionId, code)}
              />
            ))}
            {(runningActivity || stream || (busy && !activity)) && (
              <div className="message assistant streaming">
                <div className="message-by">{targetName}</div>
                <ReplyActivityLine activity={runningActivity ?? { id: `pending-${session.id}`, sessionId: session.id, thinkingLevel: null, status: "running", events: [] }} />
                {(stream || pendingReply?.content) && <ChatMarkdown>{stream || pendingReply!.content}</ChatMarkdown>}
              </div>
            )}
          </div>
          )}
        </div>
      )}
      {error?.message && (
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
      <form
        className={cn("composer", inputExpanded && "input-expanded")}
        style={compact ? { maxHeight: Math.max(80, viewport.height - 80 + Math.min(0, ui.offset.y)) } : undefined}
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
        <div className="composer-toolbar" onPointerDown={compact ? beginTitleDrag : undefined}>
          {compact && <div className="composer-window-tools">{moveControl}<PlacementButton /></div>}
          <div className="composer-tools">
            {sessionControl}
            {compact ? historyControl : <>{attachmentControl}{thinkingControl}</>}
          </div>
          <div className="composer-actions">
            {compact && <>{attachmentControl}{thinkingControl}</>}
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
      </form>
      {draggingFiles && (
        <div className="file-drop-hint" aria-hidden="true">
          <Paperclip size={26} />
          <strong>{t(uiMessages, "uiDropToAddReferenceMaterials")}</strong>
          <span>{t(uiMessages, "uiImagesTextOrCodeFiles")}</span>
        </div>
      )}
    </section>
  );
}

export function ChatSidebar({ width, maxWidth }: { width: number; maxWidth: number }) {
  const { t, locale } = useI18n();
  const ui = useUI();
  const pointer = useRef<number | null>(null);
  const docked = ui.chatPlacement === "left";
  useEffect(() => () => { pointer.current = null; document.body.classList.remove("chat-resizing"); }, [docked, ui.expanded, maxWidth]);
  const setWidth = (value: number) => ui.set({ sidebarWidth: Math.max(320, Math.min(maxWidth, value)) });
  const endResize = () => { pointer.current = null; document.body.classList.remove("chat-resizing"); };
  if (!docked) return null;
  if (!ui.expanded) return <aside className="chat-rail" aria-label={t(uiMessages, "uiCollapsedLeftConversation")}>
    <Button aria-label={t(uiMessages, "uiExpandLeftConversation")} title={t(uiMessages, "uiExpandLeftConversation")} onClick={() => { ui.set({ expanded: true }); focusChat(); }}><PanelLeftOpen size={18} /></Button>
    <Button className="rail-floating" aria-label={t(uiMessages, "uiOpenConversationAsFloating")} title={t(uiMessages, "uiOpenConversationAsFloating")} onClick={() => placeChat("floating")}><PanelsTopLeft size={17} /></Button>
  </aside>;
  return <div className="chat-sidebar-resize" role="separator" aria-label={t(uiMessages, "uiAdjustLeftChatWidth")} aria-orientation="vertical" aria-valuemin={320} aria-valuemax={maxWidth} aria-valuenow={width} tabIndex={0}
    onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); pointer.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); document.body.classList.add("chat-resizing"); }}
    onPointerMove={event => { if (pointer.current === event.pointerId) setWidth(event.clientX); }}
    onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={endResize}
    onKeyDown={event => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); setWidth(width + (event.key === "ArrowLeft" ? -20 : 20)); } }}><span /></div>;
}

function ChatMessage({
  message,
  senderName,
  pending,
  questionPending,
  answer,
  replyQuestion,
  tasks,
  showDelivery,
  onError,
}: {
  message: Message;
  senderName: string;
  pending: boolean;
  questionPending: boolean;
  answer?: Message;
  replyQuestion?: Message;
  tasks: Task[];
  showDelivery: boolean;
  onError(value: string | import("../state").ChatError, code?: string): void;
}) {
  const { t, locale } = useI18n();
  const query = useQueryClient(),
    [confirming, setConfirming] = useState<"confirm" | "reject" | null>(null),
    proposal = message.role === "assistant" ? message.proposal : null,
    task = tasks.find((t) => t.id === message.taskId),
    delivery = showDelivery ? (task?.result ?? message.delivery) : null,
    typeLabel =
      message.role === "assistant" ? messageTypeLabel(message.type) : null;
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
    <div className={cn("message", message.role)}>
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
        <time>
          {new Date(message.createdAt).toLocaleTimeString(locale, {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </div>
      {message.replyActivity && <ReplyActivityLine activity={message.replyActivity} />}
      {replyQuestion && (
        <div className="reply-reference">{t(m, "reply")}{replyQuestion.content}</div>
      )}
      {message.preview ? <MessagePreview message={message} /> : message.question ? (
        <UserQuestion
          message={message}
          question={message.question}
          answer={answer}
          pending={questionPending && !answer}
          senderName={senderName}
          onError={onError}
        />
      ) : (
        <ChatMarkdown>{message.content}</ChatMarkdown>
      )}
      <Attachments files={message.attachments ?? []} />
      {proposal && (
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
              {pending ? t(m, "autoExecute") : t(m, "handled")}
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
                disabled={!pending || confirming !== null}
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
      {delivery.previewStatus === "running" ? (
        <a
          href={delivery.url}
          target="_blank"
          rel="noreferrer"
          className="open-delivery"
        >
          {t(m, "openApp")} <ArrowUpRight size={15} />
        </a>
      ) : (
        <p>{t(m, "stoppedApp")}</p>
      )}
      <small>{t(m, "checks", { count: delivery.checks.length.toLocaleString(locale) })}</small>
      {taskId && (
        <Button
          title={t(m, "viewTask")}
          aria-label={t(m, "viewDelivery")}
          onClick={() => useUI.getState().set({ selectedTask: taskId })}
        >
          <List size={14} />
        </Button>
      )}
    </div>
  );
}
