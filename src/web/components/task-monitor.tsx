import React, { useLayoutEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, Clock3, FileCode2, Maximize2 } from "lucide-react";
import type {
  MonitorExecution,
  TaskMonitorView,
  TaskView,
  TokenUsage,
} from "../../shared/contracts";
import { useTaskMonitor } from "../api";
import { formatToken } from "../tokens";
import { useI18n } from "../i18n";
import { monitorMessages as m } from "../i18n/monitor.messages";
import { presentError } from "../presentation";
import { Avatar, DialogCloseButton, DialogHeader, DisclosureIcon } from "./ui";
import "./task-monitor.css";

function TokenValue({ value }: { value: number }) {
  const { locale } = useI18n();
  const compact = formatToken(value, locale)!;
  const full = value.toLocaleString(locale);
  return (
    <span
      className="task-monitor-token"
      title={full}
      data-compact={compact}
      data-exact={full}
    >
      <span aria-hidden="true">{compact}</span>
      <span className="sr-only">{full}</span>
    </span>
  );
}
const rate = (value: number | null | undefined, locale: string, unknown: string) =>
  value == null ? unknown : `${value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const duration = (value: number, locale: string, t: ReturnType<typeof useI18n>["t"]) => {
  const seconds = Math.max(0, Math.floor(value / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const n = (v: number) => v.toLocaleString(locale);
  if (hours) return t(m, "durationHours", { hours: n(hours), minutes: n(minutes % 60) });
  if (minutes) return t(m, "durationMinutes", { minutes: n(minutes), seconds: n(seconds % 60) });
  return t(m, "durationSeconds", { seconds: n(seconds) });
};
const clock = (value: string, locale: string) =>
  new Date(value).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

function Status({ value }: { value: MonitorExecution["status"] }) {
  const { t } = useI18n();
  return (
    <span className={`task-monitor-status ${value}`}>
      <i aria-hidden="true" />
      {t(m, value)}
    </span>
  );
}
function AgentIdentity({ row }: { row: MonitorExecution }) {
  return (
    <div className="task-monitor-identity">
      <Avatar seed={row.id} small />
      <span>
        <b>{row.name}</b>
        <small>
          <span>{row.model}</span>
          <Status value={row.status} />
        </small>
      </span>
    </div>
  );
}
function UsageValues({ usage }: { usage: TokenUsage }) {
  const { t, locale } = useI18n();
  return (
    <dl className="task-monitor-values">
      <div>
        <dt>{t(m, "input")}</dt>
        <dd data-field="input">
          <TokenValue value={usage.inputTotal} />
        </dd>
      </div>
      <div>
        <dt>{t(m, "output")}</dt>
        <dd data-field="output">
          <TokenValue value={usage.output} />
        </dd>
      </div>
      <div>
        <dt>{t(m, "cacheRead")}</dt>
        <dd data-field="read">
          <TokenValue value={usage.cacheRead} />
        </dd>
      </div>
      <div>
        <dt>{t(m, "cacheWrite")}</dt>
        <dd data-field="write">
          <TokenValue value={usage.cacheWrite} />
        </dd>
      </div>
      <div>
        <dt>{t(m, "hitRate")}</dt>
        <dd data-field="rate">{rate(usage.hitRate, locale, t(m, "notCalculable"))}</dd>
      </div>
    </dl>
  );
}
function MissingState({
  title,
  data,
}: {
  title: string;
  data: TaskMonitorView;
}) {
  const { t, locale } = useI18n();
  const copy =
    data.state === "not_started"
      ? {
          title: t(m, "noUsage"),
          body: t(m, "noUsageBody"),
        }
      : data.state === "waiting"
        ? {
            title: t(m, "waitingUsage"),
            body: t(m, "waitingBody"),
          }
        : {
            title: t(m, "usageMissing"),
            body: t(m, "missingBody"),
          };
  return (
    <div className="task-monitor-empty" data-state={data.state}>
      <div className="task-monitor-empty-message">
        <h2>{copy.title}</h2>
        <p>{copy.body}</p>
      </div>
      {!!data.executions.length && (
        <section
          className="task-monitor-empty-members"
          aria-label={t(m, "participants")}
        >
          <h3>
            {t(m, "participants")} <span>{data.executions.length.toLocaleString(locale)}</span>
          </h3>
          <div>
            {data.executions.map((row) => (
              <AgentIdentity key={row.id} row={row} />
            ))}
          </div>
        </section>
      )}
      {!data.executions.length && (
        <p className="task-monitor-empty-task">{title}</p>
      )}
    </div>
  );
}
function Ledger({ data }: { data: TaskMonitorView }) {
  const { t, locale } = useI18n();
  const usage = data.usage!;
  const rows = [...data.executions].sort(
    (a, b) => (b.usage?.total ?? -1) - (a.usage?.total ?? -1),
  );
  const max = Math.max(...rows.map((row) => row.usage?.total ?? 0), 1);
  const incomplete = rows.filter((row) => row.incomplete).length;
  return (
    <div className="task-monitor-ledger">
      {data.state === "partial" && (
        <p className="task-monitor-coverage-note">
          {incomplete > 0 &&
            t(m, "incomplete", { count: incomplete.toLocaleString(locale) })}
          {t(m, "coverage", { recorded: data.coverage.recorded.toLocaleString(locale), total: data.coverage.total.toLocaleString(locale) })}
        </p>
      )}
      <div className="task-monitor-ledger-grid">
        <aside className="task-monitor-task" aria-label={t(m, "taskTotal")}>
          <span>{data.state === "partial" ? t(m, "recordedPart") : t(m, "wholeTask")}</span>
          <strong data-total={usage.total}>
            <TokenValue value={usage.total} />
            <small>Token</small>
          </strong>
          <dl>
            <div>
              <dt>{t(m, "input")}</dt>
              <dd>
                <TokenValue value={usage.inputTotal} />
              </dd>
            </div>
            <div>
              <dt>{t(m, "output")}</dt>
              <dd>
                <TokenValue value={usage.output} />
              </dd>
            </div>
            <div className="task-monitor-cache">
              <dt>{t(m, "cacheHitRate")}</dt>
              <dd>{rate(usage.hitRate, locale, t(m, "notCalculable"))}</dd>
            </div>
            <div>
              <dt>{t(m, "cacheRead")}</dt>
              <dd>
                <TokenValue value={usage.cacheRead} />
              </dd>
            </div>
            <div>
              <dt>{t(m, "cacheWrite")}</dt>
              <dd>
                <TokenValue value={usage.cacheWrite} />
              </dd>
            </div>
          </dl>
        </aside>
        <div className="task-monitor-agents" aria-label={t(m, "agentUsage")}>
          {rows.map((row) => (
            <article
              className="task-monitor-agent"
              key={row.id}
              data-agent={row.id}
            >
              <div className="task-monitor-agent-heading">
                <AgentIdentity row={row} />
                <strong data-value={row.usage?.total ?? "unknown"}>
                  {row.usage ? (
                    <TokenValue value={row.usage.total} />
                  ) : (
                    t(m, "notRecorded")
                  )}
                  {row.usage && <small>Token</small>}
                </strong>
              </div>
              {row.usage && (
                <>
                  <div
                    className="task-monitor-track"
                    role="img"
                    aria-label={t(m, "agentTotal", { name: row.name, total: row.usage.total.toLocaleString(locale) })}
                  >
                    <span
                      style={{ width: `${(row.usage.total / max) * 100}%` }}
                    />
                  </div>
                  <UsageValues usage={row.usage} />
                </>
              )}
              {!row.usage && (
                <p className="task-monitor-missing-row">
                  {row.usageStatus === "waiting" ? t(m, "waiting") : t(m, "usageMissing")}
                </p>
              )}
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
function fileNotes(note: string, t: ReturnType<typeof useI18n>["t"]): string {
  return note.split("；").map((part) => {
    const integration = /^无法确认整合 (\S+) 的文件边界$/.exec(part);
    if (integration) return t(m, "integrationBoundary", { sha: integration[1]! });
    if (part === "工作区不可用，整合后的新变更无法确认") return t(m, "workspaceUnavailable");
    if (part === "工作区或任务起点不可用，无法确认文件变更") return t(m, "baselineUnavailable");
    if (part === "无法读取任务工作区，文件清单不可提供") return t(m, "workspaceUnreadable");
    return part;
  }).join(t(m, "noteSeparator"));
}
function DetailSections({ data }: { data: TaskMonitorView }) {
  const { t, locale } = useI18n();
  const { delivery } = data;
  return (
    <details className="task-monitor-secondary" data-group="details">
      <summary>
        <DisclosureIcon />
        {t(m, "executionDelivery")}
        <small>{t(m, "detailsSubtitle")}</small>
      </summary>
      <div className="task-monitor-secondary-content">
        <p className="task-monitor-convention">
          {t(m, "convention")}
        </p>
        <section aria-labelledby="task-monitor-context-title">
          <div className="task-monitor-detail-heading">
            <h3 id="task-monitor-context-title">{t(m, "contextExecution")}</h3>
            <span>
              {t(m, "sampled", { time: clock(data.sampledAt, locale) })}
              <i aria-hidden="true" />
              {t(m, "elapsedNote")}
            </span>
          </div>
          {data.executions.some((row) => row.usage || row.context) ? (
            <table className="task-monitor-context-table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Reasoning</th>
                  <th>{t(m, "contextUsage")}</th>
                  <th>{t(m, "compactions")}</th>
                  <th>{t(m, "stepElapsed")}</th>
                </tr>
              </thead>
              <tbody>
                {data.executions.map((row) => {
                  const percent = row.context?.percent;
                  return (
                    <tr key={row.id}>
                      <td data-label="Agent">{row.name}</td>
                      <td data-label="Reasoning">
                        {row.usage?.reasoning == null ? (
                          t(m, "notProvided")
                        ) : (
                          <TokenValue value={row.usage.reasoning} />
                        )}
                      </td>
                      <td data-label={t(m, "contextUsage")}>
                        <div
                          className={`task-monitor-context ${percent != null && percent >= 85 ? "high" : ""}`}
                        >
                          <div>
                            <strong>
                              {percent == null
                                ? row.context
                                  ? t(m, "usageUnknown")
                                  : t(m, "notRecorded")
                                : `${percent.toLocaleString(locale, { maximumFractionDigits: 0 })}%`}
                            </strong>
                            {row.context?.tokens != null && (
                              <span>
                                <TokenValue value={row.context.tokens} /> /{" "}
                                <TokenValue value={row.context.window} />
                              </span>
                            )}
                          </div>
                          {percent != null && (
                            <div className="task-monitor-context-track">
                              <span style={{ width: `${percent}%` }} />
                            </div>
                          )}
                        </div>
                      </td>
                      <td data-label={t(m, "compactions")}>
                        {row.compactions == null
                          ? t(m, "notRecorded")
                          : t(m, "compactionCount", { count: row.compactions.toLocaleString(locale) })}
                      </td>
                      <td data-label={t(m, "stepElapsed")}>
                        <p>{row.currentStep ?? t(m, "notRecorded")}</p>
                        <small>
                          {duration(row.elapsedMs, locale, t)}
                          {row.finishedAt ? t(m, "lastRecorded") : t(m, "inProgress")}
                        </small>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="task-monitor-missing">
              {data.state === "not_started"
                ? t(m, "noContextYet")
                : t(m, "noContext")}
            </p>
          )}
          <p className="task-monitor-note">
            {t(m, "contextNote")}
          </p>
        </section>
        <section className="task-monitor-delivery">
          <div className="task-monitor-detail-heading">
            <h3>{t(m, "delivery")}</h3>
            <span
              className={`task-monitor-delivery-status ${delivery.status === "completed" ? "complete" : ""}`}
            >
              {delivery.status === "completed"
                ? t(m, "accepted")
                : delivery.status === "queued"
                  ? t(m, "notStarted")
                  : t(m, "awaitingAcceptance")}
            </span>
          </div>
          <div className="task-monitor-delivery-columns">
            <div>
              <h4>
                {t(m, "changedFiles")} <span>{t(m, "fileCount", { count: delivery.files.length.toLocaleString(locale) })}</span>
              </h4>
              {delivery.files.length ? (
                <ul className="task-monitor-files">
                  {delivery.files.map((file) => (
                    <li key={`${file.source}:${file.path}`}>
                      <FileCode2 size={15} aria-hidden="true" />
                      <span>{file.path}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="task-monitor-missing">
                  {delivery.filesComplete
                    ? t(m, "noFiles")
                    : delivery.filesNote ? fileNotes(delivery.filesNote, t) : t(m, "filesUnavailable")}
                </p>
              )}
              {!!delivery.files.length && !delivery.filesComplete && (
                <p className="task-monitor-note">
                  {delivery.filesNote && fileNotes(delivery.filesNote, t)}
                </p>
              )}
            </div>
            <div>
              <h4>
                {t(m, "testsAcceptance")} <span>{t(m, "checkCount", { count: delivery.checks.length.toLocaleString(locale) })}</span>
              </h4>
              {delivery.checks.length ? (
                <ul className="task-monitor-checks">
                  {delivery.checks.map((check) => {
                    const current =
                      check.codeSha != null &&
                      check.codeSha === delivery.currentSha &&
                      check.goalRevision === delivery.goalRevision;
                    return (
                      <li
                        key={check.id}
                        className={check.exitCode === 0 ? "" : "failed"}
                      >
                        {check.exitCode === 0 ? (
                          <Check size={15} aria-hidden="true" />
                        ) : (
                          <Clock3 size={15} aria-hidden="true" />
                        )}
                        <span>
                          {check.name} ·{" "}
                          {check.exitCode === 0 ? t(m, "passed") : t(m, "failedCheck")}
                          <small>
                            {current
                              ? t(m, "currentVersion")
                              : check.codeSha == null
                                ? t(m, "versionMissing")
                                : t(m, "historicalVersion", { sha: check.codeSha.slice(0, 10) })}
                          </small>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="task-monitor-missing">{t(m, "noChecks")}</p>
              )}
              {delivery.result && (
                <p className="task-monitor-result">
                  {t(m, "deliverySummary")} {delivery.result.summary}
                </p>
              )}
              {!delivery.result && (
                <p className="task-monitor-note">
                  {t(m, "deliveryNote")}
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </details>
  );
}
function DialogBody({ data }: { data: TaskMonitorView }) {
  const hasUsage = data.usage != null;
  return (
    <>
      {hasUsage ? (
        <Ledger data={data} />
      ) : (
        <MissingState title={data.title} data={data} />
      )}
      {(hasUsage || data.executions.length > 0) && <DetailSections data={data} />}
    </>
  );
}

export function TaskMonitor({ task }: { task: TaskView }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const query = useTaskMonitor(task.id, open);
  useLayoutEffect(() => {
    if (!open) return;
    // Radix updates the active dismissable layer after this dialog mounts.
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", dismissOnEscape, true);
    return () => window.removeEventListener("keydown", dismissOnEscape, true);
  }, [open]);
  return (
    <section className="detail-section task-monitor-entry">
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild>
          <button
            type="button"
            className="section-toggle"
            aria-label={t(m, "title")}
          >
            <DisclosureIcon />
            {t(m, "title")}
            <span>
              {t(m, "expand")} <Maximize2 size={13} aria-hidden="true" />
            </span>
          </button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="task-monitor-overlay" />
          <div className="task-monitor-stage">
            <Dialog.Content
              className={`task-monitor-dialog ${query.data?.usage == null && !query.isPending && !query.error ? "has-no-usage" : ""}`}
              aria-describedby="task-monitor-description"
            >
              <DialogHeader className="task-monitor-dialog-header" title={<Dialog.Title>{t(m, "title")}</Dialog.Title>}>
                <Dialog.Close asChild>
                  <DialogCloseButton className="task-monitor-close" label={t(m, "close")} />
                </Dialog.Close>
              </DialogHeader>
              <div className="task-monitor-scroll">
                <Dialog.Description id="task-monitor-description" className="task-monitor-description">
                  {task.title} · {t(m, "dialogDescription")}
                </Dialog.Description>
                {query.isPending ? (
                  <p className="task-monitor-loading">{t(m, "loading")}</p>
                ) : query.error ? (
                  <p className="task-monitor-error">
                    {t(m, "loadFailed")} {presentError(locale, query.error)}
                  </p>
                ) : query.data ? (
                  <DialogBody data={query.data} />
                ) : null}
              </div>
            </Dialog.Content>
          </div>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
