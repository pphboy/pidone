# Spec Delta

## ADDED Requirements

### Requirement: Protect live Main conversations at deletion time

服务端 SHALL 仅接受对当前项目内指定空闲 Main 会话的明确删除。提交时 MUST 再检查会话身份、执行和待处理状态、发起任务的通知依赖及项目剩余 Main 数。正在回复或处理已接受输入、有有效待确认项或待答问题、仍需承接未完成任务通知、或是最后一个 Main 时 MUST 拒绝并说明原因，不能通过停止执行、代答问题或转移任务来完成删除。

#### Scenario: Reject a protected or invalid target
- **WHEN** 删除目标为 Task 会话、其他项目或不存在的 ID，或是本项目最后一个 Main
- **THEN** 服务端拒绝，不改任何会话和任务；不泄露其他项目数据

#### Scenario: Check fresh facts rather than the open confirmation
- **WHEN** 原行确认期间开始回复、出现待答问题、有效的任务提案、目标变更、记忆确认或交付审核，或并发删除将使本项目不再有 Main
- **THEN** 不允许删除受保护会话，返回对应原因；仍可继续原工作或处理原卡片

#### Scenario: Keep the origin of unfinished work
- **WHEN** 会话是未完成任务的通知来源，包括可继续的暂停、失败、待审或仍可从任务回收站恢复后继续的任务
- **THEN** 拒绝删除并说明任务依赖，仍可按原规则继续及通知；仅有已完成任务且已无其他保护条件时允许删除

### Requirement: Permanently remove the conversation without cascading to tasks

删除成功后系统 SHALL 持久移除指定 Main 会话及其对话历史，不能经工作台、历史接口、旧链接、实时重放或重启恢复、续写该对话。系统 MUST NOT 提供恢复入口，或连带更改任务、任务回收站、交付记录与证据、共享附件、任务已接收原型、工程文件和其他会话。独立保存的任务材料和用量记录不属于可恢复的聊天历史。

#### Scenario: Delete and reopen the same project
- **WHEN** 成功删除后重新搜索、刷新、重连或重启服务，并尝试按原会话 ID 读取或发送
- **THEN** 会话和对应消息中心记录不可再见，不能读取或续写原聊天；迟到的命名或消息结果不能重建会话

#### Scenario: Read completed work after deleting its original conversation
- **WHEN** 删除一条已无待处理事项、曾发起已完成任务的 Main，再查看该任务、证据和已共享材料
- **THEN** 原任务及其 Task 聊天、交付证据、已接收附件和原型仍按原权限可读，任务回收站规则不变；引用失效的来源会话不会重建聊天或把消息发给其他 Main
