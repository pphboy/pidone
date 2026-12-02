import { PrototypeAttachments } from "./components/prototype-attachment";
import { trashMessages } from "./i18n/trash-settings.messages";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Check,
  CheckCheck,
  ChevronDown,
  Circle,
  CircleCheck,
  Copy,
  LoaderCircle,
  MessageSquare,
  MessagesSquare,
  PanelsTopLeft,
  Folder,
  BookOpen,
  GitBranch,
  Pause,
  Plus,
  RotateCcw,
  Square,
  SquareCheck,
  Trash2,
  X,
} from "lucide-react";
import { Avatar, Button, DisclosureIcon, Sheet, cn } from "./components/ui";
import { api, cacheSession, useEvents, useSnapshot, useTask } from "./api";
import { useUI } from "./state";
import {
  taskLogPreview, logIdentityName,
  type LogPreviewEntry,
} from "./logs";
import type {
  ChatSession,
  Snapshot,
  Task,
  TaskView,
  ThinkingLevel,
} from "../shared/contracts";
import { PreviewWindow } from "./components/visual-preview";
import { Chat, ChatSidebar } from "./components/chat";
import { ProjectFiles } from "./components/project-files";
import { MemoryLibrary, TaskMemory, memoryMessages } from "./components/memory";
import { workspaceMessages } from "./i18n/workspace.messages";
import { TaskToolbar, WorkspaceHeader } from "./components/workspace-header";
import { TaskTagList, TaskTags } from "./components/task-tags";
import { filterTasks } from "./tags";
import { boardColumn, localizedStatus, taskCardStatusText } from "./task-status";
import { tagIdentity } from "../shared/tags";
import { Evolution } from "./components/evolution";
import { ModelSettingsProvider, ModelSetupNotice } from "./components/model-settings";
import { TaskMonitor } from "./components/task-monitor";
import { LogIdentityAvatar, TaskLog } from "./components/task-log";
import { LanguageProvider, useI18n, translate, type Locale } from "./i18n";
import { boardMessages } from "./i18n/board.messages";
import { presentError, presentRuntimeFact } from "./presentation";
import "./styles.css";
import "./workspace.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
const boardColumnIcons = { queued: Circle, active: LoaderCircle, completed: CircleCheck };
const short = (id: string) => id.slice(0, 10);
const thinkingLabel = (level: ThinkingLevel | null | undefined, locale: Locale) =>
  translate(locale, boardMessages, "thinking", { level: level ?? translate(locale, boardMessages, "notRecorded") });
function copy(value: string) {
  void navigator.clipboard?.writeText(value);
}
const clock = (value: string, locale: Locale) =>
  new Date(value).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
function CardLog({ entry }: { entry: LogPreviewEntry | undefined }) {
  const { locale, t } = useI18n();
  const previous = useRef<string | undefined>(entry?.key),
    [entering, setEntering] = useState(false);
  useEffect(() => {
    if (
      entry &&
      previous.current !== undefined &&
      entry.key !== previous.current
    ) {
      setEntering(true);
      previous.current = entry.key;
      const timer = setTimeout(() => setEntering(false), 360);
      return () => clearTimeout(timer);
    }
    previous.current = entry?.key;
  }, [entry?.key]);
  if (!entry)
    return (
      <div className="card-log empty" data-testid="card-log">
        {t(boardMessages, "noOutput")}
      </div>
    );
  const identityName = logIdentityName(entry.identity, locale);
  return (
    <div
      className={cn("card-log", entering && "entering")}
      data-testid="card-log"
      data-preview-key={entry.key}
      title={`${identityName} · ${entry.action}\n${entry.text}`}
    >
      <LogIdentityAvatar identity={entry.identity} />
      <span className="card-log-content" key={entry.key}>
        <b>{identityName}</b>
        <span className="card-log-text">{entry.text}</span>
      </span>
      <time dateTime={entry.createdAt}>{clock(entry.createdAt, locale)}</time>
    </div>
  );
}

function TaskNotice() {
  const { t } = useI18n();
  const ui = useUI();
  useEffect(() => {
    if (!ui.notice) return;
    const timer = setTimeout(() => useUI.getState().set({ notice: null }), 6000);
    return () => clearTimeout(timer);
  }, [ui.notice?.id]);
  if (!ui.notice) return null;
  return (
    <div className="task-notice" role="status">
      <Check size={14} />
      <span>{ui.notice.text === trashMessages.zh.restored ? t(trashMessages, "restored") : ui.notice.text === trashMessages.zh.purged ? t(trashMessages, "purged") : ui.notice.text === trashMessages.zh.copied ? t(trashMessages, "copied") : ui.notice.text === boardMessages.zh.deletedNotice ? t(boardMessages, "deletedNotice") : ui.notice.text === boardMessages.zh.restoredNotice ? t(boardMessages, "restoredNotice") : ui.notice.text === boardMessages.zh.purgedNotice ? t(boardMessages, "purgedNotice") : ui.notice.text}</span>
      <button
        type="button"
        aria-label={t(boardMessages, "closeNotice")}
        title={t(boardMessages, "closeNotice")}
        onClick={() => ui.set({ notice: null })}
      >
        <X size={13} />
      </button>
    </div>
  );
}

function App() {
  const { locale, t } = useI18n();
  const snapshot = useSnapshot(),
    [search, setSearch] = useState(""),
    [selectedTag, setSelectedTag] = useState<string | null>(null),
    ui = useUI();
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const [viewportHeight, setViewportHeight] = useState(window.innerHeight);
  const [completedExpanded, setCompletedExpanded] = useState(false);
  const [memoryTarget, setMemoryTarget] = useState<string | null>(null);
  useEffect(() => {
    const resize = () => { setViewportWidth(window.innerWidth); setViewportHeight(window.innerHeight); };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    if (!CSS.supports("appearance: base-select") || !CSS.supports("selector(select:open)")) return;
    const preserveSelectEscape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        event.target instanceof Element &&
        event.target.closest(".select-control:open")
      ) {
        // Let the browser close its picker before Radix handles dialog dismissal.
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", preserveSelectEscape, true);
    return () => window.removeEventListener("keydown", preserveSelectEscape, true);
  }, []);
  const wide = viewportWidth >= 970 && viewportHeight >= 360;
  useEffect(() => { if (wide && useUI.getState().autoShowChat) useUI.getState().set({ autoShowChat: false }); }, [wide]);
  const view = ui.autoShowChat && ui.split && !wide ? "chat" : ui.view;
  const split = ui.split && wide && view !== "chat";
  const sidebarLimit = Math.max(320, Math.min(Math.round((viewportWidth - 54) * 0.6), viewportWidth - 54 - 360));
  const sidebarWidth = Math.max(320, Math.min(ui.sidebarWidth, sidebarLimit));
  const cursor = useRef<number | undefined>(undefined);
  const restoredSelection = useRef(false);
  if (snapshot.data && cursor.current === undefined)
    cursor.current = snapshot.data.lastSeq;
  useEvents(cursor.current);
  const data = snapshot.data;
  useEffect(() => {
    if (
      !restoredSelection.current &&
      data &&
      (!ui.sessionId || !data.sessions.some((s) => s.id === ui.sessionId))
    )
      ui.set({
        sessionId: data.sessions.find((s) => s.target === "main")?.id ?? null,
      });
    if (data) restoredSelection.current = true;
  }, [data?.sessions, ui.sessionId]);
  if (!data)
    return (
      <div className="boot">
        <Avatar seed="PiDone" />
        <p>
          {snapshot.error
            ? t(boardMessages, "connectionFailed", { error: presentError(locale, snapshot.error) })
            : t(boardMessages, "connecting")}
        </p>
        <small>{t(boardMessages, "serverHint")}</small>
      </div>
    );
  const filtered = filterTasks(data.tasks, search, selectedTag);
  const hasFilter = !!search.trim() || !!selectedTag;
  const toggleTag = (tag: string) =>
    setSelectedTag((current) =>
      current && tagIdentity(current) === tagIdentity(tag) ? null : tag,
    );
  return (
    <div className={cn("workbench", "chat-docked", split && "workbench-split")}
      style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}>
      <WorkspaceHeader project={data.project} />
      <nav className="workspace-rail" aria-label={t(workspaceMessages, "navigation")}>
        {([ ["chat", MessagesSquare], ["board", PanelsTopLeft], ["evolution", GitBranch], ["files", Folder], ["memory", BookOpen] ] as const).map(([viewName, Icon]) => <div className="workspace-rail-entry" key={viewName}>
          <button type="button" aria-label={viewName === "memory" ? t(memoryMessages, "title") : t(workspaceMessages, viewName)} aria-current={view === viewName ? "page" : undefined} onClick={() => { if (view === viewName && !ui.autoShowChat) return; ui.set(viewName === "chat" ? { view: viewName, split: false, autoShowChat: false } : { view: viewName, lastWork: viewName, autoShowChat: false }); }}><Icon size={19} aria-hidden="true" /></button>
          <span className="workspace-rail-tip" aria-hidden="true">{viewName === "memory" ? t(memoryMessages, "title") : t(workspaceMessages, viewName)}</span>
        </div>)}
      </nav>
      <div className="workspace-chat" hidden={view !== "chat" && !split}><Chat data={data} /></div>
      <ChatSidebar width={sidebarWidth} maxWidth={sidebarLimit} active={split} />
      <main className="task-area" hidden={view !== "board"}>
        <ModelSetupNotice />
        <TaskToolbar
          tasks={data.tasks}
          visibleCount={filtered.length}
          search={search}
          onSearch={setSearch}
          selectedTag={selectedTag}
          onClearTag={() => setSelectedTag(null)}
          onClearAll={() => {
            setSearch("");
            setSelectedTag(null);
          }}
        />
        <div className="workspace">
        <div className="board" role="region" aria-label={t(boardMessages, "boardRegion")} tabIndex={0}>
          {(["queued", "active", "completed"] as const).map((column) => {
            const tasks = filtered.filter(task => boardColumn(task) === column);
            if (column === "completed") {
              const deliveredTime = (task: Task) => {
                const time = Date.parse(task.result?.deliveredAt ?? "");
                return Number.isFinite(time) ? time : -Infinity;
              };
              tasks.sort((a, b) => {
                const aTime = deliveredTime(a), bTime = deliveredTime(b);
                return aTime === bTime ? 0 : aTime > bTime ? -1 : 1;
              });
            }
            const canExpand = column === "completed" && !hasFilter && tasks.length > 5;
            const visibleTasks = canExpand && !completedExpanded ? tasks.slice(0, 5) : tasks;
            const StatusIcon = boardColumnIcons[column];
            return (
              <section
                className="column"
                key={column}
                aria-label={t(boardMessages, column)}
              >
                <div className="column-head">
                  <span>
                    <StatusIcon className={cn("status-dot", column)} size={14} aria-hidden="true" />
                    {t(boardMessages, column)}
                  </span>
                  <small>{tasks.length.toLocaleString(locale)}</small>
                </div>
                <div className="task-stack">
                  {visibleTasks.map((t) => (
                    <TaskCard
                      key={t.id}
                      task={t}
                      search={search}
                      selectedTag={selectedTag}
                      onSelectTag={toggleTag}
                    />
                  ))}
                  {canExpand && (
                    <button
                      type="button"
                      className="completed-toggle"
                      aria-expanded={completedExpanded}
                      onClick={() => setCompletedExpanded((expanded) => !expanded)}
                    >
                      {completedExpanded
                        ? t(boardMessages, "collapseOlder")
                        : t(boardMessages, "expandOlder", { count: tasks.length - 5 })}
                    </button>
                  )}
                  {!tasks.length && (
                    <div className="column-empty">
                      {hasFilter
                        ? t(boardMessages, "filteredEmpty")
                        : t(boardMessages, column === "queued" ? "queuedEmpty" : column === "active" ? "activeEmpty" : "completedEmpty")}
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
        </div>
      </main>
      <div className="workspace-files" hidden={view !== "files"}><ProjectFiles active={view === "files"} /></div>
      <div className="workspace-files" hidden={view !== "memory"}><MemoryLibrary target={memoryTarget} clearTarget={() => setMemoryTarget(null)} /></div>
      <Evolution data={data} active={view === "evolution"} />
      <TaskDetails onOpenMemory={id => { setMemoryTarget(id); ui.set({ view: "memory", lastWork: "memory", selectedTask: null, autoShowChat: false }); }} />
      <TaskNotice />
    </div>
  );
}

function TaskCard({
  task,
  search,
  selectedTag,
  onSelectTag,
}: {
  task: Task;
  search: string;
  selectedTag: string | null;
  onSelectTag(tag: string): void;
}) {
  const { locale, t } = useI18n();
  const { data } = useTask(task.id),
    ui = useUI(),
    workers = data?.executions.filter((e) => e.role === "worker") ?? [],
    todos = data?.todos ?? [],
    done = todos.filter((t) => t.done).length,
    preview = data ? taskLogPreview(data).at(-1) : undefined;
  return (
    <article
      className="task-card"
      data-task-id={task.id}
      role="button"
      tabIndex={0}
      aria-label={t(boardMessages, "viewTask", { title: task.title })}
      onClick={() => ui.set({ selectedTask: task.id })}
      onKeyDown={(e) => {
        if (
          e.target === e.currentTarget &&
          (e.key === "Enter" || e.key === " ")
        ) {
          e.preventDefault();
          ui.set({ selectedTask: task.id });
        }
      }}
    >
      <div className="card-heading">
        <h2>{task.title}</h2>
        <Button
          aria-label={t(boardMessages, "copyTask")}
          title={t(boardMessages, "copyTask")}
          onClick={(e) => {
            e.stopPropagation();
            copy(task.id);
          }}
        >
          <Copy size={12} />
        </Button>
      </div>
      <TaskTags
        tags={task.tags}
        search={search}
        selectedTag={selectedTag}
        onSelect={onSelectTag}
      />
      <div className="card-meta">
        <code>{short(task.id)}</code>
        <span className={cn("badge", task.status)}>
          {taskCardStatusText(task, locale)}
        </span>
        <span className="card-phase" title={presentRuntimeFact(locale, task.phase)}>{presentRuntimeFact(locale, task.phase)}</span>
      </div>
      <div className="card-log-line"><CardLog entry={preview} /></div>
      <div className="card-bottom">
        <div className="avatar-stack">
          {workers.slice(0, 3).map((w) => (
            <span title={`${w.name} · ${w.model} · ${thinkingLabel(w.thinkingLevel, locale)}`} key={w.id}>
              <Avatar seed={w.id} small />
            </span>
          ))}
          {workers.length > 3 && (
            <span className="extra-workers">+{(workers.length - 3).toLocaleString(locale)}</span>
          )}
          {!workers.length && <span className="muted tiny">{t(boardMessages, "waitingTeam")}</span>}
        </div>
        <div className="card-progress">
          {!!todos.length && <div className="progress-track"><span style={{ width: `${(done / todos.length) * 100}%` }} /></div>}
          <span className="todo-count">{todos.length ? `${done.toLocaleString(locale)} / ${todos.length.toLocaleString(locale)}` : t(boardMessages, "planning")}</span>
        </div>
      </div>
    </article>
  );
}

function TaskDetails({ onOpenMemory }: { onOpenMemory: (id: string) => void }) {
  const { locale, t } = useI18n();
  const ui = useUI(),
    { data: task, error } = useTask(ui.selectedTask),
    query = useQueryClient(),
    [filter, setFilter] = useState("all"),
    [pending, setPending] = useState<"delete" | "restore" | "purge" | null>(null),
    [confirmPurge, setConfirmPurge] = useState(false),
    [actionError, setActionError] = useState<unknown>(null);
  useEffect(() => {
    setFilter("all");
    setPending(null);
    setConfirmPurge(false);
    setActionError("");
  }, [ui.selectedTask]);
  const removeTask = async () => {
    if (!task || pending) return;
    setPending("delete");
    setActionError("");
    const chat = query
      .getQueryData<Snapshot>(["snapshot"])
      ?.sessions.find((session) => session.id === useUI.getState().sessionId);
    const leavesDeletedChat = chat?.taskId === task.id;
    try {
      const deleted = await api<Task>(`/api/tasks/${task.id}/delete`, {});
      query.setQueryData<Snapshot>(["snapshot"], (current) =>
        current
          ? {
              ...current,
              tasks: current.tasks.filter((row) => row.id !== deleted.id),
              sessions: current.sessions.filter((row) => row.taskId !== deleted.id),
            }
          : current,
      );
      query.removeQueries({ queryKey: ["task", deleted.id] });
      query.removeQueries({ queryKey: ["task-monitor", deleted.id] });
      void query.invalidateQueries({ queryKey: ["snapshot"] });
      void query.invalidateQueries({ queryKey: ["trash"] });
      void query.invalidateQueries({ queryKey: ["evolution"] });
      if (leavesDeletedChat && useUI.getState().sessionId === chat?.id)
        ui.set({ sessionId: deleted.originMainSessionId });
      if (useUI.getState().selectedTask === deleted.id)
        ui.set({ selectedTask: null });
      ui.notify(boardMessages.zh.deletedNotice);
    } catch (error) {
      setActionError(error);
      // The outcome is unknown; read current facts instead of replaying.
      void query.invalidateQueries({ queryKey: ["snapshot"] });
      void query.invalidateQueries({ queryKey: ["trash"] });
      void query.invalidateQueries({ queryKey: ["task", task.id] });
    } finally {
      setPending(null);
    }
  };
  const restoreTask = async () => {
    if (!task || pending) return;
    setPending("restore");
    setActionError("");
    try {
      const restored = await api<Task>(`/api/tasks/${task.id}/restore`, {});
      void query.invalidateQueries({ queryKey: ["snapshot"] });
      void query.invalidateQueries({ queryKey: ["trash"] });
      void query.invalidateQueries({ queryKey: ["evolution"] });
      void query.invalidateQueries({ queryKey: ["task", restored.id] });
      if (useUI.getState().selectedTask === restored.id)
        ui.set({ selectedTask: null });
      ui.notify(boardMessages.zh.restoredNotice);
    } catch (error) {
      setActionError(error);
    } finally {
      setPending(null);
    }
  };
  const purgeTask = async () => {
    if (!task || pending) return;
    setPending("purge");
    setActionError("");
    const id = task.id,
      origin = task.originMainSessionId,
      chat = query
        .getQueryData<Snapshot>(["snapshot"])
        ?.sessions.find((session) => session.id === useUI.getState().sessionId),
      leavesChat = chat?.taskId === id;
    try {
      await api(`/api/tasks/${id}/purge`, { confirmed: true });
      void query.cancelQueries({ queryKey: ["task", id] });
      query.removeQueries({ queryKey: ["task", id] });
      query.removeQueries({ queryKey: ["task-monitor", id] });
      void query.invalidateQueries({ queryKey: ["snapshot"] });
      void query.invalidateQueries({ queryKey: ["trash"] });
      void query.invalidateQueries({ queryKey: ["evolution"] });
      if (leavesChat && useUI.getState().sessionId === chat?.id)
        ui.set({ sessionId: origin });
      if (useUI.getState().selectedTask === id) ui.set({ selectedTask: null });
      ui.notify(boardMessages.zh.purgedNotice);
    } catch (error) {
      setActionError(error);
    } finally {
      setPending(null);
    }
  };
  const openChat = async () => {
    if (!task) return;
    const session = await api<ChatSession>("/api/sessions", {
      taskId: task.id,
    });
    cacheSession(query, session);
    await query.invalidateQueries({ queryKey: ["snapshot"] });
    ui.set({ sessionId: session.id, view: "chat", split: false, selectedTask: null });
  };
  return (
    <Sheet
      open={!!ui.selectedTask}
      onOpenChange={(open) => {
        if (!open) ui.set({ selectedTask: null });
      }}
      title={t(boardMessages, "taskDetails")}
      heading={task?.title}
      headerClassName="drawer-heading"
      headerActions={task && !task.deletedAt && (
        <Button
          className="task-delete-trigger"
          aria-label={t(boardMessages, "deleteTask")}
          title={t(boardMessages, "moveTrash")}
          disabled={!!pending}
          onClick={() => void removeTask()}
        >
          <Trash2 size={15} />
        </Button>
      )}
      className="task-details-sheet"
    >
      {error ? (
        <div className="drawer-loading">{presentError(locale, error)}</div>
      ) : !task ? (
        <div className="drawer-loading">{t(boardMessages, "readingTask")}</div>
      ) : (
        <>
          <div className="drawer-context">
            <div className="drawer-meta">
              <button onClick={() => copy(task.id)} title={t(boardMessages, "copyTaskId")}>
                {short(task.id)} <Copy size={11} />
              </button>
              <span className={cn("badge", task.status)}>
                {localizedStatus(task.status, locale)}
              </span>
              {task.deletedAt && <span className="badge trashed">{t(boardMessages, "trash")}</span>}
              <Button
                aria-label={t(boardMessages, "talkLead")}
                title={t(boardMessages, "talkLead")}
                disabled={!!task.deletedAt}
                onClick={() => void openChat()}
              >
                <MessageSquare size={16} />
              </Button>
            </div>
            <TaskTagList tags={task.tags} className="detail-tags" />
            <PrototypeAttachments items={task.prototypes} />
            <p>{presentRuntimeFact(locale, task.phase)}</p>
            {task.pauseReason && (
              <p className="pause-reason">{presentRuntimeFact(locale, task.pauseReason)}</p>
            )}
            {task.deletedAt && (
              <p className="trash-meta">
                {t(boardMessages, "deletedAt", { date: new Date(task.deletedAt).toLocaleString(locale, {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                }) })}
              </p>
            )}
            {pending && (
              <p className="detail-action-state" role="status">
                {pending === "delete"
                  ? t(boardMessages, "deleting")
                  : pending === "restore"
                    ? t(boardMessages, "restoring")
                    : t(boardMessages, "purging")}
              </p>
            )}
            {!!actionError && (
              <p className="detail-action-error" role="alert">
                {presentError(locale, actionError)}
              </p>
            )}
            {task.deletedAt &&
              (confirmPurge ? (
                <div
                  className="trash-confirm"
                  role="group"
                  aria-label={t(boardMessages, "purgeConfirm")}
                >
                  <p>
                    <strong>{task.title}</strong>{" "}
                    {t(boardMessages, "purgeWarning")}
                  </p>
                  <div>
                    <button
                      type="button"
                      disabled={!!pending}
                      onClick={() => setConfirmPurge(false)}
                    >
                      {t(boardMessages, "cancel")}
                    </button>
                    <Button
                      variant="primary"
                      size="small"
                      disabled={!!pending}
                      onClick={() => void purgeTask()}
                    >
                      {t(boardMessages, "purge")}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="detail-actions">
                  <Button
                    variant="outline"
                    size="small"
                    disabled={!!pending}
                    onClick={() => void restoreTask()}
                  >
                    <RotateCcw size={13} /> {t(boardMessages, "restore")}
                  </Button>
                  <Button
                    variant="outline"
                    size="small"
                    disabled={!!pending}
                    onClick={() => setConfirmPurge(true)}
                  >
                    <Trash2 size={13} /> {t(boardMessages, "deleteForever")}
                  </Button>
                </div>
              ))}
          </div>
          <div className="task-details-panels">
            <TaskMemory key={task.id} taskId={task.id} onOpen={onOpenMemory} />
            <details className="detail-section todos-section" open>
              <summary>
                <DisclosureIcon />
                {t(boardMessages, "progress")}{" "}
                <span>
                  {task.todos.filter((t) => t.done).length.toLocaleString(locale)} /{" "}
                  {task.todos.length.toLocaleString(locale)}
                </span>
              </summary>
              <div className="todo-list">
                {task.todos.length ? (
                  task.todos.map((todo) => (
                    <div
                      className={cn("todo", todo.done && "done")}
                      key={todo.id}
                    >
                      {todo.done
                        ? <SquareCheck className="todo-mark" size={14} aria-hidden="true" />
                        : <Square className="todo-mark" size={14} aria-hidden="true" />}
                      <span>{todo.text}</span>
                    </div>
                  ))
                ) : (
                  <div className="detail-empty">
                    {t(boardMessages, "noTodos")}
                  </div>
                )}
              </div>
            </details>
            <details className="detail-section team-section">
              <summary>
                <DisclosureIcon />
                Worker Team{" "}
                <span>
                  {task.executions.filter((e) => e.role === "worker").length.toLocaleString(locale)}
                </span>
              </summary>
              <div className="worker-list">
                {task.executions
                  .filter((e) => e.role === "worker")
                  .map((worker) => (
                    <div className="worker-row" key={worker.id}>
                      <Avatar seed={worker.id} />
                      <div className="worker-info">
                        <b className="worker-name">{worker.name}</b>
                        <small className="worker-facts">
                          <span className="worker-model">{worker.model}</span>
                          <span className="worker-thinking">
                            {thinkingLabel(worker.thinkingLevel, locale)}
                          </span>
                        </small>
                      </div>
                      <div className="worker-actions">
                        <span className="worker-status">
                          {worker.status === "running"
                            ? t(boardMessages, "running")
                            : worker.status === "completed"
                              ? t(boardMessages, "submitted")
                              : worker.status === "paused"
                                ? t(boardMessages, "paused")
                                : t(boardMessages, "workerFailed")}
                        </span>
                        <button
                          className="worker-id"
                          aria-label={t(boardMessages, "copyWorker")}
                          title={t(boardMessages, "copyWorker")}
                          onClick={() => copy(worker.id)}
                        >
                          {short(worker.id)} <Copy size={10} />
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </details>
            <TaskLog
              key={task.id}
              task={task}
              filter={filter}
              setFilter={setFilter}
            />
            <TaskMonitor key={`monitor-${task.id}`} task={task} />
          </div>
        </>
      )}
    </Sheet>
  );
}

// Resolve the viewer's conversation link after loading this tab's current
// preferences, so a detached window never writes an older composer draft.
const linkedTask = new URLSearchParams(location.search).get("task");
if (location.pathname === "/" && linkedTask && /^T-[a-z0-9-]+$/i.test(linkedTask)) {
  useUI.getState().set({selectedTask:linkedTask});
  const url = new URL(location.href);
  url.searchParams.delete("task");
  history.replaceState(null, "", url);
}
const chatLink = new URLSearchParams(location.search).get("chat");
if (location.pathname === "/" && chatLink && /^S-[a-zA-Z0-9-]+$/.test(chatLink)) {
  useUI.getState().set({ sessionId: chatLink, view: "chat", split: false });
  const url = new URL(location.href);
  url.searchParams.delete("chat");
  history.replaceState(null, "", url);
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LanguageProvider>
      <QueryClientProvider client={client}>
        {location.pathname === "/preview" ? <PreviewWindow /> : <ModelSettingsProvider><App /></ModelSettingsProvider>}
      </QueryClientProvider>
    </LanguageProvider>
  </React.StrictMode>,
);
