# Proposal

## Why

PiDone 的下拉框、弹窗及图标在不同页面和视口中呈现不一致。用这轮已经在现有工作台上看过的样式作为基线，将可复用的规则集中维护，便于后续功能沿用。

## What Changes

- 为现有看板、聊天、任务详情、任务演进、运行数据与设置统一主题令牌和控件样式，沿用 PiDone 的灰蓝主题、深灰主按钮和绿色执行状态。
- 统一原生 Select 的控件高度、边缘及文本对齐。弹窗采用一致的居中和窄屏留白，标题保持紧凑。图标与头像按原始比例渲染，语言页使用同一标题为下拉框命名。
- 将通用的对齐、比例、浮层和反馈规则补入 `ai-workspace-ui`，并在仓库开发指引中提供入口。PiDone 的主题值及 React 适配密度由项目维护。

## Capabilities

### New Capabilities

### Modified Capabilities

- `task-workbench` 的共用控件、弹窗和图标呈现要求，及统一设置窗体的紧凑布局。

## Impact

- 现有 React + TypeScript 界面继续使用 Tailwind CSS 4、Radix UI 和 Lucide React。现行看板、聊天摆放、任务详情入口、会话及运行时契约继续适用。
- 前端工作集中在 `src/web/`，配套更新 `ai-workspace-ui`、开发指引、使用说明与相关浏览器验收。
- 本次交付和验收限于 PiDone。其他项目的界面适配属于后续工作。
