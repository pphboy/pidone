import type { Task } from "../shared/contracts";
import { translate, type Locale } from "./i18n";
import { workspaceMessages } from "./i18n/workspace.messages";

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

export function localizedStatus(status: Task["status"], locale: Locale = "zh-CN"): string {
  return translate(locale, workspaceMessages, status);
}

export function taskCardStatusText(task: Task, locale: Locale = "zh-CN"): string {
  return localizedStatus(task.status === "running" && boardColumn(task) === "queued" ? "queued" : task.status, locale);
}
