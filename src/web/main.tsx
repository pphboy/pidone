import { PrototypeAttachment } from "./components/prototype-attachment";
import { PreviewFrame } from "./components/preview-frame";
import { ChangeReader, type ChangeReaderHandle } from "./components/change-reader";
import type { PrototypeReference } from "../shared/prototype";
import { trashMessages } from "./i18n/trash-settings.messages";
import React, { useEffect, useRef, useState, useCallback } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
  useQuery,
} from "@tanstack/react-query";
import {
  Check,
  CheckCheck,
  ArrowLeft,
  Eye,
  FileText,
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
import { Avatar, Button, Sheet, cn } from "./components/ui";
import { api, serviceApi, cacheSession, useEvents, useSnapshot, useTask } from "./api";
import { currentProjectId, isProjectPreview, isProjectHome, projectPage, projectStatusKey, projectsKey, serviceClient } from "./project-context";
import type { ProjectSummary } from "../shared/projects";
import { ProjectManagerContent, ProjectPreparationNotice, allowProjectNavigation, presentProjectError } from "./components/project-manager";
import { projectMessages } from "./i18n/projects.messages";
import { useUI } from "./state";
import { registerMessageNavigation } from "./message-navigation";
import type { Message } from "../shared/contracts";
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
import { MemoryLibrary, memoryMessages } from "./components/memory";
import { workspaceMessages } from "./i18n/workspace.messages";
import { TaskToolbar, WorkspaceHeader } from "./components/workspace-header";
import { TaskTagList, TaskTags } from "./components/task-tags";
import { filterTasks } from "./tags";
import { boardColumn, localizedStatus, taskCardStatusText } from "./task-status";
import { tagIdentity } from "../shared/tags";
import { Evolution } from "./components/evolution";
import { TaskElapsed } from "./components/task-elapsed";
import { ModelSettingsProvider, ModelSetupNotice } from "./components/model-settings";
import { TaskMonitor } from "./components/task-monitor";
import { LogIdentityAvatar } from "./components/task-log";
import { TaskTeam } from "./components/task-team";
import { LanguageProvider, useI18n, translate, type Locale } from "./i18n";
import { boardMessages } from "./i18n/board.messages";
import { elapsedMessages } from "./i18n/elapsed.messages";
import { presentError, presentRuntimeFact } from "./presentation";
import "./styles.css";
import "./workspace.css";

const createProjectClient = () => new QueryClient({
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
      data-form={entry.form}
      data-settled={entry.settled}
      data-pending={entry.pending ? "true" : undefined}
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

function App({ project }: { project: ProjectSummary }) {
  const { locale, t } = useI18n();
  const snapshot = useSnapshot(),
    [search, setSearch] = useState(""),
    [selectedTag, setSelectedTag] = useState<string | null>(null),
    ui = useUI();
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const [viewportHeight, setViewportHeight] = useState(window.innerHeight);
  const [completedExpanded, setCompletedExpanded] = useState(false);
  const [memoryTarget, setMemoryTarget] = useState<string | null>(null);
  const query = useQueryClient();
  const navigation = useRef(0);
  const [source, setSource] = useState<{ sessionId: string; messageId: string; done: (ok: boolean) => void; cancel: () => void } | null>(null);
  const sourceRef = useRef<typeof source>(null);
  useEffect(() => registerMessageNavigation(async (sessionId, messageId) => {
    const token = ++navigation.current;
    sourceRef.current?.cancel();
    sourceRef.current = null;
    setSource(null);
    const initial = useUI.getState();
    const initialSession = initial.sessionId, initialView = initial.view;
    try {
      const sessions = query.getQueryData<Snapshot>(["snapshot"])?.sessions;
      if (!sessions?.some(row => row.id === sessionId && row.target === "main")) return false;
      const messages = await api<Message[]>(`/api/sessions/${encodeURIComponent(sessionId)}/messages`);
      if (token !== navigation.current || useUI.getState().sessionId !== initialSession || useUI.getState().view !== initialView) throw new DOMException("Superseded", "AbortError");
      if (!messages.some(row => row.id === messageId)) return false;
      query.setQueryData(["messages", sessionId], messages);
      return await new Promise<boolean>((resolve, reject) => {
        const target = { sessionId, messageId, done: resolve, cancel: () => reject(new DOMException("Superseded", "AbortError")) };
        sourceRef.current = target;
        setSource(target);
        const current = useUI.getState();
        const visibleSplit = current.split && current.view !== "chat" && window.innerWidth >= 970 && window.innerHeight >= 360;
        current.set({ sessionId, ...(visibleSplit ? {} : { view: "chat", split: false, selectedTask: null }), showSessions: false });
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      return false;
    }
  }), [query]);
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
  const view = ui.view;
  const split = ui.split && wide && view !== "chat";
  const sidebarLimit = Math.max(320, Math.min(Math.round((viewportWidth - 54) * 0.6), viewportWidth - 54 - 360));
  const sidebarWidth = Math.max(320, Math.min(ui.sidebarWidth, sidebarLimit));
  const cursor = useRef<number | undefined>(undefined);
  const restoredSelection = useRef(false);
  if (snapshot.data && cursor.current === undefined)
    cursor.current = snapshot.data.lastSeq;
  useEvents(cursor.current, project.runtimeId!);
  const data = snapshot.data;
  useEffect(() => {
    if (
      !restoredSelection.current &&
      data &&
      (!ui.sessionId || !data.sessions.some((s) => s.id === ui.sessionId))
    ) {
      if (chatLink && ui.sessionId === chatLink) ui.notify(t(projectMessages, "objectUnavailable"));
      ui.set({
        sessionId: data.sessions.find((s) => s.target === "main")?.id ?? null,
      });
    }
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
      <WorkspaceHeader project={project.name} path={project.path} pendingIds={data.pendingMainActionIds} />
      <nav className="workspace-rail" aria-label={t(workspaceMessages, "navigation")}>
        {([ ["chat", MessagesSquare], ["board", PanelsTopLeft], ["evolution", GitBranch], ["files", Folder], ["memory", BookOpen] ] as const).map(([viewName, Icon]) => <div className="workspace-rail-entry" key={viewName}>
          <button type="button" aria-label={viewName === "memory" ? t(memoryMessages, "title") : t(workspaceMessages, viewName)} aria-current={view === viewName ? "page" : undefined} onClick={() => { if (view === viewName) return; ui.set(viewName === "chat" ? { view: viewName, split: false } : { view: viewName, lastWork: viewName }); }}><Icon size={19} aria-hidden="true" /></button>
          <span className="workspace-rail-tip" aria-hidden="true">{viewName === "memory" ? t(memoryMessages, "title") : t(workspaceMessages, viewName)}</span>
        </div>)}
      </nav>
      <div className="workspace-chat" hidden={view !== "chat" && !split}><Chat data={data} visible={view === "chat" || split} source={source} onSourceDone={(ok) => { sourceRef.current?.done(ok); sourceRef.current = null; setSource(null); }} /></div>
      <ChatSidebar width={sidebarWidth} maxWidth={sidebarLimit} active={split} />
      <main className="task-area" hidden={view !== "board"}>
        <ProjectPreparationNotice project={project} />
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
      <TaskDetails onOpenMemory={id => { setMemoryTarget(id); ui.set({ view: "memory", lastWork: "memory", selectedTask: null }); }} />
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
    preview = data ? taskLogPreview(data, locale).at(-1) : undefined;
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
        <TaskElapsed taskId={task.id} elapsed={task.elapsed} />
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
    [pending, setPending] = useState<"delete" | "restore" | "purge" | null>(null),
    [confirmPurge, setConfirmPurge] = useState(false),
    [actionError, setActionError] = useState<unknown>(null);
  const [tab, setTab] = useState<"task" | "team">("task");
  const [reading, setReading] = useState<"goal" | "change" | PrototypeReference | null>(null);
  const [logReading, setLogReading] = useState(false);
  const changeReader = useRef<ChangeReaderHandle>(null);
  const readingOrigin = useRef<HTMLElement>(null);
  const readingHeading = useRef<HTMLHeadingElement>(null);
  const read = (next: NonNullable<typeof reading>, origin: HTMLElement) => {
    readingOrigin.current = origin;
    setReading(next);
  };
  const closeReading = () => {
    setReading(null);
    requestAnimationFrame(() => readingOrigin.current?.focus({ preventScroll: true }));
  };
  useEffect(() => {
    if (tab === "task" && reading) readingHeading.current?.focus({ preventScroll: true });
  }, [tab, reading]);
  useEffect(() => {
    setTab("task");
    setReading(null);
    setLogReading(false);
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
      headerActionsBeforeClose
      headerActions={task && <>
        <Button className="task-header-chat" aria-label={t(boardMessages, "talkLead")} title={t(boardMessages, "talkLead")} disabled={!!task.deletedAt} onClick={() => void openChat()}><MessageSquare size={16} /></Button>
        {!task.deletedAt && <Button
          className="task-delete-trigger"
          aria-label={t(boardMessages, "deleteTask")}
          title={t(boardMessages, "moveTrash")}
          disabled={!!pending}
          onClick={() => void removeTask()}
        >
          <Trash2 size={15} />
        </Button>}
      </>}
      className={cn("task-details-sheet", (tab === "task" ? reading : logReading) && "task-details-reading")}
      onEscapeKeyDown={event => {
        if (tab !== "task" || !reading) return;
        event.preventDefault();
        if (!changeReader.current?.closeDirectory()) closeReading();
      }}
    >
      {error ? (
        <div className="drawer-loading">{presentError(locale, error)}</div>
      ) : !task ? (
        <div className="drawer-loading">{t(boardMessages, "readingTask")}</div>
      ) : (
        <>
          <div className="task-detail-layout">
          <div className="drawer-context">
            <div className="drawer-meta">
              <span className="detail-task-id">{short(task.id)}</span><button className="detail-copy" aria-label={t(boardMessages, "copyTaskId")} onClick={() => copy(task.id)} title={t(boardMessages, "copyTaskId")}><Copy size={14} /></button>
              <span className={cn("badge", task.status)}>
                {localizedStatus(task.status, locale)}
              </span>
              {task.deletedAt && <span className="badge trashed">{t(boardMessages, "trash")}</span>}
              <TaskElapsed taskId={task.id} elapsed={task.elapsed} variant="detail" />
            </div>
            <TaskTagList tags={task.tags} className="detail-tags" />
            <p>{presentRuntimeFact(locale, task.phase)}</p>
            <p className="task-elapsed-rule" data-elapsed-rule={task.elapsed ? "current" : "historical"}>
              {t(elapsedMessages, task.elapsed ? "rule" : "historicalRule")}
            </p>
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
                      aria-label={t(boardMessages, "cancel")}
                      title={t(boardMessages, "cancel")}
                      disabled={!!pending}
                      onClick={() => setConfirmPurge(false)}
                    >
                      <X size={16} />
                    </button>
                    <Button
                      variant="primary"
                      size="small"
                      aria-label={t(boardMessages, "purge")}
                      title={t(boardMessages, "purge")}
                      disabled={!!pending}
                      onClick={() => void purgeTask()}
                    >
                      <Trash2 size={16} />
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="detail-actions">
                  <Button
                    variant="outline"
                    size="small"
                    disabled={!!pending}
                    aria-label={t(boardMessages, "restore")}
                    title={t(boardMessages, "restore")}
                    onClick={() => void restoreTask()}
                  >
                    <RotateCcw size={16} />
                  </Button>
                  <Button
                    variant="outline"
                    size="small"
                    disabled={!!pending}
                    aria-label={t(boardMessages, "deleteForever")}
                    title={t(boardMessages, "deleteForever")}
                    onClick={() => setConfirmPurge(true)}
                  >
                    <Trash2 size={16} />
                  </Button>
                </div>
              ))}
          </div>
          <div className="task-detail-tabs" role="tablist" aria-label={t(boardMessages, "detailSections")} onKeyDown={(event) => {
            const next = event.key === "ArrowRight" || event.key === "ArrowLeft" ? (tab === "task" ? "team" : "task") : event.key === "Home" ? "task" : event.key === "End" ? "team" : undefined;
            if (next) { event.preventDefault(); setTab(next); document.getElementById(`task-detail-tab-${next}`)?.focus(); }
          }}>
            {(["task", "team"] as const).map((name) => <button type="button" role="tab" id={`task-detail-tab-${name}`} aria-controls={`task-detail-panel-${name}`} aria-selected={tab === name} tabIndex={tab === name ? 0 : -1} key={name} onClick={() => setTab(name)}>{t(boardMessages, name === "task" ? "taskTab" : "teamTab")}</button>)}
          </div>
          <div className="task-details-panels">
            <div className="task-reading-layout" id="task-detail-panel-task" role="tabpanel" aria-labelledby="task-detail-tab-task" hidden={tab !== "task"} data-reading={!!reading}>
            <div className="task-content-panel" tabIndex={0}>
            <section className="task-goal">
              <div className="task-section-heading">
                <h3>{t(boardMessages, "taskGoal")}</h3>
                <button type="button" aria-label={t(boardMessages, "expandGoal")} title={t(boardMessages, "expandGoal")}
                  onClick={event => read("goal", event.currentTarget)}><Eye size={16} aria-hidden="true" /></button>
              </div>
              <p id="task-goal-text" className="task-goal-clamped">{task.confirmedGoal}</p>
            </section>
            {(task.changeName || task.changeRoot || !!task.prototypes?.length) && <section className="task-materials">
              <div className="task-section-heading"><h3>{t(boardMessages, "materials")}</h3></div>
              {task.prototypes?.map(item => {
                const version = /-v\d+\/$/.exec(item.path)?.[0].slice(1, -1);
                const label = t(boardMessages, "openPrototype", { title: item.title });
                const current = typeof reading === "object" && reading?.path === item.path;
                return <div className="task-material-row task-material-row-prototype" key={item.path}>
                  <button type="button" className="task-material-button" aria-label={label} title={label}
                    aria-current={current || undefined} onClick={event => read(item, event.currentTarget)}>
                    <span>{item.title}{version && <small>{version}</small>}</span>
                    <Eye size={16} aria-hidden="true" />
                  </button>
                </div>;
              })}
              {(task.changeName || task.changeRoot) && <div className="task-material-row">
                <span>{t(boardMessages, "changeMaterial")}</span>
                <button type="button" aria-label={t(boardMessages, "openChange")} title={t(boardMessages, "openChange")}
                  onClick={event => read("change", event.currentTarget)}><FileText size={16} aria-hidden="true" /></button>
              </div>}
            </section>}
            <section className="detail-section todos-section">
              <div className="task-section-heading">
                <h3>{t(boardMessages, "progress")}</h3>{" "}
                <span>
                  {task.todos.filter((t) => t.done).length.toLocaleString(locale)} /{" "}
                  {task.todos.length.toLocaleString(locale)}
                </span>
              </div>
              {task.todos.length > 0 && <progress className="task-progress" aria-label={t(boardMessages, "progress")} value={task.todos.filter(todo => todo.done).length} max={task.todos.length} />}
              <div className="todo-list" id="task-todo-list">
                {task.todos.length ? (
                  task.todos.map((todo) => (
                    <div
                      className={cn("todo", todo.done && "done")}
                      key={todo.id}
                    >
                      {todo.done
                        ? <SquareCheck className="todo-mark" size={14} aria-hidden="true" />
                        : <Square className="todo-mark" size={14} aria-hidden="true" />}
                      <span aria-label={`${t(boardMessages, todo.done ? "todoDone" : "todoPending")}: ${todo.text}`}>{todo.text}</span>
                    </div>
                  ))
                ) : (
                  <div className="detail-empty">
                    {t(boardMessages, "noTodos")}
                  </div>
                )}
              </div>
            </section>
            </div>
            {reading && <section className="task-reading-pane" aria-labelledby="task-reading-heading">
              <header className={cn("task-reading-header", reading === "change" && "task-reading-label")}>
                {reading !== "change" && <button type="button" aria-label={t(boardMessages, "backToTask")} title={t(boardMessages, "backToTask")} onClick={closeReading}><ArrowLeft size={16} aria-hidden="true" /></button>}
                <h3 id="task-reading-heading" ref={readingHeading} tabIndex={-1}>
                  {reading === "goal" ? t(boardMessages, "taskGoal") : reading === "change" ? t(boardMessages, "changeMaterial") : reading.title}
                </h3>
              </header>
              {reading === "change" ? <ChangeReader ref={changeReader} identity={`task:${task.id}`} active={tab === "task"}
                directoryUrl={`/api/tasks/${task.id}/change`} fileUrl={`/api/tasks/${task.id}/change/file`} back={closeReading} onBackLabel={t(boardMessages, "backToTask")} />
                : reading === "goal" ? <div className="task-reading-document"><p className="task-goal-full" data-task-goal-full>{task.confirmedGoal}</p></div>
                : <div className="task-reading-document task-reading-document-prototype">
                  <PrototypeAttachment key={reading.path} item={reading} detail inline
                    frame={(source, onRetry) => <PreviewFrame key={source} source={source} title={reading.title} onRetry={onRetry} onEscape={closeReading} />} />
                </div>}
            </section>}
            </div>
            <div className="task-team-panel" id="task-detail-panel-team" role="tabpanel" aria-labelledby="task-detail-tab-team" hidden={tab !== "team"}>
              <TaskTeam key={task.id} task={task} active={tab === "team"} reading={logReading}
                onRead={() => setLogReading(true)} onCloseReader={() => setLogReading(false)}
                monitor={<TaskMonitor task={task} onOpenMemory={onOpenMemory} />} />
            </div>
          </div>
          </div>
        </>
      )}
    </Sheet>
  );
}

// Resolve the viewer's conversation link after loading this tab's current
// preferences, so a detached window never writes an older composer draft.
const linkedTask = new URLSearchParams(location.search).get("task");
if (currentProjectId && !isProjectPreview && linkedTask && /^T-[a-z0-9-]+$/i.test(linkedTask)) {
  useUI.getState().set({selectedTask:linkedTask});
  const url = new URL(location.href);
  url.searchParams.delete("task");
  history.replaceState(null, "", url);
}
const chatLink = new URLSearchParams(location.search).get("chat");
if (currentProjectId && !isProjectPreview && chatLink && /^S-[a-zA-Z0-9-]+$/.test(chatLink)) {
  useUI.getState().set({ sessionId: chatLink, view: "chat", split: false });
  const url = new URL(location.href);
  url.searchParams.delete("chat");
  history.replaceState(null, "", url);
}

// An explicit "Open" link can start a previously stopped project. Consume the
// intent once; ordinary reloads and live-connection retries only read status.
const explicitOpen = !!currentProjectId && new URLSearchParams(location.search).get("open") === "1";
if (explicitOpen) {
  const url = new URL(location.href); url.searchParams.delete("open"); history.replaceState(null, "", url);
}

function ProjectStatusPage({ project, loading, error, onStart }: {
  project?: ProjectSummary; loading?: boolean; error?: unknown; onStart?: () => void;
}) {
  const { t,locale } = useI18n();
  const bindingUnavailable = project?.status === "running" && project.error !== null;
  const phase = loading ? "starting" : bindingUnavailable ? "failed" : project?.status ?? "failed";
  const explanation = loading || phase === "starting" || phase === "unloaded" ? t(projectMessages,"startingHelp")
    : phase === "stopping" ? t(projectMessages,"stoppingHelp")
    : phase === "stopped" ? t(projectMessages,"stoppedHelp")
    : bindingUnavailable ? t(projectMessages,"unavailableRunningHelp")
    : currentProjectId ? t(projectMessages,"removedHelp") : t(projectMessages,"invalidLink");
  return <div className="project-status-page">
    <WorkspaceHeader project={project?.name ?? currentProjectId} path={project?.path} settings={false}/>
    <main className="project-status-card">
      <h1>{t(projectMessages,phase === "failed" ? "unavailable" : phase)}</h1>
      <p>{explanation}</p>
      {(project?.error || error != null) && <p className="project-error" role="alert">{error != null ? presentError(locale,error) : project ? presentProjectError(locale,project) : ""}</p>}
      <div className="project-status-actions">
        {onStart && !loading && phase!=="starting" && phase!=="stopping" && <Button size="default" variant="primary" onClick={onStart}>{t(projectMessages, phase==="failed"?"retry":"start")}</Button>}
        <Button asChild size="default" variant="outline"><a href="/" onClick={event=>{if(!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey&&!allowProjectNavigation(t(projectMessages,"discardAttachments")))event.preventDefault()}}>{t(projectMessages,"home")}</a></Button>
      </div>
    </main>
  </div>;
}
function RunningProject({ project }: { project: ProjectSummary }) {
  const [client] = useState(createProjectClient);
  useEffect(() => () => {
    client.clear();
    useUI.getState().set({ streams: {}, replyActivities: {}, pendingReplyMessages: {}, activeWorkers: null, chatErrors: {} });
  }, [client]);
  return <QueryClientProvider client={client}>{isProjectPreview ? <PreviewWindow /> : <ModelSettingsProvider><App project={project}/></ModelSettingsProvider>}</QueryClientProvider>;
}
function ProjectDocument() {
  const id = currentProjectId!;
  const status = useQuery({ queryKey:projectStatusKey,
    queryFn:({signal})=>serviceApi<ProjectSummary>("/api/projects/"+id,undefined,{signal}),
    refetchInterval:query=>query.state.data?.status==="running" && query.state.data.error===null ? false : 1500,
    retry:false, refetchOnWindowFocus:true,
  }, serviceClient);
  const [opening,setOpening]=useState(false),[error,setError]=useState<unknown>(null);
  const attempted = useRef(false);
  const start=useCallback(async()=>{
    setOpening(true);setError(null);
    try {
      const project = await serviceApi<ProjectSummary>("/api/projects/"+id+"/start",{});
      serviceClient.setQueryData(projectStatusKey,project);
      void serviceClient.invalidateQueries({queryKey:projectsKey});
    } catch(value) {
      setError(value);
      void serviceClient.invalidateQueries({queryKey:projectStatusKey});
    } finally {setOpening(false)}
  },[id]);
  useEffect(()=>{
    if (!status.data || attempted.current) return;
    attempted.current=true;
    if(status.data.status==="unloaded" || (explicitOpen && ["stopped","failed","running"].includes(status.data.status))) void start();
  },[status.data,start]);
  useEffect(()=>{
    if(status.data?.name) document.title="PiDone · "+status.data.name;
  },[status.data?.name]);
  if (status.data?.status==="running" && status.data.error===null && !status.isError)
    return <RunningProject key={status.data.runtimeId} project={status.data}/>;
  return <ProjectStatusPage project={status.data} loading={status.isPending || opening} error={error ?? status.error} onStart={status.data && !status.isError ? ()=>void start() : undefined}/>;
}
function Home() {
  return <div className="project-home"><WorkspaceHeader project={null} settings={false}/><ProjectManagerContent/></div>;
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LanguageProvider>
      <QueryClientProvider client={serviceClient}>
        {currentProjectId ? <ProjectDocument/> : isProjectHome ? <Home/> : <ProjectStatusPage/>}
      </QueryClientProvider>
    </LanguageProvider>
  </React.StrictMode>,
);
