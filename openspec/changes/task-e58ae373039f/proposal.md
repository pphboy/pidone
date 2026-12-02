# Proposal

## Why

跨会话可复用的项目事实与偏好目前没有可见、可维护的角色记忆库。AgentMemory 将持久化记忆与会话、角色指令分离，让人控制内容与 Agent 提议的变更。

## What Changes

- 新增 A v5 记忆库：按使用角色分组、按标题和正文检索、点击直接编辑。只在创建时选 Project / Global。
- Agent 按需搜索与读取；Main 可提出指定角色的变更，服务端仅按对应 Main 会话的显式确认执行。
- Task 详情显示读取时的只读快照。
- 不做向量检索、自动积累、Worker 单独分组、跨域迁移、版本历史、通用审批或历史回填。

## Capabilities

### New Capabilities

- `agent-memory`：记忆维护、按角色读取、Main 变更确认与 Task 读取快照。

### Modified Capabilities

- `task-workbench`：新增固定左栏记忆库入口，接入现有工作视图导航。

## Impact

SQLite 存储、HTTP API、Runtime SDK 工具、Main 会话、Task 详情、工作台导航、双语资源和使用／Harness 文档。保留原生工具、会话持久化和编排。
