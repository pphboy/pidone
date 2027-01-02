import { PrototypeAttachment } from "./components/prototype-attachment";
import { MaterialSwitcher, ReaderExpand, prototypeMaterialLabels } from "./components/material-switcher";
import { ReaderIcon } from "./components/reader-tools";
import { ChangeReader, type ChangeReaderHandle } from "./components/change-reader";
import type { PrototypeReference } from "../shared/prototype";
import { useTaskTrashAction, taskOutcomeUncertain } from "./components/trash-settings";
import { trashMessages } from "./i18n/trash-settings.messages";
import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback, useId } from "react";
import { createRoot } from "react-dom/client";
import { installHoverIntent } from "./hover-intent";
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
  useQuery,
} from "@tanstack/react-query";
import {
  CheckCheck,
  ArrowLeft,
  ChevronRight,
  FileText,
  Circle,
  CircleCheck,
  ClipboardCheck,
  Files,
  LoaderCircle,
  MessageSquare,
  MessagesSquare,
  PanelsTopLeft,
  Folder,
  BookOpen,
  Pause,
  Plus,
  RotateCcw,
  Square,
  SquareCheck,
  Trash2,
  X,
} from "lucide-react";
import { ConfirmDialog, Avatar, Button, Sheet, cn, restoreDialogFocus, useNativeSelectEscape } from "./components/ui";
import { api, isDeletedSession, serviceApi, cacheSession, readTaskForNavigation, readTaskDeliveries, useEvents, useSnapshot, useTask } from "./api";
import { taskDetailKey } from "./task-detail-query";
import { currentProjectId, isProjectPreview, isProjectHome, projectPage, projectStatusKey, projectsKey, serviceClient } from "./project-context";
import type { ProjectSummary } from "../shared/projects";
import { ProjectManagerContent, ProjectPreparationNotice, allowProjectNavigation, presentProjectError } from "./components/project-manager";
import { projectMessages } from "./i18n/projects.messages";
import { beginTaskRequest, clearDeletedSession, useUI } from "./state";
import { openReviewAttention, registerMessageNavigation, registerReviewNavigation, type ReviewDestination } from "./message-navigation";
import type { Message } from "../shared/contracts";
import {
  latestTaskLogPreview, logIdentityName,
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
import { DeliveryReview, type DeliveryReviewHandle } from "./components/delivery-review";
import { deliveryReviewShellMessages as reviewMessages } from "./i18n/delivery-review-shell.messages";
import { ProjectFiles } from "./components/project-files";
import { MemoryLibrary, memoryMessages } from "./components/memory";
import { workspaceMessages } from "./i18n/workspace.messages";
import { TaskToolbar, WorkspaceHeader } from "./components/workspace-header";
import { TaskTagList, TaskTags } from "./components/task-tags";
import { filterTasks } from "./tags";
import { boardColumn, boardColumns, localizedStatus, taskCardStatusText } from "./task-status";
import { tagIdentity } from "../shared/tags";
import { TaskElapsed } from "./components/task-elapsed";
import { IdentityCopy } from "./components/identity-copy";
import { ModelSettingsProvider, ModelSetupNotice } from "./components/model-settings";
import { GlobalSettings } from "./components/global-settings";
import { ToastProvider } from "./components/toast";
import { TaskMonitor } from "./components/task-monitor";
import { LogIdentityAvatar } from "./components/task-log";
import { TaskTeam, type TaskTeamHandle } from "./components/task-team";
import { LanguageProvider, useI18n, translate, type Locale } from "./i18n";
import { ThemeProvider } from "./theme";
import { boardMessages } from "./i18n/board.messages";
import { presentError, presentRuntimeFact } from "./presentation";
import "./styles.css";
import "./workspace.css";
import "./focus.css";
import "./focus-modality";
import "./components/delivery-review-shell.css";

const createProjectClient = () => new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
const boardColumnIcons = { queued: Circle, active: LoaderCircle, pending_review: ClipboardCheck, completed: CircleCheck };
const taskDetailTabs = ["task", "team", "review"] as const;
type TaskDetailTab = typeof taskDetailTabs[number];
type ReviewContext = { revision: number | null; canRequest: boolean };
const emptyReviewContext: ReviewContext = { revision: null, canRequest: false };
const thinkingLabel = (level: ThinkingLevel | null | undefined, locale: Locale) =>
  translate(locale, boardMessages, "thinking", { level: level ?? translate(locale, boardMessages, "notRecorded") });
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
  const key = entry?.key;
  useEffect(() => {
    // The first usable detail (including when the board reappears) is a
    // snapshot, not a new log. Only changes to a mounted readout can roll in.
    if (key === previous.current) return;
    previous.current = key;
    setEntering(!!key);
    if (!key) return;
    const timer = setTimeout(() => setEntering(false), 360);
    return () => clearTimeout(timer);
  }, [key]);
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
      data-action-hint={`${identityName} · ${entry.action}\n${entry.text}`}
    >
      <LogIdentityAvatar identity={entry.identity} />
      <span className="sr-only">{entry.action}</span>
      <span className="card-log-content" key={entry.key}>
        <b>{identityName}</b>
        <span className="card-log-text">{entry.text}</span>
      </span>
      <time dateTime={entry.createdAt}>{clock(entry.createdAt, locale)}</time>
    </div>
  );
}

function UnavailableLink({ kind, text, onDismiss }: { kind: "chat" | "review"; text: string; onDismiss: React.MouseEventHandler<HTMLButtonElement> }) {
  const { t } = useI18n();
  const label = t(boardMessages, "dismissLink");
  return <aside className="workbench-link-problem tool-hint-scope" data-link-problem={kind}>
    <p role="status">{text}</p>
    <Button type="button" aria-label={label} onClick={onDismiss}><X size={15} aria-hidden="true" />
      <span className="tool-hint" aria-hidden="true">{label}</span>
    </Button>
  </aside>;
}

const taskDestinationChanged = (before: ReturnType<typeof useUI.getState>, after: ReturnType<typeof useUI.getState>) =>
  before.selectedTask !== after.selectedTask || before.reviewEntry !== after.reviewEntry || before.sessionId !== after.sessionId ||
  before.view !== after.view || before.split !== after.split;

function App({ project }: { project: ProjectSummary }) {
  const { locale, t } = useI18n();
  const snapshot = useSnapshot(),
    [search, setSearch] = useState(""),
    [selectedTag, setSelectedTag] = useState<string | null>(null);
  const view = useUI(state => state.view);
  const splitPreference = useUI(state => state.split);
  const preferredSidebarWidth = useUI(state => state.sidebarWidth);
  const selectedTask = useUI(state => state.selectedTask);
  const setUI = useUI(state => state.set);
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const [viewportHeight, setViewportHeight] = useState(window.innerHeight);
  const [completedExpanded, setCompletedExpanded] = useState(false);
  const [missingChatLink, setMissingChatLink] = useState<string | null>(null);
  const [missingReviewLink, setMissingReviewLink] = useState<ReviewDestination | "invalid" | null>(null);
  const chatPane = useRef<HTMLDivElement>(null);
  const boardOpener = useRef<{ id: string; column: HTMLElement; index: number } | null>(null);
  const openBoardTask = useCallback((task: Task, opener: HTMLElement) => {
    const card = opener.closest<HTMLElement>(".task-card");
    const column = card?.closest<HTMLElement>(".column");
    if (card && column) {
      boardOpener.current = { id: task.id, column, index: Array.from(column.querySelectorAll(".task-card")).indexOf(card) };
      card.querySelector<HTMLButtonElement>(".card-open")?.focus({ preventScroll: true });
    }
    setUI({ selectedTask: task.id, reviewEntry: task.status === "pending_review" ? { taskId: task.id, revision: task.deliverySummary?.revision } : null });
  }, [setUI]);
  const returnFromTask = useCallback((id: string, toChat: boolean) => {
    const fromBoard = boardOpener.current?.id === id ? boardOpener.current : null;
    if (fromBoard) boardOpener.current = null;
    const state = useUI.getState();
    if (state.selectedTask || document.querySelector('.model-settings-dialog[data-state="open"]')) return false;
    if (toChat && state.view === "chat") {
      const chat = chatPane.current;
      return restoreDialogFocus(chat?.querySelector<HTMLElement>(".composer [role=textbox], .composer textarea")) ||
        restoreDialogFocus(chat?.querySelector<HTMLElement>(".session-trigger"));
    }
    if (!fromBoard || state.view !== "board") return false;
    // SSE may already have removed the opener, or the confirmed receipt may
    // close the sheet just before the board commits its new list. Never focus
    // the row that is leaving even if it is still mounted in this frame.
    const rows = Array.from(fromBoard.column.querySelectorAll<HTMLButtonElement>(".card-open"))
      .filter(row => row.closest<HTMLElement>(".task-card")?.dataset.taskId !== id);
    return restoreDialogFocus(rows[Math.min(fromBoard.index, rows.length - 1)] ?? fromBoard.column.closest<HTMLElement>(".board"));
  }, []);
  const [memoryTarget, setMemoryTarget] = useState<string | null>(null);
  const query = useQueryClient();
  const [source, setSource] = useState<{ sessionId: string; messageId: string; done: (ok: boolean) => void } | null>(null);
  const sourceRef = useRef<typeof source>(null);
  const finishSource = useCallback((ok: boolean) => { sourceRef.current?.done(ok); sourceRef.current = null; setSource(null); }, []);
  const openMemory = useCallback((id: string) => { setMemoryTarget(id); setUI({ view: "memory", lastWork: "memory", selectedTask: null }); }, [setUI]);
  useEffect(() => registerMessageNavigation(async (sessionId, messageId, signal) => {
    const initial = useUI.getState();
    const { sessionId: initialSession, view: initialView, selectedTask: initialTask } = initial;
    try {
      const sessions = query.getQueryData<Snapshot>(["snapshot"])?.sessions;
      if (!sessions?.some(row => row.id === sessionId && row.target === "main")) return false;
      const messages = await api<Message[]>(`/api/sessions/${encodeURIComponent(sessionId)}/messages`, undefined, { signal });
      signal.throwIfAborted();
      const current = useUI.getState();
      if (current.sessionId !== initialSession || current.view !== initialView || current.selectedTask !== initialTask)
        throw new DOMException("Superseded", "AbortError");
      if (isDeletedSession(query, sessionId) || !messages.some(row => row.id === messageId)) return false;
      query.setQueryData(["messages", sessionId], messages);
      return await new Promise<boolean>((resolve, reject) => {
        const abort = () => {
          if (sourceRef.current === target) { sourceRef.current = null; setSource(null); }
          reject(signal.reason);
        };
        const target = { sessionId, messageId, done: (ok: boolean) => { signal.removeEventListener("abort", abort); resolve(ok); } };
        signal.addEventListener("abort", abort, { once: true });
        sourceRef.current = target;
        setSource(target);
        const current = useUI.getState();
        const visibleSplit = current.split && current.view !== "chat" && window.innerWidth >= 970 && window.innerHeight >= 360;
        current.set({ sessionId, selectedTask: null, ...(visibleSplit ? {} : { view: "chat", split: false }), showSessions: false });
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      return false;
    }
  }), [query]);
  useEffect(() => registerReviewNavigation(async ({ taskId, revision }, signal) => {
    // A notification is a locator, not a credential. Resolve it against this
    // project's live task membership and exact persisted release history.
    let superseded = false;
    const unsubscribe = useUI.subscribe((next, previous) => { superseded ||= taskDestinationChanged(previous, next); });
    try {
      const [, list] = await Promise.all([readTaskForNavigation(query, taskId, signal), readTaskDeliveries(taskId, signal)]);
      signal.throwIfAborted();
      if (superseded) throw new DOMException("Superseded", "AbortError");
      const recentTask = query.getQueryData<TaskView>(taskDetailKey(taskId));
      if (recentTask?.id !== taskId || recentTask.deletedAt || !list.versions.some(version => version.revision === revision)) return false;
      setMissingReviewLink(null);
      useUI.getState().set({ selectedTask: taskId, reviewEntry: { taskId, revision } });
      return true;
    } catch (error) {
      signal.throwIfAborted();
      if (superseded) throw new DOMException("Superseded", "AbortError");
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      return false;
    } finally {
      unsubscribe();
    }
  }), [query]);
  useEffect(() => {
    const resize = () => { setViewportWidth(window.innerWidth); setViewportHeight(window.innerHeight); };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useNativeSelectEscape();
  const wide = viewportWidth >= 970 && viewportHeight >= 360;
  const split = splitPreference && wide && view !== "chat";
  const sidebarLimit = Math.max(320, Math.min(Math.round((viewportWidth - 54) * 0.6), viewportWidth - 54 - 360));
  const sidebarWidth = Math.max(320, Math.min(preferredSidebarWidth, sidebarLimit));
  const cursor = useRef<number | undefined>(undefined);
  const restoredSelection = useRef(false);
  if (snapshot.data && cursor.current === undefined)
    cursor.current = snapshot.data.lastSeq;
  useEvents(cursor.current, project.runtimeId!);
  const data = snapshot.data;
  useEffect(() => {
    if (data) {
      const state = useUI.getState();
      const ordered = data.sessions.filter(row => row.target === "main").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(row => row.id);
      const remaining = new Set(ordered);
      for (const [i, id] of state.knownMainSessionIds.entries()) {
        if (remaining.has(id)) continue;
        const prior = state.knownMainSessionIds;
        const next = [...prior.slice(i + 1), ...prior.slice(0, i).reverse()].find(key => remaining.has(key)) ?? ordered[0] ?? null;
        clearDeletedSession(id, next);
      }
      if (state.knownMainSessionIds.join() !== ordered.join()) state.set({ knownMainSessionIds: ordered });
      if (!restoredSelection.current && (!state.sessionId || !data.sessions.some(row => row.id === state.sessionId))) {
        if (state.sessionId && (state.sessionId === chatLink || state.view === "chat" || state.split)) setMissingChatLink(state.sessionId);
        if (useUI.getState().sessionId === state.sessionId) state.set({ sessionId: ordered[0] ?? null });
      }
      restoredSelection.current = true;
    }
    const target = sourceRef.current;
    if (target && isDeletedSession(query, target.sessionId)) {
      target.done(false);
      sourceRef.current = null;
      setSource(null);
    }
  }, [data?.sessions, query]);
  useEffect(() => {
    if (!data || !reviewLink.requested) return;
    const { destination } = reviewLink;
    reviewLink = { requested: false, destination: null };
    const unavailable = () => setMissingReviewLink(destination ?? "invalid");
    if (!destination) { unavailable(); return; }
    void openReviewAttention(destination).then(found => { if (!found) unavailable(); }, error => {
      if (!(error instanceof DOMException && error.name === "AbortError")) unavailable();
    });
  }, [data]);
  const filtered = useMemo(() => data ? filterTasks(data.tasks, search, selectedTag) : [], [data?.tasks, search, selectedTag]);
  const toggleTag = useCallback((tag: string) =>
    setSelectedTag(current => current && tagIdentity(current) === tagIdentity(tag) ? null : tag), []);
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
  const hasFilter = !!search.trim() || !!selectedTag;
  return (
    <div className={cn("workbench", "chat-docked", split && "workbench-split")}
      style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}>
      <div className="workbench-project-heading">
        <WorkspaceHeader project={project.name} path={project.path} pendingIds={data.pendingMainActionIds} />
        {missingReviewLink && <UnavailableLink kind="review" text={missingReviewLink === "invalid" ? t(reviewMessages, "invalidLink") : t(reviewMessages, "linkedUnavailable", { taskId: missingReviewLink.taskId, version: missingReviewLink.revision })}
          onDismiss={event => { event.currentTarget.closest(".workbench")?.querySelector<HTMLElement>('.workspace-rail [aria-current="page"]')?.focus({ preventScroll: true }); setMissingReviewLink(null); }} />}
      </div>
      <nav className="workspace-rail" aria-label={t(workspaceMessages, "navigation")}>
        {([ ["chat", MessagesSquare], ["board", PanelsTopLeft], ["files", Folder], ["memory", BookOpen] ] as const).map(([viewName, Icon]) => <div className="workspace-rail-entry" key={viewName}>
          <button type="button" aria-label={viewName === "memory" ? t(memoryMessages, "title") : t(workspaceMessages, viewName)} aria-current={view === viewName ? "page" : undefined} onClick={() => { if (view === viewName) return; setUI(viewName === "chat" ? { view: viewName, split: false } : { view: viewName, lastWork: viewName }); }}><Icon size={19} aria-hidden="true" /></button>
          <span className="workspace-rail-tip" aria-hidden="true">{viewName === "memory" ? t(memoryMessages, "title") : t(workspaceMessages, viewName)}</span>
        </div>)}
      </nav>
      <div className="workspace-chat" ref={chatPane} hidden={view !== "chat" && !split}>
        {missingChatLink && <UnavailableLink kind="chat" text={t(boardMessages, "missingChatLink", { id: missingChatLink })}
          onDismiss={event => {
            (chatPane.current?.querySelector<HTMLElement>(".session-trigger") ?? event.currentTarget.closest(".workbench")?.querySelector<HTMLElement>('.workspace-rail [aria-current="page"]'))?.focus({ preventScroll: true });
            setMissingChatLink(null);
          }} />}
        <Chat data={data} visible={view === "chat" || split} source={source} onSourceDone={finishSource} />
      </div>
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
          {boardColumns.map((column) => {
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
                      boardVisible={view === "board"}
                      search={search}
                      selectedTag={selectedTag}
                      onSelectTag={toggleTag}
                      onOpen={openBoardTask}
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
                        : t(boardMessages, `${column}Empty`)}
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
      <div className="workspace-files" hidden={view !== "memory"}><MemoryLibrary active={view === "memory"} projectName={project.name} target={memoryTarget} clearTarget={() => setMemoryTarget(null)} /></div>
      <TaskDetails key={selectedTask ?? "closed"} selectedTask={selectedTask} data={data} reviewWide={viewportWidth >= 840}
        onOpenMemory={openMemory} onReturnFocus={returnFromTask} />
    </div>
  );
}

function TaskIdCopy({ value, active }: { value: string; active?: boolean }) {
  const { t } = useI18n();
  return <IdentityCopy value={value} active={active} label={t(boardMessages, "copyTaskId")}
    success={t(boardMessages, "identityCopied")} failure={t(boardMessages, "identityCopyFailed")} />;
}

const TaskCard = memo(function TaskCard({
  task,
  boardVisible,
  search,
  selectedTag,
  onSelectTag,
  onOpen,
}: {
  task: Task;
  boardVisible: boolean;
  search: string;
  selectedTag: string | null;
  onSelectTag(tag: string): void;
  onOpen(task: Task, opener: HTMLElement): void;
}) {
  const { locale, t } = useI18n();
  const inReview = task.status === "pending_review";
  const review = inReview ? task.deliverySummary : null;
  // Detach the hidden card from the task's query entirely. An open detail can
  // still use that key without notifying cards under the hidden board.
  const { data, isError } = useTask(boardVisible && !inReview ? task.id : null),
    workers = data?.executions.filter((e) => e.role === "worker") ?? [],
    todos = data?.todos ?? [],
    done = todos.filter((t) => t.done).length;
  // A hidden card has no log to present; use the latest query data when the
  // board becomes visible again rather than deriving each hidden update.
  const phase = presentRuntimeFact(locale, task.phase);
  const submittedAt = review ? new Date(review.submittedAt).toLocaleString(locale) : undefined;
  const { id, status, executions, events, result, originMainSessionId } = data ?? {};
  const preview = useMemo(() => status && executions && events ? latestTaskLogPreview({ id, status, executions, events, result, originMainSessionId }, locale) : undefined,
    [id, status, executions, events, result, originMainSessionId, locale]);
  return (
    <article
      className="task-card"
      data-task-id={task.id}
      onClick={(e) => {
        // These readouts sit above the stretched title button for pointer hints;
        // a click still opens the card without adding another focus stop.
        if (e.target === e.currentTarget || (e.target as Element).closest("[data-card-readout]")) onOpen(task, e.currentTarget);
      }}
    >
      <div className="card-heading">
        <h2><button type="button" className="card-open" aria-label={t(boardMessages, inReview ? "viewReview" : "viewTask", { title: task.title })} onClick={event => onOpen(task, event.currentTarget)}>{task.title}</button></h2>
        <TaskIdCopy value={task.id} active={boardVisible} />
      </div>
      <TaskTags
        tags={task.tags}
        search={search}
        selectedTag={selectedTag}
        onSelect={onSelectTag}
      />
      <div className="card-meta relative z-[1] cursor-pointer" data-card-readout>
        <span className={cn("badge", task.status)}>
          {taskCardStatusText(task, locale)}
        </span>
        {!inReview && <span className="card-phase" data-action-hint={phase}>{phase}</span>}
        <TaskElapsed taskId={task.id} elapsed={task.elapsed} />
      </div>
      {inReview ? review && (
        <div className="card-review relative z-[1] cursor-pointer" data-card-readout>
          <p className="card-review-summary" data-action-hint={review.summary}>{review.summary}</p>
          <div className="card-review-meta">
            <span><Files size={14} aria-hidden="true" />{t(boardMessages, "reviewEvidenceCount", { count: review.evidenceCount.toLocaleString(locale) })}</span>
            <time dateTime={review.submittedAt} aria-description={submittedAt} data-action-hint={submittedAt}>
              {t(boardMessages, "reviewSubmitted", { time: clock(review.submittedAt, locale) })}
            </time>
          </div>
        </div>
      ) : (
        <>
          <div className="card-log-line relative z-[1] cursor-pointer" data-card-readout>
            {data ? <CardLog entry={preview} /> : isError
              ? <p className="card-log card-detail-error">{t(boardMessages, "cardDetailsFailed")}</p>
              : <div className="card-log" aria-hidden="true"><span className="card-detail-placeholder" /></div>}
          </div>
          <div className="card-bottom">
            {data ? <>
              <div className="avatar-stack relative z-[1] cursor-pointer" data-card-readout>
                {workers.slice(0, 3).map((w) => {
                  const identity = `${w.name} · ${w.model} · ${thinkingLabel(w.thinkingLevel, locale)}`;
                  return <span role="img" aria-label={identity} data-action-hint={identity} key={w.id}>
                    <Avatar seed={w.id} small />
                  </span>;
                })}
                {workers.length > 3 && (
                  <span className="extra-workers">+{(workers.length - 3).toLocaleString(locale)}</span>
                )}
                {!workers.length && <span className="muted tiny">{t(boardMessages, "waitingTeam")}</span>}
              </div>
              <div className="card-progress">
                {!!todos.length && <div className="progress-track"><span style={{ width: `${(done / todos.length) * 100}%` }} /></div>}
                <span className="todo-count">{todos.length ? `${done.toLocaleString(locale)} / ${todos.length.toLocaleString(locale)}` : t(boardMessages, "planning")}</span>
              </div>
            </> : !isError && <>
              <span className="card-detail-placeholder card-team-placeholder" aria-hidden="true" />
              <span className="card-detail-placeholder card-progress-placeholder" aria-hidden="true" />
            </>}
          </div>
        </>
      )}
    </article>
  );
});

const TaskDetails = memo(function TaskDetails({ data, selectedTask, onOpenMemory, reviewWide, onReturnFocus }: { data: Snapshot; selectedTask: string | null; onOpenMemory(id: string): void; reviewWide: boolean; onReturnFocus(id: string, toChat: boolean): boolean }) {
  const prototypeVersionId = useId();
  const { locale, t } = useI18n();
  const setUI = useUI(state => state.set);
  const changeTask = useTaskTrashAction();
  const reviewEntry = useUI(state => state.reviewEntry?.taskId === selectedTask ? state.reviewEntry : null);
  const pending = useUI(state => selectedTask ? state.taskRequests[selectedTask] : undefined);
  const writeFailure = useUI(state => selectedTask ? state.taskWriteFailures[selectedTask] : undefined);
  const { data: task, error } = useTask(selectedTask),
    query = useQueryClient(),
    [confirmPurge, setConfirmPurge] = useState(false),
    [chatFailure, setChatFailure] = useState<{ cause: unknown } | null>(null);
  const chatIntent = useRef(0);
  const gone = useRef(false);
  const toChat = useRef(false);
  useEffect(() => () => { chatIntent.current++; }, []);
  const [tab, setTab] = useState<TaskDetailTab>(reviewEntry ? "review" : "task");
  const [teamVisited, setTeamVisited] = useState(false);
  const [reviewVisited, setReviewVisited] = useState(!!reviewEntry);
  const eventsConnected = useUI(state => reviewVisited && state.eventsConnected);
  const [reviewLaunch, setReviewLaunch] = useState({ entry: reviewEntry, sequence: 0 });
  const [reviewConversation, setReviewConversation] = useState<"unopened" | "open" | "closed">("unopened");
  const reviewChatOpen = reviewConversation === "open";
  const [reviewContext, setReviewContext] = useState<ReviewContext>(emptyReviewContext);
  const updateReviewContext = useCallback((context: ReviewContext) => setReviewContext(context), []);
  const reviewBody = useRef<DeliveryReviewHandle>(null);
  const reviewPanel = useRef<HTMLDivElement>(null);
  const reviewChat = useRef<HTMLElement>(null);
  const reviewBack = useRef<HTMLButtonElement>(null);
  const focusReviewChat = useRef(false);
  const headerChat = useRef<HTMLButtonElement>(null);
  const reviewTab = useRef<HTMLButtonElement>(null);
  const taskSession = data.sessions.find(row => row.target === "task" && row.taskId === task?.id);
  const currentReview = reviewLaunch.entry === reviewEntry && reviewContext.revision !== null && task?.status === "pending_review" && !task.deletedAt &&
    task.deliverySummary?.revision === reviewContext.revision && task.deliverySummary.phase === "pending_review";
  const chatVisible = tab === "review" && reviewChatOpen && !task?.deletedAt;
  const sideChat = chatVisible && reviewWide && !!taskSession;
  const compactChat = chatVisible && !sideChat;
  const showReviewChat = () => {
    focusReviewChat.current = true;
    setReviewConversation("open");
  };
  const backToEvidence = () => {
    setReviewConversation("closed");
    headerChat.current?.focus({ preventScroll: true });
  };
  const chooseTab = (name: TaskDetailTab) => {
    if (name !== tab) {
      chatIntent.current++;
      if (tab === "task") {
        prototypeControls.current?.closeTransient(false);
        changeReader.current?.dismissTools();
        changeReader.current?.rememberLayout();
      }
    }
    if (name === "team") setTeamVisited(true);
    if (name === "review") setReviewVisited(true);
    setTab(name);
  };
  // Selecting the same attention again after manually picking another version
  // must reopen the bound entry too, not keep the last picker selection.
  if (reviewLaunch.entry !== reviewEntry) {
    setReviewLaunch({ entry: reviewEntry, sequence: reviewLaunch.sequence + 1 });
    setReviewContext(emptyReviewContext);
    if (reviewChatOpen) setReviewConversation("closed");
    setReviewVisited(!!reviewEntry);
    setTab(reviewEntry ? "review" : "task");
  }
  useLayoutEffect(() => {
    if (!reviewEntry || !task) return;
    const active = document.activeElement;
    const frame = requestAnimationFrame(() => {
      const current = document.activeElement;
      if (current === document.body || current === active || current === headerChat.current ||
          current === reviewTab.current?.closest('.task-details-sheet')) reviewTab.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [reviewEntry, task?.id]);
  useLayoutEffect(() => {
    if (!chatVisible) return;
    // On open, or if a resize hid the focused pane, keep focus inside Review.
    if (focusReviewChat.current || document.activeElement === document.body) {
      (compactChat ? reviewBack.current : reviewChat.current)?.focus({ preventScroll: true });
      focusReviewChat.current = false;
    }
  }, [chatVisible, compactChat]);
  const [reading, setReading] = useState<"goal" | "change" | PrototypeReference | null>(null);
  const [readerExpanded, setReaderExpanded] = useState(false);
  const [changeZoom, setChangeZoom] = useState(100);
  const readerDialog = useRef<HTMLDialogElement>(null);
  const prototypes = task?.prototypes ?? [];
  const prototypeLabels = prototypeMaterialLabels(prototypes);
  const materials = [
    ...((task?.changeName || task?.changeRoot) ? [{ value: "change", label: t(boardMessages, "changeMaterial") }] : []),
    ...prototypes.map((item, index) => ({ value: item.path, label: prototypeLabels[index]! })),
  ];
  const [logReading, setLogReading] = useState(false);
  const [selectedExecution, setSelectedExecution] = useState<{ id: string; origin: HTMLElement } | null>(null);
  const changeReader = useRef<ChangeReaderHandle>(null);
  const prototypeControls = useRef<{ closeTransient(restoreFocus?: boolean): boolean }>(null);
  const teamReader = useRef<TaskTeamHandle>(null);
  const taskContent = useRef<HTMLDivElement>(null);
  const readingOrigin = useRef<HTMLElement>(null);
  const readingHeading = useRef<HTMLHeadingElement>(null);
  const readingReturn = useRef<{ origin: HTMLElement | null; active: Element | null } | null>(null);
  const closeReading = () => {
    readingReturn.current = { origin: readingOrigin.current, active: document.activeElement };
    setReaderExpanded(false);
    setReading(null);
  };
  const read = (next: NonNullable<typeof reading>, origin: HTMLElement) => {
    readingOrigin.current = origin;
    const same = typeof next === "object" && typeof reading === "object" && reading !== null
      ? next.path === reading.path : next === reading;
    if (same) closeReading(); else setReading(next);
  };
  const materialReading = reading !== null && reading !== "goal";
  const modalReading = readerExpanded && tab === "task" && materialReading;
  useLayoutEffect(() => {
    const dialog = readerDialog.current;
    if (!dialog) return;
    // Promote the same element to the browser's top layer without reparenting
    // the live iframe or replacing the source scroller.
    const wasModal = dialog.matches(":modal");
    if (wasModal === modalReading && dialog.open) return;
    if (dialog.open) dialog.close();
    if (modalReading) dialog.showModal(); else dialog.open = true;
    if (modalReading || wasModal) dialog.querySelector<HTMLElement>("[data-reader-expand]")?.focus({ preventScroll: true });
  }, [materialReading, modalReading]);
  const toggleMaterialDialog = () => {
    prototypeControls.current?.closeTransient();
    changeReader.current?.closeTransient();
    changeReader.current?.rememberLayout();
    setReaderExpanded(!modalReading);
  };
  const exitMaterialLayer = () => {
    if (prototypeControls.current?.closeTransient() || changeReader.current?.closeTransient()) return;
    if (modalReading) toggleMaterialDialog(); else closeReading();
  };
  const materialValue = typeof reading === "object" ? reading?.path : reading;
  const switchMaterial = (value: string) => {
    const panel = taskContent.current;
    const prototype = task?.prototypes?.find(item => item.path === value);
    if (prototype) {
      readingOrigin.current = panel?.querySelector<HTMLElement>(`[data-material-path="${CSS.escape(value)}"]`) ?? null;
      setReading(prototype);
    } else if (value === "change" && (task?.changeName || task?.changeRoot)) {
      readingOrigin.current = panel?.querySelector<HTMLElement>("[data-material-change]") ?? null;
      setReading("change");
    }
  };
  const materialTitle = materials.find(option => option.value === materialValue)?.label;
  const switcher = modalReading && materialValue && (materials.length > 1
    ? <MaterialSwitcher taskReader value={materialValue} options={materials} onChange={switchMaterial} />
    : <strong className="task-reader-title" data-action-hint={materialTitle}>{materialTitle}</strong>);
  const expandMaterial = <ReaderExpand expanded={modalReading} dialog onClick={toggleMaterialDialog} />;
  useLayoutEffect(() => {
    const closing = readingReturn.current;
    readingReturn.current = null;
    if (!closing || reading || tab !== "task") return;
    const frame = requestAnimationFrame(() => {
      const panel = taskContent.current;
      if (!panel || useUI.getState().selectedTask !== selectedTask) return;
      const current = document.activeElement;
      // The dialog can temporarily hold focus when the reader's focused node is removed.
      const fellBackToSheet = current === panel.closest(".task-details-sheet") &&
        (closing.active === document.body || !closing.active?.isConnected);
      if (current !== closing.active && current !== document.body && !fellBackToSheet) return;
      const { origin } = closing;
      if (origin && panel.contains(origin)) {
        origin.focus({ preventScroll: true });
        const row = origin.getBoundingClientRect(), source = panel.getBoundingClientRect();
        if (row.bottom <= source.top || row.top >= source.bottom) origin.scrollIntoView({ block: "nearest" });
      }
      if (document.activeElement === current && current !== origin) panel.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [reading, tab, selectedTask]);
  const previousReading = useRef(reading);
  useEffect(() => {
    const changed = previousReading.current !== reading;
    previousReading.current = reading;
    if (!changed || tab !== "task" || !reading) return;
    const dialog = readerDialog.current;
    if (dialog?.matches(":modal")) {
      // A material switch can remove its former toolbar. If needed continue
      // at the new selector, never at the parent sheet or the board.
      if (!dialog.contains(document.activeElement)) dialog.querySelector<HTMLElement>(".material-switcher, [data-reader-expand]")?.focus({ preventScroll: true });
    } else readingHeading.current?.focus({ preventScroll: true });
  }, [tab, reading]);
  const writeTask = (action: "delete" | "restore" | "purge") => {
    if (!task) return;
    return changeTask(task, action, () => {
      if (useUI.getState().selectedTask !== task.id) return;
      gone.current = true;
      setUI({ selectedTask: null });
    });
  };
  const openChat = async () => {
    if (!task || task.deletedAt) return;
    const release = beginTaskRequest(task.id, "chat");
    if (!release) return;
    setChatFailure(null);
    const tabIntent = chatIntent.current;
    let superseded = false;
    const unsubscribe = useUI.subscribe((next, previous) => { superseded ||= taskDestinationChanged(previous, next); });
    try {
      const session = await api<ChatSession>("/api/sessions", { taskId: task.id });
      if (session.target !== "task" || session.taskId !== task.id) throw new Error(t(boardMessages, "chatOpenFailed"));
      const current = query.getQueryData<Snapshot>(["snapshot"]);
      if (current?.tasks.some(row => row.id === task.id)) cacheSession(query, session);
      await query.invalidateQueries({ queryKey: ["snapshot"] });
      const fresh = query.getQueryData<Snapshot>(["snapshot"]);
      if (superseded || tabIntent !== chatIntent.current) return;
      if (!fresh?.sessions.some(row => row.id === session.id)) throw new Error(t(boardMessages, "chatOpenFailed"));
      toChat.current = true;
      setUI({ sessionId: session.id, view: "chat", split: false, showSessions: false, selectedTask: null });
    } catch (cause) {
      if (!superseded && tabIntent === chatIntent.current) setChatFailure({ cause });
    } finally {
      unsubscribe();
      release();
    }
  };
  const chatPending = pending === "chat" && tab !== "review";
  const chatLabel = tab === "review" && chatVisible ? t(reviewMessages, "hideConversation") : t(boardMessages, "talkLead");
  const readerActive = (tab === "task" && !!reading) || (tab === "team" && logReading);
  const done = task?.todos.reduce((total, todo) => total + Number(todo.done), 0) ?? 0;
  return (
    <Sheet
      open={!!selectedTask}
      onOpenChange={(open) => {
        if (!open) setUI({ selectedTask: null });
      }}
      title={t(boardMessages, "taskDetails")}
      heading={task?.title}
      headerClassName="drawer-heading"
      headerActionsBeforeClose
      onCloseAutoFocus={event => {
        if (selectedTask && (gone.current || toChat.current) && onReturnFocus(selectedTask, toChat.current)) event.preventDefault();
      }}
      headerActions={task && <>
        <Button ref={headerChat} className="task-header-chat" aria-label={chatLabel} data-action-hint={chatPending ? t(boardMessages, "openingChat") : chatLabel}
          aria-expanded={tab === "review" ? chatVisible : undefined}
          aria-controls={tab === "review" && reviewConversation !== "unopened" ? "task-review-conversation" : undefined}
          disabled={!!task.deletedAt} aria-disabled={!!task.deletedAt || (tab !== "review" && !!pending)} aria-busy={chatPending} onClick={() => {
            if (tab !== "review") void openChat();
            else if (chatVisible) backToEvidence();
            else showReviewChat();
          }}>{chatPending ? <LoaderCircle className="task-request-spinner" size={16} aria-hidden="true" /> : <MessageSquare size={16} aria-hidden="true" />}</Button>
        {!task.deletedAt && <Button className="task-delete-trigger" aria-label={t(boardMessages, "deleteTask")}
          data-action-hint={t(boardMessages, pending === "delete" ? "deleting" : "moveTrash")}
          aria-disabled={!!pending} aria-busy={pending === "delete"} onClick={() => void writeTask("delete")}>
          {pending === "delete" ? <LoaderCircle className="task-request-spinner" size={15} aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}
        </Button>}
      </>}
      className={cn("task-details-sheet", (readerActive || sideChat) && "task-details-expanded")}
      onEscapeKeyDown={event => {
        if (tab === "review") {
          if (reviewBody.current?.closeFeedback()) event.preventDefault();
          else if (chatVisible) { event.preventDefault(); backToEvidence(); }
        } else if (tab === "team" && (teamReader.current?.closeExecutionTeam() || teamReader.current?.closeReader())) {
          event.preventDefault();
        } else if (tab === "task" && reading) {
          event.preventDefault();
          exitMaterialLayer();
        }
      }}
    >
      {error && !task ? (
        <div className="drawer-loading" role="alert">
          {writeFailure && `${writeFailure.title} · ${t(trashMessages, "unknown")} `}{presentError(locale, error)}
        </div>
      ) : !task ? (
        <div className="drawer-loading">{t(boardMessages, "readingTask")}</div>
      ) : (
        <>
          <div className="task-detail-layout" data-reader-active={readerActive || undefined} data-initial-tab={reviewEntry ? "review" : undefined} data-initial-review-revision={reviewEntry?.revision}>
          <div className="drawer-context" tabIndex={readerActive ? 0 : undefined}>
            <div className="task-identifiers">
              <div className="identity-row"><span className="sr-only">{t(boardMessages, "taskIdLabel")}</span><code>{task.id}</code><TaskIdCopy value={task.id} /></div>
              <TaskTagList tags={task.tags} className="detail-tags" />
            </div>
            <div className="drawer-meta">
              <div className="task-detail-execution">
                <span className={cn("badge", task.status)}>{localizedStatus(task.status, locale)}</span>
                {task.deletedAt && <span className="badge trashed">{t(boardMessages, "trash")}</span>}
                {task.phase && <span className="task-detail-phase">{presentRuntimeFact(locale, task.phase)}</span>}
              </div>
              <div className="task-detail-timing">
                <TaskElapsed taskId={task.id} elapsed={task.elapsed} variant="detail" />
                <TaskMonitor key={task.id} task={task} onOpenMemory={onOpenMemory} selectedExecution={selectedExecution} onCloseExecution={() => setSelectedExecution(null)} />
              </div>
            </div>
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
            <span className="sr-only" role="status">
              {pending ? t(boardMessages, pending === "chat" ? "openingChat" : pending === "delete" ? "deleting" : pending === "restore" ? "restoring" : "purging") : ""}
            </span>
            {writeFailure && !confirmPurge && <p className="detail-action-error" role="alert">
              {taskOutcomeUncertain(writeFailure.cause) && `${t(trashMessages, "unknown")} `}{presentError(locale, writeFailure.cause)}
            </p>}
            {chatFailure && tab !== "review" && <p className="detail-action-error" role="alert">{t(boardMessages, "chatRetry")} {presentError(locale, chatFailure.cause)}</p>}
            {task.deletedAt && (
              <>
                {confirmPurge && <ConfirmDialog kind="task" title={t(boardMessages, "purgeConfirm")}
                  action={t(boardMessages, "purge")} cancel={t(boardMessages, "cancel")} busy={!!pending}
                  pendingText={t(boardMessages, "purging")} onCancel={() => setConfirmPurge(false)}
                  error={writeFailure?.action === "purge" && <>{taskOutcomeUncertain(writeFailure.cause) && t(trashMessages, "unknown")} {presentError(locale, writeFailure.cause)}</>}
                  onConfirm={() => void writeTask("purge")}>
                  <strong>{task.title}</strong> {t(boardMessages, "purgeWarning")}
                </ConfirmDialog>}
                <div className="detail-actions tool-hint-scope">
                  <Button type="button" variant="outline" aria-disabled={!!pending} aria-busy={pending === "restore"}
                    aria-label={t(boardMessages, "restore")} onClick={() => void writeTask("restore")}>
                    {pending === "restore" ? <LoaderCircle className="task-request-spinner" size={16} aria-hidden="true" /> : <RotateCcw size={16} aria-hidden="true" />}
                    <span className="tool-hint" aria-hidden="true">{t(boardMessages, pending === "restore" ? "restoring" : "restore")}</span>
                  </Button>
                  <Button type="button" variant="outline" aria-disabled={!!pending} aria-busy={pending === "purge"}
                    aria-label={t(boardMessages, "deleteForever")} onClick={() => { if (!useUI.getState().taskRequests[task.id]) setConfirmPurge(true); }}>
                    {pending === "purge" ? <LoaderCircle className="task-request-spinner" size={16} aria-hidden="true" /> : <Trash2 size={16} aria-hidden="true" />}
                    <span className="tool-hint" aria-hidden="true">{t(boardMessages, pending === "purge" ? "purging" : "deleteForever")}</span>
                  </Button>
                </div>
              </>
            )}
          </div>
          <div className="task-detail-navigation">
          <div className="task-detail-tabs" role="tablist" aria-label={t(boardMessages, "detailSections")} onKeyDown={(event) => {
            const index = taskDetailTabs.indexOf(tab), count = taskDetailTabs.length;
            const next = event.key === "ArrowRight" ? taskDetailTabs[(index + 1) % count] : event.key === "ArrowLeft" ? taskDetailTabs[(index + count - 1) % count] : event.key === "Home" ? "task" : event.key === "End" ? "review" : undefined;
            if (next) { event.preventDefault(); chooseTab(next); document.getElementById(`task-detail-tab-${next}`)?.focus(); }
          }}>
            {taskDetailTabs.map((name) => <button type="button" role="tab" ref={name === "review" ? reviewTab : undefined} id={`task-detail-tab-${name}`} aria-controls={`task-detail-panel-${name}`} aria-selected={tab === name} tabIndex={tab === name ? 0 : -1} key={name} onClick={() => chooseTab(name)}>{name === "review" ? t(reviewMessages, "tab") : t(boardMessages, name === "task" ? "taskTab" : "teamTab")}</button>)}
          </div>
          </div>
          <div className="task-details-panels">
            <div className="task-reading-layout" id="task-detail-panel-task" role="tabpanel" aria-labelledby="task-detail-tab-task" hidden={tab !== "task"} data-reading={!!reading}>
            <div className="task-content-panel" ref={taskContent} tabIndex={0}>
            <section className="task-goal">
              <div className="task-section-heading">
                <h3>{t(boardMessages, "taskGoal")}</h3>
              </div>
              <p id="task-goal-text" className="task-goal-clamped">{task.confirmedGoal}</p>
              <button type="button" className="task-goal-open" onClick={event => read("goal", event.currentTarget)}>{t(boardMessages, "expandGoal")}</button>
            </section>
            {(task.changeName || task.changeRoot || !!task.prototypes?.length) && <section className="task-materials">
              <div className="task-section-heading"><h3>{t(boardMessages, "materials")}</h3></div>
              {task.prototypes?.map((item, index) => {
                const version = /-v\d+\/$/.exec(item.path)?.[0].slice(1, -1);
                const label = t(boardMessages, "openPrototype", { title: item.title });
                const current = typeof reading === "object" && reading?.path === item.path;
                return <div className="task-material-row task-material-row-prototype" key={item.path}>
                  <button type="button" className="task-material-button" data-material-path={item.path} aria-label={label} data-action-hint={label}
                    aria-describedby={version ? `${prototypeVersionId}-${index}` : undefined} aria-current={current || undefined} onClick={event => read(item, event.currentTarget)}>
                    <PanelsTopLeft size={16} aria-hidden="true" />
                    <span>{item.title}{version && <small id={`${prototypeVersionId}-${index}`}>{version}</small>}</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </div>;
              })}
              {(task.changeName || task.changeRoot) && <div className="task-material-row">
                <button type="button" className="task-material-button" data-material-change aria-label={t(boardMessages, "openChange")} data-action-hint={t(boardMessages, "openChange")}
                  aria-current={reading === "change" || undefined} onClick={event => read("change", event.currentTarget)}>
                  <FileText size={16} aria-hidden="true" />
                  <span>{t(boardMessages, "changeMaterial")}</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </div>}
            </section>}
            <section className="detail-section todos-section">
              <div className="task-section-heading">
                <h3>{t(boardMessages, "progress")}</h3>
                {task.todos.length > 0 && <progress className="task-progress" aria-label={t(boardMessages, "progress")} value={done} max={task.todos.length} />}
                <span className="task-progress-count">{done.toLocaleString(locale)} / {task.todos.length.toLocaleString(locale)}</span>
              </div>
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
            {reading === "goal" && <section className="task-reading-pane" aria-labelledby="task-reading-heading">
              <header className="task-reading-header">
                <button type="button" aria-label={t(boardMessages, "backToTask")} data-action-hint={t(boardMessages, "backToTask")} onClick={closeReading}><ArrowLeft size={16} aria-hidden="true" /></button>
                <h3 id="task-reading-heading" ref={readingHeading} tabIndex={-1}>{t(boardMessages, "taskGoal")}</h3>
              </header>
              <div className="task-reading-document"><p className="task-goal-full" data-task-goal-full>{task.confirmedGoal}</p></div>
            </section>}
            {materialReading && <dialog ref={readerDialog} className="task-reading-pane task-material-reader" role={modalReading ? "dialog" : "region"} aria-labelledby="task-reading-heading" aria-modal={modalReading || undefined}
              onCancel={event => { event.preventDefault(); exitMaterialLayer(); }}>
              <header className="task-reading-header task-reading-label">
                <h3 id="task-reading-heading" ref={readingHeading} tabIndex={-1}>{reading === "change" ? t(boardMessages, "changeMaterial") : reading.title}</h3>
              </header>
              {reading === "change" ? <ChangeReader ref={changeReader} identity={`task:${task.id}`} active={tab === "task"} expanded={modalReading}
                taskZoom={{ zoom: changeZoom, setZoom: setChangeZoom }} toolbarStart={switcher} toolbarEnd={expandMaterial}
                directoryUrl={`/api/tasks/${task.id}/change`} fileUrl={`/api/tasks/${task.id}/change/file`} back={closeReading} onBackLabel={t(boardMessages, "backToTask")} />
                : <div className="task-reading-document task-reading-document-prototype">
                  <PrototypeAttachment key={reading.path} item={reading} detail inline controlsRef={prototypeControls}
                    taskPreview={{ id: task.id, onEscape: exitMaterialLayer }}
                    toolbarStart={!modalReading && <ReaderIcon className="task-prototype-back" label={t(boardMessages, "backToTask")} onClick={closeReading}><ArrowLeft size={16} aria-hidden="true" /></ReaderIcon>}
                    toolbarMiddle={switcher} toolbarEnd={expandMaterial} />
                </div>}
            </dialog>}
            </div>
            <div className="task-team-panel" id="task-detail-panel-team" role="tabpanel" aria-labelledby="task-detail-tab-team" data-active={tab === "team"} aria-hidden={tab !== "team"} inert={tab !== "team"}>
              {teamVisited && <TaskTeam ref={teamReader} key={task.id} task={task} active={tab === "team"} reading={logReading}
                onRead={() => setLogReading(true)} onCloseReader={() => setLogReading(false)} onOpenExecution={(id, origin) => setSelectedExecution({ id, origin })} />}
            </div>
            <div ref={reviewPanel} className="task-review-panel" data-side-chat={sideChat} id="task-detail-panel-review" role="tabpanel" aria-labelledby="task-detail-tab-review" hidden={tab !== "review"}>
              {reviewVisited && <DeliveryReview key={reviewLaunch.sequence} ref={reviewBody} task={task} revision={reviewEntry?.revision}
                connected={eventsConnected} visible={tab === "review" && !compactChat} besideChat={sideChat}
                onReviewContextChange={updateReviewContext} />}
              {reviewConversation !== "unopened" && <aside id="task-review-conversation" ref={reviewChat} className="task-review-chat" data-task-review-chat tabIndex={-1} aria-label={t(reviewMessages, "conversation")} hidden={!chatVisible}>
                {compactChat && <div className="task-review-chat-back"><Button ref={reviewBack} data-review-back type="button" onClick={backToEvidence}
                  aria-label={t(reviewMessages, "back")} data-action-hint={t(reviewMessages, "back")}><ArrowLeft size={16} aria-hidden="true" /></Button></div>}
                {taskSession ? <Chat key={taskSession.id} data={data} visible={chatVisible} review={{
                  sessionId: taskSession.id, taskId: task.id, revision: reviewContext.revision,
                  canRequest: currentReview && reviewContext.canRequest && chatVisible && eventsConnected,
                  current: !!currentReview,
                  isSelected: revision => {
                    const panel = reviewPanel.current;
                    return !!panel && !panel.hidden && panel.querySelector<HTMLElement>("[data-delivery-review]")?.dataset.version === String(revision);
                  },
                }} /> : <p className="task-review-chat-status" role="status">{t(reviewMessages, "conversationUnavailable")}</p>}
              </aside>}
            </div>
          </div>
          </div>
        </>
      )}
    </Sheet>
  );
});

// Resolve the viewer's conversation link after loading this tab's current
// preferences, so a detached window never writes an older composer draft.
let reviewLink = (() => {
  const url = new URL(location.href);
  const linkedTask = url.searchParams.get("task");
  const rawRevision = url.searchParams.get("delivery");
  let destination: ReviewDestination | null = null;
  if (!currentProjectId || isProjectPreview) return { requested: false, destination };
  if (linkedTask && /^T-[a-z0-9-]+$/i.test(linkedTask)) {
    if (rawRevision === null) useUI.getState().set({ selectedTask: linkedTask });
    else if (/^[1-9][0-9]*$/.test(rawRevision) && Number.isSafeInteger(Number(rawRevision)))
      destination = { taskId: linkedTask, revision: Number(rawRevision) };
  }
  if (linkedTask !== null || rawRevision !== null) {
    url.searchParams.delete("task");
    url.searchParams.delete("delivery");
    history.replaceState(null, "", url);
  }
  return { requested: rawRevision !== null, destination };
})();
const chatLink = new URLSearchParams(location.search).get("chat");
if (currentProjectId && !isProjectPreview && chatLink && /^S-[a-zA-Z0-9-]+$/.test(chatLink)) {
  useUI.getState().set({ sessionId: chatLink, view: "chat", split: false });
  const url = new URL(location.href);
  url.searchParams.delete("chat");
  history.replaceState(null, "", url);
}

// An explicit "Open" link can start a previously stopped project. Consume the
// intent once; ordinary reloads and live-connection retries only read status.
const explicitOpen = !!currentProjectId && !isProjectPreview && new URLSearchParams(location.search).get("open") === "1";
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
  return <QueryClientProvider client={client}>{isProjectPreview ? <PreviewWindow /> : <ModelSettingsProvider projectName={project.name}><App project={project}/></ModelSettingsProvider>}</QueryClientProvider>;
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
  return <GlobalSettings>{({ gear, notice, keepProjectFocus }) => <div className="project-home">
    <WorkspaceHeader project={null} settings={false} homeSettings={gear} />
    <main onFocusCapture={keepProjectFocus} onPointerDownCapture={keepProjectFocus}>
      <ProjectManagerContent notice={notice} />
    </main>
  </div>}</GlobalSettings>;
}

installHoverIntent(document);
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider>
      <LanguageProvider>
        <QueryClientProvider client={serviceClient}>
          <ToastProvider>{currentProjectId ? <ProjectDocument/> : isProjectHome ? <Home/> : <ProjectStatusPage/>}</ToastProvider>
        </QueryClientProvider>
      </LanguageProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
