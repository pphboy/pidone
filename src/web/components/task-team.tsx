import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowDownToLine,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  History,
  Filter,
} from "lucide-react";
import { useTaskTeam } from "../task-team-query";
import { MemberDuration, MemberStatus, useTeamRosterHint } from "./team-member";
import { useEvolutionActivitySession } from "../evolution-activity";
import type { Execution, TaskEvent, TaskView } from "../../shared/contracts";
import {
  buildLogRecords,
  logIdentityName,
  logSummary,
  resolveLogIdentity,
  type LogRecord,
} from "../logs";
import { useI18n } from "../i18n";
import { workspaceMessages as w } from "../i18n/workspace.messages";
import { taskTeamMessages as m } from "../i18n/task-team.messages";
import { Avatar, Select } from "./ui";
import {
  filterTaskEvents,
  LogIdentityAvatar,
  tags,
  TaskLog,
  type LogFocusRequest,
} from "./task-log";
import "./task-team.css";

// Keep the reader's DOM bounded for runaway output while preserving the tail,
// where a model stopped by the upstream length limit usually degrades.
const READER_TEXT_LIMIT = 16_000;
const readerText = (value: string) =>
  value.length > READER_TEXT_LIMIT ? value.slice(-READER_TEXT_LIMIT) : value;
// Matches the record key used by buildLogRecords, so a merged record survives
// a live window whose specific seq was trimmed but whose activity remains.
const logEventKey = (event: TaskEvent) =>
  event.data.activityId ?? `seq-${event.seq}`;

// The command section's existing decision also selects a short reader title;
// the original summary stays in that section once. Shell detection uses
// recorded facts ("$ " action prefix or the tool name), never content guesses.
const shellTools = new Set(["bash", "run_check", "powershell"]);
// A Map keeps lookups to the listed names only; recorded names can be any string
// (including inherited object keys) and must never select a missing catalog key.
const toolTitleKeys = new Map<string, keyof typeof m.zh>([
  ["read", "readerRead"],
  ["write", "readerWrite"],
  ["edit", "readerEdit"],
  ["grep", "readerSearch"],
  ["find", "readerFind"],
  ["ls", "readerList"],
  ["read_memory", "readerReadMemory"],
  ["read_scope", "readerReadScope"],
  ["publish_preview", "readerPublishPreview"],
  ["delegate_worker", "readerDelegate"],
]);

export type TaskTeamHandle = { closeReader(): boolean };

export interface TaskTeamProps {
  ref?: React.Ref<TaskTeamHandle>;
  task: TaskView;
  active: boolean;
  /**
   * Optional controlled reading state. TaskTeam owns the selected record and
   * sibling navigation; the shell only mirrors whether the reader is open.
   * Omit it to let the team page manage its own reader, which keeps the
   * page usable from the TaskDetails reader shell or on its own.
   */
  reading?: boolean;
  onRead?(origin: HTMLElement): void;
  onCloseReader?(): void;
  /** Force the source list out of view even when the container is wide. */
  sourceHidden?: boolean;
  onOpenExecution?(id: string, origin: HTMLElement): void;
}

export function TaskTeam({
  ref,
  task,
  active,
  reading,
  onRead,
  onCloseReader,
  sourceHidden,
  onOpenExecution,
}: TaskTeamProps) {
  const { t, locale } = useI18n();
  const team = useTaskTeam(task.id, active);
  const connected = useEvolutionActivitySession(active);
  const summaries = useMemo(() => new Map(team.data?.members.map(member => [member.id, member]) ?? []), [team.data]);
  const [filter, setFilter] = useState("all");
  const [bottom, setBottom] = useState(true);
  const [jump, setJump] = useState(0);
  const [copyStatus, setCopyStatus] = useState("");
  const [range, setRange] = useState({ overflow: false, start: true, end: true, first: 0, last: 0 });
  const [localReading, setLocalReading] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<LogFocusRequest | null>(null);
  const [narrow, setNarrow] = useState(false);
  // The previous rendered team window, retained once and only while a reader
  // would otherwise lose the record under the fold or the open body. The live
  // task, executions and roster keep updating; this is the render source.
  // `events` keeps the raw window (including hidden settlement facts that
  // classify a body); `visible` is the filterTaskEvents result used to decide
  // eviction from raw seqs, exactly as before.
  const [oldWindow, setOldWindow] = useState<{
    taskId: string;
    filter: string;
    events: TaskEvent[];
    visible: TaskEvent[];
  } | null>(null);
  const liveWindow = useRef<{
    taskId: string;
    filter: string;
    events: TaskEvent[];
    visible: TaskEvent[];
  } | null>(null);
  const viewportAnchor = useRef<number | null>(null);
  const skipRetention = useRef(false);
  const roster = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, HTMLButtonElement>());
  const root = useRef<HTMLDivElement>(null);
  const readerScroll = useRef<HTMLDivElement>(null);
  const readerHeading = useRef<HTMLHeadingElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const previousButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const previous = useRef<{ seq: number; statuses: Map<string, string> } | null>(null);
  const originSeq = useRef<number | null>(null);
  const originKey = useRef<string | null>(null);
  // Last rendered record selection, used before this render's records exist to
  // decide whether the next live window would evict the open reader.
  const selectedAnchor = useRef<{ key: string; seq: number } | null>(null);
  const pendingFocus = useRef<number | null>(null);
  const focusToken = useRef(0);
  const focusOnOpen = useRef(false);
  const navigated = useRef<"previous" | "next" | null>(null);
  const lastReaderKey = useRef<string | null>(null);
  const emptyHandled = useRef(false);
  const focusedMember = useRef<HTMLElement | null>(null);
  const memberSignature = useRef<string | null>(null);

  // Only the member strip groups by role and real execution status; the
  // filtered list keeps the original execution records and order. Three
  // stable passes preserve each group's creation order without mutating the
  // task's array or sorting by activity time.
  const members = useMemo(() => {
    const leads: Execution[] = [];
    const running: Execution[] = [];
    const rest: Execution[] = [];
    for (const execution of task.executions) {
      if (execution.role === "taskLead") leads.push(execution);
      else if (execution.role === "worker" && execution.status === "running")
        running.push(execution);
      else rest.push(execution);
    }
    return [...leads, ...running, ...rest];
  }, [task.executions]);
  const latestMemberLogs = useMemo(() => {
    const latest = new Map<string, TaskEvent>();
    for (const event of task.events) {
      if (event.actorId && !event.data.hideFromLog) latest.set(event.actorId, event);
    }
    return latest;
  }, [task.events]);
  // Only the rendered identity sequence decides a reorder. Status changes
  // inside one group leave it untouched, so they neither recapture focus nor
  // rebuild the range observer below.
  const memberOrder = members.map((execution) => execution.id).join("\u0000");
  // React moves keyed DOM nodes to reorder the strip, which can drop focus to
  // the page. Capture the execution identity before the commit so a member
  // that keeps its identity, selection and reading context also keeps focus.
  if (memberSignature.current !== memberOrder) {
    memberSignature.current = memberOrder;
    focusedMember.current = null;
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement) {
      if (active && roster.current?.contains(activeElement))
        focusedMember.current = activeElement;
    }
  }
  const liveEvents = useMemo(() => filterTaskEvents(task, filter, true), [task, filter]);
  const retained =
    oldWindow && oldWindow.taskId === task.id && oldWindow.filter === filter
      ? oldWindow
      : null;
  if (oldWindow && !retained) setOldWindow(null);
  const previousLive = liveWindow.current;
  const sameScope =
    previousLive?.taskId === task.id && previousLive.filter === filter;
  if (!sameScope && previousLive) liveWindow.current = null;
  const readingActive = reading ?? localReading;
  const readerOpen = readingActive && selectedKey !== null;
  const reviewing = readerOpen || !bottom;
  const sourceVisible = !readerOpen || (!narrow && !sourceHidden);
  const rosterHint = useTeamRosterHint(active && sourceVisible, root);
  // The body and, when the list is visible away from its tail, the record
  // under the fold both need to survive the next committed window. A stale
  // closed-reader selection is never an anchor. Records merge streamed
  // events, so the reader anchor is its activity key rather than one seq.
  const readerAnchor = readerOpen ? selectedAnchor.current : null;
  const viewportAnchorSeq =
    sourceVisible && !bottom ? viewportAnchor.current : null;
  const evictedViewportAnchor =
    viewportAnchorSeq !== null &&
    previousLive?.visible.some((event) => event.seq === viewportAnchorSeq) ===
      true &&
    !liveEvents.some((event) => event.seq === viewportAnchorSeq);
  const evictedReaderAnchor =
    readerAnchor !== null &&
    previousLive?.visible.some(
      (event) => logEventKey(event) === readerAnchor.key,
    ) === true &&
    !liveEvents.some((event) => logEventKey(event) === readerAnchor.key);
  const evictedAnchor = evictedViewportAnchor || evictedReaderAnchor;
  let activeWindow = retained;
  if (
    !retained &&
    !skipRetention.current &&
    sameScope &&
    previousLive &&
    reviewing &&
    evictedAnchor
  ) {
    // Decide on the render that would evict the anchor, before committing a
    // window without it. React re-renders immediately; the reader and the
    // virtualized rows stay on the previous bounded window.
    activeWindow = {
      taskId: task.id,
      filter,
      events: previousLive.events,
      visible: previousLive.visible,
    };
    setOldWindow(activeWindow);
  }
  if (!activeWindow)
    liveWindow.current = {
      taskId: task.id,
      filter,
      events: task.events,
      visible: liveEvents,
    };
  skipRetention.current = false;
  // A retained window freezes its visible rows, but a settlement fact that
  // arrives later must still land on the same record instead of leaving a
  // neutral body labelled as a public message while the reader is reviewing it.
  const viewEvents = useMemo(() => {
    if (!activeWindow) return task.events;
    const known = new Set(activeWindow.events.map((event) => event.seq));
    const facts = task.events.filter(
      (event) =>
        !known.has(event.seq) &&
        event.data.hideFromLog === true &&
        event.data.phase === "settled",
    );
    return facts.length
      ? [...activeWindow.events, ...facts]
      : activeWindow.events;
  }, [task.events, activeWindow]);
  const viewTask = useMemo(
    () => ({
      ...task,
      // A retained window is frozen, so its newest record cannot be marked as
      // still streaming on a running Task; the live tail carries that state.
      status:
        activeWindow && task.status === "running" ? "paused" : task.status,
      events: viewEvents,
    }),
    [task, viewEvents, activeWindow],
  );
  // One merged record per activity drives the list, navigation and reader; the
  // bounded-window decision above still uses raw event seqs.
  const records = useMemo(
    () => buildLogRecords(viewTask, { filter, team: true, locale }),
    [viewTask, filter, locale],
  );
  const selectedIndex =
    selectedKey === null
      ? -1
      : records.findIndex((record) => record.key === selectedKey);
  const selected = selectedIndex >= 0 ? records[selectedIndex] : undefined;
  const selectedSeq = selected?.seq ?? null;
  const open = readerOpen && !!selected;
  if (readerOpen && selected)
    selectedAnchor.current = { key: selected.key, seq: selected.seq };
  else if (!readerOpen) selectedAnchor.current = null;
  const trackViewportAnchor = useCallback((seq: number | null) => {
    viewportAnchor.current = seq;
  }, []);
  const filterName =
    filter === "all"
      ? t(w, "allActors")
      : filter === "runtime"
        ? t(m, "runtime")
        : task.executions.find((execution) => execution.id === filter)?.name ??
          filter.slice(0, 10);

  const updateRange = () => {
    const node = roster.current;
    if (!node || !node.clientHeight) return;
    const bounds = node.getBoundingClientRect();
    const top = bounds.top + node.clientTop;
    const bottom = top + node.clientHeight;
    const visible = Array.from(node.children).map((child, i) => ({ i, rect: child.getBoundingClientRect() })).filter(item => item.rect.bottom > top && item.rect.top < bottom);
    const next = { overflow: node.scrollHeight > node.clientHeight + 1, start: node.scrollTop <= 1, end: node.scrollTop + node.clientHeight >= node.scrollHeight - 1, first: visible[0]?.i ?? 0, last: visible.at(-1)?.i ?? 0 };
    setRange((prev) => prev.first === next.first && prev.last === next.last && prev.start === next.start && prev.end === next.end && prev.overflow === next.overflow ? prev : next);
  };
  useLayoutEffect(() => {
    const origin = focusedMember.current;
    focusedMember.current = null;
    if (!active || !roster.current) return;
    updateRange();
    // Restore only focus the DOM move dropped to the page. A control the user
    // has since focused stays put, and preventScroll keeps the current strip
    // position and log reading context untouched.
    if (
      origin?.isConnected &&
      (document.activeElement === null ||
        document.activeElement === document.body)
    )
      origin.focus({ preventScroll: true });
    const observer = new ResizeObserver(updateRange);
    observer.observe(roster.current);
    // Rows share one fixed height; resize and execution order/count changes
    // cover all range changes not already reported by the scroll handler.
    return () => observer.disconnect();
  }, [active, memberOrder]);
  // The prompt lives beside the list when it is visible and in the reader when
  // the narrow layout hides the list, so only one status is exposed to AT.
  useLayoutEffect(() => {
    const node = root.current;
    if (!active || !node) return;
    const update = () => setNarrow(node.clientWidth < 760);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [active]);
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
      if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue;
      card.getAnimations().forEach((animation) => animation.cancel());
      card.animate([{ transform: "translateY(0)" }, { transform: "translateY(-3px)" }, { transform: "translateY(0)" }], { duration: 280 });
    }
  }, [task.events, task.executions, active]);

  // Keep the selected record stable while the public window and filter update.
  // A filter change follows its newest matching record; a narration merged
  // into its following tool step follows that step; losing every matching
  // record closes the reader and returns focus to the usable log region.
  useEffect(() => {
    if (!readingActive) {
      emptyHandled.current = false;
      return;
    }
    if (selected) {
      emptyHandled.current = false;
      return;
    }
    const host =
      selectedKey === null
        ? undefined
        : records.find((record) => record.note?.key === selectedKey);
    const fallback = host ?? records.at(-1);
    if (fallback) {
      emptyHandled.current = false;
      setSelectedKey(fallback.key);
      originKey.current = fallback.key;
      originSeq.current = fallback.seq;
      selectedAnchor.current = { key: fallback.key, seq: fallback.seq };
      return;
    }
    if (emptyHandled.current) return;
    emptyHandled.current = true;
    pendingFocus.current =
      originSeq.current ?? selectedAnchor.current?.seq ?? null;
    originSeq.current = null;
    originKey.current = null;
    setLocalReading(false);
    onCloseReader?.();
  }, [readingActive, records, selected, selectedKey, onCloseReader]);

  // Focus moves into the reader when a record is opened, not when the user
  // merely switches tabs or the reader reflows.
  useLayoutEffect(() => {
    if (!open || !active || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    readerHeading.current?.focus({ preventScroll: true });
  }, [open, active, selectedKey]);

  // Switching records starts the body at its own top; merged updates to the
  // same record (a growing seq) never reset the reader's scroll position.
  useLayoutEffect(() => {
    if (!open) {
      lastReaderKey.current = null;
      return;
    }
    if (lastReaderKey.current === selected?.key) return;
    lastReaderKey.current = selected?.key ?? null;
    if (readerScroll.current) readerScroll.current.scrollTop = 0;
  }, [open, selected?.key]);

  // Return focus only after the reader has actually left the layout.
  useEffect(() => {
    if (open || pendingFocus.current === null) return;
    const seq = pendingFocus.current;
    pendingFocus.current = null;
    setFocusRequest({ token: ++focusToken.current, seq });
  }, [open]);

  // If a sibling button becomes disabled at the edge, keep focus on the other
  // navigation control instead of leaving it on a disabled target.
  useEffect(() => {
    if (!open || navigated.current === null) return;
    const direction = navigated.current;
    navigated.current = null;
    let frame = requestAnimationFrame(() => {
      const preferred = direction === "next" ? nextButton.current : previousButton.current;
      const alternate = direction === "next" ? previousButton.current : nextButton.current;
      if (preferred && !preferred.disabled) preferred.focus({ preventScroll: true });
      else if (alternate && !alternate.disabled) alternate.focus({ preventScroll: true });
      else backButton.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, selectedIndex]);

  const openRecord = useCallback((record: LogRecord, trigger: HTMLElement) => {
    setLocalReading(true);
    setSelectedKey(record.key);
    originKey.current = record.key;
    originSeq.current = record.seq;
    selectedAnchor.current = { key: record.key, seq: record.seq };
    navigated.current = null;
    focusOnOpen.current = true;
    emptyHandled.current = false;
    onRead?.(trigger);
  }, [onRead]);

  const closeReader = useCallback(() => {
    if (!open) return false;
    // Return focus to the row this reader was opened from. Its merged record
    // may have grown since then, and the reader may have navigated away, so
    // resolve the current seq for that same key before falling back.
    const original = originKey.current
      ? records.find((record) => record.key === originKey.current)
      : undefined;
    pendingFocus.current =
      original?.seq ?? originSeq.current ?? null;
    originSeq.current = null;
    originKey.current = null;
    navigated.current = null;
    setLocalReading(false);
    onCloseReader?.();
    return true;
  }, [open, records, onCloseReader]);
  useImperativeHandle(ref, () => ({ closeReader }), [closeReader]);

  const releaseOldWindow = () => {
    setOldWindow(null);
    liveWindow.current = null;
    viewportAnchor.current = null;
    skipRetention.current = true;
  };
  const select = (value: string) => {
    releaseOldWindow();
    // A filter change positions both the list and an open reader at the new
    // filter's newest record, never at the old window's selection.
    if (open) {
      const next = buildLogRecords(task, {
        filter: value,
        team: true,
        locale,
      }).at(-1);
      setSelectedKey(next?.key ?? null);
      originKey.current = next?.key ?? null;
      originSeq.current = next?.seq ?? null;
      selectedAnchor.current = next
        ? { key: next.key, seq: next.seq }
        : null;
      emptyHandled.current = false;
    }
    setFilter(value);
    const node = roster.current;
    const card = cards.current.get(value);
    if (node && card) {
      const bounds = node.getBoundingClientRect();
      const rect = card.getBoundingClientRect();
      if (rect.top < bounds.top) node.scrollTop -= bounds.top - rect.top;
      else if (rect.bottom > bounds.bottom) node.scrollTop += rect.bottom - bounds.bottom;
    }
  };
  const pageMembers = (direction: -1 | 1) => {
    const node = roster.current;
    if (!node) return;
    const rowHeight = (node.firstElementChild as HTMLElement | null)?.offsetHeight || node.clientHeight;
    const page = Math.max(rowHeight, Math.floor(node.clientHeight / rowHeight) * rowHeight);
    node.scrollBy({ top: direction * page, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  const jumpToLatest = () => {
    const latest = buildLogRecords(task, {
      filter,
      team: true,
      locale,
    }).at(-1);
    releaseOldWindow();
    if (open) {
      setSelectedKey(latest?.key ?? null);
      originKey.current = latest?.key ?? null;
      originSeq.current = latest?.seq ?? null;
      selectedAnchor.current = latest
        ? { key: latest.key, seq: latest.seq }
        : null;
      emptyHandled.current = false;
    }
    setJump((value) => value + 1);
  };
  const move = (direction: -1 | 1) => {
    const next =
      selectedIndex >= 0 ? records[selectedIndex + direction] : undefined;
    if (!next) return;
    navigated.current = direction < 0 ? "previous" : "next";
    setSelectedKey(next.key);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(filter); setCopyStatus(t(m, "copied")); }
    catch { setCopyStatus(t(m, "copyFailed")); }
  };
  const identity = selected?.identity;
  const selectedEvent = selected?.event;
  const actor = selectedEvent?.actorId
    ? task.executions.find(
        (execution) => execution.id === selectedEvent.actorId,
      )
    : undefined;
  const message = selected?.form === "step" ? selected.message : undefined;
  const output = selected?.form === "step" ? selected.output : undefined;
  const note = selected?.note;
  const summary = selected?.summary ?? "";
  const bodyLabel =
    selected?.form === "narration"
      ? t(w, "narration")
      : selected?.pending
        ? t(w, "streaming")
        : t(w, "publicMessage");
  const commandShown =
    selected?.form === "step" &&
    (selected.kind === "tool" ||
      selected.kind === "test" ||
      summary.startsWith("$ "));
  const commandTool =
    selected?.form === "step" ? selected.event.data.toolName : undefined;
  const toolTitleKey = commandTool ? toolTitleKeys.get(commandTool) : undefined;
  const readerTitle =
    selected?.form !== "step"
      ? bodyLabel
      : !commandShown
        ? summary
        : selected.kind === "test"
          ? t(m, "readerTest")
          : summary.startsWith("$ ") ||
              (commandTool && shellTools.has(commandTool))
            ? t(m, "readerCommand")
            : toolTitleKey
              ? t(m, toolTitleKey)
              : t(m, "readerTool");
  const readerStatus =
    selected?.form === "step" ? selected?.status : undefined;
  const bodyText = selected && selected.form !== "step" ? selected.text : "";
  const boundedReaderText = (value: string) => ({
    text: readerText(value),
    truncated: value.length > READER_TEXT_LIMIT,
  });
  const noteText = note ? boundedReaderText(note.text) : null;
  const outputText = output ? boundedReaderText(output) : null;
  const messageText = message?.content
    ? boundedReaderText(message.content)
    : null;
  const bodyTail = bodyText ? boundedReaderText(bodyText) : null;
  const readerLimitNotice = t(w, "textTailLimited", {
    count: READER_TEXT_LIMIT.toLocaleString(locale),
  });
  const textLength = selected
    ? (selected.textLength ?? selected.text.length)
    : 0;
  const characterCount = textLength.toLocaleString(locale);
  const oversized = selected?.oversized === true;
  const createdAt = selected
    ? new Date(selected.createdAt).toLocaleString(locale, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      })
    : "";
  return <div className="task-team" data-active={active} data-reading={open ? "true" : "false"} data-source-hidden={sourceHidden ? "true" : undefined} data-old-window={activeWindow ? "true" : undefined} ref={root}>
    <div className="task-team-layout">
      <div className="task-team-source">
        <div className="task-team-toolbar" {...rosterHint.handlers}>
          <div className="task-team-heading"><h2>{t(m, "members")} <span>{range.overflow ? `${range.first + 1}–${range.last + 1} / ` : ""}{task.executions.length}</span></h2>
            {range.overflow && <div className="task-team-arrows">
              <button type="button" aria-label={t(m, "previous")} data-team-hint={t(m, "previous")} disabled={range.start} onClick={() => pageMembers(-1)}><ChevronUp size={16} aria-hidden="true" /></button>
              <button type="button" aria-label={t(m, "next")} data-team-hint={t(m, "next")} disabled={range.end} onClick={() => pageMembers(1)}><ChevronDown size={16} aria-hidden="true" /></button>
            </div>}
          </div>
          {active && !connected && <p className="task-team-empty" role="status">{t(m, "disconnected")}</p>}
          {team.isLoading && <p className="task-team-empty" role="status">{t(m, "loadingTeam")}</p>}
          {team.isError && <p className="task-team-empty" role="alert">{t(m, "teamFailed")}</p>}
          {members.length ? <div className="task-team-roster" ref={roster} onScroll={updateRange}>
            {members.map((execution) => {
              const member = summaries.get(execution.id);
              const last = latestMemberLogs.get(execution.id);
              const summary = last && logSummary(last, locale);
              const excerpt = summary && `${summary.slice(0, 160).replace(/\s+/g, " ").trim()}${summary.length > 160 ? "…" : ""}`;
              const recent = Date.parse(member?.lastActivityAt ?? "");
              const activity = [
                Number.isFinite(recent) && `${t(m, "lastActivity")}: ${new Date(recent).toLocaleString(locale)}`,
                excerpt && `${t(m, "latestMemberLog")}: ${excerpt}`,
              ].filter(Boolean).join(" · ");
              const identity = [execution.name, execution.thinkingLevel, t(m, execution.status)].filter(Boolean).join(" · ");
              const selected = filter === execution.id;
              const filterAction = t(m, selected ? "clearMemberFilter" : "filterLog");
              return <div className="task-team-member-row" key={execution.id} data-selected={selected || undefined}>
                <button data-execution-id={execution.id} ref={(node) => { if (node) cards.current.set(execution.id, node); else cards.current.delete(execution.id); }} type="button" className="task-team-member"
                  aria-label={`${identity} · ${t(m, "openExecution")} · ${execution.id}`} aria-description={activity || undefined} data-team-hint={activity ? `${identity} · ${activity}` : identity}
                  onClick={(event) => onOpenExecution?.(execution.id, event.currentTarget)} disabled={!onOpenExecution} aria-haspopup="dialog">
                  <span className="task-team-avatar" aria-hidden="true"><Avatar seed={execution.id} small /></span>
                  <span className="task-team-member-text"><span className="task-team-member-line"><strong>{execution.name}</strong>{execution.thinkingLevel != null && <small>{execution.thinkingLevel}</small>}</span></span>
                  <MemberDuration member={member} status={execution.status} visible={active && sourceVisible} />
                  <MemberStatus status={execution.status} />
                  <ChevronRight className="task-team-member-chevron" size={15} aria-hidden="true" />
                </button>
                <button type="button" className="task-team-icon" aria-label={`${filterAction} · ${execution.name} · ${execution.id}`} data-team-hint={filterAction} aria-pressed={selected} onClick={() => select(selected ? "all" : execution.id)}><Filter size={16} aria-hidden="true" /></button>
              </div>;
            })}
          </div> : !team.isLoading && <p className="task-team-empty">{t(m, "noMembers")}</p>}
          {team.data?.unstarted.length ? <details className="task-team-unstarted">
            <summary>{t(m, "unstarted")} · {team.data.unstarted.length}</summary>
            <ul>{team.data.unstarted.map(item => <li key={`${item.goalRevision}-${item.workItemId}`}>
              <strong>{item.name}</strong> · {t(m, `unstarted_${item.state}`)}
              <p>{item.objective ?? t(m, "objectiveMissing")}</p>
              {item.reason && <p>{item.reason}</p>}
              {item.dependencies.length > 0 && <p>{t(m, "dependsOn")}: {item.dependencies.join(", ")}</p>}
            </li>)}</ul>
          </details> : null}
          <div className="task-team-log-heading"><h2>{t(w, "executionLog")}</h2><Select aria-label={t(w, "filterActors")} value={filter} onChange={(event) => select(event.target.value)}><option value="all">{t(w, "allActors")}</option><option value="runtime">{t(m, "runtime")}</option>{task.executions.map((execution) => <option key={execution.id} value={execution.id}>{execution.name} · {execution.id.slice(0, 10)}</option>)}</Select>
            {filter !== "all" && filter !== "runtime" && <button type="button" className="task-team-icon" aria-label={t(m, "copy")} title={t(m, "copy")} onClick={copy}><Copy size={16} /></button>}
            {(!bottom || activeWindow) && <button type="button" className="task-team-icon" aria-label={t(m, "latest")} title={t(m, "latest")} onClick={jumpToLatest}><ArrowDownToLine size={16} /></button>}
          </div><div className="sr-only" role="status">{copyStatus}</div>
          {activeWindow && (!open || (!narrow && !sourceHidden)) && (
            <p className="task-team-old-window" role="status">
              <History size={14} aria-hidden="true" />{t(m, "olderWindow")}
            </p>
          )}
        </div>
        <TaskLog task={viewTask} liveTask={task} filter={filter} setFilter={setFilter} visible={active} team jump={jump} onBottomChange={setBottom} onViewportAnchor={trackViewportAnchor} selectedSeq={selectedSeq} onOpen={openRecord} focusRequest={focusRequest} />
        {rosterHint.hint}
      </div>
      {open && selected && identity && selectedEvent && (
        <section className="task-team-reader" role="region" aria-label={t(m, "logDetails")} data-form={selected.form} data-settled={selected.settled} data-pending={selected.pending ? "true" : undefined}>
          <header className="task-team-reader-header">
            <div className="task-team-reader-title">
              <button ref={backButton} type="button" className="task-team-reader-back" aria-label={t(m, "backToLog")} title={t(m, "backToLog")} onClick={closeReader}><ChevronLeft size={18} /></button>
              <h2 ref={readerHeading} tabIndex={-1}>{t(m, "logDetails")}</h2>
              <div className="task-team-reader-sequence">
                <button ref={previousButton} type="button" aria-label={t(m, "previousLog")} title={t(m, "previousLog")} disabled={selectedIndex <= 0} onClick={() => move(-1)}><ChevronLeft size={16} /></button>
                <span>{selectedIndex + 1} / {records.length}</span>
                <button ref={nextButton} type="button" aria-label={t(m, "nextLog")} title={t(m, "nextLog")} disabled={selectedIndex >= records.length - 1} onClick={() => move(1)}><ChevronRight size={16} /></button>
              </div>
            </div>
            <div className="task-team-reader-context">{t(m, "filterScope", { name: filterName })}</div>
            {activeWindow && (narrow || sourceHidden) && (
              <p className="task-team-old-window task-team-reader-old-window" role="status">
                <History size={14} aria-hidden="true" />{t(m, "olderWindow")}
              </p>
            )}
          </header>
          <div className="task-team-reader-scroll" ref={readerScroll} tabIndex={0} aria-label={selected.form === "narration" ? t(w, "narration") : t(m, "logBody")}>
            <article className="task-team-reader-document" data-form={selected.form}>
              <header>
                <div className="task-team-reader-event">
                  <LogIdentityAvatar identity={identity} />
                  <strong>{logIdentityName(identity, locale)}</strong>
                  <time dateTime={selected.createdAt}>{createdAt}</time>
                  <span className="log-tag">{tags[selected.kind]}</span>
                </div>
                <h2>{readerTitle}</h2>
                {readerStatus && (
                  <p className="task-team-reader-status">{readerStatus}</p>
                )}
              </header>
              <dl className="task-team-reader-meta">
                <div><dt>{t(m, "role")}</dt><dd>{selectedEvent.role ?? "Runtime"}</dd></div>
                {(selectedEvent.model || actor?.model) && <div><dt>{t(m, "model")}</dt><dd>{selectedEvent.model ?? actor?.model}</dd></div>}
                {selectedEvent.actorId && <div><dt>{t(m, "actorId")}</dt><dd><code>{selectedEvent.actorId}</code></dd></div>}
              </dl>
              {selected.form === "step" ? (
                <>
                  {commandShown && (
                    <section className="task-team-reader-section">
                      <h3>{t(m, "command")}</h3>
                      <pre className="log-command" tabIndex={0}>{summary}</pre>
                    </section>
                  )}
                  {note && (
                    <section className="task-team-reader-section task-team-reader-note" data-role="narration-note" data-oversized={note.oversized ? "true" : undefined}>
                      <h3>
                        {t(w, "narration")}
                        {note.oversized && (
                          <span className="task-team-reader-warning">
                            {t(w, "oversizedOutput")} · {t(w, "characterCount", { count: note.textLength.toLocaleString(locale) })}
                          </span>
                        )}
                      </h3>
                      <pre className="log-full-output" tabIndex={0}>{noteText?.text}</pre>
                      {noteText?.truncated && (
                        <p className="log-truncated">{readerLimitNotice}</p>
                      )}
                    </section>
                  )}
                  {messageText && (
                    <section className="task-team-reader-section">
                      <h3>{t(m, "message")}</h3>
                      <pre className="log-message" tabIndex={0}>{messageText.text}</pre>
                      {messageText.truncated && (
                        <p className="log-truncated">{readerLimitNotice}</p>
                      )}
                    </section>
                  )}
                  {outputText && (
                    <section className="task-team-reader-section">
                      <h3>{t(m, "output")}</h3>
                      <pre className="log-full-output" tabIndex={0}>{outputText.text}</pre>
                      {outputText.truncated && (
                        <p className="log-truncated">{readerLimitNotice}</p>
                      )}
                    </section>
                  )}
                </>
              ) : (
                <section className="task-team-reader-section task-team-reader-body" data-role={selected.form === "narration" ? "narration" : selected.pending ? "streaming" : "public"}>
                  <h3>
                    {bodyLabel}
                    {oversized && (
                      <span className="task-team-reader-warning">
                        {t(w, "oversizedOutput")} · {t(w, "characterCount", { count: characterCount })}
                      </span>
                    )}
                  </h3>
                  {bodyText && (
                    <pre className="log-full-output" tabIndex={0}>{bodyTail?.text}</pre>
                  )}
                  {bodyTail?.truncated && (
                    <p className="log-truncated">{readerLimitNotice}</p>
                  )}
                </section>
              )}
            </article>
          </div>
        </section>
      )}
    </div>
  </div>;
}
