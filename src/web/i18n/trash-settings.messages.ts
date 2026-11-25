import { defineMessages } from "./index";
export const trashMessages = defineMessages({
  restored: "任务已恢复，仍保持原执行状态", purged: "任务管理记录已永久删除；对话、附件与工程文件保留", title: "回收站",
  scope: "只显示当前项目已删除的任务。任务保留目标、材料、对话、检查、用量与工程引用；恢复后仍保持删除前的执行状态，不会自动继续。",
  readFailed: "读取失败：", retry: "重新读取", loading: "正在读取回收站…", empty: "回收站是空的。删除的任务会出现在这里。", deleted: "已删除",
  copyId: "复制任务 ID {id}", copyTitle: "复制完整任务 ID", copied: "任务 ID 已复制", confirm: "永久删除确认",
  warning: "任务管理记录将永久删除，无法恢复；对话、附件与工程文件保留。", cancel: "取消", deleting: "删除中…", purge: "永久删除", restore: "恢复", delete: "彻底删除", restoring: "正在恢复任务…",
}, {
  restored: "Task restored with its previous execution state", purged: "Task management record permanently deleted; conversations, attachments and project files remain", title: "Trash",
  scope: "Only deleted tasks from this project are shown. Goals, materials, conversations, checks, usage and project references are retained. Restored tasks keep their previous execution state and do not resume automatically.",
  readFailed: "Failed to load: ", retry: "Retry", loading: "Loading trash…", empty: "Trash is empty. Deleted tasks appear here.", deleted: "Deleted",
  copyId: "Copy task ID {id}", copyTitle: "Copy full task ID", copied: "Task ID copied", confirm: "Confirm permanent deletion",
  warning: "The task management record will be permanently deleted and cannot be restored; conversations, attachments and project files remain.", cancel: "Cancel", deleting: "Deleting…", purge: "Delete permanently", restore: "Restore", delete: "Delete permanently", restoring: "Restoring task…",
});
