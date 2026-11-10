# Proposal

## Why

Main 已能把任务进展和交付结果发布回发起会话，但消息没有用途类型，用户切到其他应用后容易错过成果或需要处理的问题。需要让 Main 标注消息类型，只对完成和需关注消息发出系统通知与短提示音。

## What Changes

- 为聊天消息增加独立于发送者 `role` 的 `type`：`normal`（普通沟通）、`completion`（已验证交付）、`attention`（重要提示或需要用户处理）。普通文本和既有记录默认为 `normal`。
- Main 能通过结构化发送入口选择普通或需关注消息；现有目标确认卡片归为 `attention`，现有 `publish_delivery` 在验证通过后发布 `completion`，继续保持原会话归属和交付依据。
- 聊天中显示完成、需关注标签。顶栏提供“开启提醒 / 关闭提醒”，由用户手势申请系统通知权限并启用短提示音。
- 页面保持打开且提醒开启时，新到达的完整 Main `completion` / `attention` 消息各触发一次系统通知和短提示音；普通消息、流式片段和历史读取保持安静。前台、后台及当前选中会话不改变类型规则，点击通知回到对应 Main 会话。
- 沿用消息持久化及 SSE，以当前页面内的消息身份去重，避免重连或交付事件重复响铃；准确显示通知授权和声音是否可用。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：新增 Main 消息用途类型、结构化发送、类型标签、浏览器通知与声音控制，以及通知的时机、去重和会话跳转要求。

## Impact

- 服务端：`src/shared/contracts.ts`、`src/server/store.ts` 的消息类型、SQLite 加列兼容和事件载荷；`src/server/runtime.ts`、`src/server/prompts.ts` 的 Main 发送入口、目标确认和已验证交付；保留 `src/server/agents.ts` 普通回复的流式行为。
- 前端：`src/web/api.ts` 的完整消息事件入口，`src/web/alerts.ts`、`src/web/alert-runtime.ts` 的提醒判定与能力控制，`src/web/state.ts`、`src/web/main.tsx`、`src/web/styles.css` 的会话状态、类型标签和能力展示。
- 验证：扩展现有 Store、Runtime / Agent 和 Playwright 覆盖，使用受控 Notification / 音频边界验证类型、去重、开关与会话跳转，并用真实 Main 确认选型和发布入口；系统通知的实际显示和声音可听性依赖用户桌面环境，不作为本变更的自动化验收门槛。
- 无新增外部依赖或通知服务。此次范围为保持打开的单个页面；关闭页面后的推送、跨标签页协调和通知中心不在范围内。提醒开关与去重状态默认仅在当前页面内保存。
