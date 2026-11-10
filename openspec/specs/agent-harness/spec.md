# agent-harness Specification

## Purpose

让维护者通过各角色对应的 Harness package 管理 Agent 的职责认知、行为原则及协作方法，使新建、恢复和特殊任务路径都使用明确选择的包，同时保留完整执行能力和既有用户、项目资源。维护包即可调整工作方式，无需在应用运行时代码中重复维护角色指令。

## Requirements

### Requirement: Roles select their own Harness package

系统 SHALL 为 Main、TaskLead 和 Worker 提供分别对应的默认 Harness package，并允许角色及自定义 Worker profile 选择其主 Harness 来源。Harness SHALL 使用原生 Pi package 的分发和资源声明方式，支持已有本地、npm 和 Git 来源；主 Harness 与通用补充 packages SHALL 有明确配置归属。自定义 Worker profile 未选择主 Harness 时 SHALL 使用默认 Worker Harness。选择一个角色的包 MUST NOT 将其他角色的认知一起注入该 Agent。

#### Scenario: Create agents with different Harness packages
- **WHEN** Main、TaskLead 与自定义 Worker profile 分别选择不同的有效 Harness package 并启动
- **THEN** 各 Agent 使用自己的角色指令与方法，拥有独立会话，Worker 采用其 profile 指定的包
- **AND** 任一 Agent 不自动加载其他角色的 Harness 指令

#### Scenario: Keep supplemental resources when replacing a Harness
- **WHEN** 用户更换某角色的主 Harness，并保留其补充 packages 和正常的用户、项目资源
- **THEN** 新加载的 Agent 使用新 Harness，补充 skills、extensions、提示模板及项目指令继续可用
- **AND** 被替换的默认角色指令不再与新 Harness 同时生效

### Requirement: Harness instructions are active throughout the agent lifecycle

Harness 的默认角色认知 SHALL 在首次模型调用前生效，无需用户手动调用提示模板或要求读取指令文件；后续调用、已保存会话的重建、暂停后恢复及目标变更控制上下文 SHALL 遵循相同的加载规则。Harness SHALL 在正常 Agent 基础指令上组合，保留完整基础能力；正常调用中的指令 MUST NOT 因重复运行而无限累加。

#### Scenario: Start without an explicit skill or prompt command
- **WHEN** 用户直接向新 Main 发送普通需求，未调用任何 Harness 命令
- **THEN** 第一次模型调用已得到该 Main Harness 的职责与工作原则

#### Scenario: Restore a saved conversation after updating the package
- **WHEN** 维护者更新 Harness 内容并重新创建或加载使用原会话的 Agent
- **THEN** 后续调用使用当前包内容并保留会话归属和历史；已结束的旧调用不被改写
- **AND** 当前仍在执行的调用不被虚报为已热切换

#### Scenario: Repeat calls with the same Harness
- **WHEN** 同一 Agent 连续处理多轮请求或任务续接
- **THEN** 每轮均具有所选 Harness 的指令，角色指令不会随轮数重复堆叠或混入其他角色

### Requirement: Default behavior has one package-owned source

Main、TaskLead、Worker 的默认职责、需求理解、执行授权判断、委派原则、反馈处理与交付方法 SHALL 由对应 Harness package 维护。应用 MUST NOT 另行注入与包并行维护的内建角色 Prompt，或在启动、续接、暂停、失败、完成及目标更新消息中重新规定角色工作方法。运行时 SHALL 提供当前任务、目标版本、路径、分工、控制阶段及事件事实；工具接口的参数、输出、错误和状态校验仍 SHALL 如实提供。

#### Scenario: Change a role method by maintaining its package
- **WHEN** 维护者只修改某 Harness 的工作方法并重新加载 Agent
- **THEN** 后续实际调用体现更新后的方法，无需同步修改应用中的另一份角色指令

#### Scenario: A control event reaches an agent
- **WHEN** 已创建、暂停、失败、完成或待更新目标的事实进入 Agent 上下文
- **THEN** 上下文准确标明对象和实际状态，Agent 根据自身 Harness 处理该事件，不被隐藏的旧角色指令引导回直接实施

### Requirement: Harness loading works outside the source checkout

系统提供的默认 Harness SHALL 在开发启动和构建后启动时均可用，且不依赖被操作项目包含 PiDone 的源文件。包和必要资源缺失、无法读取或加载失败时 SHALL 明确报告来源与原因，不声称 Harness 已生效，不静默切回旧硬编码角色认知。

#### Scenario: Open a separate project with the built application
- **WHEN** 用户使用构建后的工作台打开另一个 Git 项目
- **THEN** Main、TaskLead 和 Worker 均能加载随应用提供或配置选定的 Harness 与必要资源

#### Scenario: A selected Harness cannot load
- **WHEN** 指定的包或其必需角色资源不可读取
- **THEN** 对应调用返回可理解的加载错误，没有以缺失角色认知的状态开始工作，也不回退到旧 Prompt

### Requirement: Role configuration transitions without silently losing instructions

旧角色配置未声明主 Harness 时 SHALL 使用该角色的默认包，并保留模型、Thinking、补充 packages 与 skill 路径。旧的空内联 prompt SHALL 按无补充内容处理；非空内联 prompt MUST 在对应 Agent 执行前明确报告迁移要求并指出配置位置，原配置内容 MUST 保留。迁入 package 后 SHALL 能正常加载，应用不再执行该内联行为入口。

#### Scenario: Read an existing default role configuration
- **WHEN** 已有配置未声明 Harness 且内联 prompt 为空
- **THEN** 对应默认 Harness 生效，其他已有角色设置继续有效

#### Scenario: An existing role has custom inline instructions
- **WHEN** 用户启动仍包含非空内联 prompt 的角色
- **THEN** 系统明确指出需迁入 Harness package 的字段，保留原内容，不静默删除、不忽略后继续执行
- **AND** 用户将内容迁入包并更新配置后，相同角色可正常启动
