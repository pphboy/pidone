import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Maximize2, Minus, Plus } from "lucide-react";
import type { EvolutionTask, Snapshot, Task } from "../../shared/contracts";
import { useEvolution } from "../api";
import { EVOLUTION_CARD_HEIGHT, EVOLUTION_CARD_WIDTH, evolutionColor, evolutionStatus, layoutEvolution } from "../evolution";
import { useUI } from "../state";
import { Button, Sheet } from "./ui";
import { useI18n, type Locale } from "../i18n";
import { workspaceMessages as m } from "../i18n/workspace.messages";

const updateTime = (value: string, locale: Locale) => new Date(value).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });

function EvolutionCard({ task, history, open, style }: {
  task: Task;
  history?: EvolutionTask;
  open(task: Task): void;
  style?: React.CSSProperties;
}) {
  const { t, locale } = useI18n();
  return <button
    className="tree-task evolution-task"
    data-task-id={task.id}
    data-status={task.status}
    aria-label={`${t(m, "viewTask", { title: task.title })}, ${evolutionStatus(task, locale)}${history?.historyUnavailable ? `, ${t(m, "historyUnavailable")}` : ""}`} title={task.title}
    aria-haspopup="dialog"
    style={{ ...style, "--evolution-color": evolutionColor(task) } as React.CSSProperties}
    onClick={() => open(task)}
  >
    <span className="evolution-task-content">
      <strong>{task.title}</strong>
      <span className="evolution-task-meta">
        {history?.historyUnavailable && <span className="evolution-task-warning">{t(m, "historyUnavailable")}</span>}
        <span className="evolution-task-status">{evolutionStatus(task, locale)}</span>
      </span>
    </span>
  </button>;
}

export function Evolution({ data }: { data: Snapshot }) {
  const { t, locale } = useI18n();
  const ui = useUI(), history = useEvolution(ui.tree);
  const canvas = useRef<HTMLDivElement | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const [canvasElement, setCanvasElement] = useState<HTMLDivElement | null>(null);
  const saved = useRef({ left: 0, top: 0 });
  const restoreTask = useRef<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const zoomRef = useRef(1);
  const initialFit = useRef(false);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const layout = useMemo(() => layoutEvolution(data.tasks, history.data ?? { projectTipId: null, updates: [], tasks: [] }), [data.tasks, history.data, history.isError]);
  const records = new Map(history.data?.tasks.map(row => [row.taskId, row]));
  // Keep labels near the main line, but omit ones that would collide with
  // another label. Offset left of the point to clear departing branches.
  const timeMarkers = layout.updates.filter(node => node.project && (
    node.id === history.data?.projectTipId || history.data?.tasks.some(row => row.baseId === node.id || row.integrationId === node.id)
  )).sort((a, b) => a.x - b.x).filter((node, index, nodes) => !index || node.x - nodes[index - 1]!.x >= 48);
  const projectNodes = layout.updates.filter(node => node.project);
  const open = ui.tree && !ui.selectedTask;
  zoomRef.current = zoom;
  const rememberPosition = () => {
    if (canvas.current) saved.current = { left: canvas.current.scrollLeft, top: canvas.current.scrollTop };
  };
  const setCanvas = useCallback((element: HTMLDivElement | null) => {
    if (canvas.current) saved.current = { left: canvas.current.scrollLeft, top: canvas.current.scrollTop };
    observer.current?.disconnect();
    canvas.current = element;
    setCanvasElement(element);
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
    const element = canvasElement;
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
  }, [open, canvasElement, zoomAt]);
  useLayoutEffect(() => {
    if (!open || !history.data || !size.width || !size.height || initialFit.current) return;
    initialFit.current = true;
    // On wider canvases show as much as possible without shrinking labels too far.
    // Narrow screens retain a readable starting point; full fit remains available.
    const fitted = Math.min(1, (size.width - 30) / layout.width, (size.height - 24) / layout.height);
    const value = size.width > 600 ? Math.max(.82, fitted) : 1;
    setZoom(value);
    saved.current = {
      left: layout.width * value <= size.width - 30 ? size.width / 2 + layout.width * value / 2 : size.width,
      top: layout.height * value <= size.height - 24 ? size.height / 2 + layout.height * value / 2 : size.height - 12,
    };
    requestAnimationFrame(() => canvas.current?.scrollTo(saved.current.left, saved.current.top));
  }, [open, history.data, size.width, size.height, layout.width, layout.height]);
  const fit = () => {
    const value = Math.min(1, (size.width - 30) / layout.width, (size.height - 24) / layout.height);
    setZoom(value);
    saved.current = { left: size.width / 2 + layout.width * value / 2, top: size.height / 2 + layout.height * value / 2 };
    requestAnimationFrame(() => canvas.current?.scrollTo(saved.current.left, saved.current.top));
  };

  return <Sheet open={open} onOpenChange={tree => ui.set({ tree })} title={t(m, "evolution")} wide headerClassName="evolution-heading" className={`evolution-sheet${layout.cards.length <= 1 && layout.height <= 280 && layout.unlinked.length <= 2 ? " evolution-sheet-compact" : ""}`}
    onCloseAutoFocus={event => {
      event.preventDefault();
      // The toolbar owns this dialog even when task details temporarily replace it.
      if (!useUI.getState().tree) {
        document.querySelector<HTMLButtonElement>(".task-evolution")?.focus({ preventScroll: true });
      }
    }}
    onOpenAutoFocus={event => {
      if (!restoreTask.current) return;
      event.preventDefault();
      const id = restoreTask.current;
      requestAnimationFrame(() => {
        document.querySelector<HTMLButtonElement>(`.evolution-sheet button[data-task-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
        restoreTask.current = null;
      });
    }}>
    <div className="evolution-content">
      {!data.tasks.length ? <div className="evolution-empty">{t(m, "evolutionEmpty")}</div> : history.isPending && !history.data ?
        <div className="evolution-loading" role="status"><span className="evolution-loading-indicator" aria-hidden="true" />{t(m, "evolutionLoading")}</div> : <>
        {history.isError && <p className="evolution-notice" role="alert">{t(m, "evolutionError")}</p>}
        {!!layout.updates.length && <div className="evolution-stage">
          {layout.updates.some(node => node.project) && <span className="evolution-project-caption">{t(m, "projectResults")}</span>}
          <div className="evolution-canvas" ref={setCanvas} tabIndex={0} aria-label={t(m, "evolutionCanvas")}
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
                  {projectNodes.length === 1 && <path className="evolution-project-line evolution-project-anchor" d={`M${projectNodes[0]!.x - 28} ${layout.projectY}h56`} stroke="#344255" />}
                  {layout.edges.map(edge => <path key={`${edge.from}:${edge.to}`} data-from={edge.from} data-to={edge.to} className={layout.updates.find(node => node.id === edge.from)?.project && layout.updates.find(node => node.id === edge.to)?.project ? "evolution-project-line" : undefined} d={edge.path} stroke={edge.color} />)}
                  {layout.cards.map(card => {
                    const first = layout.updates.find(node => card.history.updateIds.includes(node.id) && node.parentIds.includes(card.history.baseId!) && node.x >= card.x + 20);
                    return first && <path key={`stem:${card.task.id}`} d={`M${card.x + 20} ${card.laneY}V${card.y < card.laneY ? card.y + EVOLUTION_CARD_HEIGHT : card.y}`} stroke={evolutionColor(card.task)} />;
                  })}
                </svg>
                {timeMarkers.map(node => <span className="evolution-time" key={node.id}
                  data-time-id={node.id} style={{ left: node.x - 24, top: layout.projectY + 10 }}>
                  <i aria-hidden="true" /><time dateTime={node.createdAt}>{updateTime(node.createdAt, locale)}</time>
                </span>)}
                {layout.cards.map(card => <EvolutionCard key={card.task.id} task={card.task} history={card.history} open={openTask} style={{ position: "absolute", left: card.x, top: card.y, width: EVOLUTION_CARD_WIDTH, height: EVOLUTION_CARD_HEIGHT }} />)}
              </div>
            </div>
          </div>
          <div className="evolution-zoom" role="group" aria-label={t(m, "canvasZoom")}>
            <Button aria-label={t(m, "zoomOut")} onClick={() => zoomAt(zoomRef.current / 1.2)}><Minus size={14} /></Button>
            <output aria-label={t(m, "zoomLevel")}>{Math.round(zoom * 100)}%</output>
            <Button aria-label={t(m, "zoomIn")} onClick={() => zoomAt(zoomRef.current * 1.2)}><Plus size={14} /></Button>
            <Button aria-label={t(m, "fit")} title={t(m, "fit")} onClick={fit}><Maximize2 size={14} /></Button>
          </div>
        </div>}
        {!!layout.unlinked.length && <div className={`evolution-unlinked${!layout.updates.length ? " only" : ""}`}>
          <p>{t(m, "unlinked")}</p><div className="evolution-task-list">{layout.unlinked.map(task => <EvolutionCard key={task.id} task={task} history={records.get(task.id)} open={openTask} />)}</div>
        </div>}
      </>}
    </div>
  </Sheet>;
}
