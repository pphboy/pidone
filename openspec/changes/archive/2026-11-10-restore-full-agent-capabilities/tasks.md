# Tasks

## 1. 统一完整 SDK Agent 接入

- [x] 1.1 在 `src/server/agents.ts` 及 Runtime 各创建/恢复入口移除 `readonly` 能力裁剪、固定工具允许列表和完成后的工具降级，协作工具按正常 SDK 方式追加；更新 `tests/agents.test.ts`，以 Main、TaskLead、Worker/profile 的实际文件读写和命令执行验证新建及会话恢复路径。
- [x] 1.2 恢复正常全局/项目资源发现并组合角色 packages/skillPaths，移除强制资源禁用与来源白名单；在同组 SDK 测试中验证公共 skill/extension、角色补充资源及扩展后续工具注册/激活均可用。
- [x] 1.3 将角色说明改为追加 SDK 系统提示，保留基础工具说明和项目指令；用真实 SDK 检查有效提示内容，并在 README 记录完整能力基线与正常资源配置方式，验证文档与测试使用同一装载规则。

## 2. 清理权限化分工并维护真实交付依据

- [x] 2.1 清理 `prompts.ts`、Runtime 初始输入和目标更新输入中的额外角色操作禁令，移除 `delegate_worker.mode` 的权限语义；同步工具 schema、调用方和 fixtures，以 Runtime/SDK 测试验证 TaskLead 可直接实现、Review 分工后的同一 Worker 可执行修复且 ThinkingLevel 仍按委派采用。
- [x] 2.2 移除 `Scope.writer`、`WRITER_BUSY` 及关联的读写模式阻断，将分工协调留给 TaskLead；在 Runtime/工程测试中验证完整工具不因其他成员存在被裁剪，同时保留实际工作结束、当前目标及版本证据的交付判定。
- [x] 2.3 核对 `run_check` 执行前后提交与工作区状态，使变化中的结果不能充当当前代码的成功交付证据；增加针对实际版本变化的工程/Runtime 回归，并更新 README 的协作和验证说明，确认旧版本证据仍不能完成新代码交付。

## 3. 移除应用执行额度并验证主动停止

- [x] 3.1 清理 `config.ts`、Runtime 的 `modelTurns/taskMinutes/commandSeconds` 默认值、轮数计数、自动暂停定时器及引用；同步 helpers/fakes 与配置测试，以含旧小额度的配置验证能正常加载并持续执行、不触发旧额度暂停。
- [x] 3.2 移除 CommandRunner 的隐式默认超时和工程调用硬编码的执行额度，保留实际退出、AbortSignal、进程组停止和退出清理；用真实持续命令及受控时间推进验证不被旧应用额度终止，用户 abort 与关闭仍能确认停止。
- [x] 3.3 更新 README 中限额配置示例、自动暂停和“反复继续”的说明，并替换固化旧额度行为的测试；运行相关配置、Runtime 和工程测试，确认旧配置无需数据迁移或自动重写。

## 4. 打通普通请求与现有 Chat 停止流程

- [x] 4.1 调整 `Runtime.send/getLead` 及会话恢复，使 paused/failed/completed Task 的用户新请求使用完整 Agent，并保持原任务状态、目标版本和交付历史；扩展现有 Chat/Runtime 测试验证明确普通操作能实际执行、不自动创建或恢复 Task。
- [x] 4.2 复用 `Actor.abort()` 完成按会话目标处理的停止入口，更新 `routes.ts` 和必要 Web API 调用；以真实 SDK 命令验证初始化等待和执行中的 Main 请求都能被停止、停止后的新请求仍正常执行、运行中 Task 暂停覆盖 Scope，以及非运行中 Task 的新对话可停止而不改变原 Task 状态。
- [x] 4.3 在 `chat.tsx` 原有操作位置区分“暂停任务”和“停止生成”，保持真实忙碌/停止反馈；补充现有浏览器测试覆盖已完成和已暂停 Task 的持续命令停止、可访问名称及状态保留，并回归运行中 Task 暂停。
- [x] 4.4 更新角色提示与 README 中普通操作、正式后台交付及当前事实查询的说明；用 Chat/浏览器用例验证明确的修改、测试和服务启动请求无重复审批或新 Task，覆盖 B 已保留旧状态、A 后来交付、B 主动查询最新状态并检查入口的回归，实际失败在原会话反馈。

## 5. 完整链路与范围验收

- [x] 5.1 运行 `pnpm typecheck`、`pnpm test`、`pnpm build` 和 `pnpm test:e2e`；确认现有会话隔离、消息提醒、附件、ThinkingLevel、日志和真实交付证据检查通过，任何失败按具体变更修复后再记录结果。
- [x] 5.2 使用独立 Git/OpenSpec 验证项目和新的运行数据，由真实模型通过正式 Main Chat 完成普通文件修改、命令验证和已有服务启动；保存实际文件差异、工具结果、HTTP/浏览器可访问证据及未新增 Task 的记录，并验证失败反馈和清理验收进程，不操作当前 TODO 数据或冒充已通过验收。
- [x] 5.3 对照三个 delta spec 完成最终一致性检查并运行 `openspec validate restore-full-agent-capabilities --type change --strict --no-interactive`；确认所有角色与状态均无残留权限裁剪、应用额度或错误测试断言，工件无孤立任务和新增权限/服务管理子系统，再按实际完成情况更新清单。

## 验收记录

真实模型通过正式 Main Chat 完成修改、测试、后台服务启动、同进程复用及失败命令反馈，三次普通请求均未新增 Task。证据：`.pidone/capability-acceptance/20261110T062643Z/evidence.json`，截图位于同目录；验收服务和独立工作台进程均已停止，端口已释放。

自动检查：`pnpm typecheck`、`pnpm build`、64 项 Vitest 测试、22 项 Playwright 测试均通过；最终 SDK/原生命令/协议聚焦复核 24 项通过。OpenSpec 严格校验通过。权限裁剪、自动额度及相关反向测试已清理，现有 TODO 工作台和服务进程未重启。

本轮核验修复：初始化中的请求先登记取消状态，停止后不会再分发旧请求；同一 Agent 可继续处理停止后提交的新请求，包含初始化未完成时的新输入。已补 B 保留旧进度、A 完成交付、B 重新查询并通过真实 SDK 命令检查 HTTP 入口的回归。新增取消回归先在旧实现上失败，再在修复后通过。全量 67 项 Vitest、22 项 Playwright、类型检查、构建及严格规格校验均通过。4310 当前由 `perf-improve-chat-ui` 工作树提供，本轮未替换该运行实例。
