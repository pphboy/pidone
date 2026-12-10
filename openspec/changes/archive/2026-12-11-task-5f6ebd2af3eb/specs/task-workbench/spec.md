# Spec Delta

## ADDED Requirements

### Requirement: Pending proposal messages state the confirmation step

会话仍在等待新 Task 提案确认时，该提案消息 SHALL 在提案卡之外显示可读正文，按当前界面语言说明预览提案后确认创建任务、确认即自动安排执行。正文 MUST 使用「创建任务」这一动作用语，不依赖具体按钮标签。

该正文 MUST 只在等待该提案确认时显示；已确认、被替换、已拒绝或回看历史提案时 MUST NOT 显示要求再次确认的正文，卡片 SHALL 继续按「仅供回看」呈现。升级前保存的提案消息 SHALL 按当前待确认状态显示同一正文，不依赖当时保存的记录文案。

显示该正文 MUST NOT 新增消息或改变消息类型，也 MUST NOT 改变确认校验、提案快照、原型与材料校验，或把待确认状态持久化到新位置。

#### Scenario: Read a pending proposal message

- **WHEN** 会话正在等待用户确认刚发布的新 Task 提案
- **THEN** 聊天中该消息在提案卡之外显示说明下一步的正文，明确预览后确认创建任务并自动安排执行
- **AND** 正文按当前界面语言呈现，简体中文与英文语义一致
- **AND** 消息类型、卡片内容与确认入口保持既有行为

#### Scenario: Return to the same message after deciding

- **WHEN** 用户已确认或拒绝该提案，或该提案已被新提案替换，或在历史提案中回看同一条消息
- **THEN** 该消息不再显示要求再次确认的正文，卡片按「仅供回看」呈现
- **AND** 已创建任务的会话仍显示既有创建结果和 Task 记录

#### Scenario: Read a proposal saved before this change

- **WHEN** 升级前保存的提案消息所在会话仍在等待该提案确认
- **THEN** 该消息显示与当前实现相同的待确认正文，不因保存时的记录文案不同而缺少提示
- **AND** 该提案的确认入口、快照读取与原型试用仍然可用
