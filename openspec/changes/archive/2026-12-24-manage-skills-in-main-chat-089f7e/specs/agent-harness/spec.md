## MODIFIED Requirements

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

## ADDED Requirements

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
