# Proposal

## Why

Task T-9e5a0e7a36b7 在同一批里安排了会决定是否继续修改生产控件的审查，以及针对“最终候选”的构建和 Docker 验收。一旦审查要求改代码，昂贵检查可能要在新版本重跑。并发派工已经可用，下一步应改善默认 TaskLead 选择工作和复核结果的顺序，以缩短交付时间。

## What Changes

- 从现有 OpenSpec TODO 和已取得的证据中优先选择影响后续交付的缺口，将已就绪、可独立验收且写入范围互不冲突的工作并行委派。
- 在分工中引用 TODO 编号或原文，说明要补的证据。让熟悉问题的 Worker 在获授权的范围内完成实现或定位、必要修复及定向复测。
- TaskLead 逐项复核批次结果，勾选已满足的 TODO，只为剩余缺口派工。先判定会改变候选的事项，再组织同一候选的最终验证。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `agent-harness` — 默认 TaskLead 如何根据验收依赖安排并行工作、处理部分成果并选择最终验证时机。

## Impact

实施前提是目标源码已具备 `enable-concurrent-worker-dispatch` 的批量委派能力。产品修改集中在 `src/harness/task-lead/instructions.md` 和 `docs/harness.md`。沿用现有委派接口、任务清单、运行记录和正式交付门槛，以隔离的真实模型任务验收角色行为。
