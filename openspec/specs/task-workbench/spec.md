# task-workbench Specification

## Purpose

以现有 HTML 原型的视觉和交互为参考，提供能够操作真实 Main 会话和 Task 的 Web 工作台。使用户在熟悉的 Chat、看板、详情和任务演进中看到实际工作进展，明确每个动作的操作对象，并从原会话获得可运行的交付成果。

## Requirements

### Requirement: Reference-based workbench reflects real objects

Web UI SHALL 参考 v31 原型实现悬浮 Chat、Session 列表、三列 Task 看板、详情及独立任务演进入口。Layer 和 Scope SHALL 作为内部组织结构，不为其增加管理页面。界面 MUST 使用真实服务端记录，不将原型演示任务、假进度或假日志作为真实执行数据。

#### Scenario: Open an unused workbench
- **WHEN** Server 尚未创建任何 Task
- **THEN** 看板展示真实空状态，用户通过 Main Chat 开始讨论和确认目标，而不是看到原型预置的运行任务

### Requirement: Main conversations remain independent and correctly routed

用户 SHALL 能创建和切换多路独立 Main 讨论，切换不停止后台讨论或 Task。Task 的进展、暂停原因和交付消息 MUST 回到创建该 Task 的 Main 会话；其他 Main 会话可查询相同 Task，但不自动混入这些对话消息。

#### Scenario: Delivery returns to the initiating conversation
- **WHEN** 会话 A 创建 Task，用户切到会话 B，而该 Task 完成交付
- **THEN** 交付消息属于会话 A；会话 B 仍保留独立讨论上下文，并可主动查询该 Task

### Requirement: Task conversations address their responsible lead

选择 Task 会话 SHALL 将执行问题投递给其 TaskLead；全局会话连接 Main。目标变更 MUST 交给 Main 明确，不能仅因用户在 Worker 或 Task 会话中随口讨论而替换已确认目标。

#### Scenario: Inspect and direct a running task
- **WHEN** 用户从 Task 进入聊天并询问进展或调整范围内执行顺序
- **THEN** 回复来自该 TaskLead，Task 的身份和负责人不因界面入口变化而改变

### Requirement: Task conversation pause has scope-wide meaning

Task 会话中的停止控件 MUST 通过可访问名称和提示文案明确为“暂停任务”，操作整个 Task 和 Workers。全局 Main 会话的“停止生成” SHALL 只结束当前 Main 回复，不取消已委派的 Task。Task 确实暂停后，卡片 MUST 显示“已暂停”，Main SHALL 在发起会话讨论原因及处理方式。

#### Scenario: Pause a task from its conversation
- **WHEN** 用户点击 Task 会话的暂停控件
- **THEN** 界面提交 Task 暂停请求，展示实际暂停进度，确认停止后显示已暂停；主对话中可继续讨论如何处理

#### Scenario: Stop a Main response without stopping delivery
- **WHEN** Main 已委派 Task，用户停止该 Main 会话当前回复
- **THEN** 当前回复停止，Task 仍按后台实际状态运行

### Requirement: Task details expose authoritative progress and execution

Task 详情 SHALL 展示任务头、默认展开的 Todos、默认折叠的 Worker Team 和默认展开的执行日志。Worker 数量与角色 MUST 来自实际执行记录；卡片最多展示三个头像及其余数量，不限制后台团队规模。进度 MUST 有真实检查项或执行状态依据，日志 MUST 带正确 Task、Worker 和模型归属，且不展示私有推理。

#### Scenario: A new worker or result becomes visible
- **WHEN** Runtime 创建 Worker、产生工具结果或更新实际检查项
- **THEN** SSE 使相应 Task 的 Team、日志和进度刷新，不依赖浏览器定时器制造事件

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

### Requirement: Evolution represents actual related deliveries

独立任务演进视图 SHALL 展示 Task 关系及真实交付版本/整合记录。用户完成后的反馈形成关联新 Task 时，原 Task 的交付记录 MUST 保留，视图 MUST NOT 将普通日志绘制成代码版本或将 Agent 层级当作任务演进。

#### Scenario: A completed delivery receives an iteration
- **WHEN** Main 基于已完成 Task 明确并创建后续 Task
- **THEN** 视图展示二者的关联和真实状态，用户可进入相应 Task 详情，原交付仍可查询

### Requirement: Local browser access protects server-owned execution

模型凭据、工具执行和持久化 MUST 留在本地 Server。API SHALL 验证输入和目标归属，仅允许配置的本地访问来源；前端 MUST NOT 直接持有模型凭据或执行工程命令。连接失败或操作失败 SHALL 提供真实反馈，不伪造执行成功。

#### Scenario: A request targets an invalid scope or origin
- **WHEN** 写请求的目标不属于配置项目，或来自不许可的浏览器来源
- **THEN** Server 拒绝执行并返回可理解的错误，不修改 Task 或启动工具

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

### Requirement: Home task cards keep worker information current

首页任务卡片中的 Workers SHALL 随所属 Task 的实际成员创建或成员信息变化自动更新，无需手动刷新页面、切换页面或先打开 Task 详情。已有头像、额外人数 `+N`、名称 / 模型提示 MUST 与详情 Worker Team 使用相同的实际成员记录；继续最多显示三个头像，其余成员以 `+N` 表示。此更新 MUST 保留既有团队历史口径，不因成员完成或暂停就把已有执行记录从团队中移除，也不得混入其他 Task 的成员。

#### Scenario: A new worker appears while only the home page is open
- **WHEN** 用户停留首页且尚未打开 Task 详情，TaskLead 创建了新的 Worker
- **THEN** 对应任务卡片自动显示实际成员头像及名称 / 模型提示，原来的等待团队就绪提示随实际情况更新
- **AND** 当成员数超过三个时，额外人数 `+N` 自动更新，其他 Task 的卡片不受影响

#### Scenario: Worker information changes and execution ends
- **WHEN** 已有 Worker 的实际信息更新，或执行进入完成、暂停等状态
- **THEN** 首页已有的成员信息自动与实际记录同步，随后打开详情可看到一致的成员身份和真实状态
- **AND** 完成或暂停的成员记录仍保留在团队历史中，首页人数口径与详情保持一致，不重复增加同一个成员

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

### Requirement: Execution activity appears while the task is running

系统 SHALL 在实际活动发生时自动更新 Task 日志，包括 TaskLead / Worker 的公开文字、工具开始、工具执行中产生的可用输出，以及成功或失败结果。已有内容或输出 MUST 在对应调用结束前可见，不等到整个调用或 Task 结束后才集中展示。用户 MUST NOT 需要手动刷新页面、切换会话或重开详情才能看到更新；执行未产生新公开内容时 MUST NOT 制造虚假动作。

#### Scenario: A long command produces output before exiting
- **WHEN** 一条仍在运行的命令先产生第一段输出，稍后产生第二段输出，最后才退出
- **THEN** 用户在命令退出前即可自动看到两次输出更新，退出后看到真实结果
- **AND** 日志区持续显示相应执行者和时间，不只显示开始和最终完成

#### Scenario: A worker emits public progress before finishing
- **WHEN** Worker 在提交最终结果前产生公开进展文字并调用工具
- **THEN** Task 日志自动显示其公开文字和工具动作，无需等待 Worker 结束
- **AND** 这些日志不混入其他 Task 的记录，也不替代 Main 或 TaskLead 的聊天内容

#### Scenario: A tool fails or is stopped
- **WHEN** 工具失败或因任务暂停而停止
- **THEN** 已产生的输出和真实失败或停止结果可见，不把它显示为成功

### Requirement: Latest execution logs remain visible automatically

Task 日志 SHALL 按发生顺序从上到下排列，旧记录在上，新记录追加到底部。打开 Task 日志时 MUST 自动显示最新记录；有新日志或输出到达时 MUST 自动向下跟随最新内容，使用户无需手动翻找。此跟随 SHALL 只移动日志阅读区域，不移动其他会话或整页；日志折叠时不强行展开，重新展开后定位最新记录。

#### Scenario: Logs keep arriving in an open task
- **WHEN** 用户打开已有大量记录的 Task，随后继续产生多条新动作和输出
- **THEN** 打开时最新记录已可见，后续每次更新后最新内容仍在日志可视区域内
- **AND** 记录顺序保持旧在上、新在下，不用循环播放旧记录制造更新效果

#### Scenario: Switch tasks or reopen the log
- **WHEN** 用户切换到另一个 Task，或重新展开执行期间折叠的日志
- **THEN** 展示所选 Task 的最新日志并继续自动跟随，不沿用另一个 Task 的阅读位置或内容

### Requirement: Task details reserve visible space for logs

在当前支持的桌面视口中，Task 详情 SHALL 保留默认展开的 Todos、默认折叠的 Worker Team 和默认展开的日志。Todos 或 Worker Team 内容增长时 MUST NOT 将已展开的日志区整体挤出可视区域；各部分内容 SHALL 仍可访问，用户无需先滚过完整 Todo 清单才能观察执行日志。

#### Scenario: A task has a long plan and an expanded team
- **WHEN** Task 包含长 Todo 清单，用户打开详情并展开 Worker Team
- **THEN** 日志标题和最新记录仍可见，用户同时能够滚动查看 Todos 和 Team 内容
- **AND** 默认展开层级、关闭详情和键盘操作保持可用

### Requirement: Live execution logs preserve public content boundaries

实时日志 MUST 使用所属 Task 中实际执行产生的公开内容，保留正确归属；MUST NOT 展示私有推理、原始私有会话历史或服务端凭据，也不把任务其他成员的私有上下文复制为日志。历史记录 SHALL 继续可读，名称来源不足时 MUST 明确保留未知归属，不编造 Agent Name。

#### Scenario: An agent emits text and private reasoning
- **WHEN** 同一执行过程同时包含公开文字和私有推理事件
- **THEN** 只有公开文字及允许展示的执行事件进入 Task 日志

#### Scenario: Read existing history after the update
- **WHEN** 用户打开更新前已有的 Task 记录
- **THEN** 原记录仍可展示，可从实际执行关联得到的名称正常显示；缺少依据的归属不被猜测为某个 Agent
