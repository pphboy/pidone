# Tasks

## 1. 绑定项目的 Git 操作

- [x] 1.1 在 `src/server/engineering.ts` 复用现有 Git 执行层，核对绑定目录与 Git 元数据，并在归属明确时校正本次命令的失效工作目录。在 `tests/engineering.test.ts` 用真实 Git 验证失效路径可以恢复、归属存疑时返回具体阻塞、原 Git 配置保持完整。
- [x] 1.2 将绑定项目的整合命令接入同一校验，保留原分支、干净工作树及交付证据检查。扩展已有 Git 整合用例，核对失效路径下仍合入实际项目，以及用户改动仍受保护。

## 2. 确认时准备 Worktree

- [x] 2.1 在 `src/server/engineering.ts` 拆开 Git Worktree 与 OpenSpec change 准备，用真实 Git 验证新工作区位于绑定项目的 `.pidone/worktrees/<TaskID>`，其 Git 注册、分支、起点和项目本地忽略规则有效。覆盖由旧位置的已存工作区准备或读回 change 的路径。
- [x] 2.2 在 `src/server/runtime.ts` 的新 Task 确认中完成 Git 准备，再保存 Task、消费确认、发布事件及入队。复用现有确认错误反馈，处理重复确认和准备失败的实际 Git 状态。用受控 Runtime 与真实 Git 夹具验证有任务占用执行位时新卡片已拥有独立工作区、单次确认只生成一个 Task、失败后保留原确认并可重试，以及 OpenSpec change 在 TaskLead 启动前就绪。
- [x] 2.3 更新 `README.md` 与 `docs/usage.md`，核对新 Worktree 与项目的归属、`--data-dir` 的作用、已有工作区的保存路径及确认失败后的处理步骤与实际入口一致。

## 3. 联合验证

- [x] 3.1 运行 `pnpm typecheck` 和 `pnpm exec vitest run tests/engineering.test.ts tests/harness-runtime.test.ts tests/runtime.test.ts`，核对任务确认、排队、恢复和既有整合行为一起通过。按仓库验证指引检查适用的浏览器流程。

## 4. 核验修复

- [x] 4.1 确认创建时检查实际 Worktree 中的 OpenSpec 配置是否可读。用真实 Git 验证未完成检出的重试保留原确认和文件，修正后可复用同一工作区。
- [x] 4.2 旧 Task 缺少工作区引用时核验旧版固定路径，恢复可验证的原 Worktree。用真实 Git 验证旧任务在项目推进后仍可继续，保留工作区和实际起点。
