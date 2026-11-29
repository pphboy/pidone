import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Maximize, Maximize2, Minimize, Minus, Plus, Square, Copy } from "lucide-react";
import type { EvolutionTask, Snapshot, Task } from "../../shared/contracts";
import { useEvolution } from "../api";
import { EVOLUTION_CARD_HEIGHT, EVOLUTION_CARD_WIDTH, evolutionColor, evolutionStatus, layoutEvolution } from "../evolution";
import { useEvolutionActivity, useEvolutionActivitySession } from "../evolution-activity";
import { useUI } from "../state";
import { Avatar, Button, Sheet } from "./ui";
import { useI18n, type Locale } from "../i18n";
import { workspaceMessages as m } from "../i18n/workspace.messages";

const updateTime = (value: string, locale: Locale) => new Date(value).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });

const EvolutionCard = React.memo(function EvolutionCard({ task, history, open, style, connected }: {
  task: Task;
  connected: boolean;
  history?: EvolutionTask;
  open(task: Task): void;
  style?: React.CSSProperties;
}) {
  const { t, locale } = useI18n();
  const live = useEvolutionActivity(task.id);
  const baseline = history?.latestWorkerOutput;
  const activity = live && (!baseline || live.seq >= baseline.seq) ? live : baseline;
  const face = useRef<HTMLSpanElement>(null);
  const lastPulse = useRef(live?.pulse ?? 0);
  const active = task.status === "running" && task.implementationStarted === true;
  useEffect(() => {
    if (!live || activity !== live || live.pulse === lastPulse.current) return;
    lastPulse.current = live.pulse;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    if (!connected || !active || !face.current || motion.matches) return;
    const animation = face.current.animate([{ transform: "scale(1)" }, { transform: "translateY(-2px) scale(1.2)", offset: .4 }, { transform: "scale(1)" }], { duration: 260, easing: "ease-out" });
    const stopForReducedMotion = (event: MediaQueryListEvent) => { if (event.matches) animation.cancel(); };
    motion.addEventListener("change", stopForReducedMotion);
    return () => { motion.removeEventListener("change", stopForReducedMotion); animation.cancel(); };
  }, [activity, live, connected, active]);
  return <button
    className="tree-task evolution-task"
    data-active={active}
    data-task-id={task.id}
    data-status={task.status}
    aria-label={`${t(m, "viewTask", { title: task.title })}, ${evolutionStatus(task, locale)}${history?.historyUnavailable ? `, ${t(m, "historyUnavailable")}` : ""}`} title={task.title}
    aria-haspopup="dialog"
    style={{ ...style, "--evolution-color": evolutionColor(task) } as React.CSSProperties}
    onClick={() => open(task)}
  >
    <span className="evolution-task-content">
      <span className="evolution-task-heading">
        <strong>{task.title}</strong>
        <span className="evolution-task-status">{active && <i aria-hidden="true" />}{evolutionStatus(task, locale)}</span>
      </span>
      {history?.historyUnavailable && <span className="evolution-task-warning">{t(m, "historyUnavailable")}</span>}
      <span className="evolution-task-log">{activity ? <><span className="active-worker-face evolution-worker-face" ref={face} aria-hidden="true"><Avatar seed={activity.workerId} small /></span><span className="evolution-task-log-text">{activity.text}</span></> : <span className="evolution-task-log-placeholder">{t(m, "evolutionNoOutput")}</span>}</span>
    </span>
  </button>;
}, (a, b) => a.task === b.task && a.history === b.history && a.open === b.open && a.connected === b.connected &&
  a.style?.left === b.style?.left && a.style?.top === b.style?.top && a.style?.width === b.style?.width && a.style?.height === b.style?.height && a.style?.position === b.style?.position);

export function Evolution({ data }: { data: Snapshot }) {
  const { t, locale } = useI18n();
  const ui = useUI(), history = useEvolution(ui.tree);
  const canvas = useRef<HTMLDivElement | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const [canvasElement, setCanvasElement] = useState<HTMLDivElement | null>(null);
  const saved = useRef({ left: 0, top: 0 });
  const restoreTask = useRef<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const pendingPosition = useRef<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const zoomRef = useRef(1);
  const initialFit = useRef(false);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const layout = useMemo(() => layoutEvolution(data.tasks, history.data ?? { projectTipId: null, updates: [], tasks: [] }), [data.tasks, history.data, history.isError]);
  const records = new Map(history.data?.tasks.map(row => [row.taskId, row]));
  // Keep an executing unlinked task in the visible first row of the separate
  // list, without inventing a branch or moving it onto the graph.
  const unlinked = [...layout.unlinked].sort((a, b) =>
    Number(b.status === "running" && b.implementationStarted) - Number(a.status === "running" && a.implementationStarted));
  // Keep labels near the main line, but omit ones that would collide with
  // another label. Offset left of the point to clear departing branches.
  const timeMarkers = layout.updates.filter(node => node.project && (
    node.id === history.data?.projectTipId || history.data?.tasks.some(row => row.baseId === node.id || row.integrationId === node.id)
  )).sort((a, b) => a.x - b.x).filter((node, index, nodes) => !index || node.x - nodes[index - 1]!.x >= 48);
  const projectNodes = layout.updates.filter(node => node.project);
  const open = ui.tree && !ui.selectedTask;
  const connected = useEvolutionActivitySession(open);
  zoomRef.current = zoom;
  const changeMode = (change: () => void) => {
    const element = canvas.current;
    if (element) pendingPosition.current = { x: element.scrollLeft - element.clientWidth, y: element.scrollTop - element.clientHeight };
    change();
  };
  useLayoutEffect(() => {
    const element = canvas.current, position = pendingPosition.current;
    if (!element || !position || element.clientWidth !== size.width || element.clientHeight !== size.height) return;
    element.scrollTo(position.x + size.width, position.y + size.height);
    saved.current = { left: element.scrollLeft, top: element.scrollTop };
    pendingPosition.current = null;
  }, [size.width, size.height, expanded, fullscreen]);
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
  const openTask = useCallback((task: Task) => {
    if (canvas.current) saved.current = { left: canvas.current.scrollLeft, top: canvas.current.scrollTop };
    restoreTask.current = task.id;
    ui.set({ selectedTask: task.id });
  }, [ui.set]);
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
    // Prefer an executing task; otherwise enter at the newest real task.
    // Apply only on first load, never on background history refresh.
    const recent = [...layout.cards].sort((a, b) => b.task.updatedAt.localeCompare(a.task.updatedAt));
    const target = recent.find(card => card.task.status === "running" && card.task.implementationStarted) ?? recent.find(card => card.history.updateIds.length > 0) ?? recent[0];
    const fitted = Math.min(1, (size.width - 30) / layout.width, (size.height - 24) / layout.height);
    const value = size.width > 600 ? Math.max(.82, fitted) : 1;
    setZoom(value);
    const centerX = target ? target.x + EVOLUTION_CARD_WIDTH / 2 : layout.width;
    // Include the main line when it fits alongside the selected card.
    const centerY = target ? (size.width > 600 && Math.abs(target.laneY - layout.projectY) * value < size.height - EVOLUTION_CARD_HEIGHT * value - 32
      ? (target.y + EVOLUTION_CARD_HEIGHT / 2 + layout.projectY) / 2 : target.y + EVOLUTION_CARD_HEIGHT / 2) : layout.projectY;
    saved.current = {
      left: size.width + centerX * value - size.width / 2,
      top: size.height + centerY * value - size.height / 2,
    };
    requestAnimationFrame(() => canvas.current?.scrollTo(saved.current.left, saved.current.top));
  }, [open, history.data, size.width, size.height, layout.width, layout.height]);
  const fit = () => {
    const value = Math.min(1, (size.width - 30) / layout.width, (size.height - 24) / layout.height);
    setZoom(value);
    saved.current = { left: size.width / 2 + layout.width * value / 2, top: size.height / 2 + layout.height * value / 2 };
    requestAnimationFrame(() => canvas.current?.scrollTo(saved.current.left, saved.current.top));
  };

  return <Sheet open={open} onOpenChange={tree => { if (!tree) { setExpanded(false); setFullscreen(false); pendingPosition.current = null; } ui.set({ tree }); }} title={t(m, "evolution")} wide headerClassName="evolution-heading" className={`evolution-sheet${layout.cards.length <= 1 && layout.height <= 280 && layout.unlinked.length <= 2 ? " evolution-sheet-compact" : ""}${fullscreen ? " evolution-sheet-fullscreen" : expanded ? " evolution-sheet-expanded" : ""}`}
    headerActionsBeforeClose headerActions={<>
      {!fullscreen && <Button className="evolution-window-action" aria-label={t(m, expanded ? "restoreWindow" : "expandWindow")} title={t(m, expanded ? "restoreWindow" : "expandWindow")} onClick={() => changeMode(() => setExpanded(!expanded))}>{expanded ? <Copy size={15} aria-hidden="true" /> : <Square size={15} aria-hidden="true" />}</Button>}
      <Button className="evolution-window-action" aria-label={t(m, fullscreen ? "exitFullscreen" : "enterFullscreen")} title={t(m, fullscreen ? "exitFullscreen" : "enterFullscreen")} onClick={() => changeMode(() => setFullscreen(!fullscreen))}>{fullscreen ? <Minimize size={15} aria-hidden="true" /> : <Maximize size={15} aria-hidden="true" />}</Button>
    </>}
    onEscapeKeyDown={event => {
      if (fullscreen) { event.preventDefault(); changeMode(() => setFullscreen(false)); }
      else if (expanded) { event.preventDefault(); changeMode(() => setExpanded(false)); }
    }}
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
    <div className="evolution-content" data-motion={open && connected ? "on" : "off"}>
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
                  {projectNodes.length === 1 && <path className="evolution-project-line evolution-project-anchor" d={`M${projectNodes[0]!.x - 28} ${layout.projectY}h56`} stroke="var(--aw-secondary)" />}
                  {layout.edges.map(edge => <path key={`${edge.from}:${edge.to}`} data-from={edge.from} data-to={edge.to} className={layout.updates.find(node => node.id === edge.from)?.project && layout.updates.find(node => node.id === edge.to)?.project ? "evolution-project-line" : undefined} d={edge.path} stroke={edge.color} />)}
                </svg>
                {connected && layout.cards.map((card, index) => {
                  if (card.task.status !== "running" || card.task.implementationStarted !== true) return null;
                  const edge = [...layout.edges].reverse().find(item => item.to === card.history.tipId && card.history.updateIds.includes(item.to));
                  const from = layout.updates.find(node => node.id === edge?.from);
                  const to = layout.updates.find(node => node.id === edge?.to);
                  if (!from || !to) return null;
                  // Use only the final straight segment of the real edge. Transforming a
                  // small overlay avoids repainting the full SVG on every animation frame.
                  const turn = Math.min(60, (to.x - from.x) / 2);
                  let startX = from.y === to.y ? from.x : to.project ? to.x : from.x + turn * 2;
                  let startY = to.y;
                  // Short branch edges can consist entirely of a curve. Use a
                  // short chord at its end rather than dropping the flow.
                  if (startX === to.x && from.y !== to.y) {
                    const t = .8, u = 1 - t;
                    const c1x = to.project ? to.x - turn : from.x + turn;
                    const c2x = c1x;
                    const endX = to.project ? to.x : from.x + turn * 2;
                    const beginX = to.project ? to.x - turn * 2 : from.x;
                    startX = u ** 3 * beginX + 3 * u ** 2 * t * c1x + 3 * u * t ** 2 * c2x + t ** 3 * endX;
                    startY = u ** 3 * from.y + 3 * u ** 2 * t * from.y + 3 * u * t ** 2 * to.y + t ** 3 * to.y;
                  }
                  const dx = to.x - startX, dy = to.y - startY;
                  const length = Math.min(36, Math.hypot(dx, dy));
                  if (!length) return null;
                  const angle = Math.atan2(dy, dx);
                  return <span key={`flow:${card.task.id}`} className="evolution-flow" aria-hidden="true" style={{ left: to.x - length * Math.cos(angle), top: to.y - length * Math.sin(angle), width: length, transform: `rotate(${angle}rad)` }}><i style={{ animationDelay: `${-index * 253}ms` }} /></span>;
                })}
                {timeMarkers.map(node => <span className="evolution-time" key={node.id}
                  data-time-id={node.id} style={{ left: node.x - 24, top: layout.projectY + 10 }}>
                  <i aria-hidden="true" /><time dateTime={node.createdAt}>{updateTime(node.createdAt, locale)}</time>
                </span>)}
                {layout.cards.map(card => <EvolutionCard key={card.task.id} task={card.task} history={card.history} open={openTask} connected={connected} style={{ position: "absolute", left: card.x, top: card.y, width: EVOLUTION_CARD_WIDTH, height: EVOLUTION_CARD_HEIGHT }} />)}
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
          <p>{t(m, "unlinked")}</p><div className="evolution-task-list">{unlinked.map(task => <EvolutionCard key={task.id} task={task} history={records.get(task.id)} open={openTask} connected={connected} />)}</div>
        </div>}
      </>}
    </div>
  </Sheet>;
}
