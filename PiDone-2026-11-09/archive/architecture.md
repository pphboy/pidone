# 架构设计：单体应用 + 持久化 Task + DSH Agent

## 1. 用户价值

用户只看到 `输入目标 → Explore → Task → 交付结果`。全程只需要与 MainAgent 对话；其余技术复杂性留给 TaskLeadAgent 和 Worker。TUI 仅用于交互、查看任务状态、进度和模型执行日志。

## 2. 全局架构

```mermaid
flowchart TB
  U[User] <--> TUI[TUI 入口 / CLI]
  subgraph M[pi-agent-team 单体应用]
    TUI <--> Main[MainAgent / DecisionModel]
    Main -.-> MainSkill[MainAgent Skill]
    Main -->|Explore 闭环| Contract[已确认 Spec]
    Contract -->|创建| RT[TaskRuntime]
    Main <-->|创建 查询 管理 调整 Skills| RT
    RT <--> Store[(TaskStore: SQLite)]
    RT --> L[TaskLeadAgent × 每 Task 一个角色实例]
    Main -.->|维护默认 Skill| Delivery[DeliverySkill]
    L -.-> Delivery
    L --> DSH[DSH AgentManager / Agent Teams]
    DSH --> W[TaskWorkerAgent × N]
    L -->|Progress / Complete / Fail| RT
  end
  subgraph TW[每个 Task 的 Workspace]
    WT[Git Worktree]
    OS[OpenSpec Artifacts]
    SRC[Code / Tests / Diff]
  end
  L --> WT
  W --> WT
  WT --> OS
  WT --> SRC
  RT --> R[Task Result]
```

`MainAgent`、`TaskLeadAgent`、`TaskWorkerAgent` **只是同一 DSH Agent 的配置角色**，不会产生新的 Agent 基类。模型角色为 DecisionModel/ExecutionModel，两种配置可由用户独立指定；默认 Main 与 Lead 使用 Decision，Worker 使用 Execution，但可基于未来决策调整。

## 3. Task 与状态边界

```text
Explore （MainAgent 进行，生成闭环契约）
    ↓
Task 创建（获得固定 Scope + Worktree）
    ↓
TaskRuntime: pending → running → completed | failed
    ↓
TaskLeadAgent: 通过 Skill 决定如何完成（非固定状态机）
```

持久化的 Task 至少包含：ID、已闭环 Spec 引用、Scope、所属仓库与 Git Worktree、状态、最近进度、最终结果。状态枚举只保留 `pending/running/completed/failed`；当前 `step` 为供 TUI 展示的进度字符串，**不是硬编码的生命周期阶段**。

## 4. TaskLeadAgent 的工作认知（由 Skill 指导）

```mermaid
flowchart TD
    ROOT[TaskLeadAgent 读取 Spec / Worktree / Skill]
    ROOT --> PLAN[Propose: 文档、实施计划]
    PLAN --> APPLY[Apply: Worker Agent 或 AgentTeam]
    APPLY --> EVIDENCE[提交阶段交付物与证据]
    EVIDENCE --> DEC{TaskLead + Gate 判断}
    DEC -->|工作未完| APPLY
    DEC -->|实现可验收| VERIFY[Verify: 独立验证]
    VERIFY --> VR{验证结果}
    VR -->|存在问题| UPDATE[Update: 修订方案与 tasks.md]
    UPDATE --> APPLY
    VR -->|证据充分| FIN[Finalize]
    FIN --> SYNC[OpenSpec sync]
    SYNC --> ARCHIVE[OpenSpec archive]
    ARCHIVE --> COMMIT[Git commit]
    COMMIT --> MERGE[Git merge]
    MERGE --> RESULT[TaskRuntime completeTask]
```

这张图是 **交付 Skill 的标准方法**，不是 TaskRuntime 的编程状态图。TaskLead 可以继续 Apply、选择 AgentTeam、根据证据调整具体工作；但最终 Completed 依赖真实 Finalize 结果。

## 5. 最小通信与工具面

MainAgent 的 TaskRuntime 工具：

- `createTask(closedExploreSpec, repo)`（不接受未闭环 Explore）
- `listTasks()` / `getTask(id)`
- `startTask(id)` / `stopTask(id)` / `resumeTask(id)`
- `getTaskProgress(id)`
- `setDefaultSkill(role, skillRef)`（MainAgent 完整管理全局）

TaskLeadAgent 的 TaskRuntime 工具：

- `getTask(id)`
- `reportProgress(taskId, { step, summary, artifacts, evidence })`
- `completeTask(taskId, { result, finalizeReceipt })`
- `failTask(taskId, reason)`

工具接口是项目拟实现契约，不声称为 DSH 官方现成 API；适配器需使用官方 `ctx.tools` 或 SDK 能力暴露。

## 6. 恢复与进程约束

TUI/CLI/Serve 在代码层分模块，但应用的用户可见生命周期是**启动 TUI → 运行应用 → 关闭 TUI 即退出**。不需要 daemon、IPC 或 Watchdog。退出时正在执行的 Task 停止。

重启：读取 `running` Task → 找到同一个 Worktree → 恢复相同 Task ID、Spec、历史报告 → 若原 DSH session 可恢复则尝试，否则重建 TaskLeadAgent 并让其依据文件/证据继续。**不要求恢复 Agent 内存或所有中间推理**，也不因一次中断重新创建 Task。

Finalize 的每一步都需要持久化执行结果或核验真实 Git/OpenSpec 状态，重启不得盲目重复 `archive/merge`。

### DSH SDK 与单进程的兼容性说明

DSH 官方 TypeScript SDK `@deepseek-ai/dsh-sdk-client` 的高层 `DeepSeekHarness` 会在内部创建 DSH runtime 子进程并使用 stdio JSON-RPC。这与**严格只有一个操作系统进程**存在差别。对用户而言仍为一个应用和一个入口，不是自行设计后台服务。

在首个集成 Spike 中必须验证：

1. 是否采用受官方支持的 SDK 子进程，应用退出时 SDK 能完整回收；或
2. 如果坚持严格单 OS 进程，是否存在官方支持的同进程 `ctx.agents` 托管入口。

**在验证前不能声称“原生单进程 DSH SDK 集成已实现”。** 不将这个技术不确定性扩展成微服务架构。

## 7. 明确不做（MVP）

- WebUI、看板、云端部署、独立后台 Serve。
- 多 Runtime 兼容层、手写 AgentLoop / AgentTeam 实现。
- Worker 数量上限、额外权限中心和复杂细粒度 Worker Role。
- 大型任务编排 DSL、强制五阶段 TaskRunner 状态机。
- 自动接管 Piwork；优先本项目自举验证，再评估 PiNest。
