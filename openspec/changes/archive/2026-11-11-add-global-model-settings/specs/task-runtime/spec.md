# Spec Delta

## MODIFIED Requirements

### Requirement: Current role configuration remains simple

系统 SHALL 为角色保留当前有效模型、主 Harness package、补充 packages、skill 路径及适用的 Thinking 配置。模型 SHALL 按用户级默认模型和三个角色的可选覆盖解析；尚未启用全局模型配置时保留受支持的既有解析，启用后全局选择优先于旧角色及自定义 Worker profile 的模型字段，所有 Worker 共用 Worker 的模型选择。Harness、补充资源及 Thinking 配置 SHALL 继续遵循原有归属，Worker 的实际 Thinking 档位仍由 TaskLead 按当次委派选择并按模型能力采用。主 Harness 采用已有 Pi package 来源能力，角色内联行为 prompt SHALL 迁入 package；旧非空内联内容必须明确提示迁移并保留原内容。新建、重新装载以及从空闲开始的新模型调用 SHALL 使用各自适用的当前配置，不为每个 Task 建立配置快照或安装隔离，进行中调用及其已排队续接不热切换模型。所有角色 SHALL 保留正常 SDK 基础提示、项目指令及用户配置和正常资源发现提供的 skills、extensions、提示模板；Harness 与补充资源通过正常加载机制组合，不屏蔽完整基础能力。不承诺隔离不可信代码。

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

#### Scenario: Custom Worker profiles share model selection and retain methods
- **WHEN** 全局配置已启用，TaskLead 为两个 Worker 选择不同 profile 及不同的当次 ThinkingLevel
- **THEN** 两者使用 Worker 角色的有效模型，各自保留 profile 的 Harness、补充资源及当次实际采用的 ThinkingLevel

## ADDED Requirements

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
