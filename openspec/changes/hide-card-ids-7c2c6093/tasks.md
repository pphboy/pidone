# Tasks

## 1. 移除看板卡面的 ID 行并保留原操作

- [x] 1.1 在 `src/web/main.tsx` 的 `TaskCard` 删除 ID 展示节点及其不再使用的缩写逻辑，清理 `src/web/workspace.css` 专属样式。核对标签后直接渲染状态行、无标签无占位，原复制按钮仍绑定完整 ID；运行 `pnpm typecheck`。
- [x] 1.2 更新 `tests/browser/task-identifiers.spec.ts` 中要求卡面展示 ID 的断言，复用现有看板样例检查新旧任务、长标题、有无标签及状态行位置，覆盖 ID 片段搜索、复制原值不导航、打开详情核对和历史直链。保留键盘、触屏、复制失败和详情复制断言。运行 `pnpm build` 后执行 `pnpm test:e2e tests/browser/task-identifiers.spec.ts`，核对中英文桌面及 360px 结果。
- [x] 1.3 同步 `docs/usage.md` 和 `docs/usage.en.md`：卡面不列出 ID，仍能直接复制、按 ID 搜索和在详情查看。对照双语 README 入口与当前命名规则，确认原有说明及链接仍准确；运行 `git diff --check`。
- [x] 1.4 在上述构建上运行 `pnpm test:e2e tests/browser/workbench.spec.ts tests/browser/delivery-board.spec.ts -g 'tag cards hold their hierarchy|four equal columns'`，核对看板标签、日志、进度、待审核摘要、耗时和窄屏滚动无回归。运行 `openspec validate hide-card-ids-7c2c6093 --type change --strict --no-interactive` 检查规格增量。
