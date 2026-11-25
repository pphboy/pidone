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
  Copy,
  MessageSquare,
  Pause,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { Avatar, Button, Sheet, cn } from "./components/ui";
import { api, cacheSession, useEvents, useSnapshot, useTask } from "./api";
import { useUI } from "./state";
import {
  taskLogPreview,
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
import { TaskToolbar, WorkspaceHeader } from "./components/workspace-header";
import { TaskTagList, TaskTags } from "./components/task-tags";
import { filterTasks } from "./tags";
import { boardColumn, statusText, taskCardStatusText } from "./task-status";
import { tagIdentity } from "../shared/tags";
import { Evolution } from "./components/evolution";
import { ModelSettingsProvider, ModelSetupNotice } from "./components/model-settings";
import { TaskMonitor } from "./components/task-monitor";
import { LogIdentityAvatar, TaskLog } from "./components/task-log";
import "./styles.css";
import "./workspace.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
const short = (id: string) => id.slice(0, 10);
const thinkingLabel = (level: ThinkingLevel | null | undefined) =>
  `Thinking: ${level ?? "未记录"}`;
function copy(value: string) {
  void navigator.clipboard?.writeText(value);
}
const clock = (value: string) =>
  new Date(value).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
function CardLog({ entry }: { entry: LogPreviewEntry | undefined }) {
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
        暂无执行输出
      </div>
    );
  return (
    <div
      className={cn("card-log", entering && "entering")}
      data-testid="card-log"
      data-preview-key={entry.key}
      title={`${entry.identity.name} · ${entry.action}\n${entry.text}`}
    >
      <LogIdentityAvatar identity={entry.identity} />
      <span className="card-log-content" key={entry.key}>
        <b>{entry.identity.name}</b>
        <span className="card-log-text">{entry.text}</span>
      </span>
      <time dateTime={entry.createdAt}>{clock(entry.createdAt)}</time>
    </div>
  );
}

function TaskNotice() {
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
      <span>{ui.notice.text}</span>
      <button
        type="button"
        aria-label="关闭提示"
        title="关闭提示"
        onClick={() => ui.set({ notice: null })}
      >
        <X size={13} />
      </button>
    </div>
  );
}

function App() {
  const snapshot = useSnapshot(),
    [search, setSearch] = useState(""),
    [selectedTag, setSelectedTag] = useState<string | null>(null),
    ui = useUI();
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  useEffect(() => {
    const resize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const sidebarLimit = Math.max(320, Math.min(520, viewportWidth - 600));
  const sidebarWidth = ui.expanded ? Math.min(ui.sidebarWidth, sidebarLimit) : 44;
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
            ? `连接未完成：${snapshot.error.message}`
            : "正在连接本地工作台…"}
        </p>
        <small>请确认 PiDone Server 正在运行。</small>
      </div>
    );
  const filtered = filterTasks(data.tasks, search, selectedTag);
  const hasFilter = !!search.trim() || !!selectedTag;
  const toggleTag = (tag: string) =>
    setSelectedTag((current) =>
      current && tagIdentity(current) === tagIdentity(tag) ? null : tag,
    );
  return (
    <div className={cn("workbench", ui.chatPlacement === "left" && "chat-docked", ui.chatPlacement === "left" && !ui.expanded && "chat-collapsed")}
      style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}>
      <WorkspaceHeader project={data.project} />
      <Chat data={data} />
      <ChatSidebar width={sidebarWidth} maxWidth={sidebarLimit} />
      <main className="task-area">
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
        <div className="board">
          {(["queued", "active", "completed"] as const).map((column, index) => {
            const tasks = filtered.filter(task => boardColumn(task) === column);
            return (
              <section
                className="column"
                key={column}
                aria-label={["待开始", "进行中", "已完成"][index]}
              >
                <div className="column-head">
                  <span>
                    <i className={cn("status-dot", column)} />
                    {["待开始", "进行中", "已完成"][index]}
                  </span>
                  <small>{tasks.length}</small>
                </div>
                <div className="task-stack">
                  {tasks.map((t) => (
                    <TaskCard
                      key={t.id}
                      task={t}
                      search={search}
                      selectedTag={selectedTag}
                      onSelectTag={toggleTag}
                    />
                  ))}
                  {!tasks.length && (
                    <div className="column-empty">
                      {hasFilter
                        ? "当前筛选下没有任务。"
                        : index === 0
                          ? "在 Main 中确认目标后，任务会出现在这里。"
                          : index === 1
                            ? "任务执行时，进展会显示在这里。"
                            : "已验证的交付会保留在这里。"}
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
        </div>
      </main>
      <TaskDetails />
      <Evolution data={data} />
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
      aria-label={`查看任务 ${task.title}`}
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
          aria-label="复制任务 ID"
          title="复制任务 ID"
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
          {taskCardStatusText(task)}
        </span>
        <span className="card-phase" title={task.phase}>{task.phase}</span>
      </div>
      <div className="card-log-line"><CardLog entry={preview} /></div>
      <div className="card-bottom">
        <div className="avatar-stack">
          {workers.slice(0, 3).map((w) => (
            <span title={`${w.name} · ${w.model} · ${thinkingLabel(w.thinkingLevel)}`} key={w.id}>
              <Avatar seed={w.id} small />
            </span>
          ))}
          {workers.length > 3 && (
            <span className="extra-workers">+{workers.length - 3}</span>
          )}
          {!workers.length && <span className="muted tiny">等待团队就绪</span>}
        </div>
        <div className="card-progress">
          {!!todos.length && <div className="progress-track"><span style={{ width: `${(done / todos.length) * 100}%` }} /></div>}
          <span className="todo-count">{todos.length ? `${done} / ${todos.length}` : "计划整理中"}</span>
        </div>
      </div>
    </article>
  );
}

function TaskDetails() {
  const ui = useUI(),
    { data: task, error } = useTask(ui.selectedTask),
    query = useQueryClient(),
    [filter, setFilter] = useState("all"),
    [pending, setPending] = useState<"delete" | "restore" | "purge" | null>(null),
    [confirmPurge, setConfirmPurge] = useState(false),
    [actionError, setActionError] = useState("");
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
      ui.notify("已移入回收站，可在设置中恢复");
    } catch (error) {
      setActionError((error as Error).message);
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
      ui.notify("任务已恢复，仍保持原执行状态");
    } catch (error) {
      setActionError((error as Error).message);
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
      ui.notify("任务管理记录已永久删除；对话、附件与工程文件保留");
    } catch (error) {
      setActionError((error as Error).message);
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
    ui.set({ sessionId: session.id, expanded: true, selectedTask: null, tree: false });
  };
  return (
    <Sheet
      open={!!ui.selectedTask}
      onOpenChange={(open) => {
        if (!open) ui.set({ selectedTask: null });
      }}
      title="Task 详情"
      className="task-details-sheet"
      onCloseAutoFocus={(event) => { if (useUI.getState().tree) event.preventDefault(); }}
    >
      {error ? (
        <div className="drawer-loading">{error.message}</div>
      ) : !task ? (
        <div className="drawer-loading">正在读取 Task…</div>
      ) : (
        <>
          <div className="drawer-heading">
            <div className="eyebrow">TASK DETAILS</div>
            <div className="drawer-title-row">
              <h2>{task.title}</h2>
              {!task.deletedAt && (
                <Button
                  className="task-delete-trigger"
                  aria-label="删除任务，移入回收站"
                  title="移入回收站，可在设置中恢复"
                  disabled={!!pending}
                  onClick={() => void removeTask()}
                >
                  <Trash2 size={15} />
                </Button>
              )}
            </div>
            <div className="drawer-meta">
              <button onClick={() => copy(task.id)} title="复制 Task ID">
                {short(task.id)} <Copy size={11} />
              </button>
              <span className={cn("badge", task.status)}>
                {statusText[task.status]}
              </span>
              {task.deletedAt && <span className="badge trashed">回收站</span>}
              <Button
                aria-label="与 TaskLead 对话"
                title="与 TaskLead 对话"
                disabled={!!task.deletedAt}
                onClick={() => void openChat()}
              >
                <MessageSquare size={16} />
              </Button>
            </div>
            <TaskTagList tags={task.tags} className="detail-tags" />
            <p>{task.phase}</p>
            {task.pauseReason && (
              <p className="pause-reason">{task.pauseReason}</p>
            )}
            {task.deletedAt && (
              <p className="trash-meta">
                已于{" "}
                {new Date(task.deletedAt).toLocaleString("zh-CN", {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                })}{" "}
                移入回收站
              </p>
            )}
            {pending && (
              <p className="detail-action-state" role="status">
                {pending === "delete"
                  ? "正在停止任务并移入回收站…"
                  : pending === "restore"
                    ? "正在恢复任务…"
                    : "正在永久删除任务管理记录…"}
              </p>
            )}
            {actionError && (
              <p className="detail-action-error" role="alert">
                {actionError}
              </p>
            )}
            {task.deletedAt &&
              (confirmPurge ? (
                <div
                  className="trash-confirm"
                  role="group"
                  aria-label="永久删除确认"
                >
                  <p>
                    <strong>{task.title}</strong>{" "}
                    的任务管理记录将永久删除，无法恢复；对话、附件与工程文件保留，也不会释放磁盘空间。
                  </p>
                  <div>
                    <button
                      type="button"
                      disabled={!!pending}
                      onClick={() => setConfirmPurge(false)}
                    >
                      取消
                    </button>
                    <Button
                      variant="primary"
                      size="small"
                      disabled={!!pending}
                      onClick={() => void purgeTask()}
                    >
                      永久删除任务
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
                    <RotateCcw size={13} /> 恢复
                  </Button>
                  <Button
                    variant="outline"
                    size="small"
                    disabled={!!pending}
                    onClick={() => setConfirmPurge(true)}
                  >
                    <Trash2 size={13} /> 彻底删除
                  </Button>
                </div>
              ))}
          </div>
          <div className="task-details-panels">
            <details className="detail-section todos-section" open>
              <summary>
                进度 / Todos{" "}
                <span>
                  {task.todos.filter((t) => t.done).length} /{" "}
                  {task.todos.length}
                </span>
              </summary>
              <div className="todo-list">
                {task.todos.length ? (
                  task.todos.map((todo) => (
                    <div
                      className={cn("todo", todo.done && "done")}
                      key={todo.id}
                    >
                      <span className="todo-mark">
                        {todo.done ? <Check size={12} /> : ""}
                      </span>
                      <span>{todo.text}</span>
                    </div>
                  ))
                ) : (
                  <div className="detail-empty">
                    TaskLead 正在整理计划，尚无可追踪检查项。
                  </div>
                )}
              </div>
            </details>
            <details className="detail-section team-section">
              <summary>
                Worker Team{" "}
                <span>
                  {task.executions.filter((e) => e.role === "worker").length}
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
                            {thinkingLabel(worker.thinkingLevel)}
                          </span>
                        </small>
                      </div>
                      <div className="worker-actions">
                        <span className="worker-status">
                          {worker.status === "running"
                            ? "执行中"
                            : worker.status === "completed"
                              ? "已提交结果"
                              : worker.status === "paused"
                                ? "已暂停"
                                : "执行失败"}
                        </span>
                        <button
                          className="worker-id"
                          aria-label="复制 Worker ID"
                          title="复制 Worker ID"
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
const chatLink = new URLSearchParams(location.search).get("chat");
if (location.pathname === "/" && chatLink && /^S-[a-zA-Z0-9-]+$/.test(chatLink)) {
  useUI.getState().set({ sessionId: chatLink, expanded: true });
  const url = new URL(location.href);
  url.searchParams.delete("chat");
  history.replaceState(null, "", url);
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      {location.pathname === "/preview" ? <PreviewWindow /> : <ModelSettingsProvider><App /></ModelSettingsProvider>}
    </QueryClientProvider>
  </React.StrictMode>,
);
