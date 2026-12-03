## Why

现有 Chat 原型卡把管理信息和试用控件堆在画布周围或上方，且放大直接离开会话。按已选 B v3 保留可操作画布，让试用先留在会话。

## What Changes

- HTML 原型卡只保留标题、多方案文字切换、纯图标放大和可操作画布。
- 放大打开同会话 Dialog，再按需用真实浏览器窗口继续同方案和桥接声明的视图。
- 保留独立说明图、独立预览管理、Task 附件及发布、修订、回答和权限契约；不引入样例的诊断内容或模拟窗口。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：HTML 卡布局、会话内放大和独立窗口交接路径。

## Impact

工作台预览组件、固定文案、使用说明和浏览器验收；不新增 API、依赖或持久化。
