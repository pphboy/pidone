# Tasks

## 1. 让待处理行呈现现有已读状态

- [x] 1.1 在 `src/web/components/message-center.tsx` 和 `src/web/workspace.css` 采用 B 版，铃铛和待处理行共用现有未读判定；未读行有浅蓝整行底色、左侧短线及简中／英文非视觉提示，已读行仍是普通可点击的「待处理」，历史不参与。在 `tests/browser/message-center.spec.ts` 利用现有受控场景核对桌面／360px 下已读与未读并存的实际渲染、双语可访问状态、键盘焦点、无溢出，以及点击双勾就地清除高亮而行顺序不变；运行 `pnpm exec vitest run tests/i18n.test.ts`。同步 `docs/usage.md`，核对其中明确区分「标为已读」和「处理原卡」。
- [x] 1.2 扩展 `tests/browser/z-chat.spec.ts` 中跨 Main 会话的一键已读回归：在受控数据下验证原卡仍可定位和操作、打开或跳转不自动标记、同源刷新及 SSE 重连不恢复已读行高亮、随后新到的待处理项才高亮并点亮铃铛；纯提醒和交付无未读标记。

## 2. 整体验证

- [x] 2.1 运行 `pnpm typecheck`、`pnpm build`、变更严格校验及 `message-center.spec.ts` / `z-chat.spec.ts` 中适用的消息回归，覆盖存储写入失败降级、历史分页和精确跳转。用桌面与 360px 运行截图对照 B 原型的混合列表，不以断言 class 名替代实际视觉核对；记录命令、结果和证据。

验证：`pnpm typecheck`、`pnpm build`、双语 5 项、`openspec validate task-ea7cbbadce80 --strict`、消息面板 14 项及跨会话定向 4 项均通过（`check-834ec06085f1`）。桌面 1440px 和 360px 混合截图已实际核对：浅蓝底及短线匹配 B，普通待处理的标题和图标维持原样，窄屏未横向溢出。截图由 `message-center.spec.ts` 的 `mixed pending` 用例生成。
