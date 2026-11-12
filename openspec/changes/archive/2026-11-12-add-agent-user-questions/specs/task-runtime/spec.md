# Spec Delta

## ADDED Requirements

### Requirement: Main and TaskLead publish questions in their own conversations

系统 SHALL 向 Main 和 TaskLead 提供统一的结构化提问能力，支持文字、单选、多选、确认/拒绝及操作按钮。问题 MUST 绑定实际调用者的会话，明确问题正文和适用选项；调用者不能通过指定其他会话向用户提问。Main 的问题 SHALL 使用既有需关注消息语义，TaskLead 的问题 SHALL 留在自己的 Task 会话并保留实际角色归属。此能力 MUST NOT 赋予 Worker 直接提问权限或改变 TaskLead 向 Main 转交超范围需求的职责。

同一会话 SHALL 同时至多保留一个可提交的通用问题；发布新问题后，尚未回答的旧问题 SHALL 保留为不可提交的历史。无效类型、空问题及无效或重复选项标识 MUST 在发布前被拒绝。

#### Scenario: Ask in an independent Main conversation
- **WHEN** Main 在会话 A 发布一个单选问题，而另一个 Main 会话 B 同时存在
- **THEN** A 收到带明确选项的需关注消息，B 不收到该问题
- **AND** 发布问题本身不创建 Task

#### Scenario: Ask from the responsible TaskLead
- **WHEN** TaskLead 为当前 Task 发布多选问题
- **THEN** 问题进入该 Task 的会话，回答目标仍是同一 TaskLead
- **AND** 问题不作为 Main 提醒发布，不给 Worker 增加提问入口

#### Scenario: Replace a pending question
- **WHEN** 同一 Agent 在自己的会话中发布了一个新通用问题
- **THEN** 新问题成为可提交问题，旧问题及已有回答继续可读
- **AND** 对尚未回答的旧问题提交答案被拒绝，不产生新的用户消息

#### Scenario: Reject a malformed question
- **WHEN** Agent 提交未知交互类型、空问题或包含重复标识的选项
- **THEN** 系统返回明确错误，不发布部分问题或改变当前待回答问题

### Requirement: Question answers are validated durable user messages

回答 MUST 关联具体问题，并只被当前问题所属会话接受。系统 SHALL 根据问题类型校验选项标识与选择数量，允许文字问题的非空文字回答，以及单选、多选问题中的自由文字回答或选项补充。确认/拒绝和操作按钮 SHALL 只接受该问题提供的操作。有效提交 SHALL 保存一条包含可读答案和问题关联的用户消息，再将该输入交给提问的同一 Agent；问题的已回答状态与用户消息 MUST 保持一致。

同一问题 MUST 最多接受一次回答。重复、跨会话、失效或无效选项提交 MUST 明确拒绝，不新增用户消息或重复投递。问题和已接受回答 SHALL 随历史查询和实时更新一致提供，正常重启后继续可读；升级前的普通消息 SHALL 保持可读。已接受后的 Agent 调用失败 SHALL 沿用原会话的真实失败反馈，不伪造回复或自动重复提交回答。

#### Scenario: Submit selections with an explanation
- **WHEN** 用户在当前多选问题中选择两个有效选项、补充说明并确认
- **THEN** 会话中保存恰好一条关联该问题的用户消息，包含所选内容和说明
- **AND** 提问 Agent 收到对应问题的回答，其他会话和 Agent 不收到该输入

#### Scenario: Answer a selection question with free text
- **WHEN** 用户未选择单选或多选选项，而是在该问题的文字区域输入非空回答并确认
- **THEN** 文字作为该问题的一条有效回答发送给提问 Agent
- **AND** 不要求用户为了表达不同意见而随意选择一个现有选项

#### Scenario: Reject duplicate or unrelated submissions
- **WHEN** 同一答案被重复提交、另一会话提交该问题答案，或提交不存在的选项
- **THEN** 系统明确拒绝无效请求
- **AND** 已接受的回答保持不变，没有第二条用户消息或第二次 Agent 输入

#### Scenario: Reload question history
- **WHEN** 一个问题已经回答，用户重新打开会话或 Server 正常重启后读取历史
- **THEN** 原问题、答案和对应关系仍可读取，问题不会重新成为可提交状态
- **AND** 旧文字消息照常显示，历史重建本身不恢复 Task 执行

### Requirement: Pending questions wait only for the asking agent

Agent 发布通用问题后 SHALL 结束当前提问回合并等待用户回答。存在待回答问题时，系统 MUST 阻止该 Agent 的自动续跑；TaskLead 的自动继续及 Worker 结果到达不能越过此等待。已委派的 Workers、其他会话和其他 Task SHALL 按原规则继续工作，提问 MUST NOT 自动暂停、完成或恢复 Task。

有效答案 SHALL 作为同一 Agent 的后续输入，解除对应问题的等待；早于当前提问回合结束到达的答案也 MUST 被处理，不能遗漏或重复调用 Agent。普通聊天仍 SHALL 可用，但没有问题关联的消息不自动把该问题标记为已回答。用户主动暂停和服务关闭 SHALL 继续能停止对应执行，不能因等待用户导致停止操作悬挂；暂停或失败 Task 中的回答 SHALL 遵循既有对话规则，不自动恢复后台交付。

#### Scenario: Wait while Workers continue
- **WHEN** TaskLead 发布问题时已有 Worker 正在执行，并且 Worker 随后提交结果
- **THEN** Worker 正常完成并保存结果，Task 保留原执行状态
- **AND** 用户回答前 TaskLead 不因自动继续或 Worker 结果启动下一轮工作

#### Scenario: Main waits while an earlier Task progresses
- **WHEN** Main 有待回答问题，而其此前创建的 Task 产生新进展或完成事实
- **THEN** Task 的状态、结果和相关事实继续可查询
- **AND** 后台事实不自动唤醒等待中的 Main，用户回答后 Main 能取得最新事实

#### Scenario: An answer arrives before the question turn finishes
- **WHEN** 问题已显示，用户在提问 Agent 的本轮调用结束前确认回答
- **THEN** 回答被保存并交给同一 Agent 恰好一次
- **AND** Agent 不因等待建立与回答到达的先后顺序永久等待，也不并发执行两轮回答处理

#### Scenario: Pause a task while its lead awaits an answer
- **WHEN** TaskLead 正在等待回答，用户主动暂停整个 Task
- **THEN** TaskLead 和 Workers 按原暂停规则停止，暂停无需等待用户回答该问题
- **AND** 暂停后提交回答可以进入 Task 对话，但不会自行恢复 Task

#### Scenario: Ask during an authorized goal update
- **WHEN** TaskLead 在已确认目标变更的工件整理阶段向用户提问
- **THEN** 该控制阶段等待答案，已委派的工件整理 Workers 可以继续工作
- **AND** 提问本身不被当作工件整理失败；用户回答后仍由原控制阶段完成校验，未完成前保持旧目标停止

### Requirement: Question replies preserve explicit task execution confirmation

通用问题的回答 SHALL 按问题语义投递，不得因答案正文包含执行确认短语而触发候选任务、目标变更或 Task 恢复。创建任务和目标变更的确认 MUST 继续绑定当前候选目标及其有效确认标识，并保留现有归属、目标版本和材料校验。目标确认框中的拒绝 SHALL 记录用户拒绝并结束当前候选确认，不创建 Task 或修改已确认目标。

#### Scenario: A general answer contains an execution phrase
- **WHEN** Main 有待确认目标，但用户对一个普通问题提交的选项或文字恰好是“确认目标并执行”
- **THEN** 系统只记录和投递这条问题回答
- **AND** 该文本不触发候选目标确认，不创建 Task 或修改目标版本

#### Scenario: Confirm the current task proposal
- **WHEN** 用户点击当前有效目标确认框的“确认并创建”或对应目标变更确认按钮
- **THEN** 系统记录明确的执行确认，按当前目标创建 Task 或执行已校验的目标变更
- **AND** 过期确认及重复确认不能再次触发相同执行

#### Scenario: Reject a candidate goal
- **WHEN** 用户点击当前目标确认框的“暂不创建”或拒绝变更按钮
- **THEN** 会话记录这条拒绝，当前候选确认不再可提交
- **AND** 不创建 Task，不暂停正在执行的旧目标，也不更改其目标版本
