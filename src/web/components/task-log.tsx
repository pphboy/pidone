import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { ChevronRight, CircleHelp, Terminal, UserRound } from "lucide-react";
import { Avatar, DisclosureIcon, Select, cn } from "./ui";
import {
  outputPreview,
  resolveLogIdentity, logIdentityName, logSummary,
  summaryPreview,
  type LogIdentity,
} from "../logs";
import type { Message, TaskEvent, TaskView } from "../../shared/contracts";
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
  onOpen?(event: TaskEvent, origin: HTMLElement): void;
  focusRequest?: LogFocusRequest | null;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(true);
  useEffect(() => { if (tabbed && visible) setOpen(true); }, [tabbed, visible]);
  // Only the current TaskLog view keeps this set: it is dropped with the
  // component on close/task switch and pruned when the data window evicts a
  // record, so virtual unmounting never silently forgets a user's choice.
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const [activeSeq, setActiveSeq] = useState<number | null>(null);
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

  const events = filterTaskEvents(task, filter, team);
  const latestSeq = events.at(-1)?.seq ?? null;
  const selectedIndex =
    selectedSeq === null
      ? -1
      : events.findIndex((event) => event.seq === selectedSeq);
  // Identity changes whenever the bounded window changes, without running on
  // every render caused by unrelated parent state.
  const seqWindow = events.length
    ? `${events[0]!.seq}:${events.at(-1)!.seq}:${events.length}`
    : "";

  const activeIndex =
    activeSeq === null
      ? -1
      : events.findIndex((event) => event.seq === activeSeq);

  const virtualizer = useVirtualizer({
    count: events.length,
    getScrollElement: () => stream.current,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    overscan: OVERSCAN_ROWS,
    getItemKey: (index) => events[index]?.seq ?? index,
    // Seed the first range at the estimated tail instead of mounting rows from
    // the top and jumping down after layout.
    initialOffset: () => events.length * ESTIMATED_ROW_HEIGHT,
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
      const seqs = new Set((team ? task.events.filter((event) => !event.data.hideFromLog) : events).map((event) => event.seq));
      let changed = false;
      const next = new Set<number>();
      for (const seq of current) {
        if (seqs.has(seq)) next.add(seq);
        else changed = true;
      }
      return changed ? next : current;
    });
  }, [seqWindow]);

  // If the focused record is evicted, return focus to the log container rather
  // than letting it fall to the page. Focus already moved elsewhere stays put.
  useEffect(() => {
    if (activeSeq === null) return;
    if (events.some((event) => event.seq === activeSeq)) return;
    setActiveSeq(null);
    const focused = document.activeElement;
    if (
      !focused ||
      focused === document.body ||
      stream.current?.contains(focused)
    )
      stream.current?.focus();
  }, [seqWindow, activeSeq]);

  // Closing the reader asks the virtual list to restore the triggering row's
  // focus. The row may need to be scrolled back into the virtual range first;
  // if it left the data window entirely, the log region is the local fallback.
  const eventsRef = useRef(events);
  eventsRef.current = events;
  useLayoutEffect(() => {
    if (!team || !focusRequest) return;
    const node = stream.current;
    if (!node) return;
    const index = eventsRef.current.findIndex(
      (event) => event.seq === focusRequest.seq,
    );
    if (index < 0) {
      node.focus({ preventScroll: true });
      return;
    }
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
      const opener = node.querySelector<HTMLElement>(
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

  // Announce actual new public events. Re-mounted rows from scrolling are not
  // new content and never reach this live region.
  const taskLatestSeq = task.events.at(-1)?.seq ?? null;
  useEffect(() => {
    if (taskLatestSeq === null) return;
    if (announcedSeq.current === null) {
      announcedSeq.current = taskLatestSeq;
      return;
    }
    if (taskLatestSeq <= announcedSeq.current) return;
    announcedSeq.current = taskLatestSeq;
    const newest = events.at(-1);
    if (!newest || newest.seq !== taskLatestSeq) return;
    setAnnouncement(
      `${logIdentityName(resolveLogIdentity(task, newest), locale)}：${summaryPreview(logSummary(newest, locale))}`,
    );
  }, [taskLatestSeq, events, task, locale]);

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
      if (!forced || !events.length) return;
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
    if (!events.length) return;
    virtualizer.scrollToIndex(events.length - 1, { align: "end" });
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
  }, [open, visible, task.id, filter, latestSeq, events.length, virtualizer, team, jump]);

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

  const setExpandedFor = (seq: number, nextOpen: boolean) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (nextOpen) next.add(seq);
      else next.delete(seq);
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
    const seq = entry ? Number(entry.dataset.seq) : Number.NaN;
    setActiveSeq(Number.isFinite(seq) ? seq : null);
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
        {t(m, "executionLog")} <span>{events.length}</span>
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
              setActiveSeq(null);
            }}
          >
            {!events.length && (
              <div className="detail-empty">{t(m, "noRecords")}</div>
            )}
            <div
              className="log-content"
              style={{ height: `${virtualizer.getTotalSize()}px` }}
            >
              {virtualizer.getVirtualItems().map((row) => {
                const event = events[row.index]!;
                const identity = resolveLogIdentity(task, event);
                const isExpanded = expanded.has(event.seq);
                const actor = event.actorId
                  ? task.executions.find(
                      (execution) => execution.id === event.actorId,
                    )
                  : undefined;
                const chat = event.data.message as Message | undefined;
                const output = event.data.output;
                const visibleOutput =
                  output &&
                  !(event.data.phase === "end" && event.data.streamed);
                const time = new Date(event.createdAt).toLocaleTimeString(
                  locale,
                  { hour12: false },
                );
                const summary = (
                  <>
                    <div className="log-meta">
                      <LogIdentityAvatar identity={identity} />
                      <strong className="log-actor">{logIdentityName(identity, locale)}</strong>
                      {!team && <span className="log-tag">{tags[event.kind]}</span>}
                      <time dateTime={event.createdAt}>{time}</time>
                    </div>
                    <div className="log-text">
                      {summaryPreview(logSummary(event, locale))}
                    </div>
                    {visibleOutput && (
                      <div className="log-output" title={output}>
                        {outputPreview(output)}
                      </div>
                    )}
                  </>
                );
                return (
                  <article
                    className={cn(
                      "log-entry",
                      event.kind === "error" && "log-error",
                      team && onOpen && "log-entry-team",
                    )}
                    key={event.seq}
                    data-index={row.index}
                    ref={virtualizer.measureElement}
                    data-seq={event.seq}
                    data-actor-id={event.actorId ?? ""}
                    style={{ transform: `translate3d(0, ${row.start}px, 0)` }}
                  >
                    {team && onOpen ? (
                      <button
                        type="button"
                        className="task-team-log-open"
                        data-open-seq={event.seq}
                        aria-current={selectedSeq === event.seq ? "true" : undefined}
                        aria-label={t(teamMessages, "openLogEntry", {
                          actor: logIdentityName(identity, locale),
                          time,
                          summary: summaryPreview(logSummary(event, locale), 120),
                        })}
                        onClick={(click) => {
                          const bounds = stream.current?.getBoundingClientRect();
                          const openerBounds = click.currentTarget.getBoundingClientRect();
                          openerScroll.current = {
                            seq: event.seq,
                            top: stream.current?.scrollTop ?? 0,
                            offset: bounds ? openerBounds.top - bounds.top : null,
                          };
                          onOpen(event, click.currentTarget);
                        }}
                      >
                        {summary}
                        <ChevronRight
                          className="task-team-log-chevron"
                          size={16}
                          aria-hidden="true"
                        />
                      </button>
                    ) : (
                      <>
                        {summary}
                        <details
                          className="log-details"
                          open={isExpanded}
                          onToggle={(toggle) =>
                            setExpandedFor(event.seq, toggle.currentTarget.open)
                          }
                        >
                          <summary><DisclosureIcon size={12} />{t(m, "executionDetails")}</summary>
                          {/* The full public body mounts only while expanded, so a
                              collapsed record carries no command/message/output
                              nodes. */}
                          {isExpanded && (
                            <>
                              {team && <span className="log-tag">{tags[event.kind]}</span>}
                              <small>
                                {event.role ?? "Runtime"} ·{" "}
                                {event.model ?? actor?.model ?? ""}{" "}
                                {event.actorId ?? ""}
                              </small>
                              <div className="log-command">{logSummary(event, locale)}</div>
                              {chat?.content && (
                                <pre className="log-message">{chat.content}</pre>
                              )}
                              {output && (
                                <pre className="log-full-output">{output}</pre>
                              )}
                            </>
                          )}
                        </details>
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
