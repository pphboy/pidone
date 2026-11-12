# Spec Delta

## ADDED Requirements

### Requirement: Default Main and TaskLead use structured questions deliberately

默认 Main 和 TaskLead Harness SHALL 指导 Agent 在需要用户补充信息或决定时使用统一提问工具，按答案需要选择文字、单选、多选、确认/拒绝或操作按钮。问题及选项 SHALL 简洁明确；发布问题后 SHALL 结束本轮提问并等待对应答案，收到答案后结合最新用户输入和当前事实继续。普通公开沟通 SHALL 继续沿用现有消息方式，已授权范围内的普通工程步骤 SHALL 不因此被逐步审批化。

提问方法 SHALL 由对应 Harness package 维护；工具的会话绑定、输入校验、持久化和等待执行 SHALL 由运行时保证。Main SHALL 继续通过专用候选目标确认流程取得执行授权，TaskLead SHALL 继续把目标变更或超范围需求交给 Main。用户回答普通问题 MUST NOT 被 Harness 表述为已确认创建、恢复或变更 Task。

#### Scenario: Main asks a consequential clarification
- **WHEN** Main 需要用户选择会影响需求范围的唯一方案
- **THEN** 默认 Harness 引导 Main 在当前会话发布一个清楚的单选问题，并等待答案
- **AND** 不要求用户自己把问题文本转换成控件，也不为提问创建实施 Task

#### Scenario: TaskLead asks without taking over Main authorization
- **WHEN** TaskLead 在当前目标内需要用户作决定
- **THEN** 默认 Harness 引导 TaskLead 在自己的会话中提问，收到回答后按当前目标继续组织工作
- **AND** 涉及目标变更的回答仍按原规则交给 Main，不直接改写已确认目标

#### Scenario: Publish once and keep ordinary execution autonomous
- **WHEN** Agent 使用工具发布了需要用户回答的问题，或正在执行已确认目标内的普通步骤
- **THEN** 问题正文不在普通回复中重复发布，等待中的问题不会被反复催问
- **AND** 已确认范围内的实现、测试和修复仍由团队自动推进，不额外增加逐步骤确认
