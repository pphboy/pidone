# task-workbench Specification

## Purpose

以现有 HTML 原型的视觉和交互为参考，提供能够操作真实 Main 会话和 Task 的 Web 工作台。用户可通过 Chat 协作，在任务看板查看项目的执行动态，从任务详情查看成员、公开日志和验收证据，并从原会话获得可运行的交付成果。项目文件和记忆库提供既有项目资料入口。

## Requirements

### Requirement: Reference-based workbench reflects real objects

Web UI SHALL 采用用户确认的 A 紧凑看板/Card、H2 Header 与最终 D1 一体输入框，提供独立或按需并排的 Chat 与项目文件、Session 列表、四列 Task 看板、任务详情与记忆库。工作台 MUST NOT 提供独立或隐藏的任务演进图、替代监控页或演进历史读取。项目服务 MUST NOT 再提供演进专用历史接口或专用输出推送。Layer 和 Scope SHALL 作为内部组织结构，不为其增加管理页面。界面 MUST 使用真实服务端记录，不将原型演示任务、假进度或假日志作为真实执行数据。

#### Scenario: Open an unused workbench
- **WHEN** 用户进入已打开且尚未创建任何 Task 的项目
- **THEN** 看板展示真实空状态，用户通过 Main Chat 开始讨论和确认目标，而不是看到原型预置的运行任务

#### Scenario: Observe parallel work without a graph
- **WHEN** 当前项目有多个正在实施的任务，各自的活跃 Worker 产生新的公开输出
- **THEN** 看板按原规则显示活跃人数、头像和对应任务的动态，打开各任务的团队页能核对其成员和公开日志，不混用任务、执行或历史证据
- **AND** 断线时活跃数不可确认显示「—」，团队页提示断线并保留上次记录；重连后恢复真实状态并能接收后续动态

#### Scenario: Dedicated graph data is retired
- **WHEN** 打开工作台、切换视图、接收任务变化或重连
- **THEN** 工作台不请求演进历史，项目实时事件不再发送 `worker-output`，现有 `active-workers` 和任务变更事件继续工作
- **AND** 对有效项目直接请求原 `GET /api/projects/<ProjectID>/evolution` 按不存在的 API 处理，不返回版本图数据

#### Scenario: Iterations do not replace verified deliveries
- **WHEN** 用户查看已交付任务及其关联后续任务
- **THEN** 原交付记录和证据仍可查询，后续任务按自身真实状态显示，单有合入记录不能视为完成正式交付验证

### Requirement: Main conversations remain independent and correctly routed

用户 SHALL 能创建和切换多路独立 Main 对话，各自连接使用 Main Harness 的完整 Agent。Main SHALL 负责需求理解、项目变更目标确认、创建 Task 及汇报，实施由 TaskLead 直接完成或组织 Workers 完成。切换 SHALL 不停止后台对话或 Task。Task 进展、暂停原因和交付消息 MUST 仅自动投递给发起 Main。其他 Main 可主动查询当前事实。进展、运行和入口回复 SHALL 依据本次实际操作或查询。

用户明确要求运行既有项目或启停、重启指定服务时，Main SHALL 沿用当前会话的输入、反馈与回复路径，先说明将执行的操作，再直接执行并反馈实际状态及适用的访问入口。临时运行 SHALL 使用普通操作反馈，MUST NOT 添加模式选择、目标确认卡或任务卡，亦不得生成正式交付或替换原交付卡片。需要用户判断的修复目标或实际歧义 SHALL 依现有流程沟通。明确的运行指令无需再次确认。

#### Scenario: Delivery returns to the initiating conversation
- **WHEN** 会话 A 创建 Task，用户切到会话 B，而该 Task 完成交付
- **THEN** 交付消息属于会话 A；会话 B 仍保留独立上下文，并可主动查询该 Task

#### Scenario: Another conversation asks for the current result
- **WHEN** 会话 B 曾讨论某 Task，之后该 Task 已在会话 A 完成交付，用户又在 B 请求查看或运行成果
- **THEN** B 能查询最新状态并检查实际入口；若用户明确要求运行且需要启动，B 直接执行该次运行操作，不继续把旧进度当作当前事实，也不要求先切回 A

#### Scenario: Start a project within the current Main conversation
- **WHEN** 用户在 Main 中明确输入“运行 TODO Demo”，现有项目可直接启动
- **THEN** Main 在原对话说明正在执行的操作，实际检查运行状态后返回可用入口，过程无需重复确认
- **AND** 其他 Main 的会话、草稿和 Task 状态不因该次运行操作改变

#### Scenario: Show an actual runtime failure
- **WHEN** 用户要求运行项目，但启动命令失败或入口未就绪
- **THEN** 当前 Main 说明实际失败原因，MUST NOT 声称运行成功或返回不可用入口。若需修改项目，先明确修复目标供用户确认

#### Scenario: A restart request reports a new runtime result
- **WHEN** 用户在当前 Main 要求将指定项目服务停掉并重新启动
- **THEN** 同一对话反馈实际停止与启动结果，返回经过本次检查的入口，而不是只展示原服务链接或要求创建 Task

### Requirement: Task conversations address their responsible lead

选择 Task 会话 SHALL 将输入投递给同一个使用 TaskLead Harness 的完整 Agent；Task 状态 MUST NOT 导致基础工具降级。运行中确认范围内的实施请求 SHALL 由该 TaskLead 按当前目标版本的执行策略处理；正式目标变更 SHALL 交 Main 明确并遵循既有版本规则。暂停或失败时 SHALL 先明确继续或变更意图，已完成后的新实施需求 SHALL 交 Main 确认关联 Task。普通对话不自动替换已确认目标或恢复后台交付。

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

Task 详情 SHALL 展示任务头。「任务」页依次展示目标、资料、待办，以留白区分各区；「团队」页直接显示成员和执行日志。待办进度 MUST 依据该任务的真实待办，不把未完成标为正在执行。有待办时 SHALL 在分区标题行并排显示短细进度条和完成数，不以独占整行的长条分隔清单。成员身份和数量 MUST 来源于实际执行记录；首页卡片仍最多显示三个 Worker 头像及其余数量，不限制后台团队规模。日志 MUST 保留正确的 Task、执行者和模型归属，不展示私有推理。

#### Scenario: A new worker or result becomes visible
- **WHEN** Runtime 创建 Worker、产生工具结果或更新实际检查项
- **THEN** SSE 使相应 Task 的团队、日志和进度刷新，不依赖浏览器定时器制造事件

#### Scenario: Read a task with a long goal and plan
- **WHEN** 用户打开包含长目标、多条待办和已确认原型的任务
- **THEN** 任务页按目标、资料、待办顺序留白分区，从目标摘要下的「查看全文」打开完整目标；资料区以整行入口聚合本任务的 Change 与已确认原型
- **AND** 短细进度条和已完成数 / 总数在待办标题同行；长待办可换行，始终完整按实际工件顺序只读显示，混合完成和全部完成都保留每一条的真实状态与完成数，不提供展开、收起或勾选操作
- **AND** 没有待办时按已有事实显示空态，没有已确认原型时不留空原型区

### Requirement: Worker surfaces display the adopted thinking level

团队成员卡 SHALL 直接显示该执行保存的档位，不附 `Thinking` 前缀、不要求打开单个成员详情；没有记录时不显示档位。首页 Worker 头像提示 SHALL 继续显示原有名称、模型和 `Thinking: <level>` 或 `Thinking: 未记录`，与详情采用同一执行记录。保存的 `off` SHALL 如实呈现；MUST NOT 展示私有推理。

#### Scenario: A newly created worker exposes its level on the home page and in details
- **WHEN** 系统创建一个记录档位为 `high` 的 Worker
- **THEN** 首页该 Worker 的头像提示包含名称、模型及 `Thinking: high`，详情团队页的成员卡显示 `high`，无需刷新或等待结束

#### Scenario: Multiple workers retain their own levels
- **WHEN** 同一 Task 中两个 Worker 分别采用 `low` 和 `high`
- **THEN** 团队成员卡和首页对应提示分别读取各自档位，完成、暂停、失败后保留，不能用统一 Task 档位覆盖

#### Scenario: The adopted level differs from the requested level
- **WHEN** TaskLead 请求 `high`，但该 Worker 的执行记录采用 `off`
- **THEN** 团队成员卡显示 `off`、首页提示显示 `Thinking: off`，不显示请求值或“未记录”

#### Scenario: Existing worker history has no recorded level
- **WHEN** 用户查看没有保存档位的历史 Worker
- **THEN** 该成员卡不占用档位位置，首页仍提示 `Thinking: 未记录`；两处都不猜测档位

#### Scenario: The model emits private reasoning alongside public activity
- **WHEN** Worker 执行同时产生档位元数据、公开活动和私有推理
- **THEN** 仅展示真实档位和允许公开的活动，私有推理不进入界面或公开执行事件

### Requirement: Worker Team keeps member information readable
团队页 SHALL 直接显示同一任务的真实 TaskLead、Worker 执行记录及人数，保留历史成员。成员条 SHALL 依次显示 TaskLead、状态为 `running` 的 Worker、其他 Worker（`completed`、`paused`、`failed`），同组内沿用原执行记录顺序。每条执行 SHALL 在限高列表中只占一行，显示像素头像、名称、已记录档位、状态图标和文字、详情箭头，宽度允许且有记录时显示执行时长。行内 MUST NOT 常驻大块卡片底色、目标、活动、模型、资源指标、进度条、缺失字段占位或复制按钮。完整名称、状态和有记录的最近活动 SHALL 可通过悬停或聚焦辨认。成员主体、漏斗及翻页按钮在悬停或键盘聚焦时 SHALL 只显示各自对应的单一提示，提示显隐和切换 MUST NOT 改变成员列表布局、滚动范围、翻页状态或日志阅读位置。成员主体用于查看详情，独立漏斗仅切换日志筛选。成员列表与日志独立纵向滚动；查看成员 MUST NOT 新开页面或扩大详情宽度。

#### Scenario: A long model name is displayed with the worker's level
- **WHEN** 历史执行记录包含长模型标识或长成员名，用户查看团队成员行
- **THEN** 模型标识不占行内空间，名称缩略不挡住状态及真实档位，悬停或聚焦可读完整名称；模型信息仍可从已有执行明细读取
- **AND** `off` 如实显示，没有档位不占位；窄屏先让出时长空间，身份、图文状态和操作仍可辨认和使用

#### Scenario: Select a member by execution identity
- **WHEN** 用户通过独立漏斗或原下拉选择某位成员（包括同名成员）
- **THEN** 选中以执行 ID 为准，仅显示该执行日志，再点漏斗或选全部可取消，不打开详情
- **AND** 选择成员后可从日志工具复制该成员 ID，不在每行常驻复制控件

#### Scenario: Discover the independent filter without shifting the row
- **WHEN** 桌面用户悬停成员行、用键盘移入该行或移到其漏斗按钮
- **THEN** 漏斗从默认收起变为可见，不挤动名称和状态；已筛选行的漏斗以及触屏环境下各行的漏斗始终可见
- **AND** 漏斗与翻页等工具按钮只用图标，有可访问名称、悬停和聚焦提示、可见焦点和独立可操作的热区，漏斗可辨认是否选中

#### Scenario: Preview a member without making a short roster scrollable
- **GIVEN** 三名成员全部可见，列表无需滚动，第二名成员名称较长且有档位和最近活动记录
- **WHEN** 用户移入第二行、停留、跨到末行、移到漏斗再移出，或用 Tab 聚焦这些可见控件
- **THEN** 成员预览显示完整名称、档位、状态和最近活动，漏斗显示对应操作提示，均不叠加第二条提示
- **AND** 预览出现前后和切换期间不新增滚动条或翻页按钮，行内各列、相邻行与日志区位置保持不变

#### Scenario: Preview controls in an already scrolled roster
- **GIVEN** 成员列表已有滚动和翻页，用户正在回看日志
- **WHEN** 用户悬停或用键盘聚焦可见成员、漏斗及可用翻页按钮而不激活它们
- **THEN** 每个目标只显示对应提示，成员列和相邻行不位移，列表滚动范围、当前位置、翻页状态、日志筛选及阅读位置不因提示变化

#### Scenario: A large team is inspected alongside the running log
- **WHEN** 成员超出列表可见高度，或用户在日志筛选器选择条外的成员
- **THEN** 可以纵向滚动、翻页并查看总人数；显式选择会定位对应行，已完成或暂停的执行仍可查
- **AND** 成员换组和更新不挤出日志区；不溢出时不显示多余翻页控件，无成员时不影响 Runtime 日志与运行详情访问
- **AND** 对于 42 条执行记录，桌面抽屉及 360px 窄屏都能同时扫读多行并看到日志，成员行不折行，容器无横向溢出

#### Scenario: A member receives a live update while the team is displayed
- **WHEN** 当前团队页收到能确认归属的真实新公开活动或执行状态更新
- **THEN** 只有对应的可见成员行提供轻跳反馈；普通公开活动或不改变排序分组的更新不重排、不移动成员条或日志阅读位置；减少动态模式不播放反馈动画
- **AND** 首次打开、重开及切回团队不重播历史；未知身份或 Runtime 不使成员行跳动

#### Scenario: Inspect active and historical members
- **WHEN** 用户打开含 TaskLead、执行和非活跃 Worker 的团队页，包括执行中 Worker 晚于历史 Worker 创建的情况
- **THEN** 按规定的三组顺序显示全部成员，无论最近一次输出时间如何；尚未结束的模型等待仍按真实 `running` 状态显示，不能因长时间无输出判定为不活跃
- **AND** 各组内部沿用原顺序；没有活跃 Worker 时直接显示负责人和历史成员，不增加空组占位

#### Scenario: Membership or execution status changes during review
- **WHEN** 团队通过现有实时更新接收新成员或 Worker 在执行与非活跃状态间变化
- **THEN** 成员条立即采用最新分组次序，不需要刷新；留在首组的用户看到新的首组排列，正查看历史的用户不被自动拉回首组，阅读锚点及总人数正确
- **AND** 成员选中、可用焦点仍对应同一执行 ID；日志筛选、列表与当前正文阅读上下文不因重排而改变，显式选择条外成员仍可定位
- **AND** 此排序仅作用于成员条，不改变筛选下拉顺序、看板成员、其他执行列表或日志顺序

### Requirement: Local browser access protects server-owned execution

模型凭据的持久化、模型请求和工具执行 MUST 留在本地 Server。模型配置表单 SHALL 仅在内存中临时承接用户主动输入的 Key 并提交给本地设置、模型列表或测试接口；前端 MUST NOT 读取已保存 Key 明文、将 Key 写入浏览器持久存储、直接调用模型服务或执行工程命令。API SHALL 验证输入、登记的项目身份和项目内目标归属，仅允许配置的本地访问来源；用户级模型记录 SHALL 受同一 Host/Origin 限制，不通过项目目录或客户端文件路径选择其归属。操作失败 SHALL 如实反馈。配置、认证和请求诊断中的服务端凭据 MUST 在产生反馈时得到保护。除任务执行记录 ZIP 外，工作台 MUST NOT 将业务文字、文件名或文件内容与模型 Key 作全文匹配。

#### Scenario: A request targets an invalid scope or origin
- **WHEN** 项目级读取或写入请求缺少有效的项目身份、目标不属于指定项目，或来自不许可的浏览器来源
- **THEN** Server 拒绝访问并返回可理解的错误，不读取其他项目的数据、不修改 Task 或启动工具

#### Scenario: Submit a model key without exposing the saved credential
- **WHEN** 用户在设置表单输入并保存 Key，随后重新打开该模型
- **THEN** Key 仅通过本地接口提交，重新读取只返回已保存状态，表单和请求中的 Key 不被复制到浏览器持久存储、消息、事件和公共日志

#### Scenario: List models without a browser request to the provider
- **WHEN** 用户从任一模型表单获取列表
- **THEN** 浏览器只向受本机访问校验保护的 PiDone 接口提交所需连接信息，Key 不放入 URL；编辑留空时仅引用原连接，不取回其凭据

### Requirement: Execution log entries identify their actual agent

「团队」中的每条日志 SHALL 常显实际执行者的像素头像和名称、发生时间、可读的公开摘要，并随公开输出更新，不等调用结束。已确认执行者的头像与成员条和首页使用同一执行身份；Runtime 使用系统图标，未知身份使用中性占位。分类、完整公开命令、长输出、模型和执行 ID SHALL 在同一详情的阅读区按需显示。新输出不会自行打开或切换所读记录。日志行的悬停反馈 SHALL 不遮挡其他记录、不改变行尺寸或阅读选择；阅读器 SHALL 区分事件标题与原始命令。

当前阅读行 SHALL 用整行浅灰蓝圆角底色和略深的执行者名称、行尾箭头表示，不使用左侧竖线。底色 SHALL 包含摘要与输出并在内容两侧留白，保留错误提示与正文的区别。选中、悬停和键盘焦点 SHALL 可分别辨认。

#### Scenario: Multiple agents perform different actions
- **WHEN** TaskLead 委派工作，命名为 Frontend Developer 的 Worker 读取文件，另一个 Worker 执行测试
- **THEN** 各条日志分别显示实际执行者的头像、名称、时间和相应动作的公开摘要；打开正文后可辨认消息类型

#### Scenario: Runtime performs a system action
- **WHEN** Runtime 自身建立工作区或记录 Task 状态变化
- **THEN** 该日志显示 `Runtime` 及系统图标，不伪装成某个 Worker

#### Scenario: Existing history cannot identify its actor
- **WHEN** 一条历史执行日志缺少可确认的 Agent 身份
- **THEN** 界面显示中性占位和未知执行者说明，不关联猜测的成员头像或名称

#### Scenario: Execution details remain collapsed while output arrives
- **WHEN** 用户进入团队页，运行中的调用持续产生公开输出
- **THEN** 日志列表保持摘要，头像、名称、时间、动作和最新公开摘要仍可见并更新，不自动铺满长输出

#### Scenario: The user expands a log entry
- **WHEN** 用户主动打开某条日志的执行详情
- **THEN** 可读取该条可用的完整公开命令、输出、模型及执行 ID；更新其他日志不改变当前条目，私有推理和服务端认证字段仍不可见

#### Scenario: Hover or focus on an execution log row
- **WHEN** 用户指针悬停在长或短日志行，或用键盘聚焦该行
- **THEN** 行仍可辨认、可激活并保留可访问名称，聚焦时立即显示清晰焦点；未选中行悬停底色比选中行更淡，悬停当前或相邻行不覆盖当前项的选中反馈
- **AND** 不出现重复长文本浮层，不改变行尺寸、位置或阅读选择；启用减少动态效果时无需等待悬停过渡

#### Scenario: A long public command opens in the shared reader
- **WHEN** 用户打开含长公开命令的记录，或用上一条／下一条切换到该记录
- **THEN** 事件标题简短并本地化，不用完整命令作标题；原始命令在阅读器仅出现于独立等宽命令区，输出与说明、消息正文按区块区分
- **AND** 身份、时间、状态及适用的模型和执行 ID 仍可读取；长文本在桌面及窄屏不横向撑宽，可用原始内容及现有异常长提示不因排版改变而丢失

#### Scenario: Navigate between entries and return to the list
- **WHEN** 用户打开一条日志，在筛选范围内通过上一条或下一条切换，再返回列表
- **THEN** 列表可见时，只有与当前阅读记录对应的行显示选中反馈；原入口仍可用时，返回焦点回到原入口，焦点不冒充阅读选择
- **AND** 着色变化本身不改变文字位置、换行、行高、热区、筛选或滚动锚点，窄屏仍可按原路径返回

### Requirement: Home task cards keep worker information current

待审核卡片以送审摘要代替执行动态，成员历史仍可从团队页读取。其他首页任务卡片中的 Workers SHALL 随所属 Task 的实际成员创建或成员信息变化自动更新，无需手动刷新页面、切换页面或先打开 Task 详情。已有头像、额外人数 `+N`、名称 / 模型提示 MUST 与详情 Worker Team 使用相同的实际成员记录；继续最多显示三个头像，其余成员以 `+N` 表示。此更新 MUST 保留既有团队历史口径，不因成员完成或暂停就把已有执行记录从团队中移除，也不得混入其他 Task 的成员。

#### Scenario: A new worker appears while only the home page is open
- **WHEN** 用户停留首页且尚未打开 Task 详情，执行中的 TaskLead 创建了新的 Worker
- **THEN** 对应任务卡片自动显示实际成员头像及名称 / 模型提示，原来的等待团队就绪提示随实际情况更新
- **AND** 当成员数超过三个时，额外人数 `+N` 自动更新，其他 Task 的卡片不受影响

#### Scenario: Worker information changes and execution ends
- **WHEN** 显示成员的卡片中已有 Worker 的实际信息更新，或执行进入完成、暂停等状态
- **THEN** 首页已有的成员信息自动与实际记录同步，随后打开详情可看到一致的成员身份和真实状态
- **AND** 完成或暂停的成员记录仍保留在团队历史中，首页人数口径与详情保持一致，不重复增加同一个成员

### Requirement: Home task cards display execution logs at their actual arrival rate

待审核卡片使用交付摘要，实际检查活动在团队页和会话中查阅。其他首页 Task 卡片 SHALL 在紧凑卡片的元信息与成员/检查项区域之间保留独立的单行执行日志，包含实际执行者的头像、名称、可读动作或最新公开输出摘要及事件发生时间。卡片 SHALL 随所属 Task 的真实公开事件到达而更新，无需打开详情或手动刷新，并在对应调用结束前显示已经产生的内容。同一动作的输出增量 SHALL 更新当前内容，新动作 SHALL 按实际发生顺序向上滚入；展示 MUST NOT 等待固定播放间隔、排队播放过时内容或循环播放旧日志。日志数量或内容长度 MUST NOT 使卡片持续增高；用户 SHALL 能从该卡片进入对应 Task 详情查看可用的完整公开记录。卡片 SHALL 沿用详情日志的正文合并与分类口径，正文归为步骤「说明」时不以「公开消息」呈现。已完成卡片在本次正式交付可核实时 SHALL 以实际提交者的头像、名称、交付摘要和提交时间展示该次交付。Main 转发的完成通知不算新的执行动态，空消息也不得覆盖可读内容；后续真实执行动态仍按原顺序更新。

#### Scenario: Tool output reaches the home card before the command exits
- **WHEN** 用户只停留首页，执行中任务的一条仍在运行的命令先输出第一段内容，随后输出第二段内容
- **THEN** 所属 Task 卡片在命令退出前随两次公开输出到达而更新摘要，并保留正确的执行者和时间
- **AND** 不把内容等到调用完成后才一次性显示，也不增加固定的轮播等待时间

#### Scenario: A different agent starts the next action
- **WHEN** 执行中任务的 TaskLead 公开动作之后出现另一个 Worker 的新动作
- **THEN** 新动作在该 Task 卡片的单行位置向上滚入，头像和名称随实际执行者切换
- **AND** 其他 Task 的日志和团队信息不受影响

#### Scenario: A narration streams before the next tool call
- **WHEN** 只停留在首页时执行中任务某位执行者的正文片段陆续到达，随后本轮出现工具调用
- **THEN** 卡片单行日志随片段到达更新同一条内容，并在判定到达后以步骤「说明」呈现，不声称是公开消息
- **AND** 卡片高度、归列与其他 Task 的日志不受影响

#### Scenario: No new public output exists
- **WHEN** 执行暂时没有新公开内容，或 Task 已暂停、完成或失败
- **THEN** 卡片停留在最后可用的真实记录，不自行滚动或循环旧记录
- **AND** 尚无执行记录时显示真实空状态；之后实际到达的结束、失败或停止结果仍可如实显示

#### Scenario: Long or rapidly arriving output remains a compact preview
- **WHEN** 运行中的 Task 产生长输出或连续快速更新
- **THEN** 卡片保持单行可读摘要并跟随最新实际内容，不因等待旧动画或播放队列而落后于当前事实
- **AND** 用户进入同一 Task 详情后能读取对应的可用公开记录，不将单行截断视为删除记录

#### Scenario: Main 转发前后保留可核实的交付摘要
- **WHEN** TaskLead 于 21:54 成功提交正式交付摘要，随后出现无正文的收尾消息，Main 于 21:55 将同次交付转发到发起会话
- **THEN** 看板从取得可核实的提交记录起就显示该 TaskLead 的实际头像、名称、原始摘要的单行预览和 21:54，不因转发改为问号、Main、工具返回值或 21:55
- **AND** 刷新或重新打开有相同记录的历史任务时结果一致，原会话仍可查看转发，卡片仍打开原任务详情，团队公开日志不变

#### Scenario: 缺少当次交付归属依据
- **WHEN** 新旧任务的记录不足以核实本次摘要的提交者，例如只剩 Main 转发、仅有其他版本的提交或执行身份缺失
- **THEN** 卡片不把转发改署为某位成员，也不借用另一版本或任务的提交者；沿用可用真实记录、身份不明时的中性占位或无记录时的空状态

#### Scenario: 交付后仍有实际执行或停止结果
- **WHEN** 交付后收到该任务更新的有效执行记录或 Runtime 停止事件，Main 的完成转发在该事件之前或之后到达
- **THEN** 卡片显示这条新动态的真实身份、内容及时间，既不固定显示交付摘要，也不被转发覆盖；刷新重读仍一致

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

日志 SHALL 按发生顺序排列，旧记录在上、新记录在下。首次进入团队页、更改筛选或显式跳到最新时 SHALL 定位最新匹配记录。后续匹配更新 SHALL 只在读者已在实时底部时跟随，只移动日志区；主动上翻 SHALL 优先于待执行的自动跟随。阅读旧记录时，新事件 MUST NOT 改变所读记录、视口相对位置或焦点。若正在读的记录将退出实时窗口，团队页 SHALL 临时保留一份有界的旧窗口并明确标示正在回看旧记录，后台继续实时接收。旧窗口底部 MUST NOT 被当作实时底部。

#### Scenario: Logs keep arriving in an open task
- **WHEN** 用户进入已有大量记录的团队页后继续收到公开活动
- **THEN** 首次最新记录可见；停在底部时跟随匹配更新，上翻后保持阅读位置，可主动跳到最新继续跟随
- **AND** 不匹配筛选的事件不移动日志区；不循环播放旧记录制造更新效果

#### Scenario: Scroll away while new matching entries arrive
- **WHEN** 在实时底部持续接收匹配日志时，用户用滚轮、触控或键盘主动上翻
- **THEN** 待执行的自动跟随不覆盖主动滚动；用户停止滚动后，后续更新保留同一可见记录及其相对位置，不切换正在看的正文或移动焦点
- **AND** 实时窗口仍可连续回看时，用户自行滚回实时底部即可恢复跟随

#### Scenario: An inspected record leaves the live window
- **WHEN** 用户在当前筛选中阅读较早的条目或其正文，新事件将该记录挤出实时窗口
- **THEN** 所读条目或正文继续可读，保持阅读位置与焦点；当前列表明确提示为有界的旧窗口，不把滚至该窗口末尾当成回到最新
- **AND** 用户点击「跳到最新记录」后回到同一筛选的真实最新并恢复跟随；切换筛选也退出旧窗口并定位新筛选的最新匹配记录

#### Scenario: Switch tasks or reopen the log
- **WHEN** 用户切换到另一个 Task 或关闭详情再打开
- **THEN** 从待审核卡或审核提醒打开时从对应版本验收页开始，其他入口默认从任务页开始；首次进入团队页显示所选任务的最新全队日志，与上一轮筛选、阅读位置及旧窗口隔离

### Requirement: Task details reserve visible space for logs

任务页 SHALL 使用一个竖向阅读区，团队页 SHALL 使用独立的日志阅读区。长目标、长待办、原型、成员数量或视口变化 MUST NOT 阻止在团队页直接查看日志。三个页签及关闭入口 SHALL 保持可操作，不靠缩小正文获得可见空间。

#### Scenario: A task has a long plan and an expanded team
- **WHEN** 任务有长目标、长待办和多名成员，用户从任务页切到团队页
- **THEN** 不必滚过任务内容或展开团队就能看成员和日志；成员列表限高竖滚、日志区独立竖滚，不撑宽详情

### Requirement: Live execution logs preserve public content boundaries

实时日志 MUST 使用所属 Task 中实际执行产生的公开内容，保留正确归属；MUST NOT 展示私有推理、原始私有会话历史或来自模型配置和认证请求的凭据字段，也不把任务其他成员的私有上下文复制为日志。已获准展示的工具输出、工程命令及结果、Worker 共享结果和执行正文 MUST NOT 因包含与模型 Key 相同的文字而被遮盖或丢弃。同一条正文的流式片段 SHALL 合并为一条记录，不再按片段逐行展示。正文 SHALL 按其在本轮的位置呈现：其后仍有工具调用的正文归为该工具步骤的「说明」，本轮收尾的正文为「公开消息」。单条异常长正文 SHALL 明确标记并默认折叠。历史记录 SHALL 继续可读，名称来源不足时 MUST 明确保留未知归属，不编造 Agent Name。

#### Scenario: An agent emits text and private reasoning
- **WHEN** 同一执行过程同时包含公开文字和私有推理事件
- **THEN** 只有公开文字及允许展示的执行事件进入 Task 日志

#### Scenario: One body of text streams in many fragments
- **WHEN** 同一条正文先后到达多个流式片段，或用户重新打开该 Task
- **THEN** 这些片段显示为一条记录，内容随输出增长就地更新，记录的时间与执行者不随片段数增加
- **AND** 团队页与任务页的日志看到同一份合并结果，筛选与回看行为保持不变

#### Scenario: Text precedes a tool call in the same turn
- **WHEN** 一次正文之后本轮还有工具调用
- **THEN** 该正文作为那个工具步骤的「说明」显示，默认两行并可展开全文，不标为「公开消息」
- **AND** 该步骤的命令或结果仍按原样显示，说明不替代动作本身

#### Scenario: Text closes the turn
- **WHEN** 一次正文之后本轮没有工具调用
- **THEN** 该正文标为「公开消息」，与该执行者的其它公开消息同层级
- **AND** 用户在流式过程中先看到中性的正文记录，判定到达后就地落定，不产生第二条重复记录

#### Scenario: A single body of text is abnormally long
- **WHEN** 同一条正文超过约定长度，或上游以长度截断结束
- **THEN** 该记录标为「模型输出异常长」并默认折叠，可展开查看原文与字符数
- **AND** 正常长度的长报告不被标记，私有推理仍不因长度而进入日志

#### Scenario: Read existing history after the update
- **WHEN** 用户打开更新前已有的 Task 记录
- **THEN** 原记录仍可展示，可从实际执行关联得到的名称正常显示；缺少依据的归属不被猜测为某个 Agent
- **AND** 缺少分类事实的旧正文按现有方式显示，不推断成「说明」

#### Scenario: Ordinary work results can contain the same text as a saved model key
- **WHEN** 一个已保存模型使用短 Key，Worker 在摘要、修改路径和检查输出中使用了含有相同字符的普通单词
- **THEN** 允许公开的结果在共享记录、团队日志、执行详情和事件重放中保留对应文字及执行身份
- **AND** Git 诊断中的认证信息仍受保护，命令及输出继续遵守各自的可见范围和长度限制

### Requirement: Cached task details open promptly with large logs

用户激活任务卡后，详情 SHALL 直接显示缓存的真实任务内容、任务头及可操作关闭入口，不等待后台查询。首次进入团队前，打开详情 MUST NOT 预先布局未查看的团队日志列表。显式进入团队页 SHALL 一次看到最新匹配日志，不以折叠、占位或隐藏最新内容达标。使用同机生产构建、1440×1000、正常 CPU、预取 500 条含长输出的公开日志；连续五次从进入团队到最新日志、任务头和关闭入口共同可见的绘制机会，中位数 SHALL 不超过 100ms，不计无缓存时的网络等待。

#### Scenario: Open a cached task with a large log
- **WHEN** 看板已取得约定夹具的 500 条公开日志，用户连续五轮从打开详情进入团队页
- **THEN** 每轮初始展示真实目标和进度；测得团队页最新记录与任务头、关闭入口共同可见的中位数不超过 100ms

#### Scenario: A background refresh is slower than the cached view
- **WHEN** 用户打开已有缓存的任务，后台刷新尚未返回
- **THEN** 详情和团队页直接展示同一任务的缓存真实内容，真实刷新按原路径更新，不切换任务或清空已知日志

#### Scenario: The requested task has no cached data
- **WHEN** 用户打开尚未取得数据的任务
- **THEN** 保留原加载和错误反馈，取得数据后显示所选任务；不用其他任务填充，也不将网络等待计入暖缓存指标

#### Scenario: First team visit and return within one detail
- **WHEN** 打开已缓存的普通任务，首次切到团队前该任务又收到一条可见的公开日志
- **THEN** 初始任务页显示所选任务的标题、目标、进度及可用关闭入口，不提前布局团队日志；首次进入团队即可看到更新后的最新日志
- **AND** 在团队筛选成员并上翻阅读后切到任务页再返回，同一详情保持筛选和阅读位置，实时更新仍按既有跟随与回看规则处理

### Requirement: Deferred log rendering preserves available content and interaction

用户 SHALL 能在同一详情中读取当前数据窗口内全部可用公开记录，按执行身份或 Runtime 筛选并打开完整内容；可在筛选结果中切换到相邻记录。顺序、计数、时间、归属和公开边界 SHALL 保留。视口外或暂时隐藏不清除仍在数据窗口内的阅读选择。跟随只移动日志区，且遵守底部跟随规则；历史正文的阅读位置不被新输出抢占。

#### Scenario: Read earlier records from the current window
- **WHEN** 用户滚到较早记录并打开正文
- **THEN** 可完整阅读该条可用的公开命令、消息、输出及归属，可在同一阅读区切换上一条或下一条筛选结果，无须分页或新窗口；计数不因渲染范围缩减

#### Scenario: An expanded record leaves and returns to the viewport
- **WHEN** 用户打开一条记录的正文，列表滚离该行或用户切到任务页再返回，且记录仍在数据窗口内
- **THEN** 保留仍可用的阅读选择、成员筛选及对应列表滚动位置，列表行不重叠；关闭正文时焦点回到原日志入口，不再可用时回到同一日志区域的可用控件

#### Scenario: New public output follows the latest record
- **WHEN** 用户首次进团队、改变筛选、主动跳到最新，或列表在底部时收到匹配输出
- **THEN** 最新匹配记录在列表可见；上翻后的列表及已打开的历史正文不被新输出拉到底部

#### Scenario: Filter and switch tasks without mixing content
- **WHEN** 用户筛选后关闭详情并打开同一或另一个任务
- **THEN** 筛选及数量依据当前任务的数据窗口，重新查看使用默认筛选且不打开单条正文，未知归属不被补猜

#### Scenario: Read and operate the log with the keyboard
- **WHEN** 用户聚焦日志区域并以键盘滚到较早记录、聚焦或打开执行详情
- **THEN** 不仅因按需呈现而丢失焦点；在正文按 Escape 先返回列表，再按原规则离开任务详情

#### Scenario: Preserve the shared detail context on constrained viewports
- **WHEN** 用户在桌面或 360px 窄屏查看团队、改变可用空间或打开再关闭「运行详情」
- **THEN** 记录不重叠、不撑宽，保留筛选、阅读选择和滚动位置；从看板打开详情再关闭仍返回看板原位置和可用入口焦点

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

工作台 SHALL 在浏览器本地保存用户明确选择的“任务提醒”开关。在存储可用时，刷新或重新打开同一浏览器配置及同一源（协议、主机、端口）的工作台 SHALL 恢复最后一次成功保存的选择。设置页 SHALL 说明选择保存在该浏览器和访问地址，MUST NOT 将其描述为跨项目、浏览器或设备共享的服务端配置。没有有效记录时 SHALL 默认关闭。浏览器已授权通知也须遵守开关选择。

偏好记录 SHALL 仅保存开关选择及必要格式元数据，MUST NOT 保存通知权限、声音可用性、准备状态、音频对象、消息正文、去重记录或凭据。提醒能力 SHALL 按本次页面的浏览器状态判断。存储失败时，通知设置 SHALL 提供简短、可访问的说明，MUST NOT 阻断聊天或任务、自动重试或转存服务端。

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
- **WHEN** 用户保存开启后使用另一浏览器配置，或用另一协议、主机名或端口访问工作台，且新访问范围没有有效偏好记录
- **THEN** 新访问范围仍默认关闭，不从此前地址或服务端复制该选择

#### Scenario: A preference read fails
- **WHEN** 浏览器拒绝读取提醒偏好
- **THEN** 页面以提醒关闭继续运行，通知设置说明无法读取保存的选择，聊天和任务仍正常可用

#### Scenario: A preference write fails
- **WHEN** 用户切换任务提醒，但浏览器拒绝保存此次选择
- **THEN** 当前页面按用户本次选择开启或关闭，设置中说明选择未保存且刷新可能恢复此前选择
- **AND** 不自动重试或发送服务端配置请求，任务与消息继续正常工作

### Requirement: Browser alert controls reflect notification and sound capability

工作台 SHALL 在设置的通知分类内以单一开关控制系统通知与提示音，分别只读展示通知权限和声音能力。查看、展开、收起或切换设置 MUST NOT 改变开关、申请权限、播放声音、保存或测试模型。开关按当前浏览器保存的有效选择恢复，缺失时关闭。关闭状态 SHALL 说明开启后的效果，MUST NOT 把尚未启用显示为失败。

用户明确开启或重试时 SHALL 申请所需通知权限、启用声音并短试听一次，准备时显示等待并防止重复启用。恢复已开启选择时 SHALL 独立读取通知权限和声音能力，MUST NOT 请求权限或试听。整体状态 SHALL 依据实际能力显示“已开启”“仅系统通知”“仅提示音”或“暂不可用”。能力被拒绝、不支持或执行失败时 SHALL 在对应方式旁说明原因，并保持其他可用方式及聊天和任务运行。通知被拒绝时 SHALL 指引浏览器网站权限。

关闭开关 SHALL 立即停止后续通知与提示音，保留历史及任务运行。通知 SHALL 即时生效，独立于模型保存。设置 SHALL 说明选择保存在当前浏览器及访问地址，提醒在工作台页面打开期间工作。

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
- **THEN** 提醒仍关闭，界面说明开启后的效果，未开启状态不作为失败。过程无权限请求、试听、模型写入或测试，关闭后焦点返回设置入口

#### Scenario: Retry unavailable channels explicitly
- **WHEN** 开启后存在可重试的能力失败或声音等待用户激活
- **THEN** 工作台 SHALL 为该能力提供用户触发的“重新尝试”。用户点击后复用启用动作，显示等待并防止并行重试，按当前浏览器权限准备能力及试听，反馈实际可用性及失败原因
- **AND** 系统 MUST NOT 自动重试、绕过被拒绝的权限或为不支持的方式提供重试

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
- **WHEN** 已保存开启选择，但重新打开页面时通知未授权、已拒绝或浏览器不支持通知
- **THEN** 开关仍保持开启。系统在通知方式旁说明本次权限或不支持的原因，加载、查看设置或收到消息时 MUST NOT 自动申请权限
- **AND** 可用的声音仍按原规则工作。用户明确触发“重新尝试”时才申请适用权限。已拒绝的权限仍指引浏览器设置

### Requirement: Typed messages and notifications preserve conversation context

聊天 SHALL 为 `completion` 和 `attention` 分别显示可读的“已完成”“需关注”标签，不仅以颜色区分。系统通知 SHALL 包含所属项目名称、Main 会话名称、消息类型和公开正文摘要。消息到达时 MUST 保留用户当前会话；用户点击通知时 SHALL 尝试使工作台回到前台，并在该消息所属项目的 Tab 按「Opening a message leads to its exact source in Main Chat」定位原消息（交付审核提醒直达对应版本验收页），保留各会话未发送草稿。通知内容 MUST 使用该消息的公开内容边界，不额外带入私有推理、模型配置或认证字段。

#### Scenario: A message arrives in another Main conversation
- **WHEN** 用户正在会话 B，发起任务的会话 A 收到 `completion` 消息
- **THEN** 通知展示所属项目、会话 A 的名称、完成类型和结果摘要，当前会话仍为 B；点击通知后定位并聚焦会话 A 的原交付消息，交付成果仍可打开，两个会话各自的草稿保留

#### Scenario: The user reads typed messages without system notification permission
- **WHEN** 用户未授权系统通知并打开包含完成及需关注消息的会话
- **THEN** 完整正文与对应文字标签可读，消息仍属于原 Main 会话

#### Scenario: Project ownership is preserved across tabs
- **WHEN** A、B 项目分别打开在不同 Tab，A 收到符合提醒条件的 Main 消息
- **THEN** 提醒来自 A 的连接并明确展示 A 项目；点击通知尝试定位 A 的对应会话和原消息或绑定的验收页，不改变 B Tab 的项目、会话或草稿
- **AND** B 的事件、历史重放和游标不会触发或抑制 A 的提醒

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

### Requirement: Main exposes the shared thinking preference in context

Main Chat SHALL 在输入区提供 ThinkingLevel 控件，并明确说明该设置由当前项目的所有 Main 会话共用。控件 SHALL 展示当前模型可用的档位和服务端确认的当前配置；Task Chat 不提供此 Main 设置。保存失败时 MUST 如实提示，不能把未保存的值显示为已保存。当前 Main 正在回复时，界面 SHALL 明确修改对后续新调用生效，不宣称已改变进行中的回复。

#### Scenario: Change the preference and switch Main conversations
- **WHEN** 用户在当前项目的 Main A 保存一个有效档位，再切换到同项目 Main B
- **THEN** 两个会话的控件展示同一个服务端当前配置，并能识别其共享作用范围

#### Scenario: Save while a Main response is running
- **WHEN** 当前 Main 仍在生成回复，用户保存新的 ThinkingLevel
- **THEN** 界面说明设置已保存且后续新调用生效，不把当前回复显示为已切换档位

#### Scenario: The model cannot adjust thinking or saving fails
- **WHEN** 当前模型不支持可调思考档位，或保存请求失败
- **THEN** 界面分别给出能力说明或保存错误，不提供虚假的有效选项或成功反馈

### Requirement: Chat presents a compact integrated composer

Main 和 Task Chat SHALL 保留 D1 一体输入框，包含附件、独立多行展开、发送及适用的停止或暂停；Main 保留思考设置。会话身份与布局动作在 Chat 头部，不重复在输入框。正文与输入 SHALL 保持 14px 阅读基线、完整圆角、清晰焦点与错误反馈，独立 Chat 的普通助手 Markdown 正文按「独立 Chat 助手正文按 Markdown 结构分层排版」要求例外；思考菜单焦点不冒充编辑焦点。

#### Scenario: Open an empty compact composer
- **WHEN** 用户在 1280×720 或 360×720 视口、100% 缩放和默认字体下，打开模型设置已加载且可调整、无附件、无错误、无执行中回复且输入区未展开的空 Chat
- **THEN** 输入区以紧凑的输入行和工具行呈现，高度不超过既有 84px 上限，文字保持可读，四角完整圆润
- **AND** 附件、输入区展开及发送入口可见，当前会话在头部可见

#### Scenario: Keep actions usable with long content and running work
- **WHEN** 用户在长文字和多个附件存在时展开输入区，Main 正在回复或所选 Task 正在运行
- **THEN** 发送、多行展开/收起以及对应的停止生成或暂停任务操作仍可访问
- **AND** 长文件名、Thinking 档位和文字不会撑宽整个页面

#### Scenario: Distinguish editor focus from tool focus
- **WHEN** 文字输入框没有焦点，用户通过鼠标或键盘操作思考菜单
- **THEN** 整个输入组件不出现或闪现文字编辑焦点边框，思考控件的键盘焦点仍可识别
- **AND** 用户进入文字输入框后，输入组件提供持续、清楚的编辑焦点指示

#### Scenario: Toolbar order follows the selected D1 grouping
- **WHEN** 用户查看Chat并从输入框开始依次用 Tab 访问工具栏
- **THEN** 编辑发送操作依次可达，与视觉顺序一致
- **AND** 发送保持在编辑发送组最右侧

#### Scenario: A narrow running conversation retains its stop action
- **WHEN** 在 360px 宽视口中，Main 正在回复，当前工具栏同时存在思考、停止生成和发送操作
- **THEN** 必要时编辑发送组换行，停止生成与发送仍在输入组件和可用视口内
- **AND** 不为保持空闲态高度而隐藏动作、缩小输入文字或撑宽页面

### Requirement: Main thinking choices use a compact menu

Main Chat SHALL 在附件旁显示紧凑的 ThinkingLevel 按钮，以灰色刻度图标、服务端确认的有效档位及下拉箭头呈现。按钮 SHALL 与附件按钮同高，默认使用透明背景，悬停和展开时使用浅灰反馈，键盘聚焦时有清楚的焦点指示。输入栏 MUST NOT 在档位前显示“思考”文字。按钮 SHALL 有可访问名称，打开后以单列展示当前模型支持的档位，用高亮和勾选标识确认值。

用户 SHALL 可通过指针或键盘打开菜单，使用方向键浏览并确认档位。确认、Escape 或点击菜单外部 SHALL 关闭菜单。确认或 Escape 后焦点 SHALL 返回按钮。选中状态 MUST 与服务端确认的有效值一致，选择当前有效值不重复写入。保存中 MUST 防止重复写入，失败时 MUST 保留此前确认值并说明原因。选项 SHALL 根据真实模型能力生成，菜单 SHALL 保持在可用视口内，较多选项在窄屏下仍需可访问。菜单及可访问描述 SHALL 说明当前项目的所有 Main 共用及后续新调用生效的边界。Task Chat 不提供此 Main 设置。

#### Scenario: Choose and revisit a shared thinking level
- **WHEN** 用户在当前项目的 Main A 打开菜单并选择一个有效档位，保存成功后切换到同项目 Main B 或刷新页面
- **THEN** 菜单入口显示同一个服务端确认的有效档位，两个 Main 使用同一份已保存设置

#### Scenario: Preserve the confirmed selection when saving fails
- **WHEN** Thinking 设置保存请求尚未完成或最终失败
- **THEN** 保存中不能重复提交档位，失败后仍展示此前确认值与具体失败反馈
- **AND** 模型不可调整或能力读取失败时，不呈现虚假的可用档位

#### Scenario: Access thinking choices and their scope in a narrow viewport
- **WHEN** 模型提供七个 Thinking 档位，用户在 360px 宽的视口打开思考菜单或需要了解设置作用范围
- **THEN** 用户能通过菜单及键盘访问各个有效档位，页面不因选项数量变宽
- **AND** 能按需得知当前项目的所有 Main 共用设置及后续新调用生效的边界

#### Scenario: Inspect or dismiss the thinking menu without saving
- **WHEN** 用户打开菜单后只浏览、按 Escape、点击外部或确认当前有效档位
- **THEN** 按钮和菜单保持此前确认值，不发出设置写入请求
- **AND** 按 Escape 或确认后焦点回到按钮，输入区仍区分按钮焦点与文字编辑焦点

### Requirement: Chat multiline expansion preserves the draft

Main 和 Task Chat SHALL 在发送按钮旁提供独立的多行展开/收起按钮，并通过名称和展开状态明确当前动作。紧凑模式的空白或单行 SHALL 保持紧凑，输入区 SHALL 按实际显示行数向上增高，并在内容缩短、发送清空或宽度改变后重新适配。手动展开 SHALL 在可用空间允许时提供至少四行的编辑空间。独立与并排 Chat SHALL 根据可用视口限制文字区高度，超出后仅文字区内部滚动；窄屏下附件、发送和适用的停止或暂停控件 SHALL 保持可操作。自动增高 MUST NOT 切换主视图或并排。切换 MUST 保留完整文字、换行、附件及当前 Thinking 设置，并将焦点交回输入框；该操作只改变编辑视图，MUST NOT 发送消息、修改模型设置或改变主视图与并排状态。现有 Enter、Shift + Enter、Ctrl/Cmd + Enter 及输入法组合保护 SHALL 继续有效。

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
- **THEN** 输入区随实际显示行数增减，达到视口上限后文字区内部滚动，不遮挡工具栏，也不改变主视图与并排状态

### Requirement: Chat completes ordinary requests with actual results

Main 与 Task Chat SHALL 沿用现有输入区承接需求，调查查询提供当前事实，项目变更在目标确认和提案获准后由 TaskLead 按执行策略实施并交付。默认 Main SHALL 先理解并对齐目标与验收条件，不自行修改项目；已明确执行确认的同一目标不反复要求普通步骤许可。临时运行已有项目由 Main 沿用原会话处理。正式 Task 中的服务启动 SHALL 根据当前项目与确认目标检查已有进程，复用有效入口或按执行策略启动并验证；已运行成果的入口查询不创建 Task。结果 SHALL 依据实际操作或具体失败原因，普通工具成功不自动等于正式交付完成。

#### Scenario: Start an existing service from Main
- **WHEN** 用户从 Main 确认并创建包含启动现有服务和验收要求的项目变更 Task，目标服务尚未运行
- **THEN** TaskLead 按所选策略检查实际入口、启动服务并核对可访问性及正式行为验证结果，随后由 Main 返回实际结果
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

### Requirement: Chat session picker filters Main and Task conversations

普通 Main 与 Task Chat SHALL 共用一个会话选择器。打开 SHALL 显示当前会话所属分类并使当前行可见。无查询时 SHALL 以“Main 讨论”和“Task 会话”两类浏览，分类内按更新时间倒序。非空查询 SHALL 对两个分类的会话名称和任务 ID 做不区分大小写的部分匹配，按分类分组、组内按更新时间倒序；清空恢复分类浏览。无会话和无匹配 SHALL 分别说明。

会话行 SHALL 展示对应的 Agent 头像、会话名称、可用的回复状态，并通过选中样式与标记识别当前会话。保持侧栏宽度和桌面 40px 单行，长名称单行省略。默认名称和更新时间同行；行尾操作显示时以图标替代时间，收起后恢复。完整可访问名称、查看全名和时间的途径 SHALL 始终保留。列表 SHALL 独立滚动，搜索、分类和新建 Main 保持可达。浏览、搜索和返回 MUST NOT 改变会话归属或发送消息。

#### Scenario: Open the picker in the current category
- **WHEN** 用户从较旧的 Task 会话打开列表
- **THEN** “Task 会话”被选中，当前行标记明确且在视野内，其他行保持时间顺序
- **AND** 切至“Main 讨论”仅改变列表，当前聊天仍是原 Task 会话

#### Scenario: Find a conversation within the selected category
- **WHEN** 用户清空搜索并选中某个分类
- **THEN** 退出跨分类结果，恢复所选分类的完整列表，当前会话不变

#### Scenario: Find a conversation across categories
- **WHEN** 用户从 Main 分类搜索命中两个分类的部分名称，或输入 Task 的完整或部分任务 ID
- **THEN** 无需先切分类即可看到匹配的分组结果；清空回到浏览，未命中时提示调整或清空查询
- **AND** 搜索框只有一个匹配项时可用 Enter 选择；输入法组字期间不得误触发

#### Scenario: Select or dismiss without disturbing work in progress
- **WHEN** 用户的原会话有草稿、引用、待发送附件或在途回复，并选择另一会话或关闭列表
- **THEN** 只有点选会话才改变当前收件人；切回仍可继续原草稿和待发材料，后台回复与任务继续
- **AND** 列表的留置、关闭及回焦由 “Chat session picker adapts to the available layout” 规定

#### Scenario: Browse a long session list on a narrow screen
- **WHEN** 用户在 360px 宽的视口打开含多个长标题的列表
- **THEN** 列表独立滚动，搜索、分类、新建和每行操作保持可用，所有会话可用键盘选择；页面无横向溢出，触屏可长按标题查看全名和时间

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

工作台 SHALL 采用 H2 上下分区：项目顶栏显示品牌、当前项目、本地工作台上下文、「消息」铃铛及统一设置入口，不保留独立提醒设置入口；紧贴看板的任务工具栏显示任务标题、真实总数/执行中/已完成统计及任务搜索。顶栏 SHALL 直接打开同一设置弹窗，默认进入「项目设置 → 模型用量」；桌面和窄屏入口均使用纯齿轮图标，提供本地化悬停说明和可访问名称，不常驻设置文字。当前项目 SHALL 通过目录图标、项目名称和展开指示明确展示本 Tab 的项目身份，并作为统一项目控制面板的入口；页面 MUST NOT 再常驻独立的大宣传标题与说明区。任务搜索 SHALL 在同一个搜索框按标题、ID 或任意标签文字做不区分大小写的部分匹配，并可通过 Ctrl/Cmd+K 聚焦；折叠未展示的标签仍 SHALL 参与搜索。窄屏可用明确命名的搜索图标展开同一搜索框，Escape 清空文字、收起搜索并返回入口，保留独立的标签筛选。

#### Scenario: Open the compact Index
- **WHEN** 用户打开有真实任务的 Index
- **THEN** 项目上下文与任务工具按 H2 分区，统计来自实际任务，工具栏后直接进入看板
- **AND** 相邻的消息和设置入口可区分，均可通过键盘操作；模型与通知控制可在同一设置弹窗切换到全局范围后到达

#### Scenario: Find a task from the collection toolbar
- **WHEN** 用户使用 Ctrl/Cmd+K 或任务搜索入口，输入已有任务的标题片段或 ID
- **THEN** 同一个搜索框获得焦点，当前看板只显示匹配任务；清空文字后恢复符合其余筛选条件的任务
- **AND** 该操作不创建任务或发送消息；窄屏搜索与清空/收起操作不撑宽页面

#### Scenario: Open model settings from any conversation
- **WHEN** 用户在 Main 或 Task 会话执行 `/model`，或使用模型配置提示或读取错误中的设置入口
- **THEN** 同一弹窗直达「全局设置 → 模型」，当前会话、草稿、附件和后台执行保持原归属

#### Scenario: Match a tag that is absent from the title and collapsed on the card
- **WHEN** 任务标题和 ID 均不含 `回归验证`，其折叠标签包含该名称，用户搜索 `回归验证`
- **THEN** 该 Task 仍出现在结果中，匹配标签在卡片上可见
- **AND** 搜索 `ux` 可以匹配标签 `UX`，无需专用查询语法

### Requirement: Home task cards use compact equal-column presentation

看板 SHALL 从左到右展示待开始、进行中、待审核、已完成四个等宽列，正式完成、待审优先，其余依首次实际开工归列，沿用 A 的紧凑间距。卡片 SHALL 保留完整可换行的任务标题、右上角复制完整 Task ID 的纯图标按钮、明确状态和阶段。待审以摘要、证据数及送审时间代替动态日志和成员进度区，其他卡片保留独立单行执行日志、最多三个真实 Worker 头像及额外人数、真实检查项数量和有依据的进度；有标签时 SHALL 按用户选定的标签布局 A，在标题下方、执行元信息上方增加独立标签行。标题 SHALL 保持主视觉。四列新旧任务卡片 MUST NOT 展示 Task ID 字段的完整值、缩写或尾码，也不得为其保留占位。状态行 SHALL 紧接标签行，无标签时紧接标题，保留原有耗时展示。日志下面的成员与检查项区域 SHALL 避免重复占行。卡片及其键盘入口 SHALL 继续打开同一任务详情；除上述待审卡摘要替代外，压缩布局 MUST NOT 删除日志、成员身份/模型/Thinking 提示或检查项数据，也不得通过全局缩小文字制造密度。

#### Scenario: Inspect long titles and real execution metadata
- **WHEN** 看板同时存在长标题、暂停/失败任务、多个 Worker 及长公开输出
- **THEN** 标题可换行，状态明确，日志保持单行，成员与检查项仍来自各自真实任务
- **AND** 长输出不会持续增加卡片高度，复制 ID 不误打开详情，卡片点击和键盘激活仍进入对应详情

#### Scenario: Scan empty or constrained columns
- **WHEN** 某一列没有任务，或左侧 Chat 占用空间后任务区不足以同时容纳四列
- **THEN** 空列展示简短真实提示，四列仍保持相同宽度规则，必要时只在看板内部横向滚动
- **AND** 任务工具、Chat 与页面本身不会因列宽或日志长度而横向溢出

#### Scenario: Planning is visible before implementation
- **WHEN** 用户从有效提案创建 Task，仍在准备、读取计划、判断策略或等待实际开工
- **THEN** Card 位于「待开始」，创建后即显示实际的 TODO 数量，阶段反映已就绪计划及真实启动进度
- **AND** 用户可以查看日志并暂停活动任务；首次实施准入被拒或首次初始化失败时仍归「待开始」并显示实际原因

#### Scenario: Starting implementation moves the same card
- **WHEN** Single 的 TaskLead 开始获准的首个实施动作，或 Multi 的首个实施 Worker 完成初始化并真正开始执行所属分工
- **THEN** 同一 Card 进入「进行中」，看板列计数随之更新，刷新及正常重启后能恢复该归列
- **AND** 后续执行者结束或任务暂停、失败时保留已开工事实并显示真实状态

#### Scenario: Revising the goal of a started task
- **WHEN** 已开工的同一 Task 因已确认的新目标暂停旧执行，TaskLead 在同一 change 修订计划
- **THEN** Card 留在「进行中」，显示「正在更新计划」或更具体的故障、停止原因；新目标校验成功后按新计划继续

#### Scenario: Route a submitted candidate
- **WHEN** 人工模式提交、补证、退改、再次送审及获批
- **THEN** 同一任务在待审核期间以静态送审摘要呈现，补证同版更新数量，退改和批准回到进行中，新提交重新待审核；自动路径跳过待审核
- **AND** 搜索、标签、已完成最近五条及展开规则保持，等待不算活跃执行，时长停止增长，点击待审核卡默认打开对应验收页

#### Scenario: Completed checklist awaits verified delivery
- **WHEN** 所有 TODO 已勾选但正式交付仍在验证
- **THEN** Card 留在「进行中」并显示实际进度；正式交付完成后进入「已完成」并关联已验证成果

#### Scenario: Follow a TaskLead implementing alone
- **WHEN** 用户在看板和任务详情查看正在实施的 Single 任务
- **THEN** 两处沿用同一已开工事实、任务状态和累计运行时长，成员列表保留真实 TaskLead，不出现虚构的 Worker、头像、工作量或并发数
- **AND** 用户可在原入口查看执行证据或暂停任务

#### Scenario: Read a semantic ID in a narrow column
- **WHEN** 用户在桌面或窄列查看带长标题、多个标签和语义化 ID 的任务，以及无标签的历史任务
- **THEN** 两张卡都不显示任务标识值或空行，状态分别紧接标签和标题，复制操作、状态和既有执行信息不被挤出或遮挡
- **AND** 需要核对标识时，用户打开详情即可读到完整 Task ID，长值可换行

#### Scenario: Find and copy a task by its ID without displaying it on the card
- **WHEN** 用户在看板搜索框输入仅匹配某任务 ID 的片段，再点击结果卡片右上角的复制图标
- **THEN** 搜索命中正确任务，卡片仍不显示 ID 字段，复制的内容是该任务完整原值，且没有打开详情
- **AND** 用户主动打开该任务详情后，仍能查看和复制同一完整 Task ID

### Requirement: Tag surfaces preserve readable names and stable colors

卡片 SHALL 默认显示最多两个标签及表示其余数量的 `+N`，用户可展开其余标签并收起；没有标签时 SHALL 不显示空标签行。因标签命中的任务 SHALL 至少让一个匹配标签在结果卡片上可见，即使此前位于折叠部分。同一任务的既有详情 SHALL 展示完整标签列表；候选目标和目标变更摘要 SHALL 就近展示所提议的标签，旧摘要缺少标签仍可读取。标签 SHALL 按完整名称自动获得稳定配色，大小写等规范化变体使用相同颜色，刷新和正常重启后颜色保持；识别 SHALL 依靠可读名称而不只依靠颜色。长名称在紧凑卡片中可截断，但完整名称 SHALL 通过悬停说明、可访问名称及详情保留，360px 窄屏下不得撑宽页面。看板卡片标签行的非控件区域，包括按钮间隙和行尾空白，SHALL 与卡片普通区域一样单击打开同一任务；标签、展开／收起及复制按钮 MUST NOT 同时打开详情。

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

#### Scenario: Open from space between or after tag controls
- **WHEN** 用户在桌面或窄屏看板单击标签按钮之间的空隙或标签行右侧留白
- **THEN** 一次操作打开与激活该卡标题相同的任务和默认页签，已完成卡进入任务页，待审核卡进入对应版本的验收页，不触发筛选、折叠或复制
- **AND** 键盘仍可激活原任务入口；关闭详情后，原入口仍可用时焦点回到该入口

#### Scenario: Independent card controls remain independent
- **WHEN** 用户点击或用键盘激活标签、展开／收起或复制 ID 按钮
- **THEN** 只执行所选控件对应的筛选、展开／收起或复制操作，不打开任务或验收页

### Requirement: Exact tag filters compose with ordinary task search

用户 SHALL 能通过点击卡片标签对当前看板应用一个完整名称匹配、不区分大小写的标签筛选。点击不同标签 SHALL 替换当前精确标签，点击同一已选标签 SHALL 取消该条件；标签操作 MUST NOT 触发卡片详情。当前精确标签 SHALL 在搜索附近可见，并提供单独移除入口。文字搜索在标题、ID、全部标签之间取任一匹配，文字条件与精确标签条件 SHALL 取交集。清空文字 SHALL 保留精确标签，移除标签 SHALL 保留文字；清除全部 SHALL 重置两者。筛选 SHALL 仅影响当前看板，不发送消息、修改任务或筛选其他会话，并在页面刷新后重置。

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

### Requirement: Model settings use the selected refined B1 dialog

首页与项目设置 SHALL 共用受视口限制的居中弹窗。项目内的标题、范围切换和关闭控件 SHALL 位于同一固定顶栏，不另设重复的范围说明行。切换范围或分类时顶栏、导航及窗口边界 SHALL 保持稳定。桌面为左侧分类与右侧内容，窄屏分类可横滑；分类只显示图标、名称和选中高亮。回收站 SHALL 标明仅限当前项目。

桌面模型页 SHALL 按 A v1 左右并排显示模型库和四行分配；窄屏 SHALL 先库后分配，纵向滚动。模型库集中显示连接详情；分配区 MUST NOT 重复地址或模型编辑入口。角色选择以服务端确认结果为准，显式覆盖 SHALL 显示“单独指定”，恢复继承后移除标记。

编辑期间保存模型 SHALL 是唯一主操作。切换分类、范围或首次引导面板 SHALL 保留未保存表单、临时 Key 和测试状态。关闭所属弹窗 SHALL 丢弃草稿。非编辑状态 SHALL 支持用关闭按钮结束设置。表单标签、测试反馈和 Escape 关闭 SHALL 可访问。正式界面 MUST NOT 呈现原型的方案切换工具、示例数据或模拟测试。

#### Scenario: Switch scope without moving the dialog chrome
- **WHEN** 分别从首页与项目内齿轮打开设置，再在项目内切换范围或分类并滚动长内容
- **THEN** 首页以「全局设置」为标题并直达模型，不提供范围切换；项目齿轮默认进入「项目设置 → 模型用量」
- **AND** 项目范围切换与标题和关闭同排，切换或滚动不会移动顶栏、关闭、导航与窗口边界；分类仍可键盘导航
- **AND** 关闭为有本地化提示和可访问名称的纯图标；下拉打开时 Escape 先收起下拉，关闭设置后焦点回到可用入口

#### Scenario: Configure one default model first
- **WHEN** 用户首次打开设置或引导的模型面板并保存默认模型
- **THEN** 只需填写原四项模型信息，上下文窗口预选自动，三个角色自动继承，无需逐角色操作
- **AND** 保存前没有与保存竞争的完成主按钮
- **AND** 项目内首次保存在设置中返回模型库。首页手动进入设置保存首个默认模型后关闭弹窗。首次引导内保存后返回 Skills 并保留待选项

#### Scenario: Identify and remove a Worker override
- **WHEN** 用户为 Worker 单独选择模型，随后恢复使用默认模型
- **THEN** Worker 行先显示所选模型及单独指定标记，恢复后显示使用默认模型并移除标记
- **AND** Main 和 TaskLead 的设置不因该操作改变

#### Scenario: Keep add and edit actions distinct
- **WHEN** 用户打开添加或编辑表单，进行测试后选择取消或保存
- **THEN** 添加位于模型库标题旁，编辑位于对应模型行尾；两者为纯图标，提供本地化可访问名称、悬停和键盘焦点提示、可见焦点及可点热区
- **AND** 表单提供接口类型、API 地址、API Key、模型 ID、可选上下文窗口、测试、保存及适用的取消操作。表单字段限于这些连接选项
- **AND** 桌面上已有配置的添加或编辑区域旁仍呈现四行分配，编辑期间不可改变分配
- **AND** 测试不自动保存，取消不保存草稿，保存成功后模型库才更新，未保存值不能显示为已保存配置
- **AND** 普通保存成功后回到模型库并留在设置，用户可以继续配置通知，自行发送后续消息

#### Scenario: Use long connection details on narrow and desktop screens
- **WHEN** 用户在受支持的桌面或窄屏尺寸使用包含长名称或长地址的设置，例如 1280×720 或 360×720
- **THEN** 模型库、默认及 Main、TaskLead、Worker 四行分配、测试和保存均可访问。长名称和地址在所属区域换行或截断，MUST NOT 侵入相邻区域或撑宽页面
- **AND** 模型库可以区分默认模型与上下文窗口来源；分配控件收起时优先显示模型名，展开时可查看完整模型名并辨别同名连接

#### Scenario: Keep a model draft while checking notifications
- **WHEN** 用户已输入未保存的模型信息，切换通知、操作提醒，再通过「模型」分类返回
- **THEN** 通知页仅呈现通知相关内容，MUST NOT 显示模型草稿状态或返回表单按钮。原四字段、窗口草稿、临时 Key 和模型测试状态在返回后保留
- **AND** 未保存草稿未进入模型库，分类导航只有图标、当前范围的分类名称及选中高亮
- **AND** 模型页说明共享范围与下次从空闲开始的调用生效；通知页说明偏好由当前浏览器和访问地址记住

#### Scenario: Visit the recycle bin without losing a model draft
- **WHEN** 用户编辑模型时切换到项目设置的回收站，查看任务后返回全局模型
- **THEN** 原模型表单、临时 Key 和测试状态保留，回收站不要求先配置或保存模型

#### Scenario: Edit a connection window without changing its assignment
- **WHEN** 选择已有模型连接，修改其窗口并保存
- **THEN** 返回模型库，该行显示已保存的有效窗口和来源，默认和角色分配保持不变
- **AND** 取消对另一连接的窗口修改后，原值保留

### Requirement: Global context settings expose the effective window and compression policy

首页和项目内的「全局设置 → 模型」SHALL 共享同一上下文设置区域，说明跨项目范围及下一次空闲调用生效。默认窗口 SHALL 仅提供 128K、256K、512K、1M、自定义，初值 256K。连接窗口 SHALL 在同一组选项前提供默认的「自动」。模型库 SHALL 显示有效窗口及来源，区分自动识别、全局默认和单独指定。全局自动压缩默认开启，触发比例 SHALL 仅提供 80%、90%、自定义，初值 80%。固定文案 SHALL 支持简中与英文。

#### Scenario: Preview global and connection-specific thresholds
- **WHEN** 自动压缩开启，用户将默认窗口设为 256K、比例设为 80%
- **THEN** 界面即时显示预计在 204.8K tokens 触发，明确以实际连接窗口为准，预算不足时可能提前压缩
- **AND** 当连接单独选用 1M 时，该连接的预计位置为 800K，预览不改变已保存的设置

#### Scenario: Enter custom values and preserve input on errors
- **WHEN** 用户选择自定义窗口或自定义触发比例
- **THEN** 仅对应自定义项出现标明 tokens 或百分比的数字输入框，输入变化后更新有效预览，无效值在字段附近说明原因且不能提交
- **AND** 保存冲突或写入失败保留输入，取消或关闭放弃未保存修改，不影响服务器已确认值

#### Scenario: Toggle compression without losing the selected percentage
- **WHEN** 用户选择 90% 后关闭自动压缩
- **THEN** 隐藏触发比例、自定义比例输入和压缩位置预览，保留窗口设置可用，重新开启显示先前的 90% 和更新后的预览

#### Scenario: Use context controls with a keyboard on a narrow screen
- **WHEN** 用户在 360×720 窄屏通过键盘选择自定义值、保存或取消
- **THEN** 控件有可访问名称，焦点可到达输入、反馈及操作，内容在原设置窗体内滚动，无横向溢出，退出后焦点回到可用入口

### Requirement: Project Skills and Agent settings have independent ownership

全局设置 SHALL 提供 Skills，项目设置 SHALL 提供 Agent，不因模型未配置而阻止查看或维护资源。Skills 页 SHALL 管理同一系统用户共享的 PiDone 自管目录库并展示已加载的只读外部资源、提供同一用户级加载管理；从项目打开时还展示本项目发现的外部资源，角色操作只读写当前项目的分配。

Agent 页 SHALL 保留角色头像，桌面以 Main、TaskLead、Worker 三列共用左侧行标题，按 Skills、MCP、角色指令、思考强度对齐内容和操作；窄屏按角色纵排并在每组标明字段。AGENTS.md 作为辅助文件名。仅 TaskLead 栏 SHALL 在「角色指令」下方提供项目级「思考强度」选择。所有 Worker SHALL 共用 Worker 一列作为项目默认分配。设置界面 MUST NOT 包含 Package 管理、Worker 预设、方案切换、演示数据或原型调试控件。

#### Scenario: Manage a Skill without selecting a role
- **WHEN** 用户直接进入全局设置的 Skills 分类
- **THEN** 可以新建、导入及管理自管全局 Skill 目录，无需先选择项目或 Agent，操作不自动分配角色

#### Scenario: Inspect the three role configurations
- **WHEN** 用户进入当前项目的 Agent 分类
- **THEN** 能看到三套独立的 Skills 选择、MCP 授权与角色指令入口，Worker 选择是该项目的默认值，不覆盖已确认任务的独立选择；项目通用指令可就近只读查看
- **AND** TaskLead 栏从上到下依次为 Skills、MCP、角色指令、思考强度；同一行的 Main 只说明在 Main 对话中设置，Worker 只说明按次委派时指定

#### Scenario: Compare roles without scrolling in the standard desktop case
- **WHEN** 用户以简体中文或英文打开原 960 × 640 桌面设置弹窗的 Agent 页，三角色依次已选 8、4、2 项常规名称的 Skills，均未分配 MCP，数据加载完成、档位可用且无额外警告
- **THEN** 不用滚动就能看全三列标题、四行设置、TaskLead 当前档位及本项目共用且仅从空闲开始的新调用生效的说明，并看到 Worker 共用本项目默认配置的说明
- **AND** Skills 分别显示总数和 3、3、2 个完整条目，不在底部露出半行；MCP 未分配提示与选择入口同排，整行不预留服务器列表的高度

#### Scenario: Expand and collapse independently
- **WHEN** 某角色的已选 Skills 超过三项，用户以指针或键盘操作显示剩余数量的展开文字，再收起
- **THEN** 仅该角色从前三项展开到全部再收回，其他角色的展开状态和全部实际分配保持不变，桌面后续各行仍跨列对齐
- **AND** 无选择时有明确空态和选择入口，三项及以下不显示多余的展开操作

#### Scenario: Read long names and uneven MCP assignments
- **WHEN** 有长 Skill 名称，或一个角色已分配多个 MCP 服务器、其他角色为空或分配较少
- **THEN** 可查看完整名称；有分配的角色显示服务器数量、名称及各可用服务器的已授权工具数与清单总数，不可用、读取中和读取失败不冒充未分配
- **AND** 空角色只给一行提示；较长内容可纵向滚动，桌面保持各行对齐，360px 和 390px 窄屏各角色字段与操作均可达，正文不横向溢出

#### Scenario: Open a role action and return to its owner
- **WHEN** 用户在 Agent 页悬停或用键盘聚焦选择 Skills、选择 MCP、编辑角色指令的纯图标按钮，或使用项目指令文字入口
- **THEN** 图标有对应语言、可区分角色和动作的名称及提示，键盘焦点可见；激活进入对应的原有窗口，查看项目指令不编辑角色指令
- **AND** 关闭子窗口回到仍可用的原入口；若原条目因解除分配而消失，回到同角色相应选择入口，不抢走用户另行移开的焦点

### Requirement: The Skill explorer keeps file actions in their owning directory

Skills 页初次打开 SHALL 只显示清单。激活 Skill 名称 SHALL 在同一设置窗口的文件视图打开该 Skill，并在可用时默认阅读根 `SKILL.md`（主说明）。文件视图 SHALL 展示所选 Skill 的目录，子目录显示真实名称、可点击或用键盘展开／收起；折叠和独立增删入口 MUST NOT 意外切换文件、改变展开状态或丢弃草稿。自管新增文件 SHALL 从所属 Skill 根目录或子目录就地输入名称；内容区 SHALL 只承担文件查看、适用的编辑和保存。导入 SHALL 直接使用系统文件夹选择器。新增和编辑前 SHALL 显示共享影响。

#### Scenario: Open a file and return without losing list context
- **WHEN** 用户在桌面或窄屏筛选并滚动 Skills 列表，激活某项名称，再查看支持文件
- **THEN** 在原设置窗口内先读主说明，之后只显示该项选中的文件；不打开第二个阅读弹窗，不改变角色分配
- **AND** 返回按钮或 Esc 先回清单，恢复搜索、来源和范围筛选、列表位置及入口焦点；入口消失时焦点落到可用的列表控件。下拉、菜单或确认框打开时优先退出该层

#### Scenario: Recover from a file read failure
- **WHEN** 打开的目录或文件无法读取，或 Skill 已不可用
- **THEN** 显示真实状态，不将旧文件当成可用内容；读取失败可重试，始终可返回原列表

#### Scenario: Add a reference from its folder
- **WHEN** 用户在参考资料目录旁点击新增并输入 notes.md
- **THEN** 文件在该目录下创建，输入在目录内完成，随后可以继续编辑同一新文件

#### Scenario: Import through folder selection
- **WHEN** 用户从统一清单的工具栏点击导入目录并在系统选择器中选定一个有效 Skill 文件夹
- **THEN** 完整目录进入全局库，不要求手填服务器路径，也不要求逐文件导入；页面就地确认成功，不自动打开该项或分配角色，已有筛选、目录状态和草稿保留；等待导入期间若已打开另一文件，完成反馈不切换当前文件

#### Scenario: Import fails
- **WHEN** 导入被拒绝
- **THEN** Skills 页就地显示原因，不提示成功或新增条目

#### Scenario: Switch file drafts without mixing them
- **WHEN** 用户修改两个文件，在文件、列表和设置分类之间切换
- **THEN** 草稿属于各自原文件，修改状态可辨认，保存只更新对应文件；失败保留输入并提供真实反馈

#### Scenario: Collapse a directory while editing
- **WHEN** 用户编辑子目录中的文件，再用指针或键盘收起并重新打开该目录
- **THEN** 子项按展开状态隐藏、恢复，原文件和未保存内容不变

### Requirement: Agent Skill selection reuses the project library

角色 Skills 选择 SHALL 提供当前项目可见的自管和外部 Skill 的选择与按需只读查看，来源和范围可辨，与 Skills 页共用同一份角色分配，引用整个 Skill 目录，不在 Agent 页创建、导入、编辑或删除资源。选择窗口 SHALL 默认只显示选择列表，用户主动触发后在原窗口显示主说明与支持文件，不叠加预览窗口。宽屏列表与阅读区并排，窄屏在原窗口内切换；返回 SHALL 保留搜索、滚动位置和暂存勾选，并恢复触发入口焦点。窄屏阅读时 Esc SHALL 先返回列表，关闭选择窗口仍恢复原入口焦点。取消选择 SHALL 只解除该角色的项目分配，不更改任务已保存的选择。角色指令 SHALL 可单独编辑、保存或清空，保存后仍属于该角色。普通资源维护 MUST NOT 创建 Task、触发模型调用或自动发送用户草稿。

#### Scenario: Unselect for Worker while retaining the resource
- **WHEN** 用户取消 Worker 对某个共享 Skill 的选择
- **THEN** 项目目录及其他角色的选择保留，后续采用项目默认值的 Worker 清单更新，系统不删除支持文件或发起任务

#### Scenario: Edit Main supplementary instructions
- **WHEN** 用户保存 Main 的角色指令
- **THEN** 后台保存其 AGENTS.md，TaskLead 与 Worker 的内容不变；保存失败时原文和编辑输入保留

#### Scenario: Inspect a Skill without changing selection
- **WHEN** 用户在桌面或 360px 窄屏打开技能文件，再返回列表
- **THEN** 只读内容在同一窗口显示，返回保持搜索、位置与勾选并回焦；读取失败时仍可返回，查看不改变角色分配

### Requirement: Resource deletion is contextual and explicit

仅 PiDone 自管 Skill、其支持文件和子目录 SHALL 在对象旁的操作菜单提供删除，主说明不提供单独删除。菜单 SHALL 对齐行尾触发项并随滚动定位，底部空间不足时可以向上展开，不受文件树或设置弹窗裁切。确认框 SHALL 说明具体对象、永久删除的全局范围，以及目标内已有的未保存修改；整项删除 SHALL 说明导入来源保留、各项目引用失效。从项目工作台进入全局库时，确认整项删除还 SHALL 列出当前项目中选择该 Skill 的角色（如有），并明确仅代表该项目；首页不获取角色数据或暗示没有引用。用户取消或 Escape SHALL 保持原数据，确认后以服务端最终事实更新，失败及结果未知不得当作完整成功或自动重发。

删除当前文件后 SHALL 回到仍存在的主说明，删除当前 Skill 后 SHALL 选中相邻项；删空后 SHALL 保留新建与导入入口。删除整项导致 Agent 原有预览失效时 SHALL 返回可用选择或概览，不显示另一项的内容冒充原目标。操作结束或取消后 SHALL 恢复合理键盘焦点。

#### Scenario: Review affected roles before deleting a shared Skill
- **WHEN** 当前项目 TaskLead 和 Worker 都选择了同一 Skill，用户在该项目工作台内的全局库触发删除整项
- **THEN** 确认框明确列出当前项目的这两个角色；取消不改变数据，成功后从库和所有项目的角色选择中移除该项

#### Scenario: Confirm global impact from the dashboard
- **WHEN** 用户在首页的全局库触发删除整项
- **THEN** 确认框说明各项目引用将失效，不显示项目角色列表或把未知引用描述成没有引用

#### Scenario: Remove the final Skill and continue managing the library
- **WHEN** 最后一个全局 Skill 被成功删除且无其他可见资源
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

TaskDetails SHALL 仅在共用任务详情顶部累计运行时长旁提供一个任务级「运行详情」入口，任务页、团队页和各自阅读态均可用，不在日志栏重复或另设主页签。初次进入、重开详情或切换任务时 SHALL 默认关闭，明确触发后才加载和显示当前任务的现有 Dialog。团队可见时允许轻量执行摘要和 Worker 主体定向打开同一 Dialog，其他页面 MUST NOT 常驻用量或资料摘要；查看 MUST NOT 创建会话或触发工程执行。

#### Scenario: Open the unchanged board and existing task detail
- **WHEN** 用户从看板打开详情，在任务与团队页之间切换或阅读正文
- **THEN** 主页不新增用量展示，顶部唯一任务级入口无需滚到日志末尾或返回列表；未打开前只允许可见团队的轻量摘要
- **AND** 时长为「尚未开始」或「未记录」时同样可用，保留时长本身的含义和显示

#### Scenario: Inspect another task or reopen the detail
- **WHEN** 用户关闭监视器和详情，随后打开同一或另一个 Task
- **THEN** 监视器保持关闭，明确触发后只查询并展示当前 Task，不遗留另一任务的数据或窗口阅读状态

### Requirement: The selected B dialog prioritizes whole-task and per-agent token attribution

监视器的任务级 Token 用量 SHALL 采用用户选定的 B 分组账页：在可读、紧凑且受视口约束的弹窗中，左侧呈现任务合计，右侧按总 Token 从高到低逐 Agent 呈现用量。有数值时，每个执行 SHALL 直接显示名称、模型、状态、总 Token、输入、输出、缓存读取、缓存写入和命中率，已结束或被替换的成员仍保留。身份与头像 SHALL 与原执行记录一致。输入 SHALL 明确包含缓存，输出包含推理；同一计量单位的显示保持一致。对比条形 SHALL 表示消耗数量，而不是任务完成进度。主要内容 SHALL 直接可读，不为查阅每个 Agent 的缓存额外切换页面，也不通过缩小正文制造密度。

上下文、Reasoning、公开执行步骤、经过时间及交付证据 SHALL 位于“执行与交付”，使用相同任务和执行来源。正式视图 MUST NOT 包含 A/C 方案、原型切换栏、演示数据、场景控制、成本、编排、工具调用监控或底部“返回任务详情”栏。

#### Scenario: Enter the existing dialog at the relevant scope
- **WHEN** 用户从任务级入口打开运行详情
- **THEN** 默认收起“执行与交付”
- **WHEN** 用户从 Worker 进入运行详情
- **THEN** 直接展开并定位该执行，允许查阅已有公开工具记录
- **AND** 文字用于辨认字段、对象与必要边界，不常驻教程、重复合计或无意义提示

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

完整监视查询 SHALL 按弹窗打开状态启用，并通过已有实时数据更新刷新对应任务。更新 SHALL 保持弹窗打开状态、次要内容的展开选择及正在阅读的位置，不强制展开信息。弹窗 SHALL 有明确任务身份、键盘可访问的关闭入口、焦点约束和窄屏布局；主要阅读只使用一个纵向滚动区域，不能嵌回原详情底部的小滚动框。关闭或 Escape SHALL 仅关闭监视器，保留原 TaskDetails、其展开状态和日志阅读位置，并将焦点交回入口。原详情仍按既有方式独立关闭。

#### Scenario: Close monitoring while retaining the original task detail
- **WHEN** 用户在团队页筛选或阅读日志，打开并关闭监视器
- **THEN** 回到同一团队页，成员条位置、日志筛选、展开和阅读上下文保留，焦点回到入口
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

控件 SHALL 位于原聊天上下文，支持独立和并排布局；用户无需打开新页面或弹窗填写答案。界面 SHALL 沿用已确认原型中的清楚文字层级、连续选项列表和选中反馈，正式视图 MUST NOT 包含原型场景切换、演示数据及演示状态控制。

已选项 SHALL 使用覆盖控件、标题和说明的整行浅灰蓝圆角底色，轻强调标题，保留单选圆点或复选勾选，不使用左侧竖线。未选项悬停 SHALL 比选中更淡，键盘焦点 SHALL 独立可见。

#### Scenario: Read and answer a question in either Agent conversation
- **WHEN** Main 或 TaskLead 在自己的会话中提出单选问题
- **THEN** 用户在该 Agent 消息内读到问题、可选项及文字回答入口
- **AND** 推荐项有明确提示，但用户没有操作时保持未选中

#### Scenario: Enter short or multiline text
- **WHEN** 用户回答文字问题，输入短句或多行描述
- **THEN** 同一个文字区域保留完整输入和换行，用户无需切换控件类型

#### Scenario: Operate without leaving the conversation
- **WHEN** 用户在独立或并排 Chat 回答问题
- **THEN** 问题和控件均留在聊天消息中，既有会话切换和底部聊天输入保持可用

#### Scenario: Change a single choice or toggle adjacent checkboxes
- **WHEN** 用户改选一个单选项，或勾选两个相邻的多选项后取消其中一个
- **THEN** 整行底色立即与当前圆点或勾选一致；改选后仅新单选项保留选中底色，取消一项不清除另一项，以上操作均不自动发送答案
- **AND** 悬停相邻项或仅移动键盘焦点不改变选择；选中、悬停和聚焦不改变文字位置、换行、行高、热区或阅读位置，触控和键盘操作无需等待悬停，减少动态效果时取消过渡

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

### Requirement: Main Chat presents scope review before a task proposal

Main Chat SHALL 通过现有输入框接收新变更需求，在同一会话以范围卡显示 Explore 结论、范围边界及适用的任务拆分。待确认范围卡 SHALL 在聊天内完整呈现正文，不折叠细节；区分主题、小节、段落、列表和强调。底栏 SHALL 提供「按此范围拟提案」并说明确认只让 Main 拟提案，不创建任务。用户可继续用同一输入框反馈和调整范围。已确认范围及对应提案 SHALL 在原会话中可定位。

已确认和被替代的范围卡 SHALL 默认收起，显示真实状态和原文已有的主题，支持在原卡展开完整内容再收起，MUST NOT 再次提交。范围确认回复 SHALL 只呈现本地化的「按此范围拟提案」，不再重复引用范围全文。拟提案、展开和收起 SHALL 用纯图标，提供中英文可访问名称、悬停及键盘焦点提示、可见焦点和足够的点击热区。

#### Scenario: Review a change request from the composer
- **WHEN** 用户发出一个项目变更需求，而 Main 已整理出范围结论
- **THEN** 原 Main Chat 出现可审阅的范围卡
- **AND** 点击「按此范围拟提案」后，会话记录首次确认并展示 Main 的拟提案进展，Task 看板不增加新任务

#### Scenario: Continue a conversation before authorizing creation
- **WHEN** 用户补充范围意见，或在等待评审时说「直接做吧」
- **THEN** 用户可在同一 Chat 继续讨论，并能定位到当前有效的评审入口

#### Scenario: Read all sections before deciding
- **WHEN** 用户在独立聊天、并排聊天或窄屏阅读多节长范围
- **THEN** 无需点击展开即可随聊天滚读全部内容，标题层级、列表符号或序号、条目间距和强调清楚可辨，不撑宽页面，底部动作可达
- **AND** 悬停或用键盘聚焦图标均可辨认动作，键盘可以执行该动作

#### Scenario: Revisit a decision without submitting again
- **WHEN** 用户确认范围后回看会话，或刷新后查看已经被新范围替代的未确认卡
- **THEN** 两者分别标明已确认或已更新，展开和收起只改变本卡可见内容，不发送消息或改变授权
- **AND** 确认只产生一条简短用户回复；普通问题的回复引用不受影响

#### Scenario: Read an older scope without a heading
- **WHEN** 旧范围只有段落或列表，没有明确的主题标题
- **THEN** 仍能通过范围评审标识及状态识别原卡，阅读全文时不遗漏开头、不推断主题或重写原文

### Requirement: Proposal preview starts with the change's task checklist

Main Chat 的「查看提案」SHALL 在同会话的居中弹窗中打开只读提案快照。待确认与历史提案的普通阅读区 SHALL 填满弹窗内宽，不受来源 Chat 宽度限制。目录 SHALL 按相对路径展示该快照允许读取的完整文件范围，包括 `.openspec.yaml`、嵌套和附加文件；默认选择实际任务追踪文件（默认 schema 为 `tasks.md`）。普通阅读区空间足够时目录与正文并排，空间不足或主动放大时显示当前内容并可按需打开目录。原型入口仅显示已引用版本。目录、正文和原型 MUST 对应本提案版本。旧提案缺少完整快照时仅展示已保存且允许读取的文件，并说明范围。

Markdown SHALL 保留标题、段落、列表、表格、代码、链接和只读待办语义；文本和源码按原文展示，支持的图片只读显示。不支持、过大或读取失败的文件 SHALL 说明限制。长路径和宽内容不得撑宽阅读区；不得执行 Change 文件或解压归档。

提案及 Task Change 的文件选中 SHALL 以柔和灰蓝圆角底色和文字强调区分当前项，不使用硬左侧描边；悬停与焦点仍可辨，保留追踪文件标记。

#### Scenario: Read the exact checklist and navigate current change files
- **WHEN** 用户打开具有完整快照的提案或打开本任务的 Change
- **THEN** 默认读取实际任务追踪文件（不可用时明示），目录可切换规格、元数据、嵌套文件和附加文件；文件类型有对应只读显示或限制提示
- **AND** 不从项目文件浏览器或其他来源查文件，不以另写的改动或验收摘要替代工件正文

#### Scenario: Use the full dialog reading width in split Chat
- **WHEN** 用户在同一宽桌面视口下从独立 Chat 或左侧并排 Chat 打开待确认或历史提案，包括将并排 Chat 调至较窄宽度后再打开
- **THEN** 普通弹窗保持居中及既有尺寸上限，阅读区填满弹窗内宽且在两种 Chat 布局中等宽，文件目录与正文或选中的原型并排
- **AND** 未主动放大时只有弹窗内阅读区空间不足才改用逐层导航，不能因左侧 Chat 较窄而单独切换

#### Scenario: Read the Markdown hierarchy and task states
- **WHEN** 工件包含多层标题、`- [ ]` / `- [x]` 任务项和宽表格或长代码
- **THEN** 标题与正文层次清楚，两种状态不是裸 Markdown 标记，不可勾改且可由辅助技术辨识
- **AND** 长路径在阅读区内折行，宽表格和代码可在阅读区内横向滚动，正文可纵向读完

#### Scenario: Try the referenced prototype without issuing confirmation
- **WHEN** 提案明确引用某版原型，用户在同一弹窗试用其交互
- **THEN** 所选版本可操作，演示操作不产生评审回答、创建请求或工程执行
- **AND** 使用既有原型隔离与取件规则

#### Scenario: Return to the conversation on desktop or narrow screens
- **WHEN** 用户用键盘选取目录条目、打开工件，或在 360px 窄屏退出提案
- **THEN** 目录、预览和适用确认动作可达且不撑宽页面；目录浮层可先关闭并回焦
- **AND** 待确认时可点「返回聊天」，两态均可点关闭或按 Esc；回到发起会话并保留聊天草稿和待发附件，焦点回到对应入口或输入框

#### Scenario: Selection follows the current proposal reading object
- **WHEN** 用户在已读到某个工件位置的提案中打开或切换原型
- **THEN** 只有当前原型行标为选中，原文件选择及滚读位置仍被保留；文件和原型行均具备可辨认的悬停、选中及键盘焦点
- **AND** 在普通阅读中返回或按 Escape 恢复原文件及滚读位置，焦点回到触发原型行或窄屏可见目录入口；主动选择其他文件直接打开该文件

### Requirement: Goal confirmation shares the question surface and preserves execution semantics

新 Task SHALL 以 Chat 内嵌提案卡进入提案详情，卡片显示目标标题及已选普通参考材料。当前有效详情 SHALL 提供实底主按钮「创建并执行」与次操作「返回聊天」，按 v3 以纯图标、对应的可访问名称和提示区分动作，就近说明按该提案创建并自动安排执行。仅当前有效新提案在主按钮旁 SHALL 展示默认未选的「合并前需要人工验收」轻量复选项，合并规则和核验要求通过同排说明入口按需显示。历史详情 SHALL 收起操作底栏，在顶栏轻量标明「历史提案 / Past proposal」，快照版本、仅供回看说明及核验要求按需查看，不常驻只读提示框。目标变更的候选确认 SHALL 使用与通用提问一致的内嵌框，保留目标标题、目标描述、验收条件、参考材料及对应确认和拒绝动作。确认或明确拒绝后，原会话 SHALL 展示相应结果。旧卡不能确认不同版本。

#### Scenario: Create a task from the unified confirmation surface
- **WHEN** 用户在当前有效提案详情点击「创建并执行」
- **THEN** 提交中显示「正在准备任务…」且不可重复提交或更改本次团队；会话记录执行确认，准备成功后显示所创建的 Task，原卡成为已处理记录
- **AND** 该 Task 使用所审计划、选定材料和本次团队并自动调度，未操作方案时可直接按默认创建；创建失败时在当前入口显示具体原因，提案仍有效时保留本次选择及既有恢复路径；其他提案不继承选择，目标变更不提供改策略操作

#### Scenario: Decline a proposal or inspect an old card
- **WHEN** 用户在原会话明确暂不创建、拒绝目标变更，或回看已处理及被替换的提案
- **THEN** 用户能辨认已处理或失效状态，能回看旧工件，旧卡无法再次发起确认
- **AND** 历史提案切换文件、预览、源码、打开目录或放大时，顶部仍有历史标识；空间紧张时可用带提示与可访问名称的历史图标，不出现执行按钮或操作底栏
- **AND** 返回聊天、普通方案确认和任务执行确认有明确区别

#### Scenario: Inspect a past proposal without occupying the reading area
- **WHEN** 用户在历史提案中以鼠标、键盘或触屏激活标题旁的 ⓘ 或紧凑历史图标
- **THEN** 就地显示本提案的快照版本、仅供回看不能再次创建的说明及实际 Web 或非应用核验要求，不挤动画布和正文
- **AND** Escape 先关闭说明并回焦入口，阅读对象及位置不变；当前有效提案不显示历史标识，不把创建失败等实际问题藏入说明

#### Scenario: Distinguish the primary action and dismissal
- **WHEN** 用户在桌面或 360px 窄屏用简中或英文打开当前有效提案
- **THEN** 「创建并执行」是底栏唯一的实底主按钮，与「返回聊天」可辨，两个按钮均可达、提示文案不被截断且键盘焦点可见
- **AND** 「返回聊天」只关闭弹窗并保留提案，不确认也不拒绝；明确拒绝沿用原会话入口

#### Scenario: Inspect merge and verification details on demand
- **WHEN** 用户打开当前有效新提案详情，尚未打开说明
- **THEN** 左置复选框和标签与纯图标说明入口成组，组下没有常驻介绍；宽度足够时该组与操作按钮同排，空间不足时换行且控件与文案仍可用
- **WHEN** 用户用鼠标、触屏或键盘激活有可访问名称、操作提示及可见焦点的说明按钮
- **THEN** 就地显示当前提案的正确核验要求，不抬高底栏；说明两种方式均需通过核验并提交证据，未勾选时自动合并，勾选后等待人工批准再合并
- **AND** 查看说明不切换复选框、不提交、不移动阅读位置；说明展开时 Escape 先关闭说明、焦点回到说明按钮，提案仍打开
- **AND** 可通过点击标签或键盘切换复选框，创建提交期间不可更改选择；两种创建策略的含义不变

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

`$` 菜单 SHALL 仅展示候选列表及必要的搜索反馈，不显示标题、范围切换或底栏。候选 SHALL 按当前会话有效清单过滤（Main 的项目选择或本任务 TaskLead 的实际选择），每项第一行显示名称、第二行显示简介；长文本不得撑宽列表。选中 Skill SHALL 仅插入草稿，不发送消息。

#### Scenario: Filter candidates while editing the middle of a draft
- **WHEN** 用户在任意已有正文之间键入独立的 `@cha` 或 `$rev`，继续输入并用方向键移动高亮
- **THEN** 候选按当前标记、输入和会话更新，用户能够区分同名文件
- **AND** 按 Enter 或 Tab 只替换光标处的未完成标记为相应行内标签，保留周围正文和现有标签

#### Scenario: Dismiss candidates without changing the draft
- **WHEN** 用户在候选打开或查无匹配时按 Esc
- **THEN** 菜单关闭，焦点与草稿保留，原查询未编辑时菜单不立即重开

#### Scenario: Use suggestions in the existing layouts
- **WHEN** 用户在独立或并排 Chat 中打开候选，包括 360px 宽视口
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

### Requirement: Chat previews can be tried before answering

Main Chat SHALL 保留既有说明图和新窗口入口。HTML 原型卡 SHALL 保留可操作画布；顶部仅提供标题、多方案时的文字切换以及右侧依次排列的「在新窗口打开」「放大预览」纯图标。同排放不下时只让方案切换另起一行，长标题让位于操作，控件不覆盖画布。放大 SHALL 打开同会话居中留边的 Dialog，最大 1040 × 720 CSS px，顶部将放大换成关闭，保留另开入口；不叠加任务资料工具栏。目录与历史单文件原型继续可用；加载、不可用和渲染失败 SHALL 有就近反馈及既有可用的刷新恢复。下方的关联问题 SHALL 复用已有内嵌提问交互，允许单选附文字或纯文字、显式确认后提交。回答后同一预览只出现一次，修订在原位置显示。

#### Scenario: Move from a real user request to trying a prototype
- **WHEN** 用户发送需求，Main 发布带两个方案的原型并发出关联问题
- **THEN** 用户可在独立或并排 Chat 中直接操作原型，例如打开日志、返回列表和切换 A/B
- **AND** 切换或试用不会预选问题答案、发送消息或代替下方的确认发送

#### Scenario: Select something other than the visible variant
- **WHEN** 用户正在试 B，在问题卡中却选 A，并补充“默认展示日志”后确认发送
- **THEN** Chat 显示一次用户提交的 A 与补充意见，原问题收为已回答，Main 的文字反馈可读
- **AND** 若 Main 修订，原卡显示采用 A 的新内容；若只需确认选择，也不会在回复下复制一份原型

#### Scenario: Enlarge an interactive preview without leaving Chat
- **WHEN** 用户在独立或并排 Chat 中进入原型子页面、填写未提交内容并放大
- **THEN** 居中弹窗按工作台可用空间留边，不限于 Chat 列宽且不占满工作台；延续当前方案、页面及输入；图标有简中及英文可访问名称、悬停与键盘焦点提示、可见焦点和足够热区
- **AND** Dialog 中切换的方案保留到 Chat；Esc 或关闭按钮回到原消息并回焦放大入口，保留原有消息及问题草稿和待发附件
- **AND** 从卡头或 Dialog 打开的真实新窗口保留该预览版本、当前方案及原型声明的有效视图标识，不交接未提交输入或聊天草稿

#### Scenario: Inspect the active directory variant only when expanded
- **WHEN** 用户放大正在试用的目录原型，切换到另一方案，或放大历史单文件原型
- **THEN** 卡片和弹窗正常试用时不显示文件目录、源码、比例、刷新、导出或「更多」工具栏，单方案不显示切换控件；原卡仍能前往当前方案实际关联的任务
- **AND** 试用、切换方案和另开不修改文件，不虚构单文件的目录能力；说明图沿用原行为

### Requirement: A detached preview gives the full viewport to the artifact

Chat HTML 原型卡，以及任务详情和 Main Chat「查看提案」内的原型预览及只读源码，SHALL 均可直接从普通或放大阅读头部在真实浏览器新窗口或标签页打开当前原型。独立窗口 SHALL 仅运行当前项目、来源、版本和方案的原型，画布占满可视区；MUST NOT 展示工作台、其他预览、方案菜单、说明浮层、回到对话或任务入口、文件树、源码及管理工具。仅交接原型声明的合法短视图标识，不能复制输入、聊天或问题草稿；两窗独立操作。说明图保留原入口、等比完整显示及可收起的浮动工具。

#### Scenario: Open the selected view and return to the conversation
- **WHEN** 用户在 Chat 的 B 方案打开某任务的日志后，从卡头直接另开，或先放大再从 Dialog 点击「在新窗口打开」
- **THEN** 两条路径均只在外窗运行 B 的同一任务及日志视图，不要求先放大或先关闭弹窗；外窗无 PiDone 操作浮层，不能反向控制原窗口
- **AND** 外窗里的修改不回写；关闭外窗后原卡或原弹窗仍在原状态，用户可在原 Chat 延续回答草稿并通过原问题提交一次选择

#### Scenario: Run the current task prototype while inspecting it
- **WHEN** 用户从任务资料的渲染效果或只读源码分别直接另开，或先放大再另开
- **THEN** 四条路径均运行该任务当前引用版本的原型而非源码；有有效声明时交接对应试用位置，没有时从该原型入口开始，不套用其他原型的视图
- **AND** 外窗与原页操作互不影响；原页不切模式、不换文件、不重置滚动、比例或画布输入，也不关闭原弹窗

#### Scenario: Run the reviewed prototype from a pending or past proposal
- **WHEN** 用户在待确认或历史提案中，从普通预览、放大预览、普通源码或放大源码激活 ↗
- **THEN** 四条路径均在独立窗口或标签页仅运行本项目、本会话、本提案发布时记录的当前所选原型版本，保持沙箱隔离且外窗无法反向控制原窗口
- **AND** 仅在当前引用的当前试用页有合法声明时交接该位置；无声明时从原型入口开始，不沿用另一引用或刷新前的位置，不带入试用输入、聊天或问题草稿
- **AND** 原弹窗、放大状态、模式、所选文件、滚动、比例、输入、团队及人工验收选择保持；两窗试用都不会提交回答、确认或创建任务

#### Scenario: Refuse a mismatched prototype rather than substituting another
- **WHEN** 外窗请求的预览已修订且原版本不可用、方案不存在、任务未引用指定版本、提案未引用该项或与发布版本不一致、来源不符或文件已移走
- **THEN** 就近明示不可用，不展示其他项目、会话、提案、任务、当前工作区、默认方案或最新版本的替代内容；原页仍可返回或继续操作

#### Scenario: Toggle PiDone controls over a prototype or picture
- **WHEN** 用户在桌面或窄屏打开原型或说明图，尝试用键盘查看预览工具并按 Esc
- **THEN** 原型窗口只有运行画布，没有可展开的 PiDone 工具；说明图始终等比完整显示，默认展开的浮动菜单可手动收起和用键盘展开，控件及说明不占用页头、侧栏或页脚空间，既有切换和对话入口可用
- **AND** 收起后有可聚焦的浮动入口，Esc 收起后焦点回到该入口。之后重新打开说明图窗口时菜单仍默认展开

### Requirement: Interactive preview content is isolated from the workbench

Chat 内嵌、独立窗口与 Task 附件预览 SHALL 对 Agent 生成的内容使用相同的权限边界。原型内的演示操作仅影响试用视图；生成内容 MUST NOT 取得工作台文档、浏览器存储、模型凭据或本地执行接口的权限。目录预览、源码和导出 MUST 限于该入口获准读取的原型目录。普通 Markdown 和用户上传的 HTML/SVG 附件保持既有显示或下载语义。

工作台 SHALL 在本机直连及受保护的 HTTPS 入口支持沙箱 iframe 加载同一原型的目录子资源。对 `Origin: null` 的来源例外 MUST 限于通过现有 Host、原型引用归属和文件校验的 `GET`、`HEAD` 请求，且目标为该目录的 `style.css`、`app.js` 或获准的 `assets/` 文件。原型文档、源码、导出及其他工作台接口 MUST 继续接受既有访问校验。

#### Scenario: Inspect generated content without granting workbench privileges
- **WHEN** 用户在任一入口操作带脚本的交互原型
- **THEN** 原型可以运行自身的演示交互，但不能读取宿主会话、替用户提交答案或触发工程操作
- **AND** 普通用户附件仍按既有策略处理，附件扩展名本身不能开启可执行预览

#### Scenario: Open an unavailable preview
- **WHEN** 独立窗口的地址指向不存在或不属于指定会话的预览
- **THEN** 窗口如实提示预览不可用，不展示其他会话的内容

#### Scenario: Load a directory prototype inside an opaque sandbox
- **WHEN** 用户从合规 Host 打开有效的目录原型，沙箱 iframe 请求同一目录的合法样式、脚本和素材并携带 `Origin: null`
- **THEN** 浏览器可获得对应子资源，按原型样式渲染并运行目录内脚本
- **AND** 原型仍受现有沙箱和资源范围约束

#### Scenario: Scope resource admission to authorized preview reads
- **WHEN** 请求携带 `Origin: null` 且目标为原型文档、目录信息、只读源码、ZIP 或其他工作台接口，或请求使用未允许的 Host、方法、引用或文件路径
- **THEN** 工作台按现有 Host、来源、归属和文件规则拒绝该请求

### Requirement: Board header shows the current project active Worker total
看板 Header SHALL 在任务统计组内单独显示当前项目实际执行的 Worker 头像与总数，按执行身份去重，不受筛选影响，不添加独立状态条或常驻说明句。数字 SHALL 有提示与可访问名称；确认空闲显示 0，无法确认显示「—」，不展示过期头像。

#### Scenario: Project Worker execution changes
- **WHEN** 当前项目多个 Worker 并行，包含同名的不同执行身份，且任务被搜索或标签筛选隐藏
- **THEN** 总数实时包含全部实际执行的 Worker，不包含排队、空闲、等待用户、暂停、结束、Main 或 TaskLead

#### Scenario: Activity available and unavailable
- **WHEN** 最后一位 Worker 结束、连接随后中断并重新同步
- **THEN** 分别显示 0、「—」以及重新确认的项目实际总数

### Requirement: Board header fits and reacts with real Worker avatars
看板 Header SHALL 按可用宽度尽量展示完整的真实 Worker 头像，优先保留搜索和真实总数。头像变化 MUST 由实际活动或尺寸变化触发，不轮播；真实公开输出的反馈 SHALL 尊重减少动态效果偏好。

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
- **WHEN** users view the board, detail, monitor, chat, product controls, settings, or browser notifications
- **THEN** fixed product labels, statuses, instructions, empty states, errors, and tooltips use the active language, while known operation errors preserve available raw diagnostics and do not guess translations of third-party feedback

#### Scenario: Switching during active work
- **WHEN** a user changes language while working
- **THEN** the current view and conversation, draft, pending attachments, unsaved form values, and background work survive; task names, tags, messages, Agent output, attachments and raw logs are unchanged

### Requirement: Chat displays actual per-reply execution activity

Main 与 TaskLead Chat SHALL 在回复署名之后、正文之前用一行展示本轮已确认的实际 Thinking 档位及最新公开执行动态，不重复显示处理占位。动态 MUST 按会话和回复归属，由实际公开事件推进；没有事件 MUST NOT 轮播，未知档位或进度 MUST NOT 猜测。服务端 MUST NOT 向 Chat 发送私有推理、服务端认证字段或未经批准的原始参数和输出。上下文压缩开始、成功和失败 SHALL 沿用该行与本轮日志，Worker 沿用所属 Task 的公开执行记录。记录 SHALL 区分已确认的断流、摘要超限、其他压缩失败、生成空间不足和实际发生的重试或续接，不把中间失败当作整轮终态。界面 MUST 区分回复完成、回复失败和已停止，失败时明确反馈可公开的原因，MUST NOT 展示私有摘要。

#### Scenario: An event arrives during a reply
- **WHEN** 当前回复收到新的公开执行动态
- **THEN** 该回复的单行动动态向上切换到新内容，其他回复不受影响，流式正文继续显示
- **AND** 无新动态时内容保持不变，减少动态效果偏好下不使用滚动过渡

#### Scenario: Read the activity log and revisit it after the reply
- **WHEN** 用户用键盘或指针激活状态行
- **THEN** 同一回复内展开或收起可滚动的本轮日志，键盘焦点可见，上翻时新日志不强拉到底
- **AND** 回复结束自动收成一行且可重新展开，停止或失败如实标识且无进行中动画

#### Scenario: Use either existing Chat layout
- **WHEN** 用户在桌面或窄屏使用独立或并排 Chat
- **THEN** 状态行及原有输入、正文、历史和停止或暂停操作仍可用，既有无动态数据的历史保持可读

#### Scenario: Task Chat reports the adopted level independently of settings changes
- **WHEN** 一轮 TaskLead 回复采用的档位与之后保存的偏好不同，或模型能力使该轮采用了不同于已保存偏好的档位
- **THEN** 该回复中只读的 `Thinking` 信息显示该轮采用的档位，包括 `off`，不随当前设置重写，不把未记录的旧回复猜测成默认档位
- **AND** 后续从空闲开始的回复各自显示其实际采用的档位

#### Scenario: Show a compaction while continuing the same reply
- **WHEN** 正在生成的回复开始压缩上下文，随后压缩成功并继续生成
- **THEN** 回复动态显示“正在压缩上下文”，成功后显示压缩完成，实际续接时继续显示后续动态，不在压缩期间提前显示已停止或回复完成
- **AND** 用户可在压缩期间使用已有停止或暂停操作，回复结束后仍可展开查看公开事件

#### Scenario: Explain a failed recovery
- **WHEN** 截断后恢复失败或因上下文预算耗尽不能继续
- **THEN** 本轮显示“回复失败”，保留已经显示的正文并说明已知原因，未知具体错误时不猜测提供商故障或用户操作
- **AND** 确认本轮被中断时显示“已停止”，重新打开历史仍能区分上述状态

#### Scenario: An interruption or capped summary is followed by a successful reply
- **WHEN** 断流后实际重试，或自动摘要达到输出上限后普通请求安全继续，最终回复成功
- **THEN** 在原回复展开日志能核对中间原因与后续生成，最终为回复完成；没有完整摘要时不显示压缩成功，不新增聊天消息或要求用户发送“继续”
- **AND** 简中与英文固定提示含义一致，不显示请求正文、上游原始错误或凭据

#### Scenario: A scheduled recovery is cancelled
- **WHEN** 用户在恢复请求发出前停止，或已完成的回复仅在事后预防性压缩时收到错误
- **THEN** 前者按实际停止结算，后者保留完成结果；均不显示未发生的重试或续接

### Requirement: Gear settings use responsive category navigation
项目弹窗 SHALL 以文字标明并支持切换「项目设置」与「全局设置」。项目范围只包含模型用量、Agent、回收站、导出任务；全局范围在两个入口中均为模型、Skills、MCP、外观、通知、语言、服务日志、关于。切换范围或分类不离开弹窗；长内容可滚动。导航与正文 SHALL 共用当前主题的弹窗底面，以留白分隔，不用独立整块灰底或贯穿竖线；只有当前分类常驻高亮，浅色为白底与浅灰蓝高亮，暗色为深色底与可辨的灰蓝高亮，范围选中态及各控件悬停和键盘焦点可辨。

#### Scenario: Desktop settings
- **WHEN** 用户在桌面以中文或英文打开或切换设置分类
- **THEN** 左侧导航图标等宽且不被挤压，完整标签单行显示，模型列表与分配区双栏对齐，模型配置作用范围可见

#### Scenario: Narrow settings
- **WHEN** 用户在 360px 窄屏打开设置并浏览分类
- **THEN** 分类维持单行横向滚动，键盘聚焦屏外分类时自动使其可见，模型列表与分配区上下排列，弹窗不超出视口且关闭与内容控件可达
- **AND** 范围切换可用键盘操作，方向键与 Home/End 可访问当前范围全部分类

#### Scenario: Switch categories while editing
- **WHEN** 用户带着未保存的表单或聊天草稿切换范围或分类，或在语言页更改语言
- **THEN** 切换不提交且未保存内容不丢失；关闭设置后焦点返回原入口或仍可用的齿轮

#### Scenario: Read the same global settings from each entry
- **WHEN** 用户从首页或项目成功保存共享配置，之后从另一入口打开相同分类并读取
- **THEN** 入口读取同一份已保存值，不创建或覆盖项目副本；浏览器偏好仍按浏览器和访问地址，服务日志仍按 PiDone 进程

#### Scenario: Reach About from either settings entry
- **WHEN** 用户从首页齿轮进入全局设置，或从项目齿轮进入后切到全局设置
- **THEN** 「关于 / About」是「服务日志 / Service logs」之后的最后一个全局分类，可用指针或键盘选中；360px 下正文不产生横向溢出
- **AND** 不新增其他入口；首页仍默认打开「模型」，项目齿轮仍默认打开「项目设置 → 模型用量」

#### Scenario: Read the selected export category
- **WHEN** 用户用键盘或指针在简中或英文的桌面、360px 或 390px 窄屏选择项目设置最后一项
- **THEN** 入口保留原图标和顺序，名称为「导出任务 / Export tasks」，完整文字单行位于选中底色内，不截断或盖住相邻内容

#### Scenario: Reach Appearance only from global settings
- **WHEN** 用户在简中或英文的桌面、360px 或 390px 窄屏从任一齿轮进入全局设置并选择「外观 / Appearance」
- **THEN** 在同一弹窗可操作全部三个预览选项，标签、选中标记、当前明暗和必要提示可读，无正文或页面横向溢出；关闭后回到可用入口
- **AND** 顶栏没有主题快捷入口，项目设置不增加外观分类，工作台没有模拟系统切换栏

### Requirement: Resource settings distinguish scope from migration warnings

Skills 与 Agent 的页头 SHALL 保留左对齐标题及另起一行的范围说明。Skills 数量靠近标题；刷新、管理全局加载、导入目录、新建 SHALL 集中在清单工具栏。Skills 工具栏和文件视图的操作 SHALL 使用纯图标按钮，具有双语可访问名称、悬停及键盘焦点提示、可见焦点与足够热区。Agent 的项目指令入口仍居右；项目迁移警告 SHALL 在当前项目 Agent 页单独显示，保留原对象、路径和警告含义；Skills 页不显示项目迁移警告。

#### Scenario: Read the resource scope in either language
- **WHEN** 用户在桌面或 360px 窄屏查看任一页（中文或英文）
- **THEN** 页头说明自然换行，无截断或横向溢出，Skills 数量清晰可见且 Agent 的项目指令入口可用
- **AND** Skills 明确当前项目勾选与全局共享维护的不同影响，说明外部只读；自管操作就近说明新增和编辑影响使用该 Skill 的项目、新建或导入不自动分配；Agent 说明 Skills 选择与角色指令仅在当前项目生效且按角色配置

#### Scenario: Identify a toolbar action with a keyboard
- **WHEN** 用户用键盘聚焦 Skills 清单的全局加载、导入或新建图标，或聚焦文件视图的返回、编辑、保存等图标
- **THEN** 焦点和提示可辨，操作有对应语言的可访问名称，不在图标旁并排显示按钮文字

#### Scenario: Read a migration warning with a long path
- **WHEN** 旧项目产生迁移警告
- **THEN** 当前项目的 Agent 页单独显示完整警告，长路径可以换行，角色内容和原有操作仍可达；全局页及其他项目不显示该项目的警告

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

首页、首次引导、项目状态、看板、聊天、任务详情与验收、运行数据、项目文件、记忆库及设置 SHALL 共用当前主题，使用一致的表面、边框、文字层级和焦点反馈。浅色沿用灰蓝主题和深灰主按钮；暗色采用炭灰工作区、稍亮的内容面和对比清楚的主按钮。执行状态 SHALL 保留绿色和可读状态文字。操作图标和头像 SHALL 保持源图形比例。设置和运行数据窗口 SHALL 在视口内居中，窄屏侧边留白一致。任务详情 SHALL 继续从右侧打开。

本规格中针对普通界面表面和交互反馈的白底、浅色、浅灰蓝等明度描述 SHALL 作为浅色基准；暗色下使用具有相同层次和含义的主题色。此约定不改变品牌图原色、内容原件或强制颜色模式下的系统反馈。

#### Scenario: Compare normal and narrow workbench surfaces
- **WHEN** 用户在桌面和 360px 窄屏打开看板、聊天、详情和设置
- **THEN** 相同用途的控件呈现一致的颜色、边框和焦点反馈，标题与所属内容左边缘对齐
- **AND** 看板、聊天和文件树中的图标以及 Agent 头像保持原始比例

#### Scenario: Open centered dialogs from their existing entries
- **WHEN** 用户依次打开设置或任务详情里的运行数据窗口
- **THEN** 窗口居中，标题与关闭入口紧凑且可见，窄屏两侧留白一致
- **AND** 长内容可在窗体内滚动，关闭后返回原操作上下文和可用焦点入口

#### Scenario: Inspect titles across dialogs and the task drawer
- **WHEN** 用户在桌面或窄屏打开设置、运行数据、任务详情、资源弹窗或图片预览
- **THEN** 顶栏统一为 36px 单行，浅色使用纯白背景、暗色与窗体深色底面一致，底部没有分隔线，标题和关闭入口分别在左右两端
- **AND** 长标题在单行省略并保留可访问全名，副标题或任务上下文在正文呈现，原有关闭方式和焦点契约继续适用

#### Scenario: Read and operate themed surfaces
- **WHEN** 用户分别在浅色与暗色下查看同一工作台、打开菜单和提示、使用键盘或指针移动到不同控件
- **THEN** 正文、辅助文字、表单、代码、日志与状态反馈在各自底面上清晰可读，选中、未读、悬停、按下、禁用与键盘焦点可区分；状态不只依赖颜色，标签保持相同身份映射
- **AND** 已有页面布局、浮层位置与操作保持，菜单、提示、对话框及遮罩与所在页面的主题协调，内容不因主题变化发生布局跳动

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
「全局设置 → 服务日志」SHALL 仅在进入或手动刷新时读取有上限的尾部，必要时跨轮转文件，用单个可滚动、可选择的纯文本区域按原顺序保留换行与缩进。界面 SHALL 用中英文固定文案区分尾部查看与完整导出，并明确其为整个 PiDone 进程的服务诊断而非当前项目的 Task 执行日志。

#### Scenario: Inspect recent output
- **WHEN** 用户打开日志或手动刷新
- **THEN** 视图定位底部，用户可向上翻阅已加载内容；离开该分类后不发起查询，不轮询或订阅

### Requirement: Service log export streams the saved process snapshot
导出 SHALL 将导出开始时仍保留的全部已保存日志按从旧到新流式传输为单个 `.log` 文件，不在服务端或浏览器 JS 内存载入全文。读取、导出失败和空日志不得显示为成功。接口 SHALL 沿用 Host/Origin 校验，只访问 PiDone 用户数据根内应用拥有的固定进程日志文件，不接受客户端路径。

#### Scenario: Export a log larger than the tail
- **WHEN** 用户导出有更早内容的日志且导出期间产生新写入或轮转
- **THEN** 成功下载包含快照内尾部之前的旧记录，不漏段、不重复，不包含快照开始前已淘汰的历史或边界后的内容

#### Scenario: Inspect diagnostics from two projects
- **WHEN** 项目 A、B 在同一进程运行，用户分别从两个项目读取服务日志或导出
- **THEN** 两处读取同一进程所保留的诊断日志，并明确其进程范围；各项目的 Task 执行日志和 Task 记录导出仍只属于相应项目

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

### Requirement: Settings use flat lists and shared controls
设置正文 SHALL 使用当前主题的平面列表、细分隔线及对齐的工作台控件，浅色为白底，暗色与弹窗底面一致，不使用卡片包裹普通配置分组；保留现有提示、错误及必要日志容器层级，样式不影响其他工作台界面。

#### Scenario: Inspect model and notification settings
- **WHEN** 用户查看模型列表、分配下拉、模型编辑表单、通知开关及能力状态
- **THEN** 列表和分组易于扫描，字段边缘对齐，按钮、输入、选中及焦点反馈与工作台语言一致，原有操作与状态文字完整保留

### Requirement: Task attachments are the primary entry for adopted prototypes

工作台 SHALL 在引用原型的新 Task 提案详情或目标变更确认卡中展示选定方案、版本及试用入口。确认后以任务页「资料」为主入口，保留标题、版本、目录路径、更新时间及适用的预览和导出。打开后默认在同一任务阅读区试用效果，可切换只读源码；刷新和导出作为次操作，沿用既有规则。讨论 Card SHALL 保留同一目录的轻量预览及前往已关联 Task 的入口。没有原型时 MUST NOT 增加原型占位区、必填项或跳过操作。

提案详情和 Task 资料中的原型行 SHALL 作为一个原生按钮，标题、版本、图标均属于同一点击区域，支持键盘激活、完整名称及可辨的 hover、selected、focus；同一阅读区只标记当前原型。提案详情保留末端预览图标，Task 原型行与 OpenSpec Change 行使用相同的资料入口布局。

#### Scenario: Confirm a different alternative from the default
- **WHEN** 用户比较 A/B 后指定 B，Main 提出含 B 的新 Task 或目标变更
- **THEN** 用户能在相应详情或确认卡打开 B 并一次确认执行；随后从 Task 的资料区或原 Card 的 B 入口可操作同一份文件，从 Card 可打开该 Task
- **AND** 只讨论或拒绝目标时仍可使用原 Card，且没有指向虚构 Task 的入口

#### Scenario: Ordinary task has no prototype controls
- **WHEN** 用户打开未引用原型的提案详情、目标变更确认卡或 Task 详情
- **THEN** 工件及普通附件按对应入口显示，没有空原型区、附加问题或执行前置动作
- **AND** 同一会话已展开时，视口外的历史原型卡只显示名称；进入可视区或主动预览才请求其资源

#### Scenario: Open or switch the prototype from anywhere on its row
- **WHEN** 用户在提案原型列表或任务资料中点击原型名称、版本或图标，或用键盘激活该行
- **THEN** 同一阅读区打开该引用的渲染效果，长名称在行内保持可读；宽屏可直接切换另一原型，窄屏可返回来源再选择
- **AND** 不另开窗口、触发任务管理或改变已确认材料；退出恢复来源滚动及焦点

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

### Requirement: Workbench switches between four primary views

项目顶栏 SHALL 保留项目身份和设置。固定左栏 SHALL 仅按 Chat、任务看板、项目文件、记忆库顺序显示可用键盘与指针操作的纯图标，支持悬停、聚焦名称提示及视觉与可访问选中标记。普通进入无有效布局偏好时 SHALL 默认看板；导航 MUST NOT 重置状态或发送消息。Chat SHALL 保留会话历史、回复、选择与新建会话、草稿和附件、目标与交付卡、停止及暂停语义。

#### Scenario: Switch views and open explicit conversations
- **WHEN** 用户重复激活当前导航或在各视图往返
- **THEN** 保留会话、草稿及附件、看板筛选、文件和阅读位置；从任务详情或消息行主动打开会话、点击通知时仍到达正确的 Chat，新待确认目标本身不触发导航

#### Scenario: Enter Evolution through the workbench rail
- **WHEN** 用户在简中或英文工作台的桌面或窄屏上用指针或键盘遍历左栏，寻找旧版任务演进入口
- **THEN** 不再提供该入口，也没有占位、焦点停靠点或空白视图；只有 Chat、任务看板、项目文件、记忆库四项，均可进入对应视图，有本地化名称、提示和当前视图标记

#### Scenario: Enter Memory through the workbench rail
- **WHEN** 用户激活左栏记忆库
- **THEN** 工作区显示记忆库并标记当前入口，不发送消息或改变当前会话

### Requirement: Chat can share the work area on demand

空间足够时，Chat SHALL 明示与最近查看的看板、项目文件或记忆库并排的动作，默认目标是看板。原「Chat + 任务演进」偏好 SHALL 按「Chat + 任务看板」恢复。进入和退出 SHALL 使用不同的图标和操作提示，进入提示指明实际并排目标。并排 SHALL 使用同一个 Chat 在左，工作视图在右；三种工作视图切换不关闭 Chat，选 Chat 图标转独立 Chat；从独立 Chat 切到工作视图不自动并排，退出并排留在工作视图。桌面分隔线 SHALL 可调并使用既有宽度偏好限幅；窄屏 MUST NOT 提供并排，不因缩窄丢失工作视图或会话内容，也不引起整页横向滚动。

#### Scenario: Start, resize and leave split layout
- **WHEN** 用户从文件返回 Chat 并明确开启并排、调宽，再切看板或缩窄窗口
- **THEN** 文件先在右侧打开，切看板可保留 Chat，窄屏保留工作视图及会话内容

#### Scenario: Use the last work view alongside Chat
- **WHEN** 用户从独立 Chat 查看记忆库，返回 Chat 后明确开启并排
- **THEN** 首次跳转不自动并排，明确开启后右侧显示记忆库；切换看板、记忆库或文件仅替换右侧，退出并排留在当前工作视图

#### Scenario: Chat alongside Evolution
- **WHEN** 同一项目普通刷新时，浏览器保存的并排目标为旧版任务演进（`splitWork: "evolution"`）
- **THEN** 有足够空间时左侧为原 Chat，右侧为看板；保留有效会话、对应草稿及按现有规则限幅的宽度，最近工作视图为看板，不出现失效入口或空白区域
- **AND** 在 360px 窄屏先显示看板，空间恢复且未主动退出时回到 Chat 与看板并排，不清空其他偏好；之后按用户新选择恢复布局

#### Scenario: Restore split and its work view
- **WHEN** 在看板、项目文件或记忆库旁并排 Chat 后普通刷新
- **THEN** 同一浏览器在相同项目恢复并排及原右侧视图，使用现有宽度偏好并限幅
- **AND** 明确退出并排并停留在工作视图后，刷新默认进入看板；每个项目独立恢复布局，缺失或无效布局记录不影响其他项目或偏好，本地存储不可用不妨碍当前页切换

#### Scenario: Restore standalone Chat and its session
- **WHEN** 用户在同一项目的独立 Chat 普通刷新，包括从并排通过 Chat 导航转入独立 Chat 后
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

### Requirement: Project files expose bounded read-only text

项目文件 SHALL 按需浏览当前项目登记的仓库，不随会话或 Task 切换。服务端 SHALL 使用 Node 内建 `fs` 按需、有界列目录和读取普通文件，无原生读取组件。接口 SHALL 沿用本机 Host/Origin 校验与项目忽略规则，拒绝绝对路径、越界、链接逃逸和非普通文件，排除 Git 元数据、整个 PiDone 受管数据根（含其他项目数据）、凭据存储及 Task worktree；该项目文件能力不提供项目外文件内容访问。常规路径校验不保证其他本机进程在校验与打开之间替换目录时的隔离。预览 SHALL 使用只读 CodeMirror 6 显示有界 UTF-8 原文，支持选择、复制、键盘阅读，不解释或执行内容，不写回、不发送、不附加。加载、空、无权限、消失、超限和不支持格式 SHALL 就地反馈，不得错配前一次响应。

#### Scenario: Browse on desktop and narrow screens
- **WHEN** 首入文件视图，选目录和文件，或在窄屏从阅读返回
- **THEN** 不自动打开文件；宽屏目录和预览并排，窄屏通过有本地化可访问名称及悬停与键盘焦点提示的返回图标回到目录，并将焦点还给所选文件；不改变聊天收件人或草稿

#### Scenario: Deny file paths outside the safe project scope
- **WHEN** 请求越界、受保护数据、被忽略路径或非普通文件
- **THEN** 接口不返回内容，也不改变会话引用或附件权限

### Requirement: Select tasks for local export in settings
工作台 SHALL 从「项目设置 → 导出任务 / Export tasks」进入「任务执行记录 / Task execution records」页面，说明可导出当前项目的 Task 执行记录，用于分析和优化 Harness。选择分类 MUST NOT 直接下载。页面 SHALL 默认选中当前项目正常看板的全部任务。单个搜索框 SHALL 按与看板一致的规则，对标题、Task ID 或任意标签进行不区分大小写的部分匹配。页面 SHALL 显示匹配数和实际选中数，支持仅选当前结果、逐项勾选和恢复全选。同次弹窗内切换范围或分类 SHALL 保留搜索与勾选；加载、空态和错误 SHALL 在本页反馈。主操作 SHALL 显示为「导出 ZIP」（英文 `Export ZIP`）。

#### Scenario: Distinguish navigation from downloading
- **WHEN** 用户切换到「导出任务 / Export tasks」
- **THEN** 只打开原页面，原有标题位置仍为「任务执行记录 / Task execution records」，不发起导出请求；实际下载仍由「导出 ZIP / Export ZIP」触发

#### Scenario: Search across task fields in one input
- **WHEN** 用户在搜索框输入只出现在某项标题、Task ID 或标签中的关键词片段
- **THEN** 列表显示对应的任务并更新匹配数，原有勾选状态保留
- **AND** 清空时恢复项目任务列表，已选数量继续反映实际选择

#### Scenario: Refine a selection across searches
- **WHEN** 进入导出页时有 12 个可导出任务，用关键词搜出 3 个匹配项
- **THEN** 页面显示匹配 3 个、已选 12 个。仅选当前结果并取消其中一个后，已选数变为 2 个
- **AND** 更换搜索词保留这两个选择，用户可以继续补选；零选中时下载不可用

#### Scenario: Align the export panel with workbench controls
- **WHEN** 用户在桌面或 360px 窄屏打开「导出任务」分类
- **THEN** 搜索框沿用看板搜索的图标、清空和焦点样式，左右与任务列表对齐
- **AND** 勾选框固定成列，标题与标签左对齐，状态右对齐，底部已选数与导出按钮可达

#### Scenario: Download only the selected project tasks
- **WHEN** 用户下载当前勾选的任务
- **THEN** 一个 ZIP 包含与选择集合一致的 Task ID 根目录，运行中任务可直接导出
- **AND** 若选择中有已移入回收站或无法在当前项目找到的 ID，系统明确反馈失败，避免静默少导

### Requirement: Export each task as a standalone public record
每个目录 SHALL 包含 UTF-8 的 `task.json`（TaskView）、`messages.json`（Message 数组）及 `monitor.json`（TaskMonitorView）。任务详情 SHALL 按 seq 升序包含读取时已保存的全部公开事件，保留现有执行 ID、actorId、分工、结果、检查与历史空值。系统 SHALL 按本地访问限制和任务归属只读导出。仅「项目设置 → 导出任务」的任务执行记录 ZIP（Eval 导出）SHALL 以导出开始时已保存的所有模型 Key 对副本做内容脱敏。系统 MUST 排除私有 SDK 会话与配置凭据字段，保护导出的记录、材料、条目名称和缺项说明。该操作 MUST NOT 改写原始记录或影响其他请求。

#### Scenario: Inspect two workers in a long task
- **WHEN** 导出拥有两名 Worker 和 800 条已保存公开事件的 Task
- **THEN** 独立目录内可找到两次执行的分工与结果、全部 800 条事件以及已有检查，带 actorId 的动作按执行 ID 对应，交错事件保持 seq 顺序
- **AND** 未记录的执行者、用量和已经截断的输出保持原有证据边界

#### Scenario: Separate tasks created in the same Main session
- **WHEN** A 与 B 共用发起 Main 会话，用户只导出 A
- **THEN** A 的消息数组收录 A 自己的会话、明确关联 A 的提案、确认和交付等消息，排除仅与 B 相关及无法判定归属的 Main 对话
- **AND** 单独取出 A 目录即可读取 A 的证据，私有 SDK 会话与本次受保护的模型凭据不得进入导出

#### Scenario: Protect saved model credentials on the first export
- **WHEN** 服务启动后首次导出，历史记录、材料正文或文件名含有当前已保存的模型 Key
- **THEN** ZIP 中的 JSON、材料正文和条目名均不包含该 Key
- **AND** 导出以只读方式获取已保存配置，配置无法读取时明确报告失败

#### Scenario: Each export uses its own current configuration
- **WHEN** 一次导出开始后有连接更换 Key，随后发起另一次导出
- **THEN** 首次导出始终按开始时的已保存配置处理，下一次按新配置处理，测试草稿、保存失败值和已被全部连接替换的旧值不会额外参与下一次匹配
- **AND** 本地 Chat、事件、文件和独立原型下载不受任一导出影响，服务日志下载沿用独立流程

#### Scenario: Keep records and referenced materials usable
- **WHEN** 任务的消息、检查、监视数据、预览、附件名或引用材料包含当前已保存的模型 Key
- **THEN** 可替换的记录文字在 ZIP 中显示为 `[REDACTED]`，转换后的附件名称与其记录相符，受保护的原始材料不写入 ZIP
- **AND** 无法安全提供的材料在 `missing-files.txt` 中留下经过保护的引用和原因，其他可用材料仍按归属导出。无法安全生成必要的 ZIP 条目时明确报告失败

#### Scenario: Export before global model setup
- **WHEN** 用户从未保存全局模型配置，直接导出已有的任务执行记录
- **THEN** 允许导出公开记录，仍排除私有字段，导出不创建模型配置

### Requirement: Include available referenced task materials
每个 Task SHALL 按其已有引用附带可取得的材料，使用目录内可定位的相对路径。附件使用 `attachments/<attachment-id>/<filename>`，规划工件使用 `artifacts/<relative-path>`，浏览器检查截图使用 `reports/<check-id>.png`，归属预览使用 `previews/<message-id>.json` 并保留现有 VisualPreview 内容。按需创建目录。已有引用的原件不可读取时 SHALL 在同目录 `missing-files.txt` 逐行注明引用与原因。

#### Scenario: Open files offline
- **WHEN** 用户单独复制一个包含同名附件、规划工件和成功浏览器检查截图的 Task 目录
- **THEN** 两份附件按各自 ID 区分，工件保持相对层级，截图通过检查 ID 定位，全部可在离线环境中读取
- **AND** 附件记录中的文件名与 ZIP 条目一致，原名需要转换时也可按记录定位原件
- **AND** 任务详情、检查事件和监视数据中已有的截图引用指向该 Task 目录内的 `reports/<check-id>.png`

#### Scenario: Distinguish missing material from a task without files
- **WHEN** 两个任务中一个引用的截图已丢失，另一个从未产生截图
- **THEN** 前者的缺项文件列出检查 ID 和原因，后者无需创建报告目录或缺项文件；其余可读材料正常提供

#### Scenario: Include directory prototypes registered on a task
- **WHEN** 所选 Task 已登记目录原型
- **THEN** 从该 Task 的导出目录沿 `task.json` 的 `prototypes[].path` 能定位已通过校验的原型入口、样式和关联资源
- **AND** 原型不可读取时，`missing-files.txt` 列出相应引用和原因，其余材料正常导出

### Requirement: 独立 Chat 共用居中阅读列

Main 与 Task 的独立 Chat SHALL 使用同一条居中限宽列容纳历史消息、流式回复、消息卡片和底部输入框。宽屏以 768px 为参考；会话栏展开时列在剩余聊天区居中，窄屏按原侧边距收缩。正文 SHALL 左对齐。阅读列 MUST NOT 改变项目顶栏、主导航、会话栏开合或并排工作区宽度与调宽行为。

#### Scenario: 宽屏独立阅读和编辑
- **WHEN** 用户在宽屏独立 Chat 阅读 Main 或 Task 的历史或流式消息，并展开或收起左侧会话栏
- **THEN** 消息及卡片留在聊天可用区的居中限宽列内，消息列边缘与输入框对齐，正文保持左对齐

#### Scenario: 窄屏包含宽内容
- **WHEN** 用户在 360px 视口查看含宽表格或代码的独立 Chat
- **THEN** 宽内容仅在各自内容区横向滚动，Chat 和页面不横向溢出，消息仍可纵向滚动且输入操作可达

#### Scenario: 切换布局或改变宽度
- **WHEN** 用户切换独立与并排布局或调整窗口宽度
- **THEN** 保留草稿和待发送附件，不中断生成，并排宽度和调宽仍遵循现有规则

### Requirement: Chat header prioritizes the current conversation

Main 与 Task 的 Chat 顶栏 SHALL 保留当前会话头像，首行显示会话名，次行显示收件人（TaskLead 保留任务短 ID）和适用回复状态。在普通 Chat 中，会话名和展开箭头 SHALL 作为同一个会话选择入口，替代旧的独立会话列表图标；必须可查完整名称、支持键盘，并表达展开状态。Split 与新建 Main 保留独立图标。列表的新建、返回、关闭及清空搜索保持纯图标；入口和图标操作 SHALL 有简中／英文提示、可访问名称及可见焦点。顶栏新建 Main 提示 SHALL 包含当前平台快捷键，默认与同组工具样式一致。

#### Scenario: Identify current conversation with constrained width
- **WHEN** 用户在独立 Chat、320px 并排 Chat 或 360px 视口打开长标题会话
- **THEN** 会话名可辨并可查全名，收件人、适用回复状态与右侧工具不互相遮挡，页面不横向溢出

#### Scenario: Invoke a compact action
- **WHEN** 用户在任一支持语言下用键盘聚焦或鼠标悬停会话入口或图标按钮
- **THEN** 有本地化提示与可访问名称，聚焦样式可见，并可用键盘触发对应操作；会话切换和 Split 不混用

#### Scenario: New Main uses the normal header action appearance
- **WHEN** 用户在 Main 或 Task 的独立、并排或窄屏 Chat 中查看未交互且可用的新建 Main 按钮
- **THEN** 该按钮与同组普通图标按钮具有一致的图标颜色、透明背景和容器样式，保留原图形、尺寸和右侧工具区位置
- **AND** 悬停时显示同组按钮的反馈，移开且未聚焦时恢复默认样式，键盘焦点和请求期间的禁用状态仍有效

### Requirement: Main Chat exposes the current session's memory records

Main Chat SHALL 在会话顶栏提供独立的纯图标「会话记忆」入口，按需打开当前项目、当前 Main 会话的只读记录。视图 SHALL 区分自动加载、主动读取及索引可见，展示当时的标题、类型、范围、版本和时间，仅对送达的正文提供折叠快照。固定文案、提示及可访问名称提供简中与英文，条目原文保持不变。

#### Scenario: Inspect a session without affecting the conversation
- **WHEN** 用户在独立或并排 Main Chat 中用键盘或指针打开记录，再按 Escape 或关闭
- **THEN** 仅在打开后读取所属会话的资料，关闭回到入口，保留草稿、收件人、消息和阅读位置，不产生消息、提案、任务或模型请求
- **AND** 320px 并排列和 360px 窗口下会话身份、会话记忆和新建 Main 等操作互不遮挡，图标有可见焦点和悬停、聚焦提示

#### Scenario: Switch targets during a query
- **WHEN** 用户从 Main A 切换至其他项目、Main B 或 Task Chat，A 的查询随后才返回
- **THEN** 新目标不显示 A 的记录或错误，Task Chat 不出现 Main 会话记忆入口

### Requirement: Memory records communicate coverage and disclosure

工作台 SHALL 在记忆库说明本角色的偏好正文和各类标题会在预算内自动发送给所配置的模型，以及 Project 与 Global 的适用范围。Main 和 Task 记录 SHALL 区分查询中、查询失败、历史未采集、采集后无条目、加载失败和有记录，明确预算遗漏及来源的含义，不推断模型是否采纳。

#### Scenario: Know what the model may receive
- **WHEN** 用户在桌面或窄屏查看、创建或编辑记忆
- **THEN** 可查阅自动发送的内容及适用角色、作用域说明，无需提交修改，不改变原有搜索、筛选和草稿保护

#### Scenario: Distinguish missing evidence from a failed request
- **WHEN** 界面读取旧记录、只含索引的记录、加载失败记录或本次查询失败
- **THEN** 分别保留已有历史并标明缺失范围、显示索引可见、标明自动加载失败，或提供查询重试，均不伪造成功的正文记录
- **AND** 切换语言保留当前对象和阅读位置，新增固定文案随语言切换

### Requirement: 项目文件目录栏搜索

项目文件 SHALL 在目录栏顶部提供就地搜索，按文件名或项目相对路径做不区分大小写的片段匹配，覆盖当前项目登记仓库内尚未展开的目录。非空查询以结果替代目录树，显示文件名与所在目录，支持键盘选择和打开；空查询 SHALL 保留或恢复目录展开、滚动位置，且不得自动打开文件。结果 SHALL 使用现有只读预览。

#### Scenario: 在未展开目录中定位文件
- **WHEN** 输入匹配多个未展开目录内同名文件的搜索词
- **THEN** 结果以所在目录区分同名文件，支持指针或键盘打开，清空后恢复原目录状态

#### Scenario: 宽栏并排与窄栏返回
- **WHEN** 从搜索结果打开预览
- **THEN** 空间足够的独立或 Chat 并排视图同时呈现结果和预览；紧凑视图可回到原查询、结果位置和焦点，且不改变 Chat 会话、草稿或附件，也不退化原目录阅读返回行为

### Requirement: 项目文件搜索边界和状态

搜索 SHALL 按需、有界，仅匹配路径而不读正文；复用项目文件忽略与保护规则，包括已跟踪但命中忽略规则的文件行为，且不返回符号链接路径。搜索 SHALL 沿用本机 Host/Origin 校验，不使用 Chat 会话工作区范围；不新增持久化索引或后台扫描。

#### Scenario: 搜索受保护路径
- **WHEN** 查询匹配被忽略的未跟踪文件、Git 元数据、PiDone 数据、凭据存储、Task worktree 或符号链接路径
- **THEN** 候选项不暴露这些路径，且不会因 Chat 当前会话或 Task 切换而改变根目录

#### Scenario: 搜索状态与过期请求
- **WHEN** 搜索加载、无匹配、失败或触及限制
- **THEN** 目录栏就地反馈相应状态，失败可重试；改词或清空后旧响应不得覆盖当前状态

### Requirement: 目录树区分可见的 Git 忽略目录
项目文件目录树 SHALL 按服务端现有 Git 判定，将因包含已跟踪文件而可见的忽略目录的文件夹图标和名称以可读灰色降调，并提供中英文可访问状态提示。此标记 MUST NOT 改变原有条目可见性、路径校验、排序、搜索或只读预览。

#### Scenario: 在不同布局中辨认忽略目录
- **WHEN** 在桌面、窄屏或与 Chat 并排的目录树查看普通目录和可见的忽略目录
- **THEN** 忽略目录在展开和收起时均保持图标和名称降调，普通目录、箭头及文件（包括 `.gitignore`）不受影响

#### Scenario: 操作仍可见的目录与文件
- **WHEN** 用户用鼠标或键盘展开或收起忽略目录，或打开其中仍可见的已跟踪文件
- **THEN** 目录照常操作且不呈现禁用状态，文件继续使用原有只读预览，原本隐藏的条目仍不可见

### Requirement: Task details reflow to available space

看板 SHALL 打开对应 Task 的共用详情。「任务 / 团队 / 验收」页签在通常详情布局中常驻，支持指针、方向键、Home 和 End。三个页签默认宽度 SHALL 为 520 CSS px，不超过视口，共用突出标题的紧凑头部和靠左的纯文字分段页签。打开目标全文、Change、原型或日志正文后，普通阅读抽屉可扩至 1120 CSS px，不超过视口；空间足够时来源与阅读区并排，空间不足时显示当前内容且能返回来源，文件目录按需打开。任务页并排阅读 SHALL 区分来源栏与当前资料，浅色采用浅灰来源栏和白底当前行，暗色采用深色来源栏和稍亮的当前行。普通资料阅读工具 SHALL 在空间足够时与页签同排，空间不足时独立成行。主动放大 Change 或原型阅读区时可临时覆盖普通详情。布局按实际可用空间适配，不按设备或缩放标签判断、不靠缩小字号。

#### Scenario: Switch ordinary tabs without moving the header
- **WHEN** 同一任务、内容和可用空间不变，用户在未展开阅读或对话的三个页签之间切换
- **THEN** 抽屉宽度、标题与右侧操作、页签位置及正文区域起点保持一致，验收不再单独加宽或隐藏阶段、暂停原因等任务信息
- **AND** 任务标题最突出，右侧可用的对话、移入回收站、关闭图标依次排列并对齐标题块中心；下方第一行是完整可选的 Task ID、复制入口及标签，第二行是状态、阶段、累计时长和运行详情；不展示独立 Change Name 行，不为缺失项留空栏，不以多余分隔线隔开各行
- **AND** 长标题、长 ID、多标签或窄屏允许自然换行，不截断标识或遮挡操作；暂停原因、回收站状态及操作反馈按实际情况保留
- **AND** 页签以靠左的紧凑分段组呈现，浅色为浅底组和白底当前项，暗色为深底组和稍亮的当前项，当前项强调文字，不再用横贯抽屉的长下划线；切换时选中态与键盘焦点分别可辨，团队及验收正文沿用原布局

#### Scenario: Open a task or change available space
- **WHEN** 用户新打开或切换 Task，或通过浏览器放大、调整窗口、并排 Chat 改变空间
- **THEN** 从待审核卡或审核提醒进入对应验收页，其他普通新开或切换默认进入任务页；仅尺寸变化不切换 Task、当前页签或所读内容，标题及退出入口仍可操作

#### Scenario: Read materials alongside the task overview
- **WHEN** 用户在空间足够的任务页打开原型、切换只读源码或改读 OpenSpec Change
- **THEN** 左侧为当前主题的任务概览，右侧为阅读区，两侧独立滚动；只有当前资料以整行底色突出，悬停或聚焦其他行不转移选中态
- **AND** 阅读工具位于页签右侧，与分段页签同排居中，不重复占行或遮挡正文；再次激活当前行可收起阅读并回焦
- **AND** 资料选择只影响对应的阅读目标，抽屉样式不改变原型画布、源码、内部文件目录或文档正文的样式与交互

#### Scenario: Read with limited space
- **WHEN** 简中或英文的任务资料阅读区放不下同排的页签与工具，或在 360 / 390 CSS px 窄屏查看资料
- **THEN** 工具栏在页签下方独立成行，单栏保留可见返回入口；操作不重叠、不撑宽页面，悬停与键盘提示、可见焦点及触控热区保留
- **AND** 预览与只读源码、局部缩放、放大还原、资料切换以及适用的另开和导出仍可用；放大后沿用原有独立工具栏，还原按当前空间布局

#### Scenario: Return to the execution log tab
- **WHEN** 用户从团队切到任务再返回，或反向切换后回任务页
- **THEN** 不重新打开详情；保留任务阅读选择和位置、团队成员条位置、筛选、单条阅读选择及阅读位置；首次进入团队仍一键显示最近日志
- **AND** 仅当前页签的展开状态影响宽度；返回已展开的阅读页仍按阅读布局显示

#### Scenario: Return one step from a reader
- **WHEN** 用户通过返回或 Escape 退出任务中的目标、Change、原型或日志正文
- **THEN** 返回来源时恢复默认宽度，保留原页签、相关文件选择及阅读位置，恢复触发入口焦点；临时目录打开时先返回正文，大屏先还原普通阅读
- **AND** 不关闭整个任务或切换对话

### Requirement: Task detail actions belong to the selected task

三个页签 SHALL 在标题右侧提供本任务的 TaskLead 对话入口；任务和团队跳转原会话，验收在详情内开关原对话。仅在有已确认原型时在任务页提供其名称、版本以及原有预览和导出。三个页签使用纯文字，头部操作、资料阅读工具操作及任务级运行详情入口使用纯图标；详情操作采用纯文字或纯图标，不在同一按钮混搭（Worker 成员主体、原型与 OpenSpec Change 资料整行入口除外），保留中英双语、可访问名称、图标悬停和焦点提示、可见焦点及足够热区。原运行详情 Dialog 保留任务级控件与内容，包括「使用的资料」中的记忆来源、索引、采集状态与 Skills，允许 Worker 主体作为独立的执行阅读入口，漏斗按钮与主体分开。

任务目标 SHALL 在摘要下方提供「查看全文」文字入口。任务资料 SHALL 以左侧类型图标、对齐的名称和右侧统一箭头构成整行按钮。团队日志 SHALL 保留整行阅读入口，将箭头置于时间旁，并在阅读区头部紧凑排列返回、标题与前后导航，保留当前筛选上下文。

对话、移入回收站、关闭 SHALL 按下述场景与整个标题垂直居中。

#### Scenario: Align the title actions across shared detail views
- **WHEN** 用户从看板打开任务详情，在简中或英文的桌面与 360px、390px 窄屏下查看短标题或多行标题
- **THEN** 可用操作依次为对话、移入回收站、关闭，使用等距、等大、同热区的纯图标，常态同色且透明无框；三者中心在同一水平线上并与标题块纵向中心对齐；长标题只在左列换行，按钮不换行、不挤压，页面不横溢
- **AND** 悬停或键盘聚焦时有相应提示，键盘焦点可见，仅移入回收站操作在这两种状态下用警示色区分，移出并失焦后恢复常态
- **AND** 验收页也保留顶部对话入口；已删除任务不显示移入回收站入口，对话入口如显示则禁用；管理操作在途时仍防止重复提交

#### Scenario: Inspect or act on the selected task
- **WHEN** 用户检查 Task、预览其附件、进入对话、打开运行详情或关闭详情
- **THEN** 入口始终使用当前 Task，不复制会话消息；没有原型时不显示空原型区
- **AND** 保留已删除任务限制、任务管理行为以及关闭回到发起控件的行为

#### Scenario: Open and return from either material
- **WHEN** 用户点击未选中原型或 Change 行的图标、文字、行内空白或箭头，或聚焦后按 Enter 或空格
- **THEN** 对应资料在同一任务内打开，两类行的悬停、聚焦、选中反馈一致，只有当前资料标为选中；宽屏来源与阅读区并排，可直接切换
- **AND** 来源可见时不再显示阅读区的返回左箭头，再次激活任务中当前资料行只收起阅读区并回焦该行
- **AND** 窄屏只显示当前阅读层并提供可见的返回入口；返回或 Escape 逐层退出，临时目录打开时先返回正文，退出阅读时恢复资料滚动位置及触发行焦点

#### Scenario: Read the full goal and a filtered record
- **WHEN** 用户从摘要下方查看全文并返回，或在团队筛选成员后打开某条日志并切换相邻记录
- **THEN** 目标全文沿用原阅读区并可回到文字入口，原标题旁不再有重复的眼睛按钮；日志导航限于当前筛选，返回保留筛选和阅读位置
- **AND** 中英文桌面与 360px、390px 窄屏下，长标题不遮挡入口，操作不重叠或撑宽页面

#### Scenario: Inspect task memory independently of Skills
- **WHEN** 用户通过团队页唯一的任务级运行详情入口打开「使用的资料」
- **THEN** 本 Task 的自动加载正文和主动读取快照标出来源，索引单列且无法展开为当时正文，已有快照仍可阅读
- **AND** 记忆与 Skills 分别处理加载和失败，可单独重试，不在打开运行详情前预取，不因刷新重置展开或日志阅读位置

### Requirement: Chat initially shows the latest messages after page refresh

工作台独立与并排 Main / Task Chat（含窄屏可用布局）在普通首次打开、刷新恢复或切换到另一会话时，目标历史首次可见的画面 SHALL 已显示最新消息，MUST NOT 沿用前一会话的阅读位置、先显示顶部旧消息或播放滚动动画。显式原消息定位优先。初次定位只作用于本次打开的消息区，不持续覆盖后续手动滚动和实时跟随，不改变会话列表或并排工作区的滚动，不持久化滚动位置。

#### Scenario: First visible history is already at the bottom
- **WHEN** 刷新时恢复独立 Main 或 Task Chat、恢复可见并排 Chat，或刷新工作视图后首次普通进入 Chat
- **THEN** 有滚动溢出的会话在历史首次可见的画面已显示最新消息，即使历史异步返回

#### Scenario: Keep history loading and reading behavior
- **WHEN** 初次显示遇到加载中、加载失败、空历史或短历史，或用户在完成首次定位后手动上翻
- **THEN** 保留加载反馈和失败重试，空及短会话正常显示，用户可查看旧消息而不被初次定位持续拉回底部

#### Scenario: An explicit message target takes priority
- **WHEN** 用户从消息行或 Notify 首次显式打开 Chat 的历史消息，或在已有对话中发起该跳转
- **THEN** 消息可见时直接定位并聚焦指定原消息，不先显示历史底部再回跳，也不因后续刷新、回执或跟随立即跳到底部
- **AND** 无法定位时保留既有错误反馈，不用最新消息替代；交付审核提醒仍直达绑定版本验收页

#### Scenario: 切到缓存或异步返回的长会话
- **WHEN** 在 A 回看历史时普通切到 B，B 已有缓存或需异步加载
- **THEN** B 第一帧可见历史已到底并跟随后续回复，不依赖 A 的位置、是否跟随或两会话的消息数是否相同
- **AND** 之后主动切回 A 时同样从最新开始；先前会话迟到的更新不改变当前阅读和焦点

#### Scenario: 同会话布局操作不算重新打开
- **WHEN** 在同一会话回看时开合会话列表、在独立和并排之间切换、调整宽度、编辑草稿或收到后台更新
- **THEN** 不重新触发普通打开定位，不强制滚到底；保留既有会话列表行为、草稿、引用、待发附件归属及其他工作视图的阅读位置

### Requirement: Temporary upstream unavailability uses existing execution surfaces

按原型 A v1，工作台 SHALL 在 Main 和 TaskLead 原回复动态行及可展开日志展示模型接口等待和恢复，Worker 使用所属任务的公开执行日志；固定文案支持简中和英文，不弹窗、不逐次新增聊天消息，也不引入演示控件。

#### Scenario: Active reply waits and resumes
- **WHEN** Main 或 TaskLead 遇到上游 HTTP 503 后恢复
- **THEN** 同一可展开动态行先显示「模型接口暂不可用（503），等待自动重试」，再显示「模型接口已恢复，继续执行」，随后由原有执行动态更新

#### Scenario: Worker waits and resumes
- **WHEN** Worker 的模型请求因 HTTP 503 等待并恢复
- **THEN** 等待与恢复属于该 Worker，在对应任务既有执行日志中可见，不因 503 将任务标为失败

### Requirement: The Messages bell indicates current Main actions

设置旁 SHALL 提供纯铃铛图标的「消息」入口，支持中英文提示、可访问名称和非视觉未读状态。当前项目任一 Main 会话有尚未标为已读、仍可操作的已保存结构化问题、任务提案、目标变更或交付审核时，且仅在此时，铃铛 SHALL 显示单个无数字红点。消息面板标题栏关闭按钮旁 SHALL 提供纯双勾图标「全部标为已读」，无常驻文字；支持中英文悬停、键盘聚焦提示与可访问名称，无未读时不可执行。已读 SHALL 与原卡可操作状态独立。

#### Scenario: Miss an alert or disable notifications
- **WHEN** 普通提醒、交付与尚未标为已读且仍待答的 Main 问题已保存，但用户错过 Notify、拒绝权限或关闭提醒
- **THEN** 铃铛仍有红点，用户可主动打开面板回查；新到达的消息不切换当前会话或工作视图，也不自行打开面板、全局 Alert、Toast、横幅或弹窗
- **AND** 纯提醒与交付可回查但不参与未读，不触发红点；刷新后可回查真实待处理与历史，不补发 Notify 或提示音

#### Scenario: Reading does not resolve an action
- **WHEN** 多个 Main 会话有待处理卡片，用户打开、查看、关闭面板，从消息行或 Notify 跳转，或随后在原卡处理一项
- **THEN** 浏览、关闭和跳转不标记已读；原卡处理只移出相应待处理项，红点取决于剩余未读且仍可操作的事项
- **AND** 替换、撤回或失效的旧卡片不再计入待处理；只有依既有流程重新可操作的原卡才重新计入待处理，原卡已读状态不因刷新、重连或重取列表而丢失

#### Scenario: Acknowledge pending actions across Main sessions
- **WHEN** 用户点击或用键盘触发「全部标为已读」
- **THEN** 一次将当前工作台已知的该项目全部待处理事项标为已读，不弹二次确认；没有未读事项时红点熄灭，面板与待处理卡片保留，不回答、不接受、不拒绝任何原卡，也不授予交付许可
- **AND** 此后到达的不同待处理事项仍是未读并重新亮点，不受前次操作影响

#### Scenario: Restore a saved acknowledgement
- **WHEN** 用户在同一浏览器和访问地址刷新工作台，或事件流重新连接并刷新数据
- **THEN** 有效的已读状态继续适用，未确认且仍可操作的事项仍显示红点；没有有效记录时，现有可操作事项视为未读
- **AND** 浏览器无法写入已读记录时，仅在当前页面生效，并在消息面板说明未能保存；不改变原卡状态

### Requirement: The Messages panel prioritizes actionable cards above bounded history

「消息」面板 SHALL 由用户主动打开，按选定原型第 5 版先展示全部「待处理」，再展示同项目 Main 已保存的其余 `attention` 与 `completion` 消息（包括已处理的相应卡片）。各组时间倒序，按消息 ID 在两组间去重；历史首批有界，可继续加载较早消息。每行 SHALL 有语义图标、公开摘要、来源会话、状态文字和时间，整行可打开原消息或审核提醒绑定的验收版本；不设页签或代替原卡片的操作。读取中、空、失败和重试 SHALL 在面板内表达。待处理行 SHALL 按现有已读状态区分视觉与非视觉呈现，不以已读代替已处理。

#### Scenario: Recover older pending work alongside newer deliveries
- **WHEN** 未处理的老问题早于多批提醒或交付，且混有普通聊天、TaskLead / Worker、系统或日志记录
- **THEN** 老问题仍在首组，历史仅显示符合条件的 Main 记录；加载较早记录不会挤掉待处理、混入无关消息或重复展示同一消息
- **AND** 失效或已处理且符合历史条件的卡片可在最近消息中回查，不恢复操作

#### Scenario: Operate the panel with a keyboard or a narrow viewport
- **WHEN** 用户在桌面或 360px 视口用键盘打开面板、移动到条目或关闭
- **THEN** 开关、列表及适用的加载与重试动作均可达，焦点可见，Escape 或关闭按钮将焦点还给铃铛，页面不横向溢出
- **AND** 成功打开原消息时焦点进入原消息；读取失败时可就地重试，不将失败冒充空列表

#### Scenario: Distinguish unread actions from acknowledged pending actions
- **WHEN** 面板同时展示尚未标为已读与已标为已读的可操作待处理项，以及历史消息
- **THEN** 仅未读待处理行使用浅蓝整行底色和左侧短线；已读待处理行保持普通底色和正常文字对比度，两者均保留待处理状态和打开原卡的操作
- **AND** 简中与英文均提供非视觉未读状态，历史消息（含交付与纯重要提醒）保持原样，不标为已读或未读

#### Scenario: Update the unread row treatment without handling the source
- **WHEN** 用户在面板触发「全部标为已读」
- **THEN** 已读行立即取消未读高亮且不移位、不移除；原卡仍待处理，打开面板、关闭或跳转不自动改变已读状态
- **AND** 同一浏览器和访问地址刷新或重连后维持已读行样式；后到且仍可操作的未读消息显示高亮并点亮铃铛

### Requirement: Opening a message leads to its exact source in Main Chat

交付审核消息行及系统 Notify SHALL 按原消息绑定的任务与版本直接进入验收页。其他消息行或系统 Notify SHALL 按所属 Main 会话及消息身份打开并聚焦原消息或卡片。历史异步加载、首屏定位及实时回复跟随 MUST NOT 把这次定位直接覆盖为最新消息。跳转 SHALL 保留会话草稿及待发送附件；回答、审阅、确认或拒绝仍走原卡片流程。无法读取目标或确认目标不存在时 SHALL 就地说明，不以其他会话或最新消息代替。定位原消息时两个入口 SHALL 沿用同一套单层细边提示，仅在上述跳转成功且原消息自身保持本次焦点期间显示，不形成常驻选中态。普通阅读、点击或拖选消息 MUST NOT 触发定位提示。

#### Scenario: Open an old card in another conversation
- **WHEN** 会话 B 正在编辑，用户从面板或 Notify 选择会话 A 一条远早于最新消息的非交付审核卡片
- **THEN** 聚焦且显示 A 的对应消息，读取或新回复不会立刻抢走位置；A 和 B 各自的草稿与待发送附件保持原归属
- **AND** 若卡片已处理，仍可回查原记录，但不能再次提交；若仍待处理，用户在原卡片按既有流程操作

#### Scenario: The source cannot be opened
- **WHEN** 消息条目已显示或 Notify 已发出，而原会话或原消息无法读取、已经不存在或不再匹配
- **THEN** 用户在消息条目附近或 Notify 对应的工作台位置得到明确反馈，仍能继续原工作，不误跳到同会话最新消息或无关会话

#### Scenario: The source is visually identifiable after navigation
- **WHEN** 用户从顶栏「消息」或系统 Notify 打开问题卡、范围卡、提案、目标变更等已有卡片边界的消息，原消息获得焦点
- **THEN** 普通配色下仅将原卡片的 1px 边线加深为灰蓝色，不另画消息外框，不框住卡片上方的发送人、状态、时间或说明
- **AND** 保留卡片原有的底色和圆角，不加底色、左侧短线或第二层焦点框，相邻消息不受影响

#### Scenario: A source without a card has a single message boundary
- **WHEN** 从任一入口成功跳到纯文字提醒等没有卡片边界的原消息，原消息获得焦点
- **THEN** 普通配色下仅在整条目标消息外周显示一圈 1px 灰蓝色圆角细边，包含发送人和时间，不改变原底色、不加左侧短线或第二层焦点框，不标记相邻消息

#### Scenario: The cue stays visible without moving the content
- **WHEN** 在桌面独立 Chat、并排 Chat 或窄屏上显示或撤掉长卡片或纯文字消息的定位提示
- **THEN** 提示本身没有动效，不改变内容布局或引入横向滚动；可视区内的边线不被裁切，不与相邻消息重叠
- **AND** 系统强制颜色时仍能辨认唯一的定位边界，有卡片时不再额外框住整条消息

#### Scenario: Focus moves from the source to another control
- **WHEN** 焦点离开原消息自身，例如按 Tab 移到卡片选项或按钮，或点击输入框
- **THEN** 卡片边线立即恢复原状或文字消息的定位细边立即消失；通过键盘聚焦的控件仍显示自身焦点提示，可以按原有流程操作
- **AND** 再直接点击同一条消息不会恢复定位提示，从消息条目或系统通知重新成功跳转时才会再显示

#### Scenario: Ordinary reading does not select a message
- **WHEN** 用户正常进入 Main Chat、切换会话、仅打开消息面板，或在聊天中点击或拖选用户消息及 Main 回复的正文
- **THEN** 不加深卡片边线，不触发整条聊天消息的聚焦边框、额外底色或短线；原有气泡背景、文本选择与复制及卡片交互保持正常

### Requirement: Agent settings expose the shared TaskLead thinking preference

TaskLead 栏的「思考强度」SHALL 提供键盘可操作的选择控件，使用与 Main 对应的双语档位名称。界面 SHALL 说明所有本项目 TaskLead 共用设置，仅从空闲开始的新调用采用修改。控件 SHALL 使用服务端确认的设置和当前 TaskLead 模型的能力；保存失败 MUST 保留此前确认值并说明失败，不显示成功。Task Chat MUST NOT 提供此选择器或设置命令。

#### Scenario: Select a level in the existing settings dialog
- **WHEN** 用户在桌面或 360px 窄屏打开「设置 → Agent → TaskLead」并操作「角色指令」下方的思考强度控件
- **THEN** 控件显示当前确认的状态；支持七档时，用户可用键盘或指针在可用视口中选择任一档，保存成功后显示新的确认值
- **AND** Main 的入口保持不变，界面不包含原型演示控件

#### Scenario: The saved preference cannot be used as-is
- **WHEN** 当前模型不支持已保存档位、仅支持关闭，或没有可用模型
- **THEN** 界面说明已保存偏好与当前能够采用的档位或不可用状态，不冒充保存值已生效，也不提供不支持的选择
- **AND** Skills 与角色指令仍能独立使用

#### Scenario: Saving is rejected
- **WHEN** 服务端拒绝保存或持久化失败
- **THEN** 控件保留上次确认的状态并显示失败反馈

### Requirement: Main Chat presents replies at their actual input position

Main Chat SHALL 在发送得到接受后立即按接受顺序独立展示每条用户消息。每段公开助手文本 SHALL 位于其实际取入的最后一条用户消息之后、下一条普通用户消息之前。流式增量、完成事件和历史读取 SHALL 就地更新同一段回复；关联相同输入的多个文本段按生成顺序展示。刷新或切回时 SHALL 保留已保存消息的展示次序、真实时间、附件和归属。公开正文 MUST NOT 因模型 Key 匹配而被修改，已持久化的历史内容按保存值读取。

#### Scenario: Keep the preceding reply in place while additions arrive

- **WHEN** Main 正在回答 A，用户连续发出 B、C，当前模型调用尚未取入它们
- **THEN** B、C 各显示一次，A 的回复继续在 A 与 B 之间更新
- **AND** Main 一起取入 B、C 后，综合回复出现在 C 下方；其完成时原气泡就地显示最终正文与对应动态

#### Scenario: Reopen the same history

- **WHEN** 用户在上述回复完成后刷新页面，或打开另一会话再返回
- **THEN** 原会话仍依次显示 A、针对 A 的回复、B、C、综合回复，每条仅出现一次；另一会话没有这些消息

#### Scenario: Reconnect while a reply contains a registered credential

- **WHEN** 已保存模型的短 Key 恰好和 Main 普通回复中的一段文字相同，该段文字跨多个增量到达，用户在生成期间重新连接，随后查看已保存的回复
- **THEN** 实时输出、重连快照与历史正文按实际生成进度保留原文，`Main`、`Task`、`Chat` 等文字完整可读，分片不会丢失或重复

#### Scenario: Execution completion and replay use the public reply text

- **WHEN** 浏览器收到执行完成事件或重新连接后读取旧版执行事件，原结果含有与当前 Key 相同的文字或已有的 `[REDACTED]` 标记
- **THEN** 新执行结果与对应公开正文一致，历史记录保留已保存的文字和标记、执行身份与事件顺序，不猜测被遮盖的内容

#### Scenario: A later correction arrives after generation started

- **WHEN** Main 开始结合 A、B 生成后，用户发送 C「刚才说的头像先别加」
- **THEN** 已开始的回复留在 B 与 C 之间，读到 C 后产生的回复显示在 C 之后，用户可以分辨哪一段已纳入更正

### Requirement: Main chat history uses only verifiable legacy reply associations

对缺少显式归属的旧 Main 会话，工作台 SHALL 在同会话已有 SDK 记录能唯一对应输入和回复时恢复该段位置。记录缺失、候选重复或先后关系无法确定时，相关消息 SHALL 继续按原有历史顺序可读。恢复展示顺序 MUST 保留消息原文、身份、时间和附件。

#### Scenario: Recover an unambiguous historical reply

- **WHEN** 历史中一条旧回复排在较新的用户消息后，而 SDK 会话中能唯一确认该回复及其实际取入的较早输入
- **THEN** 打开和重新打开该会话时，这段回复都展示在实际输入之后、较新用户消息之前

#### Scenario: Preserve history with insufficient evidence

- **WHEN** 旧会话缺少对应的 SDK 记录，或两条相同内容的消息无法唯一对应到 SDK 输入
- **THEN** 有歧义的记录沿用原顺序并保留各自内容，不展示推测的回复关系

#### Scenario: Recover a legacy reply with identifiable attachments

- **WHEN** SDK 历史中的附件清单与同会话已保存消息及附件记录唯一对应，且助手回复也可唯一识别
- **THEN** 恢复该段回复位置；清单引用冲突或存在多个回复候选时继续沿用原序

### Requirement: Task materials include the task's own OpenSpec change

「资料」SHALL 提供当前 Task 自身 Change 的只读入口，标明「任务工作区」或「交付归档」；不得用 Main 提案快照替代。目录和正文遵循提案 Change 的只读阅读规则。各 Task、工作区／归档和各提案 MUST 隔离文件选择与读滚状态。记录缺失或来源不可读时 SHALL 明示不可用，保留任务其他内容和返回入口。

#### Scenario: Inspect the task after creation and after delivery
- **WHEN** 用户从看板进入任务详情打开 Task 的 Change，且执行中增加了一个允许查看的证据文件
- **THEN** 只有该 Task 的对应 Change 显示该证据，Main 提案仍为发布版本
- **AND** 交付后再次打开该入口时读取实际归档，并显示归档来源；切换另一 Task 不串读

#### Scenario: Worktree, archive or selected file is unavailable
- **WHEN** 对应目录不可用，或列出后所选文件消失、受保护、过大或不支持预览
- **THEN** 受影响部分显示实际限制并允许返回该来源的已有目录或任务页，不把缺失显示成正常空目录，也不寻找其他来源的同名文件

### Requirement: Visible Chat provides a shortcut to create a Main conversation

可见的 Chat SHALL 支持 `Ctrl + Alt + N`（Windows / Linux）和 `⌘ + ⌥ + N`（macOS）直接新建 Main。Chat 隐藏或被模态弹窗阻挡时 MUST NOT 拦截该按键；输入法组字、AltGraph 或长按产生的重复事件 MUST NOT 创建会话。会话列表「＋」和 Main 的 `/new` SHALL 继续可用。

#### Scenario: Create from a visible Main or Task Chat
- **WHEN** 用户在独立或并排的 Main 或 Task Chat 激活顶栏新建图标，或按下该平台的快捷键
- **THEN** 打开一个新的空白 Main 会话并聚焦输入框，保留独立或并排布局、并排宽度和右侧工作视图
- **AND** 原会话的草稿、引用、待发附件、后台回复和任务不变，不发送消息、不调用模型或创建 Task

#### Scenario: Leave unrelated keyboard input alone
- **WHEN** Chat 隐藏、模态弹窗打开，或用户正在输入法组字或使用 AltGraph 输入字符
- **THEN** 不创建 Main，不改变焦点或工作视图，不拦截按键
- **AND** 在 Chat 可见时也不替换看板搜索和消息发送的原有快捷键

#### Scenario: Prevent duplicate creation and allow a manual retry
- **WHEN** 用户在一次创建尚未完成时再次使用任一新建入口，或长按快捷键产生重复事件
- **THEN** 不发起额外创建
- **AND** 创建请求失败时保留原会话及待发内容，显示错误并恢复手动重试，不自动重发

### Requirement: Task surfaces share the task's cumulative execution time

工作台 SHALL 在看板任务卡和共用任务详情展示同一 Task 的累计执行时长。任务卡 SHALL 使用紧凑时间；详情 SHALL 常显实际时长或对应状态，在时长处按需提供「累计执行时长」及适用的计时说明或对应翻译，不为说明常驻独立一行。有记录且仍在执行时 SHALL 随时间刷新；停止计时时 SHALL 显示服务端保存的值。计时更新 MUST NOT 改变任务归列或当前阅读位置。

#### Scenario: Inspect the same active Task from either work view
- **WHEN** 同一任务开始后台准备，用户从看板打开共用详情
- **THEN** 两处指向同一 Task 的时长，统一到秒，不需要 Worker 开工才显示，并继续沿用当前状态文案与归列
- **AND** 切换入口、刷新或重连不重置时长或启动另一个累计过程

#### Scenario: Visible time follows the confirmed execution boundary
- **WHEN** Task 正在暂停、暂停、恢复后仍在排队、失败或已完成
- **THEN** 两处显示相同口径的已结算时长，不再增长；仅在 Task 实际恢复执行后接续增长
- **AND** 断线时不把推算持续当作已知执行，重连以最新服务端事实为准

#### Scenario: Timing data is absent
- **WHEN** Task 没有计时记录
- **THEN** 看板不显示时长；详情对有明确尚未开始记录的新任务显示「尚未开始」，对无计时记录的旧任务显示「未记录」或相应翻译
- **AND** 不用零时长替代缺失数据，已开始但不足一秒的记录仍可显示为零秒

#### Scenario: Read the timing explanation on demand
- **WHEN** 用户在任一任务详情页签悬停、键盘聚焦或点按时长区域
- **THEN** 可了解累计执行时长的含义、后台开始准备即计时及暂停不计的规则，历史缺失时提供对应未记录说明；查看说明不打开运行详情或推移正文

#### Scenario: Timing does not disturb reading and navigation
- **WHEN** 用户在桌面、窄屏或 Chat 并排下查看时长，或从看板卡片进入任务详情再关闭
- **THEN** 使用 A v2 的展示层次；状态及既有日志区域保留，详情入口、关闭回焦和看板滚动位置不变
- **AND** 中英文均可读，无须只靠图标辨认含义，逐秒变化不抢占焦点或打断日志阅读
- **AND** 仅数字变化不触发新的历史读取或看板重排

### Requirement: Pending proposal messages state the confirmation step

会话仍在等待新 Task 提案确认时，该提案消息 SHALL 在提案卡之外显示可读正文，按当前界面语言说明预览提案后确认创建任务、确认即自动安排执行。正文 MUST 使用「创建任务」这一动作用语，不依赖具体按钮标签。

该正文 MUST 只在等待该提案确认时显示；已确认、被替换、已拒绝或回看历史提案时 MUST NOT 显示要求再次确认的正文，卡片 SHALL 以「历史提案 / Past proposal」标识仅供回看的状态。升级前保存的提案消息 SHALL 按当前待确认状态显示同一正文，不依赖当时保存的记录文案。

显示该正文 MUST NOT 新增消息或改变消息类型，也 MUST NOT 改变确认校验、提案快照、原型与材料校验，或把待确认状态持久化到新位置。

#### Scenario: Read a pending proposal message

- **WHEN** 会话正在等待用户确认刚发布的新 Task 提案
- **THEN** 聊天中该消息在提案卡之外显示说明下一步的正文，明确预览后确认创建任务并自动安排执行
- **AND** 正文按当前界面语言呈现，简体中文与英文语义一致
- **AND** 消息类型、卡片内容与确认入口保持既有行为

#### Scenario: Return to the same message after deciding

- **WHEN** 用户已确认或拒绝该提案，或该提案已被新提案替换，或在历史提案中回看同一条消息
- **THEN** 该消息不再显示要求再次确认的正文，卡片按当前语言标明「历史提案」或「Past proposal」，可查看但不能再次确认
- **AND** 已创建任务的会话仍显示既有创建结果和 Task 记录

#### Scenario: Read a proposal saved before this change

- **WHEN** 升级前保存的提案消息所在会话仍在等待该提案确认
- **THEN** 该消息显示与当前实现相同的待确认正文，不因保存时的记录文案不同而缺少提示
- **AND** 该提案的确认入口、快照读取与原型试用仍然可用

### Requirement: The project control panel uses the selected unified B layout

未选项目时 SHALL 在 `/` 以紧凑分列表格展示全局项目控制面板；在项目工作台 SHALL 以左上角目录和项目名打开相同管理内容的居中弹窗。弹窗 SHALL 沿用首页工具栏、状态和图标操作样式，桌面采用原宽双行四列布局，首页保留五列。两处列表展示实际登记项目、仓库路径、Runtime 状态、可用的执行中 Task 计数及必要准备／错误反馈，弹窗标明当前 Tab；支持按名称或路径搜索、添加、打开、在新 Tab 打开和项目级启停／移除。关闭窗口保留底下工作台，不增加常驻项目侧栏或改动原任务导航。

#### Scenario: Control projects before entering a workbench
- **WHEN** 用户访问新服务根地址
- **THEN** 项目首页显示真实登记集合；无项目时提示用「+」添加本地 Git 仓库，不渲染无归属的看板、会话或项目设置，不启动项目 Runtime
- **AND** 静态品牌、右上角全局设置和首次引导保持原有行为；列表读取中或失败时保留对应反馈和已有重试入口，不误报为空集合

#### Scenario: Scan the home card on desktop
- **WHEN** 在普通桌面视口以默认缩放和字号打开简中或英文首页，列表已加载
- **THEN** 顶栏标明「首页 / Home」。中间卡片头部以单行 48 CSS px 展示「项目 / Projects」、项目总数、运行项目统计、执行中任务统计、名称或路径搜索和纯加号入口；不重复显示控制面板大标题或介绍段落
- **AND** 卡片头部不含页面顶栏和列名区。下方依次对齐名称、仓库路径、状态、执行中的任务、操作五列，项目名与路径分列，路径和该项目的必要提示可换行；卡片下简述切换项目、刷新或关闭标签页不影响后台运行

#### Scenario: Distinguish running projects from active tasks and filter by path
- **WHEN** 同名项目位于不同仓库，运行中项目的执行中任务数为零或正数，另一项目无可用计数，用户按名称或路径搜索
- **THEN** 可按完整路径识别项目。状态用「运行中 / Running」等文字独立呈现；任务列分别显示 `0`、实际正数或不可用的 `—`，不以项目是否运行推断任务数量
- **AND** 搜索只过滤行，卡片头部按全部登记项目统计。无匹配时提示未找到匹配项目，可清空搜索恢复列表，不显示首次添加提示

#### Scenario: Operate the home list with a pointer, keyboard or touch
- **WHEN** 用户在首页使用鼠标、键盘或触屏查找并操作项目
- **THEN** 每行按顺序常驻在当前标签页打开、在新标签页打开、启动或停止项目、更多操作四个纯图标；添加和行操作不并排显示按钮文字，不依赖悬停才可使用
- **AND** 图标操作有简中和英文可访问名称、悬停及键盘聚焦时可见的提示、清晰焦点和互不遮挡的点击区域；「更多操作」可选择「从列表移除」，确认时明确保留仓库、工作区和历史数据
- **AND** 360px 宽时卡片头部分为标题与统计、搜索与添加两行，搜索与添加保留 36 CSS px 触控高度；行内重排名称、状态、完整路径、带含义的任务数和四项操作，不横向溢出、裁切提示或遮挡控件

#### Scenario: Manage another project from the existing project entry
- **WHEN** 用户在 A 的 Chat、看板或其他项目视图激活顶栏目录和项目名
- **THEN** 居中窗口保留「项目控制面板 / Project control panel」和右上角关闭入口，默认展示所有登记项目，仅在 A 对应的名称旁标明「当前 Tab / Current tab」，可按完整路径区别同名项目
- **AND** 只浏览、搜索或关闭窗口不改变 A 的当前会话、草稿、原视图及后台执行；关闭恢复入口焦点

#### Scenario: Scan and scroll the desktop switcher
- **WHEN** 在可容纳原宽的桌面视口以默认字号和缩放打开简中或英文项目弹窗
- **THEN** 弹窗宽 850 CSS px；共用标题栏下方为独立的 48 CSS px 单行工具栏，按首页样式展示「项目 / Projects」、项目总数、运行项目统计、执行中任务统计、名称或路径搜索和纯加号入口，不再常显「所有项目」及介绍段落
- **AND** 下方依次为名称与仓库路径、状态、执行中的任务、操作四列；第一列上方为名称及适用的当前标记，下方为完整路径，长内容、准备和错误提示可换行。运行状态与任务数分开，计数区分正数、零和不可用的 `—`
- **AND** 长列表在窗口内滚动，标题、关闭入口、工具栏与桌面列头保持可见，保留切换项目、刷新或关闭标签页不会停止后台执行的提示

#### Scenario: Filter and operate the switcher
- **WHEN** 用户在项目弹窗搜索名称或路径、清空筛选或使用图标操作
- **THEN** 统计始终基于全部登记项目；无匹配时提示未找到匹配项，清空后恢复列表并回焦搜索框；无项目、读取中和失败分别提供对应提示，保留添加和已有读取失败重试入口
- **AND** 每行常驻当前标签页打开、新标签页打开、启动或停止项目、更多操作四项，图标与顺序和首页相同。加号、清空、关闭及行操作使用纯图标，不并排显示按钮文字，均有双语可访问名称、悬停及键盘聚焦提示、可见焦点和互不遮挡的热区
- **AND** 加号进入原添加本地项目流程；打开本 Tab 对应项目时保留原就地启动或刷新准备状态并成功后关闭的行为，打开其他项目保留同页离开保护和独立另开方式

#### Scenario: Open, start, stop, and remove from the project list
- **WHEN** 用户在列表选择打开 B、在新 Tab 打开 B、单独启停 B 或从行内次级菜单移除 B
- **THEN** 打开当前 Tab 或新 Tab 的动作明确不同；仅启停和移除不隐式切换当前项目
- **AND** 活动执行停止和移除均有目标路径与实际影响确认，操作中保留真实状态，失败提供具体原因，不伪造成功或清空其他项目的状态
- **AND** 运行中的项目需先按原规则停止，停止不等于同意移除；取消确认不执行对应操作

#### Scenario: Observe lifecycle changes from another tab
- **WHEN** 控制面板或项目首页可见，另一个 Tab 启停、添加或移除项目
- **THEN** 列表及状态随实际登记与运行结果更新，不把历史 Task 记录或未启动 Runtime 冒充活动执行，也不为读取列表而初始化所有项目

#### Scenario: Use the compact panel on narrow screens and with a keyboard
- **WHEN** 用户在桌面或 360px、390px 宽的视口打开项目窗口，使用键盘或触屏查找项目、操作及退出
- **THEN** 列表、长路径、目录选择与操作可阅读和访问，控件具备本地化名称、焦点与状态文字；窗口及页面不产生整页横向溢出
- **AND** 窄屏将项目与统计、搜索与加号分行，搜索和加号保留 36 CSS px 触控高度；不挤压桌面列头，改为按行呈现名称与状态、完整路径、带含义的任务数及四个图标；保留当前标记、滚动与退出操作，提示和菜单不被裁切
- **AND** 沿用工作台的统一主题、按钮、Dialog 顶栏、焦点恢复与双语文案，不出现原型方案切换或演示状态

### Requirement: Adding a project selects only a local repository directory

添加入口 SHALL 提供本机目录浏览和绝对路径输入，显示所选 Git 仓库真实路径；目录列表来自运行 PiDone 的本机而非浏览器上传，仅列出选择目录所需信息。添加 SHALL 仅登记仓库，自行使用系统分配的数据目录，不要求选择数据目录、绑定旧数据或上传仓库。错误保留输入并就地反馈。

#### Scenario: Browse directories and add a project
- **WHEN** 用户从项目首页或控制面板添加项目，通过上级／子目录浏览或粘贴绝对路径选中 Git 仓库根目录
- **THEN** 明确的“添加并打开”操作登记该项目并在当前 Tab 打开，成功后显示其名称和工作台；不修改仓库或要求运行数据目录

#### Scenario: Reject an invalid or duplicate repository selection
- **WHEN** 用户选择非 Git 目录、重复仓库或无法访问的路径
- **THEN** 添加窗口保留输入和目录选择，显示拒绝原因，列表和已打开项目不受影响

### Requirement: Each tab owns its project navigation and links

工作台 URL SHALL 含稳定项目 ID，Tab 的项目身份由其自身地址确定，标题及顶栏明确所属项目。项目切换只改变选定 Tab；打开新 Tab 不改变原 Tab。刷新、返回及项目内的任务、会话、附件、原型和通知相关入口 MUST 继续携带所属项目身份，不使用共享的当前项目或跨项目回退。

#### Scenario: Keep two tabs on different projects
- **WHEN** 用户在 Tab 1 打开 A，通过新 Tab 入口打开 B，再刷新两者或把 Tab 1 切到 C
- **THEN** 每个 Tab 始终依据自身地址访问所选项目，Tab 2 保持 B 的会话和执行进展；更改一个 Tab 的选择不会改写另一个 Tab 的选择

#### Scenario: Open a project-specific link
- **WHEN** 用户通过 A 的任务、会话、已发送附件或独立原型相关入口阅读、刷新或返回
- **THEN** 入口解析 A 的相应对象并在 A 工作台返回；找不到对象或 A 已移除时显示明确不可用，不从 B 读取同名对象或自动打开其他项目

#### Scenario: An open project stops or fails
- **WHEN** 当前项目被显式停止、移除或初始化失败
- **THEN** Tab 仍识别原项目，展示实际状态和可用的启动／重试或项目管理入口；不继续发送消息或显示不存在的活动执行，不自动切换项目

### Requirement: Browser workbench state is scoped by project identity

项目级查询缓存、会话选择、草稿及引用、文件阅读、布局、消息中心已读记录与实时游标 SHALL 按项目隔离；旧无项目归属的浏览器记录不得隐式映射给新项目。文字草稿与既有持久布局在同一项目恢复；语言及任务提醒开关保留既有浏览器／同源偏好，不变为跨项目服务端配置。页内待发送文件仍按原有页面生命周期保存，切换项目离开页面前提示会丢失的待发送附件及既有未保存保护，不自动发送或持久化文件。

#### Scenario: Switch with independent drafts
- **WHEN** 用户在 A 保存文字草稿、引用和并排布局，切换到 B 或在新 Tab 打开 B，随后返回 A
- **THEN** B 不显示或发送 A 的草稿、引用、会话选择或布局；A 恢复其已保存的项目状态。A 页内待发送附件在打开新 Tab 时仍保留，若同 Tab 切换将离开原页面则明确提示并可取消

#### Scenario: Old responses cannot enter a different project
- **WHEN** A 的消息响应、实时输出或文件请求尚在途，用户切换当前 Tab 到 B
- **THEN** B 不显示 A 的文本、任务、执行状态、错误、候选项、通知或文件；B 的游标从 B 的实际快照／事件建立，A 的响应不写入 B 的缓存或草稿

#### Scenario: Shared and private settings remain clear
- **WHEN** A、B 在同一浏览器源下打开，用户保存 A 的 Main 或 TaskLead 思考配置、角色指令、Skill 选择、消息已读状态或布局，或修改用户级模型库
- **THEN** 前一组操作仅影响 A；用户级模型、全局 Skills 与 Global 记忆仍使用既有共享范围与生效规则，语言和提醒偏好仍属于该浏览器访问范围

### Requirement: Referenced prototype readers fill the available reading area

待确认与历史提案详情、Task Details 的原型阅读区 SHALL 采用「并排查阅，按需放大」：普通宽屏保留来源左栏，来源可见时不重复显示返回左箭头、原型标题或版本行，窄屏逐层阅读。渲染效果和只读源码使用纯图标切换，刷新为次操作，「更多」提供完整引用路径、可用更新时间和 ZIP 导出，名称及版本可查。正常画布及源码 SHALL 填满扣除必要头部、状态及操作区后的剩余空间，不限制在固定 220px；内容独立滚动，除用户主动调节显示比例外不缩放，不修改原型。保留既有预览校验、失败反馈与确认边界。

#### Scenario: Try a prototype in the available desktop reading area
- **WHEN** 用户在空间充足的待确认提案、历史提案或任务详情中打开可用原型
- **THEN** 普通阅读时文件或资料左栏仍可用，右侧实际交互画布占据剩余空间，标题不重复，版本、可用更新时间和完整路径可查，预览/源码模式与刷新、导出均可辨认和操作
- **AND** 历史提案始终保留顶部轻量历史标识，可查只读说明且无操作底栏；当前提案在普通阅读及还原后继续显示创建说明入口、返回聊天和唯一创建主操作；原型内试用不会提交确认

#### Scenario: Switch modes or open a proposal prototype separately
- **WHEN** 用户激活待确认或历史提案的原型行，切换渲染效果和只读源码，再放大或还原
- **THEN** 选原型行只在原处试用；提案顶栏两个模式图标没有常驻外框，以短下划线和可访问的选中状态表示当前模式，不与键盘焦点混淆
- **AND** 原型工具按预览、源码、比例、刷新、更多、另开、放大或还原排列；空间不足时次要操作可收进更多，↗ 始终在更多与放大或还原之间，可直接激活，不要求展开菜单
- **AND** 预览中 ↗ 的提示为「在新窗口打开 / Open in new window」，源码中为「在新窗口运行原型 / Run prototype in new window」，仅激活 ↗ 才另开

#### Scenario: Reflow and inspect actual source without losing the reader
- **WHEN** 用户调整窗口或并排 Chat 的可用宽度，或在窄屏使用渲染/只读源码切换、选择源文件
- **THEN** 布局仍按实际空间逐层或并排阅读，画布随阅读区尺寸改变，源码可以独立横纵滚动，长标题/路径及工具栏不撑宽页面、不遮挡核心操作
- **AND** 尺寸变化不切换引用；放大与还原保持模式和所选源文件，退出遵循临时目录、大屏、原型阅读区、父详情逐层返回与焦点恢复规则

#### Scenario: Preserve visible feedback and the referenced version
- **WHEN** 原型加载中、文件不可用、提案版本不匹配、渲染失败或导出失败
- **THEN** 就近显示对应既有反馈及适用的手动刷新/恢复入口，不能读或导出的引用仍不可操作；不把错误状态显示为可用原型
- **AND** 真实只读源码、ZIP 导出、刷新所引用目录及隔离规则保持不变；没有原型时不挂载额外画布或发起原型读取

### Requirement: Chat session picker copies the session ID from each row

Chat 会话列表的 Main 和 Task 每行 SHALL 提供独立的纯图标复制按钮，支持鼠标、触屏和键盘，提供本地化可访问名称和可见键盘焦点。普通会话行（含当前行）的操作 SHALL 默认隐藏且不占位。悬停或键盘聚焦时，Main 在时间位置只显示 `⋯`，激活后才显示竖排四行工具条；Task 仍直接显示横排复制和改名。触屏点时间直接显示该行适用操作。列表同时最多展开一行，MUST NOT 因设备支持触屏或会话处于选中状态而常显。点标题仍直接进入会话。复制 SHALL 仅写入该行完整 `S-…`，不切换会话、不关闭列表，不改变分类、搜索、滚动位置或草稿。列表上方 MUST NOT 显示复制相关提示；成功 SHALL 仅在对应复制按钮短暂显示勾并非视觉播报；失败 SHALL 在列表下方提供本地化提示，并允许用同一按钮重试。

#### Scenario: Reveal only the hovered or keyboard-focused action
- **GIVEN** 桌面普通浏览，当前行和其他行均未悬停或键盘聚焦
- **WHEN** 用户悬停当前或其他会话行，或用键盘聚焦该行及其操作
- **THEN** 仅目标行用纯图标替换时间；Main 只露出 `⋯`，Task 直接露出复制与铅笔，焦点可见，行内移动不收起
- **AND** 未激活工具条时，悬停和键盘焦点都离开后时间恢复，按钮不占标题宽度，选中本身不保持操作可见

#### Scenario: Keep the action directly available on touch
- **WHEN** 在触屏设备点按一条 Main 或 Task 会话的行尾时间
- **THEN** Main 一次点按直接打开该行竖排工具条，不必再点 `⋯`；Task 直接出现行内两项。点时间本身不触发任何图标动作或切换会话
- **AND** 点另一行时间只展开新行；点空白或触屏滚动恢复时间并收起图标；点标题直接进入聊天

#### Scenario: Switch between mouse, touch and keyboard
- **WHEN** 在带触屏的电脑打开列表，并交替使用鼠标、触摸和键盘操作不同行
- **THEN** 初始没有任何行显示操作，后续始终至多一行显示，触摸后的模拟悬停不会留下旧行操作；焦点保持可见，不会误切换或误删

#### Scenario: Copy the exact ID of a Main or Task conversation
- **WHEN** 用户对当前或未选中的 Main 工具条或 Task 行使用复制按钮，且剪贴板写入成功
- **THEN** 剪贴板内容恰为该行完整的会话 ID，不含任务 ID、名称或链接
- **AND** 对应复制按钮短暂显示勾并播报成功，原对话、草稿、分类、搜索和滚动位置不变，列表保持打开

#### Scenario: Retry when clipboard writing fails
- **WHEN** 用户激活复制按钮，但剪贴板不可用或写入被拒绝
- **THEN** 列表下方提示复制失败并可重试，不显示成功勾，也不切换会话或关闭列表
- **AND** 用户可用同一按钮再次尝试复制

#### Scenario: Keep the compact row usable
- **WHEN** 用户在独立 Chat、320px 并排 Chat 或窄屏浏览含长标题的普通列表或搜索结果，悬停、展开或收起 Main 行的操作
- **THEN** 标题可用宽度、行高、侧栏宽度和相邻行位置不变；当前勾和回复标记不挤动入口，标题仍单行省略且全名和时间可查
- **AND** Task 行仍直接横排两个等大图标；列表上方不显示复制提示，无横向溢出，行的打开区域沿用既有行为，隐藏按钮不拦截选择

#### Scenario: Open a vertical toolbar at the Main timestamp
- **WHEN** 用户点击 Main 行尾 `⋯` 或用 Enter、空格激活该入口
- **THEN** 该行旁浮出一列四行，自上而下为复制会话 ID、重命名、自动命名、删除，删除前用细线分隔。每项仅显示一个图标，入口及操作有独立热区、简中与英文可访问名称、悬停及键盘焦点提示和可见焦点，入口表达展开状态
- **AND** 优先沿时间列向下展开，列表首尾、窄栏或视口高度不足时向上或侧边避让，四项均可操作，提示不挡其他按钮；从入口移到浮层不丢失目标行或触发经过行的操作

#### Scenario: Leave the Main toolbar without leaving the list
- **WHEN** 用户以键盘打开工具条，在四项之间按上下键，随后按 Esc
- **THEN** 键盘进入首项并能按垂直顺序移动，Esc 仅收起工具条并回焦原行 `⋯`，不执行操作或关闭列表；Tab 和 Shift+Tab 可继续浏览，不落到已隐藏的按钮
- **AND** 再点同一入口、点空白或滚动列表可收起；开合不切换聊天，不改变查询、分类、已有滚动位置、草稿、引用、待发附件或在途回复，用户主动移焦或滚动不被撤销

### Requirement: Service logs and task records have independent settings entries
服务日志与任务执行记录 SHALL 分别在全局设置和项目设置独立提供，不再有「诊断」中间分类。两页 SHALL 可用指针和键盘到达，分别保留下载和状态反馈，桌面及 360px 窄屏可阅读和滚动并访问主操作。下载响应与浏览器 SHALL 使用一致的建议文件名，在原有名称前缀之后、扩展名之前以连字符追加 UTC 时间，格式为 `YYYYMMDDTHHmmssZ`，精确到秒。

#### Scenario: Switch scopes between task records and service logs
- **WHEN** 用户在任务执行记录搜索并调整勾选，随后通过键盘或指针切换到全局服务日志，再返回项目任务执行记录
- **THEN** 任务搜索与勾选保持；日志仅在进入其分类或手动刷新时读取
- **AND** 日志下载仍为独立完整 `.log`，不受任务选择影响；关闭设置沿用既有焦点恢复

#### Scenario: Distinguish diagnostic downloads by export time
- **WHEN** 服务端在 `2026-08-09 14:23:05 UTC` 开始导出任务执行记录或服务日志
- **THEN** 下载响应的建议文件名分别为 `pidone-tasks-20260809T142305Z.zip` 或 `pidone-20260809T142305Z.log`，浏览器使用对应名称
- **AND** 不同秒发起的同类导出会得到不同的建议文件名；同秒同类导出不附加编号，重名由浏览器处理

### Requirement: Chat 普通用户消息气泡随内容收窄

Main 和 Task Chat 的普通用户消息气泡 SHALL 在当前消息列内靠右并按内容收窄，正文左对齐，宽度不超过 72ch 和气泡可用内宽。段落和列表项 SHALL 紧凑排列，保留手动换行及 Markdown 语义，不得因块间分隔额外显示空行。排版 MUST NOT 改写消息原文或改变助手消息、卡片及输入框的布局规则。

#### Scenario: 宽屏查看长短消息
- **WHEN** 用户在宽屏独立 Chat 依次查看短句和多段长文
- **THEN** 两个气泡右缘均与输入框右缘对齐，短句气泡比长文气泡窄，作者和时间完整可读
- **AND** 长文达到正文宽度上限时，灰底只在正文两侧保留正常内边距，不再延伸填满阅读列

#### Scenario: 区分用户换行和排版空白
- **WHEN** 用户消息含段内手动换行、相邻段落、带加粗的有序或无序列表
- **THEN** 手动分行与加粗仍可见，列表序号或项目符号清晰，相邻段落、列表前及列表项之间没有额外整行空白

#### Scenario: 窄屏和并排阅读宽内容
- **WHEN** 用户在 360px 独立 Chat 或并排 Chat 查看含连续长文本、宽代码块和宽表格的用户消息
- **THEN** 气泡不越出消息列，长文本换行，代码保留缩进，表格保留表头和单元格，仅超宽的代码块和表格在各自区域横向滚动
- **AND** Chat 与页面均无横向溢出，消息可纵向滚读，输入框仍可操作

### Requirement: Rename a conversation inline in the session picker

新旧 Main 会话 SHALL 在竖排工具条第二项提供独立铅笔按钮，Task 仍在行内复制旁提供该按钮。操作 SHALL 有中英文提示、可访问名称及可见焦点。编辑时收起工具条，头像保持原位，预填完整标题的输入框原位接替标题、时间与操作区域，保存与取消并入输入末端；正常切换不移动相邻行。Enter／✓ 保存，Escape／× 取消；组字期间不得误提交。改名 MUST NOT 选择行、关闭列表、清空查询、丢失草稿和待发附件或干扰回复。顶栏不提供改名入口。

手动改名与 Main 自动命名候选 SHALL 使用同一轻量编辑框，文字起点与浏览态标题对齐，进入编辑按原规则获得焦点时以浅灰蓝选中完整名称，选中文字清晰可读。✓ 和 × SHALL 为透明底纯图标，悬停才轻微着色，不出现常驻深色保存块。正常进出编辑 SHALL 保持行高和浏览位置，外点或失焦 MUST NOT 自动保存。

#### Scenario: Rename a historical Task while talking to Main
- **WHEN** Main 正在回复，用户按任务 ID 找到一条历史 Task 会话，点铅笔改名并保存
- **THEN** 列表保持打开，查询、分类、当前 Main 和回复均不变，原行显示新名，仍可直接复制相同的会话 ID
- **AND** 打开该 Task 后顶栏显示新名和原任务短 ID，看板标题不变

#### Scenario: Cancel an edit by keyboard
- **WHEN** 用户从键盘进入编辑并修改文字，随后按 Escape
- **THEN** 只取消本次编辑，不保存、不退出列表，焦点返回 Main 的 `⋯` 或 Task 的铅笔；该行已不在筛选结果时回到搜索。无内部操作层时 Escape 仍可按原规则关闭列表

#### Scenario: Correct invalid input or handle a failed save
- **WHEN** 名称去除首尾空白后为空、超过 100 字符或保存请求失败
- **THEN** 不将无效或未保存的名称显示为已保存，提示原因并保留编辑内容供修正或取消

#### Scenario: Operate on a long name in narrow Chat
- **WHEN** 使用 320px 宽并排 Chat 或 360px 窄屏查看长会话名并进入或退出正常编辑
- **THEN** 浏览时名称单行省略、完整名称可查，时间与操作可用；编辑时输入、保存和取消互不遮挡，头像位置及相邻行几何不变，页面无横向溢出

#### Scenario: 从铅笔直接改写整名或局部修改
- **WHEN** 用户激活 Main 或 Task 的铅笔，原名在列表中可能被省略
- **THEN** 输入框立即聚焦并选中完整原名，直接输入替换整名；用户也可重新定位光标局部修改，继续输入不再自动全选
- **AND** 指针编辑只有轻细贴边提示，Tab 在输入框、✓ 和 × 之间移动时仅当前目标有清晰焦点；强制颜色下选区和焦点仍可辨，减少动态效果时无过渡

#### Scenario: 在原行预览或放弃候选
- **WHEN** Main 自动命名产生有效候选且焦点仍在原操作处
- **THEN** 候选在同一行淡选整名，保留候选说明；只有确认保存才写入，取消保留已保存名称并按原规则回焦
- **AND** 用户已移焦、另行编辑或离开列表时，迟到结果不抢焦点、不覆盖输入

#### Scenario: 结束编辑不打断用户操作
- **WHEN** 用户修改名称后点到外部、取消编辑或等待保存结果
- **THEN** 外点与取消均不提交，保存中不重复写入；成功后显示已保存名称，按原查询筛选，不因改名重排最近活动
- **AND** 未主动移焦时按原规则回到对应入口，原行不可见时回到搜索；关闭列表或已主动移焦时不抢回焦点，草稿、引用、待发附件与在途回复保持不变

### Requirement: Reflect committed session names without disrupting edits

手动或自动名称保存后，列表、当前会话顶栏和名称搜索 SHALL 使用已保存名称，刷新后保持一致。仅名称变化 MUST NOT 改变最近活动排序。自动结果到达时 SHALL 保留正在编辑的内容与焦点，即便新名称已不匹配当前查询；编辑结束后按现有查询显示结果。

#### Scenario: A saved name no longer matches the filter
- **WHEN** 用户按旧名搜索当前会话并保存一个不匹配的名称
- **THEN** 保留查询并按新名重新筛选，顶栏使用新名，按新名能重新找到原会话

#### Scenario: An automatic title arrives during editing
- **WHEN** 用户正编辑临时标题，自动标题到达
- **THEN** 编辑行和输入不丢失；取消后采用最新已保存名称，保存则采用手动名称

### Requirement: Compare Worker objectives and health without reading logs

用户从团队成员行进入的单次执行详情 SHALL 按需展示该执行的功能名、公开分工与交付目标、当前活动、最近活动、执行时长、当前上下文占用与窗口、百分比、压力、成功压缩次数及生命周期缓存命中率，不要求用户翻查日志。压力按未舍入比例分为小于 60%、60% 至不足 85%、85% 及以上三档，不单靠颜色表达。未知数值用 —，不得以累计消耗替代上下文。未开工分工及原因与成员分开。看板、头像提示、团队、运行详情、监视器、日志、已有分工关系及报告中可确认的成员引用 SHALL 与该执行同名，不重写历史正文。

#### Scenario: Check pressure before and after compaction
- **WHEN** 同一执行依次观测到 59%、60%、85%，随后成功压缩但尚未回传新快照
- **THEN** 执行详情依次呈现三档，压缩后计数增加且未知占用不保留旧压力；不影响其他同名成员
- **AND** 可靠记录的零次压缩、0% 缓存命中率与未记录数据明确区分；部分上下文字段缺失时不抹去已知的窗口容量

#### Scenario: Read long text and old executions
- **WHEN** 用户在 520px 抽屉、360px 窄屏或并排布局查看团队及执行详情
- **THEN** 简中和英文、浅色和深色均可辨认，完整长文可用键盘查看；历史缺字段、加载中、无记录、读取失败和断线分别表达，不伪造活动或数值
- **AND** 未开工分工及其原因仍单列，不作为成员执行或虚构的详情入口

#### Scenario: Open one execution without filtering
- **WHEN** 用户点击、点按或用 Enter、空格激活 TaskLead 或 Worker 成员行主体，包括已筛选另一条同名执行的情况
- **THEN** 在原「运行详情 → 执行与交付」按执行 ID 定位该次执行，按记录完整可读公开分工及约束、模型、指标明细、公开日志、工具、重试、错误及真实结果，不改变团队日志筛选
- **AND** 关闭或按 Escape 只退出弹窗，焦点返回原行，成员位置、日志筛选和阅读位置保留；随后从任务顶部进入仍默认打开「Token 用量」

### Requirement: Manage which discovered global Skills are loaded

「全局设置 → Skills → 管理全局加载」 SHALL 可打开与首次引导共用的全局候选选择界面，不要求项目或模型。界面 SHALL 显示已加载状态，支持重扫、按名称或路径搜索、按来源筛选、展开路径、逐项及当前筛选结果批量勾选；切换筛选不丢弃草稿。设置中的候选描述 SHALL 默认单行，展开可看完整描述与路径；匹配数、全部已选数、待加载和待取消加载数量须可区分。保存前 SHALL 清楚提示取消加载会影响所有引用它的项目、不会删除源文件或移除原角色分配。保存之后 SHALL 按服务端现状更新并反馈，取消或 Escape 不写，返回 Skills；失败保留待核对的选择，不误报成功或自动重发。返回清单 SHALL 恢复搜索、筛选、滚动位置和管理入口焦点。该界面 MUST NOT 显示项目私有选择、设置全局角色默认值或提供外部文件写操作。

#### Scenario: Adjust the same selection from Settings
- **WHEN** 用户在首页或项目内打开管理全局加载，在筛选后取消某项并选另一项
- **THEN** 原加载选择在保存前不变；保存后全局库按实际成功结果更新，其他项目只失去对取消加载项的新使用能力，旧分配仍可查看、解除或恢复
- **AND** 从另一入口或重启后重新打开可看到同样的已加载状态；未加载候选仍可搜索和重新勾选

#### Scenario: Inspect a candidate and change selections across filters
- **WHEN** 用户展开候选，收起后全选当前筛选结果，再切换来源取消一个已加载项
- **THEN** 展开可读完整描述及路径而不改变勾选；全选仅修改当时匹配且可批选的候选，其余选择保留
- **AND** 匹配数随当前结果变化，已选数包含筛选隐藏的草稿项，待增减数分别反映完整草稿相比已保存选择的差异

#### Scenario: Return to the filtered Skills list
- **WHEN** 在筛选并滚动过的清单打开管理页，更改候选选择后取消、返回、按 Escape（无打开的下拉）或成功保存
- **THEN** 原清单恢复搜索、筛选、可用滚动位置并聚焦管理入口；仅成功保存应用变更，取消、返回和 Escape 均不提交

### Requirement: Browse sources and assign roles directly from Skills

Skills 页 SHALL 以单一清单展示 PiDone 自管及已加载的全局外部项，默认占满内容区，不保留空白预览区。清单 SHALL 支持搜索、来源筛选、适用时的范围筛选和手动刷新；标出 PiDone、Claude、Codex、Shared (.agents)、Universal 等实际来源和全局／项目范围，完整路径按需可查。首页仅显示全局库与全局维护；项目入口 SHALL 另外展示本项目发现项和保留的不可用分配，指明当前项目，提供 Main、TaskLead、Worker 直接勾选，窄屏用每条下方的具名选项。外部内容只读。

#### Scenario: Review a discovered item without a project
- **WHEN** 在没有项目或模型配置时加载了一条同时来自 Claude 和 Shared 的外部 Skill，之后在首页进入 Skills、筛选 Claude 并查看它
- **THEN** 该条目只出现一次，两种来源和全局范围可辨，可按需查看主说明及支持文件，未出现项目数据、角色选择或外部写操作
- **AND** 切到 Shared 筛选也能找到该条目，浏览不改变任何项目配置

#### Scenario: Compare assignments and inspect a source
- **WHEN** 用户在项目内直接勾选某行的 Worker，再点击名称核对目录、说明和文件
- **THEN** 勾选不打开文件视图，查看与编辑不改变分配；返回列表保留筛选、位置及合理焦点，Agent 页读取相同已保存结果
- **AND** 360px 和 390px 下角色名与选项一一对应，键盘可达，页面不横溢

#### Scenario: Confirm a change even if filtering hides the previous source
- **WHEN** 在 Skills 或 Agent 入口为已选同名项的角色勾选另一份，即使原项被筛选隐藏
- **THEN** 明确列出项目、角色、新旧来源及路径，确认后才切换；取消或 Escape 不改选择，失败或冲突明确反馈，不展示虚假成功

#### Scenario: Refresh while a source is missing
- **WHEN** 刷新后已分配的外部目录不可用，或用户已取消全局加载该项
- **THEN** 项目内标明不可用，不显示旧内容冒充当前文件，可取消旧引用但不可新增分配，其他条目仍能查看和配置
- **AND** 源目录恢复且符合当前加载选择后可刷新确认，仍存在的分配恢复有效

### Requirement: Review puts the selected result beside the original TaskLead

共享任务详情的「验收」页 SHALL 按真实交付版本显示状态、策略、提交时间、成果与用法、已知限制及未验证项，证据为主。原 TaskLead 对话 SHALL 默认收起，由用户在详情顶部手动开关；空间足够时左侧证据与右侧对话约 6:4 并排、独立滚动，抽屉最大 1120 CSS px 且不超过视口；空间不足单栏往返。版本、返回入口和适用的决策操作保持可达。验收正文 MUST NOT 混入 Git 差异、提交历史、分支操作、增删行数、内部调度、无关日志或用量统计。

#### Scenario: Enter Review without automatic expansion
- **WHEN** 用户首次切至验收或从待审卡、审核提醒直达对应版本，包括已有原会话的待审核任务
- **THEN** 保持默认宽度，先显示证据或真实空态，不因会话存在、版本加载或待审状态自动展开；没有内容或操作的工具栏和底栏不留占位及分隔线
- **AND** 打开对话只使用该任务的原会话；缺少原会话时如实提示，不创建替代会话，不向其他会话发送

#### Scenario: Ask while inspecting a result
- **WHEN** 用户从待审卡进入验收页，阅读长文后用顶部对话图标打开原 TaskLead 对话提问、请求运行或补证
- **THEN** 不离开任务详情，同一会话接收一次请求；返回保留草稿、当前版本、阅读位置和焦点；新证据原位更新数量并可定位，不切换版本
- **AND** 桌面、停靠 Chat、360px 和 390px 窄屏的简中及英文均能切换、返回和关闭，键盘可达，无页面横向溢出
- **AND** 收起后恢复默认宽度和证据阅读位置，对话开关和提问均不代替验收决定，不扩大当前版本权限

#### Scenario: Inspect the material itself
- **WHEN** 用户打开包含不同类型证据的待审或已完成版本
- **THEN** 可查看标题和证明说明，放大真实截图，播放可安全播放的录屏，预览、打开或下载文件，阅读渲染文档，展开命令与测试详情，按前后标识对照材料，打开可用入口
- **AND** 无法安全内嵌的内容只提供安全读取方式；缺失、不可用、失败及尚未提交分别如实提示，不用演示内容替代

#### Scenario: Run the selected candidate
- **WHEN** 用户点击「运行此版本」或向原 TaskLead 请求运行
- **THEN** 显示受理及实际结果，只提供对应版本已核实入口或非应用打开与执行方式；停止或失败后不继续显示可用链接，可按需重试

#### Scenario: View old and automatic deliveries
- **WHEN** 用户查看自动交付、已完成或已退改版本，或从旧提醒进入历史
- **THEN** 可查对应摘要、证据、反馈与决定，清楚区分历史和当前版本，可回到当前版；历史无可执行的审核、退改或运行候选动作
- **AND** 缺少记录的旧任务仅展示可核实材料和缺失说明，不把旧版标记为用户已批准

### Requirement: Only current eligible versions expose review decisions

工作台 SHALL 在当前可决定的验收页稳定提供主操作「验收通过并合并」及次操作「要求修改」，始终标明动作针对的版本。不以通用确认、对话或已读替代决定。状态不明时不得执行决定。界面 SHALL 按真实状态展示待审、修改、合并、同步、合并后验证以及失败或完成，不能乐观宣告交付。

#### Scenario: Request changes and revisit the superseded version
- **WHEN** 用户提交非空意见或在原会话明确要求修改
- **THEN** 原卡回到进行中，意见和旧版证据可回看；新版本送审后显示新的可决定版本，不自动切换用户正在阅读的旧版去执行动作
- **AND** 空反馈不提交，提交失败保留输入，取消不改变决定

#### Scenario: Activity or a stale page blocks approval
- **WHEN** 检查或决定正在进行、连接丢失、审批不可用、版本已变或必需证据失效
- **THEN** 防止重复操作，显示具体原因及适用的重新读取、复验或重新准备途径；旧响应不能覆盖较新状态，不自动重发批准请求

#### Scenario: Show the actual outcome after approval
- **WHEN** 审批已受理，随后合并失败、同步受阻或合并后验证失败
- **THEN** 显示未合并或已合并但未完成的真实原因和后续处理方式，不进入已完成、不发布成功卡；只有最终成功才可查看正式交付

#### Scenario: A failed recheck permits feedback but not approval
- **WHEN** 同版补证过程中的最新必需检查失败，本次调用已结束，候选没有变更
- **THEN** 仍在待审核，显示实际失败和复测途径，允许要求修改而不允许批准；同版复测通过后按当前真实条件重判

### Requirement: A Main review reminder opens its submitted version

每次正式送审 SHALL 在发起 Main 展示独立的需关注卡片，含任务名、交付摘要、关键证据及「查看审核详情」入口。原卡、消息面板和系统通知的审核入口 MUST 直达同一项目、任务和交付版本的验收页，不能直接代替用户决定。

#### Scenario: Open one of multiple pending reviews
- **WHEN** 同一 Main 有两个审核提醒及一条待回答问题，用户从任一审核入口打开其中一项
- **THEN** 直接进入该版验收页，不误跳其他会话，关闭后保留来源上下文和草稿；处理该项仅移除其待办，另一审核与问题仍可用
- **AND** 已过期但存在的旧版只读；查询失败说明原因，不替换为最新可批准版本

### Requirement: Global settings show PiDone product and version information
「关于 / About」SHALL 在同一只读面板展示 PiDone 现有图标与名称、一句产品简介、当前运行的 PiDone 构建或发行包版本，以及「使用指南」和「GitHub 仓库」两条官方文字链接。面板 SHALL 使用当前界面语言，不依赖模型配置或项目运行；查看时 MUST NOT 自动访问外部网站或查询更新。

#### Scenario: Identify the installed version before setting up a project
- **WHEN** 用户在尚无项目或模型配置的首页打开「全局设置 → 关于」
- **THEN** 可看到完整产品信息，版本与正在提供该工作台的构建或发行包相符，不显示项目版本或远端最新版本
- **AND** 不需要启动项目或访问外网；项目内进入该分类时看到同一份信息

#### Scenario: Follow an official link without leaving the workbench
- **WHEN** 用户通过键盘或指针激活「使用指南 / User guide」或「GitHub 仓库 / GitHub repository」
- **THEN** 对应的 PiDone 官方指南或仓库在新标签页打开，原工作台、设置窗口及已有草稿保留

### Requirement: Chat session picker adapts to the available layout

宽屏独立 Chat SHALL 在主导航旁默认展开可收起的会话栏，列表和聊天共存、独立滚动，选中后列表不关闭。Split 与窄屏独立 Chat SHALL 通过同一入口在 Chat 内临时显示列表并保留当前会话顶栏，选中后回到聊天；返回或 Escape 不换会话。关闭列表及紧凑模式选中后 SHALL 回焦会话选择入口，新建 Main 仍回焦输入区。Split 不新增列，不改变调宽、右侧工作区或窄屏回退；交付验收页的绑定聊天 MUST NOT 获得会话切换入口。

#### Scenario: Switch several times in standalone Chat
- **WHEN** 用户在宽屏打开独立 Chat 并连续选择不同会话
- **THEN** 左侧列表与当前聊天同时可见，选中标记、顶栏、正文和输入随会话更新；列表不收起，键盘可以留在列表继续选择
- **AND** 用户可以主动收起并通过同一入口重开

#### Scenario: Choose or return within split Chat
- **WHEN** 用户在 320px 左侧并排栏打开列表，选择另一会话或按返回或 Escape
- **THEN** 列表只占左侧 Chat 正文和输入空间，顶栏仍可见；选中才换会话，随后或主动返回时收起列表并回焦入口
- **AND** 并排宽度、右侧视图、筛选和滚动不变；窗口不足时仍按既有 Split 规则回退

#### Scenario: Return to chat on a narrow screen
- **WHEN** 用户在窄屏独立 Chat 通过标题打开列表并选中会话
- **THEN** 不并排挤压阅读区，选中即返回该会话正文，入口和输入仍可访问

### Requirement: Review a compact execution team before creating a task

只有当前有效的新任务提案详情 SHALL 在「查看提案」的原紧凑执行方案区域提供团队调整。新提案从自己的默认配置开始，不沿用上一提案。收起时显示方案、两角色实际模型及各自能力摘要。展开后为已有任务所共用的「同表对照 · 按能力配置执行团队」v1。各角色只可在本次展示的项目 MCP 范围内减选、恢复或清空；人工验收与只读工件不变，原「创建并执行」一次确认最终两角色选择。

#### Scenario: Configure only one role and recover the draft
- **WHEN** 用户预选方案，搜索「浏览器」后只为 Worker 调整测试 Skill 与截图工具，或切换同名模型连接
- **THEN** 两角色列与连接可辨，TaskLead 不变，摘要及时反映实际选择；搜索、逐层返回和重开不丢草稿；方案切换及撤销只影响模型与 Skills
- **AND** MCP 未授权项不可新增，空清单可确认；提交时冲突在有效提案内可见、可核对及修正，不预先执行或消费提案

#### Scenario: Keep the original proposal readable
- **WHEN** 用户在独立或并排 Chat 从目录、正文或原型进入团队编辑再返回
- **THEN** 回到原阅读内容、位置和焦点；返回聊天不创建任务，重开同一有效提案可继续草稿，另一提案独立从默认开始
- **AND** 历史、已替换提案及目标变更不提供团队改权或方案操作

#### Scenario: Use a compact desktop or narrow view
- **WHEN** 用户在简中或英文、桌面或窄屏用键盘或指针选方案、编辑团队或管理个人方案
- **THEN** 保留紧凑阅读区和创建操作；旁路操作不提交任务，调整不增加审批步骤

### Requirement: Manage reusable presets without surrendering the current selection

方案菜单 SHALL 提供同窗管理入口和另存路径，支持新建、编辑、明确删除及应用，说明跨项目影响。另存时 SHALL 可核对保存的模型、两种 Skill 模式和排除的项目专属内容。管理保存不自动替换当前团队，另存成功采用新方案为来源而保留本次实际选择。空库不内置业务示例；示例切换、模拟交接和调试控件 MUST NOT 出现在产品中。

#### Scenario: First save and edit
- **WHEN** 首次使用没有命名方案，用户从本次调整另存仅模型方案，再到管理中编辑或取消删除
- **THEN** 可从空库直接创建或另存，也可不保存直接交接；保存前能看出另一项目会沿用自己的 Skills，编辑或取消删除不改动本次实际选择

#### Scenario: Recover from an unavailable selection
- **WHEN** 方案引用已失效的连接或 Skill、合并后同角色同名，或服务端在确认时拒绝该选择
- **THEN** 显示受影响的角色、资源及具体原因，能在本提案中更换模型或移除问题项并手动重试；未解决时不能按错误配置创建
- **AND** 加载或保存失败不显示虚假成功、空库或替代配置；提交失败保留仍有效提案中的选择、人工验收状态和原有模型设置恢复入口

### Requirement: A provider list filters in the editable model ID field

首次引导、首页和项目内全局设置的模型添加与编辑表单 SHALL 保留可手填的模型 ID，在框尾提供主动获取列表的纯图标按钮。仅显式获取或重试才查询；打开表单、聚焦、手填和筛选 MUST NOT 触发查询。Popover SHALL 贴近输入框，使用当前模型 ID 文本在本地做不区分大小写的包含匹配，不另设搜索框，不将候选限制施加于手填、测试或保存。

#### Scenario: Validate only list prerequisites and show progress
- **WHEN** 用户点击获取模型列表，当前接口类型、API 地址或可用 Key 不满足查询条件
- **THEN** 就近提示需要修正的字段，不发上游请求；改到另一服务地址且无新 Key 时提示为该地址填写 Key
- **AND** 条件齐全后再次点击，即使模型 ID 为空或可选窗口未填完，也立即展开浮层并提示正在获取，输入框仍可编辑

#### Scenario: Filter current results and choose a complete ID
- **WHEN** 打开列表前或加载中已输入 `MINI`，响应包含 `gpt-5-mini` 和 `gpt-5`
- **THEN** 列表按最新输入只显示 `gpt-5-mini`，清空输入显示全部已获取候选，均不再次请求
- **AND** 点击候选或用上下方向键定位并按 Enter，原框填入完整原始 ID，列表收起并回焦输入框，仍可继续编辑；不自动测试、保存或修改其他设置

#### Scenario: Dismiss without committing a suggestion
- **WHEN** 用户在浮层打开时把原框改为 `mini`，未选中候选即按 Esc 或点表单中浮层以外的区域
- **THEN** 收起浮层，输入仍为 `mini`，不回滚或补全；第一次 Esc 不关闭所属弹窗，后续 Esc 沿用原规则
- **AND** 输入法组合中的 Enter 不选择候选，浮层内的选择键不误提交表单；仅查询不清除原测试结果，ID 改变则与手填一样清除旧结果

#### Scenario: Use the selector across languages and viewport sizes
- **WHEN** 用户在简中或英文的桌面和窄屏表单操作列表
- **THEN** 新增的获取和重试操作使用纯图标，有本地化可访问名称、悬停和键盘焦点提示、可见焦点和可点热区；展开、当前候选和加载或失败状态可感知
- **AND** 空间不足时列表避开裁切，长 ID 可在列表中完整阅读，多条候选可滚动，不撑宽页面或改变原分配下拉

### Requirement: List feedback preserves manual entry and ignores stale results

列表 SHALL 在当前表单内分别呈现筛选无匹配、上游空列表、认证或权限失败、接口不可用、网络失败与超时。用户 SHALL 可修正输入、主动重试或改为手填，不依赖列表成功。关闭浮层、离开模型面板或改变请求所依赖的连接条件后，旧查询 MUST NOT 重开浮层、覆盖草稿或污染下一次结果。

#### Scenario: Recover from empty or unavailable suggestions
- **WHEN** 筛选没有命中、服务返回空列表或请求失败
- **THEN** 无匹配可通过改词或清空恢复，空列表和失败给出相应原因、手填路径及手动重试入口，均保留当前文字
- **AND** 用户可以手填目录中不存在的 ID，继续按原规则单独测试或保存，不把获取结果当成测试结论

#### Scenario: Close or change the connection while loading
- **WHEN** 用户在加载中收起列表、修改接口类型、地址或 Key、切换设置分类、范围或引导面板，或退出当前编辑
- **THEN** 原列表和相关请求失效，迟到成功或失败均不再显示；重新打开只接受当前查询结果
- **AND** 仅切换面板按原规则保留表单草稿、临时 Key 和测试状态，关闭所属弹窗仍丢弃草稿

### Requirement: Preview an on-demand Main session name before saving

当前项目中首条普通用户消息有可用正文的 Main 会话行 SHALL 在竖排工具条第三项提供「自动命名」纯图标；没有可用正文时说明不可用，Task 不提供该操作。一次操作请求一个候选，在对应行的操作处反馈生成中并防止重复请求。有效候选 SHALL 收起该行工具条并填入同一行内编辑框供修改；只在用户确认后保存。取消或生成失败 MUST NOT 改名；失败 SHALL 就地提示并可手动重试。迟到结果 MUST NOT 抢占其他行、已有编辑或已离开的列表。

#### Scenario: Try a new name for a manually named Main conversation
- **WHEN** 用户在历史 Main 的工具条点「自动命名」，收到候选，编辑后点 ✓ 或按 Enter
- **THEN** 确认前原名保持已保存，确认后列表、顶栏和搜索使用最终输入，刷新仍保留，当前会话、查询和排序不变
- **AND** 用 × 或 Escape 取消候选则保留已保存名称并回到原行 `⋯`（已不在结果时回到搜索）

#### Scenario: Preserve context when generation is unavailable or arrives late
- **WHEN** 生成失败，或结果在用户进入另一行的编辑、切换列表上下文或关闭列表之后返回
- **THEN** 不改任何已保存名称、不替换现有输入、不切换会话或抢焦点；仍在原行上下文的生成失败显示反馈并允许再次操作

### Requirement: Inspect and separately copy real task identifiers

新旧任务详情标题下的标识区 SHALL 只列出任务实际保存的完整 Task ID 和对应纯图标复制操作，MUST NOT 提供独立的 Change Name 标签、值、复制入口或占位。看板卡片保留一键复制完整 Task ID 的纯图标操作。每次复制 SHALL 仅写入所选任务的原始 Task ID，按实际结果向用户反馈成功或失败；操作支持中英文可访问名称、悬停和键盘焦点提示、可见焦点与触屏热区。复制 MUST NOT 触发卡片打开、页签切换、会话切换或其他导航。

#### Scenario: Copy from a card and a detail header
- **WHEN** 用户从卡片复制 ID，再打开详情，以键盘或触屏复制 Task ID
- **THEN** 卡片和详情复制读回的均为 `T-fix-chat-sidebar-focus-ce581404`，无标签、空白或路径，成功提示对应刚操作的入口
- **AND** 详情在桌面和 360px 窄屏均可读到完整 ID，长值可换行；标识区只有 Task ID 一项，原有标题操作、页签、资料及 Change 阅读仍可达

#### Scenario: Compare an older pair of unrelated values
- **WHEN** 用户通过历史链接查看旧任务 `T-b0590b18eeed`，其实际变更名是 `task-15a54db68325`
- **THEN** 标识区仅显示并可复制 `T-b0590b18eeed`，旧卡片复制结果也仍是完整 Task ID
- **AND** 不改写或推算原变更名，用户仍可从「资料 → OpenSpec Change」阅读该任务的原变更

#### Scenario: Clipboard access fails
- **WHEN** 剪贴板不可用或写入被拒绝
- **THEN** 用户得到对应操作的可感知失败提示，不误报成功，原值仍可查看，焦点和当前上下文不被切走

### Requirement: 顶栏 PiDone 品牌链接返回项目首页

项目工作台和共用顶栏的项目状态页 SHALL 将左上角 Logo 及 PiDone 字标作为同一个可访问链接，默认在当前标签页导航至项目首页 `/`。该链接 SHALL 独立于斜杠和项目切换入口，保留浏览器历史、原生另开方式及既有离页保护。导航 MUST NOT 发送消息或停止后台任务。

#### Scenario: 从工作台或状态页返回并后退
- **WHEN** 用户在项目工作台或项目状态页点击 Logo、点按字标或聚焦品牌后按 Enter，且没有阻止离页的操作
- **THEN** 当前标签页直达 `/` 的独立项目控制面板，不携带原项目参数，不打开项目弹窗、切到任务看板或自动启动项目
- **AND** 浏览器后退可返回原项目地址；项目可用时，文字草稿按原项目和会话恢复，已停止的项目不会因返回而启动

#### Scenario: 识别链接和周边入口
- **WHEN** 用户在简中或英文界面、桌面或 360px 窄屏悬停或用 Tab 聚焦品牌
- **THEN** Logo 和字标共用一个焦点和浅灰蓝高亮，呈现「返回项目首页」或「Back to project home」提示，可访问名称包含品牌和相应动作，键盘焦点清晰可见
- **AND** 移出且失焦后恢复原状；品牌与相邻控件保持原尺寸和位置，无挤压、遮挡、横向溢出或额外常驻首页按钮

#### Scenario: 保持项目切换与首页原有语义
- **WHEN** 用户在工作台点击斜杠或操作相邻的目录和项目名
- **THEN** 斜杠无动作，目录和项目名只打开原居中项目弹窗，关闭后仍在原工作台并回焦项目入口
- **AND** 已在 `/` 时品牌仅作静态展示，不作为链接或额外停靠点，点击不会重新加载或清空首页搜索

#### Scenario: 同页返回时保护未发送内容
- **WHEN** 当前页面任一会话有未发附件，包括当前不可见的会话，用户尝试通过品牌在同一标签页回首页
- **THEN** 离开前明确提示未发附件将丢失；取消则保留原地址、视图、会话、文字草稿和附件，确认且其他既有离页保护允许后才导航
- **AND** 不自动上传、发送或持久化附件；仅有文字草稿时不触发附件提示，其他未保存内容仍受原有保护

#### Scenario: 另开首页保留原页
- **WHEN** 用户在有未发附件的工作台通过平台适用的 Ctrl/⌘ + 点击或鼠标中键另开品牌链接
- **THEN** 浏览器按原生行为另开 `/`，原页不触发离页确认、不跳转，当前视图、草稿、附件和后台任务均不受影响

### Requirement: Confirm permanent Main conversation deletion inline

普通会话列表 SHALL 仅在 Main 竖排工具条末项提供垃圾桶纯图标。激活后收起工具条，原行确认 SHALL 可识别目标及无法恢复的后果，仅 ✓ 提交一次，× 或 Escape 取消。控件 SHALL 有中英文名称、悬停和键盘提示、可见焦点及独立热区。保护或删除失败时 SHALL 说明原因，不误报成功。不提供会话回收站或撤销。

本次确认删除成功后，若列表仍打开且用户未主动移焦，列表 SHALL 按删除前的展示顺序，优先聚焦当前结果中下一条仍可见的会话标题，没有下一条时聚焦上一条；结果为空则聚焦列表本身。保留查询和列表浏览位置。恢复焦点 MUST NOT 激活标题、触发删除、自动聚焦搜索框或覆盖用户后续选择的焦点。

#### Scenario: Cancel without switching
- **WHEN** 对一条未选中的 Main 点垃圾桶，再按 × 或 Esc
- **THEN** 原行恢复，焦点回到其 `⋯` 而不重开工具条，原行已不在结果时才回到搜索；不请求删除，不切换聊天、不清空查询或退出列表

#### Scenario: Delete the selected Main
- **WHEN** 用户确认删除当前会话且服务端成功
- **THEN** 列表和搜索不再出现该行，按删除前未筛选的 Main 排序选下一条，没有下一条时选上一条；顶栏、正文、输入及刷新恢复指向同一幸存会话
- **AND** 仅移除被删会话的草稿、引用、待发附件和本地聊天状态，不转交给其他会话
- **AND** 即使接续的 Main 不匹配查询，列表焦点仍按当前结果恢复，不改变接续选择

#### Scenario: Delete another Main or encounter a restriction
- **WHEN** 正在其他 Main 或 Task 聊天时从搜索结果删除一条 Main，或目标已受保护而被拒绝
- **THEN** 保持当前聊天、草稿、附件、回复、布局及查询；成功只移除目标，拒绝则保留会话并说明具体原因，Task 行没有删除入口

#### Scenario: Continue from the next visible title
- **WHEN** 用户在普通列表或筛选结果中确认删除一条 Main，删除成功且下方还有会话，用户未移焦
- **THEN** 焦点在下一条仍可见的标题，不在其删除按钮或搜索框；直接打字不改变查询，按 Tab 进入该行 Main 的 `⋯` 或 Task 的复制按钮且键盘焦点可见

#### Scenario: Continue from the preceding title at the end
- **WHEN** 用户成功删除结果中最后一条 Main，其后没有会话且前面还有会话，用户未移焦
- **THEN** 焦点在上一条仍可见的标题，回焦本身不切换对话、不跳到列表开头；Tab 进入该行 Main 的 `⋯` 或 Task 的复制按钮

#### Scenario: Leave an empty search result navigable
- **WHEN** 用户成功删除唯一匹配的会话并且未移焦
- **THEN** 查询原样保留，焦点在空结果列表，直接打字不改变查询；按 Tab 到达空结果中的「清空搜索」

#### Scenario: Respect focus moved during deletion
- **WHEN** 用户确认删除后，在结果返回前主动把焦点移至其他控件或关闭列表
- **THEN** 删除完成时不抢回焦点、不重新打开列表；迟到的同一次删除反馈也不再移动焦点

### Requirement: 实时更新不拖累无关会话的输入和阅读

工作台 SHALL 将流式文字、回复活动、Worker 动态和草稿编辑的显示更新限制在实际受影响的内容。未改变列表、历史或任务日志事实时，MUST NOT 随每个片段、动态或按键反复处理完整会话列表、未变历史正文或无关任务日志。瞬时状态变化 MUST NOT 重写未改变的持久草稿与偏好。合并显示不能降低实时性、丢弃内容或改变顺序与归属。

#### Scenario: 在长列表展开时接收后台突发
- **WHEN** 项目有 124 个 Main 和 100 个 Task 会话，独立 Chat 展开 Main 列表，当前会话有 15 条消息，另一会话连续收到 90 个文字片段或后台任务产生多次 Worker 动态
- **THEN** 当前会话不逐次处理全列表和未变正文，未变的工作台本地记录写入为零，用户能继续输入和阅读，焦点与阅读位置不被抢走
- **AND** 切到输出会话时能看到该会话已经收到的正文和实际活动，继续接收后续内容

#### Scenario: 前台输入与正在生成的回复交错
- **WHEN** 用户连续编辑草稿，期间当前回复持续输出，随后切换会话再返回
- **THEN** 生成中即可看到正文增长，不等到结束才展示；各段在正确输入位置更新，已完成消息不重复，未改变的其他会话行和任务日志不逐键重算
- **AND** 草稿、引用和待发附件保留原归属；真实草稿改动仍可按原规则在刷新后恢复，待发附件不被持久化

#### Scenario: 显示合并遇到重连与终态
- **WHEN** 片段之间发生断线重连、快照恢复、切段，或在下一次绘制前到达完整消息、失败或停止结果
- **THEN** 已确认的内容按实际进度就地显示，旧片段不复活已结束的回复，重放不重复追加正文或触发提醒，完成、失败、停止及公开活动可区分
- **AND** 跟随最新与主动上翻保持原行为，后台完整消息仍按既有提醒规则处理，不以是否可见为前提

### Requirement: 任务详情只为实际使用者读取

工作台 MUST NOT 为当前未显示的看板卡片或仅为展示会话头像发起任务详情请求。会话身份 SHALL 仅使用当前项目中与该会话和任务匹配的真实最小身份信息，不随会话行数逐个请求。可见看板、并排看板和显式打开的任务详情 SHALL 继续按需取得实际数据。

#### Scenario: 从独立 Chat 浏览和搜索 Task 会话
- **WHEN** 从空查询缓存恢复独立 Chat，浏览 100 个 Task 会话、跨分类搜索并切到其中一个会话，未打开任务详情
- **THEN** 隐藏看板卡片和会话头像各自引发的完整任务详情请求均为零；不以批量下发所有详情或逐行读取身份替代
- **AND** 列表、搜索结果与顶栏头像一致，优先使用运行中的匹配 TaskLead，否则取最近匹配历史身份；缺失时保持中性占位，真实身份出现后自动更新

#### Scenario: 离开看板并恢复显示
- **WHEN** 用户从看板进入独立 Chat，期间有任务活动或连接恢复，再返回看板或将其与 Chat 并排
- **THEN** 隐藏期间不为卡片新发详情请求；恢复后自动显示当前成员、进度、计时和最新公开日志，保留原筛选、展开状态和阅读位置
- **AND** 从其他视图单独打开某个任务详情仍能查看和接收该任务的更新，不因此激活其他隐藏卡片

### Requirement: 突发任务更新合并回读且不回退事实

同一任务连续产生事件时，工作台 SHALL 在可见卡片和详情间共享必要的数据读取，MUST NOT 按每次工具结束逐条重读整份详情。事件已提供的公开内容 SHALL 及时显示，未包含的待办和检查结果等变化 SHALL 自动补齐；晚到响应或重放 MUST NOT 覆盖已经确认的更新事实。

#### Scenario: 工具连续结束并有待办变化
- **WHEN** 可见任务在一组 41 条事件中出现 7 次工具结束，伴随 6 次 Worker 活动通知，期间待办内容发生变化
- **THEN** 工具未结束时已产生的公开输出可见，日志顺序、归属和结果正确；不逐个工具结束发起完整详情读取，最后一次实际修改无需手动刷新即可看到
- **AND** 不重建其他任务的未变日志或为它们读取详情，实时底部跟随与上翻回看互不干扰

#### Scenario: 较旧的详情响应在任务变化后才返回
- **WHEN** 任务读取在途时又收到成员或进度变化、暂停、恢复或终态，或重连后较早请求才返回
- **THEN** 卡片和详情按当前任务的权威事实显示状态、待办、检查结果、成员、日志和累计时长；不会因旧响应、重复事件或切换任务而回退、重复或串入其他任务
- **AND** 断线期间不把推算当作新执行事实，重连自动校准，不要求用户重新打开页面

### Requirement: Skills settings keep search and filters directly accessible

全局设置的 Skills 清单与管理全局加载 SHALL 沿用设置表单的 32px 高度、7px 圆角、左右 10px 内边距以及一致的输入字体、边框、占位文字样式和焦点反馈。搜索框带搜索图标，与常驻的来源及适用时的范围下拉框等高。两页的标题区、说明、工具栏和列表内容 SHALL 左缘对齐，列表独立滚动。两页操作按钮 SHALL 使用纯图标，提供简中及英文可访问名称、悬停与键盘聚焦提示、可见焦点及足够热区。

#### Scenario: Keep controls visible when scrolling
- **WHEN** 在桌面或窄屏滚动任一页的长列表
- **THEN** 工具栏、相应表头或全选栏保持可见，加载页底部操作仍可达；窄屏工具栏分行，不隐藏筛选、不横溢
- **AND** 项目清单可筛选范围，首页清单和管理全局加载不增加项目范围或角色控件

#### Scenario: Clear just the search term
- **WHEN** 在任一页选择筛选条件并输入文字后，点击或用键盘激活框内出现的清空图标
- **THEN** 只清空搜索词，焦点回到该输入框，保留其他筛选、角色分配及加载草稿，列表按保留条件更新

#### Scenario: Reset an empty search result
- **WHEN** 任一页因搜索或筛选无匹配而触发重置
- **THEN** 本页搜索词与筛选均恢复默认，显示未筛选列表，不修改已选项或另一页的筛选状态

### Requirement: Model library deletion is confirmed beside its row

首页及项目内的全局模型库 SHALL 在已保存连接的铅笔旁提供垃圾桶，按 B v4 在按钮旁打开紧凑浮层。新增操作 SHALL 使用与现有设置一致的纯图标，具备简中和英文可访问名称、悬停和键盘提示、可见焦点及独立点击热区。浮层不得推移列表或撑宽页面。

#### Scenario: Inspect and cancel a deletion
- **WHEN** 用户用鼠标、触屏或键盘打开未分配连接的删除浮层
- **THEN** 能核对模型名、完整 API 地址、所有项目将移除这条连接及其本地 Key、绑定的任务和方案将无法继续用它发起调用；窄屏或边缘位置仍可阅读和操作
- **AND** ×、外部点击或 Escape 取消确认，不提交、不关闭设置；键盘取消后回焦触发按钮

#### Scenario: Resolve an assignment before trying again
- **WHEN** 连接是默认模型或被角色单独指定
- **THEN** 浮层指出实际占用项，不提供确认删除，箭头定位到相关分配；仅剩一条时引导先添加替代模型
- **AND** 添加替代或调整分配均不会自动删除，用户必须在所有占用解除后重新发起并确认

#### Scenario: Commit once and handle failure locally
- **WHEN** 用户点击 ✓ 确认删除未分配连接
- **THEN** 同一提交在途不重复发送；成功后关闭浮层，列表与分配候选更新，焦点有可用落点
- **AND** 失败在相关位置说明原因；配置冲突时要求重读核对，不静默重提、不把未确认的结果显示为成功

### Requirement: Settings success messages share a nonblocking toast

设置中已由确认值、选中态、开关或列表变化明确表达的成功结果 SHALL 直接用该状态反馈，不重复弹 Toast、插入成功行或留空占位。模型、Skills、Agent、MCP 等操作完成后，若当前界面不能表达必要的简短结果，SHALL 使用同一种底部居中悬浮 Toast，支持简中和英文，作为状态可被辅助技术感知，约 3.2 秒自动消失。提示 MUST NOT 抢焦点、阻挡操作、增加底栏、在标题旁插入状态或改变内容布局。

#### Scenario: Observe a successful deletion
- **WHEN** 服务端确认删除模型连接，用户仍能在列表看到指定连接被移除
- **THEN** 浮层关闭，列表和分配候选更新，不再额外显示「模型已删除」；除列表删除本身外，窗口、标题、加号与分配区布局保持稳定，焦点落在可用位置

#### Scenario: Reuse feedback without changing existing flows
- **WHEN** 模型连接保存或分配变更成功，或用户完成 Skills、Agent 保存
- **THEN** 当前已能辨明的结果不另提示；首次保存仍按原入口关闭或返回，若已离开可观察结果的页面且缺少确认，则只短暂反馈一次
- **AND** 取消、测试连接、写入失败或冲突不触发写入成功提示，保留独立测试结果、表单验证、错误及恢复入口

#### Scenario: Distinguish an effective level from a save notification
- **WHEN** 在项目设置里更改 TaskLead 的思考强度
- **THEN** 保存成功仅用确认的档位表示，不另设已保存行或弹出成功提示；仍能了解项目共用、仅对从空闲开始的新调用生效、模型限制或不可用的事实
- **AND** 保存失败保留此前确认值和就近失败原因，不影响其他角色、Skills 或角色指令

#### Scenario: Keep consequential information in a filtered list
- **WHEN** 用户启停 MCP 服务器或导入资源，当前列表带有筛选条件
- **THEN** 已明确变化的普通状态不再另占一行；有独立意义的导入数量、测试结果或范围说明仍可感知，反馈显隐不挤压列表或重置筛选

### Requirement: Main Chat shows actionable Skill choices in context

Main Chat SHALL 在原会话展示 Skill 操作卡，区分仅本次使用、仅加载到全局库、仅为当前项目 Main 启用和加载并启用，只呈现合法选项。卡片正文 SHALL 说明实际名称、来源、作用范围、变更、生效时点及是否续接原工作。操作按钮使用纯图标，具有准确的可访问名称、悬停和键盘焦点提示、可见焦点及足够热区；选择标签和说明保持可读。无需打开设置或另建会话。

#### Scenario: Choose temporary use instead of a permanent change
- **WHEN** 用户想用一下可分配但未启用的资源
- **THEN** 能区分仅本次使用与为当前项目启用，也能取消；不预先勾选持久化操作，不要求重复确认同一决定

#### Scenario: Inspect scope before loading or switching
- **WHEN** 用户在原会话核对全局加载或 Main 同名换源
- **THEN** 全局加载注明共享范围及可能恢复原有引用，换源同时列明新旧来源与路径；组合操作同时说明加载和项目分配

#### Scenario: Operate in narrow and bilingual layouts
- **WHEN** 用户在简中或英文桌面、并排 Chat 或 360px 窄屏下，使用键盘或指针核对长路径并决定
- **THEN** 内容可读，操作可达，无页面横向溢出，不切换收件人，不丢失或自动发送输入草稿和附件

### Requirement: Main Skill cards display committed outcomes

工作台 SHALL 防止在途重复提交，按服务端结果在原会话显示取消、成功、冲突、部分成功或结果未知等适用反馈；状态不可确认时不得显示成功或自动重发。已完成或失效的卡片不得再次执行。设置与会话 SHALL 反映同一份已保存选择，不把保存完成表述为正在执行的调用已刷新。

#### Scenario: Confirm and verify in settings
- **WHEN** 用户在 Main 确认加载并启用成功后查看 Skills 清单及 Agent 分配
- **THEN** 两处均反映真实加载与项目 Main 选择，原会话可见分项结果，保存不创建任务

#### Scenario: Cancel or encounter stale data
- **WHEN** 用户取消卡片，或确认时已有其他入口改变相关配置
- **THEN** 原会话显示取消或提示重新核对，不误报成功，不覆盖新配置，也不要求为单纯配置再次发消息

### Requirement: The existing API Key field explains environment references

首次引导、首页和项目内全局模型设置 SHALL 在原 API Key 密码框附近提供简短的完整引用示例，不增加凭据选择步骤。界面 SHALL 以简中和英文区分引用格式错误与服务进程变量缺失或为空，保留可修改的草稿。浏览器 MUST NOT 持久化输入或读回已保存的凭据。

#### Scenario: Enter a reference and reopen the connection
- **WHEN** 用户按示例输入 `${OPENAI_API_KEY}`，保存并从另一个入口编辑该连接
- **THEN** 原密码框只提示已保存和留空保留，不回填引用或实际值；留空仍可测试、在原地址获取列表和保存

#### Scenario: Recover from a missing variable
- **WHEN** 用户获取列表或测试连接时，服务进程没有可用的变量值
- **THEN** 表单提示应在启动 PiDone 的环境中设置非空变量，不误报上游认证失败；保留输入，可改填普通密钥后手动重试

### Requirement: Task record export protects values from saved environment references

任务执行记录 ZIP SHALL 在现有导出开始时的只读快照中，对已保存的引用及其当时可用的实际凭据应用既有脱敏规则，不包含未保存草稿，不扩大到日常业务正文过滤。

#### Scenario: Redact a referenced key without first contacting the provider
- **WHEN** 服务重启后尚未发起模型请求，导出记录或材料中含有已保存引用对应的当前密钥
- **THEN** 导出副本的记录、材料、名称和缺项说明不暴露该值，不修改原件、不触发上游请求，也不回写解析值

### Requirement: 独立 Chat 助手正文按 Markdown 结构分层排版

Main 和 Task 的独立 Chat SHALL 让助手普通 Markdown 正文左对齐并使用现有居中阅读列的全部可用内宽，不再按 72ch 二次限宽。生成中的回复与历史消息对相同正文 SHALL 呈现一致的阅读层级。排版 MUST NOT 改写消息、改变 Markdown 解析规则，或影响用户气泡、系统消息、卡片、输入框和并排聊天的样式与操作。

#### Scenario: 从长回复中查找章节和列表
- **WHEN** 用户在桌面独立会话中阅读含多级标题、段落、加粗、分隔线及有序和无序列表的助手回复
- **THEN** 正文和列表为 15px，二级标题为加粗的 18px，主标题与小节层级可辨；章节间距大于相邻正文段落间距，分隔线不紧贴文字
- **AND** 列表圆点、序号与嵌套关系可见，换行文字对齐本项正文；会话栏开合后正文仍用足消息内宽，不改变原有阅读列与输入框对齐关系

#### Scenario: 对照流式回复和刷新后的表格、引用及代码
- **WHEN** 助手分段输出带列对齐的合法竖线表格、引用、行内代码及带缩进的代码块，用户在生成中查看已形成的内容，并在完成后刷新回看
- **THEN** 表头与数据行可区分，行间使用轻横线而非全网格，各列保持原文指定的对齐方式
- **AND** 引用有左侧引导线，行内代码与普通文本可区分，代码块独立呈现且保留缩进和换行；相同内容在生成中和回看时使用相同排版

#### Scenario: 窄屏阅读包含宽内容的回复
- **WHEN** 用户在 360px 或 390px 独立 Chat 查看包含长路径、多列表格和长行代码块的助手回复
- **THEN** 正文和行内长路径可换行，超宽表格和代码块各自可以横向滚动至末端，消息区及页面不产生横向溢出
- **AND** 消息可纵向滚读，输入框仍可操作

#### Scenario: 在同一会话切换阅读布局
- **WHEN** 用户查看包含用户消息、助手回复和评审卡的独立会话，再切换到并排布局并返回
- **THEN** 仅独立会话的助手普通正文采用上述排版；用户气泡仍靠右且正文不超过 72ch，评审卡沿用各自排版，并排聊天保持原样

### Requirement: Inspect and adjust a task team from the members heading

共用任务详情「团队」页 SHALL 在回收站外任务的「成员」标题旁保留纯滑杆图标。用同一个紧凑浮层查看实际配置、调整团队、浏览和管理方案；按「同表对照」v1 共用提案团队编辑界面。MUST NOT 常驻额外摘要、叠加管理弹窗、改变提案操作或带入原型模拟栏、样例和调试功能。

#### Scenario: Inspect the saved team without changing it
- **WHEN** 用户从看板打开团队页，点成员栏入口（包括没有成员记录的任务）
- **THEN** 首先展示本任务的实际后续配置，不按方案同名推断；无绑定时分别如实展示沿用的模型和 Skills 与默认无权的 MCP；历史成员和日志不替换为新配置
- **AND** 回收站详情没有编辑入口，打开或读取不启动任务、模型或服务器

#### Scenario: Adjust one role and return without losing the selection
- **WHEN** 用户直接编辑或预选方案，在两角色列中调整模型与 Skills、增减或清空 MCP，暂时返回方案界面再打开
- **THEN** 草稿保留，能区分未应用调整；可撤销模型与 Skills 的方案切换，MCP 草稿和已保存值不变。旧任务也可在项目当前授权内首次单独配置 MCP
- **AND** 不把当前没有授权或已失效的项视为可新增权限；关闭只丢弃未应用变化，不回滚已写入的组

#### Scenario: Navigate the compact surface without moving the reader
- **WHEN** 用户在简中或英文的桌面、390px 或 360px 用指针、触屏或键盘查看、搜索、编辑和返回
- **THEN** 紧凑浮层可局部滚动、文字可辨、主操作可达、无横向溢出；返回或 Escape 逐层处理并恢复相应焦点和筛选/滚动
- **AND** 不误关任务详情、不重置成员翻页、日志筛选、展开与阅读位置

### Requirement: Distinguish saving a personal preset from applying a task selection

工作台 SHALL 明示个人方案与任务调整的作用范围。已有任务提交前显示选中组的逐角色变化和生效时点；若两组均变化，明确选择本次仅提交「模型与 Skills」或「MCP」，✓ 只应用本组。无实际变化不可提交。提交期间防重复和交叉写入，反馈对应实际提交对象；失败或结果不明不误报成功、不自动重发。个人方案操作 MUST NOT 触发任务更新，不携带或改写已保存与草稿中的 MCP。

#### Scenario: Edit or remove the source and choose what to apply
- **WHEN** 用户在空库新建或管理方案、确认删除，或从调整页将模型或模型与共享 Skills 另存为方案
- **THEN** 核对两个角色的连接、保存模式及排除的本项目项；另存只更新方案库，可成为草稿来源，但不提交任务或重置 MCP。不把已变动或删除的来源误标为当前团队
- **AND** 选择、撤销切换或恢复默认只改变模型与 Skills；取消任务预览不回滚已保存的个人方案

#### Scenario: Apply to the task while it is running
- **GIVEN** 正在运行的任务有实际配置；只改来源方案或没有实际选择变化时不能应用。若有两组实际修改，用户可核对任一组
- **WHEN** 用户核对差异后选本次范围，再点 ✓
- **THEN** 明示 TaskLead 空闲后新调用与 Worker 新受理分工使用新选择，MCP 移除立即阻止新调用；只应用选中组并显示准确结果，另一组保持未提交草稿，可按任一顺序独立保存
- **AND** 未提交改动全清或最后一组成功后可以关闭回焦，重开读取各组实际保存值；不要求暂停或重启，不宣称历史成员换用新设置

#### Scenario: Correct an invalid selection or failed write
- **WHEN** 发生不可用选择、同名冲突、读取或个人方案写入失败、旧版本或提交时项目撤权
- **THEN** 按组明确说明受影响角色、资源和原因，保留仍适用草稿及另一组状态，不把读取失败当空库。能重读、移除失效项或更正后手动提交，也能取消
- **AND** 对无效或不完整的选中组禁用应用，不悄悄丢弃失效项；草稿和反馈不串到另一任务或提案

### Requirement: Inspect and manage MCP servers in the settings dialog

「全局设置 → MCP」SHALL 采用 B · 同窗分栏选工具 v1，提供搜索、状态筛选、添加、JSON 导入，左侧服务器列表、右侧当前目标的传输、脱敏配置摘要、上次测试和工具详情及编辑、启停、测试、删除入口。必须区分共享库与项目授权、上次测试与在线状态。原型演示切换条、模拟动作、样例数据不得进入产品。

#### Scenario: Start with no servers and recover invalid input
- **WHEN** 用户首次打开空库、导入无效 JSON、提交重名或并发修改的记录，或筛选无匹配
- **THEN** 空库有添加或导入入口；错误说明原因与修正方法，保留可修正的输入；无匹配可清除条件。加载失败可重读，不伪装成空库

#### Scenario: Inspect an actual server and its last test
- **WHEN** 用户搜索服务器或工具，切换服务器，随后选择测试
- **THEN** 保留列表上下文，先显示脱敏命令、参数和实际目录或目标地址，明确确认后才连接；在途有反馈、可取消且防重复，区分未测、通过、无工具、失败及停用
- **AND** 失败提供原因与手动修正或重试入口；停用、删除或更换连接目标前说明影响，取消不写入

### Requirement: Select MCP tools independently in Agent settings

「项目设置 → Agent」SHALL 保留 Main、TaskLead、Worker 各自现有控件，并在每个角色下提供 MCP 摘要和同窗分栏选择器。服务器复选框用于全选当前清单或取消，名称只切换详情；右侧展示工具名与说明，可逐项勾选。空、部分、全选和不可用状态须可辨，保存以前只改草稿。

#### Scenario: Edit one role across searches
- **WHEN** 用户只为 Worker 选择一个服务器、取消其中的写入工具，再搜索、切换服务器并返回
- **THEN** 选择和数量保持，父级显示部分选中；保存后重开仅 Worker 变更，取消不保存，未测试或停用项说明原因且不能新增授权
- **AND** 清单失效时提示重核，不能静默以当前全选覆盖原选择；不可用引用可移除

### Requirement: Confirm Main MCP actions in their original conversation

Main Chat SHALL 在对应用户请求位置展示可核对的操作卡，标明服务器、脱敏目标、保存与测试动作、影响范围、项目、适用角色及所选具体工具。全局操作与项目授权不可混淆。允许确认或取消每个待决定步骤，展示真实阶段和结果，不能由纯聊天回复代替。Task Chat 不提供管理入口。

#### Scenario: Complete a first-time request without leaving Main
- **WHEN** 用户要求添加、测试并只为当前项目 Main 和 Worker 启用某服务器
- **THEN** 在原卡确认保存与测试后，用户能在原卡查看真实清单、分别核对和调整两个角色的工具，再明确提交；不预先授予未知工具，不更改 TaskLead
- **AND** 已有有效清单时可直接核对分配；已保存结果可从设置重读，操作不改变当前会话或输入草稿

#### Scenario: Keep a partial outcome visible
- **WHEN** 已保存但测试失败、测试后取消授权、确认请求中断或卡片过期
- **THEN** 卡上区分成功、未执行、失败或待核实的步骤，说明如何重新核对，不自动再次执行；历史结果只读，不呈现为已授权

### Requirement: Compare capabilities for both task roles in one team editor

新提案与已有任务 SHALL 共用「同表对照 · 按能力配置执行团队」v1。两角色并排各自选模型，Skills、MCP 分组共用搜索和「只看已选」。Skills 显示来源、本项目项和现有冲突；MCP 按服务器展开，对两角色分别支持单项、在未筛选时的批量操作，并区分部分、可用数、未授权与失效。已选的失效项可移除，不会重新加入当前权限。角色能力只按需可用，编辑或选择不发送正文、不计实际使用。

#### Scenario: Search both groups without selecting hidden tools
- **WHEN** 用户在简中或英文按 Skill、服务器或工具名称/说明搜索，或只看已选，展开结果并操作 Worker 列
- **THEN** 同时找到匹配的 Skill 和 MCP 工具；筛选时显示匹配项且批量操作不能波及隐藏项。Worker 选择不改变 TaskLead，清除筛选不重置选择
- **AND** 无匹配可清除筛选，项目没有 MCP 授权时如实提示；无 MCP 也可创建或提交有效的模型与 Skills 更新

### Requirement: Keep MCP actions usable across languages and widths

新增界面 SHALL 使用既有设置、Skills、Chat 和任务团队交互语义；简体中文、英文均支持键盘和指针。新增操作按钮只用图标，不并排附文字，并提供准确的本地化可访问名称、悬停及键盘焦点提示、可见焦点和足够热区。标题、选择标签、风险与结果说明保持可读。既有审批主操作保持不变。

#### Scenario: Return from narrow details without losing context
- **WHEN** 在桌面、390px 或 360px 窄屏使用键盘查看长名称、调整授权、处理卡片或核对团队
- **THEN** 全局与 Agent 设置使用 B v1 的分栏和窄屏逐级返回；团队矩阵保留角色与勾选对应关系，名称可换行、清单可局部滚动。返回或 Escape 先退出当前层，恢复适用的搜索、筛选、滚动、草稿与焦点，不误提交、不挤出页面，主操作可达

### Requirement: 长会话列表重开时直接提供可操作的当前行

普通 Chat 通过顶栏会话名和箭头重新打开已有数据的会话列表时，列表 SHALL 直接显示当前分类和已定位、可操作的当前行。重开和首次展开一行操作 MUST NOT 等待所有会话的隐藏操作准备完毕，也不得以先显示空栏、延后定位或要求再次触发来代替响应改善。行尾操作按需出现或收起不得改变操作归属、有效反馈和焦点去向。

#### Scenario: 在长列表中回到较旧会话
- **GIVEN** 项目有 124 个 Main 和 100 个 Task 会话，当前会话有 15 条消息，在其所属分类中排在首屏之外
- **WHEN** 用户收起列表并点击顶栏会话入口重新展开
- **THEN** 列表首次显示时当前行已在视野内，选中标记、当前语言的时间和完整名称提示可用，用户可直接选择会话或操作该行
- **AND** 仅开合不切换收件人，不丢失草稿、引用或待发附件，不打断原有阅读与流式回复

#### Scenario: 重新打开后首次使用行尾操作
- **WHEN** 用户首次悬停、键盘聚焦普通会话行或在触屏上点行尾时间
- **THEN** 首次悬停或键盘聚焦即仅显示对应 Main 的 `⋯` 或 Task 的两个图标；Main 激活入口或触屏点时间一次即展开工具条，Task 点时间直接显示两项，未操作行不为操作预留空间；点时间不执行图标动作，不切换会话
- **AND** 键盘正反向移动时焦点可见、各适用操作可达；同一列表内收起再展开该行，复制反馈在原有效期内、命名生成状态在请求期间仍只属于原行，不能对该行重复发起在途命名

#### Scenario: 取消操作后继续从原按钮浏览
- **WHEN** 用户取消行内改名、自动命名候选编辑或删除确认，列表仍可交互且用户未主动移焦
- **THEN** 原会话仍在结果中时，Main 的 `⋯` 或 Task 的铅笔重新可见并获得焦点，不自动重开工具条；只有原会话离开结果才回到搜索框
- **AND** 不提交取消的操作，不改查询、当前会话或列表浏览位置；用户已转移焦点或关闭列表时，不再抢焦或重开列表

### Requirement: 聊天输入框发送成功后显示最新消息

在工作台独立或并排的 Main / Task Chat（含窄屏可用布局），通过输入框发送成功且没有更新的用户阅读或导航操作时，消息区 SHALL 即时显示刚发出的消息并跟随后续回复，不等待回复开始或结束。仅提交、失败或状态未确认 MUST NOT 强制恢复跟随；保留原有发送、草稿处理和错误反馈。

#### Scenario: 从历史处发送
- **WHEN** 用户停在历史中，通过发送按钮或键盘发送，当前会话确认发送成功并显示该条消息
- **THEN** 用户不用下滚就能看到新发消息，后续逐步增长的回复在底部可见；只滚动本会话消息区，不抢编辑焦点

#### Scenario: 失败或未确认不离开历史
- **WHEN** 从历史处提交后发送失败或结果未确认
- **THEN** 不因提交、错误提示或历史重读跳到底，保留草稿和既有错误处理；用户再次发送成功后仍可正常跟随

#### Scenario: 新操作优先于迟到的成功回执
- **WHEN** 从提交到确认期间，用户又主动上翻（包括本来就在回看）、切换会话或定位原消息
- **THEN** 迟到的成功回执只按原归属更新消息和草稿，不覆盖新操作决定的位置、焦点和跟随状态，即使用户已切回原会话

### Requirement: 聊天在底部跟随，主动上翻即停

工作台独立或并排的 Main / Task Chat 在底部时 SHALL 随实际内容和可用空间变化保持最新可见。用户主动上翻时 SHALL 立即停止自动跟随，手动滚回底部或激活「回到最新」恢复。跟随只作用于可见消息区，保持原生即时滚动，不使用动画或定时轮询。MUST NOT 因本次跟随改动引入明显且可复现的输入、切换或流式显示性能退化。

#### Scenario: 内容或视口改变
- **WHEN** 用户正在跟随，回复换行、图片或卡片延后加载、输入框增高或窗口变窄
- **THEN** 消息区仍显示最新内容，不将布局变化当作用户上翻；不会带动整页、会话列表或并排工作区滚动

#### Scenario: 长回复中回看和恢复
- **WHEN** 用户通过滚轮、键盘或触屏上翻，即使同时有跟随更新等待生效
- **THEN** 上翻优先，随后追加的内容不抢走所读位置或焦点；回复仍正常更新
- **AND** 手动滚到底部或激活向下箭头后恢复跟随，不用等待下一条消息才看到最新内容

#### Scenario: 仅离开底部时显示一个返回控件
- **WHEN** 有可回到的较新内容且用户离开底部
- **THEN** 输入框上方靠右显示一个纯向下箭头，不并排显示文字；有本地化可访问名称、悬停和键盘焦点提示、可见焦点，窄屏可点按，不挤动正文或遮挡输入操作
- **AND** 已在底部、空历史或无需滚动时不显示该按钮；显隐不改变滚动范围

#### Scenario: 只执行必要的跟随
- **WHEN** 在底部持续接收不改变可滚动高度的文字片段，或在回看时接收新输出，或仅其他会话有更新
- **THEN** 高度未变且已在底部时不随片段重复写入滚动位置；回看期间和仅无关会话更新时，自动跟随写入均为零
- **AND** 真实内容增长后仍及时显示，不以延迟输出、丢弃片段或重复处理未变历史与会话列表换取更少写入

#### Scenario: 缓存会话切换的轻微计时差异
- **WHEN** 缓存切换初测有毫秒级差异，但同机交错复测未稳定复现明显变慢、差异与同版本波动相当，且没有明显卡顿或其他可复现退化
- **THEN** 记录初测、复测和采样局限后，性能验证可使用与实现匹配的既有数据完成；不要求由连续合成帧证明差异成因，也不声称已证实绝对无差异
- **AND** 目标历史首个可见画面已到底的功能要求不变

### Requirement: Expand and restore materials in the same workbench

任务详情的 OpenSpec Change、原型及其只读源码 SHALL 可从普通阅读一键放大到工作台内居中留边的 Dialog，关闭后回到当前空间适用的普通阅读；OpenSpec 不提供运行原型的外窗入口。Chat「查看提案」中的相同资料 SHALL 保留原来一键放大到整个工作台及还原的行为。放大时 SHALL 只提供同一任务或同一提案实际具有的资料选择；选择新资料不退出放大，还原仍读当前项。工具栏以单行为主，窄屏优先保留打开及退出操作，次要操作按需查看。操作 SHALL 使用纯图标、简中及英文可访问名称、悬停与键盘焦点提示、可见焦点和足够热区；资料、章节、文件、方案、页签和比例值仍用可读文字表示。

#### Scenario: Move between a prototype and a change while expanded
- **WHEN** 用户从某任务或某提案的原型放大，切换到该来源的 OpenSpec 并选中一个文件，再还原
- **THEN** 任务弹窗居中留边，提案放大仍使用整个工作台；均不受原抽屉、普通提案弹窗或并排 Chat 列宽限制，还原后对应文件及段落仍在，来源选中项随之更新
- **AND** 有多个原型时能辨认并选择实际引用；没有原型或没有 Change 时不提供相应空入口，也不改读其他任务、归档或提案中的同名资料

#### Scenario: Unwind a temporary layer before leaving the reader
- **WHEN** 用户在放大的阅读区内展开菜单或临时文件目录，随后逐次按 Escape
- **THEN** 首次只关闭最上层菜单或临时目录并回焦；无临时层时下一次还原普通阅读并回焦当前放大入口，再按来源原有层次返回，不一次关闭父详情或切换会话
- **AND** 在原型画布内触发退出也不跳层；还原后保留原来源位置、提案团队和人工验收选择，不发起作答、发送、创建或变更请求

#### Scenario: Read a compact toolbar and navigate files without shrinking content
- **WHEN** 用户在桌面、并排或 360 / 390 CSS px 窄屏查看长标题的任务原型或 OpenSpec，并打开文件目录或章节菜单
- **THEN** 任务原型左侧切换预览和源码，右侧依次提供比例、刷新、更多、另开、放大或关闭；在源码模式，另开操作明确指向运行原型。图标和比例垂直居中，操作不重叠、不撑宽页面
- **AND** 桌面单行工具栏、普通文件行、章节行分别以 38、26、28 CSS px 为紧凑参照；长内容或触控需要时可适配，正文不因此缩小，目录选择、来源版本与只读状态可辨，章节能定位当前文件的标题

### Requirement: Scale reading content independently from screen space

工作台 SHALL 在任务、提案阅读区对原型渲染、只读源码、OpenSpec 内容分别提供 75%–150% 的局部缩放和一键恢复 100%。默认 100%，区域放大不替用户改变比例，缩放不改变外层工作台、工具栏或目录的大小。对同一在用原型，放大、还原、改变比例 MUST NOT 重置当前页面和未提交输入。Chat 消息卡及其预览弹窗不提供任务阅读比例工具。

#### Scenario: Choose a scale without changing the surrounding workspace
- **WHEN** 用户在资料原型中进入子页面并输入未提交文字，放大、调整到 125% 后还原，再恢复 100%
- **THEN** 页面和输入仍在，渲染区按比例显示，缩放后的控制点仍可准确操作；还原区域不等于恢复 100%
- **AND** 放大源码或 Spec 不影响另两种内容的比例，达到上下限不能继续越界，不自动缩小内容来迁就窄屏

#### Scenario: Enlarge the file being read rather than the running page
- **WHEN** 用户在任务详情以 125% 阅读 `style.css` 的中段，放大并关闭阅读弹窗
- **THEN** 放大和还原后仍显示同一版本的只读 `style.css`、125% 和原阅读位置，预览画布的页面、输入和独立比例仍保留

### Requirement: Navigate chapters and resume the current change file

任务工作区、交付归档和提案快照的只读阅读器 SHALL 可按目录切换文件，为有标题的 Markdown 提供当前文件的章节跳转，并可辨认实际来源、版本与只读状态。放大、还原、切换文件或资料再返回时 SHALL 保留同一来源和版本的文件选择及阅读位置，不能因重排跳回开头或串用另一文件的位置。

#### Scenario: Return to a passage in a long specification
- **WHEN** 用户在长规格中通过章节列表跳到一节，再切换文件、切到原型、返回 OpenSpec 并改变阅读区大小
- **THEN** 跳转定位到所选标题，返回曾读文件时仍能续读原段落；目录、正文和外层任务或聊天分别滚动，宽表格和代码只在内容内横滚
- **AND** 无标题、非 Markdown 或不可读文件不显示无效或残留的章节；不可用、版本过期和受限文件保留原有说明、适用的重试和退出路径

### Requirement: Identifier copies acknowledge the actual write at the source

看板、任务详情、回收站、会话列表与团队日志筛选处的现有 ID 复制操作 SHALL 仅写入所选对象的完整原值。写入完成后原按钮短暂变勾并对辅助技术反馈一次，随后恢复；不可用或写入失败 SHALL 在所属区域可见且可被辅助技术感知，可用原操作重试。复制 MUST NOT 导航、修改选择、增加全局提示或挤动相邻控件。

#### Scenario: Copy a task or execution from its current surface
- **WHEN** 用户以键盘、鼠标或触屏在卡片、详情、回收行或已按成员过滤的日志处复制 ID
- **THEN** 写入未完成时不显示成功，完成后剪贴板是原 Task ID 或对应执行 ID，只有该入口反馈；任务、页签、筛选、展开与阅读位置不变

#### Scenario: Recover after denied clipboard access
- **WHEN** 剪贴板接口缺失或写入遭拒，随后恢复可用并重试
- **THEN** 失败没有成功勾，当前上下文和原有可选文本保留；会话列表的错误仍在列表下方，其他入口在所属区域说明，重试成功不再显示本次旧错误

#### Scenario: Copy again before earlier feedback settles
- **WHEN** 用户快速重复操作、切换日志成员、收起再展开会话行或切换任务，旧写入或旧计时稍后完成
- **THEN** 旧结果不冒充当前对象的结果，旧计时不截断后一次反馈；列表内同一会话行重新展开时，仍在有效期的反馈只属于该行，不强制展开其他行

### Requirement: Transient outcomes share one unobtrusive presentation

工作台 SHALL 对确需短暂告知的普通结果采用与设置相同的单一展示与播报方式，底部居中为默认位置，普通提示约 3.2 秒。文案、图标和视觉强调 SHALL 表达实际语义。提示显隐不得抢焦点、改变滚动范围、阻挡输入、确认操作或活动弹层；重复投递的同一结果不得重复显示或播报。具有操作、风险、未决状态或持续阅读价值的信息 MUST NOT 仅依赖此通道。

#### Scenario: Make the outcome clear after leaving the original object
- **WHEN** 任务移入回收站、恢复或彻底删除已经确认，原行或详情消失
- **THEN** 用户得到一次对应结果，移入时获知可从设置恢复；在回收站和详情操作时均可感知，不跳转或关闭后来打开的其他任务

#### Scenario: Resolve overlapping results
- **WHEN** 不同操作接连完成，或同一操作的完成同时通过多个界面更新反映
- **THEN** 同一结果只通知一次，不叠出多个遮挡性提示；后一次独立结果可以辨认且不被前一个到期误清，必要的恢复去向和所属对象不混淆

#### Scenario: Separate team changes from preset feedback
- **WHEN** 用户在交接或团队页切换、另存个人方案，或只应用任务的其中一组调整
- **THEN** 不重复显示同一结果；保留适用的撤销、冲突核对、实际保存对象和生效时点，未提交组仍为草稿；不把个人库写入说成已应用到任务

### Requirement: Problems remain with the affected object

字段、表单、条目、任务或项目的问题 SHALL 在用户仍可看到的所属区域说明实际结果及可行的恢复方式，只有系统性问题使用全局错误。失败、未确认或部分成功 MUST NOT 使用完整成功的勾或措辞；需要用户处理的问题不得定时消失或被无关成功覆盖。诊断遵守原有凭据保护边界。

#### Scenario: Open a missing conversation or review version
- **WHEN** 会话或验收深链已失效，或从消息打开的目标不可用
- **THEN** 对应入口或回退后的工作区明确说明不可用，不显示成功勾；正常回退不冒充找到原对象，不将旧版本指向新版，不丢草稿和附件

#### Scenario: Delete a managed resource but fail disk cleanup
- **WHEN** 删除自管 Skill、子目录或支持文件已生效，但服务端报告磁盘清理失败
- **THEN** 按已提交的范围更新清单、文件及选择，警告在删除后仍可见的资源区域标明对象、删除已生效及清理未完成，提供现有可用原因；没有详情时仍有明确的双语提示
- **AND** 即使列表已空、普通提示已过期或下一次保存成功，警告仍可阅读并可主动关闭；不提示重新删除、不自动重发，不把刷新失败混同为删除被拒绝

#### Scenario: Distinguish no data from a failed read
- **WHEN** 回收站等列表首次读取中、读取失败、成功返回空集合，或有数据但查无匹配
- **THEN** 各状态可区分；失败显示原因与适用的重读入口，不同时显示空库或断言数量为零；有效数据后台刷新时不先清空阅读区，筛选无匹配可调整或清除条件

### Requirement: Comparable controls preserve context through interaction

工作台同语义的操作 SHALL 有一致且可辨的悬停、键盘焦点、激活、禁用、等待及错误表现。新增或调整的常规工具操作 SHALL 使用纯图标，提供中英文可访问名称、悬停和键盘提示、可见焦点及独立可点按区域。身份、选择标签、必要风险和明确审批文字不得因精简而丢失。普通等待、成功和提示显隐 MUST NOT 通过新增行或占位推移相邻控件；必要错误可就地展开。

工作台常规控件与实际高亮底面 SHALL 保持一致的 7px 圆角。普通指针悬停 SHALL 仅以颜色或透明度过渡，使用 `cubic-bezier(.22,.35,.32,1)`，背景移入 180ms、移出 140ms，按需出现的行内操作图标渐显 160ms。操作说明和信息补全提示 SHALL 在指针连续停留于同一目标 450ms 后以同一曲线渐显 160ms。按下、点击、键盘焦点与对应提示、触控操作 MUST NOT 等待悬停计时或动画。减少动态效果时 SHALL 取消这些过渡，保留指针停留门槛。

#### Scenario: Inspect controls without disturbing reading
- **WHEN** 在独立或并排 Chat 的顶栏、会话列表、设置工具栏、任务抽屉等位置悬停或依次键盘聚焦图标
- **THEN** 每次只有对应操作的提示，Chat 新建提示仍包含平台快捷键，且不会与头像身份提示叠加；不撑高顶栏或遮住相邻操作，窄屏、长文本及浏览器缩放后仍可辨认和操作

#### Scenario: Edit, cancel and leave nested surfaces
- **WHEN** 编辑名称、选择下拉项或在弹窗及抽屉内打开菜单、确认或搜索候选
- **THEN** 单行改名按 Enter 确认、Escape 取消，组字时不误提交；多行输入与原快捷键保留；Escape 先处理最内层，外部点击仅按已有关闭约定处理，不触发确认或穿透操作
- **AND** 关闭后焦点回到有效原入口，原入口消失时落到就近可用位置，异步回焦不得覆盖用户后续移焦

#### Scenario: Keep search and drafts independent
- **WHEN** 用户搜索后清词、切换对象、查看文件并返回，期间出现后台刷新或旧查询结果
- **THEN** 清词不等于清除全部筛选；旧响应不替换当前查询，返回保留适用的筛选、滚动、选择、草稿与附件，不擅自改变当前任务或会话

#### Scenario: Hover comparable surfaces without changing their shape or selection
- **WHEN** 在常规按钮、工具图标、可交互列表行、导航和菜单项上移入、移出、聚焦或激活
- **THEN** 各状态的控件和实际着色面保持相同的 7px 圆角；悬停不缩放、弹跳或移位，不改变热区、行高、滚动范围和阅读位置
- **AND** 选中标记与警示语义仍清晰，禁用项不呈现可执行的悬停或按下反馈；头像、状态点、标签、面板和因组合结构而需不同轮廓的部位保留各自形状

#### Scenario: Sweep across targets then dwell on one
- **WHEN** 指针快速经过多个带操作说明或信息补全提示的入口，每处不足 450ms，最后停在其中一个入口
- **THEN** 普通悬停底色随指针柔和变化，不等待说明；经过的目标不弹出提示，最后目标独立满 450ms 才渐显唯一对应提示
- **AND** 停留期间离开、切换目标、激活操作或关闭所属界面，原目标未显示的提示不会随后出现，已显示的提示不滞留在新目标上

#### Scenario: Switch between keyboard, pointer and touch
- **WHEN** 等待指针提示时按 Tab 进入另一操作，随后用鼠标划过相邻按钮或直接点按
- **THEN** 键盘焦点和对应说明即时可见，之前的等待不再弹出；切回指针不残留或叠加旧说明，也不为提示转移焦点。按下及点击在过渡中仍能立即响应，危险操作仍需原有确认
- **AND** 常驻操作不依赖悬停；会话操作保持最多一行展开，隐藏时不占标题宽度。会话操作保持正向与反向 Tab 可达。触屏点行尾时间直接显示该行操作，点标题仍进入会话，长按详情仍可用，模拟悬停不留下旧行操作

#### Scenario: Reduce motion without showing incidental tooltips
- **WHEN** 开启系统减少动态效果，再移入、移出、连续扫过控件并用键盘聚焦
- **THEN** 背景、行内图标与自绘提示均不播放悬停过渡；快速经过不出现提示，指针停留满 450ms 直接显示对应提示，键盘焦点与对应提示仍即时可见

### Requirement: Async actions reflect only confirmed changes

保存、改名、启停、选择、删除、恢复、重试或确认等操作 SHALL 在所属对象上反映等待并防止相同在途提交。即时生效的选择、显式保存的草稿、可逆移除和不可逆操作 SHALL 分别遵守原业务契约；只有实际完成才反馈完成。失败保留可修正输入和上次确认值，未确认的写入不得自动重发。后到的结果 MUST NOT 覆盖后续用户选择或打断无关工作。

#### Scenario: Wait, reject and retry an edit
- **WHEN** 用户连续提交同一改名或保存，服务端延迟后拒绝，用户修正并再次提交
- **THEN** 每次有效提交只发生一次写入，等待中不会冒充已保存，错误和草稿在原处，成功后仅更新对应对象；不阻塞业务上独立的操作

#### Scenario: Cancel or confirm a destructive operation
- **WHEN** 用户移入回收站、恢复，或打开不可逆删除、权限变更及交付审批的既有确认
- **THEN** 可逆移除不新增永久删除确认；不可逆操作仍须核对目标和影响并明确确认，取消不写入，关闭界面不冒充取消已受理操作，响应不确定时提示核对而不重复提交

### Requirement: Run details align the shared dialog header with all three panels

「运行详情」SHALL 采用工作台通用 Dialog 的单行标题栏和纯图标关闭按钮。任务说明置于顶栏下；标题、说明、页签组和三个页签的主内容沿同一左边缘起排。各页 SHALL 使用一致的文字层级、间距和分隔线，区分分区标题、字段标签、值和说明。

#### Scenario: Compare the header and switch panels
- **WHEN** 用户从时长旁打开运行详情，在视口充足的桌面依次切换「Token 用量」「执行与交付」「使用的资料」并滚读正文
- **THEN** 弹窗保持 1000 × 486 CSS px，顶栏为 36px 单行、浅色白底或暗色窗体底面、无底线，左右内距各 12px；标题居左，右侧关闭按钮的尺寸、图标、悬停和键盘焦点反馈与通用 Dialog 一致，滚动时仍可用
- **AND** 切页后主内容起点不偏移；任务合计和逐成员用量仍在左右两侧直接对照，资料仍可按需读取和展开

#### Scenario: Read on a narrow viewport and return
- **WHEN** 用户在 360px 或 390px 宽的视口用简中或英文界面查看任一页签，使用键盘切页，再点关闭或按 Escape
- **THEN** 弹窗两侧各留至少 16px，标题、说明、页签组及正文的左内距均为 12px，页签可换行且可操作，页面、弹窗和正文无横向溢出
- **AND** 只关闭运行详情并回焦实际入口，原详情的阅读位置、成员列表位置、日志筛选与展开状态保留

### Requirement: Member execution details group related measurements for compact reading

「执行与交付」中的单次执行详情 SHALL 以团队页一致的头像和可读状态标识成员，保留名称、执行 ID 和时长。桌面上 SHALL 分组横排模型与上下文、累计用量、当前与最近活动，再呈现公开分工；模型名使用宽列。空间不足时 SHALL 按组重排，长值可完整换行，不靠缩小正文、裁切字段或隐藏内容实现紧凑布局。

#### Scenario: Read a completed member's assignment without scrolling
- **WHEN** 用户从团队成员行进入一次已完成的执行，在 1000 × 486 CSS px 弹窗以默认缩放查看单行任务说明、单行成员名、模型名 `pidone-MC-e692ff29e4f2/gpt-6.2-sol`、无当前操作及各一行的交付目标与公开分工
- **THEN** 弹窗按执行 ID 打开该成员，完整模型名显示在一行；无需滚动即可读到交付目标和公开分工的第一行正文，而不只是分区标题或版本号
- **AND** 上下文占用和累计消耗各自可辨，Token 缩写保留悬停及可访问精确值，零值与缺失值维持原意

#### Scenario: Inspect a running execution with long values
- **WHEN** 用户在窄屏查看执行中的成员，模型名、当前活动或公开分工超出可用列宽
- **THEN** 状态、时长、各组字段与值不重叠，压力仍有文字说明，模型名、活动说明和完整分工可在原弹窗内纵向读完
- **AND** 成员的公开记录、实际结果及原有操作仍可到达；进入详情不会将任务级用量查询或资料读取提前

### Requirement: 工作台搜索框采用统一的紧凑布局

PiDone 自有搜索框 SHALL 以任务看板搜索框为基准，在同一容器内提供前置放大镜和可辨的输入区，统一图标比例、文字相对起点、圆角、间距和占位文字表现。宽度 SHALL 服从各自布局，保留原有触控尺寸、本地化可访问名称及适用的尾部操作。统一外观 MUST NOT 改变查询范围、过滤条件、输入法保护或快捷键归属。

#### Scenario: 在不同入口搜索和清词
- **WHEN** 用户在看板、会话、记忆库、项目首页或切换弹窗、项目文件、首次引导、设置或任务团队的搜索框中输入、清词
- **THEN** 这些搜索框的图标和文字在框内对齐，清空与按键提示按原有条件显示，不挤压或覆盖输入内容，不出现两个清空入口
- **AND** 清词只移除查询词，其他筛选、草稿和选择依原有约定保留，无匹配时仍可按原方式恢复

#### Scenario: 在并排和窄屏使用键盘搜索
- **WHEN** 用户在并排会话栏按名称或任务 ID 搜索，或在窄屏打开看板搜索并清词退出
- **THEN** 会话仍可跨分类匹配，唯一结果可用 Enter 选择，组字时不误选；看板仍可用 Ctrl/Cmd+K 聚焦，窄屏 Escape 仍清词、收起并回焦原入口，保留精确标签
- **AND** 搜索框不会撑宽页面或使原有触控操作不可达

### Requirement: 工作台只对当前操作目标显示一圈贴边焦点

PiDone 自有字段由鼠标点击或触控点入时 SHALL 沿编辑边界给出轻细、持续可辨的单圈提示。键盘导航到自有控件时 SHALL 立即在实际目标显示清晰的单层 2px 焦点，不与内框、外壳或同一目标的第二圈高亮叠加。焦点转移 MUST NOT 导致控件或相邻内容跳动、被裁切或改变操作范围。选中、悬停、错误、危险操作和消息定位 SHALL 保持独立含义。

#### Scenario: 在单个字段与组合字段的工具之间移焦
- **WHEN** 用户点入搜索、普通表单、多行文本、记忆正文、行内改名或聊天编辑区，再用 Tab 或 Shift+Tab 移至清空、确认或工具按钮
- **THEN** 编辑时只有字段本身或一体式外壳提示编辑焦点，不留间隙另画外框；工具获得键盘焦点时只标出工具，外壳不再表示编辑中
- **AND** 按键、草稿、提交和取消方式不变；关闭后仍按原约定回焦，不覆盖用户后续移焦

#### Scenario: 键盘穿过多种工作台表面
- **WHEN** 用户用键盘在导航、列表、下拉框、普通和图标按钮、设置、任务详情、弹窗及阅读器的自有控件间移动，或启用系统强制颜色
- **THEN** 焦点随当前目标即时转移，强制颜色下仍能通过系统色辨认；选中项不冒充键盘焦点，错误、禁用和危险提示仍能识别
- **AND** 消息跳转只在原消息成功定位并保持该焦点时按「Opening a message leads to its exact source in Main Chat」显示单层定位提示，转到卡内控件后仅该控件有焦点提示

### Requirement: 看板任务入口的焦点与精确标签选中分离

键盘聚焦看板任务入口时 SHALL 仅沿整卡显示焦点，不再重复框住标题。精确筛选命中的同名标签 SHALL 在原有配色上用浅细边和字重表示选中，不保留加粗内描边；选中状态仍须可由辅助技术识别。卡内独立操作 SHALL 各自拥有焦点，不触发任务入口。

#### Scenario: 多张卡片具有同一已选标签
- **WHEN** 用户选择多张卡片共有的标签，再用键盘移到其中一张卡片、某个标签、展开／收起或复制操作
- **THEN** 多个同名标签仍能看出已选，只有当前键盘目标有清晰焦点；焦点移出该目标后不残留第二圈提示
- **AND** 仅文字命中不冒充精确选中，文字仍匹配标题、ID 和全部标签，与精确筛选取交集；再次点选同一标签只取消该条件

#### Scenario: 从独立操作返回任务入口
- **WHEN** 用户激活标签、展开／收起或复制，随后从任务标题或卡片普通空白处打开任务并关闭
- **THEN** 独立操作只执行本身动作；任务入口仍打开原任务对应页签，关闭后可用的原入口获得焦点，键盘回焦时只描整卡

### Requirement: Workbench actions use a single shared visual hint

项目首页和工作台各视图、面板、抽屉及弹窗中的常规纯图标工具操作、既有按钮说明和信息补全提示 SHALL 使用和 Chat「并排」「新建 Main」一致的深色自绘提示样式及悬停、键盘规则。PiDone 自有界面 MUST NOT 通过目标、子元素或祖先触发浏览器原生悬停气泡，或同时叠加另一份提示。提示 SHALL 对应当前目标、内容及语言，保留可访问名称、必要状态、操作限制及原有信息查看途径。提示的出现和消失 MUST NOT 改变布局、拦截点按、转移焦点或改变业务行为。页面及业务标题、预览框架的无障碍名称 SHALL 保留；沙箱内的用户原型和浏览器自身界面不属于此规则的控制范围。

#### Scenario: Compare header actions in both languages
- **WHEN** 用户在简中或英文界面打开项目首页或项目内 Main Chat，依次在首页全局设置、项目顶栏消息与设置、会话记忆以及可见的并排、新建 Main 上停留或用 Tab 聚焦
- **THEN** 各入口只出现一个与其用途相符的同款提示；首页和项目齿轮名称可区分，消息提示及可访问名称反映原未读状态，新建 Main 保留平台快捷键
- **AND** 打开消息、设置或会话记忆时原提示立即消失；按原方式关闭后仍能回到对应入口，查看提示本身不修改未读状态

#### Scenario: Move between previously inconsistent controls
- **WHEN** 用户在消息面板及弹窗关闭、文件或设置搜索清词、任务资料返回与目录、读取失败重试、团队日志前后导航、Skill 卡片确认与拒绝等可用操作间移动
- **THEN** 底色不等待提示；快速经过不弹，同一目标停留满 450ms 后提示渐显 160ms，换目标从头计算。移出、激活、关闭或目标失效时立即取消原提示，不延后补弹
- **AND** 切换到键盘聚焦即显示当前提示；减少动态效果时保留指针停留门槛但取消过渡。直接点按不等待提示，不误触相邻操作，原确认与禁用条件不变

#### Scenario: Keep instructions distinct from content completion
- **WHEN** 用户查看 Chat 附件、展开或收起多行输入、普通或验收对话发送等操作说明，再查看头像、文件路径、完整时间或截断的名称
- **THEN** 操作说明保留原有附件数量与大小限制、对应展开状态以及发送和换行快捷键；不可用操作仍不可执行，已有不可用原因仍可获知
- **AND** 身份和完整内容仍可按原用途查看，信息与操作使用同款提示且不重叠；没有额外说明的明确文字按钮不因统一样式普遍增加提示

#### Scenario: Read and activate controls at constrained edges
- **WHEN** 在桌面独立视图、实际并排栏或 360px、390px 窄屏的边缘、滚动区和弹窗内查看长提示并操作按钮
- **THEN** 提示在可见范围内完整可读，不被面板裁切或遮住相邻操作；按钮位置、热区、特殊轮廓、焦点顺序和阅读位置不因提示改变
- **AND** 触屏可一次点按执行原操作，无需先唤出或消除提示，不遗留模拟悬停提示

#### Scenario: Inspect the current project before opening the switcher
- **WHEN** 用户在项目顶栏的文件夹、项目名、下拉箭头任一部分停留，或用键盘聚焦该入口
- **THEN** 三部分视作同一目标，显示唯一的深色完整路径提示，路径不可用时显示项目名；长路径可换行，入口仍有原有的操作名称
- **AND** 直接点击或键盘激活仍打开项目选择框，旧提示消失，关闭后按原方式回焦，不补弹旧提示

#### Scenario: Resolve nested information and action targets
- **WHEN** 指针从会话入口移到其头像再移回，或从活跃成员计数移到具体成员头像，再用键盘聚焦入口
- **THEN** 停在有独立说明的头像时只显示该身份；回到外层时只显示对应入口或计数说明，换目标重新计时，键盘聚焦已有控件即时显示该控件提示
- **AND** 不为静态内容增加多余的键盘停靠点，不覆盖原有会话长按、成员详情、时长说明与行内操作

#### Scenario: Keep exact values and reading paths available
- **WHEN** 用户查看项目文件、标签、附件、会话时间、任务摘要、执行日志、状态、模型或 Token 缩写等既有信息提示
- **THEN** 唯一的自绘提示保留所属对象的原值和含义，包括可换行的完整名称与路径、完整时间、身份和精确数值；切换对象后不显示上一个对象的内容
- **AND** 超长日志的提示不铺满或撑开工作台，原详情仍能按既有权限和展示边界读取完整公开原文；原本只做底色反馈的日志行不增加重复长文本气泡

#### Scenario: Render dynamic references and titled Markdown without native bubbles
- **WHEN** 用户查看刚插入或恢复的编辑器引用、PiDone 所呈现的带标题 Markdown 链接或图片
- **THEN** 原提示文字以同款提示显示，不多出原生气泡；无标题的内容不凭空添加说明
- **AND** 不改变引用和 Markdown 原文、链接去向、图片替代文本或只读与安全限制；预览外框命名保持，沙箱内的内容不受修改

### Requirement: Main 会话行尾菜单轻柔开合且不阻挡后续操作

Main 行尾 `⋯` 的悬停与展开反馈 SHALL 使用浅底；竖排工具条 SHALL 用浅色面、细边和柔和阴影区分层次。普通鼠标开合时工具条 SHALL 短暂淡入淡出，不改变布局。开合反馈 MUST NOT 延迟操作、焦点或编辑；关闭后旧工具条不得拦截点击、进入键盘导航或留下提示。键盘和触控操作即时响应，启用减少动态效果时 SHALL 取消过渡。

#### Scenario: 连续打开、关闭与切换目标行
- **WHEN** 用户在首行或末行展开 `⋯`，收起后立即重开、换行打开或点铅笔
- **THEN** 仅当前目标可操作，工具条按可用空间避让，图标依次为复制会话 ID、重命名、自动命名和删除，删除前有分隔且危险反馈清楚；标题、头像与邻行不被推移
- **AND** 进入编辑可直接打字，旧菜单不会遮住新目标、夺回焦点或触发经过行的操作；Task 仍直接横排显示复制和铅笔

#### Scenario: 键盘、触屏与减少动态效果
- **WHEN** 用户用键盘激活 `⋯`、用触屏点行尾时间，或开启减少动态效果后操作菜单
- **THEN** 键盘打开立即聚焦首项，上下键移动、Esc 收起并回焦入口；触屏一次点按即展开且不误执行，减少动态效果下开合无渐变

### Requirement: Proposal titles and reading tools share a compact header

Main Chat 的「查看提案」SHALL 让待确认与历史提案的标题和当前文件或原型的阅读工具共享紧凑顶栏。宽度足够时普通阅读采用一行，桌面以 38 CSS px 为参照；可用空间不足时分行，不压缩正文、原型或触控热区。布局 SHALL 由弹窗自身空间决定，保留完整标题的查看方式、双语可访问名称、悬停与键盘提示和可见焦点。

#### Scenario: Read files and prototypes in a wide proposal
- **WHEN** 用户在桌面独立或并排 Chat 中打开待确认或历史提案，先查看 OpenSpec 文件，再选择原型
- **THEN** 在足够宽的普通弹窗内，标题、适用的状态、当前阅读工具、比例和关闭按钮垂直居中且共用一行，目录与内容并排，不为原工具栏或重复状态留下空行
- **AND** 文件名下无重复的来源／只读行，实际来源、快照版本、只读属性和完整路径仍可查；文件保留适用的章节、比例和放大，不出现运行原型的另开入口
- **AND** 已选文件、目录与滚动位置不因重排丢失，旧快照范围、受限文件、缺失追踪文件和真实失败仍有相应说明，不从当前工作区补读

#### Scenario: Use the proposal header with a long title or a narrow viewport
- **WHEN** 用户以简中或英文在 360 / 390 CSS px 窄屏查看长标题、展开目录、切换资料或放大还原
- **THEN** 长标题可省略而全名可查，分行时两行的末端操作对齐；适用的目录、切换、另开与退出操作可直接使用，次要工具按需可达，控件不重叠、不遮挡内容、不撑宽页面
- **AND** 放大仍在工作台内阅读和切换实际资料，还原保持当前项；文件、预览、源码的比例独立可调；临时说明、目录或菜单优先退出，随后沿用原有逐层 Escape、滚动与焦点恢复行为

### Requirement: 看板卡片原位补齐详情

从 Chat 切入或恢复显示任务看板时，非待审核卡片 SHALL 立即展示已有摘要并维持可操作；详情尚不可用时只在单行日志、成员与检查项位置使用静态浅色占位。各卡 SHALL 在自己的数据就绪时原位替换，不等待其他卡片、不设置最短等待时间、不让整卡或整页淡入。详情读取、失败或补齐本身 MUST NOT 改变卡片高度或挤动其他卡片。卡片 SHALL 只对已确认无数据的项目展示对应空态。有同一任务可用数据时 SHALL 直接显示，后台更新不得清空或重播旧内容。局部过渡 SHALL 遵循系统减少动态效果偏好。

#### Scenario: 首次切入即可阅读与操作
- **WHEN** 从独立 Chat 首次切到看板，已有任务摘要，不同卡片的详情有快有慢
- **THEN** 首帧可见完整可换行的标题及已有标签、状态、阶段、耗时，能打开对应详情，复制 ID 与操作标签仍互相独立
- **AND** 未返回的详情不显示「暂无执行输出」「等待团队就绪」「计划整理中」或虚构数字与成员；已返回的卡片立即显示真实内容
- **AND** 待审核卡片仍展示送审摘要、证据数与送审时间，不出现执行详情占位

#### Scenario: 分批补齐不挤动后续卡片
- **WHEN** 在固定视口和滚动位置下，看板有 134 个已完成任务，默认展示最近 5 张，标题、标签、排序及其他摘要布局不变，详情分批返回
- **THEN** 从看板首次可见至全部补齐，每张卡片顶部位置始终不变，第 5 张累计位移为 0 CSS px；不同长度的标题仍可形成不同卡高
- **AND** 减少动态效果开启时直接呈现内容，不播放入场过渡

#### Scenario: 真实空数据与读取失败分别呈现
- **WHEN** 一张卡片成功读取但没有日志、成员或检查项，另一张卡片的首次详情读取失败且没有可用数据
- **THEN** 前者只在实际为空的项目显示对应空态；后者结束等待并在卡内提示详情未能加载，保留已有摘要和详情入口，不暗示任务执行失败
- **AND** 后续成功取得该任务详情时原位恢复真实内容，失败提示消失，不影响其他卡片

#### Scenario: 有缓存切回与真实更新
- **WHEN** 用户离开已读看板进入独立 Chat 后切回，或恢复与 Chat 并排的看板，当前项目的同一任务仍有可用详情
- **THEN** 隐藏期间不为卡片请求详情，切回首帧直接显示已有内容；重读期间或重读失败时不退回占位或空态，不把相同日志当作新动作重播
- **AND** 原筛选、展开状态和阅读位置保留；实际有新的公开日志、成员或检查项变化时，仍按既有规则自动更新对应任务

### Requirement: Main replies show a compact list of shared materials

工作台 SHALL 在 Main 普通消息正文下逐行呈现所附材料，每行显示图片缩略图或文件图标、名称、大小及来源。验收条目 SHALL 标明所属 Task 和验收版本，并保留进入该版验收页的操作。清单在桌面和窄屏均可识别和操作，不改变用户上传、说明图或交互原型的使用方式。

#### Scenario: Mixed items remain identifiable in a narrow conversation
- **WHEN** 用户在桌面或窄屏查看含截图、报告和项目文件的一条 Main 回复
- **THEN** 同一消息内的材料按发送顺序紧凑排列，能区分来源和版本，长名称不挤掉操作或撑宽聊天区域

#### Scenario: Inspect the original review
- **WHEN** 用户从一条历史消息打开验收来源，且该任务已有更新版本
- **THEN** 进入原任务的指定版本；原入口不可用时就地说明，不跳到其他版本，不在消息内提供审批操作

### Requirement: Users can inspect and download the shared copy from chat

用户 SHALL 能在聊天内放大图片、下载对应文件，并按现有材料支持范围只读查看文本或报告、播放录屏。关闭查看后 MUST 保留原聊天位置和输入草稿。不可用的内容 MUST 明确提示，不以空白预览或错误下载冒充成功。

#### Scenario: Read an item without abandoning a draft
- **WHEN** 用户留有未发送草稿，打开图片、可读报告或录屏后关闭查看
- **THEN** 回到原消息所在位置，草稿不变，焦点回到原操作入口

#### Scenario: Download the exact file or report its absence
- **WHEN** 用户刷新聊天后下载一项材料
- **THEN** 可用时得到该项原文件；不可用时明确指出该项无法取得，不把错误响应保存为文件或改用其他版本

### Requirement: Workbench theme follows the system or an explicit browser preference
工作台 SHALL 仅在「全局设置 → 外观 / Global settings → Appearance」提供主题选择。三个带预览图和文字标签的互斥单选项依次是「跟随系统、浅色、暗色 / Follow system, Light, Dark」。选择 SHALL 即时应用，标明当前生效的明暗及是否随系统变化。偏好按同一浏览器和来源（协议、主机、端口）保存，首页与所有项目共用，MUST NOT 写入项目或服务端配置。

#### Scenario: First use, upgrade or cleared preference
- **WHEN** 首次使用、升级后未选过主题，或清除网站数据后重新打开首页或直接打开项目
- **THEN** 默认选中跟随系统；系统偏好暗色时首屏即为暗色，否则为浅色，不先明显闪出相反主题
- **AND** 外观页说明浏览器内的共用范围；系统变更时，无需打开设置，当前界面随之更新，所选模式仍为跟随系统

#### Scenario: Choose and undo a fixed mode
- **WHEN** 用户在外观页点击或点按浅色或暗色的预览图或标签，或用 Tab 进入单选组并用方向键改选
- **THEN** 留在当前外观页，无需保存或二次确认；只有所选模式带单选标记，辅助技术可识别名称和选中状态，当前明暗说明与界面一致，即使此次仅模式变化也更新说明
- **AND** 固定模式下系统明暗变化不影响界面；重新选择跟随系统立即采用当时的系统偏好，后续变化自动生效

#### Scenario: Reopen at the same address
- **WHEN** 用户在首页或项目中选定主题且保存成功，随后刷新、重开或在同一浏览器同源打开另一项目或首页
- **THEN** 恢复上次所选模式，而非将跟随系统时的实际明暗当作固定值；固定模式即使与系统不同也从首屏生效，暗色无明显白闪
- **AND** 其他来源不借用此选择，更改语言与主题互不改写

#### Scenario: Storage is unavailable
- **WHEN** 无法读取主题偏好，或用户的选择不能保存到浏览器
- **THEN** 无法读取时按跟随系统开始，仍能在当前页即时切换；无法保存时外观页明确说明只在本页有效，不声称已记住
- **AND** 当前页关闭再打开设置仍反映本页选择；刷新只依据实际可读的偏好或默认规则

### Requirement: Theme changes preserve work and content
用户改选或系统触发的主题变化 SHALL 原位更新 PiDone 自有界面，不刷新或导航、不重置工作状态、不触发业务提交或中断执行。PiDone MUST NOT 通过反色、重绘或注入样式强制改变图片、截图、视频、嵌入原型等原件的颜色。

#### Scenario: Switch while working in split Chat
- **WHEN** 聊天中有未发送草稿和附件，旁边的看板已筛选并滚动，任务仍在执行，用户打开外观选择另一主题并关闭设置
- **THEN** 原会话、草稿、待发附件、并排布局、筛选与各自阅读位置保留；没有自动发送或切换任务，后续更新仍正常到达

#### Scenario: Switch while editing or reading
- **WHEN** 用户带着未保存的设置表单往返外观页，或系统在用户编辑记忆或阅读日志时切换明暗
- **THEN** 原有输入、选择、所在阅读位置和在途操作保持；系统变化不抢焦点或关闭弹窗，原有放弃、保存及关闭保护不变

#### Scenario: Distinguish host interface from original material
- **WHEN** 用户在任务验收、聊天或资料阅读区查看媒体、原型、代码或原始日志并改变主题
- **THEN** 宿主工具栏、说明、源码和日志阅读样式适配当前主题，原文与证据内容不改；媒体和沙箱画布保留自身呈现及交互，不因宿主切换而重新加载
