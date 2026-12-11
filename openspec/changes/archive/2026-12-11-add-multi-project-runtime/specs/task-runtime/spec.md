# Spec Delta

## MODIFIED Requirements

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
