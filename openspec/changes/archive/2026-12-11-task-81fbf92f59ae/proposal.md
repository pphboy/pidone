# Proposal

## Why

用户截图中，Chat 顶栏的「新建 Main 会话」按钮在未交互时仍有浅蓝底与蓝色笔形图标，看起来像已选中的切换项，与相邻工具按钮不一致。它是一次性动作，不需要常驻选中样式。

## What Changes

- 让顶栏「新建 Main 会话」按钮的默认与悬停样式直接沿用相邻 Split、会话列表按钮的公共图标按钮样式。
- 保留现有图标、尺寸、热区、位置、键盘焦点、双语提示、快捷键、创建及在途禁用行为；共享的 Main/Task Chat 顶栏在独立、并排及窄屏均适用。
- 不改其他入口、顶栏布局、全局主题或交互逻辑；无新增原型或组件。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：补充 Chat 顶栏新建 Main 与同组普通工具图标的默认和悬停一致性要求。

## Impact

- `src/web/styles.css`：移除专属强调及悬停覆盖；复用现有 Button。
- `tests/browser/chat-new-main.spec.ts`：补充定向样式回归，继续执行现有创建、焦点、快捷键及防重检查。
- `docs/usage.md`：更新 Chat 顶栏对应描述。无服务端、API、数据或依赖改动。
