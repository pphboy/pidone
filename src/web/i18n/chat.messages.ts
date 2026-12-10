import { defineMessages } from "./index";

export const chatMessages = defineMessages({
  searchUnavailable: "候选搜索不可用", input: "输入消息", taskPlaceholder: "向 TaskLead 询问或补充材料… 输入 /、@、$", mainPlaceholder: "描述需求… 输入 /、@、$", candidates: "输入候选", commands: "命令", files: "工作区文件", skills: "可用 Skills", searching: "正在搜索…", noCandidates: "没有匹配的候选",
  ambiguous: "发送状态未确认，请先核对会话记录，再决定是否重发。", answered: "已回答的问题", updated: "已更新的问题", answeredTo: "已回答，回复已发送给 {name}", updatedNoSubmit: "问题已更新，不能再提交", yourAnswer: "你的回答", enterAnswer: "输入你的回答", recommended: "推荐", supplement: "补充说明或文字回答", supplementPlaceholder: "补充说明，或直接输入你的回答", pendingQuestion: "待回答的问题", replyTo: "回复给 {name}", selectedTo: "已选 {count} 项，发送给 {name}", textReady: "文字回答已就绪", sendTo: "发送给 {name}", confirmSend: "确认发送",
  previewChoices: "预览方案", previewToolsLabel: "PiDone 预览工具", previewTools: "预览工具", originalChat: "打开原对话", newWindow: "新窗口打开", previewUnavailable: "此会话的预览不可用。", previewLoading: "正在读取预览…",
  expandPreview: "放大预览", openPreviewWindow: "在新窗口打开", closePreview: "关闭预览", previewRefresh: "刷新",
  prototypeRendering: "正在渲染原型…", prototypeRenderFailed: "原型渲染失败，请刷新后重试。",
  you: "你", update: "工作台更新", attentionHint: "这条消息需要你的关注或处理", completionHint: "这条消息是已验证的交付成果", reply: "回复：", goalChange: "目标变更", deliveryGoal: "交付目标", autoExecute: "确认后自动执行", handled: "摘要已处理", deferChange: "暂不修改目标", deferCreate: "暂不创建任务", deferChangeShort: "暂不修改", deferCreateShort: "暂不创建", confirmGoal: "确认目标并执行", confirmChange: "确认修改", confirmCreate: "确认并创建", delivered: "成果已交付", version: "版本 {version}", openApp: "打开运行中的应用", stoppedApp: "应用进程已停止，代码与验证记录仍保留。", checks: "{count} 项真实验证记录", viewTask: "查看 Task", viewDelivery: "查看交付 Task",
  completion: "已完成", attention: "需关注", message: "消息",
  scopeReview: "Explore · 范围评审", approveScope: "按此范围拟提案", scopeHint: "确认后由 Main 拟定提案。",
  planReview: "OpenSpec 提案", viewProposal: "查看提案", proposalHistory: "仅供回看", proposalDirectory: "Change 目录",
  proposalCreate: "创建并执行", proposalPending: "审阅提案后确认创建任务，确认后会自动安排执行。", proposalBack: "返回聊天", proposalCreating: "正在准备任务…", proposalExecute: "按此提案创建任务，并自动安排执行。", proposalPastReadOnly: "历史提案 · 仅供回看",
  proposalFileLoading: "正在读取工件…", proposalRetry: "重新读取", proposalPrototype: "原型", proposalTaskDone: "已完成", proposalTaskTodo: "未完成",
  legacyProposal: "此目标需要先在原会话完成范围与提案评审。",
}, {
  searchUnavailable: "Candidate search unavailable", input: "Enter message", taskPlaceholder: "Ask TaskLead or add materials… Enter /, @, or $", mainPlaceholder: "Describe your request… Enter /, @, or $", candidates: "Input suggestions", commands: "Commands", files: "Workspace files", skills: "Available Skills", searching: "Searching…", noCandidates: "No matching suggestions",
  ambiguous: "Send status is unconfirmed. Check the conversation before retrying.", answered: "Answered question", updated: "Updated question", answeredTo: "Answered and sent to {name}", updatedNoSubmit: "This question has changed and can no longer be submitted", yourAnswer: "Your answer", enterAnswer: "Enter your answer", recommended: "Recommended", supplement: "Additional notes or text answer", supplementPlaceholder: "Add notes or enter your answer", pendingQuestion: "Question awaiting answer", replyTo: "Reply to {name}", selectedTo: "{count} selected, send to {name}", textReady: "Text answer ready", sendTo: "Send to {name}", confirmSend: "Confirm and send",
  previewChoices: "Preview variants", previewToolsLabel: "PiDone preview tools", previewTools: "Preview tools", originalChat: "Open original conversation", newWindow: "Open in new window", previewUnavailable: "Preview unavailable for this conversation.", previewLoading: "Loading preview…",
  expandPreview: "Enlarge preview", openPreviewWindow: "Open in new window", closePreview: "Close preview", previewRefresh: "Refresh",
  prototypeRendering: "Rendering prototype…", prototypeRenderFailed: "The prototype failed to render. Refresh to try again.",
  you: "You", update: "Workbench update", attentionHint: "This message needs your attention or action", completionHint: "This message is a verified delivery", reply: "Reply: ", goalChange: "Goal change", deliveryGoal: "Delivery goal", autoExecute: "Runs automatically after confirmation", handled: "Summary handled", deferChange: "Do not change goal yet", deferCreate: "Do not create task yet", deferChangeShort: "Not now", deferCreateShort: "Not now", confirmGoal: "Confirm goal and execute", confirmChange: "Confirm change", confirmCreate: "Confirm and create", delivered: "Delivered", version: "Version {version}", openApp: "Open running application", stoppedApp: "The application has stopped; code and verification records remain.", checks: "{count} verification records", viewTask: "View Task", viewDelivery: "View delivered Task",
  completion: "Completed", attention: "Needs attention", message: "Message",
  scopeReview: "Explore · Scope review", approveScope: "Draft proposal for this scope", scopeHint: "Main will draft the proposal after confirmation.",
  planReview: "OpenSpec proposal", viewProposal: "View proposal", proposalHistory: "Read-only history", proposalDirectory: "Change directory",
  proposalCreate: "Create and run", proposalPending: "Review the proposal, then confirm to create the task. It will be scheduled to run automatically.", proposalBack: "Back to chat", proposalCreating: "Preparing task…", proposalExecute: "Create a task from this proposal and schedule it automatically.", proposalPastReadOnly: "Past proposal · Read only",
  proposalFileLoading: "Reading artifact…", proposalRetry: "Retry reading", proposalPrototype: "Prototype", proposalTaskDone: "Completed", proposalTaskTodo: "Not completed",
  legacyProposal: "Review the scope and proposal in the original conversation before creating a task.",
});
