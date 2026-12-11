# Proposal

## Why

Task 详情「团队」的横向成员条目前按执行记录顺序显示。分工次数增加时，已结束成员占据首组位置，用户必须横翻才能看到正在工作的 Worker。应让负责人和当前执行中的 Worker 优先可见，同时保留完整历史团队。

## What Changes

- 成员条按 TaskLead、执行中的 Worker、非活跃 Worker 三组展示，各组内部保留原执行记录顺序。
- 首次显示及收到真实成员创建、状态更新时采用新排序；结束的 Worker 后移，普通日志或工具输出不改变顺序。
- 保留历史成员、成员总数、既有卡片信息和横向浏览能力。主动横翻历史时不强制回到首组；成员选择、焦点、执行者筛选和日志阅读上下文不受重排影响。
- 仅调整共用 Task 详情的成员条，不调整筛选下拉、看板头像、其他执行列表、日志顺序、运行详情或实际调度。不新增设置、接口、数据字段和原型；独立于正在实施的原型预览任务。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: 修改 `Worker Team keeps member information readable`，以真实执行状态稳定分组替代固定记录顺序，并区分状态变化导致的重新分组与普通活动反馈。

## Impact

- 前端：`src/web/components/task-team.tsx` 的成员条渲染、横滚范围和焦点保持；继续使用已有 TaskView、SSE 更新和执行 ID。
- 验证：`tests/browser/task-team.spec.ts` 及必要的既有受控夹具、相关 Task 详情回归。
- 规格及说明：`openspec/specs/task-workbench/spec.md`（通过 change delta 归档）、`docs/usage.md`。
- 保留服务端、存储、数据协议、原有视觉与双语信息，不增加依赖。
