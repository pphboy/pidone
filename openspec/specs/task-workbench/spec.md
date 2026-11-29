# task-workbench Specification

## Purpose

以现有 HTML 原型的视觉和交互为参考，提供能够操作真实 Main 会话和 Task 的 Web 工作台。使用户在熟悉的 Chat、看板、详情和任务演进中看到实际工作进展，明确每个动作的操作对象，并从原会话获得可运行的交付成果。

## Requirements

### Requirement: Reference-based workbench reflects real objects

Web UI SHALL 采用用户确认的 A 紧凑看板/Card、H2 Header 与最终 D1 一体输入框，提供浮动/左侧嵌入 Chat、Session 列表、三列 Task 看板、详情及独立任务演进入口。Layer 和 Scope SHALL 作为内部组织结构，不为其增加管理页面。界面 MUST 使用真实服务端记录，不将原型演示任务、假进度或假日志作为真实执行数据。

#### Scenario: Open an unused workbench
- **WHEN** Server 尚未创建任何 Task
- **THEN** 看板展示真实空状态，用户通过 Main Chat 开始讨论和确认目标，而不是看到原型预置的运行任务

### Requirement: Main conversations remain independent and correctly routed

用户 SHALL 能创建和切换多路独立 Main 对话，各自连接使用 Main Harness 的完整 Agent。Main SHALL 负责需求理解、项目变更的目标确认、创建 Task 及汇报，项目变更的实施通过 TaskLead 组织 Workers 执行；用户明确要求的既有项目运行操作 SHALL 由 Main 在当前对话直接完成。切换 SHALL 不停止后台对话或 Task。Task 进展、暂停原因和交付消息 MUST 回到发起 Main；其他 Main 可查询当前事实但不自动混入这些消息。涉及进展、成果运行和入口的回复 SHALL 依据本次实际操作和查询，不复用旧状态。

临时运行 SHALL 沿用当前 Main 的输入、执行反馈和回复路径，不增加模式选择、目标确认卡或任务卡。Main SHALL 在同一会话说明正在执行的操作，并在完成后返回实际运行状态及适用的访问入口；操作失败 SHALL 展示实际原因，不把不存在的入口显示为可用。临时运行成功 SHALL 按普通操作结果反馈，MUST NOT 伪装为经过 Task 验证的新交付或替换原交付卡片。只有需要用户判断的修复目标或实际歧义才进入相应沟通，不为明确的运行指令重复确认。

#### Scenario: Delivery returns to the initiating conversation
- **WHEN** 会话 A 创建 Task，用户切到会话 B，而该 Task 完成交付
- **THEN** 交付消息属于会话 A；会话 B 仍保留独立上下文，并可主动查询该 Task

#### Scenario: Another conversation asks for the current result
- **WHEN** 会话 B 曾讨论某 Task，之后该 Task 已在会话 A 完成交付，用户又在 B 请求查看或运行成果
- **THEN** B 能查询最新状态并检查实际入口；若用户明确要求运行且需要启动，B 直接执行该次运行操作，不继续把旧进度当作当前事实，也不要求先切回 A

#### Scenario: Start a project within the current Main conversation
- **WHEN** 用户在 Main 中明确输入“运行 TODO Demo”，现有项目可直接启动
- **THEN** 该 Main 执行、检查并返回真实入口，期间当前对话可见执行反馈，不出现目标确认卡或新增任务卡
- **AND** 其他 Main 的会话、草稿和 Task 状态不因该次运行操作改变

#### Scenario: Show an actual runtime failure
- **WHEN** 用户要求运行项目，但启动命令失败或入口未就绪
- **THEN** 当前 Main 说明实际失败原因，不声称运行成功；若需要项目变更，随后明确修复目标供用户确认，不自动启动修复任务

#### Scenario: A restart request reports a new runtime result
- **WHEN** 用户在当前 Main 要求将指定项目服务停掉并重新启动
- **THEN** 同一对话反馈实际停止与启动结果，返回经过本次检查的入口，而不是只展示原服务链接或要求创建 Task

### Requirement: Task conversations address their responsible lead

选择 Task 会话 SHALL 将输入投递给同一个使用 TaskLead Harness 的完整 Agent；Task 状态 MUST NOT 导致基础工具降级。运行中确认范围内的实施请求 SHALL 由该 TaskLead 组织 Workers 处理；正式目标变更 SHALL 交 Main 明确并遵循既有版本规则。暂停或失败时 SHALL 先明确继续或变更意图，已完成后的新实施需求 SHALL 交 Main 确认关联 Task。普通对话不自动替换已确认目标或恢复后台交付。

#### Scenario: Inspect and direct a running task
- **WHEN** 用户从 Task 进入聊天并询问进展或调整范围内执行顺序
- **THEN** 回复来自该 TaskLead，Task 的身份和负责人不因界面入口变化而改变

#### Scenario: Use a completed or paused task conversation
- **WHEN** 用户在已完成或已暂停 Task 对话中讨论后续修改
- **THEN** 同一个 TaskLead 查询现状、解释处理方式并将需确认的新目标交 Main，完整能力仍在
- **AND** 讨论不自动恢复旧后台交付或覆盖原记录

### Requirement: Task conversation pause has scope-wide meaning

运行中 Task 会话的“暂停任务”控件 MUST 明确操作整个 Task 和 Workers，并如实反映暂停进度。全局 Main 会话的“停止生成” SHALL 中止当前 Main 调用及仍在执行的工具，不取消已委派的 Task。暂停、失败或已完成 Task 中用户新发起的对话正在执行时，现有操作位置 SHALL 提供“停止生成”，中止当前对话调用及工具，保留原 Task 状态，不通过暂停接口重开或修改该 Task。Task 确实暂停后，卡片 MUST 显示“已暂停”，Main SHALL 在发起会话讨论原因及处理方式。

#### Scenario: Pause a task from its conversation
- **WHEN** 用户在运行中的 Task 会话点击“暂停任务”
- **THEN** 界面提交整个 Task 的暂停请求，展示实际暂停进度，确认停止后显示已暂停；主对话中可继续讨论如何处理

#### Scenario: Stop a Main response without stopping delivery
- **WHEN** Main 已委派 Task，用户停止该 Main 会话当前执行，且该调用正在运行命令
- **THEN** 当前调用及其在执行的工具被中止，Task 仍按后台实际状态运行

#### Scenario: Stop while the initial Main agent is being created
- **WHEN** Main 已接收用户请求，Agent 尚在初始化，用户点击“停止生成”
- **THEN** 初始化完成后不再执行这条已取消请求，不生成其命令副作用或成功回复

#### Scenario: A later request follows an initialization-time stop
- **WHEN** 用户停止初始化中的请求后再次提交明确的新请求
- **THEN** 新请求仍由完整 Agent 正常处理，旧请求的取消不影响新请求，也不造成会话永久忙碌

#### Scenario: Stop a new conversation on a completed task
- **WHEN** 用户在已完成 Task 的对话中运行一个持续命令，再点击“停止生成”
- **THEN** 当前命令和回复停止，界面不报“完成任务不能暂停”，Task 仍为已完成

#### Scenario: Stop a new conversation on a paused task
- **WHEN** 用户在已暂停 Task 中发起普通操作并点击“停止生成”
- **THEN** 本次操作停止，Task 保持暂停，后台交付不被恢复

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

独立任务演进视图 SHALL 以共享的树形图展示项目成果、Task 的起点、各自的实际更新以及成果加入项目的关系。共享起点与更新 MUST 在同一张图中连接，连线 MUST 依据真实版本的父节点关系，不能按任务创建时间、任务关联或 Agent 层级推断。用户完成后的反馈形成关联新 Task 时，原 Task 的交付记录 MUST 保留；开发路径 SHALL 根据实际版本来源展示，任务关联 MUST NOT 被冒充为版本来源。视图 MUST NOT 将普通日志绘制成版本更新。交付标识 MUST 依据既有 Task 完成状态和交付结果，不能仅凭存在整合记录宣称已交付。

#### Scenario: A completed delivery receives an iteration
- **WHEN** Main 基于已完成 Task 明确并创建后续 Task
- **THEN** 视图展示两个任务及各自真实的开发路径与状态，用户可进入相应 Task 详情，原交付仍可查询
- **AND** 后续任务的起点根据实际版本来源连接，任务关联自身不生成版本连线

#### Scenario: Parallel tasks share a starting outcome
- **WHEN** 两个 Task 从同一个实际成果开始，在各自的工作区产生更新
- **THEN** 演进图展示同一个起点及两个任务各自的推进路径，更新次序符合真实父节点关系
- **AND** 不将两者画成互不相连的独立记录或误画成前后相继的任务

#### Scenario: A task result joins the project
- **WHEN** 某 Task 的实际修改已整合到项目，任务工作区随后跟随到整合后的版本
- **THEN** 演进图保留任务原有的更新路径，并正确展示其成果加入项目的位置
- **AND** 同时加入项目的其他任务更新不被错误归属为该 Task 自己的更新

#### Scenario: Integration is not yet a verified delivery
- **WHEN** Task 已有真实整合记录，但既有交付验证尚未完成
- **THEN** 视图可以展示实际发生的项目更新，但 Task 保持真实执行状态，不显示为已交付

#### Scenario: Public activity is not a saved update
- **WHEN** Task 产生公开文字、工具输出或 Worker 成员变化，但没有对应的实际版本更新
- **THEN** 任务详情继续显示这些活动，演进图不为它们伪造更新节点或增加更新次数

### Requirement: Local browser access protects server-owned execution

模型凭据的持久化、模型请求和工具执行 MUST 留在本地 Server。模型配置表单 SHALL 仅在内存中临时承接用户主动输入的 Key 并提交给本地设置或测试接口；前端 MUST NOT 读取已保存 Key 明文、将 Key 写入浏览器持久存储、直接调用模型服务或执行工程命令。API SHALL 验证输入和目标归属，仅允许配置的本地访问来源；用户级模型记录 SHALL 受同一 Host/Origin 限制，不通过项目目录或客户端文件路径选择其归属。连接失败或操作失败 SHALL 提供真实且脱敏的反馈，不伪造执行成功。

#### Scenario: A request targets an invalid scope or origin
- **WHEN** 写请求的目标不属于配置项目，或来自不许可的浏览器来源
- **THEN** Server 拒绝执行并返回可理解的错误，不修改 Task 或启动工具

#### Scenario: Submit a model key without exposing the saved credential
- **WHEN** 用户在设置表单输入并保存 Key，随后重新打开该模型
- **THEN** Key 仅通过本地接口提交，重新读取只返回已保存状态，浏览器持久存储、消息、事件和公共日志没有该 Key 明文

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

首页 Task 卡片 SHALL 在紧凑卡片的元信息与成员/检查项区域之间保留独立的单行执行日志，包含实际执行者的头像、名称、可读动作或最新公开输出摘要及事件发生时间。卡片 SHALL 随所属 Task 的真实公开事件到达而更新，无需打开详情或手动刷新，并在对应调用结束前显示已经产生的内容。同一动作的输出增量 SHALL 更新当前内容，新动作 SHALL 按实际发生顺序向上滚入；展示 MUST NOT 等待固定播放间隔、排队播放过时内容或循环播放旧日志。日志数量或内容长度 MUST NOT 使卡片持续增高；用户 SHALL 能从该卡片进入对应 Task 详情查看可用的完整公开记录。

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

### Requirement: Cached task details open promptly with large logs

用户激活 Card 后，Task 详情 SHALL 及时显示可操作的任务头、关闭入口及默认展开的最新执行日志，不因已有大量日志而先冻结页面。任务数据已取得时，详情 MUST NOT 等待新的查询完成才显示，也 MUST NOT 仅显示空面板、占位内容或要求再次操作才呈现已有最新记录。性能验收 SHALL 使用同机生产构建、1440×1000 视口、正常 CPU、预先取得的 500 条含长输出的公开日志；从激活卡片到任务头、关闭入口和最新日志共同可见的绘制机会，连续五次打开的中位数 SHALL 不超过 100ms。此预算不包含尚未取得数据时的网络等待。

#### Scenario: Open a cached task with a large log
- **WHEN** 看板已取得含 500 条公开日志及长输出的任务，用户按约定性能基准连续打开五次
- **THEN** 任务头、可操作的关闭入口和最新日志共同可见的延迟中位数不超过 100ms
- **AND** Todos 默认展开、Worker Team 默认折叠、执行日志默认展开，不能以折叠日志或隐藏最新内容达成预算

#### Scenario: A background refresh is slower than the cached view
- **WHEN** 用户打开已有缓存的任务，后台刷新尚未返回
- **THEN** 详情直接展示缓存中该任务的真实内容，不等待刷新才响应
- **AND** 刷新后的内容继续通过原有更新路径呈现，不切换到其他任务或清空已知日志

#### Scenario: The requested task has no cached data
- **WHEN** 用户打开尚未取得数据的任务
- **THEN** 详情展示原有读取反馈，取得数据后显示所选任务的最新记录；读取失败时保留真实错误反馈
- **AND** 不用其他任务内容填充，也不将网络等待计为缓存打开指标

### Requirement: Deferred log rendering preserves available content and interaction

执行日志按需呈现时，用户 SHALL 仍能在同一详情中滚动读取当前数据窗口内的全部可用公开记录、按执行成员筛选并展开单条完整内容。记录的身份、时间、顺序、公开内容边界和数量含义 MUST 保持原有规则。一次详情查看中，记录仅因移出视口而暂不呈现 MUST NOT 清除其展开选择；更新其他记录 MUST NOT 重置已有展开选择或撑开折叠项。打开、重新展开、切换成员筛选或收到新日志时 SHALL 继续定位最新匹配记录，不能通过取消原有实时跟随来换取性能。已有键盘操作、分区可见空间及共用详情的上下文 SHALL 保留。

#### Scenario: Read earlier records from the current window
- **WHEN** 用户打开大日志任务后向上滚动到当前窗口中的较早记录，并展开该条执行详情
- **THEN** 能读取该条可用的完整公开命令、消息、输出及执行归属，无需新的分页操作或另开页面
- **AND** 日志仍按旧在上、新在下排列，显示的记录总数不因当前可见范围而减少

#### Scenario: An expanded record leaves and returns to the viewport
- **WHEN** 用户展开一条记录，滚动到该条记录不再可见，再滚回该条记录，且它仍在当前数据窗口内
- **THEN** 该条记录保持展开，内容与原记录一致，其他折叠记录保持折叠
- **AND** 记录高度变化后相邻记录不重叠，正文仍能在原有区域内阅读

#### Scenario: New public output follows the latest record
- **WHEN** 已打开的任务在调用结束前收到公开日志或输出，或用户重新展开日志、切换执行成员筛选
- **THEN** 日志区自动显示最新匹配记录，折叠的日志区不会因新内容自行展开
- **AND** 已有展开选择保留，跟随只移动日志区域，不滚动整页或其他会话

#### Scenario: Filter and switch tasks without mixing content
- **WHEN** 用户按成员筛选日志、关闭详情并打开另一个任务
- **THEN** 筛选结果与数量依据完整的当前数据窗口；新任务使用自身的成员、记录和默认筛选
- **AND** 新任务及重开详情不继承上一轮查看的单条展开状态，执行者未知时仍使用原有未知归属提示

#### Scenario: Read and operate the log with the keyboard
- **WHEN** 用户聚焦日志区域，通过键盘滚动到较早记录并聚焦、展开或收起其执行详情
- **THEN** 可访问当前窗口内的记录和相应控件，已聚焦控件不会仅因按需呈现而消失并把焦点丢到页面其他位置
- **AND** Escape、详情关闭及关闭后的入口焦点恢复遵循原有行为

#### Scenario: Preserve the shared detail context on constrained viewports
- **WHEN** 用户在桌面或 360px 窄屏展开 Worker Team、调整视口，或打开再关闭“Token 与运行数据”
- **THEN** 日志区域保持可访问，记录不重叠、不撑宽页面，监视器关闭后保留原日志阅读位置与展开选择
- **AND** 从演进图进入同一详情并关闭时，仍返回原画布位置、缩放及任务入口焦点

### Requirement: Messages retain an explicit purpose type

聊天消息 SHALL 包含独立于发送者 `role` 的 `type`，取值为 `normal`、`completion`、`attention`。`normal` 表示普通沟通或进展说明，`completion` 表示已验证交付，`attention` 表示重要提示或需要用户处理。类型 MUST 随消息保存并通过消息查询与实时消息事件一致提供；未指定类型的普通文本和升级前已有消息 SHALL 按 `normal` 处理。系统 MUST NOT 根据正文关键词推断类型。

#### Scenario: Read a typed message after restarting the server
- **WHEN** Main 已发送一条 `attention` 消息，随后 Server 重启，用户重新打开该会话
- **THEN** 消息保留原有内容、类型和会话归属

#### Scenario: Read an existing message without a purpose type
- **WHEN** 用户读取升级前的消息，或客户端收到缺少类型的旧消息事件
- **THEN** 该消息按 `normal` 处理，既有内容和成果引用仍可读取

### Requirement: Main can explicitly publish ordinary and attention messages

Main SHALL 能通过结构化发送方式指定 `normal` 或 `attention` 类型及公开正文，消息 MUST 绑定执行该发送动作的 Main 会话。Main 的普通文本回复 SHALL 默认为 `normal`，现有候选目标或目标变更确认消息 SHALL 使用 `attention`。已验证交付 SHALL 通过既有交付发布动作产生 `completion` 消息并保留成果链接、版本与验证证据；指定消息类型 MUST NOT 绕过任务完成验证或原会话归属校验。发送入口 MUST 校验类型和非空正文，且 MUST NOT 赋予 TaskLead 或 Worker 向 Main 会话发布提醒消息的权限。

#### Scenario: Main sends an important prompt without a completed task
- **WHEN** Main 在会话 A 将需要用户补充信息的消息显式发送为 `attention`
- **THEN** 会话 A 收到该类型的完整消息，无需先创建或完成一个 Task，其他会话不混入该正文

#### Scenario: Main sends a normal response containing the word completed
- **WHEN** Main 发布未指定类型的普通回复，正文包含“完成”等词语
- **THEN** 消息仍为 `normal`，正文措辞不会使其变成完成或需关注类型

#### Scenario: Main asks the user to confirm a candidate goal
- **WHEN** Main 发布现有的候选目标或运行中目标变更确认卡片
- **THEN** 卡片所在消息为 `attention`，实际任务创建或目标变更仍等待既有的用户确认

#### Scenario: Main publishes a verified delivery
- **WHEN** 发起会话的 Main 发布已通过既有完成检查的 Task 成果
- **THEN** 交付消息为 `completion` 并保留真实成果引用，再次发布同一交付不生成第二条交付消息

#### Scenario: A typed send request is invalid or bypasses delivery checks
- **WHEN** 发送动作指定未知类型、空白正文，或尝试将尚未完成或不属于当前发起会话的 Task 发布为已验证交付
- **THEN** 系统拒绝该动作，不新增对应消息，也不更改任务完成状态

### Requirement: Main message types determine browser alerts

当前页面开启提醒后，新到达的完整 Main assistant 消息为 `completion` 或 `attention` 时，系统 SHALL 申请显示一次系统通知并播放一次短提示音，以各项浏览器能力可用为前提。规则 SHALL 同样适用于前台、后台和当前未选中的 Main 会话。`normal`、用户消息、TaskLead / Worker 消息、系统或执行日志以及单独的任务完成事件 MUST NOT 触发该提醒。流式片段 MUST NOT 提前触发提醒。

#### Scenario: Three Main message types arrive
- **WHEN** 提醒已开启且浏览器通知与声音可用，Main 依次发送一条 `normal`、一条 `completion` 和一条 `attention` 完整新消息
- **THEN** 三条消息均可读取，其中后两条各显示一次系统通知并播放一次短提示音，普通消息保持安静

#### Scenario: Main is still generating a message
- **WHEN** 用户收到 Main 的多个流式文字片段，随后收到完整的 `attention` 消息
- **THEN** 流式生成期间不触发提醒，完整消息到达后才按其类型提醒一次

#### Scenario: A task delivery event and its Main report both arrive
- **WHEN** 同一次交付先产生任务完成事件，随后产生 Main 的 `completion` 消息
- **THEN** 仅 Main 消息触发一次提醒，不因两个事件重复响铃

#### Scenario: Execution activity arrives while alerts are enabled
- **WHEN** 用户消息、TaskLead 回复、Worker 输出或工具失败日志到达
- **THEN** 既有界面按实际内容更新，这些记录不触发 Main 消息提醒

### Requirement: Browser alerts do not repeat stored or replayed messages

提醒 SHALL 以当前页面实例接收的完整消息身份去重，同一条消息在该页面最多触发一次提醒。初始加载、刷新、会话切换和历史消息查询 MUST NOT 补发提醒；实时连接重连后重放已处理的消息 MUST NOT 再次通知或响铃。提醒关闭期间收到的消息 MUST NOT 在后来开启提醒时集中补发。

#### Scenario: A connection replays the same complete message
- **WHEN** 当前页面已处理一条 `attention` 消息，连接重连后再次收到同一消息
- **THEN** 聊天内容仍可正常更新，不再显示第二次通知或播放第二次声音

#### Scenario: The user opens history or refreshes the page
- **WHEN** 用户切换会话读取已有的完成和需关注消息，或刷新后重新获取这些记录
- **THEN** 消息与类型标签可见，不触发历史提醒

#### Scenario: The user enables alerts after receiving messages
- **WHEN** 提醒关闭期间已收到完成或需关注消息，用户随后开启提醒
- **THEN** 已收到的消息不补发通知；此后新到达的符合类型消息才触发提醒

### Requirement: Task reminder preference persists within the browser origin

工作台 SHALL 在浏览器本地保存用户明确选择的“任务提醒”开启或关闭状态。在浏览器存储可用时，刷新、关闭后重新打开同源工作台 SHALL 恢复最后一次成功保存的选择。范围 SHALL 是同一浏览器配置和同一源（协议、主机、端口），设置页 SHALL 说明选择由此浏览器和访问地址记住，清除网站数据后恢复默认关闭；MUST NOT 将其描述为所有项目、浏览器或设备共用的服务端配置。没有有效选择记录时 SHALL 默认关闭，即使浏览器已经授权系统通知也不能据此推断用户开启了提醒。

提醒偏好记录 SHALL 仅保存开启或关闭选择及必要的格式元数据；MUST NOT 保存通知权限、声音可用性、准备状态、音频对象、消息正文、去重记录或凭据。运行能力 SHALL 依据本次页面的浏览器状态判断。

存储不可读取或记录无效时，工作台 SHALL 以默认关闭继续运行；存储访问失败 SHALL 在通知设置中提供简短、可访问的说明。保存失败时 SHALL 保留用户对当前页面开关的操作效果，并说明此次选择未能记住、刷新可能恢复此前选择，MUST NOT 声称已经保存。存储问题 MUST NOT 阻断聊天或任务，MUST NOT 自动重试或转存到服务端。

#### Scenario: Remember an enabled preference across refresh and reopen
- **WHEN** 用户开启任务提醒，浏览器保存成功，随后刷新或在同一浏览器重新打开同源工作台
- **THEN** 开关恢复为开启，不要求用户再次切换开关
- **AND** 新消息的实际提醒方式按本次页面能力判断，读取历史不会补发提醒

#### Scenario: Remember a disabled preference despite existing permission
- **WHEN** 用户关闭任务提醒并保存成功，随后在通知权限已授权的浏览器中刷新或重新打开同源工作台
- **THEN** 开关保持关闭，后续消息不产生系统通知或提示音

#### Scenario: Start without a valid saved choice
- **WHEN** 浏览器没有提醒偏好记录、用户清除了网站数据，或已有记录无法解析为有效的开启或关闭选择
- **THEN** 页面正常打开，开关默认关闭，不申请权限或播放声音

#### Scenario: Another browser or origin has an independent preference
- **WHEN** 用户在一个浏览器和源下保存开启，随后使用没有该记录的另一浏览器配置或另一主机名、端口访问工作台
- **THEN** 新访问范围仍默认关闭，不从此前地址或服务端复制该选择

#### Scenario: A preference read fails
- **WHEN** 浏览器拒绝读取提醒偏好
- **THEN** 页面以提醒关闭继续运行，通知设置说明无法读取保存的选择，聊天和任务仍正常可用

#### Scenario: A preference write fails
- **WHEN** 用户切换任务提醒，但浏览器拒绝保存此次选择
- **THEN** 当前页面按用户本次选择开启或关闭，设置中说明选择未保存且刷新可能恢复此前选择
- **AND** 不自动重试或发送服务端配置请求，任务与消息继续正常工作

### Requirement: Browser alert controls reflect notification and sound capability

工作台 SHALL 将提醒控制放在统一设置的通知分类内，以一个“任务提醒”开关控制系统通知和提示音，分别显示两种只读能力，不增加逐方式开关。展开、切换分类、收起或查看设置 MUST NOT 改变提醒开关、申请系统权限或播放声音，也不保存或测试模型。页面初次打开或刷新后 SHALL 按浏览器保存的选择恢复开关，没有有效选择时默认关闭；浏览器授权与提醒开关 SHALL 分别表达。用户明确开启或点击“重新尝试”时，SHALL 申请所需通知权限并启用声音、播放一次短试听。准备期间 SHALL 显示等待反馈并防止重复启用，关闭再打开设置不得重复申请。

恢复已开启的选择时，系统 SHALL 读取当前通知权限并独立检查本页声音能力，MUST NOT 申请通知权限或播放试听。已授权的通知 SHALL 能对之后新到达的符合类型消息生效。浏览器允许本页声音时 SHALL 静默恢复声音能力；浏览器要求用户激活时 SHALL 保留开启选择并说明声音需要用户启用，复用已有“重新尝试”入口，不等待用户激活而持续显示准备中，也不把声音显示为可用。浏览器未授权、拒绝或不支持通知时 SHALL 如实显示，恢复偏好本身 MUST NOT 绕过权限限制。

关闭状态 SHALL 说明开启的后果，不把尚未启用显示为失败。开启后整体状态 SHALL 依据实际能力显示“已开启”“仅系统通知”“仅提示音”或“暂不可用”，各方式分别说明授权/可用性。任一能力被拒绝、不支持或执行失败时，另一项可用能力 SHALL 继续按规则工作，聊天和 Task 执行 MUST 正常继续。失败说明 SHALL 放在对应方式旁，拒绝通知时指引浏览器网站权限；可重试的失败或等待用户激活的声音 SHALL 提供明确用户触发的重新尝试，复用启用动作，不自动重试或绕过拒绝权限，也不为不支持的方式提供无效重试。关闭提醒 SHALL 停止此后消息的通知与提示音，不撤销历史消息或暂停任务。范围 SHALL 说明选择在当前浏览器和访问地址下保存，实际提醒仅在工作台页面保持打开时工作；通知即时生效，无模型保存依赖。

#### Scenario: The user enables alerts for the first time
- **WHEN** 用户从设置进入通知并开启任务提醒，允许通知且浏览器允许声音播放
- **THEN** 界面等待后显示两种方式可用并播放一次试听，此前页面加载和查看设置未弹出权限请求

#### Scenario: Notification permission is denied
- **WHEN** 用户拒绝系统通知权限，但声音已成功启用
- **THEN** 整体显示“仅提示音”，系统通知说明未授权并指引网站权限，新符合类型消息仍播放提示音，正文保留在会话

#### Scenario: Sound is unavailable while notifications are allowed
- **WHEN** 通知已授权但声音被阻止、不受支持或无法播放
- **THEN** 整体显示“仅系统通知”，声音状态及原因如实显示，新符合类型消息仍显示系统通知

#### Scenario: The user disables alerts and later refreshes
- **WHEN** 用户关闭提醒并成功保存，继续接收消息并刷新页面
- **THEN** 消息和任务继续更新，不播放提示音或显示新通知；刷新后仍保持关闭，不因已有通知授权自动启用

#### Scenario: Inspect reminder details without enabling them
- **WHEN** 没有已保存的开启选择，用户只打开设置、切换模型与通知并关闭，没有开启任务提醒
- **THEN** 提醒仍关闭，无权限请求、试听、模型写入或测试，关闭后焦点返回设置入口

#### Scenario: Retry unavailable channels explicitly
- **WHEN** 开启后存在可重试的能力失败或声音等待用户激活，用户点击“重新尝试”
- **THEN** 显示等待并防止并行重试，按当前浏览器权限重新准备能力及试听，反馈真实可用方式；失败或拒绝不显示为已完全开启

#### Scenario: Model settings cannot be read
- **WHEN** 模型配置查询失败，用户切换通知分类
- **THEN** 用户仍可查看、开启和关闭提醒并保存其浏览器偏好，通知不依赖模型查询或保存成功

#### Scenario: Restore allowed channels without a permission prompt or preview
- **WHEN** 已保存开启选择，用户重新打开页面，当前通知已授权且浏览器允许本页声音
- **THEN** 开关保持开启，两种能力可用，不申请权限、不播放试听或历史提醒
- **AND** 之后新到达的完整 Main `attention` 或 `completion` 消息仍按原规则提醒

#### Scenario: Restore while audio requires a user gesture
- **WHEN** 已保存开启选择，通知已授权，但重新加载后浏览器要求用户操作才能启用声音
- **THEN** 开关保持开启，整体显示“仅系统通知”，声音说明需要用户启用并提供“重新尝试”，不持续等待或自动试听
- **AND** 后续新符合类型消息可显示系统通知，点击“重新尝试”并成功启用声音后，两种方式都可工作

#### Scenario: Restore after notification permission changes
- **WHEN** 已保存开启选择，但重新打开页面时浏览器通知权限为未决定或已拒绝
- **THEN** 开关仍保持开启，通知能力依据本次权限显示；页面加载、查看设置或收到消息都不自动申请权限
- **AND** 可用的声音仍按原规则工作；需要申请权限时由用户明确触发“重新尝试”，已拒绝的权限仍指引浏览器设置

### Requirement: Typed messages and notifications preserve conversation context

聊天 SHALL 为 `completion` 和 `attention` 分别显示可读的“已完成”“需关注”标签，不仅以颜色区分。系统通知 SHALL 包含所属 Main 会话名称、消息类型和公开正文摘要。消息到达时 MUST 保留用户当前会话；用户点击通知时 SHALL 尝试使工作台回到前台，并切换、展开该消息所属的 Main 会话以便阅读，保留各会话未发送草稿。通知内容 MUST 使用该消息的公开内容边界，不含私有推理或服务端凭据。

#### Scenario: A message arrives in another Main conversation
- **WHEN** 用户正在会话 B，发起任务的会话 A 收到 `completion` 消息
- **THEN** 通知展示会话 A 的名称、完成类型和结果摘要，当前会话仍为 B；点击通知后展开会话 A，交付成果仍可打开，两个会话各自的草稿保留

#### Scenario: The user reads typed messages without system notification permission
- **WHEN** 用户未授权系统通知并打开包含完成及需关注消息的会话
- **THEN** 完整正文与对应文字标签可读，消息仍属于原 Main 会话

### Requirement: Chat keyboard submission respects multiline and composed input

Main 和 Task Chat SHALL 使用 Enter 发送、Shift + Enter 换行，并继续支持 Ctrl/Cmd + Enter 发送。候选菜单中有高亮项时，无修饰键的 Enter SHALL 优先接受该项。完整的工作台命令 SHALL 按命令规则执行。中文等输入法正在组合或确认候选词时，Enter MUST NOT 触发候选选择、命令或发送。没有有效文字、已选引用和附件时 MUST NOT 提交。一次有效发送动作 SHALL 只提交一次消息。

#### Scenario: Send or continue a multiline draft
- **WHEN** 用户在有可发送内容、没有高亮候选且草稿为普通消息的输入框中按 Enter，或对普通消息使用 Ctrl/Cmd + Enter
- **THEN** 当前会话提交一条消息
- **AND** 用户按 Shift + Enter 时只插入换行，消息不会提交

#### Scenario: Confirm an input method candidate
- **WHEN** 用户正在使用中文输入法组合文字，并按 Enter 确认候选词
- **THEN** 文字保留在输入框中，不接受 Chat 候选，不执行命令，也不产生消息请求

#### Scenario: Submit an empty composer
- **WHEN** 输入框只有空白字符且没有已选引用和附件
- **THEN** 发送按钮不可用，键盘发送也不产生请求

### Requirement: Chat accepts reviewable local attachments

Main 和 Task Chat SHALL 在现有输入区提供本地文件选择入口，支持多选图片、文本和代码文件，并支持粘贴剪贴板文件及拖入文件。图片 SHALL 显示缩略图，文本和代码文件 SHALL 显示名称、类型和大小；用户 SHALL 能在发送前逐项移除附件。只有附件而没有文字时 SHALL 允许发送。文件类型、数量或大小不符合支持范围时 MUST 给出具体反馈，不能将未接收的附件显示为已发送。

#### Scenario: Add reference materials through different entry points
- **WHEN** 用户选择多个支持的文件、粘贴截图，或把文件拖入 Chat
- **THEN** 文件进入当前会话同一附件区，并展示相应的预览或文件信息
- **AND** 普通文字粘贴继续作为文字输入

#### Scenario: Remove an attachment before sending
- **WHEN** 用户从待发送附件中移除一个文件
- **THEN** 该文件不再包含在发送内容中，其他附件和文字保留

#### Scenario: Send an attachment without a caption
- **WHEN** 输入框没有文字，但至少有一个有效附件，用户点击发送或使用发送快捷键
- **THEN** 当前会话提交包含该附件的消息

#### Scenario: Reject an unsupported or oversized file
- **WHEN** 用户添加不支持的文件，或超出已告知的附件数量及大小限制
- **THEN** Chat 指明不符合限制的文件及原因，保留已有效添加的内容

### Requirement: Chat attachment drafts and history preserve conversation ownership

待发送文字和附件 SHALL 按会话保留，切换 Main 或 Task 会话不能混用或清空其他会话的草稿。服务端明确拒绝消息时，原会话 SHALL 保留待发送内容并显示原因。已接受消息的附件 SHALL 作为该消息的一部分出现在历史中，刷新后仍能查看图片或打开文件；发送后的模型错误 SHALL 反馈到所属会话，不把已接受消息伪装为尚未发送。

#### Scenario: Switch conversations with an unfinished draft
- **WHEN** 用户在会话 A 添加文字和附件，切到 B，再返回 A
- **THEN** A 的文字和附件仍在，B 不显示或发送 A 的草稿

#### Scenario: A message is explicitly rejected
- **WHEN** 服务端因附件无效、超限或目标模型不支持图片而拒绝发送
- **THEN** 原会话的文字和有效附件仍可编辑，界面显示具体原因

#### Scenario: Return to accepted attachment history
- **WHEN** 用户发送附件获得接受响应，随后刷新或重新打开所属会话
- **THEN** 该消息仍展示已发送附件，图片可查看，文本和代码文件可打开或下载
- **AND** 其他会话不会自动出现该消息

### Requirement: Chat message bodies render Markdown pipe tables

Main 和 Task Chat 的普通消息正文 SHALL 将符合 GFM 竖线表格语法的内容呈现为带表头和单元格的表格。流式回复与已保存的消息 SHALL 对相同正文使用一致的表格语义。

#### Scenario: Read a pipe table in conversation history

- **WHEN** 用户打开包含两列表格的聊天消息，表头为“项目”和“状态”，数据行为“构建”和“通过”
- **THEN** 用户能读到一张两列的表格，“构建”位于“项目”列，“通过”位于“状态”列，分隔行不显示为数据

#### Scenario: Read a table across streamed fragments and reload

- **WHEN** 表头、匹配的分隔行和数据行分多次到达，流式回复仍在生成
- **THEN** 已构成合法表格的内容在当前回复中显示为表格，后续数据行按顺序出现在对应列中
- **AND** 回复结束后刷新会话，表头及各单元格内容与流式回复完成时一致

#### Scenario: Read literal pipes in prose and code

- **WHEN** 消息含有普通段落“输入 A | B”以及围栏代码块中的竖线表格示例
- **THEN** 段落保留字面竖线，代码块保留示例原文，两处均不生成表格

### Requirement: Floating Chat keeps reading and composition usable

Chat SHALL 在现有悬浮窗口中清晰区分会话身份、消息正文、待发送附件、文字输入与操作工具栏，并保留完整区域的既有功能。收起和展开状态 SHALL 均提供拖动入口及展开/收起对话的入口；展开态 SHALL 保留顶部调高、最大化/还原、会话列表及新建 Main。完整历史 SHALL 保留角色、时间、消息类型、Markdown、已发送附件、目标/目标变更确认卡和交付卡及其既有操作，并继续提供流式回复、消息读取/失败重试及真实操作错误反馈。输入框 SHALL 随文字增长至有限高度后在内部滚动；附件区和长消息 MUST NOT 将窗口头部、发送、停止生成或暂停任务控件挤出可操作区域。桌面和窄屏布局 SHALL 保持可读的文字、可见的键盘焦点以及具有可访问名称的附件和设置控件。窗口移动和尺寸调整 SHALL 受可用视口约束；多行编辑展开 MUST 与整个对话窗口的展开保持独立。

#### Scenario: Compose a long message with several attachments
- **WHEN** 用户输入多行文字并添加多个附件
- **THEN** 用户能滚动编辑文字及查看附件，同时仍能访问窗口头部、发送和当前会话的停止控件

#### Scenario: Use Chat in a narrow viewport
- **WHEN** 用户在 360px 宽的视口中打开 Chat、选择文件并操作工具栏
- **THEN** 关键控件可见且能通过键盘操作，长文件名及代码不会撑宽整个页面

#### Scenario: Move and reopen a collapsed conversation
- **WHEN** 用户收起对话，使用拖动入口移动窗口，再点击查看对话
- **THEN** 拖动不展开对话或发送消息，完整对话可在用户打开后继续读取，当前会话和未发送草稿保留

#### Scenario: Resize and maximize the expanded conversation
- **WHEN** 用户展开对话、拖动顶部边缘调高，并使用最大化及还原
- **THEN** 相应窗口操作生效，窗口头部和关键操作仍在可用视口内，历史和草稿不被重置
- **AND** 这些动作不发送消息、不修改思考设置，也不替代独立的多行输入展开操作

#### Scenario: Read and act on the complete conversation
- **WHEN** 用户打开包含已发送附件、待确认目标、交付成果和类型标签的会话，并切换或新建 Main
- **THEN** 对应内容及其原有查看、确认和交付入口仍可使用，各会话的文字、附件、流式内容和错误继续遵循原会话归属规则
- **AND** Main 的停止生成仍只结束当前回复；Task 的暂停任务仍作用于整个 Task，并按既有流程回到发起 Main

#### Scenario: Keep the full window usable with a large draft
- **WHEN** 用户在 1280×720 或 360×720 视口中展开对话及多行输入，输入三十行文字，并添加五个长文件名附件
- **THEN** 窗口头部、输入区操作和对应的停止/暂停控件均保持可操作，消息与附件使用各自的滚动区域
- **AND** 整个窗口不因内容增长移出可用视口，页面不出现横向溢出

### Requirement: Main exposes the shared thinking preference in context

Main Chat SHALL 在输入区提供 ThinkingLevel 控件，并明确说明该设置由所有 Main 会话共用。控件 SHALL 展示当前模型可用的档位和服务端确认的当前配置；Task Chat 不提供此 Main 设置。保存失败时 MUST 如实提示，不能把未保存的值显示为已保存。当前 Main 正在回复时，界面 SHALL 明确修改对后续新调用生效，不宣称已改变进行中的回复。

#### Scenario: Change the preference and switch Main conversations
- **WHEN** 用户在 Main A 保存一个有效档位，再切换到 Main B
- **THEN** 两个会话的控件展示同一个服务端当前配置，并能识别其共享作用范围

#### Scenario: Save while a Main response is running
- **WHEN** 当前 Main 仍在生成回复，用户保存新的 ThinkingLevel
- **THEN** 界面说明设置已保存且后续新调用生效，不把当前回复显示为已切换档位

#### Scenario: The model cannot adjust thinking or saving fails
- **WHEN** 当前模型不支持可调思考档位，或保存请求失败
- **THEN** 界面分别给出能力说明或保存错误，不提供虚假的有效选项或成功反馈

### Requirement: Chat presents a compact integrated composer

Main 和 Task Chat SHALL 采用用户确认的最终 D1 一体输入框结构，将文字输入与附件、独立多行展开、发送及当前作用范围的停止操作组织为内聚组件。浮动模式收起完整历史时 SHALL 只显示紧凑输入行和工具行，不显示独立标题行或最新回复预览；工具行 SHALL 按视觉及键盘顺序组织窗口操作组（拖动、嵌入）、会话组（当前会话、明确的“查看对话”入口）和编辑发送组（附件、Main 的思考设置、独立多行展开、适用的停止/暂停及最右侧发送）。Task 不显示 Main 的思考设置。浮动、嵌入、收起及重新展开侧栏的窗口控件 SHALL 使用纯图标，并提供悬停说明、可访问名称和可见键盘焦点。输入组件四角 SHALL 统一为完整圆角，不保留凸出的拖柄或独占输入区域的侧边空列，展开完整对话或嵌入左侧后仍保持输入区的完整轮廓；会话身份与窗口操作可由展开态头部承载，避免重复常驻。正文及输入文字 MUST 保持现有 14px 阅读基线。正常可用时，共享范围和快捷键 SHALL 通过就近的按需说明与可访问描述提供，不再各自常驻占行；错误和能力限制 MUST 继续提供真实、可访问的反馈。展开态 SHALL 保留会话身份及既有窗口操作。输入区没有文字编辑焦点时，操作思考菜单等工具 MUST NOT 点亮整个输入区的编辑焦点边框；各控件仍 MUST 提供可见的键盘焦点。

#### Scenario: Open an empty compact composer
- **WHEN** 用户在 1280×720 或 360×720 视口、100% 缩放和默认字体下，在浮动模式打开模型设置已加载且可调整、无附件、无错误、无执行中回复且输入区未展开的空 Chat
- **THEN** 输入区以紧凑的输入行和工具行呈现，高度不超过既有 84px 上限，文字保持可读，四角完整圆润
- **AND** 附件、输入区展开、发送、当前会话、拖动及查看对话入口可见，收起态没有标题行和回复预览

#### Scenario: Keep actions usable with long content and running work
- **WHEN** 用户在长文字和多个附件存在时展开输入区，Main 正在回复或所选 Task 正在运行
- **THEN** 发送、多行展开/收起以及对应的停止生成或暂停任务操作仍可访问
- **AND** 长文件名、Thinking 档位和文字不会撑宽整个页面

#### Scenario: Distinguish editor focus from tool focus
- **WHEN** 文字输入框没有焦点，用户通过鼠标或键盘操作思考菜单
- **THEN** 整个输入组件不出现或闪现文字编辑焦点边框，思考控件的键盘焦点仍可识别
- **AND** 用户进入文字输入框后，输入组件提供持续、清楚的编辑焦点指示

#### Scenario: Toolbar order follows the selected D1 grouping
- **WHEN** 用户查看浮动 Chat 的收起态并从输入框开始依次用 Tab 访问工具栏
- **THEN** 窗口操作、当前会话及查看对话、编辑发送操作依次可达，与视觉顺序一致
- **AND** 发送保持在编辑发送组最右侧，纯图标窗口控件可通过名称识别

#### Scenario: A narrow running conversation retains its stop action
- **WHEN** 在 360px 宽视口中，Main 正在回复，当前工具栏同时存在思考、停止生成和发送操作
- **THEN** 必要时编辑发送组换行，停止生成与发送仍在输入组件和可用视口内
- **AND** 不为保持空闲态高度而隐藏动作、缩小输入文字或撑宽页面

### Requirement: Main thinking choices use a compact menu

Main Chat SHALL 在附件旁显示紧凑的 ThinkingLevel 按钮，以灰色刻度图标、服务端确认的有效档位及下拉箭头呈现。按钮 SHALL 与附件按钮同高，默认使用透明背景，悬停和展开时使用浅灰反馈，键盘聚焦时有清楚的焦点指示。输入栏 MUST NOT 在档位前显示“思考”文字。按钮 SHALL 有可访问名称，打开后以单列展示当前模型支持的档位，用高亮和勾选标识确认值。

用户 SHALL 可通过指针或键盘打开菜单，使用方向键浏览并确认档位。确认、Escape 或点击菜单外部 SHALL 关闭菜单。确认或 Escape 后焦点 SHALL 返回按钮。选中状态 MUST 与服务端确认的有效值一致，选择当前有效值不重复写入。保存中 MUST 防止重复写入，失败时 MUST 保留此前确认值并说明原因。选项 SHALL 根据真实模型能力生成，菜单 SHALL 保持在可用视口内，较多选项在窄屏下仍需可访问。菜单及可访问描述 SHALL 说明所有 Main 共用及后续新调用生效的边界。Task Chat 不提供此 Main 设置。

#### Scenario: Choose and revisit a shared thinking level
- **WHEN** 用户在 Main A 打开菜单并选择一个有效档位，保存成功后切换到 Main B 或刷新页面
- **THEN** 菜单入口显示同一个服务端确认的有效档位，两个 Main 使用同一份已保存设置

#### Scenario: Preserve the confirmed selection when saving fails
- **WHEN** Thinking 设置保存请求尚未完成或最终失败
- **THEN** 保存中不能重复提交档位，失败后仍展示此前确认值与具体失败反馈
- **AND** 模型不可调整或能力读取失败时，不呈现虚假的可用档位

#### Scenario: Access thinking choices and their scope in a narrow viewport
- **WHEN** 模型提供七个 Thinking 档位，用户在 360px 宽的视口打开思考菜单或需要了解设置作用范围
- **THEN** 用户能通过菜单及键盘访问各个有效档位，页面不因选项数量变宽
- **AND** 能按需得知所有 Main 共用设置及后续新调用生效的边界

#### Scenario: Inspect or dismiss the thinking menu without saving
- **WHEN** 用户打开菜单后只浏览、按 Escape、点击外部或确认当前有效档位
- **THEN** 按钮和菜单保持此前确认值，不发出设置写入请求
- **AND** 按 Escape 或确认后焦点回到按钮，输入区仍区分按钮焦点与文字编辑焦点

### Requirement: Chat multiline expansion preserves the draft

Main 和 Task Chat SHALL 在发送按钮旁提供独立的多行展开/收起按钮，并通过名称和展开状态明确当前动作。紧凑模式的空白或单行 SHALL 保持紧凑，输入区 SHALL 按实际显示行数向上增高，并在内容缩短、发送清空或宽度改变后重新适配。手动展开 SHALL 在可用空间允许时提供至少四行的编辑空间。侧栏和浮动聊天 SHALL 根据可用视口限制文字区高度，超出后仅文字区内部滚动；窄屏下附件、发送和适用的停止或暂停控件 SHALL 保持可操作。自动增高 MUST NOT 打开完整聊天窗口。切换 MUST 保留完整文字、换行、附件及当前 Thinking 设置，并将焦点交回输入框；该操作只改变编辑视图，MUST NOT 发送消息、修改模型设置或改变窗口整体展开状态。现有 Enter、Shift + Enter、Ctrl/Cmd + Enter 及输入法组合保护 SHALL 继续有效。

#### Scenario: Expand and collapse a multiline draft
- **WHEN** 用户输入至少四行文字并添加附件，点击展开后再收起输入区
- **THEN** 展开时能同时查看至少四行，收起后仍保留全部文字与附件且能继续编辑
- **AND** 操作过程中没有消息或设置写请求，输入焦点返回文字区域

#### Scenario: Switch conversations after expanding an input area
- **WHEN** 用户展开会话 A 的输入区后切到会话 B，再返回 A
- **THEN** 各会话的文字和附件草稿分别保留，切换会话以紧凑编辑视图开始
- **AND** 输入区展开状态不作为持久设置保存，不改变共享 Thinking 配置

#### Scenario: Use the existing keyboard rules in either input mode
- **WHEN** 用户在紧凑或多行展开模式使用发送、换行快捷键，或使用 Enter 确认输入法候选词
- **THEN** 发送和换行分别遵循既有规则，输入法确认不会发送，单次发送动作不会因视图切换而重复提交

#### Scenario: Resize with rendered lines in the sidebar and floating chat
- **WHEN** 用户自然折行、手动换行或粘贴长文，然后改变面板宽度、删短文字或发送清空
- **THEN** 输入区随实际显示行数增减，达到视口上限后文字区内部滚动，不遮挡工具栏，也不改变完整窗口展开状态

### Requirement: Chat completes ordinary requests with actual results

Main 与 Task Chat SHALL 沿用现有输入区承接需求，调查查询提供当前事实，项目实施及工程执行在目标确认后由 TaskLead 组织 Workers 完成。默认 Main SHALL 先理解并对齐目标与验收条件，不自行修改项目；已明确执行确认的同一目标不反复要求普通步骤许可。启动服务的实际执行 SHALL 根据当前项目与确认目标检查已有进程，复用有效入口或由 Worker 启动并验证；已运行成果的入口查询不创建 Task。结果 SHALL 依据实际操作或具体失败原因，普通工具成功不自动等于正式交付完成。

#### Scenario: Start an existing service from Main
- **WHEN** 用户在 Main 要求启动尚未运行的项目服务，并确认了明确的执行目标
- **THEN** Main 创建 Task，TaskLead 组织 Worker 检查实际入口、启动服务并验证可访问性，随后由 Main 返回实际结果
- **AND** 不因每个普通执行步骤重复询问许可

#### Scenario: Reuse an application that is already running
- **WHEN** 用户请求查看的目标服务已运行且入口可访问
- **THEN** Agent 返回当前有效入口，不因重复启动请求重启该进程或丢失其当前运行状态

#### Scenario: Report an actual ordinary-operation failure
- **WHEN** 用户请求的命令或服务启动实际失败
- **THEN** 原会话能读取失败原因和已产生的公开结果，Agent 不编造成功、可用链接或已完成交付

#### Scenario: Keep demand alignment inside the current conversation
- **WHEN** Main 需要澄清影响结果的需求并给出当前目标摘要
- **THEN** 用户可在原 Chat 补充或修改需求，通过明确执行确认开始 Task，已有确认卡和归属规则继续可用

#### Scenario: Confirm understanding without starting a task
- **WHEN** 存在待确认摘要，但用户只确认某个事实或表达理解正确
- **THEN** 消息作为对话交给 Main 解释，不因单独的普通确认词自动开工

### Requirement: Collapsed Chat supports direct editing and explicit history access

浮动收起态的文字区及输入组件内除明确拖动区域之外的非交互留白 SHALL 接受直接点击并聚焦文字输入框，无需先展开完整对话或再点击一次。聚焦、输入文字和选择思考档位 MUST NOT 自动展开对话。附件、思考、会话、窗口和发送等交互控件 MUST 继续执行各自操作，不被留白聚焦行为替代。用户 SHALL 能通过明确标注的“查看对话”入口打开完整历史；窄屏可显示简写“对话”，但可访问名称 MUST 保持明确。有效发送动作 SHALL 按既有流程展开对话；发送校验、失败反馈和草稿保留规则 MUST 继续生效。已有目标确认、附件及通知定位等展开路径 SHALL 保持原有行为。

#### Scenario: Click the apparent input surface once
- **WHEN** 用户在 Chat 收起且输入框未聚焦时，点击文字区、输入区顶部/侧面留白或输入行与工具行之间的非交互间隙并输入文字
- **THEN** 第一次点击后即可编辑，输入出现在当前会话草稿中，完整对话仍保持收起

#### Scenario: Use controls without accidentally opening history
- **WHEN** 用户在收起态选择思考档位，或只切换多行编辑视图
- **THEN** 对应动作正常执行，对话保持收起，不产生非预期消息请求

#### Scenario: Open history or send from the compact surface
- **WHEN** 用户点击查看对话，或提交一条通过既有前端校验的消息
- **THEN** 当前会话的完整对话展开，用户可查看消息、附件和已有消息卡片
- **AND** 再次收起不会清空未发送文字或附件，发送拒绝或状态未确认时仍按既有规则保留草稿并反馈

#### Scenario: Explicit toolbar drag space does not replace text editing
- **WHEN** 用户分别点击输入区非交互留白，或拖动有抓手光标与明确入口的工具栏拖动留白
- **THEN** 前者首次点击即可编辑，后者移动浮动窗口
- **AND** 拖动不自动展开完整对话、不发送消息、不更改当前会话或思考设置，已有草稿保留

### Requirement: Chat session picker filters Main and Task conversations

Chat SHALL 在现有会话入口打开分类列表，提供“Main 讨论”和“Task 会话”两个明确的选择。每次打开 SHALL 默认显示当前会话所属分类，列表只展示当前分类的会话，并按最近更新时间从新到旧排列。搜索 SHALL 在所选分类内按会话名称或任务 ID 做不区分大小写的部分匹配，切换分类时保留当前查询，清空查询后恢复该分类的全部会话。无会话和无匹配结果 SHALL 有各自的提示。

会话行 SHALL 展示对应的 Agent 头像、会话名称、可用的回复状态，并通过选中样式与标记识别当前会话。其他行 SHALL 展示其最近更新时间。长会话名称 SHALL 保留完整可访问名称，列表内容 SHALL 独立滚动，使分类、搜索和新建 Main 入口可继续使用。

切换分类和搜索 SHALL 只改变列表视图。选择会话后 SHALL 关闭列表并回到所选对话。关闭按钮或 Escape SHALL 回到当前对话。会话选择与关闭 SHALL 将焦点交回输入区，保留既有消息路由、草稿、附件和后台执行。

#### Scenario: Open the picker in the current category
- **WHEN** 用户从已有 Task 会话打开列表
- **THEN** “Task 会话”被选中，只显示 Task 会话，当前会话有明确标记，其他会话按最近更新时间从新到旧排列并展示更新时间
- **AND** 切换到“Main 讨论”后仅显示 Main 会话，当前打开的对话仍是原 Task 会话

#### Scenario: Find a conversation within the selected category
- **WHEN** 用户输入部分会话名称或任务 ID，然后切换分类或清空搜索
- **THEN** 匹配按当前分类和输入内容更新，切换分类保留查询，清空搜索恢复完整分类列表
- **AND** 没有匹配时可通过提示、清空搜索或切换分类继续查找

#### Scenario: Select or dismiss without disturbing work in progress
- **WHEN** 用户的原会话有草稿、待发送附件或进行中的回复，且用户从列表选择另一会话，或通过关闭按钮、Escape 退出
- **THEN** 列表关闭，焦点回到所选或原会话的输入区，各会话的数据归属和后台执行保持正确

#### Scenario: Browse a long session list on a narrow screen
- **WHEN** 用户在 360px 宽的视口中打开包含许多长标题会话的列表
- **THEN** 用户可独立滚动列表并访问搜索、分类和新建 Main，所有会话可用键盘选择，页面无横向溢出

### Requirement: Chat sessions display consistent corresponding Agent avatars

会话列表中的每个会话及当前会话身份入口 SHALL 显示一致来源的 Agent 头像。Main SHALL 沿用稳定的 Main 会话头像；Task 会话 SHALL 使用与该会话及任务匹配的真实 TaskLead 执行头像，与同一执行在其他工作台位置的头像一致。存在当前运行的匹配 TaskLead 时 SHALL 使用该身份，否则 SHALL 使用最近的匹配历史 TaskLead 身份。缺少可确认身份的 Task 会话 SHALL 使用明确的中性占位，不借用 Worker、其他任务或不匹配会话的头像。真实身份记录出现或更新后，列表及当前身份 SHALL 随已有数据更新保持一致，切换会话 MUST NOT 改变消息路由和草稿归属。

#### Scenario: Switch between Main conversations
- **WHEN** 用户打开会话列表，在两个 Main 会话间切换并返回
- **THEN** 各行与当前身份入口展示各自稳定的 Main 会话头像，所选会话及草稿归属保持正确

#### Scenario: Show a TaskLead rather than another execution
- **WHEN** 某 Task 会话有可确认的 TaskLead 记录，且同一任务还存在多个 Worker 或另一个任务也有 TaskLead
- **THEN** 该会话行与当前身份入口均展示属于本会话、本任务的 TaskLead 头像，不使用其他执行的头像

#### Scenario: Prefer the current TaskLead and retain historical identity
- **WHEN** 同一 Task 会话存在运行中的 TaskLead 和较早的历史 TaskLead，随后运行结束
- **THEN** 运行时展示当前 TaskLead 的头像，结束后按最近的匹配记录保留可确认的身份，列表及当前入口保持一致

#### Scenario: Resolve a previously missing identity
- **WHEN** Task 会话尚无可确认的 TaskLead 身份，随后已有实时数据提供该会话的真实 TaskLead 记录
- **THEN** 初始使用可识别的中性占位，记录到达后头像按真实身份更新，无需用户刷新页面

### Requirement: Workbench uses the selected compact header

工作台 SHALL 采用 H2 上下分区：项目顶栏显示品牌、当前项目、本地工作台上下文及统一设置入口，不再保留独立提醒入口；紧贴看板的任务工具栏显示任务标题、真实总数/执行中/已完成统计、任务搜索及文字标注的“任务演进”入口。顶栏 SHALL 直接打开同一设置弹窗，包含模型与通知分类；桌面和窄屏入口均使用纯齿轮图标，悬停说明和可访问名称为“设置”，不常驻设置文字。当前项目 SHALL 作为上下文展示，不伪装为尚不存在的项目切换入口；页面 MUST NOT 再常驻独立的大宣传标题与说明区。任务搜索 SHALL 在同一个搜索框按标题、ID 或任意标签文字做不区分大小写的部分匹配，并可通过 Ctrl/Cmd+K 聚焦；折叠未展示的标签仍 SHALL 参与搜索。窄屏可用明确命名的搜索图标展开同一搜索框，Escape 清空文字、收起搜索并返回入口，保留独立的标签筛选。任务演进 SHALL 打开既有演进视图和共用任务详情，不新增页面或简化详情。

#### Scenario: Open the compact Index
- **WHEN** 用户打开有真实任务的 Index
- **THEN** 项目上下文与任务工具按 H2 分区，统计来自实际任务，工具栏后直接进入看板
- **AND** 统一设置入口和任务演进入口均可识别并可通过键盘操作，模型与通知从同一设置入口到达

#### Scenario: Find a task from the collection toolbar
- **WHEN** 用户使用 Ctrl/Cmd+K 或任务搜索入口，输入已有任务的标题片段或 ID
- **THEN** 同一个搜索框获得焦点，当前看板只显示匹配任务；清空文字后恢复符合其余筛选条件的任务
- **AND** 该操作不创建任务或发送消息；窄屏搜索与清空/收起操作不撑宽页面

#### Scenario: Open model settings from any conversation
- **WHEN** 用户从 Main 或 Task 会话所在工作台点击顶栏设置入口
- **THEN** 打开同一份用户级模型设置，当前会话、草稿、附件和后台执行保持原归属

#### Scenario: Match a tag that is absent from the title and collapsed on the card
- **WHEN** 任务标题和 ID 均不含 `回归验证`，其折叠标签包含该名称，用户搜索 `回归验证`
- **THEN** 该 Task 仍出现在结果中，匹配标签在卡片上可见
- **AND** 搜索 `ux` 可以匹配标签 `UX`，无需专用查询语法

### Requirement: Home task cards use compact equal-column presentation

看板 SHALL 保留待开始、进行中、已完成三个等宽列，按正式交付完成与首次实施开工事实归列，采用 A 的紧凑列与卡片间距。卡片 SHALL 保留完整可换行的任务标题、可复制 ID、明确状态、阶段、独立单行执行日志、最多三个真实 Worker 头像及额外人数、真实检查项数量和有依据的进度；有标签时 SHALL 按用户选定的标签布局 A，在标题下方、执行元信息上方增加独立标签行。ID、状态及阶段 SHALL 合并为紧凑元信息，日志下面的成员与检查项区域 SHALL 避免重复占行。空列 SHALL 用简短真实提示说明后续内容，不通过大块强制留白占据首屏；窄任务区域可在看板内部横向滚动，MUST NOT 让长内容撑宽整个页面。卡片及其键盘入口 SHALL 继续打开同一任务详情；压缩布局 MUST NOT 删除日志、成员身份/模型/Thinking 提示或检查项数据，也不得通过全局缩小文字制造密度。

#### Scenario: Inspect long titles and real execution metadata
- **WHEN** 看板同时存在长标题、暂停/失败任务、多个 Worker 及长公开输出
- **THEN** 标题可换行，状态明确，日志保持单行，成员与检查项仍来自各自真实任务
- **AND** 长输出不会持续增加卡片高度，复制 ID 不误打开详情，卡片点击和键盘激活仍进入对应详情

#### Scenario: Scan empty or constrained columns
- **WHEN** 某一列没有任务，或左侧 Chat 占用空间后任务区不足以同时容纳三列
- **THEN** 空列展示简短真实提示，三列仍保持相同宽度规则，必要时只在看板内部横向滚动
- **AND** 任务工具、Chat 与页面本身不会因列宽或日志长度而横向溢出

#### Scenario: Planning is visible before implementation
- **WHEN** Main 已确认新 Task，TaskLead 正在规划或已经写好清单，首个实施 Worker 尚未实际开工
- **THEN** Card 位于「待开始」，规划期间显示「制定计划中」或等义的真实阶段，待办清单形成后可见真实的 0/N
- **AND** 用户可以查看日志并暂停活动任务；委派被拒或首次初始化失败时仍归「待开始」并显示实际原因

#### Scenario: Starting implementation moves the same card
- **WHEN** 首个实施 Worker 完成初始化并真正开始执行所属分工
- **THEN** 同一 Card 进入「进行中」，看板列计数随之更新，刷新及正常重启后能恢复该归列
- **AND** 后续 Worker 结束或任务暂停、失败时保留已开工事实并显示真实状态

#### Scenario: Revising the goal of a started task
- **WHEN** 已开工的同一 Task 因已确认的新目标暂停旧执行，TaskLead 在同一 change 修订计划
- **THEN** Card 留在「进行中」，显示「正在更新计划」或更具体的故障、停止原因；新目标校验成功后按新计划继续

#### Scenario: Completed checklist awaits verified delivery
- **WHEN** 所有 TODO 已勾选但正式交付仍在验证
- **THEN** Card 留在「进行中」并显示实际进度；正式交付完成后进入「已完成」并关联已验证成果

### Requirement: Tag surfaces preserve readable names and stable colors

卡片 SHALL 默认显示最多两个标签及表示其余数量的 `+N`，用户可展开其余标签并收起；没有标签时 SHALL 不显示空标签行。因标签命中的任务 SHALL 至少让一个匹配标签在结果卡片上可见，即使此前位于折叠部分。同一任务的既有详情 SHALL 展示完整标签列表；候选目标和目标变更摘要 SHALL 就近展示所提议的标签，旧摘要缺少标签仍可读取。标签 SHALL 按完整名称自动获得稳定配色，大小写等规范化变体使用相同颜色，刷新和正常重启后颜色保持；识别 SHALL 依靠可读名称而不只依靠颜色。长名称在紧凑卡片中可截断，但完整名称 SHALL 通过悬停说明、可访问名称及详情保留，360px 窄屏下不得撑宽页面。

#### Scenario: Inspect several tags without opening the task
- **WHEN** 卡片有五个标签，用户点击 `+3`
- **THEN** 可以在该卡片内查看其余标签并收起，点击展开不会打开任务详情
- **AND** 点击卡片的普通区域仍打开原有任务详情，其完整标签与卡片来自同一任务记录

#### Scenario: Reopen a tag with a long name
- **WHEN** 长标签在卡片中截断，用户读取其完整提示或打开详情，并在刷新后再次查看
- **THEN** 完整名称仍可读，同名配色稳定，卡片和窄屏页面没有横向溢出

#### Scenario: Review proposed tags before execution
- **WHEN** Main 发布带标签的新目标或目标变更摘要，用户尚未确认执行
- **THEN** 摘要显示对应标签供用户核对，展示本身不创建 Task 或修改已有 Task 的标签

#### Scenario: Read an untagged task or legacy proposal
- **WHEN** Task 没有标签，或历史目标摘要未保存标签
- **THEN** 原内容继续可读，没有多余空行、虚构标签或阻断操作

### Requirement: Exact tag filters compose with ordinary task search

用户 SHALL 能通过点击卡片标签对当前看板应用一个完整名称匹配、不区分大小写的标签筛选。点击不同标签 SHALL 替换当前精确标签，点击同一已选标签 SHALL 取消该条件；标签操作 MUST NOT 触发卡片详情。当前精确标签 SHALL 在搜索附近可见，并提供单独移除入口。文字搜索在标题、ID、全部标签之间取任一匹配，文字条件与精确标签条件 SHALL 取交集。清空文字 SHALL 保留精确标签，移除标签 SHALL 保留文字；清除全部 SHALL 重置两者。筛选 SHALL 仅影响当前看板，不发送消息、修改任务或筛选其他会话／演进图，并在页面刷新后重置。

筛选时 SHALL 展示结果数量与总量，各列数量按可见任务计算，原全部／执行中／已完成统计保留当前项目未删除任务总量的含义，不把回收站任务计入正常统计。零结果 SHALL 明确说明没有符合条件的任务并允许清除条件，不误用“尚未创建任务”的引导。

#### Scenario: Filter one exact tag without matching a longer name
- **WHEN** 项目有标签 `修复` 和 `修复计划`，用户点击 `修复`
- **THEN** 只展示包含完整标签 `修复` 的 Task，`修复计划` 不因前缀相同而命中，任务详情未打开

#### Scenario: Combine and independently clear conditions
- **WHEN** 用户选择精确标签 `修复` 并输入文字 `聊天`，随后只移除标签条件
- **THEN** 先展示同时满足两项条件的任务，移除标签后继续按 `聊天` 搜索
- **AND** 再次选择标签后只清空文字，仍按该精确标签筛选；清除全部恢复全部任务

#### Scenario: Recover from a zero-result query
- **WHEN** 输入文字与精确标签的交集为空
- **THEN** 界面显示零结果及当前条件，各列数量为零，清除条件后能返回相应任务
- **AND** 未删除任务的项目总量统计不被误标为零，也不要求新建 Task 来退出空结果

#### Scenario: Use labels with a keyboard on narrow screens
- **WHEN** 用户在 360px 窄屏通过搜索入口、标签按钮、展开入口或筛选移除入口操作
- **THEN** 操作均有明确可访问名称和可见焦点，Enter／Space 操作标签不会误开任务详情
- **AND** 清除导致当前控件消失时，焦点回到就近可用的搜索或筛选入口

### Requirement: Saved tag changes refresh current task views

已保存标签 SHALL 通过现有实时任务数据反映到当前看板、已打开的任务详情及正在使用的搜索／标签筛选，无需手动刷新或重新打开详情。较旧查询响应及缺少标签字段的历史事件 MUST NOT 擦除已收到的较新标签。单独标签维护 MUST NOT 冒充新的执行动作、阶段变化或交付结果，不触发任务完成提醒。

#### Scenario: A tag update changes an active result set
- **WHEN** 用户正在按某标签筛选，Main 修改某 Task 的标签使其进入或离开当前结果
- **THEN** 看板与结果数量自动更新，已打开的同一 Task 详情也提供新标签，其他任务数据保持原归属

#### Scenario: An older response follows a newer tag update
- **WHEN** 已收到某 Task 的新标签更新，随后更早发起的查询返回旧值，或重放旧事件缺少标签
- **THEN** 已确认的新标签不被旧响应或缺省字段清空，当前搜索结果继续依据最新已知标签

#### Scenario: Editing labels does not fabricate execution progress
- **WHEN** Main 单独更新某 Task 的标签
- **THEN** 卡片及详情显示新标签，原阶段、最近执行日志与实际任务状态保持原含义，没有新的完成提醒

### Requirement: Chat supports left-embedded placement without replacing its conversation

Chat SHALL 在既有浮动模式之外支持左侧嵌入模式，用户通过 Chat 内的明确图标动作切换；没有已保存摆放选择时默认使用浮动模式。左侧嵌入 SHALL 占据项目顶栏下方的左侧布局，任务工具与看板向右让出空间，而非被浮层覆盖；对话历史与任务内容 SHALL 独立滚动，输入与会话头部保持可用。进入左侧及切回浮动 SHALL 展示当前完整对话，保留当前会话、草稿、待发送附件、历史、流式内容、错误及真实停止/暂停语义；切换、调宽或收起 MUST NOT 发送消息、保存思考设置、停止任务或重建会话。桌面并排时，左侧展开宽度 SHALL 通过原分隔线接受鼠标、触屏及键盘调整，最小 320px，最大为视口宽度的 60%（四舍五入到整数 CSS 像素）。用户 SHALL 能将左侧对话收起为仅含图标的窄栏，并从窄栏重新展开或切回浮动；展开/关闭时焦点 SHALL 跟随可用入口。左侧会话列表 SHALL 在同一侧栏内临时展开，选择后返回对应对话，不再占据一列挤压消息。

在浏览器本地存储可用时，Chat 的摆放选择及用户调整的侧栏宽度 SHALL 自动保存，刷新或关闭后重新打开同源工作台 SHALL 恢复最后保存的选择。保存范围 SHALL 为同一浏览器配置和同一源（协议、主机名、端口），各会话共用该布局偏好。没有保存记录或旧记录缺少相应布局字段时，摆放 SHALL 默认浮动、侧栏宽度 SHALL 默认 380px，已有会话、文字草稿、展开状态及浮动位置和高度 SHALL 继续按原有规则恢复。清除网站数据后 SHALL 使用默认布局。实际展示的侧栏宽度 SHALL 继续受到当前视口约束，单纯视口变化 MUST NOT 覆盖用户已保存的宽度偏好。

展开／收起及浮动位置和高度 SHALL 沿用既有行为；恢复收起态 MUST NOT 阻止待确认目标或既有会话入口按原规则展开当前摆放模式下的 Chat。布局保存与恢复 SHALL 独立于任务提醒偏好，摆放或调宽 MUST NOT 改变提醒开关，提醒开关变化 MUST NOT 重置布局。

#### Scenario: Dock a conversation with a draft and attachments
- **WHEN** 用户在浮动 Chat 中有多行草稿及待发送附件，点击嵌入左侧
- **THEN** 左侧显示同一完整对话，草稿、附件、当前会话与流式内容保留，看板向右让出空间
- **AND** 对话与看板分别可滚动，切换自身没有消息、设置或执行写请求

#### Scenario: Return to floating and continue editing
- **WHEN** 用户在左侧继续编辑后切回浮动，再次收起和打开完整对话
- **THEN** 同一会话及完整草稿/附件仍可继续使用，浮动窗口沿用其位置与尺寸并受到视口约束
- **AND** Main 停止生成与 Task 暂停任务仍分别作用于原有对象

#### Scenario: Collapse and reopen the left pane
- **WHEN** 用户收起左侧对话，再从窄栏打开
- **THEN** 任务区得到释放空间，窄栏保持可访问图标，重新展开同一对话且不丢失草稿
- **AND** 键盘收起后可从窄栏继续操作，重新展开后可直接回到编辑

#### Scenario: Existing conversation entry points open a collapsed left pane
- **WHEN** 左侧对话已收起，用户通过任务详情进入会话、点击通知定位或触发既有的目标/附件展开路径
- **THEN** 当前左侧摆放模式下打开目标对话，保留正确会话归属与既有展开后的操作
- **AND** 无需先切回浮动，不额外新建无关会话或任务；首次打开某 Task 会话仍沿用已有的会话创建规则

#### Scenario: Resize the pane without squeezing out actions
- **WHEN** 用户通过分隔线拖动或方向键调整左侧宽度
- **THEN** 宽度在 320px 与视口限制之间改变（1440px 视口下最大 864px），头部、编辑、发送和适用的停止控件仍可访问
- **AND** 空间不足时看板内部滚动，调整和滚动不改变会话、草稿及待发送附件

#### Scenario: Use left Chat on a narrow screen
- **WHEN** 视口不足以同时提供可用的对话与任务区域
- **THEN** 打开的左侧模式在项目顶栏下单独呈现对话，收起后返回可访问的任务工具和看板
- **AND** 页面不横向溢出，长文字与多个附件不会使会话头部、发送或适用的停止控件移出可用区域

#### Scenario: Switch sessions inside the left pane
- **WHEN** 用户在侧栏内打开会话列表，选择另一 Main 或 Task 会话，再返回原会话
- **THEN** 列表选择后返回消息与输入，每个会话的草稿和附件仍各自保留，身份与路由遵循既有规则
- **AND** 列表独立滚动，不新增页面或通过另一个常驻列挤压消息

#### Scenario: Restore the docked mode and its width after reload or reopen
- **WHEN** 用户在空间足够的桌面将 Chat 嵌入左侧、调宽到 440px，随后刷新或关闭后重新打开同源工作台
- **THEN** Chat 仍处于左侧嵌入模式，空间足够时侧栏仍为 440px，而不是回到浮动或默认宽度
- **AND** 文字草稿与消息历史按既有规则恢复，未发送附件仍仅保留在原页面

#### Scenario: Remember an explicit return to floating
- **WHEN** 用户已保存左侧 440px 布局，随后切回浮动并刷新
- **THEN** Chat 使用浮动模式，位置、尺寸和展开状态沿用既有恢复及视口约束规则
- **AND** 再次嵌入左侧时仍采用已保存的 440px 宽度偏好，并按当前视口约束展示

#### Scenario: Restore a collapsed left pane
- **WHEN** 用户收起左侧 Chat 后刷新，且当前没有触发既有自动展开行为
- **THEN** Chat 仍位于左侧窄栏，用户可重新展开同一会话

#### Scenario: Keep an existing pending goal visible after restoration
- **WHEN** 已保存的左侧 Chat 为收起态，重新打开工作台时当前会话仍有待确认目标
- **THEN** Chat 按既有目标确认规则在左侧展开，用户能够处理该目标
- **AND** 不因恢复布局而切回浮动，也不自动确认目标或启动任务

#### Scenario: Retain the preferred width while the viewport limits the rendered pane
- **WHEN** 已保存的侧栏宽度大于当前视口允许的宽度，用户刷新页面后再扩大视口，期间没有主动调宽
- **THEN** 受限时按现有响应式规则展示，关键操作保持可达
- **AND** 空间重新足够时恢复用户保存的宽度，而不是把临时受限宽度作为新偏好

#### Scenario: Read browser state created before layout persistence
- **WHEN** 工作台读取包含原有会话、文字草稿、展开状态和浮动几何，但缺少摆放与侧栏宽度字段的旧记录
- **THEN** Chat 默认浮动，首次嵌入左侧时采用 380px 默认宽度并受当前视口约束
- **AND** 原有字段仍按既有规则恢复，无需用户清除网站数据

#### Scenario: Keep layout and reminder choices independent
- **WHEN** 用户已有任务提醒开关选择，切换 Chat 摆放或调整侧栏宽度后刷新，再操作任务提醒开关
- **THEN** 布局操作及其恢复不改变原提醒选择，提醒操作也不重置 Chat 摆放与宽度
- **AND** 通知点击仍可在当前摆放模式下打开对应会话

### Requirement: Floating Chat exposes separate move and resize surfaces

浮动 Chat 展开时 SHALL 将标题左侧区域作为可发现的拖动区，右侧会话/窗口控件继续执行各自操作；收起时 SHALL 从 D1 窗口操作组中的图标入口或明确带抓手光标的工具栏留白拖动，不增加凸出的拖柄。移动入口 SHALL 保留纯图标、悬停说明、可访问名称及键盘微调能力。移动 SHALL 根据实际窗口及可用视口边界约束位置，保证窗口不被项目顶栏遮住、关键控件可返回操作；指针离开原抓取区域后可继续该次移动，释放或取消后 MUST 停止。浮动展开态 SHALL 继续保留独立的顶部调高、最大化/还原操作；输入编辑、文本选择、会话菜单、思考、发送及其他窗口控件 MUST NOT 被拖动区域接管。左侧嵌入模式不显示浮动移动入口。

#### Scenario: Move expanded or collapsed Chat directly
- **WHEN** 用户拖动展开态标题区，或拖动收起态的窗口操作入口及明确拖动留白
- **THEN** 浮动窗口跟随移动，当前展开状态、会话和草稿保持不变
- **AND** 不触发发送、历史打开、思考修改或高度调整；聚焦移动入口后可用方向键微调

#### Scenario: Retain reachable controls at the viewport edges
- **WHEN** 用户持续拖动到视口边缘、指针离开原抓手，或移动后缩小视口
- **THEN** 窗口位置保持在当前可用范围内，标题与关键操作不被顶栏或视口边界挡住
- **AND** 指针释放或取消后移动结束，输入与其他工具仍正常操作

### Requirement: Model settings use the selected refined B1 dialog

统一设置 SHALL 使用紧凑的居中弹窗并受可用视口限制。模型、Skills、Agent、通知、回收站和语言 SHALL 共享同一标题栏与关闭入口，切换分类时标题、关闭按钮、导航位置及窗体边界保持稳定。桌面为左侧分类、右侧内容区，模型页的模型库及添加或编辑区域旁统一呈现默认、Main、TaskLead、Worker 四行分配。分类 SHALL 仅显示图标、名称与选中高亮，MUST NOT 显示“编辑中”“未配置”等状态标签。模型共享范围 SHALL 在模型页说明，MUST NOT 把当前页面通知描述为全局配置。回收站 SHALL 明确只属于当前项目。

连接详情 SHALL 集中在模型库，分配区不重复地址和模型编辑入口。显式覆盖角色 SHALL 显示“单独指定”，恢复继承后移除此标记。添加和编辑 SHALL 只提供接口类型、API 地址、API Key、模型 ID 及测试、保存、适用的取消操作，不显示高级选项或能力开关。编辑期间保存模型 SHALL 是唯一主操作，右侧完成操作隐藏。切换包括 Skills 和 Agent 在内的分类 SHALL 保留未保存模型表单、临时 Key 和测试状态。通知页 SHALL 仅呈现通知相关内容，用户通过“模型”分类返回原表单。关闭设置丢弃未保存模型草稿。保存任何模型成功后 SHALL 返回模型库并留在设置，允许继续配置通知，并由用户自行发送后续消息。非编辑状态 SHALL 支持完成并关闭，角色选择提交后以服务端确认结果为准。

窄屏 SHALL 将六个分类改为可访问的横向导航、模型内容改为可滚动单列，长名称和地址不侵入相邻区域或撑宽页面。分类方向键与 Home/End SHALL 能访问全部六个分类，表单标签、测试反馈及 Escape 关闭 SHALL 可访问，关闭后焦点返回可用入口。原型的方案切换工具、示例数据及模拟测试 MUST NOT 成为正式界面内容。

#### Scenario: Configure one default model first
- **WHEN** 用户首次打开设置并保存默认模型
- **THEN** 只需填写一份四字段模型信息，三个角色自动继承，无需逐角色操作
- **AND** 保存前右侧没有与保存竞争的完成主按钮
- **AND** 保存后仍在设置中，用户可继续配置通知或主动关闭

#### Scenario: Identify and remove a Worker override
- **WHEN** 用户为 Worker 单独选择模型，随后恢复使用默认模型
- **THEN** Worker 行先显示所选模型及单独指定标记，恢复后显示使用默认模型并移除标记
- **AND** Main 和 TaskLead 的设置不因该操作改变

#### Scenario: Keep add and edit actions distinct
- **WHEN** 用户打开添加或编辑表单，进行测试后选择取消或保存
- **THEN** 测试不自动保存，取消不保存草稿，保存成功后模型库才更新，未保存值不能显示为已保存配置

#### Scenario: Use long connection details on narrow and desktop screens
- **WHEN** 用户在 1280×720 桌面或 360×720 窄屏使用包含长名称、长地址的设置
- **THEN** 模型库、四行分配、测试和保存均可访问，内容在所属区域换行或截断，页面不横向溢出

#### Scenario: Keep a model draft while checking notifications
- **WHEN** 用户已输入未保存的模型信息，切换通知、操作提醒，再通过“模型”分类返回
- **THEN** 通知页没有模型草稿状态或返回表单按钮，原四字段、临时 Key 和模型测试状态在返回后保留
- **AND** 未保存草稿未进入模型库，导航始终只有图标、当前六个分类名称及选中高亮

#### Scenario: Visit the recycle bin without losing a model draft
- **WHEN** 用户编辑模型时切换回收站，查看任务后返回模型
- **THEN** 原模型表单、临时 Key 和测试状态保留，回收站不要求先配置或保存模型

### Requirement: Project Skills and Agent settings have independent ownership

设置 SHALL 分别提供 Skills 与 Agent 两个分类，不因模型未配置而阻止查看或维护资源。Skills 页 SHALL 管理同一系统用户共享的 PiDone 全局目录库并说明范围；Agent 页 SHALL 采用用户确认的 C 布局，平行呈现 Main、TaskLead、Worker，配置内容仅为所选 Skills 与“角色指令”，AGENTS.md 作为辅助文件名。所有 Worker SHALL 共用 Worker 一列。正式界面 MUST NOT 包含 Package 管理、Worker 预设、方案切换、演示数据或原型调试控件。

#### Scenario: Manage a Skill without selecting a role
- **WHEN** 用户直接进入设置的 Skills 分类
- **THEN** 可以新建、导入及管理全局 Skill 目录，无需先选择 Agent，操作不自动分配角色

#### Scenario: Inspect the three role configurations
- **WHEN** 用户进入 Agent 分类
- **THEN** 能看到三套独立的 Skills 选择与角色指令入口，Worker 选择适用于同项目所有 Worker，项目通用指令可就近查看

### Requirement: The Skill explorer keeps file actions in their owning directory

Skills 页 SHALL 以目录树和当前文件内容呈现资源，将根 SKILL.md 标为主说明、目录在各语言下显示真实名称。Skill 和子目录行 SHALL 支持点击与键盘展开、收起；展开指示与子项可见性一致。折叠 MUST NOT 切换文件或丢弃草稿；独立的新增和删除入口不得触发展开状态变化。新增文件入口 SHALL 位于对应 Skill 或子目录旁，并在该位置就地输入名称；子目录入口 SHALL 自动确定目标目录。新建和导入整个 Skill SHALL 位于全局库层级，导入 SHALL 直接打开系统文件夹选择器。编辑和新增文件前 SHALL 清楚说明改动会影响共享安装的项目。内容区 SHALL 聚焦文件查看、编辑和保存，来源、使用者等次要信息按需查看，不再在右上角提供脱离目录的新增文件动作。

#### Scenario: Add a reference from its folder
- **WHEN** 用户在参考资料目录旁点击新增并输入 notes.md
- **THEN** 文件在该目录下创建，输入在目录内完成，随后可以继续编辑同一新文件

#### Scenario: Import through folder selection
- **WHEN** 用户从全局库点击导入目录并在系统选择器中选定一个有效 Skill 文件夹
- **THEN** 完整目录进入全局库并可展开，不要求手填服务器路径，也不要求逐文件导入

#### Scenario: Switch file drafts without mixing them
- **WHEN** 用户修改两个文件，在文件和设置分类之间切换
- **THEN** 草稿属于各自原文件，修改状态可辨认，保存只更新对应文件；失败保留输入并提供真实反馈

#### Scenario: Collapse a directory while editing
- **WHEN** 用户编辑子目录中的文件，再用指针或键盘收起并重新打开该目录
- **THEN** 子项按展开状态隐藏、恢复，原文件和未保存内容不变。

### Requirement: Agent Skill selection reuses the project library

角色 Skills 选择 SHALL 只提供全局库中已安装的 Skill 的选择与预览，引用整个 Skill 目录，不在 Agent 页创建、导入、编辑或删除全局资源。取消选择 SHALL 只解除该角色引用。角色指令 SHALL 可单独编辑、保存或清空，保存后仍属于该角色。普通资源维护 MUST NOT 创建 Task、触发模型调用或自动发送用户草稿。

#### Scenario: Unselect for Worker while retaining the resource
- **WHEN** 用户取消 Worker 对某个共享 Skill 的选择
- **THEN** 项目目录及其他角色的选择保留，后续 Worker 可用清单更新，系统不删除支持文件或发起任务

#### Scenario: Edit Main supplementary instructions
- **WHEN** 用户保存 Main 的角色指令
- **THEN** 后台保存其 AGENTS.md，TaskLead 与 Worker 的内容不变；保存失败时原文和编辑输入保留

### Requirement: Resource deletion is contextual and explicit

全局 Skill、支持文件和子目录 SHALL 在对象旁的操作菜单提供删除，主说明不提供单独删除。菜单 SHALL 对齐行尾触发项并随滚动定位，底部空间不足时可以向上展开，不受文件树或设置弹窗裁切。确认框 SHALL 说明具体对象、永久删除的全局范围、当前项目中选择该 Skill 的角色（如有），以及目标内已有的未保存修改；整项删除 SHALL 说明导入来源保留。用户取消或 Escape SHALL 保持原数据，确认后以服务端最终事实更新，失败及结果未知不得当作完整成功或自动重发。

删除当前文件后 SHALL 回到仍存在的主说明，删除当前 Skill 后 SHALL 选中相邻项；删空后 SHALL 保留新建与导入入口。删除整项导致 Agent 原有预览失效时 SHALL 返回可用选择或概览，不显示另一项的内容冒充原目标。操作结束或取消后 SHALL 恢复合理键盘焦点。

#### Scenario: Review affected roles before deleting a shared Skill
- **WHEN** TaskLead 和 Worker 正在选择同一 Skill，用户触发删除整项
- **THEN** 确认框明确列出这两个角色；取消不改变数据，成功后从库和两者选择中同时移除

#### Scenario: Remove the final Skill and continue managing the library
- **WHEN** 最后一个全局 Skill 被成功删除
- **THEN** 页面呈现真实空态，新建与导入仍可操作，Agent 选择页也能处理空库

#### Scenario: Open a menu near the bottom
- **WHEN** 用户在桌面或 360px 视口打开底部空间不足的行尾菜单
- **THEN** 菜单对齐其触发项，在可用空间展开且未被裁切。

### Requirement: Resource views remain accessible on narrow screens

Skills 和 Agent 设置 SHALL 具有明确控件名称、可见键盘焦点及可访问的菜单、确认与返回操作。在 360px 视口中，Skills SHALL 先呈现目录，打开文件后使用可阅读的完整内容宽度，返回时定位原目录；三角色概览 SHALL 在自身区域保持可访问，不能撑宽整页。新增后 SHALL 可以继续编辑，删除后不可将焦点留在已移除节点。

#### Scenario: Create and return on a narrow viewport
- **WHEN** 用户在 360px 视口从 Skill 目录新增参考文件并保存，再返回目录
- **THEN** 内容区保持完整可用宽度，返回后原 Skill 可见且焦点合理，页面没有横向溢出

#### Scenario: Use a deletion menu with the keyboard
- **WHEN** 用户用键盘打开对象操作菜单并按 Escape，或打开删除确认后取消
- **THEN** 只关闭当前交互层并回到原入口，设置继续打开，资源和引用保持原值

### Requirement: Connection testing and saving provide separate truthful feedback

模型表单 SHALL 提供独立“测试连接”操作，并呈现测试中、成功或具体失败。测试中 SHALL 防止重复测试和并行保存；测试结束后输入保留，失败后用户可修改并重试，也可独立保存有效配置。用户修改测试相关字段后 SHALL 清除旧结果，旧输入对应的迟到结果 MUST NOT 覆盖当前表单。保存失败、配置冲突及角色选择失败 SHALL 保留用户输入和此前服务端确认值，并说明原因；MUST NOT 将测试成功或未完成的写入显示为配置已保存。

#### Scenario: Show a real connection test result without saving
- **WHEN** 用户对尚未保存的模型执行测试并收到服务端成功响应
- **THEN** 表单显示测试成功，输入仍在，模型库和分配保持此前确认状态

#### Scenario: Ignore a result for changed input
- **WHEN** 一个测试尚未结束，用户修改 API 地址、Key、接口类型或模型 ID
- **THEN** 旧结果不再显示为当前输入已通过测试，用户可测试更新后的输入

#### Scenario: Preserve input after test or save failure
- **WHEN** 测试失败，或保存遭遇写入失败、过期配置冲突
- **THEN** 输入保留并展示对应反馈；此前已保存模型和已确认角色选择不被未保存值替代

### Requirement: Missing model setup has a direct nonblocking path

没有有效模型配置时，工作台 SHALL 显示明确提示及“配置模型”入口，直接打开同一模型设置弹窗，仅要求建立默认模型。用户 SHALL 仍能查看历史任务和会话、编辑并保留草稿；尝试发送或执行被配置校验拒绝时 SHALL 提供对应入口，不显示消息已发送或工作已启动。配置完成后 SHALL 保留原会话、文字和附件，用户自行发送，MUST NOT 自动补发。已有受支持配置可用时 SHALL 如实显示来源，不因没有新增全局记录而错误阻断。

#### Scenario: Set up a model from an unsent draft
- **WHEN** 用户已有文字和附件草稿，在未配置状态尝试发送并进入模型设置
- **THEN** 草稿保留，消息未提交；保存默认模型后留在设置，关闭设置返回原会话，由用户自行发送

#### Scenario: Read history before setup
- **WHEN** 尚无有效模型配置，用户只查看已保存任务、消息或成果
- **THEN** 历史和真实状态可访问，不要求先完成模型配置，也不自动弹出阻断历史阅读的设置窗口

### Requirement: Task monitoring opens only from the final task detail entry

工作台 SHALL 在原任务卡片打开的同一 TaskDetails 中，紧接执行日志之后、所有原详情分区的最下面增加“Token 与运行数据”入口。初次进入、重开详情或切换 Task 时 SHALL 默认关闭监视器，只有明确触发入口才显示对应任务数据。入口外 MUST NOT 常驻用量数字、缓存提示或预览。新增入口 SHALL 保持现有看板、卡片、顶栏、聊天，以及 Todos、Worker Team、日志的排列、默认展开与功能；查看监视器 MUST NOT 创建会话或触发工程执行。

#### Scenario: Open the unchanged board and existing task detail
- **WHEN** 用户进入看板，再通过原卡片打开 Task 详情
- **THEN** 主页没有新增用量展示，原详情各分区保持既有行为
- **AND** 新入口位于执行日志之后，监视内容尚未打开

#### Scenario: Inspect another task or reopen the detail
- **WHEN** 用户关闭监视器和详情，随后打开同一或另一个 Task
- **THEN** 入口仍默认关闭，明确触发后只查询并展示当前 Task
- **AND** 不遗留另一个 Task 的合计、成员或阅读状态

### Requirement: The selected B dialog prioritizes whole-task and per-agent token attribution

监视器 SHALL 采用用户选定的 B 分组账页：在可读、紧凑且受视口约束的弹窗中，左侧呈现任务合计，右侧按总 Token 从高到低逐 Agent 呈现用量。有数值时，每个执行 SHALL 直接显示名称、模型、状态、总 Token、输入、输出、缓存读取、缓存写入和命中率，已结束或被替换的成员仍保留。身份与头像 SHALL 与原执行记录一致。输入 SHALL 明确包含缓存，输出包含推理；同一计量单位的显示保持一致。对比条形 SHALL 表示消耗数量，而不是任务完成进度。主要内容 SHALL 直接可读，不为查阅每个 Agent 的缓存额外切换页面，也不通过缩小正文制造密度。

上下文、Reasoning、公开执行步骤、经过时间及交付证据 SHALL 位于默认收起的“执行与交付”，使用相同任务和执行来源。文字 SHALL 用于辨认字段、对象与必要边界，不常驻教程、重复合计或无意义提示。正式视图 MUST NOT 包含 A/C 方案、原型切换栏、演示数据、场景控制、成本、编排、工具调用监控或底部“返回任务详情”栏。

#### Scenario: Compare all agents without opening each row
- **WHEN** 用户从有用量的 Task 打开监视器
- **THEN** 能直接看到任务合计及每个 Agent 的六项用量，识别主要消耗者并比较缓存
- **AND** 已完成成员的数据仍参与合计，条形与数值表达相同消耗关系

#### Scenario: Read optional technical and delivery detail
- **WHEN** 用户展开“执行与交付”
- **THEN** 可以查看当前或最后记录的上下文估算、成功压缩次数、可用 Reasoning、公开步骤、经过时间和真实交付证据
- **AND** 缺少某项证据不会被演示内容替换，也不改变原交付与验收结果

### Requirement: Token amounts use decimal compact units without losing exact counts

监视器中的 Token 数量 SHALL 统一采用十进制缩写：K 为 1000、M 为 1000000、B 为 1000000000，1000 以下不附加缩写。缩写后的视觉数值 SHALL 最多保留两位小数并去掉尾零；在 K/M 边界舍入为 1000 时 SHALL 向更大单位进位，不显示 1000K 或 1000M。规则 SHALL 同时用于任务合计、逐 Agent 总量与输入/输出/缓存分项，以及 Reasoning、上下文占用量和窗口容量。

精确整数 SHALL 在悬停提示与可访问文本中保留，不必增加常驻完整数字、格式切换设置或操作栏。缩写 SHALL 仅作用于展示，MUST NOT 改变接口原值、保存精度、排序、加总、条形长度或命中率计算。百分比、时间、成员数、文件数、压缩次数及未知状态 SHALL 保持原有格式和含义；真实 0 SHALL 显示为 0，不能变为未记录或 0K。

#### Scenario: Read compact task and agent amounts
- **WHEN** 任务或 Agent 的 Token 原值分别为 2482000、1240000、500000、45000
- **THEN** 视觉数值分别为 2.48M、1.24M、500K、45K，不显示多余的 .00
- **AND** 相应悬停提示与可访问文本保留 2,482,000、1,240,000、500,000、45,000 等精确计数

#### Scenario: Round and carry at a unit boundary
- **WHEN** Token 原值为 1085000、999994、999995 或 999999999
- **THEN** 分别显示为 1.09M、999.99K、1M、1B
- **AND** 不出现 1000K/1000M，也不把舍入后的数值写回统计数据

#### Scenario: Format technical token detail consistently
- **WHEN** 主账页显示缩写，而执行明细包含 92000 的上下文占用、200000 的窗口容量及 68000 的 Reasoning
- **THEN** 明细分别显示 92K / 200K 和 68K，并保留精确原值
- **AND** 上下文百分比、经过时间与压缩次数继续使用原有格式

#### Scenario: Preserve zero unknown and weighted calculations
- **WHEN** 一个已回传的缓存读取为 0、另一个字段不可提供，任务的命中率由原始输入计算为 82.4%
- **THEN** 零值仍为 0，不可提供仍使用原有缺失状态，命中率仍为 82.4%
- **AND** 即使输入等缩写值经过舍入，也不根据这些展示字符串重新计算比例或合计

### Requirement: Missing usage is one compact task-level state

Task 没有任何可用用量记录时，监视器 SHALL 显示一次任务级说明，隐藏整组空白合计与逐字段空指标，并随内容缩小。对于执行过但没有记录的 Task，SHALL 说明用量未记录，保留已知参与 Agent 的身份、模型与状态；MUST NOT 把“未记录”作为放大的数字，或对每个空字段重复显示。尚未开始与等待回传 SHALL 使用各自含义，不显示虚构的百分比。真实零值 SHALL 正常显示。存在部分记录时 SHALL 保留可核对数值和所有已知成员，以一次范围提示和紧凑的缺失成员状态表达不完整，不用空值淹没可用信息。

#### Scenario: Open a historical task without usage
- **WHEN** 用户打开一个保留了成员身份、但没有用量记录的旧 Task
- **THEN** 弹窗只显示一次“用量未记录”及必要原因，以紧凑成员列表保留已知身份和状态
- **AND** 不呈现一屏输入、输出、缓存都为“未记录”的空壳，不显示 0 Token 或 0% 命中率

#### Scenario: Wait for the first report
- **WHEN** Task 尚未开始，或已开始但模型尚未回传用量
- **THEN** 分别显示尚未产生或等待回传，不误认为历史未保存
- **AND** 首份真实回传到达后自动显示正常账页，不自动展开次要明细

#### Scenario: Show real zero and partial history honestly
- **WHEN** 有效输入的缓存读取确实为零，或同一 Task 还有没有统计记录的其他成员
- **THEN** 有效零值显示为 0 和 0%，可用数据正常呈现
- **AND** 缺失成员不按零处理，任务合计表明已记录部分，避免把小计当作完整消耗

### Requirement: Monitor interaction preserves readability and the original detail context

监视查询 SHALL 按打开状态启用，并通过已有实时数据更新刷新对应任务。更新 SHALL 保持弹窗打开状态、次要内容的展开选择及正在阅读的位置，不强制展开信息。弹窗 SHALL 有明确任务身份、键盘可访问的关闭入口、焦点约束和窄屏布局；主要阅读只使用一个纵向滚动区域，不能嵌回原详情底部的小滚动框。关闭或 Escape SHALL 仅关闭监视器，保留原 TaskDetails、其展开状态和日志阅读位置，并将焦点交回入口。原详情仍按既有方式独立关闭。

#### Scenario: Close monitoring while retaining the original task detail
- **WHEN** 用户已展开 Worker Team 或阅读日志，然后打开并关闭监视器
- **THEN** 回到仍打开的同一 TaskDetails，原展开状态和阅读上下文保留，焦点回到监视入口
- **AND** 关闭不暂停任务、不停止模型或重建会话

#### Scenario: Usage updates during inspection
- **WHEN** 用户正在监视某 Task，实际新用量到达
- **THEN** 同一视图的任务合计和 Agent 数字更新，不需要重开弹窗
- **AND** 不重置阅读位置或强制展开“执行与交付”，其他 Task 的数据显示保持各自归属

#### Scenario: Read on desktop and narrow screens
- **WHEN** 用户在桌面或 360px 宽视口打开监视器
- **THEN** 数字、字段、成员身份和关闭入口可读可操作，窗口受视口约束且页面不横向溢出
- **AND** 同屏比较在空间允许时直接呈现，窄屏以相同分组顺序阅读，不为塞进旧详情而缩小字级

### Requirement: Agent questions use one inline chat interaction

Main 与 Task Chat SHALL 在发起 Agent 的消息内使用同一种内嵌交互框承载提问，显示明确的问题和必要说明。文字回答 SHALL 使用同一种支持短文本与多行编辑的文字区域；单选 SHALL 使用单选控件，多选 SHALL 使用复选控件，两者 SHALL 允许补充或直接输入文字回答。单选、多选选项 MUST NOT 因为被推荐而默认提交或默认选中。确认/拒绝及操作按钮 SHALL 使用明确动作名称。

控件 SHALL 位于原聊天上下文，支持浮动和左侧嵌入布局；用户无需打开新页面或弹窗填写答案。界面 SHALL 沿用已确认原型中的清楚文字层级、连续选项列表和选中反馈，正式视图 MUST NOT 包含原型场景切换、演示数据及演示状态控制。

#### Scenario: Read and answer a question in either Agent conversation
- **WHEN** Main 或 TaskLead 在自己的会话中提出单选问题
- **THEN** 用户在该 Agent 消息内读到问题、可选项及文字回答入口
- **AND** 推荐项有明确提示，但用户没有操作时保持未选中

#### Scenario: Enter short or multiline text
- **WHEN** 用户回答文字问题，输入短句或多行描述
- **THEN** 同一个文字区域保留完整输入和换行，用户无需切换控件类型

#### Scenario: Operate without leaving the conversation
- **WHEN** 用户在浮动或左侧嵌入 Chat 回答问题
- **THEN** 问题和控件均留在聊天消息中，既有会话切换和底部聊天输入保持可用

### Requirement: Explicit submission creates one visible answer

输入文字、选择或取消选择 SHALL 只编辑当前答案，MUST NOT 自动发送。文字、单选、多选问题 SHALL 提供一个“确认发送”动作；确认/拒绝及操作按钮本身 SHALL 完成一次明确提交，不再要求第二次确认。成功后 SHALL 在原会话追加一条可读的用户消息，并将原问题展示为紧凑的已回答记录；旧问题的可提交性 SHALL 以服务端当前事实为准。

提交期间 SHALL 防止重复操作；明确失败时 SHALL 保留用户输入并显示就近错误，尚未确认发送状态时 SHALL 先核对会话记录，不能自动重发。切换会话 SHALL 保留当前页面中各问题的未提交输入；刷新后 SHALL 从已保存历史还原问题与已接受答案，不承诺保存未提交草稿。控件 SHALL 支持键盘、可读名称和可见焦点，并在 360px 宽视口保持文字及操作可达；长内容在聊天区域内滚动。

#### Scenario: Choose before submitting
- **WHEN** 用户选择一个单选项，或勾选和取消多个复选项
- **THEN** 界面显示当前选择，聊天历史没有新增用户消息
- **AND** 仅在明确提交后发送该答案

#### Scenario: Confirm once and retain the answer
- **WHEN** 用户提交一个有效答案
- **THEN** 原会话出现恰好一条对应问题的用户消息，原问题显示已回答且不能再次提交
- **AND** 用户无需到聊天输入框再次点击发送

#### Scenario: Use a confirm or action button
- **WHEN** 用户点击问题中的确认、拒绝、重试、取消或继续按钮
- **THEN** 对应选择作为一条回答发送给提问 Agent，按钮不会直接执行任意客户端动作
- **AND** 不再出现重复确认步骤

#### Scenario: Switch sessions with an unfinished answer
- **WHEN** 用户在会话 A 的问题中选择或输入后，切换到 B 再返回 A
- **THEN** A 的当前页面草稿仍可编辑，B 的内容不受影响
- **AND** 如果问题已经在服务端回答或被新问题替换，旧草稿不能覆盖当前事实

#### Scenario: Handle a failed or ambiguous submission
- **WHEN** 提交被明确拒绝，或网络中断导致发送结果尚未确认
- **THEN** 界面保留输入并显示真实反馈；不确定的结果通过读取会话核对
- **AND** 不通过自动重发产生重复用户消息

#### Scenario: Use keyboard and narrow layouts
- **WHEN** 用户用键盘选择选项、编辑文字并提交，或在 360px 宽视口操作
- **THEN** 控件具有可读名称和可见焦点，问题及提交按钮可在聊天区域内到达，页面不横向溢出
- **AND** 换行、输入法确认与消息发送有明确区分，不因确认输入法候选词而发送答案

### Requirement: Goal confirmation shares the question surface and preserves execution semantics

创建任务及目标变更的候选确认 SHALL 使用与通用提问一致的聊天内嵌框结构，保留目标标题、目标描述、验收条件及参考材料。创建任务 SHALL 提供“确认并创建”和“暂不创建”，目标变更 SHALL 使用对应明确的确认及拒绝动作。确认和拒绝后 SHALL 在原会话显示相应用户消息及已处理状态；点击旧卡片不能提交不同版本的目标。

#### Scenario: Create a task from the unified confirmation surface
- **WHEN** 用户阅读 Main 的目标确认框并点击“确认并创建”
- **THEN** 会话记录该目标的执行确认，Task 通过既有确认流程创建，原卡片成为已处理记录
- **AND** 目标描述、验收条件及选定材料仍属于此次被确认的目标

#### Scenario: Decline a proposal or inspect an old card
- **WHEN** 用户拒绝当前候选目标，或回看已经处理及被替换的目标卡片
- **THEN** 用户能辨认拒绝或失效状态，旧卡片无法再次发起确认
- **AND** 普通方案确认和任务执行确认保持明确区别

### Requirement: Task deletion is available only in task details

未删除 Task 的“删除”入口 SHALL 位于原 TaskDetails 的任务标题右侧，与顶部关闭详情入口分开；卡片 MUST NOT 显示删除按钮。入口 SHALL 默认采用次要操作样式，指针悬停及键盘焦点可辨认，名称和就近提示 SHALL 明确移入回收站的含义。普通删除可逆，不增加永久删除确认弹窗。

用户触发后，界面 SHALL 提供“正在删除…”或“正在停止任务…”反馈并防止重复提交，后台尚未确认前保留卡片。成功后 SHALL 移走卡片，若仍打开同一 TaskDetails 则关闭它并回到原任务集合，提示“已移入回收站，可在设置中恢复”；MUST NOT 自动跳转回收站或关闭用户后来打开的另一个任务。若当前聊天仍属于被删除 Task，SHALL 切回发起 Main 并保留各会话原草稿；用户已切到其他会话时 MUST NOT 抢占其选择或混用草稿。停止失败 SHALL 保留任务并展示原因；响应结果不确定时 SHALL 核对当前事实，不能把接收请求当作成功或自动重复删除。关闭详情不取消已接受的删除操作。

#### Scenario: Delete from task details and return to the board
- **WHEN** 用户从卡片打开详情并删除该任务
- **THEN** 删除按钮提供处理反馈，成功后同一详情关闭、卡片移除，用户仍在看板并看到回收站提示
- **AND** 查看卡片和复制 ID 不会误触删除，任务卡片本身始终没有删除入口

#### Scenario: Keep another task open while deletion finishes
- **WHEN** 删除尚在处理，用户关闭原详情并打开另一个任务，随后删除成功
- **THEN** 对应卡片和统计更新，另一个任务的详情仍保持打开，原任务不会因关闭面板而重新执行

#### Scenario: Leave a deleted task conversation without losing drafts
- **WHEN** 用户当前正在被删除 Task 的聊天中，删除成功
- **THEN** 当前聊天回到发起 Main，原 Task 和 Main 的未发送草稿仍各自保留，不把原 Task 草稿发到 Main

#### Scenario: Report an unconfirmed stop honestly
- **WHEN** 后台无法确认停止或删除请求的结果暂时未知
- **THEN** 界面保留任务卡片和已打开的同一详情，显示实际失败原因，不显示“已移入回收站”提示
- **AND** 结果未知时重新读取当前任务、快照和回收列表以核对事实，MUST NOT 自动重发删除请求

### Requirement: Settings recycle bin supports inspection and recovery in place

设置的“回收站”分类 SHALL 展示当前项目已删除任务的标题、原执行状态、删除时间及任务 ID，并提供打开详情、复制完整 ID、恢复与彻底删除。标题 SHALL 直接打开看板复用的同一个 TaskDetails；MUST NOT 另建简化详情。回收站任务的详情 SHALL 明确其归属，继续展示原 Todos、团队、日志、材料及监视入口，支持复制完整任务 ID、恢复和彻底删除。关闭详情 SHALL 返回原设置分类及列表位置，并将焦点交回对应入口；恢复或彻底删除导致入口消失时 SHALL 回到就近可用位置。

恢复成功 SHALL 移除回收行并反馈原任务已恢复，原执行状态保持，不自动执行。查看、复制、浏览回收站 SHALL 不触发模型调用或任务恢复。读取及操作失败 SHALL 就近提供实际原因；空列表 SHALL 显示真实空态。桌面和 360px 窄屏 SHALL 保持标题、按钮、键盘焦点及滚动可用，列表操作彼此独立。

#### Scenario: Inspect and copy an ID without restoring
- **WHEN** 用户在回收站复制一个任务 ID，再点击它的标题
- **THEN** 完整 ID 已复制，原任务仍在回收站，同一个 TaskDetails 展示该任务的实际内容
- **AND** 关闭详情回到原回收列表与入口焦点，不丢失设置内尚未保存的模型草稿

#### Scenario: Restore from the list or shared details
- **WHEN** 用户从回收站列表或该任务详情恢复一个暂停任务
- **THEN** 对应回收行移除，任务回到正常看板且仍暂停，用户得到恢复反馈，没有后台执行自动开始

### Requirement: Permanent deletion has an explicit irreversible confirmation

回收站列表及其中任务的详情 SHALL 提供文字明确的“彻底删除”。触发后 SHALL 展示指定任务身份、不可恢复后果和保留对话、附件及工程文件的边界，要求一次明确确认；用户取消时 SHALL 保持原任务和当前查看上下文。确认后 SHALL 依据后台最终结果移除对应回收行并反馈成功，失败时 SHALL 保留行及真实反馈，不谎报完成。彻底删除详情中的任务后 SHALL 返回回收列表，不遗留找不到任务的空详情。界面 MUST NOT 提供自动到期清理或把普通删除当作彻底删除。

#### Scenario: Cancel or confirm permanent deletion
- **WHEN** 用户在回收站任务详情触发彻底删除，先取消，之后重新触发并确认
- **THEN** 第一次操作保留任务和详情；第二次在后台确认后移除该任务、返回回收列表，并如实显示空列表或剩余任务

### Requirement: Chat offers inline candidates for commands, files and Skills

Main 和 Task 的可编辑 Chat SHALL 共用输入框候选菜单。`/` 在草稿开头匹配工作台命令，`@`、`$` 在光标处的独立标记分别搜索文件和 Skills。候选 SHALL 随当前会话和查询更新，展示文件名及相对路径或 Skill 名称及描述。菜单 SHALL 支持方向键、点击、Tab 和 Enter，并提供可读的高亮项和无匹配反馈。Esc SHALL 关闭菜单并保留草稿。

`$` 菜单 SHALL 仅展示候选列表及必要的搜索反馈，不显示标题、范围切换或底栏。候选 SHALL 按当前会话角色的有效项目 Skill 清单过滤（Main 或 TaskLead），每项第一行显示名称、第二行显示简介；长文本不得撑宽列表。选中 Skill SHALL 仅插入草稿，不发送消息。

#### Scenario: Filter candidates while editing the middle of a draft
- **WHEN** 用户在任意已有正文之间键入独立的 `@cha` 或 `$rev`，继续输入并用方向键移动高亮
- **THEN** 候选按当前标记、输入和会话更新，用户能够区分同名文件
- **AND** 按 Enter 或 Tab 只替换光标处的未完成标记为相应行内标签，保留周围正文和现有标签

#### Scenario: Dismiss candidates without changing the draft
- **WHEN** 用户在候选打开或查无匹配时按 Esc
- **THEN** 菜单关闭，焦点与草稿保留，原查询未编辑时菜单不立即重开

#### Scenario: Use suggestions in the existing layouts
- **WHEN** 用户在可编辑的浮动收起、浮动展开或左侧 Chat 中打开候选，包括 360px 宽视口
- **THEN** 菜单就近于输入框显示，可用键盘和指针操作，视口内保留输入和发送入口

#### Scenario: Open the compact Skill list in either chat
- **WHEN** 用户在 Main 或 Task Chat 输入 `$` 或继续输入查询
- **THEN** 只展示对应角色有效清单中匹配的候选，当前候选高亮，名称和简介分占两行；无结果或失败时只显示相应反馈

### Requirement: Chat slash commands reuse existing workbench actions

菜单 SHALL 在 Main 提供 `/new`、`/resume`、`/model`、`/thinking`，在 Task 提供 `/resume`、`/model`。`Tab` SHALL 补全当前高亮命令，`Enter` 或点击 SHALL 执行选中的可用命令。手输完整命令也可执行。工作台命令 SHALL 复用现有入口及能力判断，执行时不发送聊天消息。没有已选引用且未命中工作台命令的手输内容 SHALL 沿用既有消息和 SDK 处理路径。

#### Scenario: Invoke session actions from the composer
- **WHEN** 用户在 Main 输入 `/ne` 后按 Tab 再按 Enter，或在任一会话选择 `/resume`
- **THEN** 前者新建并打开 Main，后者打开现有会话选择器，各会话草稿和执行归属沿用原操作的规则

#### Scenario: Invoke model and thinking settings
- **WHEN** 用户执行 `/model`，或在 Main 执行 `/thinking`
- **THEN** 前者打开已有模型设置，后者打开已有 Main 思考强度菜单或给出已有能力限制说明
- **AND** 打开入口本身不发送消息或提交设置，`/model` 在模型尚未配置时也可打开

#### Scenario: Protect material already in the composer
- **WHEN** 用户尝试执行可识别的工作台命令，同时草稿还带着参数、其他正文、引用或附件
- **THEN** 系统说明该命令需要单独执行，保留全部待发送内容，不执行命令或提交消息

### Requirement: Selected references are atomic inline draft items

选中的文件或 Skill SHALL 在正文光标处显示为原型 B 的行内标签，文件标签可辨认完整相对路径，标签可整块删除。正文允许引用多项资源。引用 SHALL 与对应会话的文字草稿一起切换、恢复和提交。提交被拒绝时 SHALL 保留草稿及附件并说明原因。已接受的消息 SHALL 在原会话历史中保留可读的文件路径和 Skill 名称。

#### Scenario: Use a file and a Skill in one message
- **WHEN** 用户选择 `$code-review` 和工作区文件，再继续写正文或添加附件
- **THEN** 两个标签和正文组成同一草稿，选择动作不发送，真正发送时只提交一条消息
- **AND** 用户删除其中一个标签时，其他内容保留，已删除引用不随消息发送

#### Scenario: Restore a draft and keep edits made during sending
- **WHEN** 用户切换会话或刷新后返回含行内引用的草稿，随后提交并在响应返回前继续编辑
- **THEN** 每个会话恢复自己的文字和引用，接受响应用于清理已提交版本，之后的编辑保留
- **AND** 发送被拒绝时，用户能在原会话继续编辑原草稿

### Requirement: Evolution speaks in tasks updates and outcomes

任务演进 SHALL 以“任务、更新、项目成果”等产品语言呈现图形、图例、状态说明、系统生成的节点名称、提示和可访问名称。独立工作区 SHALL 隐含在 Task 的推进路径中，不成为用户必须理解或管理的独立对象。系统生成的演进界面 MUST NOT 暴露 Git、Worktree、branch、commit、main、HEAD、SHA 等工程概念、原始提交编号、分支名或工程路径。隐藏工程概念 MUST NOT 改写用户提供的任务标题、真实执行日志或既有交付证据。

#### Scenario: Inspect the graph without version control knowledge
- **WHEN** 用户打开包含并行执行、暂停及已交付任务的演进图
- **THEN** 用户能识别任务的开发路径及各任务真实状态，任务标题与状态清楚可读
- **AND** 版本数据仅用于准确连接路径，主路径可显示简洁时间刻度；工程标识、记录类别和记录数量不出现在画布中

#### Scenario: A task title mentions a technical topic
- **WHEN** 用户的任务标题本身包含技术名词，或查看已有任务的真实执行日志
- **THEN** 其原始内容继续如实显示，不因演进图隐藏工程概念而被替换或删改

### Requirement: Evolution opens the existing board task details directly

演进图上的任务卡片 SHALL 单击直接打开该卡片对应的现有看板任务详情。两个入口 MUST 使用相同 Task 身份、数据和详情界面，保留既有进度、Worker Team、执行日志与可用操作，不增加简化详情、预览弹窗或中间确认步骤。关闭由演进图打开的任务详情 SHALL 回到原演进图，保留画布查看位置及缩放，并将焦点恢复到原任务入口；从看板打开的详情 SHALL 保持原有返回行为。

#### Scenario: Both entries show the same task
- **WHEN** 用户分别从演进图任务卡片和看板同一 Task 的卡片打开详情
- **THEN** 两处直接显示同一任务的现有详情，其进度、成员和执行日志来自相同记录
- **AND** 演进图入口不要求再次点击“查看任务”或经过独立任务摘要

#### Scenario: Return to the graph after inspecting a task
- **WHEN** 用户移动、缩放演进图，打开任务详情后关闭
- **THEN** 原演进图仍处于刚才的查看位置和缩放，键盘焦点回到触发该详情的任务卡片

#### Scenario: Use the same details with the keyboard
- **WHEN** 用户通过键盘聚焦演进图任务卡片并激活
- **THEN** 同一任务详情打开，原有的团队展开、日志筛选及关闭操作仍可通过键盘使用

### Requirement: Evolution provides a canvas without update detail surfaces

演进图 SHALL 使用完整的演进内容区展示树形关系，不预留右侧详情栏。画布 SHALL 以横向深色「项目成果」主线、清晰的任务分出与汇回轨道、贴近各自轨道可读水平段或末端的紧凑任务标牌，真实分出和汇回 SHALL 平滑转向呈现关系。任务路径和标牌 MUST NOT 互相遮挡。画布 MUST NOT 增加版本记录圆点、类别说明或记录数量；主路径可显示简洁时间刻度，时间刻度 MUST NOT 打开侧栏、独立弹窗或另一份任务详情。任务详情的入口 SHALL 保留在任务标牌上。

#### Scenario: Open the full canvas
- **WHEN** 用户打开任务演进
- **THEN** 画布占满演进内容区的可用宽度，没有“更新详情”或其他右侧详情栏

#### Scenario: Inspect the development path
- **WHEN** 用户浏览开发路径
- **THEN** 路径连续可见，没有额外的记录圆点、“界面改动/进度记录/资料归档”等文字或记录数量
- **AND** 主路径仅显示必要的时间刻度，点击时间不打开其他界面

#### Scenario: Read a single task at first glance
- **WHEN** 画布只有一条任务轨道
- **THEN** 主线、轨道和标牌组成紧凑画面，不为未占用的任务轨道预留空间

#### Scenario: Read parallel and sequential tasks together
- **WHEN** 多个任务有相同的实际起点、相互重叠的推进区间或前后相继的推进区间
- **THEN** 真实同源任务共用分岔位置，重叠路径分轨，不重叠路径在不遮挡标牌时复用轨道
- **AND** 后续任务从实际来源分出，状态及任务关联不构成分岔或汇回依据

#### Scenario: Read parallel paths without tracing through cards
- **WHEN** 画布有并行、汇回及尚未接入的任务
- **THEN** 深色主线与较轻分轨易于辨认，标牌不遮挡路径，未接入任务不伪造轨道

### Requirement: Evolution remains usable with absent or changing history

看板 MUST NOT 在任务演进打开前主动请求演进历史。演进视图 SHALL 读取真实任务和版本记录；打开视图以及已有实时通道收到相关任务状态、版本或交付变化后，视图 SHALL 更新相应内容，不依赖用户刷新页面。尚未取得起点或没有实际更新的 Task SHALL 保持可发现、可打开详情，不虚构更新或连线。任务工作区缺失、版本引用不可读取或读取失败时，系统 MUST 如实提示受影响的历史不可用，不把缺失数据显示为正常空记录或捏造来源；仍可读取的任务详情与其他历史 SHALL 保持可访问。

首次读取且尚无可用历史结果时，弹窗 SHALL 保留标题、关闭按钮和 Escape 退出；正文只显示居中的轻量加载指示及本地化状态文字，状态须可被辅助技术感知并尊重减少动态效果偏好。系统 MUST NOT 将等待当作空历史或绘制临时任务卡片、骨架、画布及缩放控件。响应可用后 SHALL 直接呈现真实布局，不加人为延时；已有可用结果时，后台刷新 SHALL 保留演进视图。

#### Scenario: Load history only when opening Evolution
- **WHEN** 用户停留在看板且未打开任务演进
- **THEN** 不请求演进历史
- **AND** 打开任务演进时读取真实历史

#### Scenario: The initial history response is pending
- **WHEN** 项目已有任务且首次历史结果未返回
- **THEN** 正文仅显示「正在读取演进记录…」或对应翻译及轻量加载指示
- **AND** 结果返回后直接显示真实轨道与未接入任务

#### Scenario: No task has been created
- **WHEN** 项目没有正式 Task
- **THEN** 演进视图展示真实空态并引导从 Main 开始，不载入原型示例任务

#### Scenario: A task has no recorded starting point
- **WHEN** 已创建的 Task 尚未获得实际起点
- **THEN** 该任务出现在未接入历史的任务区域，状态与看板一致，且可以直接打开现有详情
- **AND** 不为其安排假的起点、更新或交付结果

#### Scenario: A relevant task changes while the graph is open
- **WHEN** 既有实时通道报告新任务、任务状态、实际版本引用或交付结果发生变化
- **THEN** 演进视图更新真实卡片和可确认的开发路径，任务身份和画布查看位置保持稳定

#### Scenario: One task history cannot be reconstructed
- **WHEN** 某 Task 的工作区或版本引用无法读取，不能确认部分历史
- **THEN** 视图指出该任务相关历史暂不可用，保留任务真实状态与详情入口，不绘制未经确认的连线
- **AND** 其他仍可读取的任务与历史继续显示

### Requirement: Evolution canvas navigation works across supported viewports

演进画布 SHALL 支持平移、缩放和适应画布，首次打开 SHALL 在桌面及 360px 窄屏把至少一张实施中的任务卡完整置于可读视野内；桌面 SHALL 同时尽量呈现项目主线与附近轨道；没有实施中的任务时 SHALL 优先展示近期真实成果；后台刷新 MUST NOT 重置用户取景，鼠标滚轮围绕指针位置缩放，使用户能够查看超出当前视口的任务。桌面和 360px 窄屏下，图形溢出 SHALL 限制在画布内，不撑宽整页；任务卡片和画布操作 SHALL 保持可访问名称及可见键盘焦点，任务状态 MUST NOT 仅由颜色表达。

#### Scenario: Navigate a graph larger than the viewport
- **WHEN** 用户在桌面或 360px 窄屏查看超出当前画布范围的任务
- **THEN** 用户能平移或滚动到目标任务，使用缩放与适应画布，并打开对应的现有任务详情
- **AND** 整页没有被图形撑宽，执行中、暂停及已交付等状态有可读文字

#### Scenario: Zoom around the pointer
- **WHEN** 用户在画布内滚动鼠标滚轮
- **THEN** 画布围绕鼠标所指的位置放大或缩小，任务和更新的相对关系保持不变

#### Scenario: Compact evolution header
- **WHEN** 用户打开任务演进
- **THEN** 标题和关闭入口位于紧凑单行中，关闭按钮旁不附加文字，标题行高度不超过 32px，正常无错误时画布距弹层顶部不超过 56px

#### Scenario: Zoom controls float inside the canvas
- **WHEN** 用户打开、平移或缩放开发路径
- **THEN** 缩放控件位于画布左下角并保持可操作的位置，不随路径平移缩放
- **AND** 画布下方没有 Footer 或常驻操作说明

#### Scenario: Recent execution in long history
- **WHEN** 桌面或 360px 用户首次打开有较长历史与实施中任务的演进图
- **THEN** 至少一个实施任务的标牌无需先平移或缩放即可阅读

### Requirement: Chat previews can be tried before answering

Main Chat SHALL 在普通消息宽度内展示可看的图片或可操作的 HTML 原型，并提供「新窗口打开」。有多个方案时，预览内 SHALL 提供悬浮切换入口；单份说明图可直接阅读。下方的关联问题 SHALL 复用已有内嵌提问交互，允许单选附文字或纯文字、显式确认后提交。回答后同一预览只出现一次，修订在原位置显示。

#### Scenario: Move from a real user request to trying a prototype
- **WHEN** 用户发送需求，Main 发布带两个方案的原型并发出关联问题
- **THEN** 用户可在浮动或侧栏 Chat 中直接操作原型，例如打开日志、返回列表和切换 A/B
- **AND** 切换或试用不会预选问题答案、发送消息或代替下方的确认发送

#### Scenario: Select something other than the visible variant
- **WHEN** 用户正在试 B，在问题卡中却选 A，并补充“默认展示日志”后确认发送
- **THEN** Chat 显示一次用户提交的 A 与补充意见，原问题收为已回答，Main 的文字反馈可读
- **AND** 若 Main 修订，原卡显示采用 A 的新内容；若只需确认选择，也不会在回复下复制一份原型

### Requirement: A detached preview gives the full viewport to the artifact

从 Chat 打开独立窗口时，工作台 SHALL 呈现正在查看的同一预览、当前方案及可交接的试用视图。原型 SHALL 使用整个浏览器可视区，图片 SHALL 等比完整显示。所有 PiDone 控件 SHALL 浮在内容之上，每次打开窗口时预览菜单默认展开，支持切换、手动收起、键盘重新展开及 Esc 收起。原窗口的会话、问题与答案草稿继续可用。

#### Scenario: Open the selected view and return to the conversation
- **WHEN** 用户在 Chat 的 B 方案打开某任务的日志，再点击「新窗口打开」
- **THEN** 独立窗口打开 B 的同一任务及日志视图；首次展开的悬浮菜单提供方案切换、当前方案说明和对话入口
- **AND** 用户关闭预览后可在原 Chat 延续试用前的回答草稿，通过原问题提交一次选择

#### Scenario: Toggle PiDone controls over a prototype or picture
- **WHEN** 用户在桌面或窄屏中打开原型或图片，先收起菜单，再用键盘展开，最后按 Esc
- **THEN** 内容可视区域始终占满窗口；控件及说明不占用页头、侧栏或页脚空间，图片完整且保持比例
- **AND** 收起后有可聚焦的浮动入口，Esc 收起后焦点回到该入口。之后重新打开一个预览窗口时菜单仍默认展开

### Requirement: Interactive preview content is isolated from the workbench

Chat 内嵌、独立窗口与 Task 附件预览 SHALL 对 Agent 生成的内容使用相同的权限边界。原型内的演示操作仅影响试用视图；生成内容 MUST NOT 取得工作台文档、浏览器存储、模型凭据或本地执行接口的权限。目录预览、源码和导出 MUST 限于该入口获准读取的原型目录。普通 Markdown 和用户上传的 HTML/SVG 附件保持既有显示或下载语义。

#### Scenario: Inspect generated content without granting workbench privileges
- **WHEN** 用户在任一入口操作带脚本的交互原型
- **THEN** 原型可以运行自身的演示交互，但不能读取宿主会话、替用户提交答案或触发工程操作
- **AND** 普通用户附件仍按既有策略处理，附件扩展名本身不能开启可执行预览

#### Scenario: Open an unavailable preview
- **WHEN** 独立窗口的地址指向不存在或不属于指定会话的预览
- **THEN** 窗口如实提示预览不可用，不展示其他会话的内容

### Requirement: Board header shows the current project active Worker total
看板 Header SHALL 在任务统计组内单独显示当前项目实际执行的 Worker 头像与总数，按执行身份去重，不受筛选影响，不添加独立状态条或常驻说明句。数字 SHALL 有提示与可访问名称；确认空闲显示 0，无法确认显示「—」，不展示过期头像。

#### Scenario: Project Worker execution changes
- **WHEN** 当前项目多个 Worker 并行，包含同名的不同执行身份，且任务被搜索或标签筛选隐藏
- **THEN** 总数实时包含全部实际执行的 Worker，不包含排队、空闲、等待用户、暂停、结束、Main 或 TaskLead

#### Scenario: Activity available and unavailable
- **WHEN** 最后一位 Worker 结束、连接随后中断并重新同步
- **THEN** 分别显示 0、「—」以及重新确认的项目实际总数

### Requirement: Board header fits and reacts with real Worker avatars
看板 Header SHALL 按可用宽度尽量展示完整的真实 Worker 头像，优先保留搜索、任务演进和真实总数。头像变化 MUST 由实际活动或尺寸变化触发，不轮播；真实公开输出的反馈 SHALL 尊重减少动态效果偏好。

#### Scenario: Header width changes
- **WHEN** 在桌面使用侧栏压缩看板，或在 360px 窄屏打开看板
- **THEN** 头像按实际可用宽度增减，不显示半张头像，不挤走控件或撑出屏幕，总数仍包含隐藏 Worker

#### Scenario: Worker emits public output
- **WHEN** 已可见 Worker 产生新公开输出
- **THEN** 该头像原位轻弹，不调序
- **WHEN** 未可见 Worker 产生新公开输出且有头像位
- **THEN** 它滑到首位再轻弹，末位让出，而总数不变；减少动态效果时直接换位

### Requirement: Sent chat image attachments open in a workbench modal
Main 和 Task 聊天历史中已发送图片的缩略图 SHALL 通过点击或键盘激活，在当前页面打开仅显示所选图片的弹窗，不另开窗口或标签页。弹窗 SHALL 显示文件名和完整、等比适应可用视口的图片，加载失败时就地提示。焦点 SHALL 留在弹窗内，关闭后回到触发入口，不改变聊天滚动位置、草稿或当前会话。该行为 MUST NOT 改变附件接口或权限。

#### Scenario: Preview from Main or Task history
- **WHEN** 用户点击或通过键盘激活 Main 或 Task 历史消息中的已发送图片缩略图
- **THEN** 当前工作台显示以文件名标识的弹窗，完整图片在桌面和窄屏视口内等比显示，不新开窗口或标签页

#### Scenario: Dismiss without losing chat context
- **WHEN** 用户操作弹窗内的关闭按钮、按 Esc 或点击遮罩
- **THEN** 弹窗关闭，焦点回到原缩略图，聊天滚动位置、草稿和当前会话保持不变

#### Scenario: Image fails to load
- **WHEN** 所选图片无法加载
- **THEN** 弹窗内显示加载失败提示，仍可正常关闭

#### Scenario: Other attachment and preview entry points are unchanged
- **WHEN** 用户操作待发送附件、目标卡参考材料、已发送文本或代码文件，或 Main 发布的图片和 HTML 原型
- **THEN** 入口维持原有行为，不使用聊天附件图片弹窗

### Requirement: Workbench language follows browser preferences or an explicit choice
The workbench SHALL offer Follow browser, 简体中文, and English in a single labeled native select in the existing gear settings. The navigation and heading SHALL show only 语言 in Chinese or Language in English; Follow browser SHALL also use only the active language. It SHALL apply choices immediately without a save action and remember them in the current browser and origin when storage is available.

#### Scenario: Automatic language selection
- **WHEN** a user first opens the workbench, clears site data, or selects Follow browser
- **THEN** the first supported browser preference wins in order, with all Chinese variants mapped to Simplified Chinese, English variants mapped to English, and English used if neither matches

#### Scenario: Manual override
- **WHEN** a user selects a language using a pointer or keyboard on desktop or a narrow screen
- **THEN** the interface switches without refreshing and stays on the Language category, an explicit language overrides browser preferences after reload or reopening, and the two language names remain in their own languages

#### Scenario: Storage unavailable
- **WHEN** the browser prevents preference storage
- **THEN** the selection works on the current page and displays the existing storage warning without claiming it was saved

### Requirement: Workbench localizes product-owned presentation without changing content
The workbench SHALL render product-owned copy and accessible names in the active language, use locale-aware date, time, and number formats, and update the document language. Language changes SHALL preserve working state, execution, and source content.

#### Scenario: Localized workbench surfaces
- **WHEN** users view the board, detail, evolution, monitor, chat, product controls, settings, or browser notifications
- **THEN** fixed product labels, statuses, instructions, empty states, errors, and tooltips use the active language, while known operation errors preserve available raw diagnostics and do not guess translations of third-party feedback

#### Scenario: Switching during active work
- **WHEN** a user changes language while working
- **THEN** the current view and conversation, draft, pending attachments, unsaved form values, and background work survive; task names, tags, messages, Agent output, attachments and raw logs are unchanged

### Requirement: Chat displays actual per-reply execution activity

Main 与 TaskLead Chat SHALL 在回复署名之后、正文之前用一行展示本轮已确认的实际 Thinking 档位及最新公开执行动态，不重复显示处理占位。动态 MUST 按会话和回复归属，由实际公开事件推进；没有事件 MUST NOT 轮播，未知档位或进度 MUST NOT 猜测。服务端 MUST NOT 向 Chat 发送私有推理、凭据或未经批准的原始参数和输出。

#### Scenario: An event arrives during a reply
- **WHEN** 当前回复收到新的公开执行动态
- **THEN** 该回复的单行动动态向上切换到新内容，其他回复不受影响，流式正文继续显示
- **AND** 无新动态时内容保持不变，减少动态效果偏好下不使用滚动过渡

#### Scenario: Read the activity log and revisit it after the reply
- **WHEN** 用户用键盘或指针激活状态行
- **THEN** 同一回复内展开或收起可滚动的本轮日志，键盘焦点可见，上翻时新日志不强拉到底
- **AND** 回复结束自动收成一行且可重新展开，停止或失败如实标识且无进行中动画

#### Scenario: Use either existing Chat layout
- **WHEN** 用户在桌面或窄屏使用浮动或左侧 Chat
- **THEN** 状态行及原有输入、正文、历史和停止或暂停操作仍可用，既有无动态数据的历史保持可读

### Requirement: Gear settings use responsive category navigation
齿轮设置 SHALL 保留模型、Skills、Agent、通知、回收站、日志和语言七个分类及现有入口；切换分类时标题、关闭按钮及导航位置保持稳定，长内容可滚动。导航与正文 SHALL 共用弹窗白底，以留白分隔，不用整块灰底或贯穿竖线；只有当前分类常驻浅灰蓝高亮，悬停和键盘焦点可辨。

#### Scenario: Desktop settings
- **WHEN** 用户在桌面以中文或英文打开或切换设置分类
- **THEN** 左侧导航图标等宽且不被挤压，完整标签单行显示，模型列表与分配区双栏对齐，模型配置作用范围可见

#### Scenario: Narrow settings
- **WHEN** 用户在 360px 窄屏打开设置并浏览分类
- **THEN** 分类维持单行横向滚动，键盘聚焦屏外分类时自动使其可见，模型列表与分配区上下排列，弹窗不超出视口且关闭与内容控件可达

#### Scenario: Switch categories while editing
- **WHEN** 用户带着未保存的表单或聊天草稿切换分类，或在语言页更改语言
- **THEN** 未保存内容不丢失；关闭设置后焦点返回原入口

### Requirement: Resource settings distinguish scope from migration warnings

Skills 与 Agent 设置 SHALL 使用相同的页头排版，标题居左、数量或项目指令入口居右，范围说明另起一行与标题对齐，分隔线位于整块页头下方。迁移警告 SHALL 与日常说明分开呈现，保留原对象、路径和警告含义。

#### Scenario: Read the resource scope in either language
- **WHEN** 用户在桌面或 360px 窄屏查看任一页（中文或英文）
- **THEN** 页头说明自然换行，无截断或横向溢出，数量清晰可见且项目指令入口可用
- **AND** Skills 说明同一系统账号的 PiDone 项目共享库、文件新增和编辑影响使用该 Skill 的项目、新建或导入不自动分配；Agent 说明 Skills 选择与角色指令仅在当前项目生效且按角色配置

#### Scenario: Read a migration warning with a long path
- **WHEN** 旧项目产生迁移警告
- **THEN** 两页都单独显示完整警告，长路径可以换行，目录、角色内容和原有操作仍可达

### Requirement: Completed column prioritizes recent formal deliveries

看板的已完成列 SHALL 按正式交付时间从新到旧排列。无搜索与标签筛选时，默认 SHALL 展示最近 5 条；超过 5 条时 SHALL 在同一列底部提供标明剩余条数的展开按钮，展开后在同一列显示其余任务并在列底提供收起按钮。按钮 SHALL 支持鼠标及键盘，窄屏仍可操作；展开的任务 SHALL 打开原任务详情，刷新 SHALL 恢复默认折叠。文字搜索、标签或两者组合 SHALL 覆盖所有未删除任务，并直接显示匹配项，不应用 5 条限制。展示规则 MUST NOT 改变归列、项目统计、任务数据或交付流程，也不得引入归档或设置入口。

#### Scenario: Show the five latest formal deliveries by default
- **WHEN** 无筛选时看板有不超过 5 条正式交付任务
- **THEN** 所有已完成任务均按正式交付时间倒序显示，没有展开按钮
- **WHEN** 另一个任务正式交付，使已完成任务超过 5 条
- **THEN** 新交付排在最前，只显示最新 5 条，列底显示准确的剩余条数；仅合入未正式交付的任务仍按既有规则归列

#### Scenario: Expand and collapse older tasks in place
- **WHEN** 用户用鼠标或键盘操作已完成列底按钮
- **THEN** 在同一列展开或收起其余任务，展开后能打开原详情，窄屏亦可操作
- **AND** 页面刷新后恢复默认折叠

#### Scenario: Find older tasks without expanding the column
- **WHEN** 用户输入文字、选择标签或同时使用两者，匹配默认折叠的旧任务
- **THEN** 匹配的旧任务直接出现，无需展开，项目完成统计不变

### Requirement: Existing workbench surfaces share presentation conventions

看板、聊天、任务详情、任务演进、运行数据和设置 SHALL 共用同一灰蓝主题，使用一致的表面、边框、文字层级和焦点反馈。主按钮 SHALL 使用深灰，执行状态 SHALL 保留绿色和可读状态文字。操作图标和头像 SHALL 保持源图形比例。设置、任务演进和运行数据窗口 SHALL 在视口内居中，窄屏侧边留白一致。任务详情 SHALL 继续从右侧打开。

#### Scenario: Compare normal and narrow workbench surfaces
- **WHEN** 用户在桌面和 360px 窄屏打开看板、聊天、详情和设置
- **THEN** 相同用途的控件呈现一致的颜色、边框和焦点反馈，标题与所属内容左边缘对齐
- **AND** 看板、聊天和文件树中的图标以及 Agent 头像保持原始比例

#### Scenario: Open centered dialogs from their existing entries
- **WHEN** 用户依次打开设置、任务演进或任务详情里的运行数据窗口
- **THEN** 窗口居中，标题与关闭入口紧凑且可见，窄屏两侧留白一致
- **AND** 长内容可在窗体内滚动，关闭后返回原操作上下文和可用焦点入口

#### Scenario: Inspect titles across dialogs and the task drawer
- **WHEN** 用户在桌面或窄屏打开设置、演进、运行数据、任务详情、资源弹窗或图片预览
- **THEN** 顶栏统一为 36px 单行，使用纯白背景，底部没有分隔线，标题和关闭入口分别在左右两端
- **AND** 长标题在单行省略并保留可访问全名，副标题或任务上下文在正文呈现，原有关闭方式和焦点契约继续适用

### Requirement: Workbench select fields align and remain keyboard accessible

模型分配、接口类型、语言选择和日志成员筛选 SHALL 使用有可访问名称的原生 Select。相邻字段 SHALL 保持一致的控件高度和文本起点，同组模型分配 SHALL 对齐左右边缘。支持应用自定义菜单时，列表 SHALL 与触发器对齐，当前选项可辨，长值可在列表中完整阅读。浏览器提供系统列表时 SHALL 仍可完成选择。

#### Scenario: Read a long model name in the same field group
- **WHEN** 用户在桌面或窄屏查看包含长模型名称的分配区
- **THEN** 长值不增加单个控件高度，四个分配下拉框的左右边缘对齐
- **AND** 打开下拉列表可读取完整选项名称

#### Scenario: Dismiss an open select inside a dialog
- **WHEN** 用户在弹窗中打开 Select 并按 Escape
- **THEN** 只收起列表，焦点回到 Select
- **AND** 再次按 Escape 沿用外层弹窗关闭行为

#### Scenario: Change language with a single visible heading
- **WHEN** 用户从齿轮设置打开语言页并用键盘或指针选择语言
- **THEN** 内容区只显示一次语言标题，该标题同时为 Select 提供可访问名称
- **AND** 用户可在收起的语言 Select 上用方向键立即切换，现有语言偏好、页面位置和草稿契约继续适用

### Requirement: Workbench displays the PiDone brand artwork

工作台顶栏 SHALL 在原品牌图标位置以 25×25 CSS px 显示完整 PiDone Logo，保留白色底片、其内部留白及蓝星和绿勾的原始相对位置。白底外的棋盘格 MUST NOT 显示，轻微阴影仅出现在底片外沿。浏览器标签页 SHALL 使用同源的本地小图。两处小图去重合计 MUST NOT 超过 4 KiB，工作台构建及首屏 MUST NOT 包含或请求 README 所用原尺寸图。

#### Scenario: Open the workbench on desktop and mobile
- **WHEN** 用户在桌面或 360 CSS px 宽度打开工作台
- **THEN** 原位展示 Logo 并保留 PiDone 字标、项目名称和设置入口的布局
- **AND** 浏览器可以加载同源的标签页图标，首屏不请求原尺寸图或外部品牌资源

### Requirement: Settings display a bounded service log tail
日志分类 SHALL 仅在进入或手动刷新时读取有上限的尾部，必要时跨轮转文件，用单个可滚动、可选择的纯文本区域按原顺序保留换行与缩进。界面 SHALL 用中英文固定文案区分尾部查看与完整导出。

#### Scenario: Inspect recent output
- **WHEN** 用户打开日志或手动刷新
- **THEN** 视图定位底部，用户可向上翻阅已加载内容；离开该分类后不发起查询，不轮询或订阅

### Requirement: Service log export streams the saved project snapshot
导出 SHALL 将导出开始时仍保留的全部已保存日志按从旧到新流式传输为单个 `.log` 文件，不在服务端或浏览器 JS 内存载入全文。读取、导出失败和空日志不得显示为成功。接口 SHALL 沿用 Host/Origin 校验，只访问当前项目数据目录内应用拥有的固定日志文件，不接受客户端路径。

#### Scenario: Export a log larger than the tail
- **WHEN** 用户导出有更早内容的日志且导出期间产生新写入或轮转
- **THEN** 成功下载包含快照内尾部之前的旧记录，不漏段、不重复，不包含快照开始前已淘汰的历史或边界后的内容

### Requirement: Service output collection is bounded and preserves diagnostics
服务 SHALL 保留原终端输出，异步收集 PiDone 进程 stdout/stderr，不另行采集聊天、Task 执行记录、子进程原始输出或浏览器异常。收集不得因慢盘或失败阻塞核心业务或无界积压，不得暗示捕获无遗漏。应用 SHALL 保留既有凭据保护。

#### Scenario: The log sink becomes slow or unavailable
- **WHEN** 日志磁盘写入变慢或失败
- **THEN** 服务继续处理正常业务并保留既有终端输出，查看与导出不承诺包含未保存的输出

### Requirement: Service logs rotate within a fixed retention window
服务日志 SHALL 每份至多 10 MiB，达到上限自动轮转，最多保留当前及 4 份历史，超限只淘汰最旧份，不新增配置。使用指南 SHALL 说明保留上限、尾部与全文导出范围。

#### Scenario: Rotate and restart
- **WHEN** 输出超过单份上限、产生多轮轮转并正常重启
- **THEN** 按从旧到新的顺序继续保留及追加，不超过文件大小和数量上限，不补录启用前的终端历史，也不为尾部视图裁剪磁盘文件

#### Scenario: Read a tail across rotated files
- **WHEN** 当前文件不足以覆盖尾部读取范围且仍有历史文件
- **THEN** 尾部跨文件连续显示，且读取总量仍有上限

### Requirement: 演进图区分执行状态和公开输出

任务演进 SHALL 使用共享主题区分清晰的项目主线与较轻的任务分轨，保持真实分出、并行与汇回。已开始实施且仍在执行的任务 SHALL 使用浅绿强调卡面、与标题同排的文字状态牌及轻呼吸点，仅在真实轨道末端显示短光流；同时执行的真实轨道光流 SHOULD 错峰。光流 MUST NOT 表示提交或进度。待开始、暂停中、已暂停和终态 SHALL 保持静止。断线、关闭演进或启用减少动态效果 SHALL 停止演进动效；恢复时 MUST NOT 补播历史输出。

真实新公开 Worker 输出 SHALL 只向对应卡片提供复用看板 Header 像素头像的轻跳反馈和最新可见日志。头像与日志 SHALL 并排位于标题下方，且无真实公开输出时不虚构头像或日志。单行日志 MUST 固定高度、超长省略，不改变画布位置或卡片布局；完整日志仍由该卡片打开原有任务详情。未知来源 MUST NOT 被当成 Worker。首次打开与重开 SHALL 静态显示已有的最新合格公开 Worker 输出（如有），不播放历史反馈。高频输出 SHALL 合并为最新行，不排队播放、触发演进请求、Git 读取或拓扑重算；视图关闭时不执行演进专属动画或渲染。实现 SHALL 复用既有实时通道且不新增轮询、每卡请求或全量日志加载。

#### Scenario: 实施任务具有真实分轨
- **WHEN** 用户查看实时连接中的任务演进，任务已开始实施且仍在执行
- **THEN** 卡片状态点轻呼吸且只有真实任务轨道末端出现短光流，其他非执行任务保持静止

#### Scenario: 执行任务没有轨道或连接断开
- **WHEN** 实施任务没有真实可画轨道，或视图断线、关闭、开启减少动态效果
- **THEN** 不虚构轨道；适用的状态和日志保持静态可读，恢复实时显示不补播旧输出

#### Scenario: 多个 Worker 实时产生输出
- **WHEN** 一个任务中的已知 Worker 连续产生公开输出
- **THEN** 仅相应任务卡片合并更新一行日志和头像反馈，不移动卡片、不刷新历史，仍可进入完整详情

#### Scenario: Show existing output without replay
- **WHEN** 用户打开或重开已有合格公开 Worker 输出的演进图
- **THEN** 最新行与真实 Worker 头像静态可见，只有正常实时通道收到的新合格输出才触发相应卡片反馈

### Requirement: 任务演进窗口可放大和应用内全屏
任务演进从看板新打开时 SHALL 使用原普通窗口。标题右侧 SHALL 按顺序显示放大／还原、全屏／退出全屏和关闭的独立图标按钮；全屏时隐藏放大／还原。按钮 SHALL 无常驻文字，提供中英文悬停提示、可访问名称及可见键盘焦点。放大 SHALL 保留看板边缘；全屏 SHALL 仅覆盖浏览器内容区，不进入浏览器原生全屏。

#### Scenario: 切换窗口模式及逐级退出
- **WHEN** 用户通过按钮进入放大，再进入全屏
- **THEN** 退出全屏或按 Escape 返回放大；放大时按 Escape 还原普通窗口；普通窗口按 Escape 关闭并恢复入口焦点
- **AND** 从普通窗口进入全屏后退出时直接回到普通窗口

#### Scenario: 直接关闭
- **WHEN** 用户在任一模式激活关闭按钮
- **THEN** 直接回到看板并恢复任务演进入口焦点；再次打开使用普通窗口

### Requirement: 演进窗口切换保留画布上下文
改变窗口模式 SHALL 保留画布查看位置与缩放，左下角缩放、适应画布及拖动平移 SHALL 继续可用。桌面和 360px 窄屏均 SHALL 支持三种模式，不撑宽整页。加载、空态和历史不可用语义 SHALL 不变。

#### Scenario: 从共用任务详情返回
- **WHEN** 用户从任一窗口模式操作画布，再通过标牌打开并关闭看板共用任务详情
- **THEN** 恢复原窗口模式、画布查看位置、缩放及原标牌焦点

### Requirement: Settings use flat lists and shared controls
设置正文 SHALL 使用白底平面列表、细分隔线及对齐的工作台控件，不使用浅色卡片包裹普通配置分组；保留现有提示、错误及必要日志容器层级，样式不影响其他工作台界面。

#### Scenario: Inspect model and notification settings
- **WHEN** 用户查看模型列表、分配下拉、模型编辑表单、通知开关及能力状态
- **THEN** 列表和分组易于扫描，字段边缘对齐，按钮、输入、选中及焦点反馈与工作台语言一致，原有操作与状态文字完整保留

### Requirement: Evolution lays out relationships at readable local scale
任务演进 SHALL 在一张图内按真实拓扑和标牌所需空间排布，使用连续深色项目成果主线及较轻分轨；连续无关系变化的更新 MAY 聚合为可读水平段，但 MUST 保留真实分出、汇回、跨轨关系及已汇与其后真实未汇更新的区别。缺失不得补成边；有可核实的部分保留且指明缺失，没有可画更新或可信起点的任务以独立卡进入既有详情，不分配空轨。

#### Scenario: Overlapping and repeated paths
- **WHEN** 多个任务同源或轨道范围发生重叠
- **THEN** 同源在真实接点分出，各轨可分别追至真实汇回或末端，重叠避让，非重叠且不碰撞可复用轨道
- **AND** 连接平滑且保留水平段，不为每次内部更新拉开间距

#### Scenario: Task badges sit against their track
- **WHEN** 显示已汇和未汇任务
- **THEN** 已汇轨优先在主线上方，标牌贴水平段上方；未汇轨优先在下方，水平端点优先抵标牌左缘且不穿卡，真实连接及避让优先
- **AND** 无合格静态输出的卡只显示标题与状态，有合格输出保留；执行卡保留固定高度日志位，仅真实内容显示头像与文本，不影响排布

#### Scenario: Cold open with recent same-source deliveries
- **WHEN** 无实施任务且最近成果区段含最新同源双分轨
- **THEN** 1280×800 普通窗口默认可读完整双牌、共同分岔、两处汇回与更早真实上下文
- **AND** 360×800 默认可读双牌和主线局部，不需先拖或缩且不撑宽页面

#### Scenario: Cold open with parallel execution
- **WHEN** 真实同源分轨中两项任务正在实施
- **THEN** 桌面普通窗口默认可读主线、共起点的两条执行轨和完整标牌；360px 默认至少可读一张完整执行牌与相贴末段
- **AND** 只有未接入实施任务时初始视野优先显示独立执行卡

#### Scenario: Focus by real results rather than activity
- **WHEN** 首次打开且没有实施任务
- **THEN** 取景优先最近真实汇回，否则优先最近真实轨道，否则优先真实任务入口；消息或状态更新时间不构成汇回
- **AND** 定位后后台刷新、窗口模式切换、详情往返不重置视野，详情关闭恢复入口焦点；已有按需加载、错误、离线与活动契约保持

### Requirement: Task attachments are the primary entry for adopted prototypes

工作台 SHALL 在有原型引用的目标卡中展示选定方案、版本及可试用入口。确认后以 Task 详情的附件区作为主入口，列出标题、目录路径、更新时间、预览及导出。讨论 Card SHALL 提供同一目录的轻量预览和前往已关联 Task 的入口。没有原型时，工作台 MUST NOT 增加原型占位区、必填项或跳过操作。

#### Scenario: Confirm a different alternative from the default

- **WHEN** 用户比较 A/B 后指定 B，Main 提出含 B 的目标
- **THEN** 用户能在目标确认卡打开 B 并一次确认执行；随后从 Task 详情或原 Card 的 B 入口可操作同一份文件，从 Card 可打开该 Task
- **AND** 只讨论或拒绝目标时仍可使用原 Card，且没有指向虚构 Task 的入口

#### Scenario: Ordinary task has no prototype controls

- **WHEN** 用户打开未引用原型的目标确认卡或 Task 详情
- **THEN** 正常目标和已有普通附件照常显示，页面没有空原型区、附加问题或执行前置动作
- **AND** 同一会话已展开时，视口外的历史原型卡只显示名称；进入可视区或主动预览才请求其资源

### Requirement: Preview, inspect and export a prototype directory

工作台 SHALL 从原型目录唯一入口 index.html 渲染效果，可切换查看实际文本文件的只读源码并手动刷新。导出 SHALL 按请求生成包含完整相对目录结构的 ZIP，传输后不常驻存储。目录或入口丢失时 SHALL 明示该附件不可用，并使预览与导出不可执行。

#### Scenario: Refresh and inspect the disk files

- **WHEN** 草稿的 style.css 已修改，用户刷新预览并切换至只读源码
- **THEN** 新样式生效，用户可查看对应 CSS 原文；选择 app.js 时只读显示代码。切回渲染后，脚本和相对路径图片仍工作

#### Scenario: Use the downloaded directory independently

- **WHEN** 用户导出带样式、交互与本地图片的原型，解压后在浏览器打开其中的 index.html
- **THEN** 无需 PiDone 服务即可试用核心交互并看到完整样式与图片；服务器没有为此次导出留下 ZIP 或预览源码副本

#### Scenario: A moved directory cannot be previewed or exported

- **WHEN** 原型目录或 index.html 已经移走，用户从 Task 或关联 Card 打开或刷新
- **THEN** 工作台显示引用路径及不可用提示，预览与导出均不可用；恢复到原路径后手动刷新可再次打开
