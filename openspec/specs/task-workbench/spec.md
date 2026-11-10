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

每条 Task 执行日志 MUST 在第一行依次展示 **Agent Name、MSG TYPE、时间**，下一行直接展示可读的动作、公开消息或结果。Agent Name SHALL 来自实际执行者名称，与 Worker Team 的对应成员一致；TaskLead 动作显示其实际名称，Runtime 自身的动作显示 `Runtime`。用户 MUST NOT 为识别执行者或阅读基本动作而逐条展开日志。模型和执行 ID 的既有可追溯信息 SHALL 保留为补充详情。

#### Scenario: Multiple agents perform different actions
- **WHEN** TaskLead 委派工作，命名为 Frontend Developer 的 Worker 读取文件，另一个 Worker 执行测试
- **THEN** 各条日志分别显示实际执行者的 Name，后接消息类型和发生时间
- **AND** 每条日志下面直接可见对应动作，不把所有动作归为同一个 Agent

#### Scenario: Runtime performs a system action
- **WHEN** Runtime 自身建立工作区或记录 Task 状态变化
- **THEN** 该日志显示 `Runtime`，不伪装成某个 Worker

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

### Requirement: Browser alert controls reflect notification and sound capability

工作台顶栏 SHALL 提供可键盘操作的“开启提醒 / 关闭提醒”控件。页面初次打开或刷新后 SHALL 默认关闭提醒，仅由用户点击开启时申请系统通知权限并启用声音、播放一次短试听。界面 MUST 分别如实反馈系统通知授权与声音是否可用。任一能力被拒绝、不支持或执行失败时，另一项可用能力 SHALL 继续按规则工作，聊天和 Task 执行 MUST 正常继续。关闭提醒 SHALL 停止此后消息的通知与提示音，不撤销历史消息或暂停任务。

#### Scenario: The user enables alerts for the first time
- **WHEN** 用户点击“开启提醒”并允许通知，浏览器允许声音播放
- **THEN** 界面显示通知和声音已启用，播放一次试听；此前页面加载本身未弹出通知权限请求

#### Scenario: Notification permission is denied
- **WHEN** 用户拒绝系统通知权限，但声音已成功启用
- **THEN** 界面显示通知未授权并指引在浏览器网站权限中调整，符合类型的新消息仍播放短提示音，完整正文仍保留在会话

#### Scenario: Sound is unavailable while notifications are allowed
- **WHEN** 浏览器通知已获授权，但声音被阻止、不受支持或无法播放
- **THEN** 界面如实显示声音不可用，符合类型的新消息仍申请显示系统通知，不把播放失败显示为成功

#### Scenario: The user disables alerts and later refreshes
- **WHEN** 用户关闭提醒，随后继续接收消息并刷新页面
- **THEN** 消息和任务继续更新，不播放提示音或申请显示新通知；刷新后控件仍需用户主动开启声音与提醒

### Requirement: Typed messages and notifications preserve conversation context

聊天 SHALL 为 `completion` 和 `attention` 分别显示可读的“已完成”“需关注”标签，不仅以颜色区分。系统通知 SHALL 包含所属 Main 会话名称、消息类型和公开正文摘要。消息到达时 MUST 保留用户当前会话；用户点击通知时 SHALL 尝试使工作台回到前台，并切换、展开该消息所属的 Main 会话以便阅读，保留各会话未发送草稿。通知内容 MUST 使用该消息的公开内容边界，不含私有推理或服务端凭据。

#### Scenario: A message arrives in another Main conversation
- **WHEN** 用户正在会话 B，发起任务的会话 A 收到 `completion` 消息
- **THEN** 通知展示会话 A 的名称、完成类型和结果摘要，当前会话仍为 B；点击通知后展开会话 A，交付成果仍可打开，两个会话各自的草稿保留

#### Scenario: The user reads typed messages without system notification permission
- **WHEN** 用户未授权系统通知并打开包含完成及需关注消息的会话
- **THEN** 完整正文与对应文字标签可读，消息仍属于原 Main 会话
