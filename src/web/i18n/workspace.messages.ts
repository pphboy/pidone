import { defineMessages } from "./index";

export const workspaceMessages = defineMessages({
  backHome: "返回项目首页", discardHomeAttachments: "返回项目首页将丢失本页未发送的附件。仍要离开吗？",
  project: "当前项目：{project}", localWorkbench: "本地工作台", local: "本地",
  workers: "{count} 个 Worker 正在工作", workersUnavailable: "Worker 状态不可用",
  navigation: "工作区导航", chat: "Chat", files: "项目文件", splitBoard: "与任务看板并排", splitEvolution: "与任务演进并排", splitFiles: "与项目文件并排", splitMemory: "与记忆库并排", exitSplit: "退出并排",
  board: "任务看板", statistics: "任务统计", all: "全部", running: "执行中", completed: "已完成",
  searchTasks: "搜索任务", searchPlaceholder: "搜索标题、ID 或标签", clearSearch: "清空搜索", collapseSearch: "收起搜索", expandSearch: "展开任务搜索", evolution: "任务演进",
  taskCount: "{visible} / {total} 个任务", noMatches: "没有符合条件的任务", removeTag: "移除标签筛选：{tag}", tag: "标签 · {tag}", search: "搜索 · {search}", clearSearchText: "清除搜索文字", clearAll: "清除全部",
  sheetDescription: "{title}，按 Escape 关闭。", closeDetails: "关闭详情", close: "关闭", avatar: "像素 Agent 头像",
  taskTags: "任务标签", unfilterTag: "取消标签筛选：{tag}", filterTag: "按标签筛选：{tag}", collapseTags: "收起其余标签", expandTags: "展开其余 {count} 个标签", collapse: "收起",
  runtimeIcon: "Runtime 系统图标", user: "用户", unknownActor: "未知执行者", executionLog: "执行日志", filterActors: "筛选执行成员", allActors: "全部执行者", taskLog: "Task 执行日志", noRecords: "暂无执行记录", executionDetails: "执行详情",
  publicMessage: "公开消息", narration: "说明", oversizedOutput: "模型输出异常长", expandNarration: "展开说明", collapseNarration: "收起说明", expandFullText: "展开全文", collapseFullText: "收起全文", characterCount: "{count} 字", streaming: "输出中", textTailLimited: "正文过长，仅显示最近 {count} 字",
  viewTask: "查看任务 {title}", historyUnavailable: "历史暂不可用", backToLatest: "回到最新", executionLink: "执行连线", executionLinkHint: "执行连线只表示任务正在执行，不代表分轨、汇回或交付。", evolutionEmpty: "在 Main 中确认第一个任务后，就能在这里查看任务的来路与成果。", evolutionLoading: "正在读取演进记录…", evolutionError: "演进记录暂时无法读取，仍可查看任务详情。重新打开后会再次读取。", projectResults: "项目成果", evolutionCanvas: "任务演进画布", canvasZoom: "画布缩放", zoomOut: "缩小演进图", zoomLevel: "演进图缩放", zoomIn: "放大演进图", fit: "适应画布", unlinked: "尚未接入演进记录",
  evolutionNoOutput: "暂无公开输出",
  queued: "待开始", pending_review: "待审核", pausing: "正在暂停", paused: "已暂停", failed: "需处理", delivered: "已交付"
}, {
  backHome: "Back to project home", discardHomeAttachments: "Returning to project home will discard unsent attachments on this page. Leave anyway?",
  project: "Current project: {project}", localWorkbench: "Local workbench", local: "Local",
  workers: "{count} Workers active", workersUnavailable: "Worker status unavailable",
  navigation: "Workspace navigation", chat: "Chat", files: "Project files", splitBoard: "Split with task board", splitEvolution: "Split with task evolution", splitFiles: "Split with project files", splitMemory: "Split with memory library", exitSplit: "Exit split view",
  board: "Task board", statistics: "Task statistics", all: "All", running: "Running", completed: "Completed",
  searchTasks: "Search tasks", searchPlaceholder: "Search title, ID or tag", clearSearch: "Clear search", collapseSearch: "Close search", expandSearch: "Open task search", evolution: "Task evolution",
  taskCount: "{visible} / {total} tasks", noMatches: "No matching tasks", removeTag: "Remove tag filter: {tag}", tag: "Tag · {tag}", search: "Search · {search}", clearSearchText: "Clear search text", clearAll: "Clear all",
  sheetDescription: "{title}. Press Escape to close.", closeDetails: "Close details", close: "Close", avatar: "Pixel Agent avatar",
  taskTags: "Task tags", unfilterTag: "Remove tag filter: {tag}", filterTag: "Filter by tag: {tag}", collapseTags: "Collapse remaining tags", expandTags: "Expand {count} remaining tags", collapse: "Collapse",
  runtimeIcon: "Runtime system icon", user: "User", unknownActor: "Unknown actor", executionLog: "Execution log", filterActors: "Filter execution members", allActors: "All actors", taskLog: "Task execution log", noRecords: "No execution records", executionDetails: "Execution details",
  publicMessage: "Public message", narration: "Note", oversizedOutput: "Unusually long model output", expandNarration: "Show note", collapseNarration: "Hide note", expandFullText: "Show full text", collapseFullText: "Hide full text", characterCount: "{count} characters", streaming: "Streaming", textTailLimited: "The text is long; showing the last {count} characters",
  viewTask: "View task {title}", historyUnavailable: "History unavailable", backToLatest: "Back to latest", executionLink: "Execution line", executionLinkHint: "An execution line only shows that the task is running; it does not mean a branch, merge, or delivery.", evolutionEmpty: "After confirming the first task in Main, its origins and results will appear here.", evolutionLoading: "Loading evolution history…", evolutionError: "Evolution history is unavailable; task details remain accessible. Reopen to retry.", projectResults: "Project results", evolutionCanvas: "Task evolution canvas", canvasZoom: "Canvas zoom", zoomOut: "Zoom out", zoomLevel: "Evolution zoom", zoomIn: "Zoom in", fit: "Fit to canvas", unlinked: "Not linked to evolution history",
  evolutionNoOutput: "No public output yet",
  queued: "Not started", pending_review: "In review", pausing: "Pausing", paused: "Paused", failed: "Needs attention", delivered: "Delivered"
});
