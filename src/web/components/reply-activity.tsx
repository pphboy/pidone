import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { ReplyActivity, ReplyActivityKind, ReplyTool } from "../../shared/contracts";
import { defineMessages, translate, useI18n, type Locale } from "../i18n";

type Activity = Omit<ReplyActivity, "message">;
const messages = defineMessages({
  read: "读取", write: "编辑", command: "运行命令", search: "搜索", other: "工具",
  started: "开始处理", tool_start: "正在{tool}", tool_end: "{tool}完成", tool_error: "{tool}遇到问题",
  text: "正在回复", completed: "回复完成", paused: "已停止", failed: "回复失败",
  model_waiting: "模型接口暂不可用（503），等待自动重试", model_recovered: "模型接口已恢复，继续执行",
  waiting: "等待执行动态", unknown: "未知", log: "本轮公开执行日志",
}, {
  read: "Read", write: "Edit", command: "Command", search: "Search", other: "Tool",
  started: "Started", tool_start: "{tool} in progress", tool_end: "{tool} completed", tool_error: "{tool} encountered a problem",
  text: "Responding", completed: "Reply completed", paused: "Stopped", failed: "Reply failed",
  model_waiting: "Model API unavailable (503), waiting to retry automatically", model_recovered: "Model API recovered, continuing execution",
  waiting: "Waiting for activity", unknown: "Unknown", log: "Public activity for this reply",
});
function label(event: Activity["events"][number], locale: Locale): string {
  const tool: ReplyTool = event.tool ?? "other";
  const kind: ReplyActivityKind = event.kind;
  return translate(locale, messages, kind, { tool: translate(locale, messages, tool) });
}

export function ReplyActivityLine({ activity }: { activity: Activity }) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [transition, setTransition] = useState<{ previous: string; current: string; sequence: number } | null>(null);
  const previous = useRef({ id: activity.id, count: activity.events.length, text: activity.events.length ? label(activity.events.at(-1)!, locale) : t(messages, "waiting") });
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  const latest = activity.events.at(-1);
  const current = latest ? label(latest, locale) : t(messages, "waiting");
  useLayoutEffect(() => {
    const last = previous.current;
    if (last.id === activity.id && last.count > 0 && activity.events.length > last.count && activity.status === "running") {
      setTransition({ previous: last.text, current, sequence: activity.events.length });
    } else if (activity.status !== "running" || last.id !== activity.id) {
      setTransition(null);
    }
    previous.current = { id: activity.id, count: activity.events.length, text: current };
    if (list.current && following.current) list.current.scrollTop = list.current.scrollHeight;
  }, [activity.id, activity.events.length, activity.status, current, open]);
  const priorStatus = useRef(activity.status);
  useEffect(() => {
    if (priorStatus.current === "running" && activity.status !== "running") setOpen(false);
    priorStatus.current = activity.status;
  }, [activity.status]);
  return <div className="reply-activity" data-status={activity.status} data-model-waiting={latest?.kind === "model_waiting" || undefined}>
    <button type="button" className="reply-activity-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="reply-activity-dot" aria-hidden="true" />
      <span className="reply-activity-level">Thinking: {activity.thinkingLevel ?? t(messages, "unknown")}</span>
      <span className="reply-activity-separator" aria-hidden="true" />
      <span className="reply-activity-slot" role="status">
        {transition && transition.current === current && activity.status === "running" ? <React.Fragment key={transition.sequence}>
          <span className="reply-activity-old" aria-hidden="true">{transition.previous}</span><span className="reply-activity-new">{current}</span>
        </React.Fragment> : <span>{current}</span>}
      </span>
      <ChevronRight className="reply-activity-chevron" aria-hidden="true" />
    </button>
    {open && <ol className="reply-activity-list" aria-label={t(messages, "log")} tabIndex={0} ref={list} onScroll={(event) => {
      const el = event.currentTarget;
      following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    }}>{activity.events.map((event, index) => <li key={index}>{label(event, locale)}</li>)}</ol>}
  </div>;
}
