import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { GitBranch, Maximize2, Minus, Plus } from "lucide-react";
import type { EvolutionTask, Snapshot, Task } from "../../shared/contracts";
import { useEvolution } from "../api";
import { evolutionColor, evolutionStatus, layoutEvolution } from "../evolution";
import { useUI } from "../state";
import { Button, Sheet } from "./ui";

const updateTime = (value: string) => new Date(value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });

function EvolutionCard({ task, history, open, style }: {
  task: Task;
  history?: EvolutionTask;
  open(task: Task): void;
  style?: React.CSSProperties;
}) {
  return <button
    className="tree-task evolution-task"
    data-task-id={task.id}
    data-status={task.status}
    aria-label={`查看任务 ${task.title}`}
    aria-haspopup="dialog"
    style={{ ...style, "--evolution-color": evolutionColor(task) } as React.CSSProperties}
    onClick={() => open(task)}
  >
    <span className="evolution-task-content">
      <strong>{task.title}</strong>
      <span className="evolution-task-meta">
        {history?.historyUnavailable && <span className="evolution-task-warning">历史暂不可用</span>}
        <span className="evolution-task-status">{evolutionStatus(task)}</span>
      </span>
    </span>
  </button>;
}

export function Evolution({ data }: { data: Snapshot }) {
  const ui = useUI(), history = useEvolution(ui.tree);
  const canvas = useRef<HTMLDivElement | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const saved = useRef({ left: 0, top: 0 });
  const restoreTask = useRef<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const zoomRef = useRef(1);
  const initialFit = useRef(false);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const layout = useMemo(() => layoutEvolution(data.tasks, history.data ?? { projectTipId: null, updates: [], tasks: [] }), [data.tasks, history.data, history.isError]);
  const records = new Map(history.data?.tasks.map(row => [row.taskId, row]));
  const timeMarkers = layout.updates.filter(node => node.project && (
    node.id === history.data?.projectTipId || history.data?.tasks.some(row => row.baseId === node.id || row.integrationId === node.id)
  ));
  const open = ui.tree && !ui.selectedTask;
  zoomRef.current = zoom;
  const rememberPosition = () => {
    if (canvas.current) saved.current = { left: canvas.current.scrollLeft, top: canvas.current.scrollTop };
  };
  const setCanvas = useCallback((element: HTMLDivElement | null) => {
    if (canvas.current) saved.current = { left: canvas.current.scrollLeft, top: canvas.current.scrollTop };
    observer.current?.disconnect();
    canvas.current = element;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    observer.current = new ResizeObserver(measure);
    observer.current.observe(element);
    requestAnimationFrame(() => {
      element.scrollTo(saved.current.left, saved.current.top);
    });
  }, []);
  const openTask = (task: Task) => {
    rememberPosition();
    restoreTask.current = task.id;
    ui.set({ selectedTask: task.id });
  };
  const zoomAt = useCallback((requested: number, anchor?: { x: number; y: number }) => {
    const element = canvas.current;
    if (!element) return;
    const old = zoomRef.current;
    // A fitted overview can be below the usual minimum; retain it without jumps.
    const next = Math.min(2.5, Math.max(Math.min(.12, old), requested));
    if (next === old) return;
    const x = anchor?.x ?? element.clientWidth / 2;
    const y = anchor?.y ?? element.clientHeight / 2;
    const worldX = (element.scrollLeft + x - element.clientWidth) / old;
    const worldY = (element.scrollTop + y - element.clientHeight) / old;
    flushSync(() => setZoom(next));
    element.scrollLeft = worldX * next + element.clientWidth - x;
    element.scrollTop = worldY * next + element.clientHeight - y;
    saved.current = { left: element.scrollLeft, top: element.scrollTop };
  }, []);
  useEffect(() => {
    const element = canvas.current;
    if (!element || !open) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      zoomAt(zoomRef.current * Math.exp(-delta * .0014), {
        x: event.clientX - rect.left - element.clientLeft,
        y: event.clientY - rect.top - element.clientTop,
      });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [open, size.width, size.height, zoomAt]);
  useLayoutEffect(() => {
    if (!open || !history.data || !size.width || !size.height || initialFit.current) return;
    initialFit.current = true;
    const value = Math.min(1, (size.width - 30) / layout.width, (size.height - 24) / layout.height);
    setZoom(value);
    saved.current = { left: size.width / 2 + layout.width * value / 2, top: size.height / 2 + layout.height * value / 2 };
    requestAnimationFrame(() => canvas.current?.scrollTo(saved.current.left, saved.current.top));
  }, [open, history.data, size.width, size.height, layout.width, layout.height]);
  const fit = () => {
    const value = Math.min(1, (size.width - 30) / layout.width, (size.height - 24) / layout.height);
    setZoom(value);
    saved.current = { left: size.width / 2 + layout.width * value / 2, top: size.height / 2 + layout.height * value / 2 };
    requestAnimationFrame(() => canvas.current?.scrollTo(saved.current.left, saved.current.top));
  };

  return <Sheet open={open} onOpenChange={tree => ui.set({ tree })} title="任务演进" wide className="evolution-sheet"
    onCloseAutoFocus={event => { if (useUI.getState().selectedTask) event.preventDefault(); }}
    onOpenAutoFocus={event => {
      if (!restoreTask.current) return;
      event.preventDefault();
      const id = restoreTask.current;
      requestAnimationFrame(() => {
        document.querySelector<HTMLButtonElement>(`.evolution-sheet button[data-task-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
        restoreTask.current = null;
      });
    }}>
    <div className="evolution-heading">
      <span className="evolution-heading-icon"><GitBranch size={20} /></span>
      <div><h2>任务演进</h2></div>
    </div>
    <div className="evolution-content">
      {!data.tasks.length ? <div className="evolution-empty">在 Main 中确认第一个任务后，就能在这里查看任务的来路与成果。</div> : <>
        {history.isPending && <p className="evolution-notice" role="status">正在读取演进记录…</p>}
        {history.isError && <p className="evolution-notice" role="alert">演进记录暂时无法读取，仍可查看任务详情。重新打开后会再次读取。</p>}
        {!!layout.updates.length && <div className="evolution-stage">
          <div className="evolution-canvas" ref={setCanvas} tabIndex={0} aria-label="任务演进画布"
            onScroll={rememberPosition}
            onPointerDown={event => {
              if ((event.target as HTMLElement).closest("button") || event.pointerType === "touch") return;
              const element = event.currentTarget;
              drag.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
              element.setPointerCapture(event.pointerId);
              element.classList.add("dragging");
            }}
            onPointerMove={event => {
              if (!drag.current) return;
              event.currentTarget.scrollLeft = drag.current.left - event.clientX + drag.current.x;
              event.currentTarget.scrollTop = drag.current.top - event.clientY + drag.current.y;
            }}
            onPointerUp={event => { drag.current = null; event.currentTarget.classList.remove("dragging"); }}
            onPointerCancel={event => { drag.current = null; event.currentTarget.classList.remove("dragging"); }}>
            <div className="evolution-space" style={{ width: size.width * 2 + layout.width * zoom, height: size.height * 2 + layout.height * zoom }}>
              <div className="evolution-world" style={{ width: layout.width, height: layout.height, left: size.width, top: size.height, transform: `scale(${zoom})` }}>
                <svg className="evolution-lines" width={layout.width} height={layout.height} aria-hidden="true">
                  {layout.edges.map(edge => <path key={`${edge.from}:${edge.to}`} data-from={edge.from} data-to={edge.to} d={edge.path} stroke={edge.color} />)}
                  {layout.cards.map(card => <g key={card.task.id} stroke={evolutionColor(card.task)}>
                    {!!card.history.updateIds.length && <path className="evolution-card-stem" d={`M${card.anchorX} ${card.y + 72}V${card.laneY}`} />}
                    {!card.history.updateIds.length && <path strokeDasharray="5 5" d={`M${layout.updates.find(node => node.id === card.history.baseId)!.x} ${layout.projectY}C${card.anchorX} ${layout.projectY} ${card.anchorX} ${card.y - 55} ${card.anchorX} ${card.y}`} />}
                  </g>)}
                </svg>
                {timeMarkers.map(node => <span className="evolution-time" key={node.id}
                  data-time-id={node.id} style={{ left: node.x, top: node.y }}>
                  <i aria-hidden="true" /><time dateTime={node.createdAt}>{updateTime(node.createdAt)}</time>
                </span>)}
                {layout.cards.map(card => <EvolutionCard key={card.task.id} task={card.task} history={card.history} open={openTask} style={{ position: "absolute", left: card.x, top: card.y }} />)}
              </div>
            </div>
          </div>
          <div className="evolution-zoom" role="group" aria-label="画布缩放">
            <Button aria-label="缩小演进图" onClick={() => zoomAt(zoomRef.current / 1.2)}><Minus size={14} /></Button>
            <output aria-label="演进图缩放">{Math.round(zoom * 100)}%</output>
            <Button aria-label="放大演进图" onClick={() => zoomAt(zoomRef.current * 1.2)}><Plus size={14} /></Button>
            <Button aria-label="适应画布" title="适应画布" onClick={fit}><Maximize2 size={14} /></Button>
          </div>
        </div>}
        {!!layout.unlinked.length && <div className={`evolution-unlinked${!layout.updates.length ? " only" : ""}`}>
          <p>尚未接入演进记录</p><div className="evolution-task-list">{layout.unlinked.map(task => <EvolutionCard key={task.id} task={task} history={records.get(task.id)} open={openTask} />)}</div>
        </div>}
      </>}
    </div>
  </Sheet>;
}
