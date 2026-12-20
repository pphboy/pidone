import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LocateFixed, Maximize2, Minus, Plus } from "lucide-react";
import type { EvolutionTask, Snapshot, Task } from "../../shared/contracts";
import { useEvolution } from "../api";
import { EVOLUTION_CARD_WIDTH, evolutionColor, evolutionStatus, initialEvolutionFrame, layoutEvolution, type EvolutionConnector } from "../evolution";
import { useEvolutionActivity, useEvolutionActivitySession } from "../evolution-activity";
import { useUI } from "../state";
import { Avatar, Button } from "./ui";
import { TaskElapsed } from "./task-elapsed";
import { useI18n, type Locale } from "../i18n";
import { workspaceMessages as m } from "../i18n/workspace.messages";

const updateTime = (value: string, locale: Locale) => new Date(value).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });

// A stable identifier keeps the travelling glow out of step between parallel
// tasks, and unchanged between background refreshes or Worker output. The
// Mix the identifier rather than the list position: inserting or removing a
// different connector must not change an already running animation's phase.
const workLightDelay = (id: string) => {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  hash ^= hash >>> 16;
  return -((hash >>> 0) % 5600);
};
// Measure the rendered SVG geometry, including curved and routed cables.
function WorkLight({ connector }: { connector: EvolutionConnector }) {
  const ref = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    const path = ref.current;
    if (!path) return;
    const length = path.getTotalLength();
    const dash = Math.max(1, Math.min(30, 900 / Math.max(1, length)));
    path.style.setProperty("--light-dash", `${dash} ${100 - dash}`);
    path.style.setProperty("--light-duration", `${Math.max(1, length / 22)}s`);
  }, [connector.path]);
  return <path ref={ref} className="evolution-work-light" data-task-id={connector.taskId} d={connector.path} pathLength={100}
    style={{ "--light-delay": `${workLightDelay(connector.taskId)}ms` } as React.CSSProperties} />;
}

/** Page visibility is a stop signal for the running glow, not a replay trigger. */
function usePageVisible() {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
}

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
  const active = task.status === "running" && task.implementationStarted === true;
  const activity = live && (!baseline || live.seq >= baseline.seq) ? live : baseline;
  const face = useRef<HTMLSpanElement>(null);
  const lastPulse = useRef(live?.pulse ?? 0);
  useEffect(() => {
    if (!live || activity !== live || live.pulse === lastPulse.current) return;
    lastPulse.current = live.pulse;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    if (!active || !connected || !face.current || motion.matches) return;
    const animation = face.current.animate([{ transform: "scale(1)" }, { transform: "translateY(-2px) scale(1.2)", offset: .4 }, { transform: "scale(1)" }], { duration: 260, easing: "ease-out" });
    const stopForReducedMotion = (event: MediaQueryListEvent) => { if (event.matches) animation.cancel(); };
    motion.addEventListener("change", stopForReducedMotion);
    return () => { motion.removeEventListener("change", stopForReducedMotion); animation.cancel(); };
  }, [activity, live, active, connected]);
  return <button
    className="tree-task evolution-task"
    data-active={active}
    data-has-output={!!activity}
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
        {history?.historyUnavailable && <span className="evolution-task-warning" title={t(m, "historyUnavailable")} aria-hidden="true">!</span>}
        <span className="evolution-task-status">{active && <i aria-hidden="true" />}{evolutionStatus(task, locale)}</span>
        <TaskElapsed taskId={task.id} elapsed={task.elapsed} />
      </span>
      {(active || activity) && <span className="evolution-task-log">{activity && <><span className="active-worker-face evolution-worker-face" ref={face} aria-hidden="true"><Avatar seed={activity.workerId} small /></span><span className="evolution-task-log-text">{activity.text}</span></>}</span>}
    </span>
  </button>;
}, (a, b) => a.task === b.task && a.history === b.history && a.open === b.open && a.connected === b.connected &&
  a.style?.left === b.style?.left && a.style?.top === b.style?.top && a.style?.width === b.style?.width && a.style?.height === b.style?.height && a.style?.position === b.style?.position);

export function Evolution({ data, active }: { data: Snapshot; active: boolean }) {
  const { t, locale } = useI18n();
  const selectedTask = useUI(state => state.selectedTask);
  const setUI = useUI(state => state.set);
  const history = useEvolution(active);
  const canvas = useRef<HTMLDivElement | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const [canvasElement, setCanvasElement] = useState<HTMLDivElement | null>(null);
  const saved = useRef({ left: 0, top: 0 });
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const previousSize = useRef({ width: 0, height: 0 });
  const zoomRef = useRef(1);
  // Entry, reopen and the explicit reset all issue one frame request; only a
  // request frames the canvas, so background refreshes and layout changes
  // during the same visit never take the view away from the user.
  const wasActive = useRef(active);
  const frameRequest = useRef(0);
  const appliedFrame = useRef(-1);
  const pendingFrame = useRef<{ left: number; top: number } | null>(null);
  const [requestVersion, setRequestVersion] = useState(0);
  const [frameCommit, setFrameCommit] = useState(0);
  const [framed, setFramed] = useState(false);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const layout = useMemo(() => layoutEvolution(data.tasks, history.data ?? { projectTipId: null, updates: [], tasks: [] }), [data.tasks, history.data, history.isError]);
  // Keep labels near the main line, but omit ones that would collide with
  // another label. Offset left of the point to clear departing branches.
  const timeMarkers = layout.updates.filter(node => node.project && (
    node.id === history.data?.projectTipId || history.data?.tasks.some(row => row.baseId === node.id || row.integrationId === node.id)
  )).sort((a, b) => a.x - b.x).filter((node, index, nodes) => !index || node.x - nodes[index - 1]!.x >= 48);
  const projectNodes = layout.updates.filter(node => node.project);
  const projectIds = new Set(projectNodes.map(node => node.id));
  const executionLink = layout.connectors.some(connector => connector.kind === "execution");
  const open = active && !selectedTask;
  const pageVisible = usePageVisible();
  // A hidden tab is not a place to consume live Worker output or to start
  // evolution-only animation. Closing the session here means the next visible
  // frame renders the last static baseline instead of replaying what arrived
  // while hidden.
  const connected = useEvolutionActivitySession(open && pageVisible);
  const motion = connected && pageVisible;
  const entering = active && !wasActive.current;
  const ready = !!history.data || history.isError;
  const relationBaseline = useRef<{ edges: Set<string>; cards: Set<string>; integrations: Set<string> } | null>(null);
  const [growing, setGrowing] = useState<Set<string>>(() => new Set());
  useLayoutEffect(() => {
    if (!open || !connected || !pageVisible || !history.data || history.isError) {
      relationBaseline.current = null;
      setGrowing(previous => previous.size ? new Set() : previous);
      return;
    }
    const previous = relationBaseline.current;
    // Retain observed relations across history-window compression: a returning
    // edge or card is not a new version event.
    const edges = new Set(previous?.edges);
    const cards = new Set(previous?.cards);
    const integrations = new Set(previous?.integrations);
    const newEdges = new Set<string>();
    for (const card of layout.cards) {
      const first = !cards.has(card.task.id);
      cards.add(card.task.id);
      const integrationId = card.history.integrationId;
      const integrationKey = `${card.task.id}:${integrationId}`;
      const integrationEdges = integrationId ? layout.edges.filter(edge => edge.to === integrationId && card.history.updateIds.includes(edge.from)) : [];
      const newIntegration = integrationEdges.length > 0 && !integrations.has(integrationKey);
      if (integrationEdges.length) integrations.add(integrationKey);
      for (const edge of layout.edges) {
        const key = `${edge.from}:${edge.to}`;
        if (!previous?.edges.has(key) && ((first && card.history.updateIds.includes(edge.to)) || (newIntegration && integrationEdges.includes(edge)))) newEdges.add(key);
      }
    }
    for (const edge of layout.edges) edges.add(`${edge.from}:${edge.to}`);
    relationBaseline.current = { edges, cards, integrations };
    if (!previous || matchMedia("(prefers-reduced-motion: reduce)").matches || !newEdges.size) return;
    setGrowing(newEdges);
  }, [open, connected, pageVisible, history.data, history.isError, layout]);
  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const stop = (event: MediaQueryListEvent) => { if (event.matches) setGrowing(new Set()); };
    motion.addEventListener("change", stop);
    return () => motion.removeEventListener("change", stop);
  }, []);
  useEffect(() => {
    if (!growing.size) return;
    const timer = setTimeout(() => setGrowing(new Set()), 700);
    return () => clearTimeout(timer);
  }, [growing]);
  zoomRef.current = zoom;
  const rememberPosition = () => {
    if (canvas.current && canvas.current.clientWidth && canvas.current.clientHeight) saved.current = { left: canvas.current.scrollLeft, top: canvas.current.scrollTop };
  };
  const setCanvas = useCallback((element: HTMLDivElement | null) => {
    if (canvas.current) saved.current = { left: canvas.current.scrollLeft, top: canvas.current.scrollTop };
    observer.current?.disconnect();
    canvas.current = element;
    setCanvasElement(element);
    if (!element) return;
    const measure = () => {
      if (element.clientWidth && element.clientHeight) setSize({ width: element.clientWidth, height: element.clientHeight });
    };
    measure();
    observer.current = new ResizeObserver(measure);
    observer.current.observe(element);
  }, []);
  // Entering the work view (including a cached reopen) schedules exactly one
  // local frame; opening and closing shared Task details does not.
  useLayoutEffect(() => {
    if (wasActive.current === active) return;
    wasActive.current = active;
    if (!active) return;
    frameRequest.current += 1;
    setFramed(false);
    setRequestVersion(value => value + 1);
  }, [active]);
  // A split-width change keeps the same world anchor instead of reframing the
  // end. This runs before the scroll commit below, so a pending frame wins.
  useLayoutEffect(() => {
    const previous = previousSize.current;
    previousSize.current = size;
    const element = canvas.current;
    if (!element || !framed || !previous.width || !previous.height || pendingFrame.current) return;
    if (size.width === previous.width && size.height === previous.height) return;
    element.scrollTo(saved.current.left + (size.width - previous.width) / 2, saved.current.top + (size.height - previous.height) / 2);
    saved.current = { left: element.scrollLeft, top: element.scrollTop };
  }, [size.width, size.height, framed]);
  // The frame request commits zoom and content size first; apply the matching
  // scroll in the following pre-paint layout pass.
  useLayoutEffect(() => {
    const element = canvas.current, pending = pendingFrame.current;
    if (!element || !pending) return;
    pendingFrame.current = null;
    element.scrollLeft = pending.left;
    element.scrollTop = pending.top;
    saved.current = { left: element.scrollLeft, top: element.scrollTop };
    setFramed(true);
  }, [frameCommit]);
  useLayoutEffect(() => {
    if (!active || !ready || !canvas.current) return;
    if (appliedFrame.current >= frameRequest.current) return;
    const element = canvas.current;
    // Entry can switch to the split width in the same commit as activation,
    // before ResizeObserver reports the new pane. Measure the laid-out canvas
    // here so the frame cannot use the hidden pane's old full-width size.
    if (!element.clientWidth || !element.clientHeight) return;
    const measured = { width: element.clientWidth, height: element.clientHeight };
    const frame = initialEvolutionFrame(layout, measured);
    appliedFrame.current = frameRequest.current;
    pendingFrame.current = {
      left: measured.width + frame.x * frame.zoom - measured.width / 2,
      top: measured.height + frame.y * frame.zoom - measured.height / 2,
    };
    if (measured.width !== size.width || measured.height !== size.height) setSize(measured);
    setZoom(frame.zoom);
    setFrameCommit(value => value + 1);
  }, [active, ready, size.width, size.height, layout, requestVersion]);
  const returnToLatest = useCallback(() => {
    frameRequest.current += 1;
    setFramed(false);
    setRequestVersion(value => value + 1);
  }, []);
  const openTask = useCallback((task: Task) => {
    if (canvas.current) saved.current = { left: canvas.current.scrollLeft, top: canvas.current.scrollTop };
    setUI({ selectedTask: task.id });
  }, [setUI]);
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
  const fit = () => {
    const element = canvas.current;
    const value = Math.min(1, (size.width - 30) / layout.width, (size.height - 24) / layout.height);
    pendingFrame.current = null;
    flushSync(() => setZoom(value));
    element?.scrollTo(size.width / 2 + layout.width * value / 2, size.height / 2 + layout.height * value / 2);
    if (element) saved.current = { left: element.scrollLeft, top: element.scrollTop };
    setFramed(true);
  };

  return <main className="workspace-evolution" hidden={!active} aria-label={t(m, "evolution")}>
    <div className="evolution-content" data-motion={motion ? "on" : "off"}>
      {!data.tasks.length ? <div className="evolution-empty">{t(m, "evolutionEmpty")}</div> : history.isPending && !history.data ?
        <div className="evolution-loading" role="status"><span className="evolution-loading-indicator" aria-hidden="true" />{t(m, "evolutionLoading")}</div> : <>
        {history.isError && <p className="evolution-notice" role="alert">{t(m, "evolutionError")}</p>}
        <div className="evolution-stage">
          <div className="evolution-stage-notes">
            {projectNodes.length > 0 && <span className="evolution-project-caption">{t(m, "projectResults")}</span>}
            {executionLink && <span className="evolution-work-key" title={t(m, "executionLinkHint")} style={{ pointerEvents: "auto", cursor: "help" }}><i aria-hidden="true" />{t(m, "executionLink")}</span>}
          </div>
          {executionLink && <span id="evolution-execution-hint" className="sr-only">{t(m, "executionLinkHint")}</span>}
          <div className="evolution-canvas" ref={setCanvas} tabIndex={0} aria-label={t(m, "evolutionCanvas")}
            aria-describedby={executionLink ? "evolution-execution-hint" : undefined}
            style={framed && !entering ? undefined : { visibility: "hidden" }}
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
                  {layout.edges.map(edge => <path key={`${edge.from}:${edge.to}`} data-from={edge.from} data-to={edge.to} data-growing={growing.has(`${edge.from}:${edge.to}`) || undefined} pathLength={1} className={projectIds.has(edge.from) && projectIds.has(edge.to) ? "evolution-project-line" : undefined} d={edge.path} stroke={edge.color} />)}
                  {layout.connectors.map(connector => <path key={`work:${connector.taskId}`} className="evolution-work-path" data-task-id={connector.taskId} data-link={connector.kind} d={connector.path} />)}
                  {layout.connectors.map(connector => <WorkLight key={`light:${connector.taskId}`} connector={connector} />)}
                </svg>
                {timeMarkers.map(node => <span className="evolution-time" key={node.id}
                  data-time-id={node.id} style={{ left: node.x - 24, top: layout.projectY + 10 }}>
                  <i aria-hidden="true" /><time dateTime={node.createdAt}>{updateTime(node.createdAt, locale)}</time>
                </span>)}
                {[...layout.cards, ...layout.standalone].map(card => <EvolutionCard key={card.task.id} task={card.task} history={card.history} open={openTask} connected={motion} style={{ position: "absolute", left: card.x, top: card.y, width: EVOLUTION_CARD_WIDTH, height: card.height }} />)}
                <svg className="evolution-work-overlay" width={layout.width} height={layout.height} aria-hidden="true">
                  {layout.connectors.map(connector => <circle key={`port:${connector.taskId}`} className="evolution-work-port" data-task-id={connector.taskId} cx={connector.endX} cy={connector.endY} r={3.5} />)}
                </svg>
              </div>
            </div>
          </div>
          <Button className="evolution-latest" variant="outline" size="small" aria-label={t(m, "backToLatest")} title={t(m, "backToLatest")} onClick={returnToLatest}><LocateFixed size={14} aria-hidden="true" />{t(m, "backToLatest")}</Button>
          <div className="evolution-zoom" role="group" aria-label={t(m, "canvasZoom")}>
            <Button aria-label={t(m, "zoomOut")} onClick={() => zoomAt(zoomRef.current / 1.2)}><Minus size={14} /></Button>
            <output aria-label={t(m, "zoomLevel")}>{Math.round(zoom * 100)}%</output>
            <Button aria-label={t(m, "zoomIn")} onClick={() => zoomAt(zoomRef.current * 1.2)}><Plus size={14} /></Button>
            <Button aria-label={t(m, "fit")} title={t(m, "fit")} onClick={fit}><Maximize2 size={14} /></Button>
          </div>
        </div>
      </>}
    </div>
  </main>;
}
