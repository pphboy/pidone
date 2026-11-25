import { defineMessages } from "./index";

// Only exact runtime-owned strings; arbitrary summaries and diagnostics pass through.
export const runtimeMessages = defineMessages({
  "目标已确认，等待启动": "目标已确认，等待启动", "正在启动交付成果": "正在启动交付成果",
  "正在准备工程工作区": "正在准备工程工作区", "制定计划中": "制定计划中", "TaskLead 正在组织交付": "TaskLead 正在组织交付",
  "等待 Main 决定": "等待 Main 决定", "Main 决定已交回，等待任务推进": "Main 决定已交回，等待任务推进",
  "交付受阻": "交付受阻", "执行需要处理": "执行需要处理", "计划就绪，等待实施": "计划就绪，等待实施",
  "正在停止 Task 与 Workers": "正在停止 Task 与 Workers", "已暂停": "已暂停",
  "已停止，正在移入回收站": "已停止，正在移入回收站", "任务已停止并移入回收站": "任务已停止并移入回收站",
  "等待继续执行": "等待继续执行", "正在更新计划": "正在更新计划", "目标工件已更新": "目标工件已更新", "工件更新未完成": "工件更新未完成",
}, {
  "目标已确认，等待启动": "Goal confirmed; waiting to start", "正在启动交付成果": "Starting the delivered application",
  "正在准备工程工作区": "Preparing the project workspace", "制定计划中": "Planning", "TaskLead 正在组织交付": "TaskLead is organizing delivery",
  "等待 Main 决定": "Waiting for Main's decision", "Main 决定已交回，等待任务推进": "Main's decision received; waiting to proceed",
  "交付受阻": "Delivery blocked", "执行需要处理": "Execution needs attention", "计划就绪，等待实施": "Plan ready; waiting for implementation",
  "正在停止 Task 与 Workers": "Stopping Task and Workers", "已暂停": "Paused",
  "已停止，正在移入回收站": "Stopped; moving to trash", "任务已停止并移入回收站": "Task stopped and moved to trash",
  "等待继续执行": "Waiting to resume", "正在更新计划": "Updating the plan", "目标工件已更新": "Goal artifacts updated", "工件更新未完成": "Artifact update incomplete",
});
