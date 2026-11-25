import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { ReplyActivity, ReplyActivityKind, ReplyTool } from "../../shared/contracts";

type Activity = Omit<ReplyActivity, "message">;
const tools: Record<ReplyTool, string> = { read: "读取", write: "编辑", command: "运行命令", search: "搜索", other: "工具" };
function label(event: Activity["events"][number]): string {
  const tool = tools[event.tool ?? "other"];
  const labels: Record<ReplyActivityKind, string> = {
    started: "开始处理", tool_start: `正在${tool}`, tool_end: `${tool}完成`,
    tool_error: `${tool}遇到问题`, text: "正在回复", completed: "回复完成", paused: "已停止", failed: "回复失败",
  };
  return labels[event.kind];
}

export function ReplyActivityLine({ activity }: { activity: Activity }) {
  const [open, setOpen] = useState(false);
  const [transition, setTransition] = useState<{ previous: string; current: string; sequence: number } | null>(null);
  const previous = useRef({ id: activity.id, count: activity.events.length, text: activity.events.length ? label(activity.events.at(-1)!) : "等待执行动态" });
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  const latest = activity.events.at(-1);
  const current = latest ? label(latest) : "等待执行动态";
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
  return <div className="reply-activity" data-status={activity.status}>
    <button type="button" className="reply-activity-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="reply-activity-dot" aria-hidden="true" />
      <span className="reply-activity-level">Thinking: {activity.thinkingLevel ?? "未知"}</span>
      <span className="reply-activity-separator" aria-hidden="true" />
      <span className="reply-activity-slot">
        {transition && transition.current === current && activity.status === "running" ? <React.Fragment key={transition.sequence}>
          <span className="reply-activity-old" aria-hidden="true">{transition.previous}</span><span className="reply-activity-new">{current}</span>
        </React.Fragment> : <span>{current}</span>}
      </span>
      <ChevronRight className="reply-activity-chevron" aria-hidden="true" />
    </button>
    {open && <ol className="reply-activity-list" aria-label="本轮公开执行日志" tabIndex={0} ref={list} onScroll={(event) => {
      const el = event.currentTarget;
      following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    }}>{activity.events.map((event, index) => <li key={index}>{label(event)}</li>)}</ol>}
  </div>;
}
