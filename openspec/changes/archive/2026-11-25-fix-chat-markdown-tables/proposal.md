# Proposal

## Why

Main 和 Task 聊天使用默认 Markdown 语法渲染消息。已复现标准竖线表格被显示成含分隔符的普通段落，用户难以对应表头与各行数据。

## What Changes

- 在聊天正文中识别 GitHub Flavored Markdown（GFM）的竖线表格，显示表头、数据行和单元格。
- 流式回复和已保存的消息使用同一表格规则。现有历史中的表格在再次打开时即可正确显示。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench` 的聊天消息正文支持竖线表格。

## Impact

改动集中在 `src/web/components/chat.tsx` 的两个 Markdown 入口及其前端解析依赖。性能回归检查覆盖长会话流式输出。AGUI-lite 提问、目标确认和交付沿用现有结构化消息分支。
