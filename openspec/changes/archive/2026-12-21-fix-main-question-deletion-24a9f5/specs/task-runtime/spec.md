## MODIFIED Requirements

### Requirement: Protect live Main conversations at deletion time

服务端 SHALL 仅接受对当前项目内指定空闲 Main 会话的明确删除。提交时 MUST 再检查会话身份、执行和待处理状态、发起任务的通知依赖及项目剩余 Main 数。正在回复或处理已接受输入、有有效待确认项、待答确认/拒绝或操作类问题（包括任务范围评审）、仍需承接未完成任务通知、或是最后一个 Main 时 MUST 拒绝并说明原因，不能通过停止执行、代答问题或转移任务来完成删除。

新旧会话的普通文字、单选和多选问题（包括原型方案选择）本身 MUST NOT 阻止删除，也不能抵消其他保护条件。仅在删除成功时，系统 SHALL 将这些未答问题及其提醒随会话移除，不提交答案、不启动模型调用。

#### Scenario: Reject a protected or invalid target
- **WHEN** 删除目标为 Task 会话、其他项目或不存在的 ID，或是本项目最后一个 Main
- **THEN** 服务端拒绝，不改任何会话和任务；不泄露其他项目数据

#### Scenario: Check fresh facts rather than the open confirmation
- **WHEN** 原行确认期间开始回复或处理输入、出现待答确认/拒绝或操作类问题、任务范围评审、有效的任务提案、目标变更、记忆确认或交付审核，或并发删除将使本项目不再有 Main
- **THEN** 不允许删除受保护会话，返回对应原因；仍可继续原工作或处理原卡片

#### Scenario: Keep the origin of unfinished work
- **WHEN** 会话是未完成任务的通知来源，包括可继续的暂停、失败、待审或仍可从任务回收站恢复后继续的任务
- **THEN** 拒绝删除并说明任务依赖，仍可按原规则继续及通知；仅有已完成任务且已无其他保护条件时允许删除

#### Scenario: Delete with an unanswered ordinary question
- **WHEN** 用户明确确认删除仅有普通文字、单选或多选问题待答且无其他保护条件的空闲 Main，包括重新打开的已有会话
- **THEN** 无需回答或额外确认即可永久删除，未生成答案或新的模型调用；刷新后会话及其消息中心记录不再出现，其他会话和提醒不受影响

#### Scenario: Stop a reply without deciding a prototype choice
- **WHEN** 用户没有选择原型 A/B，改用普通消息给出反馈并停止后续回复
- **THEN** 普通消息和停止操作均不关闭该问题，原卡仍可回答；待会话空闲且无其他保护条件时可直接确认删除

#### Scenario: Preserve the question when another condition blocks deletion
- **WHEN** 普通问题仍待回答，同一会话还有有效目标变更、记忆确认或其他删除保护条件
- **THEN** 拒绝删除并说明保护原因，不移除或代答原问题，不改变其他待办；取消删除也不会使原问题失效
