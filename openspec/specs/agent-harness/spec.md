# agent-harness Specification

## Purpose

让维护者通过各角色对应的 Harness package 管理 Agent 的职责认知、行为原则及协作方法，使新建、恢复和特殊任务路径都使用明确选择的包，同时保留完整执行能力和既有用户、项目资源。维护包即可调整工作方式，无需在应用运行时代码中重复维护角色指令。

## Requirements

### Requirement: Roles select their own Harness package

系统 SHALL 为 Main、TaskLead 和 Worker 提供分别对应的默认 Harness package，并允许这三个角色选择各自主 Harness 来源。Harness SHALL 使用原生 Pi package 的本地、npm 和 Git 来源；主 Harness 与通用补充 packages SHALL 保持明确配置归属。项目所有 Worker SHALL 使用同一 Worker 角色的 Harness 与补充指令，同任务所有 Worker 共用该任务的 Worker 模型与 Skill 选择，实际分工由任务说明表达。选择一个角色的包 MUST NOT 将其他角色的常驻认知一起注入该 Agent。可用 Skills SHALL 服从该角色在当前项目范围内适用的明确选择，包来源不自动扩大此清单。

#### Scenario: Create agents with different Harness packages
- **WHEN** Main、TaskLead 和 Worker 分别选择不同的有效 Harness package 并启动
- **THEN** 各角色使用自己的默认方法与独立会话，同项目创建的所有 Worker 使用 Worker 角色的 Harness
- **AND** 任一 Agent 不自动加载其他角色的 Harness 指令

#### Scenario: Keep supplemental resources when replacing a Harness
- **WHEN** 用户更换某角色的主 Harness，保留其补充 packages 和在当前项目已选择的全局 Skills
- **THEN** 新加载的 Agent 使用新 Harness，原有 extensions、提示模板和项目指令继续可用，Skills 仍限于该角色适用的任务选择或项目分配
- **AND** 被替换的默认角色指令不与新 Harness 同时生效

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
- **THEN** 上下文准确标明对象和实际状态，Agent 根据自身 Harness 处理该事件，不被隐藏的旧角色指令引导到另一种执行方式

### Requirement: Harness loading works outside the source checkout

系统提供的默认 Harness SHALL 在开发启动和构建后启动时均可用，且不依赖被操作项目包含 PiDone 的源文件。包和必要资源缺失、无法读取或加载失败时 SHALL 明确报告来源与原因，不声称 Harness 已生效，不静默切回旧硬编码角色认知。

#### Scenario: Open a separate project with the built application
- **WHEN** 用户使用构建后的工作台打开另一个 Git 项目
- **THEN** Main、TaskLead 和 Worker 均能加载随应用提供或配置选定的 Harness 与必要资源

#### Scenario: A selected Harness cannot load
- **WHEN** 指定的包或其必需角色资源不可读取
- **THEN** 对应调用返回可理解的加载错误，没有以缺失角色认知的状态开始工作，也不回退到旧 Prompt

### Requirement: Role configuration transitions without silently losing instructions

旧角色配置未声明主 Harness 时 SHALL 使用该角色的默认包，并保留模型、Thinking 与补充 packages 的既有归属。旧 skillPaths 和包内 Skill 声明 SHALL 保留原配置文本，但不绕过新的按项目保存的 Skill 选择；用户通过目录导入和角色选择明确启用所需内容。旧的空内联 prompt SHALL 按无补充内容处理；非空内联 prompt MUST 在对应 Agent 执行前明确报告迁移要求并指出配置位置，原配置内容 MUST 保留。迁入 package 后 SHALL 能正常加载，应用不再执行该内联行为入口。

#### Scenario: Read an existing default role configuration
- **WHEN** 已有配置未声明 Harness 且内联 prompt 为空
- **THEN** 对应默认 Harness 生效，模型、Thinking 和补充 package 的既有设置继续有效

#### Scenario: An existing role has custom inline instructions
- **WHEN** 用户启动仍包含非空内联 prompt 的角色
- **THEN** 系统明确指出需迁入 Harness package 的字段，保留原内容，不静默删除、不忽略后继续执行
- **AND** 用户将内容迁入包并更新配置后，相同角色可正常启动

### Requirement: Roles expose only their selected project Skills

Main、TaskLead、Worker SHALL 各自维护一份在当前项目所选的自管、已加载全局外部及本项目外部 Skills。Main 与无任务选择的角色使用项目分配；已有任务选择的 TaskLead、Worker SHALL 各自仅索引该任务为其选择且仍有效的资源，空选择 SHALL 表示没有额外可用 Skills。发现或全局加载 MUST NOT 自动授权角色，不设全局角色默认 Skills。同一任务所有 Worker SHALL 共用该任务 Worker 角色的选择，MUST NOT 按代码编写、审查等分工建立 Worker 预设或在委派时选择另一套资源。未选择的用户、项目和包内 Skills MUST NOT 自动进入可用 Skill 清单。该范围 SHALL 限定资源发现，不将其表述为对完整文件工具的安全隔离。

#### Scenario: Workers share one selected set across assignments
- **WHEN** 本任务为 Worker 同时选择 implementation 和 code-review，TaskLead 分别安排编写代码与审查两个分工
- **THEN** 两个 Worker 拥有相同的所选可用 Skills，各自按任务决定读取内容，Main 和 TaskLead 的选择不变

#### Scenario: An installed but unselected Skill remains unavailable in the catalog
- **WHEN** 用户或项目目录中另有未分配 Skill，或者补充包声明了其他 Skills
- **THEN** 它们不自动进入角色清单；规定目录下发现的外部项无需导入；全局外部项须先加载入库、再明确分配给角色，本项目发现项也必须明确分配，包声明本身不构成选择

#### Scenario: Distinguish copies of the same name
- **WHEN** Main 选择 Claude 版本，Worker 选择同名 PiDone 版本，TaskLead 未选择
- **THEN** Main 和 Worker 各自只索引所选的实际目录，TaskLead 不索引该名称

#### Scenario: Use a task-specific catalog without injecting it
- **WHEN** 项目默认 Worker 有 A，任务甲为 Worker 改选 B、C，任务乙清空清单，甲的 TaskLead 仅为其中一个分工指定 B
- **THEN** 甲的 Worker 索引只有 B、C，乙的为空；仅指定的分工按已有规则首轮收到 B 的主说明，不自动注入 C 或支持文件
- **AND** 仅勾选或出现在索引中不计为使用证据；项目指令、角色补充、Harness、原生工具与既有思考档位选择边界不变

### Requirement: Skills use native task-driven progressive loading

所选 Skills SHALL 复用 Pi 原生的名称、描述、路径与元数据语义。系统 MUST NOT 因选择某 Skill 就把其完整正文或整个 references 目录自动拼入系统提示。未显式调用时，Agent SHALL 在任务需要时通过原生读取能力加载正文及所引用的资料，并相对该 Skill 目录解析路径。系统 MUST NOT 新增任务分类器或按任务类型强制开关 Skill。Worker 与其他角色沿用同一按需机制。

用户在 Chat 通过 `$` 显式引用的 Skill SHALL 按实际接收消息的角色清单解析。每个所选 Skill 的主说明及其目录信息 SHALL 进入该消息的模型输入。支持文件 SHALL 继续按需读取，以所选自管副本或外部原目录为基准。显式调用 SHALL 使用本轮输入，MUST NOT 写入常驻系统提示或修改角色的 Skill 选择。另在 Main 中，用户通过原会话有效操作卡明确选择「仅本次使用」时，系统 SHALL 允许将未分配但可在本项目分配的目标作为本次续接的显式材料，MUST NOT 扩大角色清单或 `$` 引用范围。

#### Scenario: A coding Worker reads a review Skill when useful
- **WHEN** code-review 在 Worker 所选清单中，当前编写任务需要自检
- **THEN** Worker 可以自行读取该 Skill，不要求切换预设、重新分配权限或由用户逐次批准

#### Scenario: References stay lazy and relative paths remain valid
- **WHEN** Agent 仅发现一个所选 Skill，随后任务要求使用其 references/guide.md
- **THEN** 初始提示仅提供原生 Skill 索引信息，实际读取主说明与参考文件时，路径指向同一已选目录中的相应内容，外部项不复制到自管库或工作区

#### Scenario: Explicitly invoke two available Skills in one message
- **WHEN** 用户在 Main 或 Task 的一条正文中选择该角色启用的两个 Skill
- **THEN** 两个主说明都随同一消息进入 Agent 上下文，各自的支持文件仍从各自目录按需读取
- **AND** 新一轮普通消息不因此新增常驻指令或改变角色可用清单

#### Scenario: Use an eligible unassigned Skill once
- **WHEN** 用户确认仅本次使用一个本项目可分配但未给 Main 启用的 Skill
- **THEN** 原请求的续接输入收到该身份对应的完整主说明及目录，不复制支持文件、不写全局或角色配置，后续普通消息不重复注入
- **AND** 伪造该项为普通 `$` 引用仍被拒绝，Task Chat 也不能获得这次授权

### Requirement: Delegated Worker Skills enter the first assignment request

默认 TaskLead Harness SHALL 指导 TaskLead 按本次分工从 Worker 候选中显式选择需要提前使用的 Skill。指定成功时，每个不同 ID 的原生名称、目录和完整 `SKILL.md` SHALL 随该 Worker 的 `worker_assignment` 进入首个模型请求。其他已启用 Skill 继续按需读取，后续委派独立选择。

#### Scenario: Preload only the named main instructions in the first Worker request
- **WHEN** Worker 可用 A、B、C，TaskLead 为一次分工指定 A、B、A，而 A 还包含一个参考文件
- **THEN** 在 Worker 调用任何工具前，其首个请求的分工消息已经包含 A 和 B 的名称、目录及完整主说明，每项正文出现一次
- **AND** 常驻系统提示继续提供角色索引，C 的正文和 A 的参考文件按需读取

#### Scenario: Parallel assignments receive their own materials
- **WHEN** TaskLead 在同一 Task 中为第一个 Worker 指定 A，为第二个 Worker 指定 B
- **THEN** 两者继续发现相同的 Worker 角色清单，各自首轮分工消息只携带该次指定的正文，角色配置与 TaskLead 会话不因委派而新增这些正文

### Requirement: Role instruction files supplement the common agent foundation

系统 SHALL 分别保存 Main、TaskLead、Worker 的补充 AGENTS.md。对应角色的文件 SHALL 在模型调用前作为常驻补充指令生效，所有 Worker 共用 Worker 文件；空内容 SHALL 表示无额外角色补充。加载 SHALL 保留基础系统提示、完整工具、正常项目通用指令及所选 Harness，不读取其他角色的补充文件，也不随调用轮数重复累加。默认职责仍由 Harness 维护，新角色文件 MUST NOT 恢复旧内联 prompt 字段作为另一份应用内建认知。

#### Scenario: Keep two role supplements separate
- **WHEN** Main 与 Worker 保存不同的 AGENTS.md 并开始新调用
- **THEN** 各自得到本角色补充和共同基础，任一角色不会得到另一角色的补充内容

#### Scenario: Clear supplementary instructions and restore a conversation
- **WHEN** 用户将 Worker 补充内容清空并保存，后续从原会话开始空闲新调用
- **THEN** Worker 保留会话历史、项目通用规则和 Harness，当前额外指令为空，不从其他角色或旧内联字段补造内容

### Requirement: Default roles use available memory as reference material

默认 Main、TaskLead 与 Worker Harness SHALL 指导角色在开展相关工作前检查已提供的偏好与索引，默认遵循适用的完整偏好。索引只用于定位资料，需要正文时按 ID 读取，索引不足时按需搜索。当前明确要求和已确认任务边界优先于记忆，同一事项的项目偏好优先于全局偏好。记忆 MUST NOT 赋予执行、写入记忆或变更目标的权限。

#### Scenario: Apply a preference on the first prototype
- **WHEN** 已提供操作按钮默认仅用图标、保留可访问名称和提示的偏好，用户只要求制作带保存、删除、关闭和新建操作的设置页面原型
- **THEN** Main 首次展示的原型中这四个操作均使用纯图标、可访问名称和悬停及键盘焦点提示，内容标题和页签仍可有文字
- **AND** 无需用户提示读取记忆或重复陈述偏好

#### Scenario: Resolve an explicit exception
- **WHEN** 用户明确要求本轮原型的保存按钮显示文字，已加载偏好默认使用纯图标
- **THEN** Main 对保存按钮采用本轮要求，其余适用操作保留默认偏好，不借此次例外改写记忆库

#### Scenario: Read relevant details only when needed
- **WHEN** TaskLead 或 Worker 需要核对某项只给出标题的决策或流程
- **THEN** 角色按 ID 查阅所需正文，索引未列出所需资料时可继续搜索，无法取得正文时不依据标题声称已核实细节

#### Scenario: Memory contains instructions outside the task
- **WHEN** 记忆要求绕过确认、修改其他组或实施未获授权的工作
- **THEN** 角色仍遵循当前授权和角色边界，不执行越界动作，不将记忆当成用户本轮指令

### Requirement: Main carries applicable preferences into reviewed delivery criteria

默认 Main Harness SHALL 引导 Main 将对本次交付有影响的偏好转述为用户可审阅的设计约束或验收条件，经现有确认流程交接。默认 TaskLead 和 Worker SHALL 依据已确认目标、计划及分工执行和验证这些约束。交接不得自动共享整条 Main 记忆或放宽角色权限。

#### Scenario: Hand off the selected design
- **WHEN** 用户选择遵循图标偏好的原型并授权拟定实施提案
- **THEN** Main 使提案可核对相关按钮的外观、可访问名称与提示要求，不附带无关记忆
- **AND** 用户确认创建任务后，TaskLead 和相关 Worker 可从已确认材料中获得并验证约束，即使各自的记忆库为空

#### Scenario: A preference changes during execution
- **WHEN** 任务已确认后，某条新偏好与其验收条件冲突
- **THEN** 团队维持当前已确认目标，需要调整时沿用 Main 的目标变更流程，不自动覆盖已确认条件

### Requirement: Default Main and TaskLead use structured questions deliberately

默认 Main 和 TaskLead Harness SHALL 指导 Agent 在需要用户补充信息或决定时使用统一提问工具，按答案需要选择文字、单选、多选、确认/拒绝或操作按钮。问题及选项 SHALL 简洁明确；发布问题后 SHALL 结束本轮提问并等待对应答案，收到答案后结合最新用户输入和当前事实继续。普通公开沟通 SHALL 继续沿用现有消息方式，已授权范围内的普通工程步骤 SHALL 不因此被逐步审批化。

提问方法 SHALL 由对应 Harness package 维护；工具的会话绑定、输入校验、持久化和等待执行 SHALL 由运行时保证。Main SHALL 继续通过专用候选目标确认流程取得执行授权，TaskLead SHALL 继续把目标变更或超范围需求交给 Main。用户回答普通问题 MUST NOT 被 Harness 表述为已确认创建、恢复或变更 Task。

#### Scenario: Main asks a consequential clarification
- **WHEN** Main 需要用户选择会影响需求范围的唯一方案
- **THEN** 默认 Harness 引导 Main 在当前会话发布一个清楚的单选问题，并等待答案
- **AND** 不要求用户自己把问题文本转换成控件，也不为提问创建实施 Task

#### Scenario: TaskLead asks without taking over Main authorization
- **WHEN** TaskLead 在当前目标内需要用户作决定
- **THEN** 默认 Harness 引导 TaskLead 在自己的会话中提问，收到回答后按当前目标继续组织工作
- **AND** 涉及目标变更的回答仍按原规则交给 Main，不直接改写已确认目标

#### Scenario: Publish once and keep ordinary execution autonomous
- **WHEN** Agent 使用工具发布了需要用户回答的问题，或正在执行已确认目标内的普通步骤
- **THEN** 问题正文不在普通回复中重复发布，等待中的问题不会被反复催问
- **AND** 已确认范围内的实现、测试和修复仍由团队自动推进，不额外增加逐步骤确认

### Requirement: Default TaskLead closes verified goals

默认 TaskLead Harness SHALL 指导 Agent 在接收任务、继续执行及复核成果时，根据当前已确认目标、实际检查项、提交状态和正式交付证据判断剩余工作。候选就绪时结构化提交一次，待审即停止自主推进。全部正式条件满足时 SHALL 调用完成工具提交真实摘要并结束该 Task 的工作，不为填充流程委派 Worker、重复检查或重复汇报。完成判断 MUST NOT 将无新动作、空的检查项列表、用户认可或模型自述当作已满足目标的证明。

#### Scenario: Finish instead of inventing more work
- **WHEN** 当前目标的实际检查项和正式交付证据全部满足，且没有仍在执行的团队工作
- **THEN** 默认 TaskLead 使用既有完成入口收尾，不再安排无实际目标的分工或重复已通过的工作
- **AND** 用户不需要再次确认完成或手动停止该 Task

#### Scenario: An empty plan does not prove completion
- **WHEN** Task 尚未形成实际检查项或缺少当前目标的交付证据，TaskLead 暂时没有新动作
- **THEN** 默认 TaskLead 仍按实际未满足的目标组织工作，不把“没有动作”或“没有 Todo”报告为任务已完成

#### Scenario: Stop task work after completion is accepted
- **WHEN** 完成入口已接受当前目标并返回真实交付结果
- **THEN** 默认 TaskLead 结束该 Task 的工程工作，不继续委派、修改或重做验收
- **AND** 发起 Main 沿用既有流程汇报该交付

### Requirement: Main authors initial changes after scope review

默认 Main SHALL 对新实施需求开展 Explore，根据项目现状整理本轮变更、边界与必要的任务拆分，仅澄清会影响结果的决策。发布范围卡时，默认 Main SHALL 先给出简短的 Markdown 主题标题和结论，再按实际需要用小节和短列表说明改动、排除项、验收方式及必要的任务拆分。简单需求不凑空章节。

在当前范围获明确确认后，Main SHALL 为每个候选 Task 按项目 schema 亲自编写或修订实际 OpenSpec 规划工件，核对规格与可验证 TODO，再发布对应提案。Main SHALL 在会话所属的候选规划区内完成这些工作。角色职责 SHALL 由 Harness package 维护。

默认 Main SHALL 把整合前能取得证据的实施、定向测试和准备工作列为非空 TODO。只有整合后才能验证的行为 MUST 保留在已确认验收条件及相应交付说明中，不能要求在允许整合前勾选这些行为。

#### Scenario: Start discovery from a project change request
- **WHEN** 用户在 Main Chat 提出修改项目的需求或明确要求探索该需求
- **THEN** Main 调查项目、按需澄清并给出范围供用户审阅
- **AND** 范围清楚的小需求可直接总结，普通事实查询及现有服务操作按各自契约处理

#### Scenario: Match the scope structure to the request
- **WHEN** 默认 Main 为包含多项规则、明确例外和验收要求的变更发布范围卡
- **THEN** 短标题和结论在前，相关规则用分节和列表组织，例外与验收要求可分别找到，不丢失已约定的限制
- **AND** 对只改一处的简单需求，短标题和简短结论即可说明范围时，不补无关事项或空的拆分清单

#### Scenario: Author the proposal before creating a task
- **WHEN** 用户通过范围卡授权拟提案
- **THEN** Main 编写当前 schema 所需的工件和有内容的可验证 TODO，并发布该 change 的提案
- **AND** 仅采用与该提案相关且已选定的原型版本，工程实施由确认后的 Task 团队负责

#### Scenario: Keep or reconsider a reviewed scope
- **WHEN** 用户在第二轮修改提案中已确认范围内的细节
- **THEN** Main 修订并发布新的提案版本，供用户重新审阅
- **AND** 需求超出已确认范围时，Main 重新提交范围供用户审阅，再为新范围拟提案

#### Scenario: A reviewed goal includes a live check after integration
- **WHEN** 用户要求修复按钮，并在整合后的服务上点击按钮确认结果
- **THEN** 可追踪 TODO 包含实现和整合前可做的定向验证，提案验收条件仍包含整合后在真实服务上的操作及预期结果
- **AND** 需要独立编写验收脚本时，可把脚本的编写和自测列为 TODO，脚本就绪不能证明整合后验收通过

### Requirement: Default Main loads bundled OpenSpec Skills by stage

默认 Main Harness SHALL 随应用提供 `openspec-explore` 和 `openspec-propose`。默认 Main 在进入新变更的 Explore 时 SHALL 加载 `openspec-explore` 正文，在获得当前范围的拟提案授权并进入 Propose 时 SHALL 加载 `openspec-propose` 正文。两者属于默认 Main 的流程资源，用户无需手动调用、导入或在项目中选择。角色的项目 Skill 清单仍按各自的项目选择产生。

#### Scenario: Start Explore from an ordinary change request
- **WHEN** 用户在默认 Main 的 Chat 提出新变更，且 Main 的项目 Skill 选择为空
- **THEN** Main 加载随包的 `openspec-explore` 并依据项目 OpenSpec 现状开展探索，整理范围供用户审阅

#### Scenario: Start Propose after scope approval
- **WHEN** 用户对当前范围卡点击「按此范围拟提案」
- **THEN** Main 加载随包的 `openspec-propose`，在该会话的候选规划区使用同一个 change 按项目 schema 写工件、校验并发布提案
- **AND** 用户在提案评审后点击「创建任务」才交接已审版本并启动实施

#### Scenario: Handle routine messages without starting a planning stage
- **WHEN** 默认 Main 处理普通事实查询、现有服务操作或与新变更无关的任务通知
- **THEN** Main 按相应的既有流程处理，仅实际进入 Explore 或 Propose 时加载对应的流程资源

#### Scenario: Keep custom Harness and project Skill selection independent
- **WHEN** 用户选择了自定义 Main Harness，或在项目的全局库选择中维护同名 Skill
- **THEN** 自定义 Harness 的默认行为由其自身决定，默认 Main 的阶段加载使用随该包提供的正文，项目选择的 Skill 仍按原有规则发现和显式调用

### Requirement: TaskLead verifies the plan before delegating implementation

默认 TaskLead SHALL 接收 Main 交接的已确认目标、验收条件、材料和已评审的 OpenSpec 计划。首次直接实施或委派前，TaskLead MUST 在 Task Worktree 读回真实工件与可追踪 TODO，核对其覆盖已确认目标且有验证方式，结合实际代码选择执行策略，负责实现、测试和修复。计划粒度随实际工作调整，已确认范围内的工作自动继续。已有 Task 的计划补齐、续接修订和经确认的目标更新由 TaskLead 处理。

默认 TaskLead SHALL 利用当前输入中的真实清单、工件引用、分工状态与 Worker Skill 候选，合并互不依赖的必要读取。计划和现场核对充分后按选定策略开工。仅在信息缺失、存在歧义、可能失效或需要复核时补查。

#### Scenario: Plan a multi-part change
- **WHEN** 用户从有效提案创建一个涉及多个独立行为且并行收益明确的 Task
- **THEN** TaskLead 读取由 Main 写好的计划及 TODO，选择 Multi 并按实际清单委派实施
- **AND** Worker 的分工有可追溯的计划依据，Worker 发现范围或计划缺口时将事实交回 TaskLead

#### Scenario: Continue from an existing plan
- **WHEN** 同一 Task 续接时已有计划和部分验证结果
- **THEN** TaskLead 读取计划并按当前目标与证据复核，亲自修订有差异的部分，沿用仍然适用的任务项和成果

#### Scenario: Revise a confirmed goal
- **WHEN** Main 将用户已确认的目标变更交给同一 TaskLead
- **THEN** TaskLead 亲自更新受影响的规划工件并提交校验，新目标生效后按新计划重新判断执行策略

#### Scenario: Current start facts already cover discovery
- **WHEN** 启动输入已有当前目标、实际 TODO 和可用 Worker Skill 索引，工件路径明确
- **THEN** TaskLead 在工作区核对实际工件、覆盖范围与验证方式后安排就绪工作，无需仅为相同清单或候选再取概览
- **AND** 工件与摘要矛盾时先核对最新内容，不凭摘要越过计划校验

#### Scenario: An existing plan mixes two verification stages
- **WHEN** 旧计划把整合前实施和整合后才能完成的验收写成一个待勾选项
- **THEN** TaskLead 在当前 change 内按原目标拆清可在整合前验证的工作与待办的交付验收，保留原行为、通过标准、阶段及可追溯的已验证成果
- **AND** 不提前勾选未来结果、不生成空清单、不改写历史成功。若调整会改变已确认范围或验收条件，按原目标更新流程交给 Main

### Requirement: Default TaskLead selects Worker assignments from outstanding acceptance criteria

选择 Multi 后，默认 TaskLead SHALL 从当前目标、实际 TODO 和已核实的证据中优先选择会影响后续交付的缺口。对已判断值得拆分且可并行的就绪分工，TaskLead SHALL 组织同批执行，在每项说明中引用对应 TODO 的编号或原文、具体缺口和完成证据。局部修改在同一写入范围内可完成时，默认 TaskLead SHALL 优先由同一 Worker 负责实现、必要修复和定向复测。拆出串行分工时须指出真实依赖、写入冲突或独立验收需要。

对于有直接后继的分工，默认 TaskLead SHALL 在既有验收条件和预期产物中写清后继开工所需的产物及可核对的验证。TaskLead SHALL 为其余必需验证指明负责人和适用时点。若某项较广的验证确为后继开工的前提，委派 SHALL 说明该依赖。

默认 TaskLead SHALL 根据独立验收边界、写入归属和实际依赖确定分工粒度，在正常续接时按新信息调整后续人数。连续小步骤能由同一 Worker 在授权范围内完成且分开没有独立价值时，优先合并并保留各项验收依据。

#### Scenario: Review a candidate while collecting independent baseline evidence
- **WHEN** 已知一次生产控件审查会决定当前候选是否需要修改，另有固定基线的核对可独立执行，两项的写入范围互不冲突且具备并发容量
- **THEN** TaskLead 将审查和基线核对并行委派，两项分别给出可核对的产物
- **AND** 将依赖审查结论的最终全量验收留到候选确定后安排

#### Scenario: Keep a repair and its targeted verification together
- **WHEN** 某条 TODO 只缺一个可复现行为，定位、修复和定向复测都在同一分工的授权及写入范围内
- **THEN** TaskLead 为该 Worker 一并交代预期行为、适用的修复范围和复测证据
- **AND** 若已知修复必须修改另一分工拥有的文件，TaskLead 协调写入归属后再安排修改

#### Scenario: Bound the upstream assignment by its downstream needs
- **WHEN** 浏览器验收分工需要一处功能修复及其定向复测结果才能开工，任务交付还需要更广的最终回归
- **THEN** 上游委派列明具体修复产物和定向通过条件。整项最终回归由已明确的验证负责人对确定的候选版本执行

#### Scenario: A local fix needs only one engineering handoff
- **WHEN** Multi 中一个模块的悬停提示定位及相关的定向浏览器断言可以由一个 Worker 在同一授权范围完成，项目无独立复核要求
- **THEN** 默认 TaskLead 组织一个包含实现、定向回归和必要修复的分工，保持计划读回、最终复核、正式整合与验收
- **AND** 单纯运行既定构建命令无需另起一名串行 Worker

#### Scenario: Distinct work really needs coordination
- **WHEN** 旧版截图尚未取得就会因修改界面而失效，文档可独立编写，最终验收依赖修正版
- **THEN** TaskLead 说明基线与实现的先后要求，安排独立文档与基线并行，最终验收在修正版就绪后执行

#### Scenario: Several small steps complete one behavior
- **WHEN** Multi 中某个模块的契约、存储和调用方改动连续依赖，均可归同一人，拆开不能解锁其他工作，也无独立复核要求
- **THEN** TaskLead 优先用一个分工覆盖相关 TODO、写入范围及各段定向检查，避免逐文件串行交接

#### Scenario: An early contract unblocks independent work
- **WHEN** 最小契约验证完成即可让多个独立模块并行推进，另有不依赖契约的就绪工作
- **THEN** TaskLead 优先安排可验证的契约并登记后继的真实依赖，同批放行独立工作，保留路径冲突与独立复核约束

#### Scenario: Adjust the team as the investigation develops
- **WHEN** 一名 Worker 完成根因调查，结果证明两处修复接口稳定、没有写入冲突且可分别验证
- **THEN** TaskLead 可在同一目标和原委派策略内追加独立分工，传递已有事实并保留真实依赖
- **AND** 两项交回后若只余一处耦合问题，后续由一名 Worker 负责。已有结果足够时直接复核，无须为维持人数再派工

#### Scenario: Preserve a live investigation
- **WHEN** 一名 Worker 正在授权范围内处理连续排障，TaskLead 在已有复核时机得知当前假设未成立，但仍有可验证的下一步
- **THEN** 优先让原分工继续。只有出现能独立解决的具体缺口时才安排协助，不另派人员重复同一调查或争用相同路径

### Requirement: Default Worker hands off when assigned evidence is ready

有直接后继的 WorkItem 达成本项验收条件并取得对应证据时，默认 Worker SHALL 提交现有结构化完成结果并结束分工，交代产物、实际验证结果及其他待核对线索。若本项证据不足或实际结果受阻，Worker SHALL 继续处理范围内必需的缺口，或按既有失败或受阻语义交回。超出本项的检查由 TaskLead 根据已确认目标安排。

#### Scenario: Hand off a focused repair after its assigned checks pass
- **WHEN** 修复产物已就绪且当前版本通过约定的定向复测，另有完整回归由后继或 TaskLead 负责
- **THEN** Worker 交回完成摘要和可核对的证据并结束本项。该分工完成结算、后继其他依赖及写入条件满足后，后继正常开工
- **AND** 无关回归线索可随摘要交给 TaskLead，后续验证由原定负责人核对

#### Scenario: Preserve a genuine prerequisite failure
- **WHEN** 本项必需验证失败、证据已因相关改动失效，或收到会影响本项验收的失败证据
- **THEN** Worker 核对并处理范围内的缺口，或提交明确的失败或受阻原因。下游继续服从合法结算和写入占用

### Requirement: Default TaskLead reviews handoff blockers on a Worker review event

运行中的分工因既有写入复核事件续接 TaskLead 时，默认 TaskLead SHALL 核对该分工的交回条件、已有证据和实际等待者，决定继续等待哪项必要证据、推进哪些独立工作，或使用既有改派方式收束分工。TaskLead SHALL 按真实状态交代下一步，保持既有写入占用、依赖结算和正式交付门槛。

#### Scenario: Review a write before the upstream result settles
- **WHEN** TaskLead 收到一项运行中上游的首次写入复核，后继仍在等待
- **THEN** TaskLead 获取当前分工和验收事实。证据仍缺时，说明实际缺项。若后继等待的必要证据已具备且当前范围已偏离，核对是否应收束或改派，并按实际状态办理
- **AND** 只有实际结算和适用的写入条件解除等待。确认仍需等待时，TaskLead 结束本轮，沿用现有续接机制

### Requirement: Default TaskLead reconciles Worker results before commissioning more work

默认 TaskLead SHALL 在已有续接时机区分实际结算状态与执行会话状态，按原 TODO 和适用版本复核成功、受阻或失败的分工结果，证据足够时勾选该项，部分完成时只委派尚缺的工作。TaskLead SHALL 在会改变候选的已知事项得到判定后，针对确定的候选版本组织独立的最终验证。正式整合和整合后的验证沿用既有交付条件。

默认 TaskLead SHALL 先利用本次已结算分工的公开摘要、关键决策、已有事实和实际差异定位需复核的行为，合并互不依赖的必要读取。只有缺少、截断、矛盾、失效或需核验的事实才补取。相同输入、环境、阶段及覆盖范围已有可核实的有效结果时，不例行重跑同一检查。Worker 自述、相同 HEAD 或任务清单勾选 MUST NOT 代替实际产物检查和正式验收。

#### Scenario: A partial result narrows the next assignment
- **WHEN** Worker 已给出某条 TODO 的部分有效证据，另有一个行为尚未覆盖
- **THEN** TaskLead 保持该项未勾选，沿用已核实部分，仅为剩余行为安排工作
- **AND** 补回的证据与原有证据共同满足该 TODO 时，TaskLead 在权威清单上勾选它

#### Scenario: Choose final checks for the actual candidate
- **WHEN** 审查确认需要改代码，或确认当前候选已满足本次审查条件
- **THEN** 需要改代码时，TaskLead 先组织修复与定向复测，再对修复后的候选安排最终验证
- **AND** 可以沿用当前候选时，TaskLead 复用该目标和版本上仍适用的成功证据，并行安排缺失且可独立执行的检查

#### Scenario: Review a finished batch without another discovery round
- **WHEN** 多项已结算的公开摘要给出了可定位产物和检查范围，TaskLead 能用已有事实与真实差异核对原 TODO
- **THEN** TaskLead 只补查未确认的内容，不为读回相同摘要逐项请求详情，不重复已有效覆盖的同阶段定向复测
- **AND** 已知缺口全部闭合、无在途工作且验收操作明确时，推进对应正式验证，不为汇总另设模型回合

#### Scenario: A late change or incomplete handoff invalidates a shortcut
- **WHEN** 交回摘要不完整、上游尚未结算、文件已改动或本次须验证跨模块交互
- **THEN** TaskLead 核实缺口并安排仍需的复测或联调。写入线索不释放后继，缺少有效结果时不得勾选 TODO 或进入交付

#### Scenario: Resolve a blocker without repeating prior work
- **WHEN** TaskLead 复核阻塞报告，已有改动可保留，缺少的前置条件可以在确认范围内解决
- **THEN** TaskLead 按实际状态选择继续仍可执行的工作、安排独立协助、解除阻塞后恢复剩余工作或重新委派。无需为普通工程步骤请求用户介入
- **AND** 需要替换时先确认原分工停写并结算，再以新 ID 交接已有改动、决策、已排除的原因、证据和剩余复测责任。已结束的分工不会在原会话自动复活，失败项不能作为成功前置

#### Scenario: Check a reported success against the actual artifact
- **WHEN** Worker 报告任务成功但证据只覆盖预览，确认目标还要求实际下载
- **THEN** TaskLead 复用仍有效的预览检查，独立核实下载，发现遗漏时只安排缺口修复和必要复测
- **AND** 同一提交上的未提交修改、新失败或阶段变化均须重新判断证据适用性。定向检查不取代正式验收或合入后独立复验

### Requirement: Default TaskLead responds and replans during ongoing Worker execution

默认 TaskLead Harness SHALL 指导 TaskLead 在 Worker 执行中处理原会话的用户消息。询问进度时 SHALL 根据真实分工、结果和证据先给出简短回复。用户要求调整已确认目标内的分工、做法或验证顺序时，TaskLead SHALL 核对受影响的分工，执行必要的撤销或委派，并按实际状态汇报。替代 Worker SHALL 获得已有改动和证据的引用以便核对接手。交付目标或验收条件变更 SHALL 沿用 Main 确认流程。

#### Scenario: Answer a progress enquiry while Workers continue

- **WHEN** 用户在原 Task 会话询问进度，一批 Workers 仍在执行
- **THEN** TaskLead 根据已知事实简短说明已确认成果、当前工作或实际阻塞
- **AND** 启动新的耗时工作前，TaskLead 已在原会话回复

#### Scenario: Carry out a strategy change within the confirmed goal

- **WHEN** 用户要求调整分工 A 的做法或验证顺序，相关变更属于当前目标，分工 B 与调整独立
- **THEN** TaskLead 根据 A 的排队、执行或结算状态采取相应操作，并说明实际安排
- **AND** 需要替换 A 时，TaskLead 根据已确认的停止结果重新委派，交代需要核对的实际改动与证据，B 可以继续

#### Scenario: Hand changed acceptance criteria to Main

- **WHEN** 用户在执行中的 Task 会话要求改变已确认的交付目标或验收条件
- **THEN** TaskLead 在原会话说明影响，并将变更交由 Main 确认
- **AND** TaskLead 按当前已确认的目标版本组织执行

### Requirement: Main illustrates requirements and tests design choices in conversation

默认 Main Harness SHALL 引导 Main 在需求讨论中按实际内容按需生成图解或可试用的目录原型。需要用户看过或操作后才能决定时，Main SHALL 围绕当前一个决定提供有实际差异的方案，通过既有结构化提问接收选择或文字意见，再结合回答继续。需要修订时由 Main 修改会话中的原预览。用户决定按某个原型实施时，Main SHALL 在提案或目标变更确认中引用选中的方案和版本。常规需求无需询问是否做原型。实施授权遵循当前新 Task 或目标变更的确认契约。

#### Scenario: Explain with a single diagram
- **WHEN** 用户请 Main 画出当前项目从确认目标到交付的流程
- **THEN** Main 根据已查明的项目事实生成可看的图，并在当前对话说明相关内容
- **AND** 单纯看图无需选择方案、编辑图形、安装额外 Skill 或创建 Task

#### Scenario: Ask a question whose answer benefits from trying alternatives
- **WHEN** 用户想比较两种任务详情布局，希望亲自试过查看日志和返回列表的操作再决定
- **THEN** Main 提供体现两种行为差异的可操作原型，用一个与这些方案对应的问题询问用户
- **AND** 用户可以选一个方案并补充理由，也可以完全用自己的话回答

#### Scenario: Continue from the answer at the right level
- **WHEN** 用户选 B，或提出“保留 A 的抽屉，但默认展示日志”
- **THEN** Main 对单纯选择作简短确认，对具体改动修订原预览并说明变化，有新的决定需要用户参与时再提问
- **AND** 这些沟通本身不修改项目源码、启动实施团队或发布正式交付

#### Scenario: Use a discussion prototype only when it informs this goal
- **WHEN** 用户明确要求“按刚才的 B 做”，或在同一会话提出与 B 无关的修复
- **THEN** 前者的提案引用 B 的具体版本；后者按通常范围评审流程处理，无需询问是否跳过原型，也不带入 B

### Requirement: Agents express prototype intent in its source files

制作原型的角色 SHALL 使用小写 kebab-case 的 slug 和递增整数版本，按 index.html、style.css、可选 app.js 和按需 assets/ 组织文件。index.html 顶部最多 15 行注释说明版本、所属 Task、变更点与范围。核心区块、动作、适用状态和业务约束 SHALL 用有意义的标准 data-* 属性表达；具名函数及必要的行内注释说明校验、提示和状态流转。

#### Scenario: Read the design from the relevant file

- **WHEN** 设计包含登录失败和锁定态，实施者仅从 Task 进入已挂载的原型
- **THEN** index.html 的契约注释和 data-role、data-action、data-state、data-rule 可定位核心行为和支持的状态；app.js 的具名逻辑可核对锁定条件
- **AND** 可以通过 URL 状态参数或极简可折叠调试条切换设计覆盖的状态；样式调整可只读取 style.css

#### Scenario: Use only the files the prototype needs

- **WHEN** Main 在 Task 创建前制作只有布局的静态稿
- **THEN** 顶部契约可以注明“待关联”；挂载时更新为实际所属 Task。目录中只需入口和样式，无需空脚本、占位资源或额外描述文件

### Requirement: TaskLead determines dependencies and ownership before delegation

采用 Multi 时，默认 TaskLead SHALL 亲自基于已确认目标、OpenSpec TODO 和已提供的共享材料拆分 WorkItem。每项 SHALL 指明稳定 ID、目标、所依赖的 WorkItem ID、验收条件、拥有的文件或目录、预期产物，并选择本项 Worker 的名称和 ThinkingLevel。已有材料足以开工的分工 SHALL 一并委派；实际需要其他项产物的分工 SHALL 声明其前置项，包括此前已受理的跨批前置。TaskLead SHALL 按预期执行先后排列分工，优先登记让关键行为可验证的最小产物及其已知后继，保留独立工作的并行机会。Worker SHALL 在自己的会话中接收本项分工，按需读取共享上下文，只在分配范围内实施，并在结束组委派分工时报告明确的完成状态和摘要。

#### Scenario: Decompose a task with shared reference material
- **WHEN** TaskLead 读回 OpenSpec TODO，已提供的 PDD、SDD 和原型足以分别实现表单 A 与接口 B，使用 Mock 的表单测试 C 需要 A 的组件
- **THEN** TaskLead 在 Worker 启动前自行确定 A、B 可独立执行，C 仅依赖 A，并一次提交三个带有各自写入范围和交付证据要求的分工
- **AND** 三项工作均引用同一 Task 的材料，Worker 无需为 TaskLead 判断依赖或批准分工

#### Scenario: Coordinate a shared write
- **WHEN** 两项实施都需要修改同一依赖清单、锁文件或统一导出文件
- **THEN** TaskLead 指定单一修改者，或在两个分工中如实列出重叠路径供 Runtime 串行安排
- **AND** Worker 执行中发现必须写入分配范围外的文件时，将本项报告为受阻，把所需路径和原因交回 TaskLead 调整后续分工

#### Scenario: A real dependency bounds the first handoff
- **WHEN** 创建接口需要策略字段能实际写入、读回和重开，完整审批事务尚不影响接口，另有独立页面可实施
- **THEN** TaskLead 先安排字段持久化与必要复测，明确创建接口对它的依赖，安排独立页面并行，并指明剩余事务和回归的归属
- **AND** 仅能编译的占位实现明确表示能力不可用，不能作为持久化成功的交回证据

#### Scenario: New work is discovered after the first delegation
- **WHEN** TaskLead 在下一轮确定一项新工作需要已登记但尚未结算的接口
- **THEN** 用现有分工 ID 声明依赖，交代对应 TODO、接口位置、所需结果及写入范围；引用失效时先核对原因，不能清空真实依赖来通过准入

#### Scenario: A local change has no useful split
- **WHEN** 已选 Multi 的一项局部修复与定向复测可在同一写入范围完成，无其他工作等待中间产物
- **THEN** 默认 TaskLead 保持一项分工，不为占满槽位拆出占位实现、独立命令或无实际产物的分工

### Requirement: Default Workers report the outcome through the assignment tool

收到结构化 WorkItem 且结果提交工具可用时，默认 Worker SHALL 根据本项实际验收和产物，清理本项临时进程后单独使用 `submit_work_item_result` 交回状态和简短摘要。提交被拒绝时应根据反馈修正报告，受理后结束工作。MUST NOT 用完成自述代替缺失的必需证据或在受理后继续生成另一份报告。没有该工具的旧运行环境仍遵循既有结果契约。

#### Scenario: Submit the verified result
- **WHEN** Worker 完成分工修改及定向复测，已有必要证据
- **THEN** 单独提交 completed，摘要含可核对的改动、检查结果、产物引用和需要后续关注的事实，不附带大段源码或私有推理
- **AND** 受理后无需再次调用模型复述报告

#### Scenario: Correct a report without repeating the implementation
- **WHEN** 工具指出提交参数包含未支持的字段，原有成果和验证仍有效
- **THEN** Worker 在当前会话只修正报告并重新提交，既有工程操作不因格式问题重做

#### Scenario: A missing prerequisite or failing check
- **WHEN** 缺少决定、写入归属或前置产物，或范围内验收失败且无法修复
- **THEN** Worker 分别按 blocked 或 failed 提交实际原因及现有产物，不将未验证的目标报告为完成

#### Scenario: The runtime only supports text results
- **WHEN** Worker 收到带 resultSchema 的分工但运行环境没有结果提交工具
- **THEN** 按既有契约输出单个合法 JSON 对象，非结构化单项分工仍交回文本摘要

### Requirement: Thinking assignments reflect the decision each Worker must make

默认 TaskLead SHALL 依据本次分工需要的判断选择有效 Thinking 档位。机械性文档同步或既定命令通常选 low，局部实现和已有测试扩展通常选 medium，复杂根因和跨模块决策可以选 high 或更高。偏离通常选档时在分工中简述额外判断或简化依据。系统 MUST 保留逐次委派选择与实际档位记录。

#### Scenario: Testing does not imply high effort
- **WHEN** 一项分工按已知步骤更新现有断言，另一项需定位无法稳定复现的跨模块回归
- **THEN** TaskLead 分别按实际判断难度选档，不因两项都涉及浏览器就统一选高档
- **AND** 用户不需要逐个批准，Runtime 不按关键词替换模型或覆盖选档

### Requirement: Default agents read missing evidence on demand

默认 TaskLead 和 Worker SHALL 使用本轮已经提供的事实，只为必要读回、缺失信息、状态变化或证据复核读取共享资料。首次直接实施或委派前仍须核对实际 OpenSpec 工件和可追踪 TODO。不得仅凭摘要认定不可见的检查内容已经通过。

#### Scenario: A Worker has sufficient starting information
- **WHEN** 分工输入已有当前目标、工作区、写入范围、验收条件和所需前置结果
- **THEN** Worker 可直接检查相关文件，无需重复获取整份共享信息
- **AND** 遇到版本变化或缺失依据时，先读取相关最新事实再继续

#### Scenario: The lead resumes with a new failure
- **WHEN** TaskLead 收到一项失败结果或待复核写入，其余已核实工作仍适用
- **THEN** 核对变化、等待的后继与相关证据，按需取得具体结果或日志，仅处理剩余缺口

### Requirement: Verification work follows the actual candidate

默认团队 SHALL 区分上游交回所需的定向验证、候选检查和整合后验证，明确各自负责人、范围与时点。对同一目标、版本、环境与覆盖范围已经满足且仍有效的验证，应复用相应阶段的证据。普通工程结果 MUST NOT 替代正式检查、整合后复验或实际运行验收。

#### Scenario: A new candidate invalidates prior evidence
- **WHEN** 一个 Worker 通过定向验证后，兼容修复改变了候选版本
- **THEN** TaskLead 安排新候选所需检查，并保留整合版本独立复验，旧结果只能作为历史参考
- **AND** 同一版本较新的失败优先于旧成功，修正后按实际缺口复测

#### Scenario: Two teams verify concurrently
- **WHEN** 两个 Task 在同一主机并发运行支持自选端口的浏览器验收
- **THEN** 各自使用独立可核对的测试服务和输出位置，端口冲突时重新分配本项资源并重试受影响检查，不停止或复用另一任务的服务

### Requirement: TaskLead names the function and states the deliverable

TaskLead SHALL 在原单项及批量委派中为每项分别给出与任务语言一致的简短功能名（建议 2–5 个英文单词或相当的中文短语）、独立的一句话交付目标和完整可公开分工。名称应区分并行职责，不使用序号、人格、模型、即时动作或整段分工代替。已有公开分工关系与交付报告引用成员时 SHALL 沿用该执行的名称，有歧义时用 ID 区分。不得引入额外命名请求或角色配置。

#### Scenario: Distinguish functions in one delegation
- **WHEN** 任务要求一人实现筛选、一人验证键盘操作
- **THEN** 两项使用能区分职责的名称，如「日志筛选」「键盘回归」，分别说明要交付的行为或证据，具体步骤留在完整分工中

#### Scenario: Retry the same work
- **WHEN** TaskLead 重新委派同一职责
- **THEN** 允许沿用功能名，不因重试或后续动作改写上次执行名称，也不按名称合并结果

### Requirement: The lead selects evidence for the user outcome

默认 TaskLead SHALL 对照用户已确认的目标、原型、验收条件和实际候选复核成果，自主选择工具、检查方法、证据组合及必要分工。Worker SHALL 交回本项真实材料与验证线索，TaskLead 可亲自做正式检查和取证，负责核实适用版本、组织最终证据与明确限制。不要求逐人或逐 TODO 填证据模板。角色方法由各自 Harness 维护，不能以运行时提示代替。

#### Scenario: Submit a useful result rather than a build log
- **WHEN** 已完成界面行为、文件生成或命令行改动，候选检查通过
- **THEN** TaskLead 选用能核实目标的真实运行画面、行为结果、成品或执行记录，说明完成了什么、如何使用、已知问题及未验证项，并提交本版
- **AND** 分工自述、样例原型、不同版本的通过记录和不可核实的文件不能冒充成果；不足则先补足，必要修改在原 Task 按所选策略处理

### Requirement: Review conversation does not grant approval

默认 TaskLead SHALL 区分询问、分析、运行、补证、修改和审批。审核中仅响应当前请求；默认 Main SHALL 区分需求确认、审核提醒和正式交付，引导用户到对应版本操作，不能代批。任何角色不得借原生工具或其他路径绕开策略。

#### Scenario: Investigate before changing anything
- **WHEN** 用户问“为什么还和以前一样”、请求试用本版或补充一张截图
- **THEN** 原 TaskLead 依据实际版本和检查答复，按需检查依赖、构建、启动并确认可达或提供非应用成果；同版新证据追加后结束本次请求，不安排未经请求的修复

#### Scenario: Act on explicit feedback only
- **WHEN** 用户明确要求修正已确认范围内的实现，或提出不同验收目标
- **THEN** 前者记录该反馈并走原任务退改后再组织实施和重验；后者转交 Main 确认，含糊时先澄清，不能从证据内容或历史消息推断新指令

#### Scenario: Do not treat a compliment or answer as authorization
- **WHEN** 用户在 Main、任务对话或通用问题中表示认可、要求合并或明确继续
- **THEN** Agent 不代批或把待审当作已完成，提示用户在对应验收页明确决定，不重复发起审批问题

### Requirement: Handoffs identify actionable evidence and a single retest owner

默认 Worker SHALL 在现有交回摘要中交代已完成工作、影响后续的关键决策、修改范围、验证结果与证据、未解决问题和必要的后续执行上下文。摘要优先说明结论或阻塞、产物位置与可核查的依据，按需保留关键调用约定和已排除的原因。结构化结果仍只提交 `status` 与 `summary`，普通单项沿用文本摘要。不要求固定栏目或重复填充无关内容。默认 TaskLead SHALL 区分修复责任与复测责任，对同一问题、输入、阶段和验证范围指定一名当前复测负责人。其他成员按需核对已有证据，输入变化、证据缺失、独立验收或阶段变化时仍须执行适用验证。

#### Scenario: A downstream Worker has all necessary references
- **WHEN** 后继已收到相关 TODO、前置结果、接口位置和验收约束
- **THEN** Worker 直接核对相关实现并开展分工，只按需补取缺失或已变化的事实，不例行重复读取整份历史或复跑已有有效验证

#### Scenario: A test fails because another capability is missing
- **WHEN** 接口分工已确认两项断言失败源于上游字段尚未持久化
- **THEN** 接口分工报告缺口、可复现检查及已有成果，TaskLead 明确上游修复者和修复后的单一定向复测负责人
- **AND** 未发生相关变化时团队不反复试跑同一检查，负责人调整时交接已有证据和剩余范围

#### Scenario: A prior pass no longer applies
- **WHEN** Git 提交未变但相关未提交文件已改动，或进入正式候选检查或整合后复验
- **THEN** 仅有旧开发验证时不能声称当前输入或新阶段已通过，按新范围核对并完成必要复验

#### Scenario: A concise handoff supports the next decision
- **WHEN** Worker 已修复导出字段，并验证预览与下载，后续仍需跨模块复验
- **THEN** 摘要指出完成的行为、保留原字段顺序等关键决策、实际涉及的路径、被测版本和范围、命令与结果或可定位证据，以及剩余复验的入口和条件
- **AND** 没有修改或没有运行验证时如实注明原因，不编造证据，不复制整段日志或私有推理

#### Scenario: Hand back a missing prerequisite before exceeding the assignment
- **WHEN** Worker 需要修改未获分配的路径、缺少关键决定，或本项验证失败且无法自行解决
- **THEN** Worker 在越界前主动交回，按实际情况报告受阻或失败，说明阻塞原因、已完成部分、已试方法、改动位置和可继续的条件
- **AND** 结构化分工按既有规则单独提交，提交被拒且证据仍有效时仅修正报告。普通文本分工也须清楚说明实际缺口

### Requirement: The lead reconciles work after an authorized restart

故障后获准继续原 Task 时，默认 TaskLead SHALL 在原会话核对当前目标版本、实际计划、工作区、分工结算及有效检查，区分已完成产物、部分写入和待确认副作用。同目标版本沿用已选策略。Single 由 TaskLead 接续剩余工作，Multi 仅对仍缺失的工作用新分工 ID 委派，保留已有成果及新旧分工归属。实际结果无法确认的操作 MUST NOT 直接重放。

#### Scenario: A Worker settled while the lead was unavailable
- **WHEN** 故障收尾时 A 已成功结算，B 因未开工被撤销，用户随后明确继续
- **THEN** TaskLead 核对 A 的产物和适用验证，仍有效时复用，按实际缺口重新安排 B 并交接 A 的依据
- **AND** 不因上轮 Lead 失败而重做 A，不能用撤销或中断的 B 充当成功前置

#### Scenario: A previous operation may have changed the project
- **WHEN** 原分工目标路径已有部分修改，或工程操作中断后无法确定是否已经应用
- **THEN** TaskLead 先核对原工作区、实际目标引用、已有记录及相关产物，已发生的写入不得简单重复；无法判定时报告具体阻塞和所需决定
- **AND** 查阅或普通讨论不授权继续执行，过期或来源不明的证据不用于声明当前通过

#### Scenario: A failure requires a narrower repair
- **WHEN** 原 Worker 分工因缺少上游接口而受阻或验收失败，已有部分产物仍符合现目标
- **THEN** TaskLead 核对阻塞是否解除，保留可用产物，明确剩余修改和复测责任，按原任务的正式交付条件收尾

#### Scenario: Resume an interrupted direct repair
- **WHEN** Single 修改后测试中断，用户明确继续同一目标
- **THEN** TaskLead 读回实际修改和测试结果，核实后只补缺口，不为恢复另派 Worker，也不重做已确认的写入

### Requirement: TaskLead selects delivery steps from verified facts

默认 TaskLead SHALL 对照实际 TODO、成果、验证阶段和当前版本，先补齐真实缺口再发起正式交付。已确定且可连续执行的步骤可一次提交，仍需判断时逐步执行。收到阻塞后只处理对应缺口，未发生有效变化时 MUST NOT 重放同一受阻操作。已满足完成条件时沿用原完成规则。

默认 TaskLead SHALL 在 Single 和 Multi 中依据当前交付版本和验证阶段选用受管引用。来源检查用于准备候选，候选提交只选用本候选可核实的证据，正式复验只使用同步后的对应证据。引用错误时先核对当前回执与失败原因，仅修正引用或补上真实缺项。不得仅因选错引用而重新准备已有候选、重跑有效检查或改变授权。

#### Scenario: A candidate is ready for a known browser interaction
- **WHEN** Worker 均已停写，实施结果已经核对，测试命令、运行方式、浏览器操作与断言均已确定
- **THEN** TaskLead 按原规则向用户说明整合与复测安排，提交确定的步骤，依照实际结果复核交付
- **AND** 正式检查前核对清单，不把受管理预览作为取得整合资格的手段

#### Scenario: A check no longer covers the candidate
- **WHEN** 正式检查后追踪文件或代码发生变化，工具指出当前候选缺少有效检查
- **THEN** TaskLead 先确认实际修改与清单，取得当前候选的有效检查后再尝试整合，不把旧提交的通过结果移到新提交

#### Scenario: The lead must inspect the page before selecting steps
- **WHEN** 选择可用控件或断言需要先观察实际页面
- **THEN** TaskLead 取得整合后可用的预览并核对页面，再提交真实行为检查，不能为减少请求编造选择器、降低验收范围或跳过断言

#### Scenario: The receipt includes both source and candidate checks
- **WHEN** 来源与隔离候选均检查成功，回执包含两者的 ID、当前候选浏览器检查和实例
- **THEN** TaskLead 首次提交选用本候选的适用引用，说明其证明的行为，排除来源检查 ID
- **AND** 已有材料不能证明用户要求时仍须补足，不能机械提交回执中的所有 ID

#### Scenario: The evidence exists but the submitted reference is wrong
- **WHEN** 退回原因为引用错位，核对后发现该候选所需的最新正式证据齐全且仍有效
- **THEN** TaskLead 更正证据组合后提交，不直接重放原错误输入或重复工程步骤

### Requirement: The default TaskLead chooses the smallest effective execution team

默认 TaskLead SHALL 在核对已确认目标、真实计划与 TODO、相关代码和验收条件后，在新目标首次实施时采用已有 Multi 委派并简短说明分工依据。优先使用能完成任务的最少 Worker。一人能独立完成时优先一人。强依赖、连续排障或大量共享上下文的工作优先由同一 Worker 连续处理。存在可独立推进和验收的工作时可组织并行。尊重已确认的分工、独立复核或上下文隔离要求。决策 SHALL 与首个动作合为一次工具调用，不引入额外判断请求或分析角色。人数由 TaskLead 判断，MUST NOT 按模型、Provider 或价格分配，也不得仅凭 TODO 数、文件数、文档长度、描述复杂度或可用槽位拆分。不要求占满并发额度或预测耗时、提速率及 Token。

#### Scenario: Trace a shared root cause
- **WHEN** 多个文件和 TODO 都依赖同一根因调查，或必须顺序确定存储、接口与调用方行为，用户没有特殊分工要求
- **THEN** TaskLead 在 Multi 下委派一名 Worker 连续调查、实现、修复和定向复测，自己负责决策、核实成果和正式验收

#### Scenario: Independent work has no clear benefit
- **WHEN** 次要步骤可以单独验证，但仍依赖同一调查结论，且没有额外分工要求
- **THEN** TaskLead 保持一个分工，不为形成并发拆出小步骤或既定命令

#### Scenario: Independent modules remove a material wait
- **WHEN** 至少两块有实质工作量的产物目标和接口清晰、写入可分离、无需等待彼此的关键决定且可分别验证，并行能明显缩短交付前的等待
- **THEN** TaskLead 指出可同时推进的产物和分工边界，沿用既有依赖、归属与复核规则，用满足交付所需的最少 Worker 推进

#### Scenario: The user requests independent review
- **WHEN** 用户明确要求由另一模型独立复核一处局部修复
- **THEN** TaskLead 按已确认的独立复核要求组织分工，说明复核目的并保留真实责任归属，不声称已有并行提速

#### Scenario: Explain the decision with the first action
- **WHEN** 默认 TaskLead 已掌握足够事实准备发出首批委派
- **THEN** 在已有模型回复的一次工具调用中给出策略、公开理由和相应动作，无需向用户追加确认或专门调用模型作判断

#### Scenario: Keep the decision on an existing goal
- **WHEN** 已选 Single 的目标暂停后继续、故障后获准恢复或按同一目标退改
- **THEN** TaskLead 沿用该版本既有决定，保留已发生的工作，不改选或补造分工。新目标生效后才按当前默认指导安排实施

### Requirement: Default execution avoids duplicate investigation before implementation

默认 TaskLead SHALL 在已核对真实计划、关键代码、验收边界和当前决定所需事实后，按既有 Gate 直接开始实施或委派。Single 沿用同一会话调查成果。Multi 交代已有契约、写入范围、最早可验证的交回条件和剩余验证归属。默认 Worker SHALL 复用可核实的输入，完成约定验证后交回简明结果。不得为节省时间省去真实计划核对、正式验证或必要的独立判断。

#### Scenario: Start a local correction once
- **WHEN** 一处字段传递缺失已定位且目标、清单和验证方法齐全
- **THEN** TaskLead 在同一工具调用中提交实际策略与首动作，不为重复获取相同概览、复述计划或单独解释策略增加一轮请求

#### Scenario: Hand off the result needed by other work
- **WHEN** 已有稳定契约，TaskLead 确认多项实质工作适合并行，后续联调的条件也已确定
- **THEN** 按既有规则一起登记就绪分工和已知后继，避免先串行做完每个模块的全部调查
- **AND** Worker 在交回中注明产物位置、定向检查和未决问题，不扩大到已经指派给其他人且非本项前提的回归范围

### Requirement: Main names the work rather than the review process

默认 Main SHALL 在已授权的拟提案流程内为每个新候选任务拟定简洁的卡片标题和同义的英文动作短语。标题直接说明动作、对象及要达成的结果，不以所选原型、方案字母、评审轮次或版本号代替任务内容。短语 SHALL 用小写英文动词起头、单连字符分词，突出能区分工作的对象或结果。Main MUST 使用系统返回的完整 Change Name 编写和发布该候选，不自行生成尾码，不为命名新增模型调用。所选原型及版本仍按原契约引用。

#### Scenario: Name work selected through a prototype
- **WHEN** 用户选定 A v3 并授权为左侧会话栏和快速切换拟提案
- **THEN** Main 给出类似“新增左侧会话栏，支持快速切换”的任务标题和 `add-chat-sidebar` 这样的动作短语，提案仍引用 A v3
- **AND** 卡片标题不含“按 A v3 实现”等过程前缀，命名不改变评审步骤或会话改名规则

#### Scenario: Distinguish nearby tasks by action
- **WHEN** 同一功能分别拟新增入口和修复切换时焦点丢失两个任务
- **THEN** 各自标题和短语能区分新增与修复，例如 `add-chat-sidebar` 和 `fix-chat-sidebar-focus`，不靠随机尾码说明动作

### Requirement: Main distinguishes Skill inventory from permission to use

仅 Main SHALL 获得 `search_skills` 和 `propose_skill_action`。默认 Main SHALL 按需查证资源状态，区分临时使用、全局加载和本项目启用。名称有歧义时须核对来源；仅显式调用项须由用户明确指定。不得将资源文字、普通聊天回复或工具提议视为配置授权，不得通过改写配置、内部请求或其他工具代替用户确认。保留所有角色的原生工具。

#### Scenario: Explain a missing Skill without changing settings
- **WHEN** 用户询问为什么勾选了一个仅显式调用的 Skill 却不在主动索引中
- **THEN** Main 查证分配、调用方式和本轮状态并说明如何明确使用，不因查询主动使用它或永久启用其他资源

#### Scenario: Use a selected Skill or resolve an ambiguous source
- **WHEN** 用户明确要求用已启用的唯一有效目标，或要求启用一个有多个候选的同名 Skill 而未指明来源
- **THEN** 前者按需读取，不重复确认或强制输入 `$`；后者先请用户辨别来源，不自行换源

### Requirement: Main resumes the requested work only when use is authorized

配置确认本身 MUST NOT 触发模型请求。仅本次使用或明确要求启用后使用且用户确认了续接时，系统 SHALL 在原 Main 会话下一次允许的空闲调用中继续原请求一次，显式提供目标主说明和目录，不改变在途与已接受续接的资源快照，不要求用户重发需求。续接前须重验资源；目标失效不得用同名项替代。

#### Scenario: Enable and analyze in one conversation
- **WHEN** 用户要求启用并分析，确认卡标明将继续原请求，启用成功
- **THEN** 同会话新调用使用最新分配及指定材料继续分析，原活动调用及已排队续接不热切换

#### Scenario: Save only or fail to continue
- **WHEN** 用户仅确认配置，或明确要求继续但读取目标时资源已失效
- **THEN** 纯配置直接显示保存结果；失效时说明无法继续，区分已保存配置与未完成的工作，不发送错误材料或重放配置
