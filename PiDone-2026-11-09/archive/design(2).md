# Design

## Context

用户最终确认：任务前置 Explore 由全局 MainAgent 承担，每个 Task 配置一个 TaskLeadAgent，通过 DSH AgentManager 调用 Agent 或 AgentTeam（TaskWorkerAgent）推进工程交付；方法知识放在 Skill 里。用户只需 TUI 入口、状态、执行日志。应用进程结束后不需要后台继续执行，但下次打开应恢复已有 Task。

## Goals / Non-Goals

### Goals
- 实现最小自举：Explore → Task → Agent 实现/验证/修复 → OpenSpec sync/archive → commit/merge → Result。
- MainAgent 全局控制 TaskRuntime；TaskLeadAgent 全面负责单 Task；二者都只是 Agent 角色配置。
- Task 可持久化；代码、文档和证据不会因为 TUI 退出丢失。
- TaskRuntime 职责窄；允许修改 DeliverySkill 而无需重做状态机。

### Non-Goals
- 不开发 WebUI、看板、独立后台 daemon / HTTP server。
- 不做多 Agent Runtime 兼容层、不重写 DSH AgentLoop。
- 不做权限中心、不人为限制 Worker 数量、不做分布式任务系统。
- 不追求 LLM 原始推理上下文完全恢复。

## Architecture

```mermaid
flowchart TD
  User <--> TUI[TUI / CLI / Serve: modules in one app]
  TUI <--> Main[MainAgent + DecisionModel]
  Main -->|Explore closed| Runtime[TaskRuntime]
  Main <-->|list/create/start/stop/skills| Runtime
  Runtime <--> Store[(TaskStore: SQLite)]
  Runtime --> Lead[TaskLeadAgent per Task]
  Main -.->|set defaults| Skill[DeliverySkill / OpenSpec]
  Lead -.-> Skill
  Lead --> DSH[DSH AgentManager / Agent Teams]
  DSH --> Workers[TaskWorkerAgent x N / ExecutionModel]
  Lead <--> Workspace[Task Git Worktree]
  Workers <--> Workspace
  Lead -->|report/complete/fail| Runtime
```

## Agent Role Configuration

- `MainAgent`: role=main, model=decision, skills=[pi-main-agent, optional additions], scope=global; manage all TaskRuntime methods, no additional business permissions.
- `TaskLeadAgent`: role=task-lead, model=decision, skills=[pi-delivery + main configured defaults], scope=one Task; responsible for autonomous delivery.
- `TaskWorkerAgent`: role=task-worker, model=execution by default, skills/context from Lead according to work; execute work in assigned Task Worktree.
- `AgentTeam`: DSH orchestration of many TaskWorkerAgents, not a fourth Agent role; project does not restrict team size.

## Task Data Model

```ts
interface Task {
  id: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  scope: string;
  specPath: string;
  repoPath: string;
  worktreePath: string;
  progress?: { step: string; summary: string; artifacts: string[]; evidence: string[] };
  result?: { summary: string; commit: string; mergeCommit: string };
}
```

`step` 是展示字段，不是 runtime 枚举。阶段上下文由 Worktree 内 OpenSpec 工件、测试证据、事件和 git diff 承载。

## Delivery Flow (Skill, NOT Runtime FSM)

1. Propose（Decision）计划和文档。
2. Apply（Worker Execution）开发并返回代码与 OpenSpec tasks 更新。
3. Gate（TaskLead/Decision）读取交付物判断继续 Apply 或进入 Verify。
4. Verify（Worker Execution）独立运行测试、对照 Spec，写 verification.md。
5. Update（TaskLead/Decision）基于 Verify 问题更新 design/tasks，再 Apply，直至验收通过。
6. Finalize（确定性调用优先）：OpenSpec sync → OpenSpec archive → Git commit → Git merge → TaskRuntime.completeTask。

Gate 属于 `pi-delivery` Skill 的操作知识，不产生独立 Agent/GateFramework，也不向 TaskRuntime 引入硬编码阶段。

## Ownership & Workspace

- Explore 关闭时确定 Scope。TaskRuntime 创建 Task ID 与专属 Git Worktree。
- TaskLead 和其创建的 Worker 使用同一个所属 Task Workspace。不同 Task 的 Worktree 不共享。
- 与目标分支集成时，merge 串行协调并核验目标分支基线。冲突返回 TaskLead 决策/修复，不假装已完成。

## Reporting & Finalize Receipt

- `reportProgress(taskId, { step, summary, artifacts, evidence })`：追加事件并更新当前进度，TUI 直接观察。
- `completeTask(taskId, { summary, evidence, finalizeReceipt })`：Runtime 验证 sync/archive/commit/merge 的可查证标识，持久化 result，再设置 completed。
- `failTask(taskId, { reason })`：极端无法自动修复的异常，附真实失败证据；普通测试不通过不是永久 failed。

## Recovery

- TUI 正常退出等于应用退出；重启扫描 `running` Task。
- 保留 Task 原 ID、Scope、Spec、Worktree 和交付物。
- 恢复/重建 TaskLeadAgent：可用 SDK Session resume 时复用，否则以 Worktree + Spec + 最近进度/日志重建上下文。
- Finalize 操作必须核验真实 Git 状态与 OpenSpec 归档状态后决定是否继续，避免重复合并。

## DSH SDK Compatibility Spike

2026-10 官方 TS SDK `@deepseek-ai/dsh-sdk-client` 基于 stdio JSON-RPC 管理 DSH runtime 子进程；SDK 并不等同于在 Node 主进程直接拿到 `ctx.agents`。DSH Agent Teams 是实验性功能，需要特定配置启用。此差异是**首要待验证问题**：优先复用官方支持路径，用户界面仍是一个本地单体入口、关闭即退出，不引入自研后台服务。

## Technical Choices

- TypeScript (ESM), Node.js >=24.9, pnpm；Ink/React TUI + Commander CLI。
- DSH 预览版 SDK，须同版本锁定并通过实际调用验证。
- SQLite（候选 better-sqlite3）+ Git Worktree；OpenSpec 官方 CLI。
- Skills：`.agents/skills/pi-main-agent/SKILL.md` 与 `.agents/skills/pi-delivery/SKILL.md`。

## Test Strategy

- 单元：Explore 未闭环拒绝 Task 创建；progress 不能自动 completed；缺 Finalize 证据拒绝 Completed。
- 集成：两 Task 并行、各自 Worktree；重启后同 ID 继续；AgentTeam 事件可读。
- E2E：项目自举 Task，从 Explore 到最终 merge，真实代码+OpenSpec 归档+commit 验证。

## Risks / Tradeoffs

- DSH API 预览版可能变化：一个最小 Adapter 集中兼容逻辑；不自造并行 Team 引擎。
- 官方 TS SDK 可能启动受管子进程，严格单 OS 进程并未被证明：只承诺一个本地应用，不引入额外 Serve/IPC 设计。
- Skill 灵活会带来过早宣告完成风险：`completeTask` 必须核验真实 Finalize Receipt。
