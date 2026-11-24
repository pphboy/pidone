# Spec Delta

## ADDED Requirements

### Requirement: Chat file search uses the conversation workspace

文件候选 SHALL 基于当前会话的 Agent 工作目录。Main 使用项目目录。Task 使用其独立工作区，工作区尚未建立时沿用当前 TaskLead 的项目目录。候选 SHALL 返回工作区内 Git 已跟踪及未被忽略的未跟踪普通文件及其相对路径。工作区不可访问时 SHALL 报告搜索不可用，不切换到其他目录。

#### Scenario: Distinguish the Main and Task copies of a file
- **WHEN** Main 与已建立工作区的 Task 都含有同名文件，且 Task 工作区还包含一个未被忽略的新文件
- **THEN** 两个会话各自搜索其工作目录，Task 能找到该新文件，Main 不得到其他工作区的候选

#### Scenario: Keep file lookup inside the workspace
- **WHEN** 工作区中存在被忽略的未跟踪文件、指向工作区外的链接或 Git 元数据
- **THEN** 文件搜索不列出这些对象，也不通过链接返回工作区外内容

### Requirement: Chat Skill candidates use the effective role selection

Skill 候选 SHALL 仅来自该会话有效的项目 Skill 清单。Main 使用 Main 清单，Task 使用 TaskLead 清单。候选和提交校验 SHALL 沿用当前活动调用、初始化及续接的资源生效边界，空闲后的新调用采用当前设置。查询候选本身 MUST NOT 启动模型调用。

#### Scenario: Keep the accepted set while a reply is active
- **WHEN** 用户在 Main 仍有进行中调用或续接时保存新的角色 Skill 清单
- **THEN** 活动会话的候选和续接使用同一已接受清单，下一次空闲新调用可看到更新后的清单

### Requirement: Chat references reach the actual message recipient

系统 SHALL 在接受消息前校验已选文件和 Skill，并在与正文及已有附件相同的 Main 或 TaskLead 消息输入中交付引用。工作区文件 SHALL 作为供 Agent 按需读取的路径，显式选中的 Skill SHALL 按对应角色清单加载到该次输入。引用归属及内容 SHALL 随该消息进入现有续接或指令通道。

#### Scenario: Deliver a file and a Skill during ongoing work
- **WHEN** 已在进行中的 Main 或 TaskLead 收到一条带正文、文件标签、Skill 标签和有效附件的消息
- **THEN** 接收该消息的 Agent 通过已有续接或指令通道得到全部内容，可以读取正确工作区的文件，并在该次输入得到该 Skill 的主说明
- **AND** 引用随该条消息接受，其他会话不接收这些材料

#### Scenario: Reject an invalid or stale selected reference
- **WHEN** 已选文件删除、所选工作区已改变、文件路径越界，或 Skill 不再属于实际接收输入的角色清单
- **THEN** 服务端在记录消息前明确拒绝，返回可定位的引用和原因，既有会话及任务继续按原规则运行

#### Scenario: Keep references on apparent goal confirmation
- **WHEN** Main 有待确认目标，用户使用确认用语并附带一项已选引用
- **THEN** 该内容作为一条新的完整输入发送给 Main，不通过纯文字确认快捷逻辑丢弃引用或授权执行
