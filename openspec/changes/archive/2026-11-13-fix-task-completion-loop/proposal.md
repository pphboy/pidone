# Proposal

## Why

TaskLead 的一次调用结束后，Runtime 只检查 Task 是否仍为 `running`，随后继续发送 `task_continue`；缺少“当前目标已经满足，应结束任务”的完成判断。已具备正式交付证据、但没有调用 `finish_task` 的任务可能因此继续消耗 Token，无法释放执行位置。

## What Changes

- 在默认 TaskLead Harness 中补齐完成判断：核对当前目标、实际检查项和交付证据，满足条件后调用现有 `finish_task`，结束该 Task 的工作。
- Runtime 在准备自动续跑前复用现有正式交付校验；测试、浏览器检查分别采用当前目标和整合版本的最新结果，失败不能被历史成功掩盖。条件已满足时通过同一完成入口收尾，不再仅为要求模型调用完成工具而开启下一轮。
- 完成后进入现有 `completed` 终态，退出该 Task 的执行循环、释放调度占用；卡片进入现有“已完成”列，由发起 Main 沿用现有交付通知。
- 保留正常工具执行、Worker 工作、用户回答续接和未完成目标的执行路径；无动作、空 Todo 或模型自述均不能单独证明任务完成。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `agent-harness`：明确默认 TaskLead 的完成判断及主动收尾方法。
- `openspec-delivery`：补齐已验证目标的自动完成判断、执行退出和既有交付通知闭环。

## Impact

- 实现位置：`src/harness/task-lead/instructions.md`、`src/server/runtime.ts`，以及相应的 Harness 说明和聚焦回归测试。
- 复用 `finish_task` / `Runtime.finish()`、`Store.completeTask()`、既有调度器及 `task_delivered` / `publish_delivery`；现有 Task 状态、成果证据和界面入口继续使用。
- 不新增异常状态、失败结束工具、Token 预算、空转检测服务、重试机制或看板栏目；不改变任务创建规则，不自动处理历史暂停任务，不放宽正式交付条件。
