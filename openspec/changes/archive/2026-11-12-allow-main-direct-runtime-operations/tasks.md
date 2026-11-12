# Tasks

## 1. Main 运行职责与行为验收

- [x] 1.1 修改 `src/harness/main/instructions.md` 的角色概述、执行授权和交付汇报规则，明确 Main 可直接启动、停止、重启既有项目并完成不改项目定义的必要准备；保留项目变更的 Task 确认流程，运行 `pnpm exec vitest run tests/harness.test.ts tests/agents.test.ts tests/agent-execution.test.ts` 验证默认包加载、恢复及完整工具能力。
- [x] 1.2 增加聚焦的 `scripts/verify-main-runtime.ts`，复用既有真实模型接入、正式 Main 会话路径和隔离测试配置，准备带启动及构建脚本的既有项目夹具；通过冷启动、已有服务复用、明确重启和停止场景，核对实际 HTTP 状态、进程变化、回复后服务仍运行、无新增 Task / 目标确认 / change / worktree / Worker，不能用强制工具调用代替 Main 自主判断。
- [x] 1.3 在同一验收中补充必要构建准备、需要项目修复的启动失败、既有暂停或完成 Task、Main 会话重建及新的代码变更需求；检查受保护项目文件和旧 Task 目标/版本/验收依据保持不变，运行失败真实反馈，代码变更仍等待目标执行确认，既有成果进程退出的入口可用性按原机制如实更新。
- [x] 1.4 同步 `README.md` 与 `docs/harness.md` 的 Main 职责、运行请求授权、失败转修复目标、包重新加载和新验收命令；逐项核对用户“运行当前项目”只经过当前聊天中的执行与结果反馈，没有模式开关、重复确认或新增任务卡。
- [x] 1.5 执行 `pnpm exec tsx scripts/verify-main-runtime.ts`，取得真实 Main 的公开对话、Bash 工具归属、HTTP/PID 检查及状态不变证据；输出脱敏结果并验证结束后只清理本次隔离服务，未修改日常 TODO Demo、旧 Task 或全局模型配置，未将受控模型结果当作角色行为实测。

## 2. 构建与集成回归

- [x] 2.1 运行 `pnpm typecheck`、`pnpm build` 和 `pnpm exec vitest run tests/runtime.test.ts tests/preview.test.ts`，确认类型与构建通过，原 Task 确认、暂停、停止及正式成果运行校验继续成立。
- [x] 2.2 运行 `PIDONE_TEST_HARNESS_ROOT="$PWD/dist/harness" pnpm exec vitest run tests/harness.test.ts`，确认构建包可加载新规则且保持原有恢复和包替换能力；核对最终差异只涉及默认 Main 方法、文档与必要验收，没有新增运行时分流器、权限层或进程管理系统。
