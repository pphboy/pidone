## Why

聊天输入框两行后立即滚动，撰写时难以看到上下文。按已认可的自动长高原型，让输入区随实际显示行数变化。

## What Changes

- Main 和 Task 共用输入区按内容增减高度，到视口约束上限后文字区内部滚动，工具保持可操作。
- 保留手动展开和原有编辑、发送及完整窗口行为，不改变任务演进。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：聊天输入区自动增高并保留手动展开。

## Impact

共享 Chat 输入组件、相关样式、浏览器测试及使用说明；无服务端协议或持久化变动。
