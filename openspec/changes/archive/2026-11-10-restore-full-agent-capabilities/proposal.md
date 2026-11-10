# Proposal

## Why

Main、TaskLead、Worker 本应都是完整功能的 Agent，但当前实现按角色、委派模式和 Task 状态裁剪工具，并替换 SDK 基础提示、屏蔽正常资源发现，使“执行命令、修改文件、把已有服务跑起来”等普通请求无法完成。用户已明确要求所有 Agent 保留完整能力，因此需要纠正这些额外限制及固化它们的规格和测试，而不是只给 Main 补一个服务启动特例。

## What Changes

- 所有角色使用同一完整 SDK Agent 能力底座；角色描述分工、上下文、模型和方法，Task 协作工具在正常能力之上追加，不作为基础工具白名单。
- 保留 SDK 正常 Agent 系统提示和资源发现，按实际配置加载项目指令、skills、extensions、提示模板及角色补充资源；清理应用强制禁用和替换默认行为的接入方式。
- **BREAKING** 清除 `readonly` 和委派 `read/write` 模式的权限语义，以及 Task 暂停、完成后降级工具集合的行为；Review 通过本次分工表达，不制造受限 Agent。
- **BREAKING** 移除 PiDone 自行施加的 Task 轮数、连续时长和命令时长额度，包括 `limits.modelTurns`、`limits.taskMinutes`、`limits.commandSeconds` 及命令执行器的隐式默认超时；旧配置仍能读取，但旧额度不再生效。
- 清理“只能协调”“必须交给 Worker 才能实现”“不能直接执行普通操作”等额外角色禁令；分工和写入协调由 Agent 根据实际工作组织，保留真实版本、验证和交付记录。
- Main 和 Task 对话都能承接普通操作；显式请求直接执行无需先创建 Task 或再走一次目标审批。正式后台交付继续使用既有 Task/Scope/change/Worktree。
- 沿用 Chat 的停止控件：Main 停止当前对话；运行中 Task 的暂停覆盖 Scope；暂停或已完成 Task 中新发起的对话可停止当前执行，并保留原 Task 状态与历史。
- 用真实文件、命令、资源装载和服务启动场景验证完整能力，替换“Main 不可写”等错误断言。

## Capabilities

### New Capabilities

无；复用现有 capability，不新增权限或服务管理子系统。

### Modified Capabilities

- `task-runtime`: 明确所有角色完整执行能力、SDK 正常资源与提示组合、普通操作与正式 Task 的关系；移除角色/模式/状态裁剪和应用执行额度，保留用户主动停止及任务历史。
- `task-workbench`: Main 与 Task Chat 接受普通操作并反馈实际结果；补齐非运行中 Task 的对话停止语义，保持会话归属和实时事实查询。
- `openspec-delivery`: 移除验证修复依赖执行额度的表述，以 Agent 协作和实际版本检查维护交付证据；交付完成仍以真实验证为依据。

## Impact

- 主要涉及 `src/server/agents.ts`、`runtime.ts`、`prompts.ts`、`config.ts`、`engineering.ts`、`routes.ts`，以及 `src/web/components/chat.tsx` 的停止行为和必要 API 适配。
- 更新 README、SDK/Runtime/命令执行测试、浏览器对话测试及其 fixtures；实际模型验收使用独立验证项目，覆盖普通服务启动请求。
- 继续复用 Pi SDK 1.0.2、现有 Layer、会话和 Task 存储；不新增依赖、权限开关、管理页面、通用调度框架或数据库表。
- 会话独立性、消息类型、ThinkingLevel、附件、用户停止、Task 目标版本与真实交付证据继续沿用已有机制；角色裁剪不是这些机制的前置条件。
