# Proposal

## Why

现在要用鼠标开始一段 Main 讨论，必须先打开 Chat 会话列表再点「＋」。在 Chat 顶栏提供直接入口和键盘快捷键，让用户不中断手头工作就能开一段独立讨论。

## What Changes

- 采用已确认的「顶栏 · 图标入口」v1，在 Chat 顶栏会话列表旁增加「新建 Main 会话」图标，双语提示包含当前平台的快捷键。
- 在可见的独立或并排 Chat 中支持 `Ctrl + Alt + N`（Windows / Linux）和 `⌘ + ⌥ + N`（macOS）；Chat 隐藏或被模态弹窗阻挡时不响应。
- 从 Main 或 Task Chat 触发均打开空白 Main 并聚焦输入框，保持布局和原会话的待发内容及后台执行。保留会话列表「＋」和 Main 的 `/new`。
- 只增加现有动作的直达方式，不增加全局入口、快捷键设置、命令面板或导航重排。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: Chat 顶栏新建入口、可见时的快捷键，以及共享的新建行为。

## Impact

React Chat 顶栏、现有新建入口与焦点处理、相关样式和双语资源、Chat 浏览器回归及 `docs/usage.md`。继续使用 `POST /api/sessions`，不改服务端、接口契约、数据模型、依赖或 Agent 执行流程。
