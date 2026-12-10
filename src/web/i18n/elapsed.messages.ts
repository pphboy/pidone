import { defineMessages } from "./index";

export const elapsedMessages = defineMessages({
  label: "累计执行时长",
  pauseNote: "暂停不计",
  summary: "{label}：{duration}（{pauseNote}）",
  rule: "后台开始准备即计时，暂停不计。",
  historicalRule: "这项历史任务没有可用的计时记录。",
  notStarted: "尚未开始",
  notRecorded: "未记录",
  hours: "{hours}小时",
  minutes: "{minutes}分",
  seconds: "{seconds}秒",
}, {
  label: "Cumulative run time",
  pauseNote: "Pauses excluded",
  summary: "{label}: {duration} ({pauseNote})",
  rule: "Timing starts when background preparation begins; pauses are excluded.",
  historicalRule: "This historical task has no timing record.",
  notStarted: "Not started",
  notRecorded: "Not recorded",
  hours: "{hours} hr",
  minutes: "{minutes} min",
  seconds: "{seconds} sec",
});
