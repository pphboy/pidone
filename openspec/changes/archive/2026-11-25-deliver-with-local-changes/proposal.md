# Proposal

## Why

`T-da6e06983120` 的实现和合入前验证已完成，目标工作区存在与任务无关的本地改动，PiDone 仍拒绝交付并反复启动 TaskLead 检查同一个阻塞。用户需要 AI 保留已有工作、安全交付成果，并在确实需要决定时说明处理方案，由 AI 完成后续操作。

## What Changes

- 支持在保留无关的已暂存、未暂存、未跟踪及被忽略内容的情况下交付已验证任务，完成状态以实际应用的项目版本及其验证证据为准。
- 有覆盖风险时保留用户文件，TaskLead 先组织确认范围内的兼容方案。需要用户取舍时，AI 说明影响、推荐和下一步，用现有问题界面让用户选择产品行为，随后续接同一任务。
- Runtime 根据整合工具确认的阻塞停止重复自动续跑，保留交付进度和原因。普通验证失败继续沿用 Worker 修复和复测流程。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `openspec-delivery` — 支持存在无关本地改动时交付，并明确覆盖风险、用户决策与停止续跑的规则。

## Impact

- `src/server/engineering.ts` 负责隔离整合和安全应用，`src/server/runtime.ts` 负责阻塞结果和任务续接。
- `src/harness/task-lead/instructions.md` 与 `src/harness/main/instructions.md` 维护交付沟通与分工，复用既有工具、任务状态和提问界面。
- 验收覆盖真实 Git 仓库及受控 TaskLead。本范围聚焦交付路径，数据库、后台监听及通用进度检测无需扩展。
