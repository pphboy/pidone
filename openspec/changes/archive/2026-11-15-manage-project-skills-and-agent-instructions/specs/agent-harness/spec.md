# Spec Delta

## MODIFIED Requirements

### Requirement: Roles select their own Harness package

系统 SHALL 为 Main、TaskLead 和 Worker 提供分别对应的默认 Harness package，并允许这三个角色选择各自主 Harness 来源。Harness SHALL 使用原生 Pi package 的本地、npm 和 Git 来源；主 Harness 与通用补充 packages SHALL 保持明确配置归属。所有 Worker SHALL 使用同一 Worker 角色的 Harness 与资源选择，实际分工由任务说明表达。选择一个角色的包 MUST NOT 将其他角色的常驻认知一起注入该 Agent。可用 Skills SHALL 服从该角色在项目库中的明确选择，包来源不自动扩大此清单。

#### Scenario: Create agents with different Harness packages
- **WHEN** Main、TaskLead 和 Worker 分别选择不同的有效 Harness package 并启动
- **THEN** 各角色使用自己的默认方法与独立会话，同项目创建的所有 Worker 使用 Worker 角色的 Harness
- **AND** 任一 Agent 不自动加载其他角色的 Harness 指令

#### Scenario: Keep supplemental resources when replacing a Harness
- **WHEN** 用户更换某角色的主 Harness，保留其补充 packages 和已选择的项目 Skills
- **THEN** 新加载的 Agent 使用新 Harness，原有 extensions、提示模板和项目指令继续可用，Skills 仍限于该角色的项目选择
- **AND** 被替换的默认角色指令不与新 Harness 同时生效

### Requirement: Role configuration transitions without silently losing instructions

旧角色配置未声明主 Harness 时 SHALL 使用该角色的默认包，并保留模型、Thinking 与补充 packages 的既有归属。旧 skillPaths 和包内 Skill 声明 SHALL 保留原配置文本，但不绕过新的项目 Skill 选择；用户通过目录导入和角色选择明确启用所需内容。旧的空内联 prompt SHALL 按无补充内容处理；非空内联 prompt MUST 在对应 Agent 执行前明确报告迁移要求并指出配置位置，原配置内容 MUST 保留。迁入 package 后 SHALL 能正常加载，应用不再执行该内联行为入口。

#### Scenario: Read an existing default role configuration
- **WHEN** 已有配置未声明 Harness 且内联 prompt 为空
- **THEN** 对应默认 Harness 生效，模型、Thinking 和补充 package 的既有设置继续有效

#### Scenario: An existing role has custom inline instructions
- **WHEN** 用户启动仍包含非空内联 prompt 的角色
- **THEN** 系统明确指出需迁入 Harness package 的字段，保留原内容，不静默删除、不忽略后继续执行
- **AND** 用户将内容迁入包并更新配置后，相同角色可正常启动

## ADDED Requirements

### Requirement: Roles expose only their selected project Skills

Main、TaskLead、Worker SHALL 各自维护一份所选项目 Skills，空选择 SHALL 表示没有额外可用 Skills。所有 Worker SHALL 共用 Worker 角色的选择，MUST NOT 按代码编写、审查等分工建立 Worker 预设或在委派时选择另一套资源。未选择的用户、项目和包内 Skills MUST NOT 自动进入可用 Skill 清单。该范围 SHALL 限定资源发现，不将其表述为对完整文件工具的安全隔离。

#### Scenario: Workers share one selected set across assignments
- **WHEN** Worker 同时选择 implementation 和 code-review，TaskLead 分别安排编写代码与审查两个分工
- **THEN** 两个 Worker 拥有相同的所选可用 Skills，各自按任务决定读取内容，Main 和 TaskLead 的选择不变

#### Scenario: An installed but unselected Skill remains unavailable in the catalog
- **WHEN** 用户或项目目录中另有未分配 Skill，或者补充包声明了其他 Skills
- **THEN** 它们不自动进入该角色的可用清单；用户导入并为角色选择后才能作为该角色配置的一部分发现

### Requirement: Skills use native task-driven progressive loading

所选 Skills SHALL 复用 Pi 原生的名称、描述、路径与元数据语义。系统 MUST NOT 因选择某 Skill 就把其完整正文或整个 references 目录自动拼入系统提示；Agent SHALL 在任务需要时通过原生读取能力加载正文及所引用的资料，并相对该 Skill 目录解析路径。系统 MUST NOT 新增任务分类器或按任务类型强制开关 Skill；Worker 与其他角色采用相同机制。

#### Scenario: A coding Worker reads a review Skill when useful
- **WHEN** code-review 在 Worker 所选清单中，当前编写任务需要自检
- **THEN** Worker 可以自行读取该 Skill，不要求切换预设、重新分配权限或由用户逐次批准

#### Scenario: References stay lazy and relative paths remain valid
- **WHEN** Agent 仅发现一个所选 Skill，随后任务要求使用其 references/guide.md
- **THEN** 初始提示仅提供原生 Skill 索引信息，实际读取主说明与参考文件时，路径指向同一项目副本中的相应内容

### Requirement: Role instruction files supplement the common agent foundation

系统 SHALL 分别保存 Main、TaskLead、Worker 的补充 AGENTS.md。对应角色的文件 SHALL 在模型调用前作为常驻补充指令生效，所有 Worker 共用 Worker 文件；空内容 SHALL 表示无额外角色补充。加载 SHALL 保留基础系统提示、完整工具、正常项目通用指令及所选 Harness，不读取其他角色的补充文件，也不随调用轮数重复累加。默认职责仍由 Harness 维护，新角色文件 MUST NOT 恢复旧内联 prompt 字段作为另一份应用内建认知。

#### Scenario: Keep two role supplements separate
- **WHEN** Main 与 Worker 保存不同的 AGENTS.md 并开始新调用
- **THEN** 各自得到本角色补充和共同基础，任一角色不会得到另一角色的补充内容

#### Scenario: Clear supplementary instructions and restore a conversation
- **WHEN** 用户将 Worker 补充内容清空并保存，后续从原会话开始空闲新调用
- **THEN** Worker 保留会话历史、项目通用规则和 Harness，当前额外指令为空，不从其他角色或旧内联字段补造内容
