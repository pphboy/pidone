## Why
用户需要从看板一眼看到当前项目实际有多少 Worker 在工作，而不必逐个打开任务，也不希望多出独立状态横条。

## What Changes
- 按已认可原型 msg-1780d00b49df v10，将真实 Worker 头像和总数纳入看板 Header 统计组；保留 v9 的可见头像原位反馈。
- 随真实执行和公开输出更新；明确区分空闲与状态不可确认。按可用宽度完整显示头像，并优先保留控件和总数。
- 不改卡片、项目顶栏、聊天或详情，不增加设置和报表。

## Capabilities
### New Capabilities

### Modified Capabilities
- `task-workbench`：看板工具栏内显示当前项目的活跃 Worker。

## Impact
看板工具栏、实时项目数据契约和服务端执行生命周期接线；复用现有头像、SSE 与验证基础设施，不增加持久化或依赖。
