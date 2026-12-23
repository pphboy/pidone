# Tasks

## 1. 对齐两个设置视图的搜索与筛选

- [x] 1.1 在 Skills 清单与设置模式加载页局部复用表单样式、搜索图标及清空操作，补齐双语提示和无匹配重置；验证清空只清词并回焦，重置清本页条件，不改勾选。
- [x] 1.2 按 A v1 对齐页头、说明、常驻筛选、表头和列表，适配窄屏换行与独立滚动；在 `tests/browser/skills-unified-list.spec.ts` 等现有用例中补充两页样式、无横溢、键盘与筛选检查，对照设置框高 32px、圆角 7px、左右内边距 10px，检查纯图标提示。
- [x] 1.3 同步 `docs/usage.md` 和 `docs/usage.en.md` 中搜索与重置的区别，核对双语说明与真实入口；构建后运行对应 Skills 定向用例并记录结果。

## 2. 管理加载候选与返回清单

- [x] 2.1 仅在加载管理设置视图调整候选摘要、展开、全选栏和底部操作，提供双语纯图标及未保存增减数；以长描述和跨来源选择核对展开不改勾选、批选只影响匹配可选项、计数覆盖完整草稿。
- [x] 2.2 沿用真实保存和返回路径，保留跨项目影响说明、失败与冲突保护；在 `tests/browser/first-run-skills.spec.ts` 等补充管理往返和计数检查，验证取消与 Esc 不写、保存可重读、返回恢复清单筛选位置及入口焦点。
- [x] 2.3 更新两语使用指南的加载页说明并核对两语 README 相关入口，按影响同步。运行 `pnpm typecheck`、`pnpm exec vitest run tests/i18n.test.ts`、`pnpm build`，再执行 `pnpm test:e2e tests/browser/skills-unified-list.spec.ts tests/browser/first-run-skills.spec.ts` 并检查相关 Agent 资源回归，确认无项目及首次引导仍可用，记录结果。
