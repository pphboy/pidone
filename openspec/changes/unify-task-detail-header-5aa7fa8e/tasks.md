# Tasks

## 1. 共用头部与按需阅读

- [x] 1.1 在 `src/web/main.tsx`、`styles.css`、`workspace.css` 与 `components/delivery-review-shell.css` 统一默认宽度和头部，保留资料与日志展开规则。扩充 `tests/browser/task-detail-context.spec.ts`、`task-detail-reflow.spec.ts` 并核对 `task-identifiers.spec.ts`、`task-details-reader.spec.ts`：比较两入口同任务切页的宽度、操作和正文起点，检查长标题、长 ID 复制、标签折行、资料及筛选日志的宽窄屏返回与回焦。
- [x] 1.2 在 `task-elapsed.tsx`、`task-monitor.tsx` 和对应样式、双语资源中分开计时提示与纯图标监视入口。更新 `task-elapsed-layout.spec.ts` 等旧常驻文案断言，用 `task-elapsed.spec.ts`、`monitor.spec.ts` 核对两类缺失状态、键盘/触屏、按需读取、原弹窗分区及关闭回焦。同步 `docs/usage.md` 与 `docs/usage.en.md` 的详情、时长和运行详情说明。

## 2. 验收对话与空态

- [x] 2.1 在 `TaskDetails` 和 `delivery-review.tsx` 将 Review 对话开关统一到标题右侧；按显式展开决定并排或单栏，保留原会话、选版、焦点和动作限制。同步验收样式及双语提示。更新 `delivery-board.spec.ts`、`delivery-review.spec.ts`，将原隐藏顶部入口和自动并排的预期改为默认收起、手动开关，核实待审直达、真实发送一次、收起再开保留草稿和阅读位置、退改与历史版本限制。
- [x] 2.2 收紧空工具栏和空决策栏，不隐藏有内容的提示、操作或错误。补验 Review 无交付、已有证据、无可用会话及 `trash.spec.ts` 的禁用状态；核对普通页签仍跳转原会话。更新双语使用指南的验收与导航说明，对照 `README.md`、`README.zh-CN.md` 同步受影响的入口描述，核对相关链接。

## 3. 候选集成检查

- [x] 3.1 执行 `pnpm typecheck`、`pnpm exec vitest run tests/i18n.test.ts`、`pnpm build` 与 `openspec validate unify-task-detail-header-5aa7fa8e --type change --strict --no-interactive`。构建后用 `pnpm test:e2e` 分组运行上述相关浏览器文件及 `tests/browser/task-team.spec.ts` 的日志往返用例，核对中英文桌面、360px、390px 的实际布局、逐层退出与无横向溢出，准备可复现的隔离试用步骤。
