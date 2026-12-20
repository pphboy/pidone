import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { ChevronRight, CircleHelp, Terminal, UserRound } from "lucide-react";
import { Avatar, DisclosureIcon, Select, cn } from "./ui";
import {
  buildLogRecords,
  logIdentityName,
  outputPreview,
  resolveLogIdentity,
  summaryPreview,
  type LogRecord,
  type LogIdentity,
} from "../logs";
import type { TaskEvent, TaskView } from "../../shared/contracts";
import { useI18n } from "../i18n";
import { workspaceMessages as m } from "../i18n/workspace.messages";
import { taskTeamMessages as teamMessages } from "../i18n/task-team.messages";

const short = (id: string) => id.slice(0, 10);
export const tags: Record<TaskEvent["kind"], string> = {
  message: "MSG",
  task: "SYS",
  agent: "TEAM",
  tool: "CMD",
  test: "TEST",
  system: "SYS",
  delivery: "DONE",
  error: "ERR",
};

// One filter rule for the team source list and its reader navigation. The
// reader receives the same bounded event window as the virtual list.
export function filterTaskEvents(
  task: Pick<TaskView, "executions" | "events">,
  filter: string,
  team: boolean,
): TaskEvent[] {
  return task.events.filter(
    (event) =>
      !event.data.hideFromLog &&
      (filter === "all" ||
        (team && filter === "runtime"
          ? resolveLogIdentity(task, event).kind === "runtime"
          : event.actorId === filter)),
  );
}

export function LogIdentityAvatar({ identity }: { identity: LogIdentity }) {
  const { t } = useI18n();
  if (identity.kind === "agent")
    return <Avatar seed={identity.seed} small />;
  if (identity.kind === "runtime")
    return (
      <span
        className="log-avatar log-avatar-runtime"
        role="img"
        aria-label={t(m, "runtimeIcon")}
      >
        <Terminal size={12} />
      </span>
    );
  if (identity.kind === "user")
    return (
      <span className="log-avatar log-avatar-user" role="img" aria-label={t(m, "user")}>
        <UserRound size={12} aria-hidden="true" />
      </span>
    );
  return (
    <span
      className="log-avatar log-avatar-unknown"
      role="img"
      aria-label={t(m, "unknownActor")}
    >
      <CircleHelp size={12} aria-hidden="true" />
    </span>
  );
}

// Rows wrap, expand and reflow, so the estimate only seeds the first range.
// Real heights come from measuring the mounted rows.
const ESTIMATED_ROW_HEIGHT = 120;
const OVERSCAN_ROWS = 8;
// Bound the tail correction so a measurement pass cannot keep scheduling
// frames when the estimated and measured offsets disagree.
const MAX_TAIL_CORRECTIONS = 2;
// Expanded bodies keep reading the latest part of an output. This matches the
// established bounded rendering ceiling and prevents a 170k-character body
// from mounting in full.
const FULL_TEXT_LIMIT = 16_000;
// A collapsed body still needs enough content for the two-line CSS clamp
// without mounting a very large text node in every virtual row.
const COLLAPSED_TEXT_LIMIT = 4_000;

function boundedText(value: string, expanded: boolean) {
  const source = expanded ? value : value.slice(0, COLLAPSED_TEXT_LIMIT);
  if (source.length <= FULL_TEXT_LIMIT) return { text: source, truncated: false };
  return { text: source.slice(-FULL_TEXT_LIMIT), truncated: true };
}

export interface LogFocusRequest {
  token: number;
  seq: number;
}

export function TaskLog({
  task,
  filter,
  setFilter,
  visible = true,
  tabbed = false,
  team = false,
  jump = 0,
  onBottomChange,
  onViewportAnchor,
  selectedSeq = null,
  onOpen,
  focusRequest = null,
  liveTask,
}: {
  task: TaskView;
  filter: string;
  setFilter(value: string): void;
  visible?: boolean;
  tabbed?: boolean;
  team?: boolean;
  jump?: number;
  onBottomChange?(atBottom: boolean): void;
  onViewportAnchor?(seq: number | null): void;
  selectedSeq?: number | null;
  onOpen?(record: LogRecord, origin: HTMLElement): void;
  focusRequest?: LogFocusRequest | null;
  /** Live events for the announcement only; the rendered list may be frozen. */
  liveTask?: TaskView;
}) {
  const { t, locale } = useI18n();
  // Reuse the formatter as visible rows rerender during live output.
  const timeFormatter = useMemo(() => new Intl.DateTimeFormat(locale, {
    hour: "numeric", minute: "numeric", second: "numeric", hour12: false,
  }), [locale]);
  const [open, setOpen] = useState(true);
  useEffect(() => { if (tabbed && visible) setOpen(true); }, [tabbed, visible]);
  // Only the current TaskLog view keeps this set: it is dropped with the
  // component on close/task switch and pruned when the data window evicts a
  // record, so virtual unmounting never silently forgets a user's choice.
  // Keys come from the merged record/narration activity, so a growing fragment
  // or a settling fact keeps its open state on the same record.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const stream = useRef<HTMLDivElement>(null);
  const openerScroll = useRef<{ seq: number; top: number; offset: number | null } | null>(null);
  const followedKey = useRef<string | null>(null);
  const announcedSeq = useRef<number | null>(null);
  // An upward gesture suspends automatic following until the list actually
  // leaves the tail. The virtualizer cannot otherwise tell a pending native
  // scroll from an append while its observed offset is still one event behind.
  const gestureBlocked = useRef(false);
  const touchStartY = useRef<number | null>(null);
  // Whether the newest record was at the bottom before a container resize.
  // The observer fires after the size changed, so this cannot be derived then.
  const atBottom = useRef(true);
  const trackBottom = (element: HTMLDivElement) => {
    const nextBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight <= 2;
    atBottom.current = nextBottom;
    if (!nextBottom) gestureBlocked.current = false;
    if (team) onBottomChange?.(nextBottom);
  };

  const { status, events, executions } = task;
  const records = useMemo(() => buildLogRecords({ status, events, executions }, { filter, team, locale }),
    [status, events, executions, filter, team, locale]);
  const latestSeq = records.at(-1)?.seq ?? null;
  const selectedIndex =
    selectedSeq === null
      ? -1
      : records.findIndex(
          (record) =>
            record.seq === selectedSeq || record.firstSeq === selectedSeq,
        );
  // Identity changes whenever the bounded window changes, without running on
  // every render caused by unrelated parent state.
  const seqWindow = task.events.length
    ? `${task.events[0]!.seq}:${task.events.at(-1)!.seq}:${task.events.length}`
    : "";

  const activeIndex =
    activeKey === null
      ? -1
      : records.findIndex((record) => record.key === activeKey);

  const virtualizer = useVirtualizer({
    count: records.length,
    getScrollElement: () => stream.current,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    overscan: OVERSCAN_ROWS,
    getItemKey: (index) => records[index]?.key ?? index,
    // Seed the first range at the estimated tail instead of mounting rows from
    // the top and jumping down after layout.
    initialOffset: () => records.length * ESTIMATED_ROW_HEIGHT,
    // A team reader away from the tail keeps the record under the fold when
    // a bounded window trims its head or appends and re-measures rows. The
    // follow effect below asks for the tail explicitly; appending alone must
    // never move a reader who scrolled up. While an upward gesture has not
    // moved the offset yet, leave the virtualizer in start mode so it cannot
    // write the tail back over the pending native scroll.
    anchorTo: team && !gestureBlocked.current ? "end" : "start",
    // Appending at the live tail follows through the virtualizer's own
    // scroll command, so measured rows settle without a competing manual
    // correction. A gesture that has not moved yet disables it for one frame.
    followOnAppend: team && !gestureBlocked.current,
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      // Focused and currently-read records must survive scrolling and
      // appended events so returning from the reader has a stable anchor.
      for (const index of [activeIndex, selectedIndex]) {
        if (index >= 0 && !indexes.includes(index)) indexes.push(index);
      }
      if (indexes.length > defaultRangeExtractor(range).length)
        indexes.sort((left, right) => left - right);
      return indexes;
    },
  });
  const virtualizerRef = useRef(virtualizer);
  virtualizerRef.current = virtualizer;

  const suspendFollow = () => {
    const node = stream.current;
    if (
      !team ||
      !node ||
      node.scrollHeight - node.clientHeight <= 2
    )
      return;
    gestureBlocked.current = true;
    atBottom.current = false;
    virtualizerRef.current.cancelScroll();
    onBottomChange?.(false);
  };
  // The first record crossing (or nearest) the top of the viewport is the one
  // a reader is looking at. TaskTeam uses its seq to decide whether the next
  // live window would evict the reading anchor.
  const reportViewportAnchor = () => {
    if (!team) return;
    const node = stream.current;
    if (!node || !visible) return;
    if (atBottom.current) {
      onViewportAnchor?.(null);
      return;
    }
    const bounds = node.getBoundingClientRect();
    let seq: number | null = null;
    for (const row of node.querySelectorAll<HTMLElement>("[data-seq]")) {
      if (row.getBoundingClientRect().bottom <= bounds.top + 1) continue;
      const value = Number(row.dataset.seq);
      seq = Number.isFinite(value) ? value : null;
      break;
    }
    onViewportAnchor?.(seq);
  };

  // Drop expansion choices for records that left the data window.
  useEffect(() => {
    setExpanded((current) => {
      if (!current.size) return current;
      const source = team
        ? task.events.filter((event) => !event.data.hideFromLog)
        : filterTaskEvents(task, filter, false);
      const keys = new Set<string>();
      for (const event of source) {
        const key = event.data.activityId ?? `seq-${event.seq}`;
        keys.add(key);
        keys.add(`details:${key}`);
      }
      let changed = false;
      const next = new Set<string>();
      for (const key of current) {
        if (keys.has(key)) next.add(key);
        else changed = true;
      }
      return changed ? next : current;
    });
  }, [seqWindow, filter, team]);

  // If the focused record is evicted, return focus to the log container rather
  // than letting it fall to the page. Focus already moved elsewhere stays put.
  useEffect(() => {
    if (activeKey === null) return;
    if (records.some((record) => record.key === activeKey)) return;
    setActiveKey(null);
    const focused = document.activeElement;
    if (
      !focused ||
      focused === document.body ||
      stream.current?.contains(focused)
    )
      stream.current?.focus();
  }, [seqWindow, activeKey]);

  // Closing the reader asks the virtual list to restore the triggering row's
  // focus. The row may need to be scrolled back into the virtual range first;
  // if it left the data window entirely, the log region is the local fallback.
  const recordsRef = useRef(records);
  recordsRef.current = records;
  useLayoutEffect(() => {
    if (!team || !focusRequest) return;
    const node = stream.current;
    if (!node) return;
    const index = recordsRef.current.findIndex(
      (record) =>
        record.seq === focusRequest.seq ||
        record.firstSeq === focusRequest.seq,
    );
    if (index < 0) {
      node.focus({ preventScroll: true });
      return;
    }
    const record = recordsRef.current[index]!;
    let frame = 0;
    let attempts = 0;
    const saved = openerScroll.current;
    openerScroll.current = null;
    const visible = (element: HTMLElement) => {
      const bounds = node.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > bounds.top &&
        rect.top < bounds.bottom
      );
    };
    // Rows above the fold may be re-measured after the hidden panel remounts,
    // changing the virtual prefix height. Keep the record at the viewport
    // offset it had when opened instead of trusting a saved pixel offset.
    let settled = 0;
    let previousMetrics = "";
    const attempt = () => {
      if (!node.isConnected) return;
      const savedOffset = saved?.seq === focusRequest.seq ? saved.offset : null;
      if (!attempts && saved?.seq === focusRequest.seq) node.scrollTop = saved.top;
      const opener =
        node.querySelector<HTMLElement>(
          `[data-open-seq="${record.seq}"]`,
        ) ??
        node.querySelector<HTMLElement>(
          `[data-open-seq="${focusRequest.seq}"]`,
        );
      if (savedOffset !== null && opener?.getClientRects().length) {
        const bounds = node.getBoundingClientRect();
        const offset = opener.getBoundingClientRect().top - bounds.top;
        if (Math.abs(offset - savedOffset) > 0.5)
          node.scrollTop += offset - savedOffset;
        const metrics = `${node.scrollTop}:${node.scrollHeight}`;
        settled = metrics === previousMetrics ? settled + 1 : 0;
        previousMetrics = metrics;
        if (settled >= 3) {
          opener.focus({ preventScroll: true });
          return;
        }
      } else if (opener && visible(opener)) {
        opener.focus({ preventScroll: true });
        return;
      }
      if (attempts++ === 0) {
        if (opener?.getClientRects().length) {
          if (savedOffset === null)
            opener.scrollIntoView({ block: "nearest", inline: "nearest" });
        } else virtualizerRef.current.scrollToIndex(index, { align: "auto" });
      }
      if (attempts < 30) frame = requestAnimationFrame(attempt);
      else node.focus({ preventScroll: true });
    };
    attempt();
    return () => cancelAnimationFrame(frame);
  }, [focusRequest, team]);

  // Announce actual new visible records. Re-mounted rows from scrolling are not
  // new content and never reach this live region. A hidden settling fact still
  // has a visible merged record; read its current label instead of the fact
  // event's generic summary.
  const announcementTask = liveTask ?? task;
  const taskLatestSeq = announcementTask.events.at(-1)?.seq ?? null;
  useEffect(() => {
    if (taskLatestSeq === null) return;
    if (announcedSeq.current === null) {
      announcedSeq.current = taskLatestSeq;
      return;
    }
    if (taskLatestSeq <= announcedSeq.current) return;
    announcedSeq.current = taskLatestSeq;
    const latestEvent = announcementTask.events.at(-1);
    if (latestEvent?.data.hideFromLog && latestEvent.data.phase !== "settled")
      return;
    const activityId = latestEvent?.data.activityId;
    const announceRecords = liveTask
      ? buildLogRecords(liveTask, { filter, team, locale })
      : records;
    const newest = announceRecords.at(-1);
    if (!newest) return;
    let target: LogRecord | undefined;
    if (activityId)
      target = announceRecords.find(
        (record) => record.key === activityId || record.note?.key === activityId,
      );
    else
      target = announceRecords.find(
        (record) =>
          record.seq === taskLatestSeq || record.firstSeq === taskLatestSeq,
      );
    // A fact whose body was filtered out, or an event hidden from this view,
    // must not announce an unrelated record.
    if (!target) return;
    const identity = logIdentityName(target.identity, locale);
    let label: string;
    let detail = "";
    if (target.form === "step") {
      if (activityId && target.note?.key === activityId) {
        label = t(m, "narration");
        detail = summaryPreview(target.note.text, 120);
      } else {
        label = summaryPreview(target.summary);
      }
    } else {
      label =
        target.form === "narration"
          ? t(m, "narration")
          : target.pending
            ? t(m, "streaming")
            : t(m, "publicMessage");
      detail = summaryPreview(target.text || target.summary, 120);
    }
    setAnnouncement(`${identity}：${detail ? `${label} · ${detail}` : label}`);
  }, [taskLatestSeq, records, announcementTask, liveTask, filter, team, locale, t]);

  // Opening, re-expanding the section, switching members or receiving a newer
  // matching event aligns the tail. Plain scrolling and unrelated renders do
  // not re-trigger it.
  const savedScroll = useRef<number | null>(null);
  const restoreBottom = useRef(false);
  useLayoutEffect(() => {
    if (!team || !visible) return;
    const node = stream.current;
    if (!node) return;
    if (savedScroll.current !== null) {
      node.scrollTop = savedScroll.current;
      // Hidden layout can reset the virtualizer's observed offset even when
      // the element retains its scrollTop. Resynchronize its visible range.
      node.dispatchEvent(new Event("scroll"));
    }
    return () => {
      savedScroll.current = node.scrollTop;
      restoreBottom.current = atBottom.current;
    };
  }, [team, visible]);

  const teamFollow = useRef<{ filter: string; latest: number | null; jump: number } | null>(null);
  useLayoutEffect(() => {
    if (!visible) {
      if (team && teamFollow.current) teamFollow.current = { ...teamFollow.current, latest: latestSeq };
      return;
    }
    if (team) {
      const previous = teamFollow.current;
      const forced = restoreBottom.current || !previous || previous.filter !== filter || previous.jump !== jump;
      restoreBottom.current = false;
      teamFollow.current = { filter, latest: latestSeq, jump };
      if (!forced || !records.length) return;
      // Opening, filtering and jumping are explicit tail requests. Matching
      // appends otherwise follow through followOnAppend only while at the end.
      gestureBlocked.current = false;
      virtualizer.scrollToEnd();
      atBottom.current = true;
      onBottomChange?.(true);
      return;
    }
    if (!open) {
      followedKey.current = null;
      return;
    }
    const key = `${task.id}|${filter}|${latestSeq ?? 0}`;
    if (followedKey.current === key) return;
    followedKey.current = key;
    if (!records.length) return;
    virtualizer.scrollToIndex(records.length - 1, { align: "end" });
    atBottom.current = true;
    let frames = 0;
    let frame = 0;
    const alignTail = () => {
      const element = stream.current;
      if (!element) return;
      const distance =
        element.scrollHeight - element.scrollTop - element.clientHeight;
      if (distance <= 1 || frames >= MAX_TAIL_CORRECTIONS) return;
      frames++;
      element.scrollTop = element.scrollHeight;
      frame = requestAnimationFrame(alignTail);
    };
    frame = requestAnimationFrame(alignTail);
    return () => cancelAnimationFrame(frame);
  }, [open, visible, task.id, filter, latestSeq, records.length, virtualizer, team, jump]);

  // Container size changes (viewport, Team expansion, narrow layout) keep a
  // reader who was at the newest record there; otherwise the scroll anchor is
  // left untouched.
  useEffect(() => {
    if (!open || !visible) return;
    const element = stream.current;
    if (!element) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      // A reader at the newest record stays there after Team, viewport or
      // narrow-layout size changes; anyone reading older records keeps their
      // scroll anchor.
      if (!atBottom.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const node = stream.current;
        if (!node) return;
        node.scrollTop = node.scrollHeight;
        trackBottom(node);
      });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [open, visible]);

  const setExpandedFor = (key: string, nextOpen: boolean) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (nextOpen) next.add(key);
      else next.delete(key);
      return next;
    });
    // Expanding a record changes its measured height. A reader already at the
    // newest record stays there while the affected row settles; a reader who
    // scrolled away keeps their anchor.
    if (!atBottom.current) return;
    let frames = 0;
    const settle = () => {
      const node = stream.current;
      if (!node || !atBottom.current) return;
      node.scrollTop = node.scrollHeight;
      trackBottom(node);
      if (++frames < 4) requestAnimationFrame(settle);
    };
    requestAnimationFrame(settle);
  };

  const focusEntry = (target: EventTarget | null) => {
    const entry = (target as HTMLElement | null)?.closest<HTMLElement>(
      "[data-seq]",
    );
    setActiveKey(entry?.dataset.key ?? null);
  };

  const characterCount = (count: number) =>
    new Intl.NumberFormat(locale).format(count);

  const formLabel = (record: LogRecord) => {
    if (record.form === "narration") return t(m, "narration");
    if (record.form === "message")
      return record.pending ? t(m, "streaming") : t(m, "publicMessage");
    return tags[record.kind];
  };

  const oversizedLabel = (textLength: number) =>
    `${t(m, "oversizedOutput")} · ${t(m, "characterCount", {
      count: characterCount(textLength),
    })}`;

  const expandLabel = (record: LogRecord, expandedNow: boolean) => {
    if (record.oversized)
      return expandedNow
        ? t(m, "collapseFullText")
        : t(m, "expandFullText");
    if (record.form === "narration")
      return expandedNow
        ? t(m, "collapseNarration")
        : t(m, "expandNarration");
    return expandedNow ? t(m, "collapseFullText") : t(m, "expandFullText");
  };

  const expandAria = (record: LogRecord, expandedNow: boolean) => {
    const actor = logIdentityName(record.identity, locale);
    return `${expandLabel(record, expandedNow)} · ${actor} · ${formLabel(record)}`;
  };

  return (
    <section className={cn("detail-section logs-section", team && "team-log")} data-open={open} data-visible={visible} id={tabbed ? "task-detail-panel-logs" : undefined} role={tabbed ? "tabpanel" : undefined} aria-labelledby={tabbed ? "task-detail-tab-logs" : undefined} aria-hidden={!visible} inert={!visible}>
      {!team && <button
        className="section-toggle"
        aria-expanded={open}
        aria-controls={`logs-${task.id}`}
        onClick={() => setOpen(!open)}
      >
        <DisclosureIcon />
        {t(m, "executionLog")} <span>{records.length}</span>
      </button>}
      {open && (
        <>
          {!team && <Select
            aria-label={t(m, "filterActors")}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            <option value="all">{t(m, "allActors")}</option>
            {task.executions.map((execution) => (
              <option key={execution.id} value={execution.id}>
                {execution.name} · {short(execution.id)}
              </option>
            ))}
          </Select>}
          <div
            ref={stream}
            id={`logs-${task.id}`}
            className="log-stream"
            role="log"
            tabIndex={0}
            aria-label={t(m, "taskLog")}
            aria-live="off"
            onScroll={(event) => {
              // Hidden panels report zero layout dimensions; their delayed
              // scroll events must not overwrite the reader's follow state.
              if (visible && event.currentTarget.clientHeight) {
                trackBottom(event.currentTarget);
                reportViewportAnchor();
              }
            }}
            onWheel={(event) => {
              if (event.deltaY < 0) suspendFollow();
            }}
            onKeyDown={(event) => {
              if (
                event.key === "PageUp" ||
                event.key === "ArrowUp" ||
                event.key === "Home" ||
                (event.key === " " && event.shiftKey)
              )
                suspendFollow();
            }}
            onTouchStart={(event) => {
              touchStartY.current = event.touches[0]?.clientY ?? null;
            }}
            onTouchMove={(event) => {
              const start = touchStartY.current;
              const current = event.touches[0]?.clientY;
              if (start === null || current === undefined) return;
              if (current - start > 4) {
                touchStartY.current = null;
                suspendFollow();
              }
            }}
            onFocus={(event) => focusEntry(event.target)}
            onBlur={(event) => {
              const next = event.relatedTarget as Node | null;
              if (next && event.currentTarget.contains(next)) return;
              setActiveKey(null);
            }}
          >
            {!records.length && (
              <div className="detail-empty">{t(m, "noRecords")}</div>
            )}
            <div
              className="log-content"
              style={{ height: `${virtualizer.getTotalSize()}px` }}
            >
              {virtualizer.getVirtualItems().map((row) => {
                const record = records[row.index]!;
                const identity = record.identity;
                const actor = record.event.actorId
                  ? task.executions.find(
                      (execution) => execution.id === record.event.actorId,
                    )
                  : undefined;
                const time = timeFormatter.format(new Date(record.createdAt));
                const tag = formLabel(record);
                const tagForm = record.form;
                const tagSettled =
                  record.form === "message" ? record.settled : undefined;
                const bodyText =
                  record.form === "step"
                    ? ""
                    : record.text || record.summary;
                // Synthetic message events without an activity keep their
                // labelled summary, which a long body would otherwise clamp
                // out of view. Real streamed bodies use their settled label.
                const eventSummary =
                  record.form !== "step" && !record.event.data.activityId
                    ? summaryPreview(record.summary)
                    : "";
                // A step keeps its start action as the summary and shows the
                // end result separately. When the start left the window the
                // end already serves as the summary; do not repeat it.
                const statusText =
                  record.status && record.status !== record.summary
                    ? summaryPreview(record.status)
                    : "";
                const bodyOpen = expanded.has(record.key);
                const bodyLimited = boundedText(bodyText, bodyOpen);
                const note = record.note;
                const noteOpen = note ? expanded.has(note.key) : false;
                const noteLimited = note
                  ? boundedText(note.text, noteOpen)
                  : null;
                const detailsKey = `details:${record.key}`;
                const detailsOpen = expanded.has(detailsKey);
                const detailsMessage =
                  detailsOpen && record.message?.content
                    ? boundedText(record.message.content, true)
                    : null;
                const detailsOutput =
                  detailsOpen && record.output
                    ? boundedText(record.output, true)
                    : null;
                const detailsBody =
                  detailsOpen && bodyText
                    ? boundedText(bodyText, true)
                    : null;
                const noteExpandedLabel = note
                  ? noteOpen
                    ? t(m, "collapseNarration")
                    : t(m, "expandNarration")
                  : "";
                const noteOversizedLabel = note
                  ? oversizedLabel(note.textLength)
                  : "";
                const noteTriggerLabel = note
                  ? note.oversized
                    ? noteOpen
                      ? t(m, "collapseFullText")
                      : t(m, "expandFullText")
                    : noteExpandedLabel
                  : "";
                const teamSummary =
                  record.form === "step"
                    ? [
                        summaryPreview(record.summary),
                        statusText,
                        note
                          ? `${t(m, "narration")}：${summaryPreview(note.text, 120)}`
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : `${tag} · ${[
                        eventSummary,
                        summaryPreview(bodyText, 160),
                      ]
                        .filter(
                          (part, index, parts) =>
                            part && parts.indexOf(part) === index,
                        )
                        .join(" · ")}`;
                const meta = (
                  <div className="log-meta">
                    <LogIdentityAvatar identity={identity} />
                    <strong className="log-actor">{logIdentityName(identity, locale)}</strong>
                    {team ? (
                      <span className="log-meta-end">
                        <span
                          className="log-tag"
                          data-form={tagForm}
                          data-settled={tagSettled}
                        >
                          {tag}
                        </span>
                        <time dateTime={record.createdAt}>{time}</time>
                        {onOpen && <ChevronRight className="task-team-log-chevron" size={16} aria-hidden="true" />}
                      </span>
                    ) : (
                      <>
                        <span
                          className="log-tag"
                          data-form={tagForm}
                          data-settled={tagSettled}
                        >
                          {tag}
                        </span>
                        <time dateTime={record.createdAt}>{time}</time>
                      </>
                    )}
                  </div>
                );
                return (
                  <article
                    className={cn(
                      "log-entry",
                      record.error && "log-error",
                      team && onOpen && "log-entry-team",
                    )}
                    key={record.key}
                    data-index={row.index}
                    ref={virtualizer.measureElement}
                    data-seq={record.seq}
                    data-first-seq={record.firstSeq}
                    data-key={record.key}
                    data-form={record.form}
                    data-settled={record.settled}
                    data-pending={record.pending ? "true" : undefined}
                    data-oversized={
                      record.oversized === true ? "true" : undefined
                    }
                    data-actor-id={record.event.actorId ?? ""}
                    style={{ transform: `translate3d(0, ${row.start}px, 0)` }}
                  >
                    {team && onOpen ? (
                      <button
                        type="button"
                        className="task-team-log-open"
                        data-open-seq={record.seq}
                        aria-current={selectedSeq === record.seq ? "true" : undefined}
                        aria-label={t(teamMessages, "openLogEntry", {
                          actor: logIdentityName(identity, locale),
                          time,
                          summary: summaryPreview(teamSummary, 120),
                        })}
                        onClick={(click) => {
                          const bounds = stream.current?.getBoundingClientRect();
                          const openerBounds = click.currentTarget.getBoundingClientRect();
                          openerScroll.current = {
                            seq: record.seq,
                            top: stream.current?.scrollTop ?? 0,
                            offset: bounds ? openerBounds.top - bounds.top : null,
                          };
                          onOpen(record, click.currentTarget);
                        }}
                      >
                        {meta}
                        {record.form === "step" ? (
                          <>
                            <div className="log-text">
                              {summaryPreview(record.summary)}
                            </div>
                            {statusText && (
                              <div className="log-status">{statusText}</div>
                            )}
                            {note && (
                              <div
                                className="log-note"
                                data-note-key={note.key}
                                data-oversized={note.oversized ? "true" : undefined}
                              >
                                <div className="log-note-head">
                                  <span className="log-note-label">
                                    {t(m, "narration")}
                                  </span>
                                  {note.oversized && (
                                    <span className="log-oversized">
                                      {noteOversizedLabel}
                                    </span>
                                  )}
                                </div>
                                {(!note.oversized || noteOpen) && noteLimited && (
                                  <div
                                    className={cn(
                                      "log-note-text",
                                      noteOpen && "is-expanded",
                                    )}
                                    data-expanded={noteOpen ? "true" : undefined}
                                  >
                                    {noteLimited.text}
                                  </div>
                                )}
                                {noteOpen && noteLimited?.truncated && (
                                  <p className="log-truncated">
                                    {t(m, "textTailLimited", {
                                      count: characterCount(FULL_TEXT_LIMIT),
                                    })}
                                  </p>
                                )}
                              </div>
                            )}
                            {record.output && (
                              <div className="log-output">
                                {outputPreview(record.output)}
                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            {eventSummary && (
                              <div className="log-text log-event-summary">
                                {eventSummary}
                              </div>
                            )}
                            {record.oversized && (
                              <span className="log-oversized">
                                {oversizedLabel(
                                  record.textLength ?? record.text.length,
                                )}
                              </span>
                            )}
                            {(!record.oversized || bodyOpen) && (
                              <div
                                className={cn(
                                  "log-output",
                                  bodyOpen && "is-expanded",
                                )}
                                data-expanded={bodyOpen ? "true" : undefined}
                              >
                                {bodyLimited.text}
                              </div>
                            )}
                            {bodyOpen && bodyLimited.truncated && (
                              <p className="log-truncated">
                                {t(m, "textTailLimited", {
                                  count: characterCount(FULL_TEXT_LIMIT),
                                })}
                              </p>
                            )}
                          </>
                        )}
                      </button>
                    ) : (
                      <>
                        {meta}
                        {record.form === "step" ? (
                          <>
                            <div className="log-text">
                              {summaryPreview(record.summary)}
                            </div>
                            {statusText && (
                              <div className="log-status">{statusText}</div>
                            )}
                            {note && (
                              <div
                                className="log-note"
                                data-note-key={note.key}
                                data-oversized={note.oversized ? "true" : undefined}
                              >
                                <div className="log-note-head">
                                  <span className="log-note-label">
                                    {t(m, "narration")}
                                  </span>
                                  {note.oversized && (
                                    <span className="log-oversized">
                                      {noteOversizedLabel}
                                    </span>
                                  )}
                                </div>
                                {(!note.oversized || noteOpen) && noteLimited && (
                                  <div
                                    className={cn(
                                      "log-note-text",
                                      noteOpen && "is-expanded",
                                    )}
                                    data-expanded={noteOpen ? "true" : undefined}
                                  >
                                    {noteLimited.text}
                                  </div>
                                )}
                                {noteOpen && noteLimited?.truncated && (
                                  <p className="log-truncated">
                                    {t(m, "textTailLimited", {
                                      count: characterCount(FULL_TEXT_LIMIT),
                                    })}
                                  </p>
                                )}
                                <button
                                  type="button"
                                  className="log-expand"
                                  aria-expanded={noteOpen}
                                  aria-label={`${noteTriggerLabel} · ${logIdentityName(identity, locale)} · ${t(m, "narration")}`}
                                  onClick={() =>
                                    setExpandedFor(note.key, !noteOpen)
                                  }
                                >
                                  {noteTriggerLabel}
                                </button>
                              </div>
                            )}
                            {record.output && (
                              <div className="log-output" title={record.output}>
                                {outputPreview(record.output)}
                              </div>
                            )}
                            <details
                              className="log-details"
                              open={detailsOpen}
                              onToggle={(toggle) =>
                                setExpandedFor(
                                  detailsKey,
                                  toggle.currentTarget.open,
                                )
                              }
                            >
                              <summary><DisclosureIcon size={12} />{t(m, "executionDetails")}</summary>
                              {/* The full public body mounts only while expanded, so a
                                  collapsed record carries no command/message/output
                                  nodes. */}
                              {detailsOpen && (
                                <>
                                  <small>
                                    {record.event.role ?? "Runtime"} ·{" "}
                                    {record.event.model ?? actor?.model ?? ""}{" "}
                                    {record.event.actorId ?? ""}
                                  </small>
                                  <div className="log-command">{record.summary}</div>
                                  {detailsMessage && (
                                    <pre className="log-message">
                                      {detailsMessage.text}
                                    </pre>
                                  )}
                                  {detailsOutput && (
                                    <pre className="log-full-output">
                                      {detailsOutput.text}
                                    </pre>
                                  )}
                                  {((detailsMessage?.truncated ?? false) ||
                                    (detailsOutput?.truncated ?? false)) && (
                                    <p className="log-truncated">
                                      {t(m, "textTailLimited", {
                                        count: characterCount(FULL_TEXT_LIMIT),
                                      })}
                                    </p>
                                  )}
                                </>
                              )}
                            </details>
                          </>
                        ) : (
                          <>
                            {eventSummary && (
                              <div className="log-text log-event-summary">
                                {eventSummary}
                              </div>
                            )}
                            {record.oversized && (
                              <span className="log-oversized">
                                {oversizedLabel(
                                  record.textLength ?? record.text.length,
                                )}
                              </span>
                            )}
                            {(!record.oversized || bodyOpen) && (
                              <div
                                className={cn(
                                  "log-output",
                                  bodyOpen && "is-expanded",
                                )}
                                data-expanded={bodyOpen ? "true" : undefined}
                              >
                                {bodyLimited.text}
                              </div>
                            )}
                            {bodyOpen && bodyLimited.truncated && (
                              <p className="log-truncated">
                                {t(m, "textTailLimited", {
                                  count: characterCount(FULL_TEXT_LIMIT),
                                })}
                              </p>
                            )}
                            <button
                              type="button"
                              className="log-expand"
                              aria-expanded={bodyOpen}
                              aria-label={expandAria(record, bodyOpen)}
                              onClick={() =>
                                setExpandedFor(record.key, !bodyOpen)
                              }
                            >
                              {expandLabel(record, bodyOpen)}
                            </button>
                            <details
                              className="log-details"
                              open={detailsOpen}
                              onToggle={(toggle) =>
                                setExpandedFor(
                                  detailsKey,
                                  toggle.currentTarget.open,
                                )
                              }
                            >
                              <summary><DisclosureIcon size={12} />{t(m, "executionDetails")}</summary>
                              {detailsOpen && (
                                <>
                                  <small>
                                    {record.event.role ?? "Runtime"} ·{" "}
                                    {record.event.model ?? actor?.model ?? ""}{" "}
                                    {record.event.actorId ?? ""}
                                  </small>
                                  <div className="log-command">{record.summary}</div>
                                  {detailsBody && (
                                    <pre className="log-message">
                                      {detailsBody.text}
                                    </pre>
                                  )}
                                  {detailsBody?.truncated && (
                                    <p className="log-truncated">
                                      {t(m, "textTailLimited", {
                                        count: characterCount(FULL_TEXT_LIMIT),
                                      })}
                                    </p>
                                  )}
                                </>
                              )}
                            </details>
                          </>
                        )}
                      </>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
          <div className="sr-only" role="status" aria-live="polite">
            {announcement}
          </div>
        </>
      )}
    </section>
  );
}
