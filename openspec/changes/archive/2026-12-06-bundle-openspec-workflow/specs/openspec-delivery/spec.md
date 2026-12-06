# Spec Delta

## ADDED Requirements

### Requirement: PiDone provides the OpenSpec CLI used by its workflow

PiDone SHALL 提供锁定版本的 OpenSpec CLI，供源码启动、构建后启动和原生发行包使用。服务端发起的 OpenSpec 工程操作及 Agent 在 PiDone 命令环境中调用的 `openspec` SHALL 使用同一发行版本，依据工作目录解析项目的 OpenSpec 配置、schema 和工件。需要 CLI 时，随包入口缺失或不可用 MUST 明确报告。

#### Scenario: Use the released application without a global OpenSpec install
- **WHEN** 用户在没有全局 `openspec` 的受支持系统上，启动解包后的 PiDone 并打开已配置 OpenSpec 的 Git 项目
- **THEN** 默认 Main 可读取项目 OpenSpec 上下文，在范围确认后写完和校验提案，服务端可将已审 change 交接给新 Task
- **AND** Agent 与服务端使用同一随包 CLI

#### Scenario: Prefer the shipped OpenSpec version in the PiDone workflow
- **WHEN** 宿主机的 `PATH` 中另有不同版本的 `openspec`
- **THEN** PiDone 的工程命令和 Agent 的 `openspec` 调用仍采用随包版本

#### Scenario: Report an unavailable bundled CLI
- **WHEN** 一项 OpenSpec 操作所需的随包 CLI 遗失或无法执行
- **THEN** PiDone 报告随包 CLI 的具体故障，尚未校验完成的提案或 Task 不会被发布为成功
