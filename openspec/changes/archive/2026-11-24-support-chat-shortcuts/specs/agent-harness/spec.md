# Spec Delta

## MODIFIED Requirements

### Requirement: Skills use native task-driven progressive loading

所选 Skills SHALL 复用 Pi 原生的名称、描述、路径与元数据语义。系统 MUST NOT 因选择某 Skill 就把其完整正文或整个 references 目录自动拼入系统提示。未显式调用时，Agent SHALL 在任务需要时通过原生读取能力加载正文及所引用的资料，并相对该 Skill 目录解析路径。系统 MUST NOT 新增任务分类器或按任务类型强制开关 Skill。Worker 与其他角色沿用同一按需机制。

用户在 Chat 显式引用的 Skill SHALL 按实际接收消息的角色清单解析。每个所选 Skill 的主说明及其目录信息 SHALL 进入该消息的模型输入。支持文件 SHALL 继续按需读取，并以同一项目副本中的 Skill 目录为基准。显式调用 SHALL 使用本轮输入，MUST NOT 写入常驻系统提示或修改角色的 Skill 选择。

#### Scenario: A coding Worker reads a review Skill when useful
- **WHEN** code-review 在 Worker 所选清单中，当前编写任务需要自检
- **THEN** Worker 可以自行读取该 Skill，不要求切换预设、重新分配权限或由用户逐次批准

#### Scenario: References stay lazy and relative paths remain valid
- **WHEN** Agent 仅发现一个所选 Skill，随后任务要求使用其 references/guide.md
- **THEN** 初始提示仅提供原生 Skill 索引信息，实际读取主说明与参考文件时，路径指向同一项目副本中的相应内容

#### Scenario: Explicitly invoke two available Skills in one message
- **WHEN** 用户在 Main 或 Task 的一条正文中选择该角色启用的两个 Skill
- **THEN** 两个主说明都随同一消息进入 Agent 上下文，各自的支持文件仍从各自目录按需读取
- **AND** 新一轮普通消息不因此新增常驻指令或改变角色可用清单
