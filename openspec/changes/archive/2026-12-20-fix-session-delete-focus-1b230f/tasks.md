# Tasks

## 1. 修复行内确认删除后的焦点

- [x] 1.1 在 `tests/browser/chat-session-delete.spec.ts` 替换唯一匹配项删除后搜索框获焦的旧断言，补充普通列表中间行、筛选末行和唯一结果的回归。检查成功期间搜索框不获焦、最终标题或空列表实际获焦，直接打字查询不变、Tab 分别到同一行复制或空结果「清空搜索」。
- [x] 1.2 调整 `src/web/components/chat.tsx` 中 `SessionPicker` 的本地删除回焦，按删除前展示顺序在剩余结果中先向后、再向前找标题，无结果用列表。通过上述用例核对当前与非当前删除，尤其是聊天接续对象不在筛选结果时，查询、列表位置、其他会话草稿和附件不受影响。
- [x] 1.3 统一处理删除响应与实时移除先后到达的回焦，防止已移焦或已关闭列表时再次抢焦。利用现有隔离测试延迟请求或响应复验，保留原行确认默认聚焦取消、× / Esc 回到垃圾桶、拒删反馈与防重提交断言；补查键盘可见焦点及窄屏触控点时间后删除。
- [x] 1.4 同步 `docs/usage.md` 和 `docs/usage.en.md` 的永久删除 Main 会话小节，分别说明列表落点和当前聊天接续；对照两语内容与 README 现有指向，核对链接有效且不引入新操作。

## 2. 整合前检查

- [x] 2.1 运行 `pnpm typecheck`、`pnpm build`，再运行 `pnpm test:e2e tests/browser/chat-session-delete.spec.ts tests/browser/chat-session-actions-v5.spec.ts tests/browser/chat-session-rename.spec.ts tests/browser/chat-sessions-v3.spec.ts --workers=1`。核对删除、单行图标、改名回焦、主动搜索和布局回归结果，并执行 `openspec validate fix-session-delete-focus-1b230f --type change --strict --no-interactive` 及 `git diff --check`。
