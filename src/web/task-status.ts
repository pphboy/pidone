import type { Task } from "../shared/contracts";

export const statusText: Record<Task["status"], string> = {
  queued: "待开始",
  running: "执行中",
  pausing: "正在暂停",
  paused: "已暂停",
  failed: "需处理",
  completed: "已完成",
};

export function boardColumn(task: Task): "queued" | "active" | "completed" {
  if (task.status === "completed") return "completed";
  const started = task.implementationStarted ?? (task.status !== "queued");
  return started ? "active" : "queued";
}

export function taskCardStatusText(task: Task): string {
  return task.status === "running" && boardColumn(task) === "queued"
    ? statusText.queued
    : statusText[task.status];
}
