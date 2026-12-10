import { memo, useCallback, useSyncExternalStore } from "react";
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
      <span
        className="task-elapsed task-elapsed-detail"
        data-role="task-elapsed"
        data-task-id={taskId}
        data-elapsed-variant="detail"
        data-elapsed-state={reading.state}
        data-elapsed-running={String(reading.running)}
        {...(recorded ? { "data-elapsed-seconds": String(reading.seconds) } : {})}
        title={summary}
      >
        <Clock3 aria-hidden="true" />
        <span className="task-elapsed-caption">{t(m, "label")}</span>
        <span data-elapsed-value>{duration}</span>
        {recorded && <span className="sr-only">, {t(m, "pauseNote")}</span>}
      </span>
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
