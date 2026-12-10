# Proposal

## Why

Task `T-20cbaf349f06` 中，三个正常收尾的 Worker 因报告带前缀或围栏被记为失败。主分工仍在写代码、两个后继在排队时，TaskLead 两轮之间相隔 119 分 21 秒，之后有五次预览因分工在途受阻，另一次因尚未整合受阻。

## What Changes

- 兼容事故中实际出现的两种报告前缀和 JSON 围栏，继续按现有状态、摘要和会话终态结算依赖。
- 有后继正在等待某个 Worker 时，该 Worker 在声明范围内、范围外的首次可确认成功写入，各给原 TaskLead 一次复核机会。复核由写入事件触发，分工继续由 TaskLead 决定。
- 正式检查和预览遇到在途分工时，向 TaskLead 交回阻塞项并结束本次自动调用，等新事实续跑。预览缺少整合时，返回整合这一步。
- 以已核实任务的报告、工具活动与门禁记录做前后对照回放，核对实际模型请求、下游开工及工程副作用。

## Capabilities

### New Capabilities

### Modified Capabilities

- `task-runtime` — 定义带包装报告的结算和有等待者时按写入事实复核的语义。
- `openspec-delivery` — 定义正式检查和预览的可操作阻塞反馈及自动等待行为。

## Impact

实现基线为本地 `main` 的 `d7cc423`。事故构建 `c822bde` 与该基线的 WorkerPool、Runtime 和 SDK 接线一致。提案所在工作分支起点 `f3466df` 早于异步委派，实施时需先对齐基线。

改动集中于 Server 的 WorkerPool、SDK 工具事件与 TaskLead 调度，沿用 SQLite 工作项事件、角色 Harness、原生工具和现有 DAG。同步使用与验证说明。
