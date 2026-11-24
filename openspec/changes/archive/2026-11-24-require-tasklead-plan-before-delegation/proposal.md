# Proposal

## Why

任务 T-7851e46ea686 在 10:30 已写入业务代码，直到 10:39 Card 才有 TODO。用户希望从 Card 看到实施前的计划，并能区分 TaskLead 正在规划、Worker 已开工和成果已交付。

## What Changes

- Main 交接用户已确认的目标、验收条件和材料。TaskLead 在该 Task 工作区亲自编写当前 schema 适用的规划工件与可验证 TODO，负责后续修订。Worker 承担具体实现、测试和修复。
- 在当前目标的实施委派入口核对规划工件与真实 TODO。缺项时将原因返回 TaskLead。目标更新期间由 TaskLead 亲自调整同一 change，通过原有校验后继续执行。
- 初次规划及计划就绪归「待开始」，首个实施 Worker 实际开工归「进行中」，经正式交付核验归「已完成」。已开工 Task 更新目标时留在「进行中」并显示更新阶段。
- 将真实模型验收改为核对作者、可见清单、实施委派及交付的先后顺序。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `agent-harness`：明确默认 TaskLead 对首次计划和修订的作者责任，以及 Worker 的实施职责。
- `task-runtime`：实施委派就绪检查、首次开工事实与目标更新控制。
- `openspec-delivery`：调整规划与实现工件的归属，沿用可追溯的 TODO 和交付证据。
- `task-workbench`：三列按实施进度归列，规划、暂停、故障与目标更新仍提供真实阶段反馈。

## Impact

涉及三份角色指令、Server 工程工件解析与调度、任务存储与共享契约、Web 看板、相关文档及验证夹具。对接现有 OpenSpec CLI 和 Pi SDK。调用方需适配提前委派时返回的计划缺项错误。用户在 Main 确认目标后，团队自动推进。
