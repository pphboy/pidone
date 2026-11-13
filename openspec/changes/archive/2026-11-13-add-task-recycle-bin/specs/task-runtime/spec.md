# Spec Delta

## MODIFIED Requirements

### Requirement: Task history survives execution and delivery boundaries

系统 MUST 保存 Task 状态、执行归属、事件和结果引用。Server 中断后历史 SHALL 可查询，失去实例的任务 MUST 如实表示中断。交付完成后的新实施或修改需求 SHALL 由 Main 理解并确认后创建关联的新 Task、Scope 和 change，保留原交付记录。查询旧任务或读取已运行成果 SHALL 不创建新 Task；新对话 MUST NOT 覆盖原目标版本、提交与验证依据。普通删除 SHALL 保留上述记录；只有用户明确确认彻底删除回收站中的指定 Task，才 SHALL 按永久删除边界移除其应用任务管理记录。此例外 MUST NOT 连带删除 Main 对话、已接受附件或其他 Task 的历史。

#### Scenario: Restart preserves history without claiming resumed execution
- **WHEN** Server 曾在 Task 执行期间退出并重新启动
- **THEN** 原 Task 的记录和工作区引用仍存在，界面不会把不存在的 Agent 显示为仍在运行
- **AND** 本次变更不以完整的自动崩溃续跑作为验收前提

#### Scenario: Feedback creates a related iteration
- **WHEN** 用户在交付完成后通过 Main 明确确认新的持续交付目标
- **THEN** 系统创建关联原 Task 的新 Task、Scope 和 change，原 Task 的交付版本及证据继续保留

#### Scenario: An ordinary operation follows a completed delivery
- **WHEN** 用户在已完成 Task 的对话中提出新的项目修改或工程执行需求
- **THEN** TaskLead 按其 Harness 将需求交回 Main 对齐与确认，确认后创建关联 Task，由新的团队执行
- **AND** 原 Task 的身份、目标版本、提交和验证结果保留，不将旧任务偷偷重开

#### Scenario: Soft deletion preserves history until explicit permanent deletion
- **WHEN** 用户删除已暂停或已完成 Task，随后刷新或正常重启 Server
- **THEN** Task 仍可从回收站按原 ID 查询目标、执行归属、事件、检查、用量和已有成果
- **AND** 普通删除不被解释为永久销毁历史或工程成果

## ADDED Requirements

### Requirement: Recycled tasks retain their identity and recoverable state

系统 SHALL 独立表示 Task 是否在回收站，沿用现有执行状态，不增加“已归档”“已取消”等执行终态。旧记录 SHALL 默认为未删除。普通删除 SHALL 保留任务 ID、目标版本、材料、标签、对话、检查、用量和工作区；在用户明确彻底删除前，刷新及正常重启 SHALL 保留恢复能力，不自动过期。恢复 SHALL 返回原 Task，保留停止后的执行状态；运行或排队任务因删除而停止后 SHALL 保持暂停，已完成任务 SHALL 保持完成，恢复本身 MUST NOT 排队、启动 Agent 或启动预览。

#### Scenario: Restore a paused task after restart
- **WHEN** 用户删除暂停任务，正常重启后恢复它
- **THEN** 同一 ID、目标、材料和历史重新进入正常任务集合，Task 仍暂停
- **AND** 没有因恢复产生模型调用或后台交付

#### Scenario: Restore a completed task
- **WHEN** 用户删除后恢复一个已完成任务
- **THEN** 原交付状态及证据仍存在，Task 不被重新执行，已停止的预览不自动启动

### Requirement: Task deletion completes only after owned activity stops

通过界面或 Main 删除 Task 时，系统 SHALL 阻止该 Task 的新后台调度，中止并等待属于该 Task 的 TaskLead、Workers、受管理工具、预览、会话调用及目标更新结束，包括仍在初始化的调用。即使 Task 显示暂停或完成，仍有所属活动时也 SHALL 确认其停止。系统 MUST 在确认旧活动不会继续写入且删除标记已持久化后才报告已移入回收站；失败或停止未确认时 MUST NOT 报告成功或隐藏任务。进行中的目标更新、等待答案或迟到结果 MUST NOT 让任务在删除后重新排队。其他 Task 和 Main 自身的执行 SHALL 不受该次中断影响。

#### Scenario: Delete while Workers are active
- **WHEN** Task 有正在执行的 Worker，用户删除它
- **THEN** 系统先停止对应执行并阻止旧调用开工，再持久化删除标记并报告成功
- **AND** 成功后旧执行没有新的写入，任务不继续占用后台调度

#### Scenario: Delete while a Task conversation is initializing
- **WHEN** Task 对话的负责人仍在初始化，用户删除该 Task
- **THEN** 系统等待该初始化结束并取消该次调用，再持久化删除标记
- **AND** 初始化完成后 MUST NOT 写入 assistant 消息、工具执行或交付结果，任务不重新排队

#### Scenario: Delete during a confirmed goal update
- **WHEN** Task 正在准备、执行或收尾一个目标更新，用户删除它
- **THEN** 该更新被停止并完成收尾，不能把已删除任务重新排队或在删除成功后改写其目标

#### Scenario: Stop fails or remains unconfirmed
- **WHEN** 删除过程未能确认所属活动已经停止
- **THEN** Task 保留在正常集合并提供实际原因，不保存已删除结果或宣称删除成功
- **AND** 已发生的停止仍按实际状态展示，不伪装为原执行仍运行或自动重新启动

### Requirement: Recycle membership controls collections without removing ID access

常规任务集合、看板统计、任务会话选择列表及演进中的任务卡片 SHALL 排除回收站任务。回收站查询 SHALL 限于当前项目。按 ID 读取已删除 Task 的详情、材料、检查和监视信息 SHALL 继续可用，并明确其回收站归属；该读取不自动恢复或执行。已有 Main 消息中的任务引用和其他 Task 的关联身份 SHALL 保留，不因普通删除变成未知任务。任务隐藏 MUST NOT 改写已合入项目的真实成果历史。

#### Scenario: Hide from ordinary collections while reading by ID
- **WHEN** 一个 Task 移入回收站
- **THEN** 它退出正常列表、正常任务统计、任务会话选择列表和演进任务卡片
- **AND** 用户从回收站打开详情或让 Main 按原 ID 查询时，仍取得该 Task 的实际信息

### Requirement: Main manages recycled tasks through shared system operations

Main SHALL 具有查询回收站、按 ID 读取、删除、恢复及明确确认后彻底删除 Task 的系统能力；其默认 Harness SHALL 说明各操作的意图、结果和恢复语义。Main SHALL 能在不先恢复的情况下读取及管理回收站任务的元数据。普通“删除” SHALL 只移入回收站；彻底删除 SHALL 以用户对指定任务不可恢复后果的明确确认为前提。UI 与 Main SHALL 遵循相同的项目归属、停止、持久化和失败规则，不能仅依赖对话文本模拟操作。TaskLead 的管理请求 SHALL 沿用既有分工交 Main 处理，普通操作结果不创建实施 Task。

用户明确要求继续回收站中的可恢复任务，或确认会恢复执行的目标变更时，系统 SHALL 在开始对应工作前将它移出回收站，继续遵循原执行授权、目标版本及未完成工件检查。恢复、查阅及改标签 MUST NOT 被当作继续执行；已完成任务仍遵循关联新 Task 规则。

#### Scenario: Main reads and relabels a recycled task
- **WHEN** 用户把回收站任务的 ID 发给 Main，要求查看进展并改标签
- **THEN** Main 能读取实际任务并保存指定标签，任务仍在回收站，不恢复后台执行

#### Scenario: Restore and continue in one explicit request
- **WHEN** 用户明确要求恢复并继续一个已删除的暂停任务，且原有继续条件满足
- **THEN** Main 将同一 Task 移出回收站再恢复执行，恢复操作本身不使该次明确继续授权失效
- **AND** 原条件不满足时如实拒绝，不通过恢复绕过未完成的目标工件校验

### Requirement: Permanent deletion removes only confirmed task management records

彻底删除 SHALL 只接受当前项目回收站中的指定 Task 及明确不可恢复确认，并先确认没有该 Task 的旧活动仍在写入。成功后 SHALL 永久移除其任务管理记录，包括该 Task 的任务条目、执行、检查、监视快照及任务执行事件；原 ID 不再可恢复或创建回原 Task，迟到事件或旧查询 MUST NOT 使它重新出现。既有对话、消息及附件、其他 Task 及其关联引用、工程工作区与已合入项目代码 SHALL 保留。系统 SHALL 明确此操作不提供工程文件或磁盘清理，也不将其表述为已清除全部对话或文件。

#### Scenario: Reject unconfirmed or non-recycled permanent deletion
- **WHEN** 请求缺少明确确认，或目标尚未进入当前项目回收站
- **THEN** 系统拒绝彻底删除，不移除任务管理记录

#### Scenario: Permanently delete one recycled task while preserving shared history
- **WHEN** 用户确认彻底删除回收站中的一个 Task，系统完成停止与记录移除
- **THEN** 该 ID 不再能读取 Task 或恢复，回收站移除对应行
- **AND** 原 Main 对话、Task 历史对话、已接受附件、其他 Task 及工程文件保持可读或原样存在，历史任务链接如实表示任务已不可用
