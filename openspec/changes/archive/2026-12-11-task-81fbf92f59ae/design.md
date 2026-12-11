# Design

## Context

`src/web/components/chat.tsx` 的 `.deck-controls` 已由同一 `Button` 渲染 Split、SquarePen 和 MessageSquare。`src/web/components/ui.tsx` 中 Button 默认使用 ghost/icon 变体；`src/web/styles.css` 的 `.btn-ghost` 使用 `--aw-muted` 和透明底，悬停使用 `--aw-hover` / `--aw-ink`。但 `.deck-controls .new-main-button` 以及其 `:hover` 两个规则对新建按钮单独覆盖颜色与背景。现有尺寸由 `.deck-controls .btn` 和 `workspace.css` 中 docked-chat 规则共享。

## Goals / Non-Goals

- 通过删除局部覆盖恢复公共样式这一唯一来源，不增加新视觉令牌或重复声明。
- 不修改组件结构、全局 Button CSS、尺寸规则、标题和焦点提示布局、事件回调或禁用条件；保留 `.new-main-button` 类供现有键盘提示选择器和测试定位使用。

## Decisions

- 在 `src/web/styles.css` 删除 `.deck-controls .new-main-button` 和 `.deck-controls .new-main-button:hover` 两个纯视觉规则。公共 ghost 已提供所需效果；改写成同色专属规则会继续造成维护分叉，新增变体也没有必要。
- 保留 `SquarePen size={16}` 和现有命中区域。该需求是样式同级，不要求不同语义图标的路径完全一致或改动旁边 Split 的尺寸。
- 复用 `tests/browser/chat-new-main.spec.ts` 的隔离会话与现有布局夹具。补充实际计算样式对照：默认透明底、前景、边框、圆角和热区与会话列表普通按钮相同；桌面再对照 Split 的普通按钮样式。分别悬停并等待公共过渡完成比较，新建按钮移出后且未聚焦应回到默认；覆盖桌面独立、320px 并排和 360px 独立的适用布局，复用现有功能/禁用/焦点用例，不引入截图基准库。保存实际前后或最终对照截图，明确受控浏览器证据边界。

## Risks / Trade-offs

- 删除所有 `.new-main-button` 引用会误删焦点提示或定位依据 → 仅删除上述两个视觉覆盖规则，不清理其他引用。
- 比较样式时鼠标尚停留或过渡尚未结束可能导致不稳定断言 → 在默认态将鼠标移出并避免键盘聚焦；悬停通过已有 Playwright 等待机制检查最终计算样式。
- 此次是单一 CSS 调整，按现有构建与交付流程发布；无需数据迁移、额外运行配置或架构变更。
