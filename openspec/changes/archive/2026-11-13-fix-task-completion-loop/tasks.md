# Tasks

## 1. 完成判断与 Runtime 退出

- [x] 1.1 在 `src/server/runtime.ts` 内复用并局部整理现有正式交付校验，让显式完成和续跑前判断使用同一套当前目标、实际版本、验证、预览和 Todo 事实，并确认没有尚在初始化或执行的 Worker；在 `tests/runtime.test.ts` 验证空 Todo、未完成检查项和过期证据均不能误完成。
- [x] 1.2 在 TaskLead 整次调用结束且没有用户问题及回答待处理时，于下一次 `task_continue` 前补充完成判断，通过现有完成入口收尾；添加回归用例证明证据齐全但漏调 `finish_task` 时仅执行一次 TaskLead 调用、进入 `completed` 且不再投递 `task_continue`，同时保留现有提问回答、暂停和目标更新回归。
- [x] 1.3 复用现有调度和成果发布路径完成退出，添加聚焦回归证明显式及补充完成均保留同等成果引用、只发布一次 Main 完成消息、释放位置供后续排队任务执行，并保持交付预览可用；完成通知后原 Task 仍为 `completed`。

## 2. TaskLead Harness 完成方法

- [x] 2.1 更新 `src/harness/task-lead/instructions.md` 的完成判断和主动收尾方法，并在 `docs/harness.md` 说明 Harness 主动完成与 Runtime 补充核验的责任边界；沿用现有 Harness 接线测试，确认当前正文进入实际 SDK 请求且未新增 Runtime 角色 Prompt。

## 3. 集成验收

- [x] 3.1 运行 `pnpm exec vitest run tests/runtime.test.ts tests/harness-runtime.test.ts tests/harness.test.ts tests/agents.test.ts` 和 `pnpm typecheck`，确认完成闭环与正常 Worker、问题回答、暂停和会话能力均通过回归。
- [x] 3.2 运行 `pnpm build`，再运行 `PIDONE_TEST_HARNESS_ROOT="$PWD/dist/harness" pnpm exec vitest run tests/harness.test.ts`，验证构建分发后的默认包仍能加载并包含更新方法。
- [x] 3.3 沿用 `pnpm exec tsx scripts/verify-harness.ts` 在隔离项目执行真实模型团队交付，记录已完成卡片、Main 正常交付消息及完成后不再自动续跑的证据；确认正常交付入口可用，并按原脚本规则清理本次验收资源。

## 4. 修复最新验证失败被旧成功覆盖

- [x] 4.1 在现有完成校验中先筛选当前目标和整合版本，再分别采用测试、浏览器检查的最新结果；保留完整历史并只引用生效检查。补充两类检查先成功后失败时显式及自动完成均被阻止、复测成功后自动完成且忽略其他目标或版本失败的回归，运行聚焦回归、类型检查、构建和 OpenSpec 严格校验确认 CRITICAL 已修复。

## 5. 修复提前回答被完成判断越过

- [x] 5.1 复用现有 waiter 保留已接收回答的交接引用，消费后再释放并判断完成；保持界面已回答状态、单次投递及停止清理规则。补充早到/晚到回答、目标更新回合和问题替换的聚焦回归，确认显式完成也不能越过尚未消费的答案，运行相关回归、类型检查、构建和 OpenSpec 严格校验。

## 验收记录

- WARN 修复追加验收：旧实现的提前回答、目标更新提前回答及问题替换三个用例先复现失败，修复后五个早/晚回答对照用例通过；全部聚焦回归现为 71 个用例通过，类型检查、构建、构建包 4 个用例及 OpenSpec 严格校验通过。界面仍立即保存已回答状态，重复提交继续被拒绝，已接收答案按原执行方交接一次后再允许完成；暂停、失败与关闭清理沿用现有生命周期。本轮未重新运行真实模型流程。
- CRITICAL 修复追加验收：3 个定向用例先复现旧行为失败、修复后通过，覆盖测试/浏览器最新失败阻止完成、复测成功恢复自动完成、无关目标/版本隔离，以及异步读取期间产生的新失败。当前聚焦回归共 68 个用例通过，类型检查、构建、构建包 4 个用例及 OpenSpec 严格校验通过。本轮只修确定性的结果选择逻辑，未重跑真实模型流程；下面的真实模型记录保留为前一阶段验收证据。
- 聚焦回归：65 个用例通过；`pnpm typecheck`、`pnpm build` 通过；构建后的 Harness 包 4 个用例通过。
- 真实模型完成闭环：`.pidone/harness-acceptance/2026-11-13T04-56-23-544Z/evidence.json` 最终为 `passed`。原 Task `T-ff392adab2e2` 经 Worker 完成目标更新、实现及正式验证后，未调用 `finish_task` 即由 Runtime 自动完成；完成后新增 TaskLead 调用为 0，Main 正式完成消息为 1。`application.png` 和 `completion.png` 分别记录实际交互应用与现有“已完成”列。
- 验收脚本修正了遗漏结构化回答和将 `document.title` 错判为同名 `h1` 的假设。收尾复验沿用上述真实交付版本，临时应用入口单独记录为 `applicationRecheck`，没有重跑 Task 或改写交付结果；验收进程已清理。
- 另一轮完整验收在既有目标更新控制阶段超时，失败记录保留于 `.pidone/harness-acceptance/2026-11-13T05-24-44-109Z/evidence.json`；本变更未扩大到该控制阶段的模型行为修复，完成收尾以原真实交付的专项复验结果为准。
