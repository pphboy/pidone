import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Folder, GitBranch, Search, X } from "lucide-react";
import type { Task } from "../../shared/contracts";
import { useUI } from "../state";
import { Avatar, Button, cn } from "./ui";
import { ModelSettingsButton } from "./model-settings";

export function WorkspaceHeader({ project }: { project: string }) {
  return (
    <header className="project-header">
      <div className="project-header-inner">
        <div className="project-identity">
          <div className="brand"><span className="brand-logo">P</span><span>PiDone</span></div>
          <span className="project-slash" aria-hidden="true">/</span>
          <span className="current-project" title={`当前项目：${project}`}><Folder size={13} /><span>{project}</span></span>
          <span className="local-status" title="本地工作台"><i /><span>本地</span></span>
        </div>
        <ModelSettingsButton />
      </div>
    </header>
  );
}

function ActiveWorkers() {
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

  const description = update ? `${update.workers.length} 个 Worker 正在工作` : "Worker 状态不可用";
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
  const ui = useUI();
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
          <h1>任务看板</h1>
          <div className="task-toolbar-status"><div className="task-counts" aria-label="任务统计">
            <span><b>{tasks.length}</b>全部</span>
            <span className="running-count"><i /><b>{tasks.filter(task => task.status === "running").length}</b>执行中</span>
            <span><b>{tasks.filter(task => task.status === "completed").length}</b>已完成</span>
          </div><ActiveWorkers /></div>
        </div>
        <div className="task-toolbar-actions">
          <label className={cn("task-search", searchOpen && "search-open")}>
            <Search size={14} />
            <input ref={input} type="search" aria-label="搜索任务" placeholder="搜索标题、ID 或标签" value={search} onChange={event => onSearch(event.target.value)}
              onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); closeSearch(); } }} />
            {search ? <button aria-label="清空搜索" onClick={() => { onSearch(""); input.current?.focus(); }}><X size={13} /></button> : <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>}
            <button className="close-task-search" aria-label="收起搜索" onClick={closeSearch}><X size={14} /></button>
          </label>
          <button ref={trigger} className="btn btn-ghost btn-icon task-search-trigger" aria-label="展开任务搜索" aria-expanded={searchOpen} onClick={openSearch}><Search size={17} /></button>
          <Button className="task-evolution" aria-label="任务演进" title="任务演进" onClick={() => ui.set({ tree: true })}><GitBranch size={15} /><span>任务演进</span></Button>
        </div>
      </div>
      {hasFilter && (
        <div className="task-filterbar">
          <span className="task-filter-count" role="status" aria-live="polite">
            <b>{visibleCount}</b> / {tasks.length} 个任务
            {!visibleCount && <em>没有符合条件的任务</em>}
          </span>
          {selectedTag && (
            <button className="task-filter-chip" aria-label={`移除标签筛选：${selectedTag}`} onClick={() => { onClearTag(); focusSearch(); }}>
              <span>标签 · {selectedTag}</span><X size={11} />
            </button>
          )}
          {!!search.trim() && (
            <button className="task-filter-chip" aria-label="清除搜索文字" onClick={() => { onSearch(""); focusSearch(); }}>
              <span>搜索 · {search.trim()}</span><X size={11} />
            </button>
          )}
          <button className="task-filter-clear" onClick={() => { onClearAll(); focusSearch(); }}>清除全部</button>
        </div>
      )}
    </>
  );
}
