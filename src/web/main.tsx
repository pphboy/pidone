import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import {
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  GitBranch,
  GripHorizontal,
  List,
  Maximize2,
  MessageSquare,
  Pause,
  Plus,
  Search,
  Send,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { Avatar, Button, Sheet, cn } from "./components/ui";
import {
  api,
  cacheSession,
  useEvents,
  useMessages,
  useSnapshot,
  useTask,
} from "./api";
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
  Delivery,
  Message,
  Snapshot,
  Task,
  TaskEvent,
  TaskView,
  ThinkingLevel,
} from "../shared/contracts";
import "./styles.css";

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
    ui = useUI();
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
  const filtered = data.tasks.filter((t) =>
    `${t.title} ${t.id}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <>
      <header className="header">
        <div className="header-left">
          <div className="brand">
            <span className="brand-logo">P</span>PiDone
          </div>
          <span className="header-divider" />
          <strong>Tasks</strong>
          <span className="project-label">{data.project}</span>
        </div>
        <label className="search">
          <Search size={14} />
          <input
            aria-label="搜索任务"
            placeholder="搜索任务…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <kbd>⌘ K</kbd>
        </label>
        <div className="header-right">
          <span className="local-status">
            <i />
            本地工作台
          </span>
          <Button
            title="任务演进"
            aria-label="任务演进"
            onClick={() => ui.set({ tree: true })}
          >
            <GitBranch size={17} />
          </Button>
        </div>
      </header>
      <main className="workspace">
        <div className="title-row">
          <div>
            <div className="eyebrow">
              <span />
              TASK WORKSPACE
            </div>
            <h1>让任务向前推进。</h1>
            <p>与 Main 讨论目标，确认后由任务团队自主交付。</p>
          </div>
          <div className="counts">
            <span>
              <b>{data.tasks.length}</b> 全部
            </span>
            <span>
              <b>{data.tasks.filter((t) => t.status === "running").length}</b>{" "}
              执行中
            </span>
            <span>
              <b>{data.tasks.filter((t) => t.status === "completed").length}</b>{" "}
              已完成
            </span>
          </div>
        </div>
        <div className="board-toolbar">
          <span>
            <List size={14} />
            任务看板 <small>{data.tasks.length}</small>
          </span>
          <span className="muted">进展来自实际执行记录</span>
        </div>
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
                    <TaskCard key={t.id} task={t} />
                  ))}
                  {!tasks.length && (
                    <div className="column-empty">
                      {index === 0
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
      </main>
      <Chat data={data} />
      <TaskDetails />
      <Evolution data={data} />
    </>
  );
}

function TaskCard({ task }: { task: Task }) {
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
      <div className="card-meta">
        <code>{short(task.id)}</code>
        <span className={cn("badge", task.status)}>
          {statusText[task.status]}
        </span>
      </div>
      <div className="card-activity">
        <Terminal size={12} />
        <span>{task.phase}</span>
      </div>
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
        <CardLog entry={preview} />
        <span className="todo-count">
          {todos.length ? `${done} / ${todos.length}` : "计划整理中"}
        </span>
      </div>
      {!!todos.length && (
        <div className="progress-track">
          <span style={{ width: `${(done / todos.length) * 100}%` }} />
        </div>
      )}
    </article>
  );
}

function Chat({ data }: { data: Snapshot }) {
  const ui = useUI(),
    query = useQueryClient(),
    session = ui.sessionId
      ? data.sessions.find((s) => s.id === ui.sessionId)
      : data.sessions[0];
  const { data: messages = [] } = useMessages(session?.id ?? null);
  const end = useRef<HTMLDivElement>(null),
    [error, setError] = useState(""),
    [creatingMain, setCreatingMain] = useState(false);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(
      null,
    ),
    resize = useRef<{ y: number; height: number } | null>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [
    messages.length,
    ui.streams[session?.id ?? ""],
    ui.expanded,
    session?.id,
  ]);
  useEffect(() => {
    if (session?.pendingProposal) ui.set({ expanded: true });
  }, [session?.pendingProposal?.id]);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (drag.current)
        ui.set({
          offset: {
            x: Math.max(
              -window.innerWidth / 2 + 240,
              Math.min(
                window.innerWidth / 2 - 240,
                drag.current.ox + e.clientX - drag.current.x,
              ),
            ),
            y: Math.min(
              0,
              Math.max(
                -window.innerHeight + 180,
                drag.current.oy + e.clientY - drag.current.y,
              ),
            ),
          },
        });
      if (resize.current)
        ui.set({
          height: Math.max(
            300,
            Math.min(
              window.innerHeight - 90,
              resize.current.height + resize.current.y - e.clientY,
            ),
          ),
        });
    };
    const up = () => {
      drag.current = null;
      resize.current = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [ui.set]);
  const send = useMutation({
    mutationFn: async ({
      sessionId,
      content,
    }: {
      sessionId: string;
      content: string;
    }) => {
      ui.draft(sessionId, "");
      try {
        await api(`/api/sessions/${sessionId}/messages`, { content });
      } catch (error) {
        if (!(useUI.getState().drafts[sessionId] ?? ""))
          ui.draft(sessionId, content);
        throw error;
      }
    },
    onError: (e) => setError(e.message),
    onSuccess: (_value, variables) => {
      setError("");
      void query.invalidateQueries({
        queryKey: ["messages", variables.sessionId],
      });
    },
  });
  if (!session) return null;
  const task = data.tasks.find((t) => t.id === session.taskId),
    busy = data.busySessionIds.includes(session.id),
    stream = ui.streams[session.id] ?? "",
    targetName = task ? `TaskLead · ${short(task.id)}` : "Main";
  const stop = async () => {
    try {
      if (task) {
        await api(`/api/tasks/${task.id}/pause`, {});
        ui.set({ sessionId: task.originMainSessionId, expanded: true });
      } else await api(`/api/sessions/${session.id}/stop`, {});
      ui.clearStream(session.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const makeMain = async () => {
    setCreatingMain(true);
    try {
      const next = await api<ChatSession>("/api/sessions", {});
      cacheSession(query, next);
      ui.set({ sessionId: next.id, expanded: true });
      await query.invalidateQueries({ queryKey: ["snapshot"] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreatingMain(false);
    }
  };
  const submit = () => {
    const content = ui.drafts[session.id]?.trim();
    if (content && !creatingMain)
      send.mutate({ sessionId: session.id, content });
  };
  const maxX = Math.max(
    0,
    (window.innerWidth - Math.min(680, window.innerWidth - 24)) / 2 - 8,
  );
  return (
    <section
      className={cn("command-deck", ui.expanded && "expanded")}
      aria-label="聊天指挥台"
      style={{
        transform: `translate(calc(-50% + ${Math.max(-maxX, Math.min(maxX, ui.offset.x))}px), ${ui.offset.y}px)`,
        height: ui.expanded ? ui.height : undefined,
      }}
    >
      {ui.expanded && (
        <div
          className="deck-resize"
          title="调整聊天窗口高度"
          onPointerDown={(e) => {
            e.preventDefault();
            resize.current = { y: e.clientY, height: ui.height };
          }}
        >
          <span />
        </div>
      )}
      <div className="deck-head">
        <div className="deck-identity">
          <Avatar seed={session.id} small />
          <b>{targetName}</b>
          <span>{session.name}</span>
          {busy && <i className="thinking-dot" />}
        </div>
        <div className="deck-controls">
          <Button
            aria-label="移动聊天窗口"
            title="拖动聊天窗口"
            onPointerDown={(e) => {
              e.preventDefault();
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                ox: ui.offset.x,
                oy: ui.offset.y,
              };
            }}
          >
            <GripHorizontal size={16} />
          </Button>
          <Button
            aria-label="会话列表"
            title="会话列表"
            onClick={() =>
              ui.set({ expanded: true, showSessions: !ui.showSessions })
            }
          >
            <MessageSquare size={15} />
          </Button>
          <Button
            aria-label={ui.expanded ? "折叠聊天" : "展开聊天"}
            title={ui.expanded ? "折叠聊天" : "展开聊天"}
            onClick={() => ui.set({ expanded: !ui.expanded })}
          >
            {ui.expanded ? <ChevronDown size={17} /> : <ChevronUp size={17} />}
          </Button>
          {ui.expanded && (
            <Button
              aria-label="最大化聊天"
              title="最大化聊天"
              onClick={() =>
                ui.set({
                  height:
                    ui.height > window.innerHeight - 150
                      ? 420
                      : window.innerHeight - 100,
                  offset: { x: 0, y: 0 },
                })
              }
            >
              <Maximize2 size={14} />
            </Button>
          )}
        </div>
      </div>
      {ui.expanded ? (
        <div className="chat-body">
          {ui.showSessions && (
            <aside className="session-list">
              <div className="sessions-head">
                <span>Sessions</span>
                <Button
                  aria-label="新建 Main 会话"
                  title="新建 Main 会话"
                  disabled={creatingMain}
                  onClick={() => void makeMain()}
                >
                  <Plus size={15} />
                </Button>
              </div>
              {(["main", "task"] as const).map((target) => (
                <div key={target}>
                  <div className="session-group">
                    {target === "main" ? "MAIN 讨论" : "TASK 会话"}
                  </div>
                  {data.sessions
                    .filter((s) => s.target === target)
                    .map((row) => (
                      <button
                        className={cn(
                          "session-row",
                          row.id === session.id && "selected",
                        )}
                        key={row.id}
                        data-session-id={row.id}
                        onClick={() => ui.set({ sessionId: row.id })}
                      >
                        <span>{row.name}</span>
                        {data.busySessionIds.includes(row.id) && (
                          <i className="thinking-dot" />
                        )}
                      </button>
                    ))}
                </div>
              ))}
            </aside>
          )}
          <div className="messages" aria-label="聊天消息">
            {!messages.length && (
              <div className="empty-chat">
                <Avatar seed="main" />
                <h3>{task ? "与 TaskLead 对话" : "从一个交付目标开始。"}</h3>
                <p>
                  {task
                    ? "询问进展、调整执行细节；目标变更会交给 Main。"
                    : "讨论需求、文档或原型，明确目标后再开始执行。"}
                </p>
              </div>
            )}
            {messages.map((message) => (
              <ChatMessage
                key={message.id}
                message={message}
                pending={session.pendingProposal?.id === message.proposal?.id}
                tasks={data.tasks}
                onError={setError}
              />
            ))}
            {stream && (
              <div className="message assistant streaming">
                <div className="message-by">{targetName}</div>
                <div className="markdown">
                  <ReactMarkdown>{stream}</ReactMarkdown>
                </div>
              </div>
            )}
            {busy && !stream && (
              <div className="chat-working">
                <i className="thinking-dot" />
                {targetName} 正在处理…
              </div>
            )}
            <div ref={end} />
          </div>
        </div>
      ) : (
        <button
          className="latest-bubble"
          onClick={() => ui.set({ expanded: true })}
        >
          {stream
            ? stream.slice(-130)
            : (messages
                .findLast((m) => m.role !== "user")
                ?.content.slice(0, 150) ??
              "描述你的目标，Main 会与你一起明确交付。")}
        </button>
      )}
      {error && (
        <div className="chat-error" role="alert">
          {error}
          <Button aria-label="关闭错误提示" onClick={() => setError("")}>
            <X size={12} />
          </Button>
        </div>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          aria-label="输入消息"
          disabled={creatingMain}
          placeholder={
            task ? "向 TaskLead 询问或下达范围内指令…" : "描述需求，或继续讨论…"
          }
          rows={ui.expanded ? 2 : 1}
          value={ui.drafts[session.id] ?? ""}
          onChange={(e) => ui.draft(session.id, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="composer-actions">
          {((task && ["running", "pausing"].includes(task.status)) ||
            (!task && busy)) && (
            <Button
              type="button"
              aria-label={task ? "暂停任务" : "停止生成"}
              title={task ? "暂停任务" : "停止生成"}
              onClick={() => void stop()}
              disabled={task?.status === "pausing"}
            >
              {task ? <Pause size={16} /> : <Square size={14} />}
            </Button>
          )}
          <Button
            type="submit"
            variant="primary"
            aria-label="发送消息"
            title="发送消息 · Ctrl + Enter"
            disabled={
              creatingMain ||
              send.isPending ||
              !(ui.drafts[session.id] ?? "").trim()
            }
          >
            <Send size={16} />
          </Button>
        </div>
      </form>
      {ui.expanded && (
        <div className="composer-footer">
          <span>
            {task
              ? "执行细节由 TaskLead 统一协调"
              : "确认目标后，任务在后台自主推进"}
          </span>
          <span>Ctrl + Enter 发送</span>
        </div>
      )}
    </section>
  );
}

function ChatMessage({
  message,
  pending,
  tasks,
  onError,
}: {
  message: Message;
  pending: boolean;
  tasks: Task[];
  onError(value: string): void;
}) {
  const query = useQueryClient(),
    [confirming, setConfirming] = useState(false),
    proposal = message.role === "assistant" ? message.proposal : null,
    task = tasks.find((t) => t.id === message.taskId),
    delivery = task?.result ?? message.delivery;
  const confirm = async () => {
    setConfirming(true);
    try {
      await api(`/api/sessions/${message.sessionId}/confirm`, {
        proposalId: proposal!.id,
      });
      await query.invalidateQueries({ queryKey: ["snapshot"] });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setConfirming(false);
    }
  };
  return (
    <div className={cn("message", message.role)}>
      <div className="message-by">
        {message.role === "user"
          ? "你"
          : message.role === "system"
            ? "工作台更新"
            : "Agent"}
        <time>
          {new Date(message.createdAt).toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </div>
      <div className="markdown">
        <ReactMarkdown
          components={{
            a: (props) => <a {...props} target="_blank" rel="noreferrer" />,
          }}
        >
          {message.content}
        </ReactMarkdown>
      </div>
      {proposal && (
        <div className="goal-proposal">
          <div className="goal-heading">
            <span>{proposal.taskId ? "目标变更" : "交付目标"}</span>
            <strong>{proposal.title}</strong>
          </div>
          <p>{proposal.goal}</p>
          <ul>
            {proposal.criteria.map((criterion, index) => (
              <li key={index}>
                <Check size={12} />
                {criterion}
              </li>
            ))}
          </ul>
          <div className="goal-confirm">
            <span>{pending ? "确认后自动执行" : "摘要已处理"}</span>
            <Button
              variant="primary"
              aria-label="确认目标并执行"
              title="确认目标并执行"
              onClick={() => void confirm()}
              disabled={!pending || confirming}
            >
              <CheckCheck size={16} />
            </Button>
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
  return (
    <div className="delivery">
      <div>
        <CheckCheck size={16} />
        <strong>成果已交付</strong>
        <span>版本 {delivery.mergeSha.slice(0, 8)}</span>
      </div>
      {delivery.previewStatus === "running" ? (
        <a
          href={delivery.url}
          target="_blank"
          rel="noreferrer"
          className="open-delivery"
        >
          打开运行中的应用 <ArrowUpRight size={15} />
        </a>
      ) : (
        <p>应用进程已停止，代码与验证记录仍保留。</p>
      )}
      <small>{delivery.checks.length} 项真实验证记录</small>
      {taskId && (
        <Button
          title="查看 Task"
          aria-label="查看交付 Task"
          onClick={() => useUI.getState().set({ selectedTask: taskId })}
        >
          <List size={14} />
        </Button>
      )}
    </div>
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
    ui.set({ sessionId: session.id, expanded: true, selectedTask: null });
  };
  return (
    <Sheet
      open={!!ui.selectedTask}
      onOpenChange={(open) => {
        if (!open) ui.set({ selectedTask: null });
      }}
      title="Task 详情"
      className="task-details-sheet"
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
          </div>
        </>
      )}
    </Sheet>
  );
}
function Evolution({ data }: { data: Snapshot }) {
  const ui = useUI(),
    canvas = useRef<HTMLDivElement>(null),
    drag = useRef<{ x: number; scroll: number } | null>(null);
  return (
    <Sheet
      open={ui.tree}
      onOpenChange={(tree) => ui.set({ tree })}
      title="任务演进"
      wide
    >
      <div className="tree-heading">
        <div className="eyebrow">TASK EVOLUTION</div>
        <h2>每一次交付，都留下清晰的来路。</h2>
        <p>查看任务、关联迭代与实际交付版本。</p>
      </div>
      <div
        className="tree-canvas"
        ref={canvas}
        onPointerDown={(e) => {
          if (!(e.target as HTMLElement).closest("button") && canvas.current) {
            drag.current = { x: e.clientX, scroll: canvas.current.scrollLeft };
            canvas.current.setPointerCapture(e.pointerId);
          }
        }}
        onPointerMove={(e) => {
          if (drag.current && canvas.current)
            canvas.current.scrollLeft =
              drag.current.scroll - (e.clientX - drag.current.x);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        {!data.tasks.length ? (
          <div className="tree-empty">
            确认并交付第一个 Task 后，演进记录会出现在这里。
          </div>
        ) : (
          [...data.tasks].reverse().map((task) => (
            <div className="tree-branch" key={task.id}>
              <div className="version-node">
                <i />
                {task.baseSha ? `起点 ${task.baseSha.slice(0, 7)}` : "准备起点"}
              </div>
              <div className="branch-line" />
              <button
                className="tree-task"
                onClick={() => ui.set({ tree: false, selectedTask: task.id })}
              >
                <Avatar seed={task.id} small />
                <span>
                  <b>{task.title}</b>
                  <small>
                    {short(task.id)} · {statusText[task.status]}
                  </small>
                </span>
              </button>
              {task.relatedTaskId && (
                <div className="related-task">
                  承接 {short(task.relatedTaskId)}
                </div>
              )}
              <div className="branch-line" />
              <div className="version-node final">
                <i />
                {task.mergeSha
                  ? `交付 ${task.mergeSha.slice(0, 7)}`
                  : "等待交付"}
              </div>
            </div>
          ))
        )}
      </div>
    </Sheet>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);
