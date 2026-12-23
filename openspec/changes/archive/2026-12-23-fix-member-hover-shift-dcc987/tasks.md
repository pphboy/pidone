# Tasks

## 1. 修复成员区重复提示并验证布局稳定

- [x] 1.1 在 `tests/browser/task-team.spec.ts` 补充三人短列表回归，构建后在基线重现长名称的第二行或末行出现通用提示或额外滚动范围，记录移入、停留、跨行、移到漏斗、移出及 Tab 聚焦时的尺寸、位置与提示内容。
- [x] 1.2 让 `src/web/styles.css` 的抽屉通用提示排除团队专用提示触发器，清理 `src/web/components/task-team.css` 对应冗余覆盖。重新构建后验证短列表仅展示对应提示，列、相邻行和日志区不位移，无新增滚动条或误显翻页。
- [x] 1.3 扩展现有长列表定向检查，在已滚动位置核对成员、漏斗和可用翻页按钮的单一提示、滚动范围、翻页状态和日志阅读位置。运行 `pnpm typecheck`、`pnpm build` 及 `pnpm exec playwright test tests/browser/task-team.spec.ts` 相关用例，确认可见焦点、纯图标热区、详情与筛选、活动反馈及其他抽屉按钮提示未回退。
- [x] 1.4 核对 `docs/usage.md` 与 `docs/usage.en.md` 的团队操作说明，受影响内容同步两语；若原说明已涵盖恢复的行为则记录判断。运行 `openspec validate fix-member-hover-shift-dcc987 --type change --strict --no-interactive` 和 `git diff --check`，确认检查通过。
