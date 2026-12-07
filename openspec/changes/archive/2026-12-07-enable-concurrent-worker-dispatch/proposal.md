# Proposal

## Why

TaskLead 目前每次调用 `delegate_worker` 只能提交一个分工，并等待该 Worker 返回结果。即使 OpenSpec 中有可独立验收、各写各文件的任务，正常的 SDK 工具调用仍会让后续 Worker 等待。

## What Changes

- 由默认 TaskLead 在委派前阅读已提供的 PDD、SDD、原型与 OpenSpec，亲自判断哪些工作依赖前置产物、各由谁写哪些路径，并通过现有委派工具一次提交多个 WorkItem。
- 在同一 Task 内默认同时运行最多 3 个 Worker。当前置项成功、写入路径可用且有空位时即可开工，任一项收尾即补位。
- 向 TaskLead 返回每项结果、错误或阻塞原因，防止重复派发。暂停和目标更新沿用现有停止边界，最终验收沿用当前 Task 的交付流程。
- 保留单项委派、独立 SDK 会话、共享 Task Worktree 和既有角色配置。文件所有权用于协作和调度，未知写入范围独占执行。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `agent-harness` — 默认 TaskLead 根据现有材料制定可调度分工，Worker 按分配范围实施。
- `task-runtime` — 现有委派入口支持有界并发、依赖和路径冲突判定、逐项收尾及与 Task 生命周期的衔接。

## Impact

涉及现有 TaskLead 与 Worker 的角色说明、服务端委派入口与 Task Scope、现有 SQLite 执行和事件记录、受控 Runtime 测试及对应文档。产品界面、材料格式、每 Task 一个 Worktree、Pi SDK 工具执行模式及正式交付入口均可沿用，无需新增第三方依赖。
