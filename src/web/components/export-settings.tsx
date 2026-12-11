import { projectApiPath } from "../project-context";
import { useRef, useState } from "react";
import { Download, Search, X } from "lucide-react";
import { exportMessages as m } from "../i18n/export.messages";
import { workspaceMessages } from "../i18n/workspace.messages";
import { useI18n } from "../i18n";
import { useSnapshot, ApiError } from "../api";
import { tagIdentity } from "../../shared/tags";
import { taskMatchesSearch } from "../tags";
import { localizedStatus } from "../task-status";
import { presentError } from "../presentation";
import { Button } from "./ui";

export function ExportSettings() {
  const { locale, t } = useI18n();
  const snapshot = useSnapshot();
  const tasks = snapshot.data?.tasks ?? [];
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  // null follows the current project's full list until the user selects a subset.
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const selected = new Set(tasks.filter(task => selection === null || selection.has(task.id)).map(task => task.id));
  const matches = tasks.filter(task => taskMatchesSearch(task, search));
  async function download() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(projectApiPath("/api/tasks/export"), { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskIds: [...selected] }) });
      if (!response.ok) {
        const body = await response.json();
        throw new ApiError(response.status, body.message, body.code);
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = /filename="(pidone-tasks-\d{8}T\d{6}Z\.zip)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "pidone-tasks.zip";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (err) { setError(err); }
    finally { setPending(false); }
  }
  return <div className="task-export-settings">
    <p className="task-export-scope">{t(m, "scope")}</p>
    <div className="task-search task-export-search">
      <Search size={14} aria-hidden="true" />
      <input ref={searchInput} type="search" aria-label={t(workspaceMessages, "searchTasks")}
        placeholder={t(workspaceMessages, "searchPlaceholder")} value={search}
        onChange={event => setSearch(event.target.value)} />
      {search && <Button type="button" aria-label={t(workspaceMessages, "clearSearch")}
        onClick={() => { setSearch(""); searchInput.current?.focus(); }}>
        <X size={13} aria-hidden="true" />
      </Button>}
    </div>
    <div className="task-export-selection">
      <div className="task-export-toolbar">
        <p role="status">{snapshot.isPending ? t(m, "loading") : t(m, "matched", { count: matches.length })}</p>
        <div className="task-export-actions">
          <Button type="button" size="small" onClick={() => setSelection(new Set(matches.map(task => task.id)))}>{t(m, "choose")}</Button>
          <Button type="button" size="small" onClick={() => setSelection(null)}>{t(m, "all")}</Button>
        </div>
      </div>
      <div className="task-export-list">
        {matches.map(task => <label className="task-export-row" key={task.id}>
          <input type="checkbox" checked={selected.has(task.id)} onChange={e => {
            const next = new Set(selected);
            if (e.target.checked) next.add(task.id); else next.delete(task.id);
            setSelection(next);
          }} />
          <span className="task-export-task">
            <span className="task-export-title">{task.title}</span>
            {task.tags.length > 0 && <span className="task-export-tags">
              {task.tags.map(tag => <span className="task-tag" key={tagIdentity(tag)}>{tag}</span>)}
            </span>}
          </span>
          <span className={`badge ${task.status}`}>{localizedStatus(task.status, locale)}</span>
        </label>)}
        {!snapshot.isPending && !snapshot.error && !matches.length &&
          <p className="task-export-empty">{t(m, tasks.length ? "noMatches" : "noTasks")}</p>}
      </div>
    </div>
    <footer className="task-export-footer">
      {(error || snapshot.error) ? <p className="task-export-error" role="alert">{presentError(locale, error || snapshot.error)}</p> : null}
      <p role="status">{t(m, "selected", { count: selected.size })}</p>
      <Button type="button" variant="primary" size="default" disabled={!selected.size || pending} onClick={() => void download()}>
        <Download size={15} aria-hidden="true" />
        {pending ? t(m, "pending") : t(m, "download")}
      </Button>
    </footer>
  </div>;
}
