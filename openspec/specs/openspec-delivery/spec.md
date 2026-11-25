# openspec-delivery Specification

## Purpose

将每个 Task 的需求、设计、实现计划、代码变更和运行成果连成可核对的交付路径。通过真实工件、测试、受控整合和应用运行验证，保证系统报告完成时，用户能够打开符合已确认目标的成果，而非只得到模型的完成自述。

## Requirements

### Requirement: Each task owns one change and workspace

每个 Task MUST 唯一关联一个 OpenSpec change 和一个独立 Git Worktree，TaskLead 与 Workers 在该工作区内协作。系统 SHALL 按当前项目的实际 OpenSpec schema、工件路径和依赖执行方法，不额外强制所有 Task 生成不适用的工件或走固定交付阶段。

新 Task 的 Worktree MUST 在确认创建时准备，实际路径为 `<目标项目根>/.pidone/worktrees/<TaskID>`，由当前项目绑定决定。系统 MUST 先确认 Worktree 真实可用，再发布该 Task Card 和创建成功消息。Worktree 准备失败时，系统 SHALL 在原确认入口提供具体原因并保留当前目标供修正后重试。继续任务或更新目标时，系统 MUST 复用该 Task 已记录的工作区。

#### Scenario: Queued tasks have their own registered worktrees
- **WHEN** Task A 正在执行，用户确认创建 Task B
- **THEN** B 的卡片出现时，B 在项目的 `.pidone/worktrees/<B 的 TaskID>` 下已有可通过 Git 查询的独立 Worktree，且与 A 的工作区不同
- **AND** B 按现有队列等待 TaskLead 启动。即使另行指定项目数据目录，B 的工作区仍在所绑定的项目下

#### Scenario: A failed confirmation can be retried from the same proposal
- **WHEN** 用户确认创建新 Task，Worktree 无法创建或验证
- **THEN** 原确认入口仍可操作并显示实际阻塞。看板与 Main 仅在准备成功后发布新 Task
- **AND** 问题修正后可用同一目标重试。对同一确认的重复提交最多生成一个 Task 及其工作区

#### Scenario: Existing tasks retain their saved worktrees
- **WHEN** 用户继续 Task 或更新其目标，且该 Task 已有记录的工作区
- **THEN** Task 沿用同一工作区，包括仍位于旧位置的有效目录

#### Scenario: A confirmed task obtains real engineering references
- **WHEN** Task 开始工程执行
- **THEN** 其 change 和 Worktree 已真实存在并可查询，所有执行和证据能追溯到该 Task
- **AND** 工作区或 change 建立失败时，不生成虚假的执行成功记录

#### Scenario: Conditional artifacts follow the active schema
- **WHEN** 当前 schema 或 change 明确允许跳过某个工件
- **THEN** 系统按实际条件处理，不为满足固定流程而制造无必要的需求或文档

### Requirement: Project Git operations recover a verified working directory

创建任务工作区及本地整合遇到 Git 工作目录异常时，系统 MUST 先核对当前绑定项目与 Git 元数据的归属。若工作目录配置已失效且能验证原绑定目录，系统 SHALL 在本次应用管理的 Git 操作中校正工作目录并继续。若无法核实归属或需要用户决定，系统 SHALL 在发起 Main 会话说明阻塞原因和待确认或修正的事项。路径恢复 MUST 保留 Git 配置、已有文件、已记录的工作区及交付证据。

#### Scenario: A stale Git path can be recovered within the bound project
- **WHEN** Git 的工作目录配置指向不存在的路径，原绑定项目和对应 Git 元数据仍可验证
- **THEN** PiDone 在原绑定项目准备工作区，并能通过同样的路径核验对该项目执行受控整合，无需用户介入或修改 Git 配置
- **AND** 整合仍须通过既有的分支、未提交改动和交付证据校验

#### Scenario: An ambiguous project path needs the user's decision
- **WHEN** 绑定项目目录不可用，或系统无法验证目录与 Git 元数据的归属
- **THEN** PiDone 停止有风险的 Git 写入，在发起 Main 会话说明实际阻塞，并请用户确认或修正项目路径
- **AND** 如尚在首次创建阶段，原目标仍可重试。如 Task 已存在，其身份、工作区和交付历史保留

### Requirement: OpenSpec tracking is the Todo authority

Task Todos 的完成状态 MUST 来自 OpenSpec 实际追踪的检查项；当前默认 schema 使用 tasks.md。系统 SHALL 以当前分工补充执行中状态，不再维护另一份可独立勾选的权威清单。归档后 SHALL 继续能追溯这些检查项和交付依据。

#### Scenario: Plans update the displayed Todos
- **WHEN** 已授权的任务计划修改或检查项完成状态发生变化
- **THEN** Task 查询和 Web UI 展示实际工件中的内容与进度

#### Scenario: Archived tasks remain inspectable
- **WHEN** change 已归档并移动到实际归档位置
- **THEN** 已完成 Task 仍能通过正确工件引用展示其检查项和验收依据

### Requirement: Shared writes and verification preserve evidence integrity

默认 TaskLead SHALL 在同一 Worktree 亲自整理和修订规划工件，并组织 Workers 在计划就绪后完成实现、测试和修复，协调修改以避免覆盖已有工作；TaskLead SHALL 复核真实成果并调用正式验证和交付控制工具。协作安排 MUST NOT 通过裁剪基础工具实现。验证 MUST 针对当前目标和实际代码执行，报告真实命令、结果及版本；普通失败 SHALL 由 TaskLead 安排 Worker 修复与复测，不因内置额度中断。失败或证据不足 MUST NOT 标为完成。

#### Scenario: Verification fails and work is corrected
- **WHEN** 测试或行为检查发现未满足已确认目标
- **THEN** 系统保留失败结果，TaskLead 安排 Worker 修复和复测并核对新证据，Task 保持未完成

#### Scenario: Worker self-report is insufficient
- **WHEN** Worker 仅声称实现或测试已通过，但缺少对应实际执行结果
- **THEN** 系统不得据此推进到已完成

#### Scenario: Work changes after an earlier successful check
- **WHEN** 已有成功验证记录之后，同一目标下的代码再次发生修改
- **THEN** 交付依据当前目标和实际代码重新核对证据，不将旧版本检查结果当作新代码已通过

### Requirement: Integration uses actual repository state

交付 MUST 包含必要的 Spec 同步/归档、提交、本地受控整合和合并后验证证据。系统 SHALL 核对实际 Git/OpenSpec 状态，保护已有变更；超时或中断 MUST NOT 被当作操作未发生的证明。TaskLead SHALL 组织整合与复核，项目实现冲突由 Worker 处理，涉及当前规划内容的冲突由 TaskLead 在确认范围内亲自处理。

#### Scenario: Local integration completes
- **WHEN** 任务修改通过验证并完成本地整合
- **THEN** 记录中包含实际代码提交、整合版本、工件处理结果和合并后验证结果

#### Scenario: Integration or post-integration checks are unresolved
- **WHEN** 工作区存在未处理变更、整合失败或合并后检查未通过
- **THEN** 系统保留真实原因，不覆盖用户工作、不标为完成，由 TaskLead 依上述归属组织范围内的修复，或向 Main 汇报需决策的阻塞

### Requirement: Delivery includes a running verified application

本次 Web 应用交付 MUST 启动成果、确认入口可访问并验证已确认用户行为。测试通过、产物存在或单次 HTTP 成功 MUST NOT 单独构成完成条件。TaskLead SHALL 组织 Worker 完成实际工作，并核对正式测试、预览及浏览器验证结果；Runtime SHALL 管理受管理的成果进程并如实表示入口可用性。

#### Scenario: The example app is actually usable
- **WHEN** 待办应用进入最终交付检查
- **THEN** 系统已在实际运行的应用中验证新增、完成、删除待办，并记录行为验证结果和运行地址

#### Scenario: Preview cannot run or fails behavior checks
- **WHEN** 成果无法启动、入口不可访问或任一验收行为未通过
- **THEN** Task 保持未完成，TaskLead 安排 Worker 修复或向 Main 说明阻塞，不返回虚假入口

### Requirement: Verified delivery completes automatically

当当前目标对应的工程验证、整合和运行行为检查全部通过，系统 SHALL 自动将 Task 标为已完成，并由发起该 Task 的 Main 会话汇报应用链接、成果版本和验证证据。用户 MUST NOT 被要求再完成一次人工审批才能获得完成状态。

当 TaskLead 的整次调用已结束、Task 仍在执行中，且没有尚在初始化或执行的团队工作、没有待处理的用户问题及其回答时，系统 SHALL 在自动续跑前核对同一套正式交付条件。条件已满足时，即使 TaskLead 没有显式提交完成动作，系统也 MUST 完成该 Task，不再启动下一轮自动执行。完成判断 MUST 使用当前目标、实际整合版本、非空且已完成的检查项、有效验证和运行成果；空转、空计划、旧版本证据或模型自述均 MUST NOT 单独导致完成。条件尚未满足时，系统 SHALL 保留已有的工作推进和用户回答处理规则。

测试和浏览器两类必需检查 SHALL 分别采用当前目标及实际整合版本的最新结果，只有两者均成功才允许完成。系统 MUST NOT 在选择有效结果前过滤失败记录；较新的失败 MUST 覆盖旧成功，后续复测成功 SHALL 允许继续完成。其他目标或版本的记录 SHALL 不参与本次判断，历史记录 MUST 保留。

Task 完成后 SHALL 保持既有 `completed` 终态、成果引用与历史记录，退出该 Task 的自动执行并释放调度占用，允许后续排队任务执行。既有“已完成”卡片和 Main 交付消息 SHALL 反映同一结果，不新增待用户处理的状态或完成确认步骤，也不因本次收尾停止已交付的运行入口。

#### Scenario: Main reports a real completed delivery
- **WHEN** 所有交付条件成立
- **THEN** Task 自动进入已完成，Main 的交付消息包含可直接打开的运行入口、版本和验证结果
- **AND** 待办应用验收样例必须由真实 Agent 与工程工具产出，不以预制模板或模拟事件冒充自动交付

#### Scenario: Finish a verified goal before another automatic invocation
- **WHEN** TaskLead 的整次调用结束，尚未显式完成 Task，但当前目标的正式交付条件全部成立且没有团队工作或用户问题及回答待处理
- **THEN** 系统在下一轮自动调用前将该 Task 标为已完成并保留真实交付结果
- **AND** 不为补一次完成动作而继续调用模型或要求用户介入

#### Scenario: Missing or outdated evidence keeps the goal unfinished
- **WHEN** 当前目标仍有未完成检查项、实际检查项为空，或正式交付所需的版本、成功验证及运行成果不齐或不匹配
- **THEN** 系统不自动完成该 Task，保留原有未完成目标的执行规则
- **AND** 重复回复、没有新动作或一次普通命令成功不能代替正式完成条件

#### Scenario: A newer failed check prevents completion
- **WHEN** 当前目标和整合版本的一类必需检查曾成功，但该类最新检查失败，其他完成条件已满足
- **THEN** 显式完成及自动收尾均不将 Task 标为已完成，保留正常修复和复测路径
- **AND** 旧成功不能掩盖较新的失败，也不生成交付结果

#### Scenario: A successful recheck permits completion
- **WHEN** 上述失败之后，该类检查在当前目标和整合版本复测成功，另一类必需检查的最新结果及其他完成条件也满足
- **THEN** Task 可以正常完成，交付引用当前生效的检查，完整验证历史仍然可查
- **AND** 其他目标或版本的失败不阻止本次完成

#### Scenario: Active team work and user answers retain their ownership
- **WHEN** TaskLead 调用结束时仍有 Worker 初始化或执行，或该 TaskLead 有待处理的用户问题及回答
- **THEN** 自动完成判断不提前结束这些工作，也不越过用户回答处理
- **AND** 用户问题继续按既有规则阻止自动续跑，Worker 的完成不会代替用户回答

#### Scenario: An early answer is consumed before completion
- **WHEN** 用户在提问的 TaskLead 本轮调用结束前已提交有效回答，而当前目标的其他完成条件均已满足
- **THEN** 界面保存已回答状态，执行方在结束当前调用后收到该答案恰好一次
- **AND** 显式完成及自动收尾均不得越过尚未交接的回答；答案处理后才按当前目标判断完成

#### Scenario: A completed task releases its execution slot
- **WHEN** 当前 Task 已完成收尾，另一个 Task 正在排队
- **THEN** 当前 Task 不再自动执行，后续 Task 可以按既有调度顺序启动，用户无需清理或再次确认
- **AND** 已完成 Task 保留真实进度、交付历史与有效运行入口

#### Scenario: Explicit and automatic completion publish one delivery
- **WHEN** 同一目标已通过显式完成动作或自动完成判断进入已完成，完成事实随后再次被查询或处理
- **THEN** 系统保持原完成状态和成果，不重新执行该 Task 或制造第二份交付
- **AND** 发起 Main 的既有完成消息去重规则继续生效
