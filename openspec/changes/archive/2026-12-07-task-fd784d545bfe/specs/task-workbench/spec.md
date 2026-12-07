# Task Workbench Delta

## MODIFIED Requirements

### Requirement: Task details expose authoritative progress and execution

Task 详情 SHALL 展示任务头；「任务」页按目标、进度、已确认原型的顺序展示当前 Task 的真实内容，「团队」页直接显示成员和执行日志。进度 MUST 依据该任务的真实待办，不把未完成标为正在执行。成员身份和数量 MUST 来源于实际执行记录；首页卡片仍最多显示三个 Worker 头像及其余数量，不限制后台团队规模。日志 MUST 保留正确的 Task、执行者和模型归属，不展示私有推理。

#### Scenario: A new worker or result becomes visible
- **WHEN** Runtime 创建 Worker、产生工具结果或更新实际检查项
- **THEN** SSE 使相应 Task 的团队、日志和进度刷新，不依赖浏览器定时器制造事件

#### Scenario: Read a task with a long goal and plan
- **WHEN** 用户打开包含长目标、多条待办和已确认原型的任务
- **THEN** 任务页从目标与真实完成数开始，待办摘要优先展示未完成项，完整原文和原顺序的全部待办可原位展开，已确认原型排在其后
- **AND** 短内容无需展开控件；没有待办时按已有事实显示空态，没有已确认原型时不留空原型区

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

团队页 SHALL 直接显示同一任务的真实 TaskLead、Worker 执行记录及人数，保留历史成员和稳定顺序。成员卡单行排列，常显像素头像、状态标记、简称和已记录档位，不常显模型、时间或逐卡复制按钮。完整名称、状态和有记录的最近活动 SHALL 可通过悬停或聚焦辨认。只有成员条可以横向滚动；查看成员 MUST NOT 新开页面或扩大详情宽度。

#### Scenario: A long model name is displayed with the worker's level
- **WHEN** 历史执行记录包含长模型标识或长成员名，用户查看团队成员卡
- **THEN** 模型标识不占卡片空间，名称缩略不挡住状态及真实档位，悬停或聚焦可读完整名称；模型信息仍可从已有执行明细读取

#### Scenario: Select a member by execution identity
- **WHEN** 用户选择某位成员（包括同名成员）
- **THEN** 选中以执行 ID 为准，只筛选同一条日志，再次选择可恢复全部
- **AND** 选择成员后可从日志工具复制该成员 ID，不在每张卡常驻复制控件

#### Scenario: A large team is inspected alongside the running log
- **WHEN** 成员超出一行可见宽度，或用户在日志筛选器选择条外的成员
- **THEN** 可以在成员条横滚、翻页并查看可见范围及总人数；显式选择会定位对应卡片，已完成或暂停的执行仍可查
- **AND** 成员换组和更新不挤出日志区；不溢出时不显示多余翻页控件，无成员时不影响 Runtime 日志与运行详情访问

#### Scenario: A member receives a live update while the team is displayed
- **WHEN** 当前团队页收到能确认归属的真实新公开活动或执行状态更新
- **THEN** 只有对应的可见成员卡提供轻跳反馈，不重排、不移动成员条或日志阅读位置；减少动态模式只更新事实
- **AND** 首次打开、重开及切回团队不重播历史；未知身份或 Runtime 不使成员卡跳动

### Requirement: Execution log entries identify their actual agent

「团队」中的每条日志 SHALL 常显实际执行者的像素头像和名称、发生时间、可读的公开摘要，并随公开输出更新，不等调用结束。已确认执行者的头像与成员条和首页使用同一执行身份；Runtime 使用系统图标，未知身份使用中性占位。日志列表在团队页直接显示，分类和其余执行细节按需展开；公开完整命令、长输出、模型、执行 ID 保持可读，更新不自行展开记录。

#### Scenario: Multiple agents perform different actions
- **WHEN** TaskLead 委派工作，命名为 Frontend Developer 的 Worker 读取文件，另一个 Worker 执行测试
- **THEN** 各条日志分别显示实际执行者的头像、名称、时间和相应动作的公开摘要；展开后可辨认消息类型

#### Scenario: Runtime performs a system action
- **WHEN** Runtime 自身建立工作区或记录 Task 状态变化
- **THEN** 该日志显示 `Runtime` 及系统图标，不伪装成某个 Worker

#### Scenario: Existing history cannot identify its actor
- **WHEN** 一条历史执行日志缺少可确认的 Agent 身份
- **THEN** 界面显示中性占位和未知执行者说明，不关联猜测的成员头像或名称

#### Scenario: Execution details remain collapsed while output arrives
- **WHEN** 用户进入团队页，运行中的调用持续产生公开输出
- **THEN** 单条详情默认折叠，头像、名称、时间、动作和最新公开摘要仍可见并更新，不自动铺满长输出

#### Scenario: The user expands a log entry
- **WHEN** 用户主动展开某条日志的执行详情
- **THEN** 该条可用的完整公开命令、输出、模型及执行 ID 可读取；更新其他日志不重置展开项，私有推理和凭据仍不可见

### Requirement: Latest execution logs remain visible automatically

日志 SHALL 按发生顺序排列，旧记录在上、新记录在下。首次进入团队页、更改筛选或显式跳到最新时 SHALL 定位最新匹配记录。后续匹配更新 SHALL 只在读者已在底部时跟随，只移动日志区；上翻阅读旧记录时 MUST NOT 被拉到底部。

#### Scenario: Logs keep arriving in an open task
- **WHEN** 用户进入已有大量记录的团队页后继续收到公开活动
- **THEN** 首次最新记录可见；停在底部时跟随匹配更新，上翻后保持阅读位置，可主动跳到最新继续跟随
- **AND** 不匹配筛选的事件不移动日志区；不循环播放旧记录制造更新效果

#### Scenario: Switch tasks or reopen the log
- **WHEN** 用户切换到另一个 Task 或关闭详情再打开
- **THEN** 新的一轮查看从任务页开始，首次进入团队页显示所选任务的最新全队日志，与上一轮隔离

### Requirement: Task details reserve visible space for logs

任务页 SHALL 使用一个竖向阅读区，团队页 SHALL 使用独立的日志阅读区。长目标、长待办、原型、成员数量或视口变化 MUST NOT 阻止在团队页直接查看日志。两个页签及关闭入口 SHALL 保持可操作，不靠缩小正文获得可见空间。

#### Scenario: A task has a long plan and an expanded team
- **WHEN** 任务有长目标、长待办和多名成员，用户从任务页切到团队页
- **THEN** 不必滚过任务内容或展开团队就能看成员和日志；成员条可横滚、日志区独立竖滚，不撑宽详情

### Requirement: Cached task details open promptly with large logs

用户激活任务卡后，详情 SHALL 直接显示缓存的真实任务内容、任务头及可操作关闭入口，不等待后台查询。显式进入团队页 SHALL 一次看到最新匹配日志，不以折叠、占位或隐藏最新内容达标。使用同机生产构建、1440×1000、正常 CPU、预取 500 条含长输出的公开日志；连续五次从进入团队到最新日志、任务头和关闭入口共同可见的绘制机会，中位数 SHALL 不超过 100ms，不计无缓存时的网络等待。

#### Scenario: Open a cached task with a large log
- **WHEN** 看板已取得约定夹具的 500 条公开日志，用户连续五轮从打开详情进入团队页
- **THEN** 每轮初始展示真实目标和进度；测得团队页最新记录与任务头、关闭入口共同可见的中位数不超过 100ms

#### Scenario: A background refresh is slower than the cached view
- **WHEN** 用户打开已有缓存的任务，后台刷新尚未返回
- **THEN** 详情和团队页直接展示同一任务的缓存真实内容，真实刷新按原路径更新，不切换任务或清空已知日志

#### Scenario: The requested task has no cached data
- **WHEN** 用户打开尚未取得数据的任务
- **THEN** 保留原加载和错误反馈，取得数据后显示所选任务；不用其他任务填充，也不将网络等待计入暖缓存指标

### Requirement: Deferred log rendering preserves available content and interaction

即使日志按需呈现，用户 SHALL 能在同一详情中读取当前数据窗口内全部可用公开记录、按执行身份或 Runtime 筛选并展开完整内容。顺序、计数、时间、归属和公开边界 SHALL 保留。视口外或暂时隐藏不清除仍在数据窗口内的展开选择；更新其他记录不影响展开状态。跟随只移动日志区，且遵守底部跟随规则。

#### Scenario: Read earlier records from the current window
- **WHEN** 用户进入有大量记录的团队页、滚到较早记录并展开
- **THEN** 该条可用的完整公开命令、消息、输出及归属直接可读，不须分页或另开页面；总数不因渲染范围缩减

#### Scenario: An expanded record leaves and returns to the viewport
- **WHEN** 用户展开一条记录，向外滚动或切到任务页，再返回该记录，且它仍在数据窗口内
- **THEN** 该条保持展开，其他折叠记录保持折叠，行高变化不造成重叠

#### Scenario: New public output follows the latest record
- **WHEN** 用户首次进团队、改变筛选、主动跳到最新，或读在底部时收到匹配输出
- **THEN** 最新匹配记录可见，既有展开选择不变；上翻后收到的新输出不会拉回视口底部

#### Scenario: Filter and switch tasks without mixing content
- **WHEN** 用户筛选后关闭详情并打开同一或另一个任务
- **THEN** 筛选及数量依据当前任务的数据窗口，重新查看使用默认筛选与单条展开状态，未知归属不被补猜

#### Scenario: Read and operate the log with the keyboard
- **WHEN** 用户聚焦日志区域并以键盘滚到较早记录、聚焦和操作执行详情
- **THEN** 已聚焦控件不会仅因按需呈现而把焦点丢到页面其他位置，Escape 和关闭回焦沿用原有行为

#### Scenario: Preserve the shared detail context on constrained viewports
- **WHEN** 用户在桌面或 360px 窄屏查看团队、改变可用空间或打开再关闭「运行详情」
- **THEN** 记录不重叠、不撑宽，保留相应筛选、展开和阅读位置；从演进图关闭详情仍返回原画布位置、缩放及入口焦点

### Requirement: Task monitoring opens only from the final task detail entry

TaskDetails SHALL 仅在团队页的执行日志标题旁提供一个「运行详情」入口。初次进入、重开详情或切换任务时 SHALL 默认关闭，明确触发后才加载和显示当前任务的现有 Dialog。入口外 MUST NOT 常驻用量或资料摘要；查看 MUST NOT 创建会话或触发工程执行。

#### Scenario: Open the unchanged board and existing task detail
- **WHEN** 用户从原任务入口打开详情并进入团队页
- **THEN** 主页不新增用量展示，日志标题旁的唯一入口无需滚到末尾；未点入口前不显示或预取其数据

#### Scenario: Inspect another task or reopen the detail
- **WHEN** 用户关闭监视器和详情，随后打开同一或另一个 Task
- **THEN** 监视器保持关闭，明确触发后只查询并展示当前 Task，不遗留另一任务的数据或窗口阅读状态

### Requirement: Monitor interaction preserves readability and the original detail context

监视查询 SHALL 按打开状态启用，并通过已有实时数据更新刷新对应任务。更新 SHALL 保持弹窗打开状态、次要内容的展开选择及正在阅读的位置，不强制展开信息。弹窗 SHALL 有明确任务身份、键盘可访问的关闭入口、焦点约束和窄屏布局；主要阅读只使用一个纵向滚动区域，不能嵌回原详情底部的小滚动框。关闭或 Escape SHALL 仅关闭监视器，保留原 TaskDetails、其展开状态和日志阅读位置，并将焦点交回入口。原详情仍按既有方式独立关闭。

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

### Requirement: Evolution opens the existing board task details directly

演进图上的任务卡片 SHALL 单击直接打开该卡片对应的现有看板任务详情。两个入口 MUST 使用相同 Task 身份、数据和详情界面，保留既有进度、成员、执行日志与可用操作，不增加简化详情、预览弹窗或中间确认步骤。关闭由演进图打开的任务详情 SHALL 回到原演进图，保留画布查看位置及缩放，并将焦点恢复到原任务入口；从看板打开的详情 SHALL 保持原有返回行为。

#### Scenario: Both entries show the same task
- **WHEN** 用户分别从演进图任务卡片和看板同一 Task 的卡片打开详情
- **THEN** 两处直接显示同一任务详情，其进度、成员和日志来自相同记录，不经过独立摘要或再次确认

#### Scenario: Return to the graph after inspecting a task
- **WHEN** 用户移动、缩放演进图，打开任务详情后关闭
- **THEN** 原演进图仍处于刚才的查看位置和缩放，键盘焦点回到触发该详情的任务卡片

#### Scenario: Use the same details with the keyboard
- **WHEN** 用户通过键盘聚焦演进图任务卡片并激活
- **THEN** 可以通过键盘使用同一详情的两个页签、成员定位、日志筛选和关闭操作

### Requirement: Task details reflow to available space

看板和演进 SHALL 使用同一 Task 详情。桌面、窄屏和并排 Chat 下 SHALL 常驻「任务 / 团队」两个文字页签，不按缩放百分比改变信息结构、不靠缩小字号。页签 SHALL 支持指针、方向键、Home 和 End，并可辨认选中及聚焦状态。

#### Scenario: Open a task or change available space
- **WHEN** 用户新打开或切换 Task，或通过真实浏览器放大、调整窗口、并排 Chat 改变空间
- **THEN** 新打开或切换默认进入任务页；仅尺寸变化不切页或丢失 Task，标题及关闭入口仍可操作

#### Scenario: Return to the execution log tab
- **WHEN** 用户从团队切到任务再返回，或反向切换后回任务页
- **THEN** 不重新打开详情；保留任务展开和阅读位置、团队成员条位置、日志筛选、单条展开及阅读位置；首次进入团队仍一键显示最近日志

### Requirement: Task detail actions belong to the selected task

Task 详情 SHALL 在标题右侧提供进入现有 TaskLead Chat 的入口；仅在有已确认原型时在任务页提供其名称、版本以及原有预览和导出。两页签及运行详情入口使用纯文字；详情操作采用纯文字或纯图标，不在同一按钮混搭，保留中英双语、可访问名称、图标悬停和焦点提示、可见焦点及足够热区。原运行详情 Dialog 的控件和内容不变。

#### Scenario: Inspect or act on the selected task
- **WHEN** 用户检查 Task、预览其附件、进入对话、打开运行详情或关闭详情
- **THEN** 入口始终使用当前 Task，不复制会话消息；没有原型时不显示空原型区
- **AND** 保留已删除任务限制、任务管理行为以及关闭回到发起控件的行为
