# Spec Delta

## ADDED Requirements

### Requirement: Worker surfaces display the adopted thinking level

Task 详情的 Worker Team SHALL 在每个 Worker 的模型信息旁直接显示 `Thinking: <level>`，使用该执行记录中保存的档位；查看档位 MUST NOT 额外打开单个 Worker 的详情。首页已有 Worker 头像提示 SHALL 包含相同的 Thinking 信息，并与详情使用相同执行数据。Worker 创建后，档位 SHALL 随成员信息自动出现，无需刷新页面或等待执行结束。`off` SHALL 如实显示；没有保存档位的历史 Worker SHALL 显示 `Thinking: 未记录`。展示内容 SHALL 仅包含档位元数据，MUST NOT 展示私有推理内容。

#### Scenario: A newly created worker exposes its level on the home page and in details
- **WHEN** 用户停留首页，系统创建一个记录档位为 `high` 的 Worker
- **THEN** 该 Worker 出现时，其头像提示包含名称、模型和 `Thinking: high`
- **AND** 打开对应 Task 并展开 Worker Team 后，该 Worker 的模型信息旁直接显示 `Thinking: high`，无需刷新或等待 Worker 结束

#### Scenario: Multiple workers retain their own levels
- **WHEN** 同一 Task 中两个 Worker 的记录档位分别为 `low` 和 `high`
- **THEN** Worker Team 及首页对应头像提示分别显示各自档位，不显示统一的 Task 档位或混入其他 Task 的值
- **AND** Worker 进入完成、暂停或失败状态后，其档位仍随该成员记录保留

#### Scenario: The adopted level differs from the requested level
- **WHEN** TaskLead 请求 `high`，但该 Worker 的模型执行记录采用的档位为 `off`
- **THEN** Worker Team 和首页对应头像提示均显示 `Thinking: off`，不显示 `high` 或“未记录”

#### Scenario: Existing worker history has no recorded level
- **WHEN** 用户查看没有保存 ThinkingLevel 的历史 Worker
- **THEN** Worker Team 和首页对应头像提示显示 `Thinking: 未记录`
- **AND** 原有名称、模型及状态仍可读取，不将档位猜测为 `low` 或 `off`

#### Scenario: The model emits private reasoning alongside public activity
- **WHEN** Worker 执行同时产生档位元数据、公开活动和私有推理
- **THEN** Worker 上可显示档位，公开活动继续按既有规则展示，私有推理不进入界面或公开执行事件

### Requirement: Home task cards display execution logs at their actual arrival rate

首页 Task 卡片 SHALL 在团队头像与进度之间的既有位置显示单行执行日志，包含实际执行者的头像、名称、可读动作或最新公开输出摘要及事件发生时间。卡片 SHALL 随所属 Task 的真实公开事件到达而更新，无需打开详情或手动刷新，并在对应调用结束前显示已经产生的内容。同一动作的输出增量 SHALL 更新当前内容，新动作 SHALL 按实际发生顺序向上滚入；展示 MUST NOT 等待固定播放间隔、排队播放过时内容或循环播放旧日志。日志数量或内容长度 MUST NOT 使卡片持续增高；用户 SHALL 能从该卡片进入对应 Task 详情查看可用的完整公开记录。

#### Scenario: Tool output reaches the home card before the command exits
- **WHEN** 用户只停留首页，一条仍在运行的命令先输出第一段内容，随后输出第二段内容
- **THEN** 所属 Task 卡片在命令退出前随两次公开输出到达而更新摘要，并保留正确的执行者和时间
- **AND** 不把内容等到调用完成后才一次性显示，也不增加固定的轮播等待时间

#### Scenario: A different agent starts the next action
- **WHEN** TaskLead 的公开动作之后出现另一个 Worker 的新动作
- **THEN** 新动作在该 Task 卡片的单行位置向上滚入，头像和名称随实际执行者切换
- **AND** 其他 Task 的日志和团队信息不受影响

#### Scenario: No new public output exists
- **WHEN** 执行暂时没有新公开内容，或 Task 已暂停、完成或失败
- **THEN** 卡片停留在最后可用的真实记录，不自行滚动或循环旧记录
- **AND** 尚无执行记录时显示真实空状态；之后实际到达的结束、失败或停止结果仍可如实显示

#### Scenario: Long or rapidly arriving output remains a compact preview
- **WHEN** 运行中的 Task 产生长输出或连续快速更新
- **THEN** 卡片保持单行可读摘要并跟随最新实际内容，不因等待旧动画或播放队列而落后于当前事实
- **AND** 用户进入同一 Task 详情后能读取对应的可用公开记录，不将单行截断视为删除记录

### Requirement: Worker Team keeps member information readable

TaskDetails 的 Worker Team SHALL 保留默认折叠及实际人数提示，展开后以成员行为单位清晰展示头像、名称、模型、ThinkingLevel、状态和复制 Worker ID 的入口。头像 SHALL 位于左侧，名称、模型与 ThinkingLevel 位于中间，状态与复制 ID 位于右侧；名称 SHALL 是主要信息，长名称或模型信息 SHALL 可以换行且不遮挡档位与操作。团队内容 SHALL 独立滚动，保留成员历史，并在当前支持的桌面视口为已展开的执行日志保留可见空间。

#### Scenario: A long model name is displayed with the worker's level
- **WHEN** 用户在当前支持的桌面视口展开包含长名称或长模型标识的 Worker Team
- **THEN** 用户能读到成员名称、模型和 ThinkingLevel，并能识别状态和使用复制 ID 入口
- **AND** 成员信息不横向挤出容器或覆盖相邻内容

#### Scenario: A large team is inspected alongside the running log
- **WHEN** Worker 数量增加，用户展开并滚动团队成员列表
- **THEN** 滚动限制在团队区域，执行日志仍有可见空间，已完成或暂停的成员仍能查询
- **AND** 团队人数、成员身份和卡片中的成员记录保持一致

## MODIFIED Requirements

### Requirement: Execution log entries identify their actual agent

每条 Task 执行日志 MUST 在第一行的头像之后依次展示 **Agent Name、MSG TYPE、时间**，下一行直接展示可读的动作、公开消息或结果的简短内容；已经产生的最新公开输出摘要 SHALL 在对应调用结束前可见。Agent Name 和头像 SHALL 来自实际执行者，与该执行在 Worker Team 及首页卡片中的身份保持一致；TaskLead 动作显示其实际名称和头像，Runtime 自身的动作显示 `Runtime` 及系统图标。无法确认执行者身份的历史记录 MUST 使用中性占位并明确未知归属，不编造成员。用户 MUST NOT 为识别执行者或阅读基本动作而逐条展开日志。TaskDetails 的执行日志列表 SHALL 默认展开，每条日志的“执行详情” SHALL 默认折叠；当前记录可用的完整命令、长输出、模型和执行 ID SHALL 保留在可展开的详情内。新的日志和输出 MUST NOT 自动撑开已折叠的执行详情。

#### Scenario: Multiple agents perform different actions
- **WHEN** TaskLead 委派工作，命名为 Frontend Developer 的 Worker 读取文件，另一个 Worker 执行测试
- **THEN** 各条日志分别显示实际执行者的头像与 Name，后接消息类型和发生时间
- **AND** 每条日志下面直接可见对应动作和可用的简短公开输出，不把所有动作归为同一个 Agent

#### Scenario: Runtime performs a system action
- **WHEN** Runtime 自身建立工作区或记录 Task 状态变化
- **THEN** 该日志显示 `Runtime` 及系统图标，不伪装成某个 Worker

#### Scenario: Existing history cannot identify its actor
- **WHEN** 一条历史执行日志缺少可确认的 Agent 身份
- **THEN** 界面显示中性占位和未知执行者说明，不将其关联到猜测的 Worker 头像或名称

#### Scenario: Execution details remain collapsed while output arrives
- **WHEN** 用户打开 TaskDetails，随后运行中的调用持续产生公开输出
- **THEN** 日志列表默认可见，各条执行详情默认折叠，头像、名称、类型、时间、动作及最新公开输出摘要仍可见并更新
- **AND** 新内容不自动展开详情，也不把整段长输出默认铺满列表

#### Scenario: The user expands a log entry
- **WHEN** 用户主动展开某条日志的“执行详情”
- **THEN** 该条记录可用的完整公开命令、输出及模型和执行 ID 可读取
- **AND** 更新其他日志不会重置用户已经打开的详情，私有推理和凭据仍不可见
