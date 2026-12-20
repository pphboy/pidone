import { useEffect, useRef, useState } from "react";
import { Copy, RotateCcw, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api, availableMain, useTrash } from "../api";
import { useUI } from "../state";
import { localizedStatus } from "../task-status";
import { useI18n, type Locale } from "../i18n";
import { trashMessages as m } from "../i18n/trash-settings.messages";
import { presentError } from "../presentation";
import { Button } from "./ui";
import type { Snapshot, Task } from "../../shared/contracts";

const deletedTime = (value: string, locale: Locale) =>
  new Date(value).toLocaleString(locale, {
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
  const { t, locale } = useI18n();
  const setUI = useUI(state => state.set);
  const notify = useUI(state => state.notify);
  const query = useQueryClient(),
    trash = useTrash(enabled),
    panel = useRef<HTMLDivElement>(null),
    heading = useRef<HTMLHeadingElement>(null),
    opener = useRef<HTMLButtonElement | null>(null),
    [pending, setPending] = useState<string | null>(null),
    [confirming, setConfirming] = useState<string | null>(null),
    [error, setError] = useState<{ id: string; cause: unknown } | null>(null);
  const tasks = trash.data ?? [];
  const detailId = useUI(state => state.selectedTask);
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
    setUI({ selectedTask: task.id });
  };
  const restore = async (task: Task) => {
    setPending(`${task.id}:restore`);
    setError(null);
    try {
      await api(`/api/tasks/${task.id}/restore`, {});
      void query.invalidateQueries({ queryKey: ["snapshot"] });
      void query.invalidateQueries({ queryKey: ["trash"] });
      void query.invalidateQueries({ queryKey: ["evolution"] });
      notify(m.zh.restored);
    } catch (caught) {
      setError({ id: task.id, cause: caught });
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
        setUI({ sessionId: availableMain(query, task.originMainSessionId) });
      setConfirming(null);
      notify(m.zh.purged);
    } catch (caught) {
      setError({ id: task.id, cause: caught });
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="trash-settings" ref={panel}>
      <div className="trash-settings-heading">
        <h3 ref={heading} tabIndex={-1}>
          {t(m, "title")}
        </h3>
        <span>{tasks.length}</span>
      </div>
      <p className="trash-settings-scope">
        {t(m, "scope")}
      </p>
      {trash.error && (
        <div className="model-settings-error" role="alert">
          {t(m, "readFailed")}{presentError(locale, trash.error)}{" "}
          <button type="button" onClick={() => void trash.refetch()}>
            {t(m, "retry")}
          </button>
        </div>
      )}
      {trash.isPending ? (
        <p className="model-settings-loading" role="status">
          {t(m, "loading")}
        </p>
      ) : !tasks.length ? (
        <p className="trash-empty">{t(m, "empty")}</p>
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
                  {localizedStatus(task.status, locale)} · {t(m, "deleted")}{" "}
                  {task.deletedAt ? deletedTime(task.deletedAt, locale) : ""}
                </small>
              </button>
              <div className="trash-row-id">
                <code>{task.id}</code>
                <button
                  type="button"
                  aria-label={t(m, "copyId", { id: task.id })}
                  title={t(m, "copyTitle")}
                  onClick={() => {
                    copy(task.id);
                    notify(m.zh.copied);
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
                    aria-label={t(m, "confirm")}
                  >
                    <p>
                      {t(m, "warning")}
                    </p>
                    <button
                      type="button"
                      disabled={!!pending}
                      onClick={() => setConfirming(null)}
                    >
                      {t(m, "cancel")}
                    </button>
                    <Button
                      variant="primary"
                      size="small"
                      disabled={!!pending}
                      onClick={() => void purge(task)}
                    >
                      {pending === `${task.id}:purge` ? t(m, "deleting") : t(m, "purge")}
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
                      <RotateCcw size={13} /> {t(m, "restore")}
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
                      <Trash2 size={13} /> {t(m, "delete")}
                    </Button>
                  </>
                )}
              </div>
              {pending === `${task.id}:restore` && (
                <p className="trash-row-state" role="status">
                  {t(m, "restoring")}
                </p>
              )}
              {error?.id === task.id && (
                <p className="trash-row-error" role="alert">
                  {presentError(locale, error.cause)}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
