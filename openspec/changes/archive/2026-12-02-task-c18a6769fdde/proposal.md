## Why

独立 Chat 在宽屏上阅读起点靠左，用户气泡和消息卡片随面板过宽。用户选定原型 A，使消息和输入区域共享阅读列。

## What Changes

- Main 与 Task 独立 Chat 共用居中限宽列，窄屏自然收缩，正文仍左对齐。
- 保留并排与调宽行为及对话状态；不改外围导航、标题栏、会话列表，不增加设置。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: 规定独立 Chat 消息和输入区域的共用阅读列。

## Impact

工作台前端布局、浏览器回归及使用说明；无接口、依赖或数据变更。
