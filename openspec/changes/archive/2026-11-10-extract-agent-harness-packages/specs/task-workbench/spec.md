# Spec Delta

## MODIFIED Requirements

### Requirement: Main conversations remain independent and correctly routed

用户 SHALL 能创建和切换多路独立 Main 对话，各自连接使用 Main Harness 的完整 Agent。Main SHALL 负责需求理解、目标确认、创建 Task 及汇报，实际项目工作通过 TaskLead 组织 Workers 执行。切换 SHALL 不停止后台对话或 Task。Task 进展、暂停原因和交付消息 MUST 回到发起 Main；其他 Main 可查询当前事实但不自动混入这些消息。涉及进展、成果运行和入口的回复 SHALL 依据本次实际查询，不复用旧状态。

#### Scenario: Delivery returns to the initiating conversation
- **WHEN** 会话 A 创建 Task，用户切到会话 B，而该 Task 完成交付
- **THEN** 交付消息属于会话 A；会话 B 仍保留独立上下文，并可主动查询该 Task

#### Scenario: Another conversation asks for the current result
- **WHEN** 会话 B 曾讨论某 Task，之后该 Task 已在会话 A 完成交付，用户又在 B 请求查看或运行成果
- **THEN** B 能查询最新状态并检查实际入口，不继续把旧进度当作当前事实，也不要求先切回 A

### Requirement: Task conversations address their responsible lead

选择 Task 会话 SHALL 将输入投递给同一个使用 TaskLead Harness 的完整 Agent；Task 状态 MUST NOT 导致基础工具降级。运行中确认范围内的实施请求 SHALL 由该 TaskLead 组织 Workers 处理；正式目标变更 SHALL 交 Main 明确并遵循既有版本规则。暂停或失败时 SHALL 先明确继续或变更意图，已完成后的新实施需求 SHALL 交 Main 确认关联 Task。普通对话不自动替换已确认目标或恢复后台交付。

#### Scenario: Inspect and direct a running task
- **WHEN** 用户从 Task 进入聊天并询问进展或调整范围内执行顺序
- **THEN** 回复来自该 TaskLead，Task 的身份和负责人不因界面入口变化而改变

#### Scenario: Use a completed or paused task conversation
- **WHEN** 用户在已完成或已暂停 Task 对话中讨论后续修改
- **THEN** 同一个 TaskLead 查询现状、解释处理方式并将需确认的新目标交 Main，完整能力仍在
- **AND** 讨论不自动恢复旧后台交付或覆盖原记录

### Requirement: Chat completes ordinary requests with actual results

Main 与 Task Chat SHALL 沿用现有输入区承接需求，调查查询提供当前事实，项目实施及工程执行在目标确认后由 TaskLead 组织 Workers 完成。默认 Main SHALL 先理解并对齐目标与验收条件，不自行修改项目；已明确执行确认的同一目标不反复要求普通步骤许可。启动服务的实际执行 SHALL 根据当前项目与确认目标检查已有进程，复用有效入口或由 Worker 启动并验证；已运行成果的入口查询不创建 Task。结果 SHALL 依据实际操作或具体失败原因，普通工具成功不自动等于正式交付完成。

#### Scenario: Start an existing service from Main
- **WHEN** 用户在 Main 要求启动尚未运行的项目服务，并确认了明确的执行目标
- **THEN** Main 创建 Task，TaskLead 组织 Worker 检查实际入口、启动服务并验证可访问性，随后由 Main 返回实际结果
- **AND** 不因每个普通执行步骤重复询问许可

#### Scenario: Reuse an application that is already running
- **WHEN** 用户请求查看的目标服务已运行且入口可访问
- **THEN** Agent 返回当前有效入口，不因重复启动请求重启该进程或丢失其当前运行状态

#### Scenario: Report an actual ordinary-operation failure
- **WHEN** 用户请求的命令或服务启动实际失败
- **THEN** 原会话能读取失败原因和已产生的公开结果，Agent 不编造成功、可用链接或已完成交付

#### Scenario: Keep demand alignment inside the current conversation
- **WHEN** Main 需要澄清影响结果的需求并给出当前目标摘要
- **THEN** 用户可在原 Chat 补充或修改需求，通过明确执行确认开始 Task，已有确认卡和归属规则继续可用

#### Scenario: Confirm understanding without starting a task
- **WHEN** 存在待确认摘要，但用户只确认某个事实或表达理解正确
- **THEN** 消息作为对话交给 Main 解释，不因单独的普通确认词自动开工
