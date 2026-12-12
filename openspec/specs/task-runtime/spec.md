# task-runtime Specification

## Purpose

让用户通过 Main 确认目标后，将一个交付任务交由系统持续执行。明确 Main 与 Task 两个协作域、Task 和 Scope 的身份、角色分工、共享结果、暂停及变更的边界，使运行状态独立于浏览器连接和某一次模型对话。

## Requirements

### Requirement: Fixed layers and role execution

每个已启动项目的 Runtime MUST 独立具有固定的 Main Layer 和 Task Layer，Main 会话、Task Scope、Actor、执行状态及工程上下文归该项目，不跨项目复用。Main、TaskLead 和 Worker SHALL 使用同一种完整功能的 Agent，保留正常读取、搜索、命令执行、编辑与创建能力；应用 MUST NOT 根据角色、Review 分工、委派模式或 Task 状态裁剪基础工具。各角色 SHALL 加载对应 Harness package，以职责和方法组织协作；同一项目的所有 Worker 共用 Worker 配置，并以任务说明区分实际分工。默认 Main 理解和确认需求后创建 Task；每个 Task Scope 由 TaskLead 组织 AgentTeam，通过 Workers 完成实际工程工作。协作工具 SHALL 在完整基础能力上追加。

#### Scenario: Create a scope without creating another layer
- **WHEN** 一个新 Task 获准创建
- **THEN** 系统在所属项目的既有 Task Layer 中建立唯一对应的 Scope，创建完整功能的 TaskLead 执行上下文，并按需组织完整功能的 Workers
- **AND** 不为每个 Task 或 Worker 新增 Layer 或独立流程所有者

#### Scenario: Direct task conversations share the responsible lead
- **WHEN** 用户从不同界面入口打开同一个 Task 的对话
- **THEN** 指令均路由到该 Task 的同一个 TaskLead，而不是按聊天入口再创建交付负责人

#### Scenario: Every role performs ordinary project work
- **WHEN** 系统创建 Main、TaskLead 或 Worker 的 Agent
- **THEN** 各角色均具有实际读写文件和运行命令的能力，默认工作分工由各自 Harness 指导
- **AND** Main 和 TaskLead 不因具备工具而在默认工作流中接替 Worker 完成项目实施

#### Scenario: A review assignment is followed by a requested fix
- **WHEN** 承担 Review 的 Worker 随后收到修复所发现问题的明确分工
- **THEN** 同一 Agent 能直接编辑文件并运行验证，无需切换权限模式或重建为另一种 Agent

#### Scenario: A project is not another execution layer
- **WHEN** 同一个 PiDone 服务打开两个已登记项目，并分别执行 Main 和 Task
- **THEN** 两项目各自拥有 Main Layer、Task Layer 与所属 Scope，保留同一种完整 Agent 和 Harness 方法
- **AND** 项目管理只协调实例生命周期，不增加跨项目的 Main、TaskLead 或执行 Scope，也不将任务转交到另一项目的 Layer

### Requirement: Confirmed goals create stable tasks

系统 MUST 在 Main 理解并与用户明确确认项目变更的执行目标后创建正式 Task。默认 Main SHALL 调查、澄清影响结果的需求并整理目标及验收条件，将新增功能、修改源码、修复功能及其他需要实施和交付的项目变更交给 Task 团队；讨论、确认事实和认可方案 MUST NOT 自动视为开始实施。明确执行确认 SHALL 对应当前目标。Task SHALL 具有稳定身份并唯一对应一个 Scope；切换会话、替换模型或重建上下文 MUST NOT 改变 Task 身份。确认范围内的实现、测试和修复 SHALL 由 TaskLead 组织 Workers 自动推进，无需逐步骤审批。

Main 的需求调查、事实查询及返回已有服务入口 SHALL 不创建实施任务。用户明确要求运行既有项目，或启动、停止、重启指定项目服务时，默认 Main SHALL 直接执行并检查实际结果；这条明确指令 SHALL 作为该次运行操作的授权，不再要求目标确认。必要准备 SHALL 可以按项目已有脚本、依赖声明和锁文件完成安装或构建，运行产生的日志、进程信息、依赖安装目录和构建产物不构成新的项目变更需求。Main MUST NOT 为此创建正式 Task、change、worktree 或实施 Workers，也不得将角色分工描述为缺少命令工具权限。

Main SHALL 根据用户要求区分启动与重启：普通启动可以复用已核对的运行服务，明确重启则 SHALL 操作已识别的目标服务并验证重新运行的结果，不能仅返回旧入口。停止或重启前 SHALL 核对进程与目标项目的关联，MUST NOT 仅因端口相同而停止无关进程。用户要求保持服务运行时，服务 SHALL 在本次正常回复结束后仍可访问，Main SHALL 能继续处理后续消息。

运行操作 SHALL 保持源码、依赖声明、锁文件、项目配置和规格工件不变。失败时 SHALL 如实报告原因；若继续需要修改这些项目内容，Main SHALL 明确所需修复目标并等待既有 Task 执行确认，MUST NOT 默默扩大为项目修复或自动创建任务。临时运行 MUST NOT 自动恢复已暂停 Task、重开已完成 Task，或改写原目标、版本和验收证据。Task 正式交付中的启动与行为验收 SHALL 继续由团队按原流程完成，临时运行不替代正式交付检查。

#### Scenario: Discussion alone does not start work
- **WHEN** 用户仍与 Main 讨论需求、文档或方案，尚未明确确认实施
- **THEN** Main 可以调查现状并保存讨论和候选目标，项目实施不开始，不创建正式 Task 或启动实施 Workers

#### Scenario: Confirmed work continues after the browser disconnects
- **WHEN** 用户确认持续交付目标后关闭 Web UI，而 Server 仍在运行
- **THEN** Task 继续执行并记录真实状态；重新连接后用户能读取同一 Task 的进展

#### Scenario: A direct instruction needs no formal delivery task
- **WHEN** 用户明确要求“把当前项目运行起来”，项目已有可用的启动方式
- **THEN** Main 直接执行或核对并复用已有服务，验证入口后返回真实结果，不要求确认目标，不创建 Task 或实施工作区
- **AND** 若本次启动了用户要求保持运行的服务，正常回复结束后入口仍可访问

#### Scenario: Acknowledging understanding does not authorize execution
- **WHEN** 用户确认 Main 对需求理解正确，但未确认开始实施当前候选项目变更目标
- **THEN** 对话继续保持需求沟通，不把一句普通确认直接转换为创建 Task

#### Scenario: Query a running application
- **WHEN** 用户询问已有成果的当前状态或入口
- **THEN** Main 查询当前事实并返回真实结果，查询本身不创建 Task 或修改项目

#### Scenario: A confirmed project change uses the delivery team
- **WHEN** 用户提出新增功能或修改代码的需求，Main 已对齐目标且用户明确确认实施
- **THEN** 系统创建 Task 交给 TaskLead 组织 Workers，Main 不直接修改项目完成需求
- **AND** 对已确认的同一目标不重复索取普通工程操作许可

#### Scenario: Prepare an existing project without changing its definition
- **WHEN** 用户明确要求启动现有项目，启动需要按现有锁文件安装依赖或按已有脚本构建
- **THEN** Main 直接完成必要准备并尝试启动，不因此创建 Task，也不修改源码、依赖声明、锁文件或项目配置

#### Scenario: Restart an explicitly identified project service
- **WHEN** 用户明确要求停止并重新启动已有项目服务
- **THEN** Main 核对并停止该目标服务，再执行启动和可访问性检查，返回实际结果，不以“已经运行”代替重启，也不停止无关服务

#### Scenario: A runtime failure requires a project fix
- **WHEN** 启动失败，继续需要修改源码、依赖声明、锁文件或项目配置
- **THEN** Main 报告具体阻塞，明确修复目标供用户确认，不直接修改项目，也不把原来的启动指令当作修复 Task 的执行确认

#### Scenario: Run existing code without resuming a historical task
- **WHEN** 项目已有暂停或完成的 Task，用户在 Main 中明确要求启动当前项目或重新运行已有成果
- **THEN** Main 直接处理该次运行操作，原 Task 保持原状态、目标和交付依据，不创建关联实施任务或恢复旧团队执行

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

新 Task 提案 MUST 绑定发起会话、实际 Change 和选定原型的评审版本。读取和确认 SHALL 使用同一绑定。新提案快照 SHALL 包含 Change 根内允许列出的完整文件目录，包括 `.openspec.yaml`、嵌套及附加文件，并固定可预览内容；不支持、过大或读取失败时如实报告。审批校验、安装交接及待办来源 MUST 仍由实际 schema 与已审工件决定，不使用仅供预览的附加文件。旧快照 SHALL 仅显示已保存且允许读取的内容，不补读活目录。

#### Scenario: Reopen a historical proposal
- **WHEN** Main 发布修订版，或 Task 执行中更新待办和添加证据，用户刷新或回看已替换的提案
- **THEN** 历史提案仍读到原发布版本，不能用于创建；新提案显示其自身版本，Task 后续变动不改写任何历史评审正文
- **AND** 旧格式缺少完整目录时如实说明其保存范围，不从工作区或归档回填

#### Scenario: A wrong session or mismatched material cannot be reviewed
- **WHEN** 从无归属会话请求提案正文，或请求快照之外、不可读取或受保护的文件
- **THEN** 系统拒绝请求，不返回该文件或其他会话的原型内容

#### Scenario: Extra preview files do not change the approved plan
- **WHEN** 用户确认一个含非规划文件的当前提案
- **THEN** 只按既有规则验证并安装绑定的 schema 工件与元数据，额外文件的预览状态不改变待办、创建授权或执行调度

### Requirement: Tasks execute independently in parallel

每个新 Task 确认创建成功或已有 Task 获准继续后，Runtime MUST 立即调度该 Task 的后台执行。每个 Task SHALL 在自身工作区准备就绪后启动其 TaskLead，无论已有多少其他 Task 正在运行。同一 Task 同一时间 MUST 至多有一轮后台执行。提问、等待 Main、暂停、删除、目标更新、失败和完成 SHALL 各自按所属 Task 处理，其他 Task 可继续执行。

#### Scenario: A third confirmed task starts while two leads are still working

- **WHEN** A、B 的 TaskLead 都在执行，用户确认创建 C
- **THEN** 在 A、B 仍在执行期间，C 的 TaskLead 已在 C 的 Worktree 开始工作
- **AND** 再次调度已在执行的 C 时，原有执行继续，C 仍只有一个后台执行负责人和一轮在途执行

#### Scenario: Answer one task and pause another while a third makes progress

- **WHEN** A、B、C 同时执行，A 的 TaskLead 提问等待，用户暂停 B，并通过 A 的会话回答 A 的问题
- **THEN** C 在 A 等待和 B 停止期间仍能产生新的执行进展
- **AND** A 的回答交给 A 的 TaskLead 恰好一次，B 在其所属活动停止后保持暂停

#### Scenario: Explicit continuation immediately resumes the original task

- **WHEN** 用户明确继续已暂停且满足续接条件的 B，此时 A、C 仍在执行
- **THEN** B 在同一 Scope 和已有 Worktree 恢复后台执行，A、C 可以持续推进
- **AND** 即使续接请求或调度触发重叠，B 同时也只有一轮后台执行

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

### Requirement: TaskLead conversations progress during Worker execution

合法的 Worker 委派 SHALL 在完成既有准入校验和分工登记后返回受理结果与分工 ID。分工执行及结算 SHALL 由所属 Task 管理，TaskLead SHALL 能查询当前分工状态、结果和失败原因。TaskLead 可以进入下一次模型调用时，系统 SHALL 将已受理的用户消息及其材料交给原 TaskLead 会话，分工是否结算 MUST NOT 成为该次交付的前提。首次开工 SHALL 以 Worker 实际开始执行为准。

#### Scenario: A user message reaches the original lead while the batch runs

- **WHEN** 用户在 TaskLead 即将委派或一批 Workers 正在运行时向原 Task 会话发送普通消息
- **THEN** 委派的受理结果先于 Worker 结算返回，已保存的用户消息在 TaskLead 下一次可处理对话时进入原会话
- **AND** 同一批仍有 Worker 正在执行时，TaskLead 可以使用原会话输出回复

#### Scenario: An accepted assignment fails before a Worker starts

- **WHEN** 已受理的分工在 Worker 开工前初始化失败
- **THEN** 该分工的失败及实际原因在所属 Task 可读，首次开工状态仍依据实际执行记录

#### Scenario: An answer and a Worker outcome arrive during ongoing work

- **WHEN** TaskLead 在 Worker 执行期间于原会话发布问题，有效答案和 Worker 结算结果先后到达或重叠到达
- **THEN** 同一 TaskLead 按原问题归属规则处理答案恰好一次，答案可以在仍有 Worker 执行时交付
- **AND** 后台续接遵循既有问题等待规则，结算结果可查询，当前会话同时至多有一轮模型调用

### Requirement: TaskLead can revoke and replace individual Worker assignments

TaskLead SHALL 能按同一个运行中 Task 的分工 ID 撤销当前已确认目标内已受理且未结算的分工。排队项 SHALL 从调度中移除。运行项及其受管理操作确认停止前，系统 MUST 保留其写入占用。已结算的结果和已写下的改动 SHALL 保留，替代分工按当前目标重新委派。独立分工 SHALL 可继续运行。整项任务的暂停、删除和目标更新仍适用既有停止与目标版本规则。

#### Scenario: Revoke a queued assignment and settle its dependants

- **WHEN** TaskLead 撤销一个尚在等待前置结果或执行资源的分工 A
- **THEN** A 结算为已撤销且无需等待前置分工结束
- **AND** 依赖 A 成功的旧分工按前置未成功处理，独立分工继续执行

#### Scenario: Replace one running assignment while another continues

- **WHEN** 用户在原会话要求调整正在执行的 A，TaskLead 撤销 A，独立分工 B 仍在执行
- **THEN** 系统先记录撤销请求，确认 A 及其受管理操作停止后才释放其写入占用
- **AND** A 的结算已可供同一 TaskLead 接续，替代分工可以在 B 完成前开工，交接保留 A 已写下的改动

#### Scenario: Stop the Task before a replacement starts

- **WHEN** 一个分工正在撤销或替代分工尚未开工，Task 被暂停、删除或进入目标更新
- **THEN** 系统按 Task 停止规则收尾所属活动，阻止旧分工和旧替代分工开工，并保留实际执行历史
- **AND** 迟到的旧目标结算不会启动后台续接或影响其他 Task 的分工

#### Scenario: Reject a cancellation outside the calling Task or current goal

- **WHEN** 撤销请求指向其他 Task 或旧目标版本的分工，或指向已结算的分工
- **THEN** 系统返回明确的归属错误、目标版本错误或已有终态，现有记录与其他分工按实际状态继续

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

执行中 Task 的目标变更 MUST 由 Main 明确并获用户执行确认，基于最新目标版本提交。系统 SHALL 先停止旧 Scope 执行，再由使用当前 Harness 的 TaskLead 亲自一致更新受影响的需求和计划工件，验证后推进目标版本并恢复同一 Task。TaskLead 的工件写入及其工具 SHALL 属于该 Task 的受管理控制工作，控制期间 MUST 拒绝实施委派，停止和失败不得遗留继续写入的执行；旧后台交付在更新完成前 MUST 保持停止。Worker MUST NOT 自行改变交付目标。并行兼容变更由 Main 合并，实质冲突由 Main 向用户确认。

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
- **WHEN** 旧执行已停止，TaskLead 正在整理已确认的新目标工件（包括尝试沿用旧 Worker 委派入口的情况），用户再次停止
- **THEN** 该控制工作及活动工具停止，期间的 Worker 委派被拒绝，Task 保持暂停，不推进未完成的新目标版本或启动旧后台交付

#### Scenario: Goal artifacts are produced by the team
- **WHEN** 已确认目标变更需要修改 proposal、specs、design 或 tasks
- **THEN** TaskLead 亲自产生实际工件修改，核对结果并提交校验，随后按一致性规则恢复同一 Task

#### Scenario: Resume does not interrupt a pending goal update
- **WHEN** 目标变更已进入准备、TaskLead 初始化或工件编写、校验或收尾阶段，用户同时请求恢复该 Task
- **THEN** 系统明确拒绝恢复请求，保持本次更新和旧目标停止状态，不中止正在更新工件的 TaskLead 或启动旧目标执行
- **AND** 更新成功后按新目标自动继续，更新失败或旧版本请求被拒绝后不遗留永久恢复锁定

### Requirement: Three fixed roles share current resource configuration

系统 SHALL 为每个项目维护 Main、TaskLead、Worker 三套角色配置，同一项目的所有 Worker 使用该项目同一 Worker 配置。模型 SHALL 按既有用户级默认模型及角色覆盖解析，尚未启用全局模型设置时保留受支持的既有解析。主 Harness 和补充 packages 的配置归属 SHALL 保留；在当前项目所选的 PiDone 全局 Skills 及补充 AGENTS.md SHALL 按对应角色加载，未选中的 Skills 不通过旧 skillPaths、用户／项目扫描或包来源混入。旧配置文本 SHALL 保留，旧非空内联 prompt 仍须明确迁移，不自动改写用户内容。

新建、恢复及空闲后新调用 SHALL 使用当前适用的角色资源；进行中调用、初始化和已排队续接 SHALL 保留其已接受的配置，结束或停止后再采用更新，MUST NOT 虚报热切换。更新 MUST NOT 改变 Task、Scope、会话身份或清空上下文。系统 SHALL 保留完整 SDK 基础能力、项目指令、正常 extensions 和提示模板；不提供不可信代码隔离或每 Task 的安装／配置快照。

Worker 的 ThinkingLevel SHALL 继续由 TaskLead 按当次委派选择并按模型能力采用。委派 SHALL 使用名称、assignment 和 ThinkingLevel 表达工作，并允许 TaskLead 用可选的 `skillIds` 指定这次分工要显式载入的 Worker Skills，MUST NOT 提供 Worker profile 选择或返回可选预设清单。

#### Scenario: A paused task resumes with updated configuration
- **WHEN** 用户保存角色 Skills 或补充 AGENTS.md，再恢复已暂停的 Task
- **THEN** 后续调用使用当前角色配置并保持 Task、Scope 和会话历史
- **AND** 当前调用尚未结束或中止时，不虚报配置已切换生效

#### Scenario: Preserve extensions while limiting Skill discovery
- **WHEN** 正常用户 extension 与提示模板可用，而某角色只选择一个全局 Skill
- **THEN** 该角色保留基础工具、扩展注册及提示模板，其可用 Skill 清单仅包含当前项目角色已选的全局资源
- **AND** 限定 Skills 不降低普通读写、搜索与命令能力

#### Scenario: Role instructions preserve the normal agent foundation
- **WHEN** 系统创建或恢复任一角色的 Agent
- **THEN** 基础系统提示、工具说明、项目指令、对应 Harness 和该角色补充文件按规则组合
- **AND** 应用不追加另一份默认角色认知

#### Scenario: Different Worker assignments use one shared configuration
- **WHEN** TaskLead 安排编写、测试或审查 Workers，并为各分工选择不同 ThinkingLevel
- **THEN** Workers 使用同一 Worker 模型、Harness、所选 Skills 与角色补充指令，各自保留本次分工和实际 ThinkingLevel

#### Scenario: Resource changes wait for an idle call boundary
- **WHEN** Main 正在回复且有续接，用户修改其 Skills 选择或补充指令
- **THEN** 原调用及续接采用此前已接受的配置，下一次空闲新调用采用更新，不要求新建会话或重启 Server

### Requirement: TaskLead can select Worker Skills for one delegation

TaskLead 的 `read_scope` SHALL 返回当前项目 Worker 已启用且有效的 Skill 清单，每项仅含稳定 ID、原生名称和描述。`delegate_worker` SHALL 接受可选的 `skillIds` 字符串数组，省略或空数组表示本次没有指定。系统 SHALL 在创建 Worker 前，按接受本次调用时的 Worker 资源清单校验所有指定 ID，并确认其主说明可读取。通过校验的 Skill 资源快照 SHALL 供对应的排队分工使用。任何一项无效、已取消、已删除或不可读时，工具 SHALL 向 TaskLead 返回标识该项和原因的错误，并拒绝整次委派。

#### Scenario: Discover Skills independently of TaskLead's own selection
- **WHEN** 项目为 Worker 启用 A，为 TaskLead 单独启用 B，TaskLead 调用 `read_scope`
- **THEN** Worker 候选包含 A 的 ID、名称和描述，列表中没有 B，也没有 Skill 正文

#### Scenario: Delegate with the original arguments
- **WHEN** TaskLead 只提交名称、assignment 和 ThinkingLevel，或另传 `skillIds: []`
- **THEN** Runtime 按已有流程接受合法委派，Worker 从角色索引按需读取 Skill

#### Scenario: Reject the entire selection before starting work
- **WHEN** TaskLead 先查到 A 和 B，随后提交两者的 ID，而 B 已取消勾选、已删除，或其主说明在准备委派时无法读取
- **THEN** TaskLead 收到指明 B 的错误，本次没有创建 Worker 或发起 Worker 模型请求，也没有任何一项的委派传入记录

#### Scenario: Role membership is checked by installation ID
- **WHEN** 所传 ID 只属于 TaskLead 的选择，或旧安装删除后同名 Skill 被重新导入并为 Worker 启用
- **THEN** 只提供另一角色的 ID 或已删除安装的旧 ID 都会被拒绝，错误返回给 TaskLead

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

### Requirement: Accepted chat attachments are bounded and durable

系统 SHALL 接受带可选文字及本地图片、文本和代码文件的消息，且至少包含非空文字或一个有效附件。Server MUST 验证附件的类型、编码、数量和字节上限，并在完整保存消息与附件后才报告接受。已接受附件 SHALL 随消息历史保留，Server 正常重启后仍能读取；旧文字消息及旧数据 SHALL 继续可读。附件读取接口 MUST 验证实际消息归属，并沿用既有本地访问来源约束。

#### Scenario: Accept attachments and reopen history after restart
- **WHEN** 一个有效附件消息已获接受，随后 Server 正常关闭并重启
- **THEN** 原消息仍可查询，其附件元数据和原文件仍可读取
- **AND** 没有附件的旧消息继续作为普通文字消息展示

#### Scenario: Reject invalid attachment input before acceptance
- **WHEN** 请求包含无效编码、不支持的类型、超限内容，或既无文字也无附件
- **THEN** Server 返回具体拒绝原因，不保存部分消息，也不启动该消息的 Agent 调用

#### Scenario: Read an attachment through the wrong conversation or origin
- **WHEN** 请求使用与附件所属消息不匹配的会话，或来自既有规则不允许的访问来源
- **THEN** Server 拒绝读取，不返回附件原文件

### Requirement: Chat materials reach the actual conversation agent

系统 SHALL 将文字和图片共同交给消息实际目标的 Main 或 TaskLead，图片 MUST 作为真实图片内容进入支持视觉的模型上下文，不能只传文件名。用户已确认支持图片的接入模型 MUST 被正确识别为支持图片，不得因应用内错误的纯文本能力声明而拒绝有效图片消息。文本和代码文件 SHALL 通过可读取的原文件引用供该 Agent 按需读取。消息在生成期间进入已有续接或指令通道时 MUST 保留同样的附件内容和归属。目标模型不支持图片时 SHALL 在接受该图片消息前明确拒绝；消息已接受后的模型调用失败 SHALL 按现有规则在原会话公开反馈。图片接入的验收 MUST 包含实际模型协议中的图片内容及成功响应，不能仅依据界面预览或替换模型调用的测试。

#### Scenario: Main receives a screenshot and a source file
- **WHEN** 用户向 Main 发送截图、代码文件和说明
- **THEN** 该 Main 获得说明和真实图片内容，并能读取代码文件的原始文本
- **AND** 另一个独立 Main 不自动收到这条消息

#### Scenario: Materials enter an active conversation
- **WHEN** Main 已在回复时收到带附件的后续消息，或 Task 会话向正在运行的 TaskLead 发送带附件的指令
- **THEN** 已有 Agent 的续接或指令输入保留文字、图片及文件引用，不另建负责人，也不静默丢弃附件

#### Scenario: Confirmation text includes new reference materials
- **WHEN** Main 有待确认目标，用户发送“确认”等文字并附上新材料
- **THEN** 消息与材料作为新的完整输入交给 Main，不能被纯文字确认快捷逻辑丢弃附件
- **AND** 新材料的任务关联通过包含材料的目标摘要确认流程处理

#### Scenario: Reject an image for a text-only target
- **WHEN** 当前实际目标模型不支持图片，用户提交图片消息
- **THEN** Server 明确报告该能力限制，不把图片降为文件名后声称模型已看到图片

#### Scenario: Use images with the confirmed configured model
- **WHEN** 工作台使用用户已确认支持图片的接入模型启动，用户向使用该模型的 Main 或 Task Chat 发送符合既有限制的图片及说明
- **THEN** 消息通过图片能力校验，不因应用内错误声明而报告模型不支持图片
- **AND** 实际发往模型的请求包含可供模型读取的图片内容，成功回复回到该消息所属会话

### Requirement: Confirmed task goals retain their selected reference materials

Main SHALL 能为候选目标选择相关的已发送附件引用和用户指定的原型目录引用，并在确认摘要中显示材料名称。用户确认后，该 Task SHALL 保留这些引用，其 TaskLead 和 Workers SHALL 能通过任务共享信息按需读取材料，而无需复制 Main 的完整对话。Server MUST 验证引用来自当前 Main 已发送材料、该 Main 会话附件区内明确列入目标卡的可读原型目录，或来自目标 Task / 关联 Task 已有的材料。后续确认的目标变更 SHALL 保留未被明确替换的已有材料，并按既有暂停及更新边界加入或替换引用。

#### Scenario: Confirm a goal based on uploaded reference materials
- **WHEN** Main 根据已发送截图和文档提议目标，用户确认包含这些材料的摘要
- **THEN** 创建的 Task 关联相应材料，TaskLead 和被委派的 Worker 能按需读取
- **AND** 切换 Main 会话或重建任务执行上下文不会使这些已确认引用丢失

#### Scenario: Reject an unrelated or fabricated material reference
- **WHEN** 候选目标包含不存在的附件，或包含来自另一个未关联会话的附件引用
- **THEN** Server 拒绝该引用，不将其静默关联到 Task

#### Scenario: Update a goal without replacing its materials
- **WHEN** 用户确认执行中任务的新目标，且新摘要未明确替换已有材料
- **THEN** 原材料引用继续可用，新材料仅在所属目标变更完成既有更新流程后对后续执行生效

### Requirement: Main thinking level is shared current configuration

系统 SHALL 为每个项目的所有 Main 会话保留该项目一份当前 ThinkingLevel 配置，修改后持久化，并在刷新或 Server 重启后继续使用。配置 SHALL 根据当前 Main 模型的有效档位进行校验，且仅影响 Main。每个 Main 后续从空闲状态新启动的调用 SHALL 读取最新配置；进行中调用及其已排队续接 SHALL 完成或停止后才采用更新值，不能热切换并宣称当前调用已生效。保存失败或不支持的设置 MUST 明确拒绝，并保留此前有效配置。旧配置未指定该值时 SHALL 延续原有 low 默认意图；当前模型不支持时 MUST 如实呈现实际有效档位或不可调整状态。

#### Scenario: Save once and use across Main conversations and restart
- **WHEN** 用户保存一个当前模型支持的档位，在同一项目的另一个 Main 启动新调用，随后正常重启 Server 再次调用
- **THEN** 后续新调用均采用同一份已保存配置，无需逐会话设置
- **AND** 保存配置本身不产生模型请求或新 Task

#### Scenario: Update the preference during a response
- **WHEN** Main A 正在执行，用户修改该项目共享档位，并在同一项目空闲的 Main B 发起新调用
- **THEN** A 当前调用及其已排队续接保持原档位，B 新调用采用更新值
- **AND** A 完成或停止后下一次新启动的调用采用当时最新值

#### Scenario: Reject an invalid choice without changing other roles
- **WHEN** 用户提交当前 Main 模型不支持的档位，或配置持久化失败
- **THEN** 系统报告失败，原配置继续有效
- **AND** TaskLead 与 Worker 的思考设置不因 Main 配置操作而改变

#### Scenario: Change thinking in one project without changing another
- **WHEN** A、B 的 Main 使用同一全局模型，用户仅在 A 保存一个支持的 ThinkingLevel
- **THEN** A 所有 Main 的后续新调用采用 A 的已保存值，B 的已保存配置及调用不变；停止后重新打开 A 仍恢复 A 的值

### Requirement: Reasoning-capable model configuration reaches the selected protocol

用户已确认支持 Thinking 的接入模型 SHALL 正确声明思考能力，使 Main 和 TaskLead 可选择有效档位。系统 MUST 通过所选协议实际传递档位对应的思考参数；Anthropic Messages、OpenAI Chat Completions 和 OpenAI Responses SHALL 复用已有 SDK 的协议映射。验收 MUST 包含实际请求参数与成功响应，不能仅依赖控件出现或替换 SDK 调用的测试。

#### Scenario: Use thinking with the configured example model
- **WHEN** 用户启动使用已确认支持 Thinking 的示例模型的工作台
- **THEN** Main 设置返回有效的可选档位，已保存的低或高思考档位不会因启动器错误声明而变成 off

#### Scenario: Switch levels across supported protocols
- **WHEN** Main 或 TaskLead 通过 Anthropic Messages、OpenAI Chat Completions 或 Responses，从空闲状态依次以不同有效档位启动调用
- **THEN** 实际请求包含各协议对应的 Thinking 参数，参数随档位变化，成功响应仍返回所属会话
- **AND** 凭据和私有推理不进入公开验证输出

### Requirement: Each Worker assignment selects its own thinking level

TaskLead SHALL 在每次委派 Worker 时，根据该次任务的复杂度和判断需求自动选择并明确提供一个 ThinkingLevel，无需用户逐次配置或批准。同一 Task 内不同 Worker 的档位 SHALL 可以独立选择。委派接受的档位 SHALL 为 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`；缺失或非法的档位 MUST 在创建该次 Worker 前被拒绝。每次委派 SHALL 完成一次选档。

#### Scenario: Different assignments within one task use different levels
- **WHEN** TaskLead 为同一 Task 中的局部文字修改选择 `low`，为复杂故障分析选择 `high`，且所选模型支持相应档位
- **THEN** 两次 Worker 委派分别携带各自的档位并用于相应执行，不被统一替换为固定 `low`
- **AND** 用户无需另行设置或确认这两次选档

#### Scenario: Reusing Worker configuration does not reuse another assignment's level
- **WHEN** 两次委派使用同一 Worker 角色配置和模型，但 TaskLead 为其选择不同档位
- **THEN** 两次委派分别把本次任务选定的档位交给相应执行，并按各自模型能力采用可用值，不修改共享角色配置或其他执行的档位

#### Scenario: A delegation does not specify a valid level
- **WHEN** 一次 Worker 委派没有提供档位，或提供接受范围之外的值
- **THEN** 系统返回可理解的参数错误，不为该次委派创建 Worker，也不悄悄使用固定默认档位

### Requirement: Worker execution records retain the adopted thinking level

系统 SHALL 在 Worker 开始任务前取得模型执行层完成能力适配后采用的 ThinkingLevel，并随该 Worker 执行记录持久保存，使执行查询和公开执行事件提供相同值。记录 MUST 使用采用的档位，不将请求但未采用的档位报告为生效。对于历史记录中没有保存的档位，系统 MUST 保留其未知状态，不依据当前配置或旧默认值补造。

#### Scenario: A supported request remains the adopted level
- **WHEN** TaskLead 选择 `high`，所选模型支持并采用 `high`
- **THEN** Worker 执行记录及其公开执行事件的档位均为 `high`

#### Scenario: The model cannot use the requested level
- **WHEN** 请求的档位不被所选模型支持，模型执行层将其调整为可用档位
- **THEN** Worker 使用并记录调整后的档位，而不是仅记录请求值
- **AND** 所选模型不支持推理时，采用并记录的档位为 `off`

#### Scenario: Worker history is read after execution or server restart
- **WHEN** Worker 已完成、暂停或失败，或者 Server 重启后再次查询该执行
- **THEN** 已保存的档位仍属于原 Worker 执行，不受之后的委派或当前配置影响
- **AND** 未保存档位的历史记录仍可读取，档位保持未知

### Requirement: Agent capabilities survive execution state transitions

Agent SHALL 在 Task 暂停、失败或完成后的用户对话中保留完整基础能力并加载当前适用的 Harness；会话恢复或进程重启后的重建 SHALL 遵循同一规则。系统 MUST NOT 因 Task 状态隐藏命令或编辑工具。默认职责和流程 SHALL 继续有效：TaskLead 对话用于沟通、组织与复核，新实施需求交由 Main 确认，工程工作由 Workers 承担。停止当前调用与后续调用的能力 SHALL 分别处理。

#### Scenario: A completed task receives a new ordinary request
- **WHEN** 用户在已完成 Task 对话中提出文件修改和验证请求
- **THEN** TaskLead 保留完整能力，按 Harness 将新目标交 Main 确认并创建关联 Task，原 Task 保持已完成

#### Scenario: Restore a conversation after restarting the server
- **WHEN** Server 重启后用户再次向 Main 或已有 Task 会话发送消息
- **THEN** 重建后的 Agent 保留完整读写与命令能力，使用当前 Harness 的职责处理请求
- **AND** 不继承旧代码中允许 Main 或 TaskLead 接替 Worker 实施的角色指令

### Requirement: Missing model configuration is rejected before accepting work

系统 SHALL 在接受一条需要新模型调用的消息前确认目标角色存在有效模型配置，在正式确认 Task 或创建 Worker 前确认该步骤所需角色的配置。缺少配置或配置不可读取时 SHALL 返回明确配置错误及对应角色，MUST NOT 将未接受消息保存为已发送、创建不可执行的新 Task 或启动缺少配置的 Agent。已有运行调用、历史查询及其实际状态 SHALL 如实保留；认证被上游拒绝等实际调用失败仍按原规则公开反馈，不把配置存在等同于连通已验证。

#### Scenario: Reject the first unconfigured message
- **WHEN** 尚无有效 Main 模型配置，客户端提交文字或附件消息
- **THEN** 服务端在保存消息及附件前拒绝，返回需要配置模型的明确反馈，不创建 Agent 或 Task

#### Scenario: Reject task confirmation when a required role is unconfigured
- **WHEN** Main 可用，但正式确认 Task 所需的 TaskLead 或 Worker 没有有效模型配置
- **THEN** 确认被明确拒绝，候选目标保留，不启动一个因缺少配置而立即失败的 Task

#### Scenario: Preserve actual running work while configuration changes
- **WHEN** 配置读取失败或配置尚未完成，而某个既有调用仍在正常执行
- **THEN** 新调用得到明确拒绝，已在运行的调用不因设置页面状态被自动停止，历史和真实进度仍可查询

### Requirement: Task tags are durable project metadata

Task SHALL 支持有序的多个可选自定义标签，并在任务查询、项目快照、Main 的任务查询和公开任务更新中提供相同的已保存值。正常重启后标签 SHALL 保留，旧任务或未提供标签的新任务 SHALL 表示为空列表。系统 MUST NOT 为旧记录推断或批量补造分类。标签 SHALL 去除首尾空白、统一 Unicode 规范形式，并以不区分大小写的完整名称去重，保留首次出现的显示名称与顺序。输入 MUST 是至多 10 个字符串的列表，每个规范化名称为 1–40 个 Unicode 字符；空白名称、控制字符、非字符串和超限输入 MUST 在保存前整体拒绝，并保留原标签。

#### Scenario: Create and reopen a tagged task
- **WHEN** 用户确认 Main 提议的带多个标签的目标，随后刷新页面或正常重启 Server
- **THEN** 同一 Task 的已保存标签及其顺序仍可查询，各公开读取位置提供一致内容

#### Scenario: Open an existing task without tags
- **WHEN** 升级前已有 Task，或新目标没有提供标签
- **THEN** 查询返回空标签列表，原目标、执行状态、材料和交付记录继续可读
- **AND** 系统不因升级自动调用模型或修改旧任务分类

#### Scenario: Normalize repeated tag spellings
- **WHEN** Main 提供 ` 聊天 `、`UX`、`ux` 三个标签
- **THEN** 保存的有序标签为 `聊天`、`UX`，大小写变体不形成额外的标签身份

#### Scenario: Reject an invalid tag set atomically
- **WHEN** 标签集合包含空白名称、控制字符、非字符串或超限内容
- **THEN** 整次写入失败并返回具体原因，Task、候选目标及已保存标签均不被部分修改

### Requirement: Main maintains tags without changing task execution

Main SHALL 能在当前项目中创建带标签的候选目标，并响应用户明确要求，直接设置、增删或清空已有 Task 的标签。单独维护标签 SHALL 是任务元数据操作，无需创建工程 Task 或重新确认执行目标，且在任务待开始、运行、暂停、失败和完成时均可使用。该操作 MUST 保留 Task 身份、目标版本、执行状态、暂停原因、材料、工作区及交付证据，不暂停或恢复执行，不使既有暂停／继续授权失效。对象不存在或不属于当前项目时 MUST 拒绝；TaskLead 和 Worker 不因本变更获得 Main 的专用标签维护工具。

候选目标及目标变更 SHALL 允许省略标签；新 Task 省略时使用空列表，已有 Task 的目标更新省略时保留更新成功时的现有标签。显式空列表 SHALL 表示清空。目标变更中的显式标签替换 MUST 与既有目标更新一起成功后才生效；版本冲突、停止或工件更新失败时 SHALL 保留此前标签。

#### Scenario: Change tags on an active or completed task
- **WHEN** 用户通过 Main 要求把某个运行中或已完成 Task 的标签改为 `聊天`、`修复`
- **THEN** 该 Task 保存新标签，原执行、目标版本及已有交付证据保持原状，没有新的工程 Task 或执行确认步骤

#### Scenario: Maintain labels and resume in the same explicit request
- **WHEN** 用户明确要求给已暂停 Task 加标签并继续执行，Main 先完成标签维护再按原规则提交继续操作
- **THEN** 标签写入本身不使本次明确继续请求被误判为早于新的任务执行状态
- **AND** 单独要求改标签时，Task 仍保持暂停

#### Scenario: Preserve labels omitted by a goal update
- **WHEN** 已有 Task 的目标变更未提供标签，并按既有流程成功完成
- **THEN** 该 Task 保留当时已有的标签，不被旧摘要的缺省值清空

#### Scenario: Clear labels explicitly
- **WHEN** Main 按用户要求对某个 Task 显式提交空标签列表
- **THEN** Task 的标签清空，目标、状态及历史交付证据保持原状

#### Scenario: A goal update with replacement labels fails
- **WHEN** 包含新标签的目标变更遇到旧目标版本、工件更新失败或执行被停止
- **THEN** 原标签保留，不提前展示尚未生效的新分类

#### Scenario: Reject an unknown or foreign task
- **WHEN** Main 的标签维护操作引用当前项目中不存在的 Task
- **THEN** 系统拒绝该操作，不创建 Task，不修改其他项目或当前项目的记录

### Requirement: Main Harness automatically assigns reusable stable tags

默认 Main Harness SHALL 在整理新任务目标时，根据已理解的工作类型、模块或需求主题选择简短标签，通常提供 2–3 个，有明确依据才添加，信息不足时允许更少或不提供。Main SHALL 查询当前项目已有任务标签并优先复用同义的既有名称，避免为同类工作持续制造近义标签；运行状态和暂时进度 SHALL 继续由既有状态、阶段表达。分类方法 SHALL 归属所选 Main Harness，自定义 Harness SHALL 能改变分类习惯，应用 MUST NOT 用固定业务枚举或关键词分类器替代所选 Harness 的判断。

默认 Main Harness SHALL 在普通执行进展、暂停和完成时保留标签；实质目标变更时 SHALL 结合当前目标、标签及用户明确选择重新判断，并随目标摘要提供确有必要的调整。用户明确指定的名称及增删选择 SHALL 优先，后续普通处理 MUST NOT 自动改回此前分类。旧任务只在用户指定时补标，不进行后台重分类。

#### Scenario: Reuse known project categories for a new repair
- **WHEN** 项目已使用 `聊天` 和 `修复`，Main 整理“修复切换会话丢草稿”的新目标
- **THEN** 默认 Harness 复用适用的既有名称表达模块和工作类型，不另造同义的“Bug 修复”标签

#### Scenario: Respect an explicit user classification
- **WHEN** 用户明确要求保留某个自定义标签并移除另一个标签，随后任务继续产生普通执行进展
- **THEN** Main 遵循用户指定结果，后续进展、暂停或完成不自动还原被移除的标签

#### Scenario: A changed goal needs a different classification
- **WHEN** Main 整理实质变化后的目标，已有标签不再完整表达新的工作主题
- **THEN** Main 读取当前标签，结合用户已明确的选择提供必要调整，省略标签则表示继续保留
- **AND** 新分类随既有目标变更成功后生效

#### Scenario: Use a custom Main Harness classification method
- **WHEN** 用户选择有效的自定义 Main Harness，该 Harness 使用与默认示例不同的分类词汇
- **THEN** 合法自定义标签可以保存和查询，应用不强制追加默认的工作类型或模块名称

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
- **THEN** 该控制阶段保留当前 TaskLead 的规划上下文，等待答案后由它继续整理
- **AND** 提问本身不被当作工件整理失败；用户回答后仍由原控制阶段完成校验，未完成前保持旧目标停止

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

### Requirement: Chat file search uses the conversation workspace

文件候选 SHALL 基于当前会话的 Agent 工作目录。Main 使用项目目录。Task 使用其独立工作区，工作区尚未建立时沿用当前 TaskLead 的项目目录。候选 SHALL 返回工作区内 Git 已跟踪及未被忽略的未跟踪普通文件及其相对路径。工作区不可访问时 SHALL 报告搜索不可用，不切换到其他目录。

#### Scenario: Distinguish the Main and Task copies of a file
- **WHEN** Main 与已建立工作区的 Task 都含有同名文件，且 Task 工作区还包含一个未被忽略的新文件
- **THEN** 两个会话各自搜索其工作目录，Task 能找到该新文件，Main 不得到其他工作区的候选

#### Scenario: Keep file lookup inside the workspace
- **WHEN** 工作区中存在被忽略的未跟踪文件、指向工作区外的链接或 Git 元数据
- **THEN** 文件搜索不列出这些对象，也不通过链接返回工作区外内容

### Requirement: Chat Skill candidates use the effective role selection

Skill 候选 SHALL 仅来自该会话当前项目角色有效的 Skill 清单（来自 PiDone 全局安装）。Main 使用 Main 清单，Task 使用 TaskLead 清单。候选和提交校验 SHALL 沿用当前活动调用、初始化及续接的资源生效边界，空闲后的新调用采用当前设置。查询候选本身 MUST NOT 启动模型调用。

#### Scenario: Keep the accepted set while a reply is active
- **WHEN** 用户在 Main 仍有进行中调用或续接时保存新的角色 Skill 清单
- **THEN** 活动会话的候选和续接使用同一已接受清单，下一次空闲新调用可看到更新后的清单

### Requirement: Chat references reach the actual message recipient

系统 SHALL 在接受消息前校验已选文件和 Skill，并在与正文及已有附件相同的 Main 或 TaskLead 消息输入中交付引用。工作区文件 SHALL 作为供 Agent 按需读取的路径，显式选中的 Skill SHALL 按对应角色清单加载到该次输入。引用归属及内容 SHALL 随该消息进入现有续接或指令通道。

#### Scenario: Deliver a file and a Skill during ongoing work
- **WHEN** 已在进行中的 Main 或 TaskLead 收到一条带正文、文件标签、Skill 标签和有效附件的消息
- **THEN** 接收该消息的 Agent 通过已有续接或指令通道得到全部内容，可以读取正确工作区的文件，并在该次输入得到该 Skill 的主说明
- **AND** 引用随该条消息接受，其他会话不接收这些材料

#### Scenario: Reject an invalid or stale selected reference
- **WHEN** 已选文件删除、所选工作区已改变、文件路径越界，或 Skill 不再属于实际接收输入的角色清单
- **THEN** 服务端在记录消息前明确拒绝，返回可定位的引用和原因，既有会话及任务继续按原规则运行

#### Scenario: Keep references on apparent goal confirmation
- **WHEN** Main 有待确认目标，用户使用确认用语并附带一项已选引用
- **THEN** 该内容作为一条新的完整输入发送给 Main，不通过纯文字确认快捷逻辑丢弃引用或授权执行

### Requirement: Main owns reusable visual previews in its conversation

Runtime SHALL 允许 Main 在调用者自己的会话发布带标题的预览，承载一份或多份具备稳定标识的可独立运行的原型目录或图片方案。系统 SHALL 将同一预览的后续修订绑定到首次发布的消息，保留其位置、归属和历史回答。会话历史与独立窗口 SHALL 能读取当前已保存的内容。新原型的文件 SHALL 保存在磁盘，Card 仅持轻量引用；原有说明图和既有单文件预览仍可读取。读取和修订必须校验预览归属；参数无效时不得部分发布或覆盖上一份有效内容。

#### Scenario: Publish and revisit discussion material
- **WHEN** Main 在会话 A 发布说明图或两个可比较的原型，用户刷新或正常重启后重新打开 A
- **THEN** 原消息仍可定位同一预览并读取内容，其他会话的消息中没有这张卡片
- **AND** 发布不要求存在 Task、项目修改或运行中的项目预览服务

#### Scenario: Revise one artifact while preserving other messages
- **WHEN** 同一会话有多份预览，Main 针对用户反馈更新其中一份
- **THEN** 只有指定原消息的预览内容变化，用户回答与 Main 的后续文字仍按时间记录
- **AND** 修改没有新增一份原型，也没有重写已提交的选项与补充文字

#### Scenario: Reject invalid content or ownership
- **WHEN** 发布内容不受支持、方案标识重复，或通过会话 B 尝试读取或更新属于 A 的预览
- **THEN** Runtime 拒绝相应操作；读取不返回越权内容，失败的发布或更新不改变有效记录

#### Scenario: Keep a reviewable directory independent of the workbench

- **WHEN** Main 发布一个可交互的草稿并在同一轮继续调整样式
- **THEN** 同一草稿目录内的 index.html 可通过相对路径加载 style.css、必要的 app.js 和 assets/，独立打开可试用；讨论不创建 Task
- **AND** 首次进入正式评审或被目标卡引用的版本保留可复核内容；其后的修改，或用户明确要求大方向重构、留版对比时，使用同一 slug 的下一整数版本

### Requirement: Preview decisions use the existing question and answer lifecycle

与预览关联的方案问题 SHALL 绑定同一 Main 会话中的具体预览及其可选方案，沿用现有问题有效性、显式提交、去重与回答路由。浏览预览和试用其内部操作不得形成答案。已失效的关联问题 MUST NOT 接受针对旧选项的提交，普通方案意见 MUST NOT 触发 Task 执行授权。

#### Scenario: Accept one answer and continue the same Main conversation
- **WHEN** 用户向有效的方案问题提交一个选项与补充意见，或仅提交文字
- **THEN** 原会话收到一条与该问题关联的可读回答，Main 可以据此定位对应预览并继续讨论
- **AND** 重复提交不会再记录一条答案，即使文字含执行确认短语也不会据此启动任务

#### Scenario: An old question no longer describes the offered choices
- **WHEN** 未回答的问题关联的方案集合发生实质变化，或同会话已发布新的待回答问题
- **THEN** 原问题保留为历史，对其提交过期答案会被拒绝

### Requirement: Main uses all thinking levels on PiDone-managed compatible connections

PiDone 托管的 OpenAI 和 Anthropic 兼容连接 SHALL 向 Main 的现有菜单、TaskLead 的 Agent 设置及各自的保存接口提供按序排列的 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`，不受目录思考档位声明限制。两个角色 SHALL 各自沿用共享设置的持久化及空闲调用生效规则。既有 Pi 连接按模型能力提供档位；Worker 的档位行为不变。

#### Scenario: Select and persist each level
- **WHEN** 用户通过任一类托管连接在 Main 或 TaskLead 的对应入口选择档位
- **THEN** 七档均可选择并保存，刷新或重启保留各自所选档位，且只在对应角色从空闲开始的新调用采用该设置

#### Scenario: Send reasoning parameters without switching protocols
- **WHEN** Main 或 TaskLead 通过托管连接发起调用
- **THEN** OpenAI 按所用接口发送所选推理档位，不将 `xhigh` 或 `max` 降为 `high`；Anthropic 保留当前模式，在 adaptive 模式发送对应 effort，在预算模式发送受模型及上下文额度限制的思考预算，`high`、`xhigh`、`max` 在额度允许时使用不同预算
- **AND** 预算适配不代表上游采用原生 effort

#### Scenario: Upstream rejects the selected level
- **WHEN** 上游拒绝该思考请求
- **THEN** 所属调用按现有流程报告失败，不自动换档重发、换协议或换模型，凭据处理和既有 503 处理边界不变

### Requirement: Prototype inputs are optional for every task

Task 的创建、目标更新、执行和交付 SHALL 允许省略原型。系统 MUST NOT 根据会话中存在原型而自动挂载、生成原型目录、请求预览资源、向执行上下文注入原型材料或要求补充原型检查。

#### Scenario: Complete an ordinary task after discussing an unrelated prototype

- **WHEN** 用户在试过两个原型的会话中要求修正无关的日志排序，确认的目标没有引用原型
- **THEN** Task 可以按原流程一直到交付，无额外确认、原型文件或原型验收步骤
- **AND** TaskLead 和 Worker 收到的任务材料中没有这两个原型

### Requirement: Confirmed prototype inputs resolve to task files

用户确认引用原型的新目标时，Runtime SHALL 将指定的方案目录交给该 Task，并在允许执行前使文件和引用同时可用。开工 SHALL 只消费目标卡列出的附件；已列附件缺失或不可读取时，保留目标卡并指明文件名、提示重新附上。此交接不要求恢复聊天中的历史评审版本。归属 Task 的路径 SHALL 为项目数据目录下的 `tasks/<task-id>/attachments/<slug>-v<N>/`。系统内部共享目录引用；默认共享上下文只含定位信息和简短说明，角色可按需读取实际文件。

#### Scenario: Confirm the chosen alternative once

- **WHEN** 默认方案为 avatar，用户指定第 3 版 log，确认列出 log 的目标
- **THEN** 新 Task 的附件索引和原会话中 log 的引用都能打开选定目录；未选方案仍可在讨论中试用
- **AND** 新加入的 Worker 只凭任务共享信息即可定位并读取 log 的样式或交互文件；恢复会话后仍指向该目录。公开的原型读取事件保留动作、路径与结果状态，省略文件正文

#### Scenario: Rejected or failed handoff preserves the previous owner

- **WHEN** 用户拒绝含原型的目标，或确认时发生引用失效、归属校验、文件挂载或保存失败
- **THEN** 原型不作为该目标的有效输入，系统不以缺少指定材料的目标启动团队；仍存在的草稿保持可读，已有 Task 保留之前生效的目标与材料
- **AND** 工作区准备或目标更新期间附件失效时，原卡在仍为该会话最新目标且任务版本匹配时可重新确认；已提出的后续目标优先。
- **AND** 同一有效确认重复提交或失败后重试，至多产生一份正式目录和一条该目标的材料引用

#### Scenario: Only an approved goal update adopts a new version

- **WHEN** 当前 Task 已采用 v3，而 Main 为下一次评审制作 v4
- **THEN** v3 仍能从原目标读取；预览 v4 本身不改变当前执行依据
- **AND** 经现有目标变更确认并成功生效后，后续执行获得 v4；变更失败时沿用 v3

### Requirement: Upstream HTTP 503 retries preserve active execution

Main、TaskLead 与 Worker 对既有 OpenAI Completions、OpenAI Responses 和 Anthropic Messages 模型请求 SHALL 仅在确认 HTTP 503 后持续等待并串行重试失败请求，使用有上限的退避并遵守有效 Retry-After。不得重放已完成的工具、更换模型连接或会话。此行为不适用于工具请求、PiDone API 或测试连接。

#### Scenario: Recover after repeated upstream unavailability
- **WHEN** 模型请求连续返回 HTTP 503，超过 SDK 默认重试次数，随后成功
- **THEN** 原回复或任务保持运行并在同一执行和上下文继续，不重复写入用户消息或重跑已完成的工具

#### Scenario: Respect retry timing and error boundaries
- **WHEN** 上游 HTTP 503 附带有效 Retry-After，随后返回非 503 错误
- **THEN** 下一次请求不早于指定时间，不发生并发或叠加的 503 重试，非 503 沿用原处理；错误文本包含 503 不触发持续重试

#### Scenario: Cancel owned work
- **WHEN** 用户停止回复、暂停任务，或执行失效、服务关闭
- **THEN** 相应执行的等待和在途请求取消，不再重试、继续或写入旧执行；重启不恢复等待
- **AND** 停止回复只影响当前回复，暂停任务取消该任务相关执行

### Requirement: TaskLead thinking level is shared project configuration

系统 SHALL 为当前项目的所有 TaskLead 会话持久保存一份独立的 ThinkingLevel 偏好，刷新或正常重启后保留，未设置时默认 `high`。保存 SHALL 按 TaskLead 当前模型能力校验，失败或不支持的写入 MUST 保留此前偏好。切换模型时 SHALL 按实际模型能力采用有效档位或报告模型不可用，不覆盖保存值。偏好 MUST NOT 影响其他项目、Main 或 Worker，也不提供每 Task 覆盖。

#### Scenario: Save once and reuse across tasks and restart
- **WHEN** 未设置的现有项目打开设置，随后用户保存该模型支持的档位，切换任务、刷新或重启服务
- **THEN** 初始偏好为 `high`，之后同一项目的各 TaskLead 新调用使用同一份已保存的偏好，其他项目不变

#### Scenario: Change to a limited model and back
- **WHEN** 当前 TaskLead 模型不支持已保存档位，随后移回支持该档位的模型
- **THEN** 受限期间新调用按模型能力采用档位（非推理模型采用 `off`），设置保留原偏好并说明有效档位；模型不可用时说明不可用，不伪报正在用 `off`
- **AND** 恢复可用能力后，新调用无需再次保存即可采用原偏好

#### Scenario: Reject an invalid or failed update without affecting other roles
- **WHEN** 用户提交非法或当前模型不支持的值，或持久化失败
- **THEN** 返回真实失败并保留上次确认的偏好；Main 设置与 Worker 的逐次委派选档保持独立

### Requirement: TaskLead adopts the current thinking preference at an idle call boundary

任务执行、Task Chat 和已确认目标变更中的 TaskLead SHALL 在从空闲开始的新调用采用最新已确认偏好，并以实际模型适配后的档位作为公开执行元数据。已进行中的调用及其已排队续接 MUST 保留原档位。保存设置 MUST NOT 启停任务、触发模型调用、重建会话或修改历史。

#### Scenario: Save during a running call and send another message
- **WHEN** TaskLead 以 `high` 处理调用，期间用户保存 `max`，并向同一个忙碌 TaskLead 发送属于该调用的续接消息
- **THEN** 活动调用及该续接仍使用 `high`；该会话真正回到空闲后新开始的调用使用 `max`，不需要重建 actor 或会话

#### Scenario: Use the preference for task execution and authorized goal updates
- **WHEN** 有效档位已保存，TaskLead 分别从空闲启动任务执行、处理 Task Chat 和整理已确认目标变更
- **THEN** 三条路径各自采用启动时的有效档位；任务授权、目标校验、停止及 Worker 委派边界不变

### Requirement: One delegation can run multiple ready Workers in the same Task

TaskLead SHALL 能通过现有委派入口一次提交一组 WorkItem，收到受理回执，并通过 read_scope 得到逐项结果。Runtime MUST 在现有计划和目标版本校验通过后执行，仅调度所有前置项均已成功且写入范围可用的项。同一 Task 默认最多 3 个 Worker 同时占用执行槽位，初始化也占用槽位。任一项收尾并释放资源后 SHALL 立即调度可执行项。每个开工项使用独立会话、同一 Task 工作区及本项的 ThinkingLevel。

#### Scenario: Three independent Workers overlap
- **WHEN** 一次委派提交三个无依赖、路径互不冲突的 WorkItem，三个 Worker 均持续执行
- **THEN** 三个独立会话在首个 Worker 完成前均已开始执行，各自收到正确分工

#### Scenario: A dependent starts while an unrelated Worker is still running
- **WHEN** C 仅依赖 A，A、B 已同时运行且三个分工路径互不冲突
- **THEN** A 成功前 C 尚未启动；A 成功并释放槽位后，仍在运行的 B 不延迟 C 开工

#### Scenario: Refill a pool of three
- **WHEN** 同一 Task 有五个独立且路径互不冲突的分工，前三个都在运行
- **THEN** 后两项等待；任一项完成即可补入一个新 Worker，全程最多 3 个占位，各项只运行一次

### Requirement: Workers with conflicting or indeterminate write paths run exclusively where needed

Runtime MUST 在同一 Task 的所有委派间协调写入。两项声明同一文件、声明同一目录，或一项声明目录而另一项声明其后代路径时，构成冲突。仅拥有同一目录中不同文件的两项可以并行。无法可靠确定写入范围的项独占工作区。明确不冲突的 Ready 项 SHALL 可以越过暂时被路径阻塞的项。单项委派 SHALL 继续接受名称、分工和思考档位，未声明的写入范围按独占处理。单项文本结果通过 read_scope 查询。

#### Scenario: Conflicting writers do not stall independent paths
- **WHEN** A 拥有目录 src/form，B 要写 src/form/view.ts，C 只写 docs/usage.md
- **THEN** A 与 B 的执行区间不重叠，C 可以与其中一项同时运行
- **AND** 两项对同一文件使用等价路径声明时也互斥

#### Scenario: An assignment with unknown paths shares the Task limit
- **WHEN** 一个未声明路径的旧式单项委派与一组结构化委派进入同一 Task
- **THEN** 前者与任何其他 Worker 的执行区间不重叠，独占项结束后可执行项恢复调度

#### Scenario: A declared directory contains a write alias
- **WHEN** 开工前复检发现声明目录下有符号链接、多个硬链接指向的文件，或目录范围无法可靠核对
- **THEN** Runtime 让该分工独占工作区，范围明确且互不冲突的普通目录仍可并发

### Requirement: WorkItem outcomes preserve dependencies and Task lifecycle boundaries

Runtime MUST 在同一 Task 和目标版本内防止重复执行同一已受理 WorkItem ID，记录实际执行结果、错误或受阻原因。无效的依赖图 MUST 给出具体错误。失败项的传递下游 MUST 保持未启动，其他可执行项继续。暂停、目标更新和服务停止 SHALL 停止旧委派并清理在途执行。Worker 结果交给 TaskLead 复核，Task 完成仍须通过既有正式验证、整合与交付检查。

#### Scenario: Reject an invalid graph before starting work
- **WHEN** 一次提交含重复 ID、指向不存在项的依赖、自依赖或依赖环
- **THEN** Runtime 在启动这组 Worker 前报告相关 ID 和原因，TaskLead 可以修正后再提交

#### Scenario: A failed prerequisite does not stop an independent branch
- **WHEN** A 失败，C 依赖 A，D 依赖 C，还有其他独立项正在运行或等待槽位
- **THEN** A 的错误被保存，C、D 返回受阻原因且从未开工；独立项继续运行并可以使用释放的槽位
- **AND** 各项结算后，TaskLead 能分别查到实际成功、失败及未启动项

#### Scenario: A normal Worker reply can report unfinished work
- **WHEN** Worker 会话正常结束，但最终报告失败或受阻，或者缺少有效的结构化状态和摘要
- **THEN** Runtime 保存该状态或结果无效的原因，释放槽位并阻止其下游开工
- **AND** 只有会话成功收尾且 Worker 提交合法的完成报告，才解锁该 WorkItem 的下游

#### Scenario: Repeated submission cannot start a second execution
- **WHEN** TaskLead 在同一目标版本再次提交已经受理过的 WorkItem ID，包括原执行刚完成的情况
- **THEN** Runtime 明确指出对应项已被受理或处理，不启动第二个 Worker

#### Scenario: Stop during a rolling dispatch
- **WHEN** 仍有项排队、初始化或执行时，Task 暂停、被停止以更新目标或服务关闭
- **THEN** 旧委派停止开工，中止在途执行且完成清理；等待项不会在停止后或新目标版本内自行启动

#### Scenario: A TaskLead reads saved outcomes after stopping
- **WHEN** 在途分工被中止，TaskLead 在续接时读取当前目标的共享信息
- **THEN** TaskLead 能按 WorkItem ID 查到该 Task 当前目标版本的最新持久状态、可用执行 ID 及失败或受阻原因
- **AND** 已失去活跃调度且未结算的项显示 interrupted，保留待核对的事实

#### Scenario: The last Worker completes
- **WHEN** 全部 WorkItem 返回成功但尚缺少当前整合版本的正式验收证据
- **THEN** TaskLead 获得逐项结果，Task 保持未交付并继续原有验证与交付流程

### Requirement: Main reads ready user follow-ups together

在同一 Main 会话中，系统 SHALL 独立接受并保存每条普通用户消息。Main 处理当前调用期间，每到可取入用户补充的边界，SHALL 将届时已就绪的全部补充按接受顺序各投递一次，作为同一次后续模型请求的独立输入。消息的图片、文件和 Skill 引用 MUST 保留原消息归属。运行操作沿用当前调用的模型和资源设置，以及用户的停止语义。

#### Scenario: Two additions arrive during work on A

- **WHEN** Main 正为 A 使用工具，用户连续发送 B 和 C，两条都在工具结束后的输入边界前就绪
- **THEN** 紧接的模型请求携带 A 的对话上下文，并依次包含 B、C 各一次，Main 可基于三条要求给出一份综合答复
- **AND** 若 B 含图片、C 含文件引用，两份材料分别随 B 和 C 进入该请求

#### Scenario: An addition misses the current boundary

- **WHEN** Main 已取入 B 并开始生成，之后才收到 C
- **THEN** 本次生成使用截至 B 的输入，C 在下一次可取入时进入后续请求，已经产生的输出和进行中的工具调用继续其既有生命周期

#### Scenario: Identical text represents two accepted inputs

- **WHEN** 同一会话在一次取输入前接受两条正文相同的补充
- **THEN** 模型请求含两个按接受顺序排列的输入，两条历史消息各自保留其身份和附件

#### Scenario: The active request finishes during input preparation

- **WHEN** B 已接受，准备其输入期间 A 自然结束，会话已经空闲
- **THEN** B 就绪后启动一次新的生成并关联 B，无需用户另发消息

#### Scenario: A user stops and then sends a new message

- **WHEN** 停止 A 时普通补充 B、C 已接受且尚未取入，随后用户在同一次服务运行期间向该 Main 会话发送 D
- **THEN** 停止后 B、C 保留在历史中并暂缓投递，直至主动发送普通输入 D；同一次请求按 B、C、D 的接受顺序各取入一次，回复关联 D

#### Scenario: Structured decisions and runtime notifications retain their delivery rules

- **WHEN** 在 Main 普通聊天补充之外，系统收到结构化问题的回答、目标确认或后台任务通知
- **THEN** 回答按原问题投递，确认沿用目标校验与授权流程，后台通知按原调度投递；这些输入均不会被当作普通聊天补充再次发送

### Requirement: Each Main chat reply identifies the input it used

系统 SHALL 为响应普通 Main Chat 输入的每段公开助手文本提供稳定的消息身份，并关联到生成该段时实际取入的最后一条同会话普通用户消息。实时文本、完成后的消息与重新读取的历史 SHALL 表达相同归属。系统 MUST 区分已接受与已取入的消息。

#### Scenario: The preceding reply finishes after two newer messages were accepted

- **WHEN** 仅取入 A 的模型请求在 B、C 已保存后才输出首段文字或结束，下一次请求才取入 B 和 C
- **THEN** 前一段回复从首次输出到保存都关联 A，后一段回复关联 C，两段各有自己的身份
- **AND** 同一执行中后续工具调用产生的公开助手文本，在未取入新普通输入且仍处理同一用户请求时沿用该归属

### Requirement: Task change reading is bound to its registered source

任务 Change 只读查询 MUST 以当前项目内该 Task 记录的工作区与实际 Change 根为来源。已归档时 SHALL 使用该 Task 的实际归档位置。客户端只传归属标识和 Change 相对路径，不选择任意磁盘根。系统 MUST 限制在该根内的允许内容，拒绝越界、符号链接、非普通文件及受保护内容，保留本机访问限制。预览 MUST NOT 修改文件、执行任务或回退到其他来源。

#### Scenario: Read during execution and after archival
- **WHEN** 用户查看正在执行的 Task，随后从同一 Task 查看已交付的 Change
- **THEN** 系统分别读取已登记的工作区 Change 和实际归档 Change，包含各来源中可用的隐藏、嵌套及附加文件，不读取同名的其他 Task 或提案快照

#### Scenario: Do not cross ownership or protected file boundaries
- **WHEN** Task 或其 Change 不可用，或读取请求不属于该项目、越过 Change 根或涉及被保护内容
- **THEN** 返回不可用或拒绝结果，不公开受保护的路径或正文，不尝试其他根

### Requirement: Task execution time follows the authoritative running state

系统 SHALL 按同一 Task 记录处于 `running` 的累计时长。从后台开始准备、进入 `running` 时计起，离开 `running` 时停止；创建确认、排队及暂停不计。再次进入 `running` SHALL 接续累计而非重置。计时 MUST NOT 改变任务状态、调度、交付判定或执行额度。

#### Scenario: Background preparation starts before implementation
- **WHEN** 正式 Task 进入 `running` 并开始后台准备，而第一个 Worker 尚未开工
- **THEN** 时长已开始累计，不因界面仍把它列在「待开始」而延后
- **AND** 创建确认过程及此前的排队不计入

#### Scenario: A running task waits or uses multiple Workers
- **WHEN** Task 保持 `running`，其中包含等待答复或多个 Worker 并行的时段
- **THEN** 该时段按 Task 自身经过时间只计一次，不因等待暂停或因并行叠加

#### Scenario: Pause and resume preserve the previous total
- **WHEN** 正在执行的 Task 进入「正在暂停」，之后完成暂停、收到继续执行授权并重新排队
- **THEN** 从进入「正在暂停」起停表，停止清理、暂停及恢复排队的时间不计
- **AND** 只有重新进入 `running` 时才接着累加，即使该次执行采用了更新后的目标

#### Scenario: Failure and completion settle the active interval
- **WHEN** Task 从 `running` 转入失败或正式完成
- **THEN** 保留截至该状态转换的累计值，之后保持不变，除非既有流程明确授权该 Task 再次执行

### Requirement: Task execution time preserves only known running intervals

服务端 SHALL 持久保存 Task 计时。刷新、重连或服务重启 MUST NOT 重置或重复计入已记录时段。正常关闭 SHALL 结算到停止本次执行的边界；异常退出只保留最近已确认的执行时长，停机及重启后的暂停不计。旧任务无记录时 MUST NOT 用通用时间戳、日志或其他代理指标推算旧时长。

#### Scenario: Normal shutdown settles and preserves recorded time
- **WHEN** 服务正常关闭并停止仍在 `running` 的 Task，之后重新启动
- **THEN** 累计值截至停服时的执行停止边界，已结算的部分只保存一次
- **AND** 既有中断恢复规则仍适用，不自动恢复 Task，不计停机期间

#### Scenario: Interrupted execution recovers the most recent confirmed record
- **WHEN** Task 正在 `running` 而服务异常退出，之后打开同一数据目录
- **THEN** 只保留上次已确认并保存的累计值，未确认的运行尾段不按重启时间补算
- **AND** 明确恢复后仅从新一段 `running` 起继续累计

#### Scenario: Existing records lack timing evidence
- **WHEN** 旧 Task 没有计时记录，或新 Task 尚未进入过 `running`
- **THEN** 提供足够的事实区分「未记录」和「尚未开始」，不把任一种当作实际记录的零时长
- **AND** 旧 Task 后续执行时只累计新记录的时段

### Requirement: Structured WorkItem reports accept the observed presentation wrappers

未尝试使用结果提交工具时，系统 SHALL 对结构化 WorkItem 的最终回复接受裸 JSON，或带一行受支持前缀、单个完整 JSON Markdown 围栏、或两者组合的同一 JSON 对象。受支持前缀为 `JSON final report:` 和 `Done. Final structured result.`。去除包装后的整个正文 MUST 满足既有状态和摘要契约。已尝试工具提交时仅采用合法受理结果，没有合法结果则报告失败，MUST NOT 从伴随正文中提取成功。执行成功收尾且报告状态为 `completed` 时，调度器才能按已满足的依赖和可用写入范围启动后继。

#### Scenario: Settle a wrapped result and release an eligible dependent

- **WHEN** 上游会话成功收尾，最终报告使用一种受支持的包装，正文仅含合法的 `status: completed` 和非空 `summary`
- **THEN** 上游按原 ID 和目标版本结算为 `completed`，保留摘要，其他前置及写入条件已满足的后继自动开工一次

#### Scenario: Preserve the actual outcome

- **WHEN** 合法正文报告 `failed` 或 `blocked`，或回复为空、存在多个对象、含未识别的附文或额外字段
- **THEN** 合法的失败或受阻状态及原因可查询，格式无效时可查询无效原因，两者均释放执行占用并阻止依赖项开工
- **AND** 模型执行出错或分工已撤销时，已产生的报告片段不能覆盖实际终态

#### Scenario: Compatibility and single source of truth
- **WHEN** 旧 Harness 只按已有规则返回单份合法 JSON，另一个 Worker 使用工具提交并附带说明
- **THEN** 前者按旧规则结算，后者仅采用受理报告，伴随正文不覆盖状态和摘要
- **AND** 只有无效提交且未修正时，即使后续正文看似成功也不解锁依赖，原有非结构化单项分工继续返回文本

### Requirement: Observable Worker writes can trigger a dependent-work review

对当前目标中有直接后继仍在等待其完成的运行中 WorkItem，若写入范围可确认，Runtime SHALL 就该 Worker 首次在声明范围内、首次在声明范围外的成功 `edit` 或 `write`，分别向原 TaskLead 提供一次复核机会。复核事实 SHALL 包含来源分工、路径、与声明范围的关系及等待的后继。复核资格由写入事件产生，与经过时长无关。写入本身仅作为复核事实。

#### Scenario: Review the first eligible write of each kind

- **WHEN** 两项等待 A 完成，A 先后成功编辑数个声明范围内的文件，之后又成功写入声明范围外的文件
- **THEN** 按 Task、目标版本、A 的 ID 及范围类别各产生至多一次复核请求。Lead 可处理时得到对应事实，A 可继续执行，依赖继续按真实完成报告解锁

#### Scenario: Filter activity with no attributable review fact

- **WHEN** 工具调用失败、只有读取或 shell 活动、归属或范围无法确认，或该分工已没有正在等待的后继
- **THEN** 这些活动不触发写入复核。其他 Worker 同时修改共享工作区也不会给该分工产生复核事件

#### Scenario: Deliver a current review once at a safe turn boundary

- **WHEN** 写入发生在等待建立之前，或发生时原 TaskLead 正忙、等待用户回答或等待 Main 决定
- **THEN** 合并仍有效的待复核事实，在原会话可以继续且相应等待已解除时消费一次，同一 Task 同时至多有一轮后台 Lead 执行
- **AND** 若消费前已撤销或结算该分工、后继已退出等待、Task 已暂停删除或目标版本已变化，则舍弃失效的写入复核。正常结算或用户回答仍可按自身条件续跑

### Requirement: Background generation distinguishes a stalled stream from long work

系统 SHALL 在后台 TaskLead 及受委派 Worker 的单次模型响应流中，识别已开始却连续 90 秒没有有效生成进展的停滞，以及达到明确重复判据的公开正文或工具参数。仅连接保活、空片段和无内容的状态通知不算进展。可观察到的推理增量、正文或参数实质增长均算进展。MUST NOT 因任务总时长、轮数、正常命令耗时、Token 总数或缺少公开正文单独停止操作。

#### Scenario: A partial tool call never finishes
- **WHEN** 工具参数已经开始返回，随后只有连接保活和空片段，连续 90 秒没有有效进展
- **THEN** 系统将本次响应标为流停滞并请求结束该尝试，残缺参数不进入工具执行
- **AND** 同任务其他执行与其他任务的响应继续独立推进

#### Scenario: A reasoning stream or large edit keeps moving
- **WHEN** 生成持续超过两分钟，每隔 30 秒仍有新的推理增量或有效的参数片段
- **THEN** 系统继续接收响应，合法结束后按原规则处理，公开日志不出现私有推理

#### Scenario: A response repeats without new material
- **WHEN** 同一回复的同一正文或参数块在连续至少 32 KiB 的窗口中逐字节重复同一长度不超过 8 KiB 的非空片段至少四轮，且没有新增差异内容
- **THEN** 系统按重复生成终止该次尝试，保留已发布的真实进展及终止原因，不执行该次工具调用
- **AND** 多条回复间相似的片段、含不同数据的模板和工具执行输出不合并计为重复

#### Scenario: Waiting happens outside generation
- **WHEN** 正在等待响应头、按确认的 HTTP 503 退避、等待用户、执行长命令或进行独立上下文压缩
- **THEN** 这些时段不占用当前响应的停滞窗口，原有等待和取消规则继续生效
- **AND** Main、前台对话、目标更新控制与设置连接测试保持原有行为

### Requirement: Stream failures recover within the original execution

系统 SHALL 在异常尝试已结束且无未确认工具副作用时，按原会话的有限模型错误恢复策略串行处理流停滞和可重试断连。明确重复生成、重试耗尽或不能确认安全恢复时 MUST 如实报告失败，不得把局部文本当作成功、无限追加尝试、切换连接或自动降低思考档位。仅确认的 HTTP 503 继续适用既有持续重试规则。

#### Scenario: A stream stalls after a completed edit
- **WHEN** 上一轮已完成一次编辑，下一次响应在生成参数时停滞，有限重试成功
- **THEN** 原会话继续使用已完成编辑的结果，用户输入及已完成编辑均只出现一次，只有成功响应中的完整新调用可执行
- **AND** 原尝试与恢复尝试能分别核对，不新增一次任务或分工

#### Scenario: No safe continuation exists
- **WHEN** 重复输出达到判据、恢复次数用尽或旧尝试尚不能确认已停止
- **THEN** 系统不再启动重叠生成，沿用受影响执行的失败和清理流程，停止确认前保留写入占用
- **AND** Worker 失败不解锁依赖，TaskLead 失败不产生交付成功记录

#### Scenario: User cancellation takes precedence over recovery
- **WHEN** 停滞检测或重试等待与撤销、暂停、删除、目标失效或服务关闭相遇
- **THEN** 用户及生命周期取消优先，停止该执行的计时和恢复，旧响应不得再派发工具或发布成功结果
- **AND** 重新启动服务不会重放旧尝试

### Requirement: Only the assigned Worker can submit a structured result

系统 SHALL 为每个结构化 WorkItem 提供仅当前 Worker 能调用的 `submit_work_item_result`，按实际 Task、目标版本、分工和本次执行绑定报告。仅接受字段 `status` 和 `summary`，状态限 `completed`、`failed`、`blocked`，摘要去除首尾空白后必须非空。该提交必须是本轮唯一工具调用。无效提交 MUST 说明错误且不接受候选结果，调用者可以在同一会话修正。

#### Scenario: Correct an invalid report
- **WHEN** Worker 使用额外字段、空摘要或错误状态提交
- **THEN** 工具说明具体的无效字段或缺项，不产生成功结果，后继继续等待
- **AND** 同一 Worker 再独立提交合法报告后获得受理回执，无需重新委派或重复此前的工程操作

#### Scenario: A worker cannot select another job
- **WHEN** Worker 指定其他工作项、已失效目标或试图在撤销后提交
- **THEN** 报告被拒绝，不修改任何其他执行或历史终态
- **AND** Main、TaskLead 和未使用结构化 WorkItem 的单项 Worker 不获得此工具

#### Scenario: Submission and editing appear in one response
- **WHEN** 同一回复中包含两次结果提交，或提交和其他工具调用同时出现
- **THEN** 本轮的报告均不予受理，反馈要求单独提交，普通工具继续遵循既有权限、执行与停止规则
- **AND** 没有一项结果可提前解锁后继

### Requirement: Accepted reports settle once after execution stops

受理报告 SHALL 正常结束本项模型工作，不要求生成第二份文本。仅在该执行成功收尾、目标仍有效且已停止写入后，系统才能按受理报告结算一次并发布对应状态和摘要。实际失败、中断、撤销和失效 MUST 优先于受理回执。仅最终结算为 completed 的分工才满足该项依赖，完整 Task 仍须正式交付验证。

#### Scenario: A dependent waits for cleanup
- **WHEN** Worker 提交 completed 后清理仍在进行，其他前置已经就绪
- **THEN** 期间保持占用且后继不启动，不再要求模型写总结
- **AND** 收尾成功后公开结果与分工摘要一致，符合其余依赖和写入条件的后继只启动一次，重复回调不重复记录或唤醒

#### Scenario: A valid unfinished report stays unfinished
- **WHEN** Worker 正常结束并提交 failed 或 blocked
- **THEN** TaskLead 可读到实际状态与原因，传递依赖被阻塞，独立的就绪工作继续

#### Scenario: Cancellation or failure wins
- **WHEN** 报告已获受理但正式结算前出现模型错误、执行撤销、暂停、目标替换、删除或进程中断
- **THEN** 不发布该报告为已完成结果，按实际状态报告失败、取消或中断，迟到回执和重启不恢复成功
- **AND** 已写下的修改保留给 TaskLead 核对，旧结果不触发新目标的后继

### Requirement: Default team inputs carry current facts and evidence references

默认 TaskLead 的任务启动及后台续接、默认 Worker 的分工输入 SHALL 包含执行所需的任务身份、当前目标版本、验收约束、工作区与材料引用、适用的控制和阻塞事实，并以带归属的索引提供既有结果与检查。MUST NOT 在每次输入中自动展开无关历史结果和检查输出。保留明确选定的 Skill 正文、分工内容、必要前置结果和可用的实际 TODO。

#### Scenario: Start and resume a task with evidence
- **WHEN** 默认 TaskLead 开始一个有真实计划的任务，随后在 Worker 写入复核、分工结算或中断恢复后续接
- **THEN** 首次任务输入保留实际计划与 TODO，续接可识别当前目标、已变分工、待复核写入和相关版本的证据状态
- **AND** 来源不确定时明确提示需要重新核对，不把未知版本或已过期的结果显示为当前通过

#### Scenario: Keep a Worker assignment self-contained
- **WHEN** Worker 依赖一项合法结果，另有独立分工产生了很长的输出
- **THEN** 输入提供本次分工、实际依赖结果、写入范围、交回约定及指定的材料，其他结果只给出可定位的索引
- **AND** 不复制其他成员私有对话、不删除显式委派的 Skill 正文、不改变模型和工具能力

### Requirement: Scoped evidence reads preserve existing consumers

TaskLead 和 Worker SHALL 能按本角色原有可见范围取得紧凑概览，并按本 Task 的结果或检查身份读取公开详情。结果应清楚区分当前、过期、未知、截断与不可用。查询 MUST 校验项目、Task、角色及目标归属，不改变任务、验证或分工状态。无参数 `read_scope` 及现有自定义角色包的原始输入契约 SHALL 继续可用。

#### Scenario: Open the exact failed check
- **WHEN** TaskLead 从索引选择一次失败检查，其后相同名称检查已在其他版本通过
- **THEN** 定向读取返回原检查的身份、目标版本、实际代码版本、结果和可公开输出，按实标明历史边界
- **AND** 选读一条不自动展开其他结果和日志，原有 TaskLead 读取仍能取得实际 TODO、分工状态与 Worker Skill 候选

#### Scenario: Reject foreign or unavailable evidence
- **WHEN** 调用方选取其他任务、项目或本角色不可用的资料，或索引对应记录已失效
- **THEN** 返回不可取得的明确结果，不暴露其他任务内容，不自动改读同名记录，不触发工程操作

#### Scenario: Keep legacy and mixed configurations usable
- **WHEN** 自定义 TaskLead 向默认 Worker 分派工作，或默认 TaskLead 使用自定义 Worker
- **THEN** 各角色按各自实际选定的包接收输入，自定义包仍收到既有字段和内容，空闲切换保持原有生效边界
- **AND** 两种角色的无参数读取都保持原角色的既有返回语义，包括已有的可见范围和截断边界
