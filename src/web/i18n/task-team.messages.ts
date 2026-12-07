import { defineMessages } from "./index";

export const taskTeamMessages = defineMessages({
  members: "成员", noMembers: "暂未分配成员", previous: "上一组成员", next: "下一组成员",
  runtime: "Runtime", latest: "跳到最新记录", copy: "复制成员 ID", copied: "已复制成员 ID", copyFailed: "无法复制成员 ID",
  running: "执行中", completed: "已完成", paused: "已暂停", failed: "失败",
}, {
  members: "Members", noMembers: "No members assigned", previous: "Previous members", next: "Next members",
  runtime: "Runtime", latest: "Jump to latest", copy: "Copy member ID", copied: "Member ID copied", copyFailed: "Could not copy member ID",
  running: "Running", completed: "Completed", paused: "Paused", failed: "Failed",
});
