# Proposal

## Why

桌面并排时，520px 硬上限限制了宽屏上的对话阅读空间。采用用户确认的「多留一点看板」方案，让 Chat 更宽时看板仍可完整访问。

## What Changes

- 保留原分隔线，桌面展开的侧栏可从 320px 调到视口宽度的 60%，默认仍为 380px。
- 看板三列维持等宽和最小宽度；仅看板横向滚动，长列表也能直接操作横向滚动条。
- 保留同源布局记忆、窄屏切换、浮动和会话编辑状态。不增加设置、模式或后端变更。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：更新左侧 Chat 宽度边界与看板横向滚动行为。

## Impact

工作台 React/CSS、必要的双语访问名称、使用指南及 Playwright 回归。
