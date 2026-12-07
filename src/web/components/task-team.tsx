import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownToLine, ChevronLeft, ChevronRight, Copy } from "lucide-react";
import type { TaskView } from "../../shared/contracts";
import { resolveLogIdentity, logSummary } from "../logs";
import { useI18n } from "../i18n";
import { workspaceMessages as w } from "../i18n/workspace.messages";
import { taskTeamMessages as m } from "../i18n/task-team.messages";
import { Avatar, Select } from "./ui";
import { TaskLog } from "./task-log";
import "./task-team.css";

export function TaskTeam({ task, active, monitor }: { task: TaskView; active: boolean; monitor: ReactNode }) {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState("all");
  const [bottom, setBottom] = useState(true);
  const [jump, setJump] = useState(0);
  const [copyStatus, setCopyStatus] = useState("");
  const [range, setRange] = useState({ overflow: false, start: true, end: true, first: 0, last: 0 });
  const roster = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, HTMLButtonElement>());
  const previous = useRef<{ seq: number; statuses: Map<string, string> } | null>(null);
  const updateRange = () => {
    const node = roster.current;
    if (!node || !node.clientWidth) return;
    const children = Array.from(node.children) as HTMLElement[];
    const visible = children.map((child, i) => ({ i, left: child.offsetLeft - node.offsetLeft, right: child.offsetLeft - node.offsetLeft + child.offsetWidth })).filter((item) => item.right > node.scrollLeft + 1 && item.left < node.scrollLeft + node.clientWidth - 1);
    setRange({ overflow: node.scrollWidth > node.clientWidth + 1, start: node.scrollLeft <= 1, end: node.scrollLeft + node.clientWidth >= node.scrollWidth - 1, first: visible[0]?.i ?? 0, last: visible.at(-1)?.i ?? 0 });
  };
  useLayoutEffect(() => {
    if (!active || !roster.current) return;
    updateRange();
    const observer = new ResizeObserver(updateRange);
    observer.observe(roster.current);
    return () => observer.disconnect();
  }, [active, task.executions.length]);
  useEffect(() => {
    const seq = task.events.at(-1)?.seq ?? 0;
    const statuses = new Map(task.executions.map((execution) => [execution.id, execution.status]));
    const old = previous.current;
    previous.current = { seq, statuses };
    if (!active || !old) return;
    const updated = new Set<string>();
    for (const execution of task.executions) if (old.statuses.has(execution.id) && old.statuses.get(execution.id) !== execution.status) updated.add(execution.id);
    for (const event of task.events) if (event.seq > old.seq && !event.data.hideFromLog && event.actorId && resolveLogIdentity(task, event).kind === "agent") updated.add(event.actorId);
    const container = roster.current;
    if (!container || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const bounds = container.getBoundingClientRect();
    for (const id of updated) {
      const card = cards.current.get(id);
      if (!card) continue;
      const rect = card.getBoundingClientRect();
      if (rect.right <= bounds.left || rect.left >= bounds.right) continue;
      card.getAnimations().forEach((animation) => animation.cancel());
      card.animate([{ transform: "translateY(0)" }, { transform: "translateY(-3px)" }, { transform: "translateY(0)" }], { duration: 280 });
    }
  }, [task.events, task.executions, active]);
  const select = (value: string) => {
    setFilter(value);
    const node = roster.current;
    const card = cards.current.get(value);
    if (node && card) {
      const bounds = node.getBoundingClientRect();
      const rect = card.getBoundingClientRect();
      if (rect.left < bounds.left) node.scrollLeft -= bounds.left - rect.left;
      else if (rect.right > bounds.right) node.scrollLeft += rect.right - bounds.right;
    }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(filter); setCopyStatus(t(m, "copied")); }
    catch { setCopyStatus(t(m, "copyFailed")); }
  };
  return <div className="task-team" data-active={active}>
    <div className="task-team-toolbar">
      <div className="task-team-heading"><h2>{t(m, "members")} <span>{range.overflow ? `${range.first + 1}–${range.last + 1} / ` : ""}{task.executions.length}</span></h2>
        {range.overflow && <div className="task-team-arrows"><button type="button" aria-label={t(m, "previous")} title={t(m, "previous")} disabled={range.start} onClick={() => roster.current?.scrollBy({ left: -roster.current.clientWidth, behavior: "smooth" })}><ChevronLeft size={16} /></button><button type="button" aria-label={t(m, "next")} title={t(m, "next")} disabled={range.end} onClick={() => roster.current?.scrollBy({ left: roster.current.clientWidth, behavior: "smooth" })}><ChevronRight size={16} /></button></div>}
      </div>
      {task.executions.length ? <div className="task-team-roster" ref={roster} onScroll={updateRange}>
        {task.executions.map((execution) => {
          const last = [...task.events].reverse().find((event) => event.actorId === execution.id && !event.data.hideFromLog);
          const label = [execution.name, t(m, execution.status), last && logSummary(last, locale)].filter(Boolean).join(" · ");
          return <button key={execution.id} ref={(node) => { if (node) cards.current.set(execution.id, node); else cards.current.delete(execution.id); }} type="button" className="task-team-member" title={label} aria-label={label} aria-pressed={filter === execution.id} onClick={() => select(filter === execution.id ? "all" : execution.id)}>
            <span className="task-team-avatar"><Avatar seed={execution.id} small /><i className={`task-team-status ${execution.status}`} /></span><span className="task-team-member-text"><strong>{execution.name}</strong>{execution.thinkingLevel != null && <small>{execution.thinkingLevel}</small>}</span>
          </button>;
        })}
      </div> : <p className="task-team-empty">{t(m, "noMembers")}</p>}
      <div className="task-team-log-heading"><h2>{t(w, "executionLog")}</h2><Select aria-label={t(w, "filterActors")} value={filter} onChange={(event) => select(event.target.value)}><option value="all">{t(w, "allActors")}</option><option value="runtime">{t(m, "runtime")}</option>{task.executions.map((execution) => <option key={execution.id} value={execution.id}>{execution.name} · {execution.id.slice(0, 10)}</option>)}</Select>
        {filter !== "all" && filter !== "runtime" && <button type="button" className="task-team-icon" aria-label={t(m, "copy")} title={t(m, "copy")} onClick={copy}><Copy size={16} /></button>}
        {!bottom && <button type="button" className="task-team-icon" aria-label={t(m, "latest")} title={t(m, "latest")} onClick={() => setJump((n) => n + 1)}><ArrowDownToLine size={16} /></button>}{monitor}
      </div><div className="sr-only" role="status">{copyStatus}</div>
    </div>
    <TaskLog task={task} filter={filter} setFilter={setFilter} visible={active} team jump={jump} onBottomChange={setBottom} />
  </div>;
}
