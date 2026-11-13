# Proposal

## Why

用户将 Chat 嵌入左侧并调整宽度后，刷新页面会重新浮动，打断已选好的工作布局。用户已确认同时记住摆放模式和侧栏宽度，使刷新或重新打开同源工作台后能够继续使用原布局。

## What Changes

- 自动记住 Chat 的浮动／左侧嵌入选择与用户调整的侧栏宽度，范围为同一浏览器配置、同一源（协议、主机名、端口）。没有已保存选择时继续默认浮动、侧栏宽度 380px。
- 沿用现有展开／收起状态、浮动位置和高度的保存规则，并保留视口约束、目标确认及既有会话入口的展开行为。
- 复用 Chat 已有的 `pidone-ui` 本地记录；任务提醒继续独立使用 `pidone-alerts`，摆放或调宽不改变提醒偏好。
- 更新目前明确要求刷新回浮动的浏览器测试，以及 README 中仅在当前页面保留布局的说明。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：扩展 Chat 左侧嵌入要求，增加摆放模式与侧栏宽度的浏览器本地记忆、刷新／重开恢复及默认值约定，保留现有会话、视口和提醒行为。

## Impact

- 实现集中在 `src/web/state.ts` 的持久化字段选择；现有 `main.tsx` 和 `components/chat.tsx` 继续负责宽度约束、摆放切换与展开入口。
- 修改 `tests/browser/z-chat.spec.ts` 中布局与存储验证，复用 `tests/browser/workbench.spec.ts` 的提醒测试及既有测试服务补充必要的交互断言；更新 `README.md`。
- 不需要服务端接口、数据库、依赖或新的设置入口；不增加独立布局存储记录、跨设备保存或已打开标签页之间的实时同步。
