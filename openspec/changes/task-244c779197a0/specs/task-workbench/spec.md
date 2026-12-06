# Spec Delta

## ADDED Requirements

### Requirement: The Messages bell indicates current Main actions

设置旁 SHALL 提供纯铃铛图标的「消息」入口，支持简中和英文的提示、可访问名称及非视觉待处理状态。只有当前项目任一 Main 会话存在仍可操作的已保存结构化问题、任务提案或目标变更时，才 SHALL 显示单个无数字红点。状态 MUST 依据原卡片当前可操作性实时更新，与提醒投递、历史分页及浏览行为无关；纯提醒与交付不设确认已知悉或未读状态。

#### Scenario: Miss an alert or disable notifications
- **WHEN** 普通提醒、交付与仍待答的 Main 问题已保存，但用户错过 Notify、拒绝权限或关闭提醒
- **THEN** 铃铛仍有红点，用户可主动打开面板回查；新到达的消息不切换当前会话或工作视图，也不自行打开面板、全局 Alert、Toast、横幅或弹窗
- **AND** 刷新后恢复真实待处理与可查历史，不补发 Notify 或提示音

#### Scenario: Reading does not resolve an action
- **WHEN** 两个会话有待处理卡片，用户查看、跳转或关闭面板 / Notify，随后在原卡片处理一项
- **THEN** 浏览与关闭不改变待处理；只移出已处理项，红点保留直到最后一项已处理或失效
- **AND** 替换、撤回或失效的老卡片不再计入待处理；原卡片若依既有流程重新成为可操作，才重新计入

### Requirement: The Messages panel prioritizes actionable cards above bounded history

「消息」面板 SHALL 由用户主动打开，按选定原型第 5 版先展示全部「待处理」，再展示同项目 Main 已保存的其余 `attention` 与 `completion` 消息（包括已处理的相应卡片）。各组时间倒序，按消息 ID 在两组间去重；历史首批有界，可继续加载较早消息。每行 SHALL 有语义图标、公开摘要、来源会话、状态文字和时间，整行可打开原消息；不设页签或代替原卡片的操作。读取中、空、失败和重试 SHALL 在面板内表达。

#### Scenario: Recover older pending work alongside newer deliveries
- **WHEN** 未处理的老问题早于多批提醒或交付，且混有普通聊天、TaskLead / Worker、系统或日志记录
- **THEN** 老问题仍在首组，历史仅显示符合条件的 Main 记录；加载较早记录不会挤掉待处理、混入无关消息或重复展示同一消息
- **AND** 失效或已处理且符合历史条件的卡片可在最近消息中回查，不恢复操作

#### Scenario: Operate the panel with a keyboard or a narrow viewport
- **WHEN** 用户在桌面或 360px 视口用键盘打开面板、移动到条目或关闭
- **THEN** 开关、列表及适用的加载与重试动作均可达，焦点可见，Escape 或关闭按钮将焦点还给铃铛，页面不横向溢出
- **AND** 成功打开原消息时焦点进入原消息；读取失败时可就地重试，不将失败冒充空列表

### Requirement: Opening a message leads to its exact source in Main Chat

点消息行或点击系统 Notify SHALL 按所属 Main 会话及消息身份打开并聚焦原消息或卡片。历史异步加载、首屏定位及实时回复跟随 MUST NOT 把这次定位直接覆盖为最新消息。跳转 SHALL 保留会话草稿及待发送附件；回答、审阅、确认或拒绝仍走原卡片流程。无法读取目标或确认目标不存在时 SHALL 就地说明，不以其他会话或最新消息代替。

#### Scenario: Open an old card in another conversation
- **WHEN** 会话 B 正在编辑，用户从面板或 Notify 选择会话 A 一条远早于最新消息的卡片
- **THEN** 聚焦且显示 A 的对应消息，读取或新回复不会立刻抢走位置；A 和 B 各自的草稿与待发送附件保持原归属
- **AND** 若卡片已处理，仍可回查原记录，但不能再次提交；若仍待处理，用户在原卡片按既有流程操作

#### Scenario: The source cannot be opened
- **WHEN** 消息条目已显示或 Notify 已发出，而原会话或原消息无法读取、已经不存在或不再匹配
- **THEN** 用户在消息条目附近或 Notify 对应的工作台位置得到明确反馈，仍能继续原工作，不误跳到同会话最新消息或无关会话

## MODIFIED Requirements

### Requirement: Typed messages and notifications preserve conversation context

聊天 SHALL 为 `completion` 和 `attention` 分别显示可读的“已完成”“需关注”标签，不仅以颜色区分。系统通知 SHALL 包含所属 Main 会话名称、消息类型和公开正文摘要。消息到达时 MUST 保留用户当前会话；用户点击通知时 SHALL 尝试使工作台回到前台，并按「Opening a message leads to its exact source in Main Chat」定位原消息。通知内容 MUST 使用该消息的公开内容边界，不含私有推理或服务端凭据。

#### Scenario: A message arrives in another Main conversation
- **WHEN** 用户正在会话 B，发起任务的会话 A 收到 `completion` 消息
- **THEN** 通知展示会话 A 的名称、完成类型和结果摘要，当前会话仍为 B；点击通知后定位并聚焦会话 A 的原交付消息，交付成果仍可打开，两个会话各自的草稿保留

#### Scenario: The user reads typed messages without system notification permission
- **WHEN** 用户未授权系统通知并打开包含完成及需关注消息的会话
- **THEN** 完整正文与对应文字标签可读，消息仍属于原 Main 会话

### Requirement: Workbench uses the selected compact header

工作台 SHALL 采用 H2 上下分区：项目顶栏显示品牌、当前项目、本地工作台上下文、「消息」铃铛及统一设置入口，不保留独立提醒设置入口；紧贴看板的任务工具栏显示任务标题、真实总数/执行中/已完成统计及任务搜索。顶栏 SHALL 直接打开同一设置弹窗，包含模型与通知分类；桌面和窄屏入口均使用纯齿轮图标，悬停说明和可访问名称为“设置”，不常驻设置文字。当前项目 SHALL 作为上下文展示，不伪装为尚不存在的项目切换入口；页面 MUST NOT 再常驻独立的大宣传标题与说明区。任务搜索 SHALL 在同一个搜索框按标题、ID 或任意标签文字做不区分大小写的部分匹配，并可通过 Ctrl/Cmd+K 聚焦；折叠未展示的标签仍 SHALL 参与搜索。窄屏可用明确命名的搜索图标展开同一搜索框，Escape 清空文字、收起搜索并返回入口，保留独立的标签筛选。

#### Scenario: Open the compact Index
- **WHEN** 用户打开有真实任务的 Index
- **THEN** 项目上下文与任务工具按 H2 分区，统计来自实际任务，工具栏后直接进入看板
- **AND** 相邻的消息和设置入口可区分，均可通过键盘操作；模型与通知控制仍从同一设置入口到达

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

### Requirement: Workbench switches between four primary views

项目顶栏 SHALL 保留项目身份和设置。固定左栏 SHALL 仅按 Chat、任务看板、任务演进、项目文件、记忆库顺序显示可用键盘与指针操作的纯图标，支持悬停、聚焦名称提示及视觉与可访问选中标记。普通进入无有效并排偏好时 SHALL 默认看板；导航 MUST NOT 重置状态或发送消息。Chat SHALL 保留会话历史、回复、选择与新建会话、草稿和附件、目标与交付卡、停止及暂停语义。

#### Scenario: Switch views and open explicit conversations
- **WHEN** 用户重复激活当前导航或在各视图往返
- **THEN** 保留会话、草稿及附件、看板筛选、文件和阅读位置；从任务详情或消息行主动打开会话、点击通知时仍到达正确的 Chat，新待确认目标本身不触发导航

#### Scenario: Enter Evolution through the workbench rail
- **WHEN** 用户在桌面或窄屏进入工作台并使用指针或键盘激活左栏任务演进
- **THEN** 默认看板切换为主区域的演进图，不打开窗口或改变会话；入口提供双语名称及当前视图标记

#### Scenario: Enter Memory through the workbench rail
- **WHEN** 用户激活左栏记忆库
- **THEN** 工作区显示记忆库并标记当前入口，不发送消息或改变当前会话

### Requirement: Chat can share the work area on demand

空间足够时，Chat SHALL 明示与最近查看的看板、任务演进、项目文件或记忆库并排的动作，默认目标是看板。进入和退出 SHALL 使用不同的图标和操作提示，进入提示指明实际并排目标。并排 SHALL 使用同一个 Chat 在左，工作视图在右；四种工作视图切换不关闭 Chat，选 Chat 图标转独立 Chat；从独立 Chat 切到工作视图不自动并排，退出并排留在工作视图。桌面分隔线 SHALL 可调并使用既有宽度偏好限幅；窄屏 MUST NOT 提供并排，不因缩窄丢失工作视图或会话内容，也不引起整页横向滚动。

#### Scenario: Start, resize and leave split layout
- **WHEN** 用户从文件返回 Chat 并明确开启并排、调宽，再切看板或缩窄窗口
- **THEN** 文件先在右侧打开，切看板可保留 Chat，窄屏保留工作视图及会话内容

#### Scenario: Chat alongside Evolution
- **WHEN** 用户从独立 Chat 查看任务演进，返回 Chat 后明确开启并排
- **THEN** 首次跳转不自动并排，明确开启后右侧显示演进；切换看板、演进或文件仅替换右侧，退出并排留在当前工作视图；360px 时保留工作视图且整页不横向溢出

#### Scenario: Restore split and its work view
- **WHEN** 在看板、任务演进、项目文件或记忆库旁并排 Chat 后普通刷新
- **THEN** 同一浏览器恢复并排及原右侧视图，使用现有宽度偏好并限幅
- **AND** 明确退出并排并停留在工作视图后，刷新默认进入看板；缺失或无效布局记录不影响其他偏好，本地存储不可用不妨碍当前页切换

#### Scenario: Restore standalone Chat and its session
- **WHEN** 用户在独立 Chat 普通刷新，包括从并排通过 Chat 导航转入独立 Chat 后
- **THEN** 桌面和窄屏均直接选中独立 Chat，无看板闪现，不恢复并排；恢复原有效 Main 或 Task 会话及该会话文字草稿
- **AND** 会话失效时沿用既有会话回退且不离开 Chat；主动离开独立 Chat 或没有有效布局记录时，刷新不自动进入 Chat

#### Scenario: Temporarily hide split Chat when space is insufficient
- **WHEN** 缩窄窗口或在窄屏刷新已记住的并排布局
- **THEN** 单栏显示原工作视图且页面不横向溢出，不清除并排偏好；空间恢复且未主动退出时重新并排

#### Scenario: Goal confirmation arrives without moving visible Chat
- **WHEN** 当前会话收到新的待确认目标
- **THEN** 可见 Chat 在原位置展示确认卡，出现、确认及拒绝均不改变并排、右侧视图或分隔线
- **AND** Chat 不可见时仍保持隐藏，包括窄屏暂不显示的并排 Chat；用户可以通过铃铛或 Notify 主动打开原卡片

#### Scenario: Task details leave split layout intact
- **WHEN** 在并排工作区打开并关闭任务详情
- **THEN** 原并排、宽度及右侧视图保持，关闭保留入口焦点返回；用户主动从详情打开会话仍沿用原行为

### Requirement: Chat initially shows the latest messages after page refresh

没有显式原消息定位目标时，页面刷新后会话历史首次可见时，消息区 SHALL 已定位到底部，MUST NOT 先显示顶部旧消息或播放由顶部向下的滚动动画。普通初次定位只作用于消息区初次显示，不改变会话列表、后续手动滚动或既有实时回复跟随；不持久化滚动位置。

#### Scenario: First visible history is already at the bottom
- **WHEN** 刷新时恢复独立 Main 或 Task Chat、恢复可见并排 Chat，或刷新工作视图后首次普通进入 Chat
- **THEN** 有滚动溢出的会话在历史首次可见的画面已显示最新消息，即使历史异步返回

#### Scenario: Keep history loading and reading behavior
- **WHEN** 初次显示遇到加载中、加载失败、空历史或短历史，或用户在完成首次定位后手动上翻
- **THEN** 保留加载反馈和失败重试，空及短会话正常显示，用户可查看旧消息而不被初次定位持续拉回底部

#### Scenario: An explicit message target takes priority
- **WHEN** 用户从消息行或 Notify 首次显式打开 Chat 的历史消息
- **THEN** 消息可见时定位到指定原消息，而不是先显示历史底部再回跳
