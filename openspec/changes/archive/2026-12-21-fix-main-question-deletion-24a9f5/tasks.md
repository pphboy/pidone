# 实施清单

## 1. 收窄 Main 删除保护并核对现有交互

- [x] 1.1 在 `src/server/store.ts` 的删除事务中只排除当前普通文字、单选、多选问题，保留原有其余校验。在 `tests/main-session-delete.test.ts` 调整原先文字题一律拒删的断言，覆盖三类放行、已保存问题重开后可删、无代答和额外模型调用、删除后问题及提醒不可再读，执行 `pnpm exec vitest run tests/main-session-delete.test.ts`。
- [x] 1.2 在同一服务端套件补充确认、操作、任务范围评审及普通问题与有效目标变更并存时的拒删断言，核对错误原因、原卡和待办不变。保留并通过旧题被替换、回答提交中、有效提案、记忆、交付审核、未完成任务依赖、最后一个 Main 和跨项目保护回归。
- [x] 1.3 在 `tests/browser/chat-session-delete.spec.ts` 用隔离夹具 `fixture:visual-preview` 与 `fixture:chat:slow` 覆盖未选 A/B、普通反馈、停止、空闲后原行确认删除及刷新；验证删除未请求回答、仅目标提醒消失、切换和焦点保持原规则。另核对取消或明确拒绝后原问题和草稿仍可用。执行 `pnpm typecheck`、`pnpm build` 后运行 `pnpm test:e2e tests/browser/chat-session-delete.spec.ts --workers=1`。
- [x] 1.4 同步 `docs/usage.md` 和 `docs/usage.en.md` 中永久删除 Main 的条件与操作，逐项对照放行和拒绝的例子，检查双语 README 既有入口与锚点、`git diff --check` 和本变更严格校验。
