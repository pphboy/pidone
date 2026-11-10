# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Pause and execution limits stop the scope`
- TO: `### Requirement: User control stops active task execution`

## MODIFIED Requirements

### Requirement: Fixed layers and role execution

系统 MUST 具有固定的 Main Layer 和 Task Layer。Main、TaskLead、Worker 及其配置的 profile SHALL 使用同一种完整功能的 Agent，拥有正常的文件读取、搜索、命令执行、文件编辑与创建能力；应用 MUST NOT 根据角色、Review 分工、委派模式或 Task 状态裁剪其基础能力。角色 SHALL 表达职责、上下文、模型与协作方法，协作工具 SHALL 在完整基础能力上追加。Main 位于全局域，每个 Task Scope 由一个 TaskLead 组织，Workers 归属该 Scope。

#### Scenario: Create a scope without creating another layer
- **WHEN** 一个新 Task 获准创建
- **THEN** 系统在既有 Task Layer 中建立唯一对应的 Scope，创建完整功能的 TaskLead 执行上下文，并按需组织完整功能的 Workers
- **AND** 不为每个 Task 或 Worker 新增 Layer 或独立流程所有者

#### Scenario: Direct task conversations share the responsible lead
- **WHEN** 用户从不同界面入口打开同一个 Task 的对话
- **THEN** 指令均路由到该 Task 的同一个 TaskLead，而不是按聊天入口再创建交付负责人

#### Scenario: Every role performs ordinary project work
- **WHEN** Main、TaskLead 或 Worker 收到明确的文件修改及命令执行请求
- **THEN** 各角色均能读取项目、实际修改文件、执行命令并取得结果，不因角色缺少基础执行能力

#### Scenario: A review assignment is followed by a requested fix
- **WHEN** 承担 Review 的 Worker 随后收到修复所发现问题的明确分工
- **THEN** 同一 Agent 能直接编辑文件并运行验证，无需切换权限模式或重建为另一种 Agent

### Requirement: Confirmed goals create stable tasks

系统 MUST 在用户通过 Main 明确确认持续交付目标后才创建正式 Task。Task SHALL 具有稳定身份并唯一对应一个 Scope；切换会话、替换模型或重建执行上下文 MUST NOT 改变 Task 身份。确认范围内的普通实现、测试和修复 SHALL 自动推进，无需逐阶段人工操作。用户明确要求直接执行的普通项目操作 SHALL 可由当前 Agent 完成，不以创建 Task、提交候选目标或再次审批为前提。

#### Scenario: Discussion alone does not start work
- **WHEN** 用户仍在与 Main 讨论需求、文档或原型，尚未提出执行指令或明确确认持续交付目标
- **THEN** 系统可以保存讨论和候选目标，但不擅自开始实现、创建正式 Task 或启动 Workers

#### Scenario: Confirmed work continues after the browser disconnects
- **WHEN** 用户确认持续交付目标后关闭 Web UI，而 Server 仍在运行
- **THEN** Task 继续执行并记录真实状态；重新连接后用户能读取同一 Task 的进展

#### Scenario: A direct instruction needs no formal delivery task
- **WHEN** 用户明确要求 Main 修改一个文件、执行测试或启动已有项目服务
- **THEN** Main 能使用完整工具执行并检查结果，无需先创建 Task 或要求用户再确认相同操作

### Requirement: Shared scope results preserve role responsibility

同一 Scope 内的 Workers SHALL 能按需读取其他成员提交的结果摘要和产物引用，无需由 TaskLead 逐条转发。各 Agent SHALL 保留独立模型对话上下文；TaskLead SHALL 根据实际工作决定直接执行、委派及协作顺序，分工 MUST NOT 转化为 Agent 的工具权限等级。Worker 的结果自述 MUST NOT 直接将 Task 标为完成，完成记录 SHALL 继续以真实交付证据为依据。

#### Scenario: A worker consumes another worker's output
- **WHEN** Worker A 已向 Scope 提交结果，Worker B 需要它进行测试或 Review
- **THEN** B 可以读取带有来源与产物引用的共享结果，TaskLead 仍组织工作决策
- **AND** 系统不会把 A 的完整模型对话自动复制给 B

#### Scenario: The lead handles implementation directly
- **WHEN** TaskLead 判断当前工作适合直接实现并验证
- **THEN** 它具备所需基础能力，角色规则不强制要求先委派 Worker 才能实现

### Requirement: User control stops active task execution

系统 MUST 支持用户主动暂停整个 Task，停止后台继续调度并中止该 Scope 下正在执行的 TaskLead、Workers 和受管理工具。只有确认旧执行不再写入后，系统 SHALL 报告“已暂停”。应用 MUST NOT 因内置的模型轮数、连续执行时长或命令时长额度自动暂停 Task 或终止普通操作；旧配置中的这些额度 SHALL 不再触发中断。用户后续显式发起的对话 SHALL 仍使用完整 Agent，Task 暂停本身不构成工具降级，也不自动恢复已暂停的后台交付。

#### Scenario: Pause is acknowledged only after work stops
- **WHEN** 用户在 Task 会话请求“暂停任务”，但工具尚未停止
- **THEN** 系统显示暂停处理中并等待停止结果，不提前宣称已暂停
- **AND** 确认停止后保存暂停状态和原因，并通知发起该 Task 的 Main 会话

#### Scenario: The execution allowance is exhausted
- **WHEN** 一次执行超过原内置轮数或时长额度，或者读到包含旧执行额度的已有配置
- **THEN** Agent 和命令继续按实际工作运行，不因这些应用额度被停止或要求用户反复继续

#### Scenario: A new request follows a confirmed pause
- **WHEN** Task 已确认暂停，用户在其对话中明确要求执行一个诊断命令
- **THEN** TaskLead 能使用完整工具完成该请求，Task 保持暂停且旧后台工作不自行继续

### Requirement: Current role configuration remains simple

系统 SHALL 为角色保留当前模型、package、skill 路径与补充提示配置，更新直接覆盖；新建或重新装载的执行上下文 SHALL 使用当前配置，不为每个 Task 建立 Harness 配置快照或安装隔离。所有角色 SHALL 保留正常 Agent 的基础系统提示、项目指令，以及用户当前配置和正常资源发现所提供的 skills、extensions 与提示模板；角色说明和资源 SHALL 以补充方式组合，不通过角色专用禁用策略屏蔽正常能力。不承诺隔离不可信代码。

#### Scenario: A paused task resumes with updated configuration
- **WHEN** 用户覆盖角色配置，再恢复已暂停的 Task
- **THEN** 重建或重新装载的 Agent 使用该角色的当前配置，同时保持 Task 和 Scope 不变
- **AND** 当前调用尚未结束或中止时，不虚报配置已切换生效

#### Scenario: Normal resources remain usable across roles
- **WHEN** 用户正常配置的公共 skill 和 extension 可用，且某角色另有补充资源
- **THEN** Main、TaskLead 和 Worker 均保留公共资源能力，相应角色还能使用其补充资源
- **AND** 角色工具的追加不阻止正常扩展注册或激活其他工具

#### Scenario: Role instructions preserve the normal agent foundation
- **WHEN** 系统创建或恢复任一角色的 Agent
- **THEN** 正常 Agent 的基础提示、工具使用说明及项目指令仍可用，角色职责作为补充提供

### Requirement: Task history survives execution and delivery boundaries

系统 MUST 保存 Task 状态、执行归属、事件和结果引用。Server 中断后历史 SHALL 仍可查询，失去执行实例的任务 MUST 如实表示中断。用户明确确认以新的持续交付 Task 推进后续修复或迭代时，系统 SHALL 创建关联的新 Task、Scope 和 change，保留原交付记录。用户直接要求执行的普通后续操作 SHALL 可由完整 Agent 处理，不强制创建关联 Task，也不改写原任务的目标版本、提交与验证依据。

#### Scenario: Restart preserves history without claiming resumed execution
- **WHEN** Server 曾在 Task 执行期间退出并重新启动
- **THEN** 原 Task 的记录和工作区引用仍存在，界面不会把不存在的 Agent 显示为仍在运行
- **AND** 本次变更不以完整的自动崩溃续跑作为验收前提

#### Scenario: Feedback creates a related iteration
- **WHEN** 用户在交付完成后通过 Main 明确确认新的持续交付目标
- **THEN** 系统创建关联原 Task 的新 Task、Scope 和 change，原 Task 的交付版本及证据继续保留

#### Scenario: An ordinary operation follows a completed delivery
- **WHEN** 用户要求启动已有成果、执行命令或直接修改文件，且没有要求创建新的持续交付 Task
- **THEN** 当前 Agent 能正常执行，不把所有后续操作强制转换为新 Task
- **AND** 原交付记录仍指向其原始目标版本、提交及验证证据

## ADDED Requirements

### Requirement: Agent capabilities survive execution state transitions

Agent SHALL 在 Task 暂停、失败或完成后的用户新请求中保留完整基础能力；会话恢复或进程重启后的重建 SHALL 遵循同一规则。系统 MUST NOT 因 Task 状态自动隐藏命令或编辑工具，或把后续对话降级为仅查询与转交。停止当前调用与下一次调用的工具能力 SHALL 分别处理。

#### Scenario: A completed task receives a new ordinary request
- **WHEN** 用户在已完成 Task 的对话中明确请求执行文件修改和验证命令
- **THEN** 对应 TaskLead 使用完整能力处理，保留 Task 的已完成历史，不因新对话自动重新开启原交付

#### Scenario: Restore a conversation after restarting the server
- **WHEN** Server 重启后用户重新向 Main 或一个已有 Task 会话发送明确的普通操作请求
- **THEN** 重建后的 Agent 能实际读写文件和执行命令，不继承旧实现的只读降级
