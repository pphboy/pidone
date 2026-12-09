# Spec Delta

## MODIFIED Requirements

### Requirement: Three fixed roles share current resource configuration

系统 SHALL 维护 Main、TaskLead、Worker 三套角色配置，所有 Worker 使用同一 Worker 配置。模型 SHALL 按既有用户级默认模型及角色覆盖解析，尚未启用全局模型设置时保留受支持的既有解析。主 Harness 和补充 packages 的配置归属 SHALL 保留；在当前项目所选的 PiDone 全局 Skills 及补充 AGENTS.md SHALL 按对应角色加载，未选中的 Skills 不通过旧 skillPaths、用户／项目扫描或包来源混入。旧配置文本 SHALL 保留，旧非空内联 prompt 仍须明确迁移，不自动改写用户内容。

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

## ADDED Requirements

### Requirement: TaskLead can select Worker Skills for one delegation

TaskLead 的 `read_scope` SHALL 返回当前项目 Worker 已启用且有效的 Skill 清单，每项仅含稳定 ID、原生名称和描述。`delegate_worker` SHALL 接受可选的 `skillIds` 字符串数组，省略或空数组表示本次没有指定。系统 SHALL 在创建 Worker 前，按接受本次调用时的 Worker 资源清单校验所有指定 ID，并确认其主说明可读取。任何一项无效、已取消、已删除或不可读时，工具 SHALL 向 TaskLead 返回标识该项和原因的错误，并拒绝整次委派。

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
