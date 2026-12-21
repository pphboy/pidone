import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Folder, Search, X } from "lucide-react";
import type { Task } from "../../shared/contracts";
import { useUI } from "../state";
import { Avatar, cn } from "./ui";
import { ModelSettingsButton } from "./model-settings";
import { MessageCenter } from "./message-center";
import { ProjectSwitcher, allowProjectNavigation } from "./project-manager";
import { isProjectHome } from "../project-context";
import { projectMessages } from "../i18n/projects.messages";
import { useI18n } from "../i18n";
import { workspaceMessages as m } from "../i18n/workspace.messages";
import logo from "../assets/pidone-logo.png?no-inline";

export function WorkspaceHeader({ project, path, settings = true, pendingIds = [], homeSettings }: { project: string | null; path?: string; settings?: boolean; pendingIds?: string[]; homeSettings?: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <header className="project-header">
      <div className="project-header-inner">
        <div className="project-identity">
          {isProjectHome ? <div className="brand"><img className="brand-logo" src={logo} alt="" /><span>PiDone</span></div> :
            <a className="brand brand-home" href="/" aria-label={`PiDone — ${t(m, "backHome")}`}
              onClick={event => { if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !allowProjectNavigation(t(m, "discardHomeAttachments"))) event.preventDefault(); }}>
              <img className="brand-logo" src={logo} alt="" /><span>PiDone</span><span className="brand-home-tip" aria-hidden="true">{t(m, "backHome")}</span>
            </a>}
          <span className="project-slash" aria-hidden="true">/</span>
          {project ? <ProjectSwitcher name={project} path={path} /> : <span className="current-project"><Folder size={13} aria-hidden="true"/><span>{t(projectMessages,isProjectHome?"homeTitle":"title")}</span></span>}
          <span className="local-status" title={t(m, "localWorkbench")}><i /><span>{t(m, "local")}</span></span>
        </div>
        {homeSettings ? <div className="project-header-actions">{homeSettings}</div>
          : settings && <div className="project-header-actions"><MessageCenter pendingIds={pendingIds} /><ModelSettingsButton /></div>}
      </div>
    </header>
  );
}

function ActiveWorkers() {
  const { t } = useI18n();
  const update = useUI(state => state.activeWorkers);
  const crew = useRef<HTMLDivElement>(null);
  const faces = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLSpanElement>(null);
  const [capacity, setCapacity] = useState(0);
  const [order, setOrder] = useState<string[]>([]);
  const pending = useRef<{ id: string; positions: Map<string, number>; right: number } | null>(null);
  const lastUpdate = useRef(update);

  useLayoutEffect(() => {
    const element = crew.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const room = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.columnGap) - (count.current?.getBoundingClientRect().width ?? 0);
      setCapacity(Math.max(0, Math.floor((room + 2) / 22)));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (count.current) observer.observe(count.current);
    measure();
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const ids = update?.workers.map(worker => worker.id) ?? [];
    const current = order.filter(id => ids.includes(id));
    for (const id of ids) if (!current.includes(id)) current.push(id);
    const target = update !== lastUpdate.current ? update?.outputWorkerId : undefined;
    lastUpdate.current = update;
    if (target && current.includes(target) && capacity > 0) {
      const nodes = Array.from(faces.current?.querySelectorAll<HTMLElement>("[data-worker-id]") ?? []);
      pending.current = { id: target, positions: new Map(nodes.map(node => [node.dataset.workerId!, node.getBoundingClientRect().left])), right: faces.current?.getBoundingClientRect().right ?? 0 };
      if (!current.slice(0, capacity).includes(target)) current.unshift(...current.splice(current.indexOf(target), 1));
    }
    setOrder(current);
  }, [update, capacity]);

  useLayoutEffect(() => {
    const animation = pending.current;
    pending.current = null;
    if (!animation || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const nodes = Array.from(faces.current?.querySelectorAll<HTMLElement>("[data-worker-id]") ?? []);
    const target = nodes.find(node => node.dataset.workerId === animation.id);
    if (!target) return;
    const moved = !animation.positions.has(animation.id);
    if (moved) for (const node of nodes) {
      const old = animation.positions.get(node.dataset.workerId!);
      node.animate([{ transform: `translateX(${(old ?? animation.right) - node.getBoundingClientRect().left}px)`, opacity: old === undefined ? .4 : 1 }, { transform: "translateX(0)", opacity: 1 }], { duration: 220, easing: "ease-out" });
    }
    target.animate([{ transform: "scale(1)" }, { transform: "translateY(-2px) scale(1.2)", offset: .4 }, { transform: "scale(1)" }], { duration: 260, delay: moved ? 220 : 0, easing: "ease-out" });
  }, [order]);

  const description = update ? t(m, "workers", { count: update.workers.length }) : t(m, "workersUnavailable");
  const byId = new Map(update?.workers.map(worker => [worker.id, worker]) ?? []);
  return <div className="active-workers" ref={crew} role="group" tabIndex={0} aria-label={description} title={description} data-testid="active-workers">
    <div className="active-worker-faces" ref={faces} aria-hidden="true">
      {order.slice(0, capacity).map(id => byId.has(id) && <span className="active-worker-face" data-worker-id={id} title={byId.get(id)?.name} key={id}><Avatar seed={id} small /></span>)}
    </div>
    <span className="active-worker-count" ref={count} aria-hidden="true">{update ? update.workers.length : "—"}</span>
  </div>;
}

export function TaskToolbar({
  tasks,
  visibleCount,
  search,
  onSearch,
  selectedTag,
  onClearTag,
  onClearAll,
}: {
  tasks: Task[];
  visibleCount: number;
  search: string;
  onSearch(value: string): void;
  selectedTag: string | null;
  onClearTag(): void;
  onClearAll(): void;
}) {
  const { t } = useI18n();
  const [searchOpen, setSearchOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null), trigger = useRef<HTMLButtonElement>(null), toolbar = useRef<HTMLDivElement>(null);
  const focusSearch = () => requestAnimationFrame(() => {
    if (input.current?.getClientRects().length) input.current.focus();
    else trigger.current?.focus();
  });
  const openSearch = () => { setSearchOpen(true); focusSearch(); };
  const closeSearch = () => {
    onSearch(""); setSearchOpen(false);
    requestAnimationFrame(() => {
      if (trigger.current?.getClientRects().length) trigger.current.focus(); else input.current?.focus();
    });
  };
  const hasFilter = !!search.trim() || !!selectedTag;
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k" || event.defaultPrevented) return;
      if (!toolbar.current?.getClientRects().length || document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      openSearch();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  return (
    <>
      <div className="task-toolbar" ref={toolbar}>
        <div className="task-toolbar-heading">
          <h1>{t(m, "board")}</h1>
          <div className="task-toolbar-status"><div className="task-counts" aria-label={t(m, "statistics")}>
            <span><b>{tasks.length}</b>{t(m, "all")}</span>
            <span className="running-count"><i /><b>{tasks.filter(task => task.status === "running").length}</b>{t(m, "running")}</span>
            <span><b>{tasks.filter(task => task.status === "completed").length}</b>{t(m, "completed")}</span>
          </div><ActiveWorkers /></div>
        </div>
        <div className="task-toolbar-actions">
          <label className={cn("task-search", searchOpen && "search-open")}>
            <Search size={14} />
            <input ref={input} type="search" aria-label={t(m, "searchTasks")} placeholder={t(m, "searchPlaceholder")} value={search} onChange={event => onSearch(event.target.value)}
              onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); closeSearch(); } }} />
            {search ? <button aria-label={t(m, "clearSearch")} onClick={() => { onSearch(""); input.current?.focus(); }}><X size={13} /></button> : <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>}
            <button className="close-task-search" aria-label={t(m, "collapseSearch")} onClick={closeSearch}><X size={14} /></button>
          </label>
          <button ref={trigger} className="btn btn-ghost btn-icon task-search-trigger" aria-label={t(m, "expandSearch")} aria-expanded={searchOpen} onClick={openSearch}><Search size={17} /></button>
        </div>
      </div>
      {hasFilter && (
        <div className="task-filterbar">
          <span className="task-filter-count" role="status" aria-live="polite">
            {t(m, "taskCount", { visible: visibleCount, total: tasks.length })}
            {!visibleCount && <em>{t(m, "noMatches")}</em>}
          </span>
          {selectedTag && (
            <button className="task-filter-chip" aria-label={t(m, "removeTag", { tag: selectedTag })} onClick={() => { onClearTag(); focusSearch(); }}>
              <span>{t(m, "tag", { tag: selectedTag })}</span><X size={11} />
            </button>
          )}
          {!!search.trim() && (
            <button className="task-filter-chip" aria-label={t(m, "clearSearchText")} onClick={() => { onSearch(""); focusSearch(); }}>
              <span>{t(m, "search", { search: search.trim() })}</span><X size={11} />
            </button>
          )}
          <button className="task-filter-clear" onClick={() => { onClearAll(); focusSearch(); }}>{t(m, "clearAll")}</button>
        </div>
      )}
    </>
  );
}
