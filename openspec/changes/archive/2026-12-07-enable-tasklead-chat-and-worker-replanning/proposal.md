# Proposal

## Why

4312 上的 Task `T-9e5a0e7a36b7` 有一条消息在服务端受理后等了约 13 分 40 秒才交给 TaskLead。当前委派工具要等整批 Worker 返回，用户因此既难以及时问到进度，也难以在 Worker 运行时调整分工。

## What Changes

- Worker 在运行期间，用户可以在原 Task 会话继续问进度或调整同一目标内的分工、做法与验证顺序。默认 TaskLead 根据真实执行状态回复并落实调整。
- TaskLead 可以按分工 ID 撤销排队或执行中的单项分工。确认旧执行停稳后，已有改动交给替代 Worker 核对和接手，独立分工继续执行。交付目标或验收条件变更沿用 Main 的确认流程。
- **BREAKING** `delegate_worker` 的 Harness 工具回执改为受理结果及分工 ID。需要读取 Worker 结算结果的 Harness 从 `read_scope` 获取。

## Capabilities

### New Capabilities

### Modified Capabilities

- `task-runtime` 支持 Worker 运行期间的同会话消息交付、单项撤销和安全改派。
- `agent-harness` 规定默认 TaskLead 如何回复运行中的用户，以及如何根据消息调整已确认目标内的分工。

## Impact

改动涉及 Task Runtime、Worker 调度、TaskLead Harness 与使用和验证文档。复用原 Task 会话、现有执行与事件记录，以及整项任务的停止和交付流程。4312 的 WorkItem 并行调度来自部署补丁，实施和验收以可重建且包含该补丁相关能力的源码为基线。
