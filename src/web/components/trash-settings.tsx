import { useEffect, useRef, useState } from "react";
import { Copy, RotateCcw, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api, useTrash } from "../api";
import { useUI } from "../state";
import { statusText } from "../task-status";
import { Button } from "./ui";
import type { Snapshot, Task } from "../../shared/contracts";

const deletedTime = (value: string) =>
  new Date(value).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const copy = (value: string) => {
  void navigator.clipboard?.writeText(value);
};

export function TrashSettings({ enabled }: { enabled: boolean }) {
  const ui = useUI(),
    query = useQueryClient(),
    trash = useTrash(enabled),
    panel = useRef<HTMLDivElement>(null),
    heading = useRef<HTMLHeadingElement>(null),
    opener = useRef<HTMLButtonElement | null>(null),
    [pending, setPending] = useState<string | null>(null),
    [confirming, setConfirming] = useState<string | null>(null),
    [error, setError] = useState<{ id: string; message: string } | null>(null);
  const tasks = trash.data ?? [];
  const detailId = ui.selectedTask;
  const focusNearest = () =>
    (
      panel.current?.querySelector<HTMLButtonElement>("[data-trash-title]") ??
      heading.current
    )?.focus();
  useEffect(() => {
    if (detailId || !opener.current) return;
    const target = opener.current;
    opener.current = null;
    if (target.isConnected && target.getClientRects().length) target.focus();
    else focusNearest();
  }, [detailId]);
  // A row removed while its detail was open can drop focus to the document;
  // return it to the nearest remaining row or the panel heading.
  useEffect(() => {
    if (!enabled || detailId) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    focusNearest();
  }, [enabled, detailId, tasks.map((task) => task.id).join("|")]);
  const open = (task: Task, element: HTMLButtonElement) => {
    opener.current = element;
    ui.set({ selectedTask: task.id });
  };
  const restore = async (task: Task) => {
    setPending(`${task.id}:restore`);
    setError(null);
    try {
      await api(`/api/tasks/${task.id}/restore`, {});
      void query.invalidateQueries({ queryKey: ["snapshot"] });
      void query.invalidateQueries({ queryKey: ["trash"] });
      void query.invalidateQueries({ queryKey: ["evolution"] });
      ui.notify("任务已恢复，仍保持原执行状态");
    } catch (caught) {
      setError({ id: task.id, message: (caught as Error).message });
    } finally {
      setPending(null);
    }
  };
  const purge = async (task: Task) => {
    setPending(`${task.id}:purge`);
    setError(null);
    const chat = query
        .getQueryData<Snapshot>(["snapshot"])
        ?.sessions.find((session) => session.id === useUI.getState().sessionId),
      leavesChat = chat?.taskId === task.id;
    try {
      await api(`/api/tasks/${task.id}/purge`, { confirmed: true });
      // Remove any cached detail before the refreshed lists hide the row.
      void query.cancelQueries({ queryKey: ["task", task.id] });
      query.removeQueries({ queryKey: ["task", task.id] });
      query.removeQueries({ queryKey: ["task-monitor", task.id] });
      void query.invalidateQueries({ queryKey: ["snapshot"] });
      void query.invalidateQueries({ queryKey: ["trash"] });
      void query.invalidateQueries({ queryKey: ["evolution"] });
      if (leavesChat && useUI.getState().sessionId === chat?.id)
        ui.set({ sessionId: task.originMainSessionId });
      setConfirming(null);
      ui.notify("任务管理记录已永久删除；对话、附件与工程文件保留");
    } catch (caught) {
      setError({ id: task.id, message: (caught as Error).message });
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="trash-settings" ref={panel}>
      <div className="trash-settings-heading">
        <h3 ref={heading} tabIndex={-1}>
          回收站
        </h3>
        <span>{tasks.length}</span>
      </div>
      <p className="trash-settings-scope">
        只显示当前项目已删除的任务。任务保留目标、材料、对话、检查、用量与工程引用；恢复后仍保持删除前的执行状态，不会自动继续。
      </p>
      {trash.error && (
        <div className="model-settings-error" role="alert">
          读取失败：{trash.error.message}{" "}
          <button type="button" onClick={() => void trash.refetch()}>
            重新读取
          </button>
        </div>
      )}
      {trash.isPending ? (
        <p className="model-settings-loading" role="status">
          正在读取回收站…
        </p>
      ) : !tasks.length ? (
        <p className="trash-empty">回收站是空的。删除的任务会出现在这里。</p>
      ) : (
        <ul className="trash-list">
          {tasks.map((task) => (
            <li className="trash-row" key={task.id}>
              <button
                type="button"
                className="trash-title"
                data-trash-title
                onClick={(event) => open(task, event.currentTarget)}
              >
                <span>{task.title}</span>
                <small>
                  {statusText[task.status]} · 已删除{" "}
                  {task.deletedAt ? deletedTime(task.deletedAt) : ""}
                </small>
              </button>
              <div className="trash-row-id">
                <code>{task.id}</code>
                <button
                  type="button"
                  aria-label={`复制任务 ID ${task.id}`}
                  title="复制完整任务 ID"
                  onClick={() => {
                    copy(task.id);
                    ui.notify("任务 ID 已复制");
                  }}
                >
                  <Copy size={12} />
                </button>
              </div>
              <div className="trash-row-actions">
                {confirming === task.id ? (
                  <div
                    className="trash-row-confirm"
                    role="group"
                    aria-label="永久删除确认"
                  >
                    <p>
                      任务管理记录将永久删除，无法恢复；对话、附件与工程文件保留。
                    </p>
                    <button
                      type="button"
                      disabled={!!pending}
                      onClick={() => setConfirming(null)}
                    >
                      取消
                    </button>
                    <Button
                      variant="primary"
                      size="small"
                      disabled={!!pending}
                      onClick={() => void purge(task)}
                    >
                      {pending === `${task.id}:purge` ? "删除中…" : "永久删除"}
                    </Button>
                  </div>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      size="small"
                      disabled={!!pending}
                      onClick={() => void restore(task)}
                    >
                      <RotateCcw size={13} /> 恢复
                    </Button>
                    <Button
                      variant="outline"
                      size="small"
                      disabled={!!pending}
                      onClick={() => {
                        setError(null);
                        setConfirming(task.id);
                      }}
                    >
                      <Trash2 size={13} /> 彻底删除
                    </Button>
                  </>
                )}
              </div>
              {pending === `${task.id}:restore` && (
                <p className="trash-row-state" role="status">
                  正在恢复任务…
                </p>
              )}
              {error?.id === task.id && (
                <p className="trash-row-error" role="alert">
                  {error.message}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
