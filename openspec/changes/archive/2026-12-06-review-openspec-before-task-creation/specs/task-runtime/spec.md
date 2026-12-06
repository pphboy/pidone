# Spec Delta

## ADDED Requirements

### Requirement: New tasks require a reviewed scope and a current proposal

新 Task 的创建 MUST 依次经过发起 Main 会话中的范围确认与提案确认。范围确认 SHALL 绑定当前 Explore 结论，只授权 Main 拟提案。每个候选提案 MUST 关联该会话中已确认的范围、一个具备实际工件的 OpenSpec change 版本和选定材料。相同范围可产生多个候选 Task，每个 Task 都须分别确认其当前提案。在第二次确认成功前，系统 MUST NOT 发布正式 Task、准备其正式 Worktree 或启动其实施团队。

#### Scenario: A scope confirmation only starts proposal preparation
- **WHEN** 用户对当前范围点「按此范围拟提案」
- **THEN** Main 在原会话收到范围确认并可准备适用的规划工件
- **AND** Task 看板和实施团队尚无该 Task

#### Scenario: A plain message cannot skip either review
- **WHEN** 用户在创建前说「直接做吧」，或试图使用旧版目标卡确认尚未评审的新 Task
- **THEN** 系统引导用户回到对应的当前评审入口，不创建正式 Task
- **AND** 选定原型、普通问题回答与首次范围确认也不构成第二次确认

#### Scenario: Changes to the draft require the appropriate review
- **WHEN** Main 对已确认范围内的细节发布新版提案，或提交了实质变更后的范围
- **THEN** 旧提案失去创建资格。细节修改沿用当前范围确认，范围变更须先完成新的范围确认
- **AND** 多个候选 Task 分别以各自的有效提案确认、创建和执行

### Requirement: Proposal review reads the exact associated change version

新 Task 提案 MUST 绑定发起会话、实际 change 工件及选定原型的评审版本。工作台读取、预览及确认 SHALL 使用同一绑定。已显示的工件正文在提案有效期与历史中 SHALL 对应其发布版本。系统 MUST 校验会话与版本归属，仅提供获准的当前 change 文件和已引用原型。

#### Scenario: Reopen a historical proposal
- **WHEN** Main 在同一会话发布修订版，用户刷新或回看已替换的提案
- **THEN** 历史提案仍可读取其发布版本的工件，不能用于创建
- **AND** 新提案显示新版内容，Task 中后续 TODO 状态也不改写历史评审正文

#### Scenario: A wrong session or mismatched material cannot be reviewed
- **WHEN** 从无归属的会话请求某个提案的正文，或请求其 change 目录之外的文件
- **THEN** 系统拒绝读取，不返回该文件或其他会话的原型内容

## MODIFIED Requirements

### Requirement: Shared scope results preserve role responsibility

同一 Scope 内的 Workers SHALL 按需读取其他成员提交的结果摘要及产物引用，各 Agent SHALL 保留独立上下文。默认 TaskLead SHALL 负责拆解、组织 AgentTeam、委派、协调、复核与交付控制，核对 Main 交接的首次规划工件并维护当前目标的计划，按可读回的计划将实现、测试执行和修复工作分配给 Workers；发现不满足目标的结果后 SHALL 继续委派修复。任务规模 SHALL 决定实际人数与分工，简单任务也由 Worker 完成具体工作。TaskLead SHALL 能读取成果、核对证据及调用正式检查和交付工具，其管理复核不替代 Worker 产出。职责 MUST NOT 转化为基础工具权限等级。Worker 自述 MUST NOT 直接将 Task 标为完成。

#### Scenario: A worker consumes another worker's output
- **WHEN** Worker A 已向 Scope 提交结果，Worker B 需要它进行测试或 Review
- **THEN** B 可以读取带有来源与产物引用的共享结果，TaskLead 仍组织工作决策
- **AND** 系统不会把 A 的完整模型对话自动复制给 B

#### Scenario: The lead handles implementation directly
- **WHEN** 一个已确认 Task 的实现工作较小
- **THEN** TaskLead 委派适合的 Worker 完成实际修改和验证，随后复核结果
- **AND** 不为满足团队形式固定增加无实际分工的成员

#### Scenario: A Worker result needs correction
- **WHEN** TaskLead 核对成果发现实现或验证不满足已确认目标
- **THEN** TaskLead 明确问题并委派 Worker 修复和复测，保持实际执行与结果归属

### Requirement: Question replies preserve explicit task execution confirmation

通用问题的回答 SHALL 按问题语义投递，不得因答案正文包含执行确认短语而触发候选任务、目标变更或 Task 恢复。新 Task 的执行确认 MUST 绑定当前有效提案及其评审版本，已有 Task 的目标变更确认 MUST 绑定当前候选目标及其有效确认标识。系统 SHALL 保留现有归属、目标版本和材料校验。用户明确拒绝提案或目标变更时，系统 SHALL 记录决定并结束对应确认，不创建 Task 或修改已确认目标。

#### Scenario: A general answer contains an execution phrase
- **WHEN** Main 有待确认目标，但用户对一个普通问题提交的选项或文字恰好是“确认目标并执行”
- **THEN** 系统只记录和投递这条问题回答
- **AND** 该文本不触发候选目标确认，不创建 Task 或修改目标版本

#### Scenario: Confirm the current task proposal
- **WHEN** 用户点击当前有效提案详情的「创建任务」或有效的目标变更确认按钮
- **THEN** 系统记录相应的执行确认，按所审提案版本创建 Task 或执行已校验的目标变更
- **AND** 过期确认及重复确认不能再次触发相同执行

#### Scenario: Reject a candidate goal
- **WHEN** 用户在原会话明确表示暂不创建当前提案，或点击拒绝目标变更的按钮
- **THEN** 会话记录这条拒绝，当前候选确认不再可提交
- **AND** 不创建 Task，不暂停正在执行的旧目标，也不更改其目标版本

### Requirement: Implementation delegation requires a readable current plan

Runtime MUST 在接受实施委派前按当前 Task、目标版本和实际 schema 检查实施所依赖的适用工件就绪，且 Task 的权威追踪工件至少包含一条有内容的 TODO。合法跳过的工件按当前 schema 处理。缺项、无法读取、目标版本过期或委派已取消时 MUST 给出具体原因并阻止该次实施。失败后 TaskLead 可在原 Task 处理所报告的工件问题并再次委派。

#### Scenario: A placeholder cannot start a Worker
- **WHEN** 已有 Task 的 change 缺少必需规格、追踪文件没有有效检查项，或 TaskLead 委派时当前计划已不可读取
- **THEN** 调用返回具体缺项，尚未创建该次 Worker 执行、启动模型调用或记录实施开始
- **AND** TaskLead 可处理所报告的缺项，用户仍可暂停 Task

#### Scenario: A complete plan admits work on the confirmed goal
- **WHEN** 新 Task 的已评审计划或已有 Task 的适用工件就绪，当前目标的 TODO 已可从 Task 详情读回
- **THEN** Runtime 接受已授权的实施委派，包括 schema 合法跳过条件工件的情况

#### Scenario: A stop or newer goal supersedes an in-flight admission
- **WHEN** 检查计划或初始化首个 Worker 期间，Task 被暂停或旧目标被新目标取代
- **THEN** 旧分工不会开始执行或留下虚假的首次开工事实，后续委派使用有效的目标和计划
