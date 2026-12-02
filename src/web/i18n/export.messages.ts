import { defineMessages } from "./index";

export const exportMessages = defineMessages({
  choose: "仅选当前结果", all: "恢复全选",
  matched: "匹配 {count} 个任务", selected: "已选 {count} 个任务", download: "导出 ZIP",
  noMatches: "没有匹配的任务。试试其他关键词。", noTasks: "当前项目没有可导出的任务。",
  pending: "正在导出…", loading: "正在读取任务…", scope: "导出当前项目的 Task 执行记录，用于分析和优化 Harness。",
}, {
  choose: "Select matches only", all: "Select all",
  matched: "{count} matching", selected: "{count} selected", download: "Export ZIP",
  noMatches: "No matches. Try a different search term.", noTasks: "This project has no tasks to export.",
  pending: "Exporting…", loading: "Loading tasks…", scope: "Export task execution records to analyze and improve this project’s Harness.",
});
