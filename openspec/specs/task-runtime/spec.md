# task-runtime Specification

## Purpose

让用户通过 Main 确认目标后，将一个交付任务交由系统持续执行。明确 Main 与 Task 两个协作域、Task 和 Scope 的身份、角色分工、共享结果、暂停及变更的边界，使运行状态独立于浏览器连接和某一次模型对话。

## Requirements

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

### Requirement: Main applies in-flight goal changes

执行中 Task 的目标变更 MUST 由 Main 明确，并基于最新目标版本提交。系统 SHALL 先暂停 Scope，再一致更新受影响的需求与计划工件，由 TaskLead 重读后恢复同一 Task；Worker MUST NOT 自行改变交付目标。并行讨论的兼容变更由 Main 合并，实质冲突由 Main 向用户确认。

#### Scenario: An accepted change preserves task identity
- **WHEN** Main 明确新的目标，Task 已确认停止，且相关工件更新成功
- **THEN** 系统推进目标版本，TaskLead 按新要求重新安排工作，并保留原 Task、Scope 和工作区

#### Scenario: A stale change cannot overwrite another confirmed change
- **WHEN** 一个 Main 会话基于旧目标版本提交修改，而另一会话已使目标版本推进
- **THEN** 系统拒绝覆盖并返回当前版本，交由 Main 重新判断合并或征询用户

#### Scenario: Artifact updates do not finish
- **WHEN** 暂停后的工件更新失败或尚未完成
- **THEN** Task 保持暂停，不按混合的新旧要求恢复执行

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

Main SHALL 能为候选目标选择相关的已发送附件引用，并在确认摘要中显示材料名称。用户确认后，该 Task SHALL 保留这些引用，其 TaskLead 和 Workers SHALL 能通过任务共享信息按需读取材料，而无需复制 Main 的完整对话。Server MUST 验证引用来自当前 Main 已发送材料，或来自目标 Task / 关联 Task 已有的材料。后续确认的目标变更 SHALL 保留未被明确替换的已有材料，并按既有暂停及更新边界加入或替换引用。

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

系统 SHALL 为所有 Main 会话保留一份当前 ThinkingLevel 配置，修改后持久化，并在刷新或 Server 重启后继续使用。配置 SHALL 根据当前 Main 模型的有效档位进行校验，且仅影响 Main。每个 Main 后续从空闲状态新启动的调用 SHALL 读取最新配置；进行中调用及其已排队续接 SHALL 完成或停止后才采用更新值，不能热切换并宣称当前调用已生效。保存失败或不支持的设置 MUST 明确拒绝，并保留此前有效配置。旧配置未指定该值时 SHALL 延续原有 low 默认意图；当前模型不支持时 MUST 如实呈现实际有效档位或不可调整状态。

#### Scenario: Save once and use across Main conversations and restart
- **WHEN** 用户保存一个当前模型支持的档位，在另一个 Main 启动新调用，随后正常重启 Server 再次调用
- **THEN** 后续新调用均采用同一份已保存配置，无需逐会话设置
- **AND** 保存配置本身不产生模型请求或新 Task

#### Scenario: Update the preference during a response
- **WHEN** Main A 正在执行，用户修改共享档位，并在空闲的 Main B 发起新调用
- **THEN** A 当前调用及其已排队续接保持原档位，B 新调用采用更新值
- **AND** A 完成或停止后下一次新启动的调用采用当时最新值

#### Scenario: Reject an invalid choice without changing other roles
- **WHEN** 用户提交当前 Main 模型不支持的档位，或配置持久化失败
- **THEN** 系统报告失败，原配置继续有效
- **AND** TaskLead 与 Worker 的思考设置不因 Main 配置操作而改变

### Requirement: Reasoning-capable model configuration reaches the selected protocol

用户已确认支持 Thinking 的接入模型 SHALL 正确声明思考能力，使 Main 可选择有效档位。系统 MUST 通过所选协议实际传递档位对应的思考参数；Anthropic Messages、OpenAI Chat Completions 和 OpenAI Responses SHALL 复用已有 SDK 的协议映射。验收 MUST 包含实际请求参数与成功响应，不能仅依赖控件出现或替换 SDK 调用的测试。

#### Scenario: Use thinking with the configured example model
- **WHEN** 用户启动使用已确认支持 Thinking 的示例模型的工作台
- **THEN** Main 设置返回有效的可选档位，已保存的低或高思考档位不会因启动器错误声明而变成 off

#### Scenario: Switch levels across supported protocols
- **WHEN** Main 通过 Anthropic Messages、OpenAI Chat Completions 或 Responses，从空闲状态依次以不同有效档位启动调用
- **THEN** 实际请求包含各协议对应的 Thinking 参数，参数随档位变化，成功响应仍返回所属会话
- **AND** 凭据和私有推理不进入公开验证输出

### Requirement: Worker assignments select their own thinking level

TaskLead SHALL 在每次委派 Worker 时，根据该次任务的复杂度和判断需求自动选择并明确提供一个 ThinkingLevel，无需用户逐次配置或批准。同一 Task 内不同 Worker 的档位 SHALL 可以独立选择。委派接受的档位 SHALL 为 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`；缺失或非法的档位 MUST 在创建该次 Worker 前被拒绝。每次委派 SHALL 完成一次选档。

#### Scenario: Different assignments within one task use different levels
- **WHEN** TaskLead 为同一 Task 中的局部文字修改选择 `low`，为复杂故障分析选择 `high`，且所选模型支持相应档位
- **THEN** 两次 Worker 委派分别携带各自的档位并用于相应执行，不被统一替换为固定 `low`
- **AND** 用户无需另行设置或确认这两次选档

#### Scenario: Reusing a worker profile does not reuse another assignment's level
- **WHEN** 两次委派使用同一 Worker profile 和模型，但 TaskLead 为其选择不同档位
- **THEN** 两次委派分别把本次任务选定的档位交给相应执行，并按各自模型能力采用可用值，不修改该 profile 或其他执行的档位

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

Agent SHALL 在 Task 暂停、失败或完成后的用户新请求中保留完整基础能力；会话恢复或进程重启后的重建 SHALL 遵循同一规则。系统 MUST NOT 因 Task 状态自动隐藏命令或编辑工具，或把后续对话降级为仅查询与转交。停止当前调用与下一次调用的工具能力 SHALL 分别处理。

#### Scenario: A completed task receives a new ordinary request
- **WHEN** 用户在已完成 Task 的对话中明确请求执行文件修改和验证命令
- **THEN** 对应 TaskLead 使用完整能力处理，保留 Task 的已完成历史，不因新对话自动重新开启原交付

#### Scenario: Restore a conversation after restarting the server
- **WHEN** Server 重启后用户重新向 Main 或一个已有 Task 会话发送明确的普通操作请求
- **THEN** 重建后的 Agent 能实际读写文件和执行命令，不继承旧实现的只读降级
