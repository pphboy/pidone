# Tasks

## 1. 成员条稳定分组与交互

- [ ] 1.1 在 `TaskTeam` 中按真实执行角色和状态派生成员条顺序（TaskLead、running Worker、其余 Worker，同组保持原顺序），不修改原执行数组和其他列表；使用既有受控夹具新增浏览器断言：混合状态、多个 TaskLead、同组稳定、无活跃成员、同名成员、无成员及筛选下拉原顺序。
- [ ] 1.2 复用 SSE 和现有成员卡身份、横滚及动画逻辑，实现新成员、状态跨组时即时重排和范围更新。验证数量不变的状态切换、新成员加入、普通输出及组内状态更新不重排、首组与主动横翻历史、焦点/选中 ID、成员筛选和日志正文/列表阅读位置不丢失；显式选择条外成员仍定位。覆盖桌面及 360px，保留减少动态效果与隐藏页签不补播的既有用例。
- [x] 1.3 更新 `docs/usage.md` 的成员排列说明，与 delta 一致；移除旧的“状态更新不改变排序”口径，明确仅成员条受影响。核对没有新增设置、请求、存储、视觉控件或无关重构。

## 2. 集成回归

- [ ] 2.1 运行 `pnpm typecheck`、`pnpm build`，在生产构建上运行 `pnpm exec playwright test tests/browser/task-team.spec.ts tests/browser/task-detail-reflow.spec.ts tests/browser/task-log-records.spec.ts` 和必要的共用详情回归，记录实际结果；实测打开团队、实时结束/加入以及横翻查看历史，确认首组活跃优先且日志上下文不受干扰。区分受控夹具证据与真实模型行为。
- [ ] 2.2 核对所有验收场景与实际改动，运行 `openspec validate task-c22af6b9bfec --type change --strict --no-interactive`，确认变更仅修改受评审条款、成员条及对应测试和使用说明。

## Workflow follow-up

- 依项目既有交付流程归档 change、整合并复核当前主线及实际交付入口，不覆盖并行任务成果；记录整合版本的验证证据。
