## Why

聊天里引用 Skill 时，用户只需辨认并选择当前角色可用的条目；额外标题、范围控件和底栏会挤占输入框附近的空间。

## What Changes

- Main 与 Task 的 `$` 候选使用紧凑的名称／简介双行列表，不显示标题、范围切换或底栏。
- 候选始终沿用当前会话角色的项目 Skill 清单；保留原有键盘交互、反馈及引用校验。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: 精简聊天 `$` 候选的呈现。

## Impact

共享聊天编辑器、对应样式及浏览器回归测试。不修改 `/`、`@`、服务端接口或角色配置。
