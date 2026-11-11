import React, { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, Clock3, FileCode2, Maximize2, X } from "lucide-react";
import type {
  MonitorExecution,
  TaskMonitorView,
  TaskView,
  TokenUsage,
} from "../../shared/contracts";
import { useTaskMonitor } from "../api";
import { formatToken } from "../tokens";
import { Avatar } from "./ui";
import "./task-monitor.css";

const exact = (value: number) => value.toLocaleString("en-US");
function TokenValue({ value }: { value: number }) {
  const compact = formatToken(value)!;
  const full = exact(value);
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
const rate = (value: number | null | undefined) =>
  value == null ? "不可计算" : `${value.toFixed(1)}%`;
const statusText: Record<MonitorExecution["status"], string> = {
  running: "执行中",
  completed: "已完成",
  paused: "已暂停",
  failed: "需处理",
};
const duration = (value: number) => {
  const seconds = Math.max(0, Math.floor(value / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours) return `${hours} 小时 ${minutes % 60} 分`;
  if (minutes) return `${minutes} 分 ${seconds % 60} 秒`;
  return `${seconds} 秒`;
};
const clock = (value: string) =>
  new Date(value).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

function Status({ value }: { value: MonitorExecution["status"] }) {
  return (
    <span className={`task-monitor-status ${value}`}>
      <i aria-hidden="true" />
      {statusText[value]}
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
  return (
    <dl className="task-monitor-values">
      <div>
        <dt>输入（含缓存）</dt>
        <dd data-field="input">
          <TokenValue value={usage.inputTotal} />
        </dd>
      </div>
      <div>
        <dt>输出（含推理）</dt>
        <dd data-field="output">
          <TokenValue value={usage.output} />
        </dd>
      </div>
      <div>
        <dt>缓存读取</dt>
        <dd data-field="read">
          <TokenValue value={usage.cacheRead} />
        </dd>
      </div>
      <div>
        <dt>缓存写入</dt>
        <dd data-field="write">
          <TokenValue value={usage.cacheWrite} />
        </dd>
      </div>
      <div>
        <dt>命中率</dt>
        <dd data-field="rate">{rate(usage.hitRate)}</dd>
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
  const copy =
    data.state === "not_started"
      ? {
          title: "尚未产生用量",
          body: "Task 开始执行后，模型回传的 Token 用量会显示在这里。",
        }
      : data.state === "waiting"
        ? {
            title: "等待用量回传",
            body: "已开始采集，首次模型用量回传后显示，不预估增长。",
          }
        : {
            title: "用量未记录",
            body: "此 Task 未保存 Token 与缓存数据；已知参与成员仍保留。",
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
          aria-label="参与 Agent"
        >
          <h3>
            参与 Agent <span>{data.executions.length}</span>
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
            `${incomplete} 个执行采样不完整，已保留最后成功记录；`}
          已记录 {data.coverage.recorded} / {data.coverage.total} 位成员，合计与命中率只覆盖已记录部分。
        </p>
      )}
      <div className="task-monitor-ledger-grid">
        <aside className="task-monitor-task" aria-label="任务合计">
          <span>{data.state === "partial" ? "已记录部分" : "整个 Task"}</span>
          <strong data-total={usage.total}>
            <TokenValue value={usage.total} />
            <small>Token</small>
          </strong>
          <dl>
            <div>
              <dt>输入（含缓存）</dt>
              <dd>
                <TokenValue value={usage.inputTotal} />
              </dd>
            </div>
            <div>
              <dt>输出（含推理）</dt>
              <dd>
                <TokenValue value={usage.output} />
              </dd>
            </div>
            <div className="task-monitor-cache">
              <dt>缓存命中率</dt>
              <dd>{rate(usage.hitRate)}</dd>
            </div>
            <div>
              <dt>缓存读取</dt>
              <dd>
                <TokenValue value={usage.cacheRead} />
              </dd>
            </div>
            <div>
              <dt>缓存写入</dt>
              <dd>
                <TokenValue value={usage.cacheWrite} />
              </dd>
            </div>
          </dl>
        </aside>
        <div className="task-monitor-agents" aria-label="各 Agent 用量">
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
                    "未记录"
                  )}
                  {row.usage && <small>Token</small>}
                </strong>
              </div>
              {row.usage && (
                <>
                  <div
                    className="task-monitor-track"
                    role="img"
                    aria-label={`${row.name} 总 Token ${row.usage.total}`}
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
                  {row.usageStatus === "waiting" ? "等待回传" : "用量未记录"}
                </p>
              )}
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
function DetailSections({ data }: { data: TaskMonitorView }) {
  const { delivery } = data;
  return (
    <details className="task-monitor-secondary" data-group="details">
      <summary>
        执行与交付
        <small>上下文、Reasoning、步骤、文件与验收</small>
      </summary>
      <div className="task-monitor-secondary-content">
        <p className="task-monitor-convention">
          统计当前 Task 的全部 TaskLead 与 Workers，含已完成成员。输入含缓存读写，Reasoning 已含于输出。命中率 = Σ缓存读取 / Σ输入。
        </p>
        <section aria-labelledby="task-monitor-context-title">
          <div className="task-monitor-detail-heading">
            <h3 id="task-monitor-context-title">上下文与执行</h3>
            <span>
              采样 {clock(data.sampledAt)}
              <i aria-hidden="true" />
              经过时间含等待与暂停
            </span>
          </div>
          {data.executions.some((row) => row.usage || row.context) ? (
            <table className="task-monitor-context-table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Reasoning</th>
                  <th>上下文占用</th>
                  <th>压缩</th>
                  <th>当前步骤 / 经过时间</th>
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
                          "未提供"
                        ) : (
                          <TokenValue value={row.usage.reasoning} />
                        )}
                      </td>
                      <td data-label="上下文占用">
                        <div
                          className={`task-monitor-context ${percent != null && percent >= 85 ? "high" : ""}`}
                        >
                          <div>
                            <strong>
                              {percent == null
                                ? row.context
                                  ? "占用未知"
                                  : "未记录"
                                : `${percent.toFixed(0)}%`}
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
                      <td data-label="压缩">
                        {row.compactions == null
                          ? "未记录"
                          : `${row.compactions} 次`}
                      </td>
                      <td data-label="当前步骤 / 经过时间">
                        <p>{row.currentStep ?? "未记录"}</p>
                        <small>
                          {duration(row.elapsedMs)}
                          {row.finishedAt ? "，最后记录" : "，进行中"}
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
                ? "尚未产生上下文用量。"
                : "暂无上下文用量记录。"}
            </p>
          )}
          <p className="task-monitor-note">
            上下文为各 Agent 当前或最后记录的窗口占用；Reasoning 未提供或覆盖不完整时保持未知。各 Agent 的比例不相加为 Task 比例。
          </p>
        </section>
        <section className="task-monitor-delivery">
          <div className="task-monitor-detail-heading">
            <h3>交付</h3>
            <span
              className={`task-monitor-delivery-status ${delivery.status === "completed" ? "complete" : ""}`}
            >
              {delivery.status === "completed"
                ? "已验收"
                : delivery.status === "queued"
                  ? "尚未开始"
                  : "待验收"}
            </span>
          </div>
          <div className="task-monitor-delivery-columns">
            <div>
              <h4>
                修改文件 <span>{delivery.files.length} 个</span>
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
                    ? "暂无已确认的文件变更。"
                    : delivery.filesNote ?? "文件清单不可提供。"}
                </p>
              )}
              {!!delivery.files.length && !delivery.filesComplete && (
                <p className="task-monitor-note">
                  {delivery.filesNote}
                </p>
              )}
            </div>
            <div>
              <h4>
                测试与验收 <span>{delivery.checks.length} 项</span>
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
                          {check.exitCode === 0 ? "通过" : "失败"}
                          <small>
                            {current
                              ? "当前记录版本"
                              : check.codeSha == null
                                ? "版本未记录"
                                : `历史版本 · ${check.codeSha.slice(0, 10)}`}
                          </small>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="task-monitor-missing">尚无检查记录。</p>
              )}
              {delivery.result && (
                <p className="task-monitor-result">
                  交付摘要：{delivery.result.summary}
                </p>
              )}
              {!delivery.result && (
                <p className="task-monitor-note">
                  验收状态沿用 Task 原有交付规则，此处只读展示。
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
  const [open, setOpen] = useState(false);
  const query = useTaskMonitor(task.id, open);
  return (
    <section className="detail-section task-monitor-entry" data-open={open}>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild>
          <button
            type="button"
            className="section-toggle"
            aria-label="Token 与运行数据"
          >
            Token 与运行数据
            <span>
              展开查看 <Maximize2 size={13} aria-hidden="true" />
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
              <header className="task-monitor-dialog-header">
                <div className="task-monitor-dialog-titles">
                  <Dialog.Title>Token 与运行数据</Dialog.Title>
                  <Dialog.Description id="task-monitor-description">
                    {task.title} · 当前 Task 全部 TaskLead 与 Workers
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <button
                    type="button"
                    className="task-monitor-close"
                    aria-label="关闭 Token 与运行数据"
                  >
                    <X size={20} aria-hidden="true" />
                  </button>
                </Dialog.Close>
              </header>
              <div className="task-monitor-scroll">
                {query.isPending ? (
                  <p className="task-monitor-loading">正在读取用量…</p>
                ) : query.error ? (
                  <p className="task-monitor-error">
                    读取失败：{query.error.message}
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
