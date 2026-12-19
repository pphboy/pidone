import { memo, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Clock3 } from "lucide-react";
import type { TaskElapsed as TaskElapsedData } from "../../shared/contracts";
import { useI18n } from "../i18n";
import { elapsedMessages as m } from "../i18n/elapsed.messages";
import {
  elapsedClock,
  elapsedDuration,
  getTaskElapsedNow,
  isTaskElapsedRunning,
  readTaskElapsed,
  subscribeTaskElapsed,
} from "../task-elapsed";

/**
 * The only live part of a readout. A tick re-renders this component rather
 * than the board, detail or evolution layout around it.
 */
function useElapsedNow(active: boolean): number {
  const subscribe = useCallback(
    (listener: () => void) => active ? subscribeTaskElapsed(listener) : () => {},
    [active],
  );
  const snapshot = useCallback(() => active ? getTaskElapsedNow() : 0, [active]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

function TimingExplanation({ duration, historical, ...props }: {
  duration: string;
  historical: boolean;
} & React.ComponentPropsWithoutRef<"button">) {
  const { t } = useI18n();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const pinned = useRef(false);
  const [anchor, setAnchor] = useState<{ center: number; edge: number; above: boolean } | null>(null);
  const show = (button: HTMLButtonElement) => {
    const rect = button.getBoundingClientRect();
    const above = rect.bottom + 100 > window.innerHeight;
    setAnchor({ center: rect.left + rect.width / 2, edge: above ? window.innerHeight - rect.top : rect.bottom, above });
  };
  useEffect(() => {
    if (!anchor) return;
    const hide = () => { pinned.current = false; setAnchor(null); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.activeElement !== trigger.current) return;
      event.preventDefault();
      hide();
    };
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !trigger.current?.parentElement?.contains(event.target)) hide();
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", hide);
    const context = trigger.current?.closest(".drawer-context");
    context?.addEventListener("scroll", hide);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", hide);
      context?.removeEventListener("scroll", hide);
    };
  }, [anchor]);
  return <span className="task-timing-help"
    onPointerLeave={() => {
      if (!pinned.current && !trigger.current?.matches(":focus-visible")) setAnchor(null);
    }}>
    <button {...props} ref={trigger} type="button" aria-label={`${t(m, "label")}: ${duration}`} aria-describedby={id}
      onPointerEnter={event => { if (event.pointerType !== "touch") show(event.currentTarget); }}
      onFocus={event => { if (event.currentTarget.matches(":focus-visible")) show(event.currentTarget); }}
      onBlur={() => { pinned.current = false; setAnchor(null); }}
      onClick={event => {
        if (pinned.current) { pinned.current = false; setAnchor(null); }
        else { pinned.current = true; show(event.currentTarget); }
      }}>
      <Clock3 aria-hidden="true" />
      <span data-elapsed-value>{duration}</span>
    </button>
    <span id={id} className="task-timing-tooltip" role="tooltip" hidden={!anchor} style={anchor ? {
      left: `clamp(8px, ${anchor.center}px - var(--timing-tip-width) / 2, 100vw - var(--timing-tip-width) - 8px)`,
      [anchor.above ? "bottom" : "top"]: anchor.edge,
    } : undefined}>
      <strong>{t(m, "label")}</strong>
      {t(m, historical ? "historicalRule" : "rule")}
    </span>
  </span>;
}

/**
 * Shared readout used by the board card, evolution sign and task detail.
 * Compact surfaces stay absent when there is no recorded duration; the detail
 * keeps the two distinct empty states visible. No live region is used, so a
 * per-second change never steals focus or interrupts log reading.
 */
export const TaskElapsed = memo(function TaskElapsed({
  taskId,
  elapsed,
  variant = "compact",
}: {
  taskId: string;
  elapsed: TaskElapsedData | undefined;
  variant?: "compact" | "detail";
}) {
  const { locale, t } = useI18n();
  const now = useElapsedNow(isTaskElapsedRunning(elapsed));
  const reading = readTaskElapsed(elapsed, now);
  const recorded = reading.state === "recorded";
  if (!recorded && variant === "compact") return null;
  const duration = recorded ? elapsedDuration(reading.milliseconds!, locale) : t(m, reading.state === "not-started" ? "notStarted" : "notRecorded");
  const summary = recorded
    ? t(m, "summary", { label: t(m, "label"), duration, pauseNote: t(m, "pauseNote") })
    : `${t(m, "label")} · ${duration}`;
  if (variant === "detail") {
    return (
      <TimingExplanation duration={duration} historical={reading.state === "not-recorded"}
        className="task-elapsed task-elapsed-detail"
        data-role="task-elapsed"
        data-task-id={taskId}
        data-elapsed-variant="detail"
        data-elapsed-state={reading.state}
        data-elapsed-running={String(reading.running)}
        {...(recorded ? { "data-elapsed-seconds": String(reading.seconds) } : {})}
      />
    );
  }
  return (
    <span
      className="task-elapsed"
      data-role="task-elapsed"
      data-task-id={taskId}
      data-elapsed-variant="compact"
      data-elapsed-state={reading.state}
      data-elapsed-running={String(reading.running)}
      {...(recorded ? { "data-elapsed-seconds": String(reading.seconds) } : {})}
      title={summary}
    >
      <Clock3 aria-hidden="true" />
      <span className="sr-only">{summary}</span>
      <span data-elapsed-value aria-hidden="true">{elapsedClock(reading.milliseconds!)}</span>
    </span>
  );
});
