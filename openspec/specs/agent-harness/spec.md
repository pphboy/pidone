# agent-harness Specification

## Purpose

让维护者通过各角色对应的 Harness package 管理 Agent 的职责认知、行为原则及协作方法，使新建、恢复和特殊任务路径都使用明确选择的包，同时保留完整执行能力和既有用户、项目资源。维护包即可调整工作方式，无需在应用运行时代码中重复维护角色指令。

## Requirements

### Requirement: Roles select their own Harness package

系统 SHALL 为 Main、TaskLead 和 Worker 提供分别对应的默认 Harness package，并允许这三个角色选择各自主 Harness 来源。Harness SHALL 使用原生 Pi package 的本地、npm 和 Git 来源；主 Harness 与通用补充 packages SHALL 保持明确配置归属。所有 Worker SHALL 使用同一 Worker 角色的 Harness 与资源选择，实际分工由任务说明表达。选择一个角色的包 MUST NOT 将其他角色的常驻认知一起注入该 Agent。可用 Skills SHALL 服从该角色在当前项目对全局库的明确选择，包来源不自动扩大此清单。

#### Scenario: Create agents with different Harness packages
- **WHEN** Main、TaskLead 和 Worker 分别选择不同的有效 Harness package 并启动
- **THEN** 各角色使用自己的默认方法与独立会话，同项目创建的所有 Worker 使用 Worker 角色的 Harness
- **AND** 任一 Agent 不自动加载其他角色的 Harness 指令

#### Scenario: Keep supplemental resources when replacing a Harness
- **WHEN** 用户更换某角色的主 Harness，保留其补充 packages 和在当前项目已选择的全局 Skills
- **THEN** 新加载的 Agent 使用新 Harness，原有 extensions、提示模板和项目指令继续可用，Skills 仍限于该角色的项目选择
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

旧角色配置未声明主 Harness 时 SHALL 使用该角色的默认包，并保留模型、Thinking 与补充 packages 的既有归属。旧 skillPaths 和包内 Skill 声明 SHALL 保留原配置文本，但不绕过新的按项目保存的 Skill 选择；用户通过目录导入和角色选择明确启用所需内容。旧的空内联 prompt SHALL 按无补充内容处理；非空内联 prompt MUST 在对应 Agent 执行前明确报告迁移要求并指出配置位置，原配置内容 MUST 保留。迁入 package 后 SHALL 能正常加载，应用不再执行该内联行为入口。

#### Scenario: Read an existing default role configuration
- **WHEN** 已有配置未声明 Harness 且内联 prompt 为空
- **THEN** 对应默认 Harness 生效，模型、Thinking 和补充 package 的既有设置继续有效

#### Scenario: An existing role has custom inline instructions
- **WHEN** 用户启动仍包含非空内联 prompt 的角色
- **THEN** 系统明确指出需迁入 Harness package 的字段，保留原内容，不静默删除、不忽略后继续执行
- **AND** 用户将内容迁入包并更新配置后，相同角色可正常启动

### Requirement: Roles expose only their selected project Skills

Main、TaskLead、Worker SHALL 各自维护一份在当前项目所选的 PiDone 全局 Skills，空选择 SHALL 表示没有额外可用 Skills。所有 Worker SHALL 共用 Worker 角色的选择，MUST NOT 按代码编写、审查等分工建立 Worker 预设或在委派时选择另一套资源。未选择的用户、项目和包内 Skills MUST NOT 自动进入可用 Skill 清单。该范围 SHALL 限定资源发现，不将其表述为对完整文件工具的安全隔离。

#### Scenario: Workers share one selected set across assignments
- **WHEN** Worker 同时选择 implementation 和 code-review，TaskLead 分别安排编写代码与审查两个分工
- **THEN** 两个 Worker 拥有相同的所选可用 Skills，各自按任务决定读取内容，Main 和 TaskLead 的选择不变

#### Scenario: An installed but unselected Skill remains unavailable in the catalog
- **WHEN** 用户或项目目录中另有未分配 Skill，或者补充包声明了其他 Skills
- **THEN** 它们不自动进入该角色的可用清单；用户导入并为角色选择后才能作为该角色配置的一部分发现

### Requirement: Skills use native task-driven progressive loading

所选 Skills SHALL 复用 Pi 原生的名称、描述、路径与元数据语义。系统 MUST NOT 因选择某 Skill 就把其完整正文或整个 references 目录自动拼入系统提示。未显式调用时，Agent SHALL 在任务需要时通过原生读取能力加载正文及所引用的资料，并相对该 Skill 目录解析路径。系统 MUST NOT 新增任务分类器或按任务类型强制开关 Skill。Worker 与其他角色沿用同一按需机制。

用户在 Chat 显式引用的 Skill SHALL 按实际接收消息的角色清单解析。每个所选 Skill 的主说明及其目录信息 SHALL 进入该消息的模型输入。支持文件 SHALL 继续按需读取，并以同一全局副本中的 Skill 目录为基准。显式调用 SHALL 使用本轮输入，MUST NOT 写入常驻系统提示或修改角色的 Skill 选择。

#### Scenario: A coding Worker reads a review Skill when useful
- **WHEN** code-review 在 Worker 所选清单中，当前编写任务需要自检
- **THEN** Worker 可以自行读取该 Skill，不要求切换预设、重新分配权限或由用户逐次批准

#### Scenario: References stay lazy and relative paths remain valid
- **WHEN** Agent 仅发现一个所选 Skill，随后任务要求使用其 references/guide.md
- **THEN** 初始提示仅提供原生 Skill 索引信息，实际读取主说明与参考文件时，路径指向同一全局副本中的相应内容

#### Scenario: Explicitly invoke two available Skills in one message
- **WHEN** 用户在 Main 或 Task 的一条正文中选择该角色启用的两个 Skill
- **THEN** 两个主说明都随同一消息进入 Agent 上下文，各自的支持文件仍从各自目录按需读取
- **AND** 新一轮普通消息不因此新增常驻指令或改变角色可用清单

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

默认 TaskLead Harness SHALL 指导 Agent 在接收任务、继续执行及复核成果时，根据当前已确认目标、实际检查项和正式交付证据判断是否仍有待完成工作。全部完成条件满足时，TaskLead SHALL 调用既有完成工具提交真实摘要并结束该 Task 的工作，不再为填充流程而委派 Worker、重复检查或重复汇报。完成判断 MUST NOT 将无新动作、空的检查项列表或模型的完成自述当作目标已满足的证明。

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

默认 Main SHALL 对新实施需求开展 Explore，根据项目现状整理本轮变更、边界与必要的任务拆分，仅澄清会影响结果的决策。在当前范围获明确确认后，Main SHALL 为每个候选 Task 按项目 schema 亲自编写或修订实际 OpenSpec 规划工件，核对规格与可验证 TODO，再发布对应提案。Main SHALL 在会话所属的候选规划区内完成这些工作。角色职责 SHALL 由 Harness package 维护。

#### Scenario: Start discovery from a project change request
- **WHEN** 用户在 Main Chat 提出修改项目的需求或明确要求探索该需求
- **THEN** Main 调查项目、按需澄清并给出范围供用户审阅
- **AND** 范围清楚的小需求可直接总结，普通事实查询及现有服务操作按各自契约处理

#### Scenario: Author the proposal before creating a task
- **WHEN** 用户通过范围卡授权拟提案
- **THEN** Main 编写当前 schema 所需的工件和有内容的可验证 TODO，并发布该 change 的提案
- **AND** 仅采用与该提案相关且已选定的原型版本，工程实施由确认后的 Task 团队负责

#### Scenario: Keep or reconsider a reviewed scope
- **WHEN** 用户在第二轮修改提案中已确认范围内的细节
- **THEN** Main 修订并发布新的提案版本，供用户重新审阅
- **AND** 需求超出已确认范围时，Main 重新提交范围供用户审阅，再为新范围拟提案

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

默认 TaskLead SHALL 接收 Main 交接的已确认目标、验收条件、材料和已评审的 OpenSpec 计划。首次实施委派前，TaskLead MUST 在 Task Worktree 读回真实工件与可追踪 TODO，核对其覆盖已确认目标且有验证方式，据此组织 Workers 实现、测试和修复。计划粒度随实际工作调整，已确认范围内的正常委派自动继续。已有 Task 的计划补齐、续接修订和经确认的目标更新由 TaskLead 处理。

#### Scenario: Plan a multi-part change
- **WHEN** 用户从有效提案创建一个涉及多个可独立验收行为的 Task
- **THEN** TaskLead 读取由 Main 写好的计划及 TODO，并按实际清单委派实施
- **AND** Worker 的分工有可追溯的计划依据，Worker 发现范围或计划缺口时将事实交回 TaskLead

#### Scenario: Continue from an existing plan
- **WHEN** 同一 Task 续接时已有计划和部分验证结果
- **THEN** TaskLead 读取计划并按当前目标与证据复核，亲自修订有差异的部分，沿用仍然适用的任务项和成果

#### Scenario: Revise a confirmed goal
- **WHEN** Main 将用户已确认的目标变更交给同一 TaskLead
- **THEN** TaskLead 亲自更新受影响的规划工件并提交校验，Worker 依照生效的新计划继续实施

### Requirement: Default TaskLead selects Worker assignments from outstanding acceptance criteria

默认 TaskLead SHALL 从当前目标、实际 TODO 和已核实的证据中优先选择会影响后续交付的缺口。对可并行的就绪分工，TaskLead SHALL 组织同批执行，在每项说明中引用对应 TODO 的编号或原文、具体缺口和完成证据。局部修改在同一写入范围内可完成时，默认 TaskLead SHALL 优先由同一 Worker 负责实现、必要修复和定向复测。拆出串行分工时须指出真实依赖、写入冲突或独立验收需要。

对于有直接后继的分工，默认 TaskLead SHALL 在既有验收条件和预期产物中写清后继开工所需的产物及可核对的验证。TaskLead SHALL 为其余必需验证指明负责人和适用时点。若某项较广的验证确为后继开工的前提，委派 SHALL 说明该依赖。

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
- **WHEN** 悬停提示定位及相关的定向浏览器断言可以由一个 Worker 在同一授权范围完成，项目无独立复核要求
- **THEN** 默认 TaskLead 组织一个包含实现、定向回归和必要修复的分工，保持计划读回、最终复核、正式整合与验收
- **AND** 单纯运行既定构建命令无需另起一名串行 Worker

#### Scenario: Distinct work really needs coordination
- **WHEN** 旧版截图尚未取得就会因修改界面而失效，文档可独立编写，最终验收依赖修正版
- **THEN** TaskLead 说明基线与实现的先后要求，安排独立文档与基线并行，最终验收在修正版就绪后执行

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

默认 TaskLead SHALL 按原 TODO 和适用版本复核分工结果，证据足够时勾选该项，部分完成时只委派尚缺的工作。TaskLead SHALL 在会改变候选的已知事项得到判定后，针对确定的候选版本组织独立的最终验证。正式整合和整合后的验证沿用既有交付条件。

#### Scenario: A partial result narrows the next assignment
- **WHEN** Worker 已给出某条 TODO 的部分有效证据，另有一个行为尚未覆盖
- **THEN** TaskLead 保持该项未勾选，沿用已核实部分，仅为剩余行为安排工作
- **AND** 补回的证据与原有证据共同满足该 TODO 时，TaskLead 在权威清单上勾选它

#### Scenario: Choose final checks for the actual candidate
- **WHEN** 审查确认需要改代码，或确认当前候选已满足本次审查条件
- **THEN** 需要改代码时，TaskLead 先组织修复与定向复测，再对修复后的候选安排最终验证
- **AND** 可以沿用当前候选时，TaskLead 复用该目标和版本上仍适用的成功证据，并行安排缺失且可独立执行的检查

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

默认 TaskLead SHALL 亲自基于已确认目标、OpenSpec TODO 和已提供的共享材料拆分 WorkItem。每项 SHALL 指明稳定 ID、目标、所依赖的 WorkItem ID、验收条件、拥有的文件或目录、预期产物，并选择本项 Worker 的名称和 ThinkingLevel。已有材料足以开工的分工 SHALL 一并委派；实际需要其他项产物的分工 SHALL 声明其前置项。Worker SHALL 在自己的会话中接收本项分工，按需读取共享上下文，只在分配范围内实施，并在结束组委派分工时报告明确的完成状态和摘要。

#### Scenario: Decompose a task with shared reference material
- **WHEN** TaskLead 读回 OpenSpec TODO，已提供的 PDD、SDD 和原型足以分别实现表单 A 与接口 B，使用 Mock 的表单测试 C 需要 A 的组件
- **THEN** TaskLead 在 Worker 启动前自行确定 A、B 可独立执行，C 仅依赖 A，并一次提交三个带有各自写入范围和交付证据要求的分工
- **AND** 三项工作均引用同一 Task 的材料，Worker 无需为 TaskLead 判断依赖或批准分工

#### Scenario: Coordinate a shared write
- **WHEN** 两项实施都需要修改同一依赖清单、锁文件或统一导出文件
- **THEN** TaskLead 指定单一修改者，或在两个分工中如实列出重叠路径供 Runtime 串行安排
- **AND** Worker 执行中发现必须写入分配范围外的文件时，将本项报告为受阻，把所需路径和原因交回 TaskLead 调整后续分工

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

默认 TaskLead 和 Worker SHALL 使用本轮已经提供的事实，只为必要读回、缺失信息、状态变化或证据复核读取共享资料。首次委派前仍须核对实际 OpenSpec 工件和可追踪 TODO。不得仅凭摘要认定不可见的检查内容已经通过。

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
