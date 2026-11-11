# Proposal

## Why

Main 输入栏的“思考”前缀和原生下拉占用工具栏空间，会话列表把两类会话堆在一起，历史积累后难以定位。统一设置的通知页还会因模型草稿出现额外的返回入口，与已有模型分类重复。

## What Changes

- 采用原型的 Thinking A。输入栏显示与附件按钮同高的灰色刻度图标、当前档位和下拉箭头。点击打开纵向档位菜单，显示当前选中项及共享范围。
- 采用原型的会话 B。在 Chat 内用“Main 讨论”和“Task 会话”切换列表，按会话名称或任务 ID 搜索，保留新建 Main 和当前会话标识。
- 移除通知页底部的“模型表单已保留”和“返回模型表单”。通过“模型”分类回到原表单，同一弹窗内保留输入和测试状态。

## Capabilities

### New Capabilities

### Modified Capabilities

- `task-workbench` 的 Main Thinking 菜单、Chat 会话列表和统一设置分类导航。

## Impact

涉及 Web Chat 输入工具栏、会话列表、设置弹窗及相关浏览器验收。复用现有会话数据、Thinking 读写接口、模型表单与通知状态。
