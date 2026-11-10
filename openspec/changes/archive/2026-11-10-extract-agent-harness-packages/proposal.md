# Proposal

## Why

PiDone 已恢复所有 Agent 的完整能力，但角色认知仍散落在 `prompts.ts`、Actor 创建参数和 Runtime 消息中，且明确允许 Main 直接修改项目、TaskLead 自行实现。用户需要通过维护各 Agent 的 Harness package 定义工作方式，并采用 Main 确认需求、TaskLead 组织团队、Workers 完成实际工作的协作链。

## What Changes

- 为 Main、TaskLead、Worker 提供独立的原生 Pi Harness packages；不同 Worker profile 可选择自己的包。包包含常驻角色指令及必要的方法资源，通过 extension 加载。
- 角色配置明确选择主 Harness 来源，复用已有 Pi package 解析和安装能力；原有补充 packages、用户及项目资源继续正常加载。
- 删除 `src/server/prompts.ts`、内建 `ActorInput.prompt` 和 Runtime 中分散的行为指导；程序传递实际目标、状态、分工与事件事实，角色行为由包维护。
- **BREAKING**：默认 Main 对实施请求先理解和确认目标再创建 Task；TaskLead 必须委派 Workers 完成实现、工件编写和修复，自己组织、复核并控制交付。该职责约定不裁剪任何角色的基础工具。
- 覆盖正常任务、会话恢复、暂停后的继续、目标变更工件整理及完成后的后续需求；保留停止控制、目标版本和真实交付证据要求。
- **BREAKING**：角色内联 `prompt` 退出配置入口；旧非空内容需迁入 Harness package，迁移前明确报告配置问题，不静默丢弃或继续形成第二套行为来源。
- 默认包在源码启动和构建后均可加载，维护包即可在新建或重新加载的 Agent 中改变工作方式。

## Capabilities

### New Capabilities

- `agent-harness`: 独立角色 Harness 的来源选择、原生 Pi package 加载、常驻认知、生命周期和维护边界。

### Modified Capabilities

- `task-runtime`: 保留完整权限，将默认工作分工改为 Main 确认与创建 Task、TaskLead 组织 Workers；更新角色配置、恢复及目标变更规则。
- `task-workbench`: Chat 的需求理解、明确执行确认、Task 路由及真实团队/结果反馈与新分工一致。
- `openspec-delivery`: 实现、修复和工件工作由 Workers 承担，TaskLead 复核和组织交付，真实证据要求继续有效。

## Impact

- 主要涉及 `src/server/agents.ts`、`config.ts`、`runtime.ts`、删除 `prompts.ts`，新增默认 Harness packages 及构建资源处理；调整调用这些入口的脚本与测试。
- 沿用 Main/Task/Worker、确认卡和 Task Scope；不新建 Agent 层级、Team 数据模型、插件市场或权限模式。Runtime 工具契约与状态完整性仍由代码保证。
- 更新 README、相关规格及配置迁移说明；验证真实 SDK 的包加载、完整能力和恢复，验证实际模型的需求确认与 Worker 执行行为。原有 `restore-full-agent-capabilities` 已归档记录保留，本 change 明确替代其中的直接实施默认行为。
