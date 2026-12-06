# Proposal

## Why

PiDone 的任务规划和交付依赖宿主机提供的 OpenSpec CLI。已在 4313 版本运行的 Main 评审流程具备 Explore 和 Propose 两个阶段，但阶段方法写在 Main Harness 正文里，用户在工作台里开始需求讨论时没有直接使用对应的 OpenSpec Skill。

## What Changes

- 将锁定版本的 OpenSpec CLI 纳入 PiDone 生产依赖和发行包。服务端工程操作与 Agent 命令使用同一份 CLI，用户解压后即可在已配置 OpenSpec 的项目中使用。
- 默认 Main 进入新变更的 Explore 阶段时加载 `openspec-explore`，依据项目与规格现状整理范围。用户点击「按此范围拟提案」后加载 `openspec-propose`，按项目 schema 编制工件并发布提案。
- 将两个 Skill 随默认 Main Harness 交付。Propose 使用 PiDone 准备的会话草稿，评审版本通过现有「创建任务」操作交接给 TaskLead。

## Capabilities

### New Capabilities

### Modified Capabilities

- `agent-harness` — 默认 Main 在 Explore 与 Propose 阶段加载随包提供的两个 OpenSpec Skill。
- `openspec-delivery` — 源码启动、构建产物和原生发行包均提供同一受控版本的 OpenSpec CLI。

## Impact

- 默认 Main Harness 的阶段指令、Skill 资源及构建资源复制。
- 生产依赖、发行包、服务端工程命令和 Agent 子进程环境。
- 实施基线取自 4313 已使用的评审流程，由提交 `ca93522` 引入，包含 `review_task_scope`、`prepare_task_plan`、`propose_task` 和已审工件交接。
