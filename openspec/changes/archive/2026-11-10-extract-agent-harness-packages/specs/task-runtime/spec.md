# Spec Delta

## MODIFIED Requirements

### Requirement: Fixed layers and role execution

系统 MUST 具有固定的 Main Layer 和 Task Layer。Main、TaskLead、Worker 及自定义 profile SHALL 使用同一种完整功能的 Agent，保留正常读取、搜索、命令执行、编辑与创建能力；应用 MUST NOT 根据角色、Review 分工、委派模式或 Task 状态裁剪基础工具。各角色 SHALL 加载对应 Harness package，以职责和方法组织协作。默认 Main 理解和确认需求后创建 Task；每个 Task Scope 由 TaskLead 组织 AgentTeam，通过 Workers 完成实际工程工作。协作工具 SHALL 在完整基础能力上追加。

#### Scenario: Create a scope without creating another layer
- **WHEN** 一个新 Task 获准创建
- **THEN** 系统在既有 Task Layer 中建立唯一对应的 Scope，创建完整功能的 TaskLead 执行上下文，并按需组织完整功能的 Workers
- **AND** 不为每个 Task 或 Worker 新增 Layer 或独立流程所有者

#### Scenario: Direct task conversations share the responsible lead
- **WHEN** 用户从不同界面入口打开同一个 Task 的对话
- **THEN** 指令均路由到该 Task 的同一个 TaskLead，而不是按聊天入口再创建交付负责人

#### Scenario: Every role performs ordinary project work
- **WHEN** 系统创建 Main、TaskLead、Worker 或自定义 profile 的 Agent
- **THEN** 各角色均具有实际读写文件和运行命令的能力，默认工作分工由各自 Harness 指导
- **AND** Main 和 TaskLead 不因具备工具而在默认工作流中接替 Worker 完成项目实施

#### Scenario: A review assignment is followed by a requested fix
- **WHEN** 承担 Review 的 Worker 随后收到修复所发现问题的明确分工
- **THEN** 同一 Agent 能直接编辑文件并运行验证，无需切换权限模式或重建为另一种 Agent

### Requirement: Confirmed goals create stable tasks

系统 MUST 在 Main 理解并与用户明确确认执行目标后创建正式 Task。默认 Main SHALL 调查、澄清影响结果的需求并整理目标及验收条件，将项目实施、修改及工程执行交给 Task 的团队；讨论、确认事实和认可方案 MUST NOT 自动视为开始执行。明确执行确认 SHALL 对应当前目标。Task SHALL 具有稳定身份并唯一对应一个 Scope；切换会话、替换模型或重建上下文 MUST NOT 改变 Task 身份。确认范围内的实现、测试和修复 SHALL 由 TaskLead 组织 Workers 自动推进，无需逐步骤审批。Main 的需求调查、事实查询及返回已运行服务入口 SHALL 不创建实施任务。

#### Scenario: Discussion alone does not start work
- **WHEN** 用户仍与 Main 讨论需求、文档或方案，尚未明确确认执行
- **THEN** Main 可以调查现状并保存讨论和候选目标，项目实施不开始，不创建正式 Task 或启动实施 Workers

#### Scenario: Confirmed work continues after the browser disconnects
- **WHEN** 用户确认持续交付目标后关闭 Web UI，而 Server 仍在运行
- **THEN** Task 继续执行并记录真实状态；重新连接后用户能读取同一 Task 的进展

#### Scenario: A direct instruction needs no formal delivery task
- **WHEN** 用户提出项目修改或工程执行需求，Main 已对齐目标且用户明确确认执行
- **THEN** 系统创建 Task 交给 TaskLead 组织 Workers，Main 不直接修改项目完成需求
- **AND** 对已确认的同一目标不重复索取普通工程操作许可

#### Scenario: Acknowledging understanding does not authorize execution
- **WHEN** 用户确认 Main 对需求理解正确，但未确认开始执行当前候选目标
- **THEN** 对话继续保持需求沟通，不把一句普通确认直接转换为创建 Task

#### Scenario: Query a running application
- **WHEN** 用户询问已有成果的当前状态或入口
- **THEN** Main 查询当前事实并返回真实结果，查询本身不创建 Task 或修改项目

### Requirement: Shared scope results preserve role responsibility

同一 Scope 内的 Workers SHALL 按需读取其他成员提交的结果摘要及产物引用，各 Agent SHALL 保留独立上下文。默认 TaskLead SHALL 负责拆解、组织 AgentTeam、委派、协调、复核与交付控制，将实现、工件编写、测试执行和修复工作分配给 Workers；发现不满足目标的结果后 SHALL 继续委派修复。任务规模 SHALL 决定实际人数与分工，简单任务也由 Worker 完成具体工作。TaskLead SHALL 能读取成果、核对证据及调用正式检查和交付工具，其管理复核不替代 Worker 产出。职责 MUST NOT 转化为基础工具权限等级。Worker 自述 MUST NOT 直接将 Task 标为完成。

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

### Requirement: User control stops active task execution

系统 MUST 支持用户主动暂停整个 Task，停止后台继续调度并中止该 Scope 下正在执行的 TaskLead、Workers 和受管理工具。只有确认旧执行不再写入后，系统 SHALL 报告已暂停。应用 MUST NOT 因内置模型轮数、连续执行时长或命令时长额度自动暂停 Task 或终止操作；旧配置额度 SHALL 不再触发中断。用户后续对话 SHALL 仍使用完整 Agent 及当前 Harness，Task 暂停不构成工具降级，也不自动恢复后台交付；继续或改变目标 SHALL 遵循明确用户意图及既有版本规则。

#### Scenario: Pause is acknowledged only after work stops
- **WHEN** 用户在 Task 会话请求“暂停任务”，但工具尚未停止
- **THEN** 系统显示暂停处理中并等待停止结果，不提前宣称已暂停
- **AND** 确认停止后保存暂停状态和原因，并通知发起该 Task 的 Main 会话

#### Scenario: The execution allowance is exhausted
- **WHEN** 一次执行超过原内置轮数或时长额度，或者读到包含旧执行额度的已有配置
- **THEN** Agent 和命令继续按实际工作运行，不因这些应用额度被停止或要求用户反复继续

#### Scenario: A new request follows a confirmed pause
- **WHEN** Task 已确认暂停，用户在其对话中询问原因或讨论下一步
- **THEN** TaskLead 使用当前 Harness 读取实际信息并回应，Task 保持暂停，Workers 不因讨论自行继续
- **AND** 后续明确继续时，TaskLead 重读目标并组织 Workers 恢复工作

### Requirement: Main applies in-flight goal changes

执行中 Task 的目标变更 MUST 由 Main 明确并获用户执行确认，基于最新目标版本提交。系统 SHALL 先停止旧 Scope 执行，再由使用当前 Harness 的 TaskLead 组织 Worker 一致更新受影响的需求和计划工件，验证后推进目标版本并恢复同一 Task。目标更新期间的 Worker SHALL 属于该 Task 的受管理控制工作，停止和失败不得遗留继续写入的执行；旧后台交付在更新完成前 MUST 保持停止。Worker MUST NOT 自行改变交付目标。并行兼容变更由 Main 合并，实质冲突由 Main 向用户确认。

#### Scenario: An accepted change preserves task identity
- **WHEN** Main 明确新的目标，Task 已确认停止，且相关工件更新成功
- **THEN** 系统推进目标版本，TaskLead 按新要求重新安排工作，并保留原 Task、Scope 和工作区

#### Scenario: A stale change cannot overwrite another confirmed change
- **WHEN** 一个 Main 会话基于旧目标版本提交修改，而另一会话已使目标版本推进
- **THEN** 系统拒绝覆盖并返回当前版本，交由 Main 重新判断合并或征询用户

#### Scenario: Artifact updates do not finish
- **WHEN** 暂停后的工件更新失败或尚未完成
- **THEN** Task 保持暂停，不按混合的新旧要求恢复执行

#### Scenario: A paused goal update uses a Worker and can be stopped
- **WHEN** 旧执行已停止，TaskLead 正在组织 Worker 整理已确认的新目标工件，用户再次停止
- **THEN** 该控制工作和 Worker 工具停止，Task 保持暂停，不推进未完成的新目标版本或启动旧后台交付

#### Scenario: Goal artifacts are produced by the team
- **WHEN** 已确认目标变更需要修改 proposal、specs、design 或 tasks
- **THEN** Worker 产生实际工件修改，TaskLead 核对结果并提交校验，随后按一致性规则恢复同一 Task

#### Scenario: Resume does not interrupt a pending goal update
- **WHEN** 目标变更已进入准备、Worker 初始化或执行、校验或收尾阶段，用户同时请求恢复该 Task
- **THEN** 系统明确拒绝恢复请求，保持本次更新和旧目标停止状态，不中止更新 Worker 或启动旧目标执行
- **AND** 更新成功后按新目标自动继续，更新失败或旧版本请求被拒绝后不遗留永久恢复锁定

### Requirement: Current role configuration remains simple

系统 SHALL 为角色保留当前模型、主 Harness package、补充 packages、skill 路径及适用的 Thinking 配置。主 Harness 采用已有 Pi package 来源能力，角色内联行为 prompt SHALL 迁入 package；旧非空内联内容必须明确提示迁移并保留原内容。新建或重新装载的上下文 SHALL 使用当前配置，不为每个 Task 建立配置快照或安装隔离。所有角色 SHALL 保留正常 SDK 基础提示、项目指令及用户配置和正常资源发现提供的 skills、extensions、提示模板；Harness 与补充资源通过正常加载机制组合，不屏蔽完整基础能力。不承诺隔离不可信代码。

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
- **THEN** 正常 Agent 基础提示、工具说明及项目指令仍可用，角色认知来自所选 Harness package
- **AND** 内建代码 Prompt 不再作为另一份角色说明追加

### Requirement: Task history survives execution and delivery boundaries

系统 MUST 保存 Task 状态、执行归属、事件和结果引用。Server 中断后历史 SHALL 可查询，失去实例的任务 MUST 如实表示中断。交付完成后的新实施或修改需求 SHALL 由 Main 理解并确认后创建关联的新 Task、Scope 和 change，保留原交付记录。查询旧任务或读取已运行成果 SHALL 不创建新 Task；新对话 MUST NOT 覆盖原目标版本、提交与验证依据。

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

### Requirement: Agent capabilities survive execution state transitions

Agent SHALL 在 Task 暂停、失败或完成后的用户对话中保留完整基础能力并加载当前适用的 Harness；会话恢复或进程重启后的重建 SHALL 遵循同一规则。系统 MUST NOT 因 Task 状态隐藏命令或编辑工具。默认职责和流程 SHALL 继续有效：TaskLead 对话用于沟通、组织与复核，新实施需求交由 Main 确认，工程工作由 Workers 承担。停止当前调用与后续调用的能力 SHALL 分别处理。

#### Scenario: A completed task receives a new ordinary request
- **WHEN** 用户在已完成 Task 对话中提出文件修改和验证请求
- **THEN** TaskLead 保留完整能力，按 Harness 将新目标交 Main 确认并创建关联 Task，原 Task 保持已完成

#### Scenario: Restore a conversation after restarting the server
- **WHEN** Server 重启后用户再次向 Main 或已有 Task 会话发送消息
- **THEN** 重建后的 Agent 保留完整读写与命令能力，使用当前 Harness 的职责处理请求
- **AND** 不继承旧代码中允许 Main 或 TaskLead 接替 Worker 实施的角色指令
