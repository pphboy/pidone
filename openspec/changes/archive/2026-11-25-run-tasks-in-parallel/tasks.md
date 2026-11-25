# Tasks

## 1. 按 Task 调度后台执行

- [x] 1.1 在 `src/server/runtime.ts` 用 Scope 的在途执行替换全局 `activeTask`，覆盖确认、继续、收尾和删除入口。改写 `tests/harness-runtime.test.ts` 的排队用例，通过正常确认入口保持 A、B 的调用进行中，断言 C 在自己的 Worktree 收到一次 `task_start`；再次调度后仍只有一次，并保留工作区注册和重复确认的断言。
- [x] 1.2 将结构化问题、回答归属和 `ask_main` 的后台执行判断关联到所属 Scope。在受控 Runtime 测试中让 A 等回答、暂停 B、观察 C 产生新进展，再回答 A 并续接 B；断言仅 A 收到一次答案，B 在原 Scope 启动一次，其他 Task 继续。
- [x] 1.3 更新 `tests/runtime.test.ts` 中依赖“下一项排队”的等待、整合受阻与收尾用例，让并行的另一个 Task 在原 Task 的状态转换前后均可推进。运行 `pnpm exec vitest run tests/runtime.test.ts tests/harness-runtime.test.ts tests/chat.test.ts`，核对原有暂停、删除、控制调用、通知去重与关闭断言仍通过。
- [x] 1.4 更新 `docs/usage.md` 和 `docs/harness.md` 的创建、等待、续接与收尾说明。逐处核对原来提到全局调度槽的段落，区分跨 Task 调度与同一会话内已接受消息的排队。

## 2. 同一目标分支顺序整合

- [x] 2.1 在 `src/server/engineering.ts` 协调同一项目、同一目标分支的项目写入，轮到时读取目标并准备或核对候选，写入前重核来源与目标。在 `tests/engineering.test.ts` 用两个独立 Worktree 并发请求整合兼容改动；两次调用均须成功，核对后一候选的目标提交等于前一项的整合提交、分支含两项修改、各 Task 工作区指向各自记录的版本。
- [x] 2.2 将等待接入现有停止信号，在成功、异常和中止后释放分支。用受控的在途整合挡住后来的请求，中止等待者，验证它能在前一项结束前退出，之后没有迟到写入，后续有效请求仍可整合。运行 `pnpm exec vitest run tests/engineering.test.ts`，覆盖既有外部修改、冲突与部分写入保护。
- [x] 2.3 在 `docs/usage.md` 补上两项 Task 先后合入同一分支的例子，在 `docs/harness.md` 说明候选准备、受保护写入和 Task 工作区同步的界限；以两项成功交付各自的整合提交核对文档中的验证归属。

## 3. 整体验证

- [x] 3.1 运行 `pnpm typecheck`、`pnpm test` 和 `pnpm build`，记录结果。分别报告受控 SDK 的并行调用记录和真实 Git 仓库的最终分支、Task 工作区版本。

## 本次验证记录

- `pnpm typecheck` 和 `pnpm build` 通过。Vite 提示前端主包超过默认的 500 kB 提示阈值。
- 初次全量运行中有 4 个 Git 工程用例超时。Vitest 测试环境设置 `OPENSPEC_TELEMETRY=0` 后，真实 OpenSpec CLI 调用沿用原断言时限完成。`pnpm test` 通过 31 个文件、354 个用例。Runtime、Harness 与聊天专项通过 123 个用例，Git 工程专项通过 66 个用例。
- 受控 SDK 记录到 A、B、C 的 TaskLead 在各自工作区分别收到一次 `task_start`。另一个用例记录到 A 等待、B 暂停时 C 产生新进展，随后 A 独自收到一次回答，B 在原 Scope 续接。
- 真实 Git 临时仓库的一次运行中，目标分支从 `2544000` 先合入 A 至 `e3b124b`，再合入 B 至 `ece31ec`。A 的工作区保留在前一提交，B 和目标分支指向后一提交。目标分支同时包含 `page.txt` 与 `second.txt`。测试也确认 B 先前被取消的等待没有写入。
