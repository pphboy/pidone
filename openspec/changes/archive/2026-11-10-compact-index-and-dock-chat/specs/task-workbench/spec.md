# Spec Delta

## MODIFIED Requirements

### Requirement: Reference-based workbench reflects real objects

Web UI SHALL 采用用户确认的 A 紧凑看板/Card、H2 Header 与最终 D1 一体输入框，提供浮动/左侧嵌入 Chat、Session 列表、三列 Task 看板、详情及独立任务演进入口。Layer 和 Scope SHALL 作为内部组织结构，不为其增加管理页面。界面 MUST 使用真实服务端记录，不将原型演示任务、假进度或假日志作为真实执行数据。

#### Scenario: Open an unused workbench
- **WHEN** Server 尚未创建任何 Task
- **THEN** 看板展示真实空状态，用户通过 Main Chat 开始讨论和确认目标，而不是看到原型预置的运行任务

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


### Requirement: Browser alert controls reflect notification and sound capability

工作台项目顶栏 SHALL 提供带悬停说明和可访问名称的图标提醒入口，用户可通过键盘或鼠标展开就近的提醒面板，在面板内操作“开启提醒 / 关闭提醒”。展开、收起或查看面板 MUST NOT 改变提醒开关、申请系统权限或播放声音；面板 SHALL 能通过外部点击或 Escape 关闭，键盘关闭时焦点回到提醒入口。页面初次打开或刷新后 SHALL 默认关闭提醒，仅由用户点击开启时申请系统通知权限并启用声音、播放一次短试听。界面 MUST 分别如实反馈系统通知授权与声音是否可用。任一能力被拒绝、不支持或执行失败时，另一项可用能力 SHALL 继续按规则工作，聊天和 Task 执行 MUST 正常继续。关闭提醒 SHALL 停止此后消息的通知与提示音，不撤销历史消息或暂停任务。

#### Scenario: The user enables alerts for the first time
- **WHEN** 用户从提醒入口展开面板、点击“开启提醒”并允许通知，浏览器允许声音播放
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

#### Scenario: Inspect reminder details without enabling them
- **WHEN** 用户初次打开工作台，只展开并关闭提醒面板而没有点击“开启提醒”
- **THEN** 提醒仍为关闭状态，没有通知权限请求或声音试听
- **AND** 面板如实展示当前能力，窄屏下仍可访问并可通过键盘关闭


## ADDED Requirements

### Requirement: Workbench uses the selected compact header

工作台 SHALL 采用 H2 上下分区：项目顶栏显示品牌、当前项目、本地工作台上下文和提醒入口；紧贴看板的任务工具栏显示任务标题、真实总数/执行中/已完成统计、任务搜索及文字标注的“任务演进”入口。当前项目 SHALL 作为上下文展示，不伪装为尚不存在的项目切换入口；页面 MUST NOT 再常驻独立的大宣传标题与说明区。任务搜索 SHALL 继续按任务标题或 ID 筛选当前看板，并可通过 Ctrl/Cmd+K 聚焦；窄屏可用明确命名的搜索图标展开同一搜索框，Escape 收起并返回入口。任务演进 SHALL 打开既有演进视图和共用任务详情，不新增页面或简化详情。

#### Scenario: Open the compact Index
- **WHEN** 用户打开有真实任务的 Index
- **THEN** 项目上下文与任务工具按 H2 分区，统计来自实际任务，工具栏后直接进入看板
- **AND** 提醒入口和任务演进入口均可识别并可通过键盘操作

#### Scenario: Find a task from the collection toolbar
- **WHEN** 用户使用 Ctrl/Cmd+K 或任务搜索入口，输入已有任务的标题片段或 ID
- **THEN** 同一个搜索框获得焦点，当前看板只显示匹配任务，清空后恢复
- **AND** 该操作不创建任务或发送消息；窄屏搜索与清空/收起操作不撑宽页面

### Requirement: Home task cards use compact equal-column presentation

看板 SHALL 保留待开始、进行中、已完成三个等宽列及原有状态归类，采用 A 的紧凑列与卡片间距。卡片 SHALL 保留完整可换行的任务标题、可复制 ID、明确状态、阶段、独立单行执行日志、最多三个真实 Worker 头像及额外人数、真实检查项数量和有依据的进度；ID、状态及阶段 SHALL 合并为紧凑元信息，日志下面的成员与检查项区域 SHALL 避免重复占行。空列 SHALL 用简短真实提示说明后续内容，不通过大块强制留白占据首屏；窄任务区域可在看板内部横向滚动，MUST NOT 让长内容撑宽整个页面。卡片及其键盘入口 SHALL 继续打开同一任务详情；压缩布局 MUST NOT 删除日志、成员身份/模型/Thinking 提示或检查项数据，也不得通过全局缩小文字制造密度。

#### Scenario: Inspect long titles and real execution metadata
- **WHEN** 看板同时存在长标题、暂停/失败任务、多个 Worker 及长公开输出
- **THEN** 标题可换行，状态明确，日志保持单行，成员与检查项仍来自各自真实任务
- **AND** 长输出不会持续增加卡片高度，复制 ID 不误打开详情，卡片点击和键盘激活仍进入对应详情

#### Scenario: Scan empty or constrained columns
- **WHEN** 某一列没有任务，或左侧 Chat 占用空间后任务区不足以同时容纳三列
- **THEN** 空列展示简短真实提示，三列仍保持相同宽度规则，必要时只在看板内部横向滚动
- **AND** 任务工具、Chat 与页面本身不会因列宽或日志长度而横向溢出

### Requirement: Chat supports left-embedded placement without replacing its conversation

Chat SHALL 在既有浮动模式之外支持左侧嵌入模式，用户通过 Chat 内的明确图标动作切换，首次进入沿用浮动模式。左侧嵌入 SHALL 占据项目顶栏下方的左侧布局，任务工具与看板向右让出空间，而非被浮层覆盖；对话历史与任务内容 SHALL 独立滚动，输入与会话头部保持可用。进入左侧及切回浮动 SHALL 展示当前完整对话，保留当前会话、草稿、待发送附件、历史、流式内容、错误及真实停止/暂停语义；切换、调宽或收起 MUST NOT 发送消息、保存思考设置、停止任务或重建会话。左侧宽度 SHALL 支持鼠标/触屏拖动及键盘调整，并受到可用视口和任务区域的约束。用户 SHALL 能将左侧对话收起为仅含图标的窄栏，并从窄栏重新展开或切回浮动；展开/关闭时焦点 SHALL 跟随可用入口。左侧会话列表 SHALL 在同一侧栏内临时展开，选择后返回对应对话，不再占据一列挤压消息。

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
- **THEN** 宽度在当前可用范围内改变，头部、编辑、发送和适用的停止控件仍可访问
- **AND** 空间不足时看板内部滚动，调整不改变会话和草稿

#### Scenario: Use left Chat on a narrow screen
- **WHEN** 视口不足以同时提供可用的对话与任务区域
- **THEN** 打开的左侧模式在项目顶栏下单独呈现对话，收起后返回可访问的任务工具和看板
- **AND** 页面不横向溢出，长文字与多个附件不会使会话头部、发送或适用的停止控件移出可用区域

#### Scenario: Switch sessions inside the left pane
- **WHEN** 用户在侧栏内打开会话列表，选择另一 Main 或 Task 会话，再返回原会话
- **THEN** 列表选择后返回消息与输入，每个会话的草稿和附件仍各自保留，身份与路由遵循既有规则
- **AND** 列表独立滚动，不新增页面或通过另一个常驻列挤压消息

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
