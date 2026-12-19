# Tasks

## 1. 详情仅保留 Task ID

- [x] 1.1 在 `src/web/main.tsx` 的共用详情移除 Change Name 行与专属复制逻辑，清理无调用的中英文键。核对新旧任务均只有一个标识与复制入口，卡片和资料读取仍使用原数据；运行 `pnpm exec vitest run tests/i18n.test.ts`。
- [x] 1.2 更新 `tests/browser/task-identifiers.spec.ts` 与 `task-team.spec.ts` 中依赖第二行的断言。构建后运行对应 Playwright 用例，验证完整 Task ID 可查看、触屏与键盘复制读回、提示与失败反馈、无误导航、旧直链及 OpenSpec Change 阅读。
- [x] 1.3 同步 `README.md`、`README.zh-CN.md`、`docs/usage.md`、`docs/usage.en.md`；逐一核对入口与链接，两语均不再承诺从详情顶部单独复制变更名，保留新旧标识命名事实。

## 2. 按 A v1 对齐标题操作

- [x] 2.1 在现有 Sheet 的任务顶栏局部统一对话、移入回收站、关闭的尺寸、间距、颜色、交互提示和热区。确认标题左列完整换行，按钮相对整个标题块居中，垃圾桶仅悬停或键盘聚焦时警示，通用关闭样式不受影响。
- [x] 2.2 在现有详情浏览器用例中补充短标题、多行标题与长 ID 的双语桌面及 360px 检查；执行 `pnpm typecheck`、`pnpm build` 后用 `pnpm test:e2e` 运行相关用例，比较实际边界框、图标样式、提示和焦点，核对截图无重叠、无空行或横溢。
- [x] 2.3 在隔离夹具中运行看板、演进共享详情、回收站及验收页相关定向回归，实测进入对应 TaskLead 会话、移入回收站、关闭回焦与按钮按状态隐藏或禁用；核对 A v1 对照结果并运行 `git diff --check` 和本 change 的 OpenSpec 严格校验。
