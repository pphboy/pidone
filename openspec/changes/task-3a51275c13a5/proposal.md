# Proposal

## Why

待确认目标会打断已经可见的并排 Chat；普通刷新也会丢失用户选好的并排工作区。

## What Changes

- 待确认目标在可见的 Chat 内就地出现；详情开关不改变底层布局。
- 在同一浏览器记住并排及其右侧视图，复用宽度偏好；空间不足仅暂时隐藏 Chat。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：并排恢复、响应式降级及目标卡与任务详情的布局连续性。

## Impact

工作台前端、浏览器本地偏好、使用说明及定向浏览器测试。无服务端存储、布局设置或通用导航恢复。
