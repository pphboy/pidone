# Spec Delta

## ADDED Requirements

### Requirement: Default TaskLead responds and replans during ongoing Worker execution

默认 TaskLead Harness SHALL 指导 TaskLead 在 Worker 执行中处理原会话的用户消息。询问进度时 SHALL 根据真实分工、结果和证据先给出简短回复。用户要求调整已确认目标内的分工、做法或验证顺序时，TaskLead SHALL 核对受影响的分工，执行必要的撤销或委派，并按实际状态汇报。替代 Worker SHALL 获得已有改动和证据的引用以便核对接手。交付目标或验收条件变更 SHALL 沿用 Main 确认流程。

#### Scenario: Answer a progress enquiry while Workers continue

- **WHEN** 用户在原 Task 会话询问进度，一批 Workers 仍在执行
- **THEN** TaskLead 根据已知事实简短说明已确认成果、当前工作或实际阻塞
- **AND** 启动新的耗时工作前，TaskLead 已在原会话回复

#### Scenario: Carry out a strategy change within the confirmed goal

- **WHEN** 用户要求调整分工 A 的做法或验证顺序，相关变更属于当前目标，分工 B 与调整独立
- **THEN** TaskLead 根据 A 的排队、执行或结算状态采取相应操作，并说明实际安排
- **AND** 需要替换 A 时，TaskLead 根据已确认的停止结果重新委派，交代需要核对的实际改动与证据，B 可以继续

#### Scenario: Hand changed acceptance criteria to Main

- **WHEN** 用户在执行中的 Task 会话要求改变已确认的交付目标或验收条件
- **THEN** TaskLead 在原会话说明影响，并将变更交由 Main 确认
- **AND** TaskLead 按当前已确认的目标版本组织执行
