import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  Terminal,
  X,
} from "lucide-react";
import { Avatar, Button, Sheet, cn } from "./components/ui";
import { api, cacheSession, useEvents, useSnapshot, useTask } from "./api";
import { useUI } from "./state";
import {
  outputPreview,
  resolveLogIdentity,
  summaryPreview,
  taskLogPreview,
  type LogIdentity,
  type LogPreviewEntry,
} from "./logs";
import type {
  ChatSession,
  Message,
  Snapshot,
  Task,
  TaskEvent,
  TaskView,
  ThinkingLevel,
} from "../shared/contracts";
import { Chat, ChatSidebar } from "./components/chat";
import { TaskToolbar, WorkspaceHeader } from "./components/workspace-header";
import { TaskTagList, TaskTags } from "./components/task-tags";
import { filterTasks } from "./tags";
import { tagIdentity } from "../shared/tags";
import { Evolution } from "./components/evolution";
import { ModelSettingsProvider, ModelSetupNotice } from "./components/model-settings";
import { TaskMonitor } from "./components/task-monitor";
import "./styles.css";
import "./workspace.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
const short = (id: string) => id.slice(0, 10);
const thinkingLabel = (level: ThinkingLevel | null | undefined) =>
  `Thinking: ${level ?? "未记录"}`;
const statusText: Record<Task["status"], string> = {
  queued: "待开始",
  running: "执行中",
  pausing: "正在暂停",
  paused: "已暂停",
  failed: "需处理",
  completed: "已完成",
};
const tags: Record<TaskEvent["kind"], string> = {
  message: "MSG",
  task: "SYS",
  agent: "TEAM",
  tool: "CMD",
  test: "TEST",
  system: "SYS",
  delivery: "DONE",
  error: "ERR",
};
function copy(value: string) {
  void navigator.clipboard?.writeText(value);
}
const clock = (value: string) =>
  new Date(value).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
function LogIdentityAvatar({ identity }: { identity: LogIdentity }) {
  if (identity.kind === "agent")
    return <Avatar seed={identity.seed} small />;
  if (identity.kind === "runtime")
    return (
      <span
        className="log-avatar log-avatar-runtime"
        role="img"
        aria-label="Runtime 系统图标"
      >
        <Terminal size={12} />
      </span>
    );
  if (identity.kind === "user")
    return (
      <span className="log-avatar log-avatar-user" role="img" aria-label="用户">
        你
      </span>
    );
  return (
    <span
      className="log-avatar log-avatar-unknown"
      role="img"
      aria-label="未知执行者"
    >
      ?
    </span>
  );
}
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
            const tasks = filtered.filter((t) =>
              column === "queued"
                ? t.status === "queued"
                : column === "completed"
                  ? t.status === "completed"
                  : !["queued", "completed"].includes(t.status),
            );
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
          {statusText[task.status]}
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

function TaskLog({
  task,
  filter,
  setFilter,
}: {
  task: TaskView;
  filter: string;
  setFilter(value: string): void;
}) {
  const [open, setOpen] = useState(true);
  const stream = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null);
  const events = task.events.filter(
    (event) =>
      !event.data.hideFromLog && (filter === "all" || event.actorId === filter),
  );
  const latest = events.at(-1)?.seq;
  useLayoutEffect(() => {
    if (!open || !stream.current || !content.current) return;
    const follow = () => {
      const output =
        content.current?.lastElementChild?.querySelector<HTMLElement>(
          ".log-output",
        );
      if (output) output.scrollTop = output.scrollHeight;
      if (stream.current)
        stream.current.scrollTop = stream.current.scrollHeight;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(content.current);
    observer.observe(stream.current);
    return () => observer.disconnect();
  }, [task.id, latest, filter, open]);
  return (
    <section className="detail-section logs-section" data-open={open}>
      <button
        className="section-toggle"
        aria-expanded={open}
        aria-controls={`logs-${task.id}`}
        onClick={() => setOpen(!open)}
      >
        执行日志 <span>{events.length}</span>
      </button>
      {open && (
        <>
          <select
            aria-label="筛选执行成员"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            <option value="all">全部执行者</option>
            {task.executions.map((execution) => (
              <option key={execution.id} value={execution.id}>
                {execution.name} · {short(execution.id)}
              </option>
            ))}
          </select>
          <div
            ref={stream}
            id={`logs-${task.id}`}
            className="log-stream"
            role="log"
            tabIndex={0}
            aria-label="Task 执行日志"
            aria-live="polite"
          >
            <div ref={content} className="log-content">
              {!events.length && (
                <div className="detail-empty">暂无执行记录</div>
              )}
              {events.map((event) => {
                const identity = resolveLogIdentity(task, event);
                const actor = event.actorId
                  ? task.executions.find(
                      (execution) => execution.id === event.actorId,
                    )
                  : undefined;
                const chat = event.data.message as Message | undefined;
                const output = event.data.output;
                const visibleOutput =
                  output &&
                  !(event.data.phase === "end" && event.data.streamed);
                return (
                  <article
                    className={cn(
                      "log-entry",
                      event.kind === "error" && "log-error",
                    )}
                    key={event.seq}
                    data-seq={event.seq}
                    data-actor-id={event.actorId ?? ""}
                  >
                    <div className="log-meta">
                      <LogIdentityAvatar identity={identity} />
                      <strong className="log-actor">{identity.name}</strong>
                      <span className="log-tag">{tags[event.kind]}</span>
                      <time dateTime={event.createdAt}>
                        {new Date(event.createdAt).toLocaleTimeString("zh-CN", {
                          hour12: false,
                        })}
                      </time>
                    </div>
                    <div className="log-text">
                      {summaryPreview(event.summary)}
                    </div>
                    {visibleOutput && (
                      <div className="log-output" title={output}>
                        {outputPreview(output)}
                      </div>
                    )}
                    <details className="log-details">
                      <summary>执行详情</summary>
                      <small>
                        {event.role ?? "Runtime"} ·{" "}
                        {event.model ?? actor?.model ?? ""}{" "}
                        {event.actorId ?? ""}
                      </small>
                      <div className="log-command">{event.summary}</div>
                      {chat?.content && (
                        <pre className="log-message">{chat.content}</pre>
                      )}
                      {output && (
                        <pre className="log-full-output">{output}</pre>
                      )}
                    </details>
                  </article>
                );
              })}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function TaskDetails() {
  const ui = useUI(),
    { data: task, error } = useTask(ui.selectedTask),
    query = useQueryClient(),
    [filter, setFilter] = useState("all");
  useEffect(() => setFilter("all"), [ui.selectedTask]);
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
            <h2>{task.title}</h2>
            <div className="drawer-meta">
              <button onClick={() => copy(task.id)} title="复制 Task ID">
                {short(task.id)} <Copy size={11} />
              </button>
              <span className={cn("badge", task.status)}>
                {statusText[task.status]}
              </span>
              <Button
                aria-label="与 TaskLead 对话"
                title="与 TaskLead 对话"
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

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      <ModelSettingsProvider><App /></ModelSettingsProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
