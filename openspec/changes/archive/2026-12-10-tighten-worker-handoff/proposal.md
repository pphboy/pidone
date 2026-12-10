# Proposal

## Why

4313 上的 `T-667f0a0e6ed5` 中，TaskLead 已收到写入复核事件，但上游在关键定向探针通过后继续运行两轮全量浏览器回归，约 20 分钟后才提交结果。下游在合法结算后立即开工，改进点是尽早交回下游实际需要的证据。

## What Changes

- 默认 TaskLead 为有直接后继的 WorkItem 明确交回所需的产物、定向验证及后续验证的负责人。在收到运行中复核信息时，核对能否尽早交回和后续由谁推进。
- 默认 Worker 在本项证据齐备时提交现有结构化结果并结束分工。影响本项验收的问题按实际结果处理，其他回归线索随结果交给 TaskLead 安排。
- 使用现有回放保护结算、唤醒、工作区占用和正式交付行为。执行同题及较短同类案例的真实模型前后对照，交付可按事件序号核验的交接耗时、总工期和正式交付证据。

## Capabilities

### New Capabilities

### Modified Capabilities

- `agent-harness` 中默认 TaskLead 的分工和复核方式，以及有后继的默认 Worker 的交回行为。

## Impact

实施涉及默认 TaskLead 和 Worker Harness、相应的 SDK 回归和隔离验收材料。两版验收共用已部署的 `fix-worker-settlement-and-lead-wakeup` Runtime，继续按 WorkItem 合法结算、写入占用、目标版本和正式验收证据推进。
