# Spec Delta

## MODIFIED Requirements

### Requirement: Verified delivery completes automatically

当当前目标对应的工程验证、整合和运行行为检查全部通过，系统 SHALL 自动将 Task 标为已完成，并由发起该 Task 的 Main 会话汇报应用链接、成果版本和验证证据。用户 MUST NOT 被要求再完成一次人工审批才能获得完成状态。

当 TaskLead 的整次调用已结束、Task 仍在执行中，且没有尚在初始化或执行的团队工作、没有待处理的用户问题及其回答时，系统 SHALL 在自动续跑前核对同一套正式交付条件。条件已满足时，即使 TaskLead 没有显式提交完成动作，系统也 MUST 完成该 Task，不再启动下一轮自动执行。完成判断 MUST 使用当前目标、实际整合版本、非空且已完成的检查项、有效验证和运行成果；空转、空计划、旧版本证据或模型自述均 MUST NOT 单独导致完成。条件尚未满足时，系统 SHALL 保留已有的工作推进和用户回答处理规则。

测试和浏览器两类必需检查 SHALL 分别采用当前目标及实际整合版本的最新结果，只有两者均成功才允许完成。系统 MUST NOT 在选择有效结果前过滤失败记录；较新的失败 MUST 覆盖旧成功，后续复测成功 SHALL 允许继续完成。其他目标或版本的记录 SHALL 不参与本次判断，历史记录 MUST 保留。

Task 完成后 SHALL 保持既有 `completed` 终态、成果引用与历史记录，退出该 Task 的自动执行并释放调度占用，允许后续排队任务执行。既有“已完成”卡片和 Main 交付消息 SHALL 反映同一结果，不新增待用户处理的状态或完成确认步骤，也不因本次收尾停止已交付的运行入口。

#### Scenario: Main reports a real completed delivery
- **WHEN** 所有交付条件成立
- **THEN** Task 自动进入已完成，Main 的交付消息包含可直接打开的运行入口、版本和验证结果
- **AND** 待办应用验收样例必须由真实 Agent 与工程工具产出，不以预制模板或模拟事件冒充自动交付

#### Scenario: Finish a verified goal before another automatic invocation
- **WHEN** TaskLead 的整次调用结束，尚未显式完成 Task，但当前目标的正式交付条件全部成立且没有团队工作或用户问题及回答待处理
- **THEN** 系统在下一轮自动调用前将该 Task 标为已完成并保留真实交付结果
- **AND** 不为补一次完成动作而继续调用模型或要求用户介入

#### Scenario: Missing or outdated evidence keeps the goal unfinished
- **WHEN** 当前目标仍有未完成检查项、实际检查项为空，或正式交付所需的版本、成功验证及运行成果不齐或不匹配
- **THEN** 系统不自动完成该 Task，保留原有未完成目标的执行规则
- **AND** 重复回复、没有新动作或一次普通命令成功不能代替正式完成条件

#### Scenario: A newer failed check prevents completion
- **WHEN** 当前目标和整合版本的一类必需检查曾成功，但该类最新检查失败，其他完成条件已满足
- **THEN** 显式完成及自动收尾均不将 Task 标为已完成，保留正常修复和复测路径
- **AND** 旧成功不能掩盖较新的失败，也不生成交付结果

#### Scenario: A successful recheck permits completion
- **WHEN** 上述失败之后，该类检查在当前目标和整合版本复测成功，另一类必需检查的最新结果及其他完成条件也满足
- **THEN** Task 可以正常完成，交付引用当前生效的检查，完整验证历史仍然可查
- **AND** 其他目标或版本的失败不阻止本次完成

#### Scenario: Active team work and user answers retain their ownership
- **WHEN** TaskLead 调用结束时仍有 Worker 初始化或执行，或该 TaskLead 有待处理的用户问题及回答
- **THEN** 自动完成判断不提前结束这些工作，也不越过用户回答处理
- **AND** 用户问题继续按既有规则阻止自动续跑，Worker 的完成不会代替用户回答

#### Scenario: An early answer is consumed before completion
- **WHEN** 用户在提问的 TaskLead 本轮调用结束前已提交有效回答，而当前目标的其他完成条件均已满足
- **THEN** 界面保存已回答状态，执行方在结束当前调用后收到该答案恰好一次
- **AND** 显式完成及自动收尾均不得越过尚未交接的回答；答案处理后才按当前目标判断完成

#### Scenario: A completed task releases its execution slot
- **WHEN** 当前 Task 已完成收尾，另一个 Task 正在排队
- **THEN** 当前 Task 不再自动执行，后续 Task 可以按既有调度顺序启动，用户无需清理或再次确认
- **AND** 已完成 Task 保留真实进度、交付历史与有效运行入口

#### Scenario: Explicit and automatic completion publish one delivery
- **WHEN** 同一目标已通过显式完成动作或自动完成判断进入已完成，完成事实随后再次被查询或处理
- **THEN** 系统保持原完成状态和成果，不重新执行该 Task 或制造第二份交付
- **AND** 发起 Main 的既有完成消息去重规则继续生效
