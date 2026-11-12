# Spec Delta

## MODIFIED Requirements

### Requirement: Main conversations remain independent and correctly routed

用户 SHALL 能创建和切换多路独立 Main 对话，各自连接使用 Main Harness 的完整 Agent。Main SHALL 负责需求理解、项目变更的目标确认、创建 Task 及汇报，项目变更的实施通过 TaskLead 组织 Workers 执行；用户明确要求的既有项目运行操作 SHALL 由 Main 在当前对话直接完成。切换 SHALL 不停止后台对话或 Task。Task 进展、暂停原因和交付消息 MUST 回到发起 Main；其他 Main 可查询当前事实但不自动混入这些消息。涉及进展、成果运行和入口的回复 SHALL 依据本次实际操作和查询，不复用旧状态。

临时运行 SHALL 沿用当前 Main 的输入、执行反馈和回复路径，不增加模式选择、目标确认卡或任务卡。Main SHALL 在同一会话说明正在执行的操作，并在完成后返回实际运行状态及适用的访问入口；操作失败 SHALL 展示实际原因，不把不存在的入口显示为可用。临时运行成功 SHALL 按普通操作结果反馈，MUST NOT 伪装为经过 Task 验证的新交付或替换原交付卡片。只有需要用户判断的修复目标或实际歧义才进入相应沟通，不为明确的运行指令重复确认。

#### Scenario: Delivery returns to the initiating conversation
- **WHEN** 会话 A 创建 Task，用户切到会话 B，而该 Task 完成交付
- **THEN** 交付消息属于会话 A；会话 B 仍保留独立上下文，并可主动查询该 Task

#### Scenario: Another conversation asks for the current result
- **WHEN** 会话 B 曾讨论某 Task，之后该 Task 已在会话 A 完成交付，用户又在 B 请求查看或运行成果
- **THEN** B 能查询最新状态并检查实际入口；若用户明确要求运行且需要启动，B 直接执行该次运行操作，不继续把旧进度当作当前事实，也不要求先切回 A

#### Scenario: Start a project within the current Main conversation
- **WHEN** 用户在 Main 中明确输入“运行 TODO Demo”，现有项目可直接启动
- **THEN** 该 Main 执行、检查并返回真实入口，期间当前对话可见执行反馈，不出现目标确认卡或新增任务卡
- **AND** 其他 Main 的会话、草稿和 Task 状态不因该次运行操作改变

#### Scenario: Show an actual runtime failure
- **WHEN** 用户要求运行项目，但启动命令失败或入口未就绪
- **THEN** 当前 Main 说明实际失败原因，不声称运行成功；若需要项目变更，随后明确修复目标供用户确认，不自动启动修复任务

#### Scenario: A restart request reports a new runtime result
- **WHEN** 用户在当前 Main 要求将指定项目服务停掉并重新启动
- **THEN** 同一对话反馈实际停止与启动结果，返回经过本次检查的入口，而不是只展示原服务链接或要求创建 Task
