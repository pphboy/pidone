import type { Task } from "../shared/contracts";

export const statusText: Record<Task["status"], string> = {
  queued: "待开始",
  running: "执行中",
  pausing: "正在暂停",
  paused: "已暂停",
  failed: "需处理",
  completed: "已完成",
};
