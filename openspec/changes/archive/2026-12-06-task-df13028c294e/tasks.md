# Tasks

## 1. 红点与批量已读

- [x] 1.1 用现有 `pendingMainActionIds` 与浏览器已读 ID 推导红点，只有显式点击才批量保存当时已知的待处理项，不改原卡资格。用定向测试核对无记录初始状态、已读与新 ID 并存、无效记录降级和已确认 ID 不因重取而丢失。
- [x] 1.2 按 A（修订 2）在面板关闭按钮旁接入纯双勾图标、双语名称和提示、无未读不可操作及保存失败就地提示；用 `pnpm exec vitest run tests/i18n.test.ts` 和桌面／360px Playwright 验证无常驻文字、键盘可操作、焦点可见、Escape 回焦与无横向溢出。同步 `docs/usage.md`，核对使用说明包含同源保存范围、纯提醒及交付不亮点、已读不代替处理。

## 2. 工作台集成验证

- [x] 2.1 扩展 `tests/browser/message-center.spec.ts` 或 `tests/browser/z-chat.spec.ts` 的消息场景并运行适用用例，验证跨 Main 会话批量清点后原卡仍可操作；打开、关闭、跳转不自动清点；刷新及重连不重亮已读卡，纯提醒与交付可回查但不亮点，新待处理才重新亮点。保留重试、精确跳转及草稿回归；用受控消息验证，不依赖真实模型或系统通知投递。
- [x] 2.2 运行 `pnpm typecheck`、`pnpm build` 和变更严格规格校验；记录实际结果与桌面、窄屏验收证据。

## 验证记录

- `pnpm typecheck`、`pnpm build`、`openspec validate task-df13028c294e --strict` 均通过。
- `pnpm exec vitest run tests/message-read.test.ts tests/message-center.test.ts tests/i18n.test.ts`：10 项通过。
- Chromium 定向消息回归：14 项通过，包含 1440px / 360px 的双语键盘、提示与布局，以及跨会话已读、持久化、重连与原卡导航。使用受控服务，不依赖真实模型和系统通知投递。

## Workflow follow-up

- 按项目交付流程验证、归档并核对更新后的正式工作台规格，保留关联任务既有交付记录。
