# Tasks

## 1. 团队日志行

- [x] 1.1 按仓库 `ai-workspace-ui` 指引及挂载原型调整 `task-team.css` 和必要的 `styles.css`/`task-log.tsx` 局部选择器；限定团队行，消除长文本伪元素提示，保留 aria-label 和键盘焦点，约 180ms 柔和圆角 Hover、选中底色及左侧标记，不改变行几何；减少动态效果时取消过渡。用浏览器检查长短行 Hover 和选中样式、焦点，以及其他按钮的提示未被禁用。
- [x] 1.2 在 `tests/browser/task-team.spec.ts` 的既有夹具上新增或扩充针对性断言：Hover 前后几何稳定、没有 aria-label 浮层、没有更换所读记录，选中和 Hover 可区分、键盘打开和返回、减少动态效果；在构建后运行相关用例通过。

## 2. 团队日志阅读器

- [ ] 2.1 在 `task-team.tsx` 同步命令区与标题的显示判定；命令区完整保留现有公开 summary 一次，标题使用真实短事件名，非命令步骤保留原摘要；复用既有状态、说明、正文及输出，固定文案简中/英文齐全。运行 `pnpm typecheck` 和 `pnpm exec vitest run tests/i18n.test.ts`。
- [x] 2.2 按原型调整 `task-team.css` 阅读器标题、身份时间、元信息及命令/输出区和正文的层级与留白，保持既有内容限制、布局与焦点；使用主题令牌及原有容器响应布局。通过宽屏、360px 与 Chat 并排场景检查长命令、长 ID、正文无横向撑宽。
- [ ] 2.3 扩充 `tests/browser/task-team.spec.ts`、`task-log-records.spec.ts` 或 `task-detail-reflow.spec.ts` 适用现有用例：长命令仅出现在命令区一次且原文完整；其他无命令摘要、状态、输出、说明与公开消息内容保留；验证两种语言及异常长提示，不改动业务数据。构建后运行新增/调整用例。
- [x] 2.4 更新 `docs/usage.md` 的团队日志阅读说明，准确记录悬停不弹长文本提示及命令区去重，核对与既有阅读路径、内容限制一致。

## 3. 集成与验收

- [ ] 3.1 执行 `pnpm typecheck`、`pnpm exec vitest run tests/i18n.test.ts`、`pnpm build`；使用隔离夹具端口按 `docs/validation.md` 运行 `tests/browser/task-team.spec.ts`、`tests/browser/task-log-records.spec.ts`、`tests/browser/task-detail-reflow.spec.ts`，记录实际结果；确认实时跟随、旧窗口、筛选、前后导航、焦点及独立运行详情完整保留。按实际风险运行必要的相关现有检查，不另建测试基础设施。
- [ ] 3.2 在真实构建的工作台捕获桌面 Hover/选中与长命令详情、360px 或并排受限阅读的截图，对照原型及参考图验收柔和反馈、标题不重复、正文层级和内容边界；核对改动没有超出确认范围，并汇报检查所用构建及真实证据。

## Workflow follow-up

- 通过项目交付校验后按现有 OpenSpec 流程归档、整合及验证实际交付版本。
