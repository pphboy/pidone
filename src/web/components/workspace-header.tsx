import React, { useEffect, useRef, useState } from "react";
import { Folder, GitBranch, Search, X } from "lucide-react";
import type { Task } from "../../shared/contracts";
import { useUI } from "../state";
import { Button, cn } from "./ui";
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
          <div className="task-counts" aria-label="任务统计">
            <span><b>{tasks.length}</b>全部</span>
            <span className="running-count"><i /><b>{tasks.filter(task => task.status === "running").length}</b>执行中</span>
            <span><b>{tasks.filter(task => task.status === "completed").length}</b>已完成</span>
          </div>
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
