# Proposal

## Why

Main 目前只能用文字和专用目标确认卡向用户征询意见，TaskLead 也缺少直接在自己的会话里展示可回答问题的能力。需要让用户在同一个聊天交互框中输入或选择，确认后直接向提问 Agent 发送一条可追溯的回复，并让该 Agent 等待答案。

## What Changes

- Runtime 向 Main 和 TaskLead 提供同一个 `ask_user` 工具，支持文字、单选、多选、确认/拒绝和操作按钮；工具绑定调用者自己的会话。
- 问题与回答沿用消息保存、查询及实时更新链路，回答关联具体问题；服务端校验选项、会话和当前待回答对象，防止重复提交产生多条回答。
- 聊天内使用用户已确认的单框结构：选择或输入时不发送，确认后追加一条用户消息，原问题展示已回答。确认/拒绝及操作按钮本身完成提交。
- 提问后仅提问 Agent 等待；TaskLead 的自动续跑在此处等待答案，已委派的 Workers 继续工作，Task 不因此切换为暂停。
- Main 与 TaskLead Harness 维护提问和接收回答的方法；Runtime 承担工具、保存、路由及等待控制。
- 创建任务和目标变更采用相同交互框外观，保留基于当前 `proposalId` 的确定性确认；普通问题的回复不会触发任务创建、目标变更或任务恢复。

## Capabilities

### New Capabilities

无；沿用现有会话、运行时和 Harness 能力的归属。

### Modified Capabilities

- `task-workbench`: 增加聊天内的五类提问交互与已回答呈现，统一现有目标确认卡外观并保留聊天输入与可访问性。
- `task-runtime`: 增加会话绑定的提问与回答协议、消息一致性，以及只等待提问 Agent 的运行规则。
- `agent-harness`: 明确默认 Main 与 TaskLead 使用结构化提问工具的方法，保留角色行为由 Harness 维护的约定。

## Impact

- 涉及 `src/shared/contracts.ts`、`src/server/runtime.ts`、`src/server/store.ts`、`src/server/routes.ts` 和聊天组件及其样式；在现有 SQLite 消息和会话记录上增加可空字段，旧消息继续可读。
- 更新 Main / TaskLead 的 `instructions.md` 及 `docs/harness.md`；不增加第三套角色指令来源。
- UI 依据 `prototype/agent-question-interaction` 分支的 `fd2eb77`，原型路径为 `src/web/components/user-question.prototype.html`；正式实现不依赖演示数据、演示控制栏或原型脚本。
- 复用现有 React、Zod、SQLite、SSE 和 Agent SDK，无新增依赖。验证集中于消息一致性、原 Agent 收到回答、等待与暂停边界，以及五类控件的浏览器交互。
