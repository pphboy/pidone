import { defineMessages } from "./index";

export const taskTeamMessages = defineMessages({
  members: "成员", noMembers: "暂未分配成员", previous: "上一组成员", next: "下一组成员",
  runtime: "Runtime", latest: "跳到最新记录", copy: "复制成员 ID", copied: "已复制成员 ID", copyFailed: "无法复制成员 ID",
  running: "执行中", completed: "已完成", paused: "已暂停", failed: "失败",
  logDetails: "日志详情", backToLog: "返回团队日志", logBody: "完整公开日志", logSource: "团队日志来源",
  olderWindow: "正在回看旧记录",
  previousLog: "上一条日志", nextLog: "下一条日志",
  openLogEntry: "读取 {actor} 在 {time} 的完整日志：{summary}",
  role: "角色", model: "模型", actorId: "执行 ID", command: "公开命令", message: "完整消息", output: "完整输出",
}, {
  members: "Members", noMembers: "No members assigned", previous: "Previous members", next: "Next members",
  runtime: "Runtime", latest: "Jump to latest", copy: "Copy member ID", copied: "Member ID copied", copyFailed: "Could not copy member ID",
  running: "Running", completed: "Completed", paused: "Paused", failed: "Failed",
  logDetails: "Log details", backToLog: "Back to team log", logBody: "Full public log", logSource: "Team log source",
  olderWindow: "Viewing older records",
  previousLog: "Previous log", nextLog: "Next log",
  openLogEntry: "Read the full log from {actor} at {time}: {summary}",
  role: "Role", model: "Model", actorId: "Execution ID", command: "Public command", message: "Full message", output: "Full output",
});
