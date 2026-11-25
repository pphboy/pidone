# Proposal

## Why

每个 Task 在确认创建时已经取得独立的 Git Worktree，但 Runtime 只有一个后台执行位。用户确认第二项工作后，其 TaskLead 仍要等前一项让出执行位，连需求规划和测试也被串行化。

## What Changes

- 每个 Task 确认成功或获准继续后立即独立调度。即使 A、B 正在执行，C 也能开始工作。Runtime 不设置跨 Task 的并发数量上限。
- 同一 Task 同时最多运行一轮后台执行。等待回答、暂停、失败、完成和续接均归属对应 Task，其他团队可以持续推进。
- 多个 Task 向同一目标分支交付时依次整合。轮到的 Task 根据当时的目标提交准备成果，写入前重新核对版本，并在自己的整合版本上完成验证。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-runtime` 增加跨 Task 并行调度、单 Task 执行归属和独立续接的场景。
- `openspec-delivery` 更新确认创建、等待决定、交付受阻和完成收尾的调度语义，明确同一目标分支的顺序整合。

## Impact

变更集中在 `src/server/runtime.ts` 的后台调度和等待归属，以及 `src/server/engineering.ts` 的本地整合入口。复用已有 Task 状态、Scope、Git 保护和看板，更新对应的 Runtime、Harness 接线、Git 整合测试，以及 `docs/usage.md`、`docs/harness.md` 中的排队说明。
