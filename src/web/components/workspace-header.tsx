import React, { useEffect, useRef, useState } from "react";
import { Bell, BellOff, Folder, GitBranch, Search, X } from "lucide-react";
import type { Task } from "../../shared/contracts";
import { disableAlerts, enableAlerts, notificationLabel, soundLabel, useAlertState } from "../alert-runtime";
import { useUI } from "../state";
import { Button, cn } from "./ui";

function ReminderControl() {
  const alerts = useAlertState();
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (details.current && !details.current.contains(event.target as Node)) details.current.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !details.current?.open) return;
      event.stopPropagation();
      details.current.open = false;
      details.current.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  return (
    <details className="reminder-control" ref={details}>
      <summary role="button" aria-label="提醒设置" title={alerts.enabled ? "提醒已开启" : "提醒已关闭"}>
        {alerts.enabled ? <Bell size={17} /> : <BellOff size={17} />}
        {alerts.enabled && <i className="reminder-dot" />}
      </summary>
      <div className="reminder-panel" role="group" aria-label="提醒详情">
        <div className="reminder-heading"><strong>提醒</strong><span>{alerts.enabled ? "提醒已开启" : "提醒已关闭"}</span></div>
        <p>任务交付或需要你处理时提醒。</p>
        <div className="reminder-status" role="status">
          <span>{notificationLabel(alerts.notification)}</span>
          <span>{soundLabel(alerts.sound)}</span>
        </div>
        <Button variant="primary" size="small" className="reminder-toggle" aria-label={alerts.enabled ? "关闭提醒" : "开启提醒"}
          onClick={() => { if (alerts.enabled) disableAlerts(); else void enableAlerts(); }}>
          {alerts.enabled ? "关闭提醒" : "开启提醒"}
        </Button>
      </div>
    </details>
  );
}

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
        <ReminderControl />
      </div>
    </header>
  );
}

export function TaskToolbar({ tasks, search, onSearch }: { tasks: Task[]; search: string; onSearch(value: string): void }) {
  const ui = useUI();
  const [searchOpen, setSearchOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null), trigger = useRef<HTMLButtonElement>(null), toolbar = useRef<HTMLDivElement>(null);
  const openSearch = () => { setSearchOpen(true); requestAnimationFrame(() => input.current?.focus()); };
  const closeSearch = () => {
    onSearch(""); setSearchOpen(false);
    requestAnimationFrame(() => {
      if (trigger.current?.getClientRects().length) trigger.current.focus(); else input.current?.focus();
    });
  };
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
          <input ref={input} type="search" aria-label="搜索任务" placeholder="搜索任务或 ID" value={search} onChange={event => onSearch(event.target.value)}
            onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); closeSearch(); } }} />
          {search ? <button aria-label="清空搜索" onClick={() => { onSearch(""); input.current?.focus(); }}><X size={13} /></button> : <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>}
          <button className="close-task-search" aria-label="收起搜索" onClick={closeSearch}><X size={14} /></button>
        </label>
        <button ref={trigger} className="btn btn-ghost btn-icon task-search-trigger" aria-label="展开任务搜索" aria-expanded={searchOpen} onClick={openSearch}><Search size={17} /></button>
        <Button className="task-evolution" aria-label="任务演进" title="任务演进" onClick={() => ui.set({ tree: true })}><GitBranch size={15} /><span>任务演进</span></Button>
      </div>
    </div>
  );
}
