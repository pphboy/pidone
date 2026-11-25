## Why

Chat 原有处理占位不能让用户判断回复是否已有真实执行动态。按 Main 消息 `msg-e3f091c1c40d` 的第 6 版，把可公开的动态留在所属回复内。

## What Changes

- Main 和 TaskLead 署名下、流式正文前显示实际 Thinking 档位和单行动态；有新事件才向上滚动。
- 整行可展开本轮日志；终态自动折叠、可回看，停止与失败不误报成功。
- 保留现有浮动及左侧 Chat、输入、正文和历史；不改看板、详情日志或国际化架构。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: 回复内可访问的公开执行动态与回看。

## Impact

涉及 SDK 到 Runtime 的公开数据投影、会话消息与 SSE、Chat 行及受控验证。
