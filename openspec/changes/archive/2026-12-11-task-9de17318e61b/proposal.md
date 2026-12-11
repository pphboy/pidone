# Proposal

## Why

用户的四张截图显示，「查看提案」及 Task Details 已有足够大的阅读窗口，但原型画布仍固定在 220px，重复标题和分散的元数据占用空间，文件选中态偏硬、原型入口只有末端小图标易于漏点。已比较两版交互原型，用户选择 A「保留左栏」并确认范围：在原位置让原型占满剩余阅读空间，同时保留来源与确认上下文。

## What Changes

- 待确认与历史提案详情、Task Details 的已采用原型阅读区采用相同的紧凑预览布局：单一标题层级、版本及更新时间、可查完整引用路径，带图标的渲染/只读源码文字切换，右侧刷新及 ZIP 导出。
- 两处画布及源码利用剩余阅读高度；宽屏保留文件或资料栏，窄屏保留逐层返回。历史只读标识、创建确认底栏及真实失败反馈继续可达。
- 共享 ChangeReader 文件选中以柔和灰蓝圆角底色及文字强调替代硬左侧描边；当前原型与文件不同时标为选中。保留目录、追踪文件标记、键盘与返回阅读上下文。
- 提案 Prototype 列表、任务资料区的原型标题、版本和末端图标共同形成整行按钮；同一详情内可直接打开或切换，不再只依赖眼睛图标。
- 依据选定原型 A（`sessions/S-d1c642a57e63/attachments/preview-keep-context-v1/`，评审 `msg-aa7ee272277a`）核对生产界面，使用真实受控应用浏览器回归及截图验证，不引入演示外壳或样例数据。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: 提案/任务 Change 文件选择、已选原型入口、原型阅读区的空间布局和操作层级。

## Impact

复用 `src/web/components/proposal-review.tsx`、`change-reader.tsx`、`prototype-attachment.tsx`、`preview-frame.tsx`、Task Details（`src/web/main.tsx`）及相应样式、国际化资源。更新 `docs/usage.md` 和受影响的浏览器回归。沿用现有 API、原型引用、版本校验、沙箱、加载/失败/刷新/导出、任务创建和运行行为。

不重设计 Chat 原型卡、独立预览窗口和目标变更卡，不新增全屏窗口或设置，不改变其他 Task Details 页签、原型内容或数据模型，不扩展服务端或工程执行流程。
