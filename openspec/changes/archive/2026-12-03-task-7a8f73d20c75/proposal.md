# 任务演进：轨道生长

## Why
无轨任务当前与画布分开，持续光流也容易被误读为版本更新。采用已选 A 第 4 版，将任务放回同一画布，用独立反馈区分关系变化、持续执行和公开日志。

## What Changes
- 同一画布纳入独立任务卡，不为未知关系分配轨道；保留首次加载、空态和历史缺失提示。
- 真实首次分出与确认汇入时定向生长；执行卡细边框错峰呼吸，日志只更新对应行并轻跳真实 Worker 头像。
- 保留工作区导航、Chat 并排、共享详情及其返回位置。原型演示内容、播放器、接口和数据模型不变。

## Capabilities
### New Capabilities
无。
### Modified Capabilities
- `task-workbench`: 任务演进画布、拓扑增长与活动反馈。

## Impact
演进布局、React 画布及样式、定向 Vitest/Playwright、`docs/usage.md`。沿用按需历史和实时通道。
