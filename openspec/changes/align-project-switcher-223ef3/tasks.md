# Tasks

## 1. 弹窗布局、统计和搜索

- [x] 1.1 在 `ProjectManagerContent` 对齐首页工具栏、统计、清空搜索和纯加号入口，保留原标题与关闭入口。复用或补齐双语资源，验证同名路径筛选、无匹配、清空回焦与统计不变，检查读取中、空列表和失败重试不混淆。
- [x] 1.2 按 B v1 调整弹窗四列和窄屏布局，完整路径与准备／错误提示放在名称下，保留当前标记、独立状态和任务数。扩展项目浏览器用例，在桌面测量 850px 弹窗、48px 工具栏并检查长列表滚动时标题、工具栏、列头不移位，360px、390px 检查重排、触控尺寸和无横溢。
- [x] 1.3 同步 `docs/usage.md` 与 `docs/usage.en.md` 中首页与项目弹窗的区别、搜索和当前标记，核对两语 README 上手入口并按影响同步必要摘要，检查链接和原锚点。

## 2. 行操作和上下文保护

- [x] 2.1 将打开、另开、启停、更多按首页顺序常驻为纯图标，保留当前行按钮、其他项目链接及已有加号和菜单流程。补齐双语提示和可访问名称，验证悬停、键盘焦点、触屏和首末行菜单不受滚动容器裁切，确保操作说明与两语使用指南一致。
- [x] 2.2 调整 `tests/browser/multi-project.spec.ts` 等受影响定位并补充针对性检查，验证当前项目原位打开、其他项目两种打开方式、添加、启停与移除确认及取消、跨标签更新；保留草稿、附件离页保护、退出回焦及首页五列回归断言。

## 3. 候选版本联查

- [x] 3.1 运行 `pnpm typecheck`、`pnpm exec vitest run tests/i18n.test.ts`、`pnpm build`，再运行 `pnpm exec playwright test tests/browser/multi-project.spec.ts tests/browser/project-home-flow.spec.ts tests/browser/branding.spec.ts --workers=1` 及新增相关用例，核对中英文桌面与窄屏结果，执行 `git diff --check` 和本 change 的 OpenSpec 严格校验。
