# Spec Delta

## MODIFIED Requirements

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

看板 SHALL 保留待开始、进行中、已完成三个等宽列及原有状态归类，采用 A 的紧凑列与卡片间距。卡片 SHALL 保留完整可换行的任务标题、可复制 ID、明确状态、阶段、独立单行执行日志、最多三个真实 Worker 头像及额外人数、真实检查项数量和有依据的进度；有标签时 SHALL 按用户选定的标签布局 A，在标题下方、执行元信息上方增加独立标签行。ID、状态及阶段 SHALL 合并为紧凑元信息，日志下面的成员与检查项区域 SHALL 避免重复占行。空列 SHALL 用简短真实提示说明后续内容，不通过大块强制留白占据首屏；窄任务区域可在看板内部横向滚动，MUST NOT 让长内容撑宽整个页面。卡片及其键盘入口 SHALL 继续打开同一任务详情；压缩布局 MUST NOT 删除日志、成员身份/模型/Thinking 提示或检查项数据，也不得通过全局缩小文字制造密度。

#### Scenario: Inspect long titles and real execution metadata
- **WHEN** 看板同时存在长标题、暂停/失败任务、多个 Worker 及长公开输出
- **THEN** 标题可换行，状态明确，日志保持单行，成员与检查项仍来自各自真实任务
- **AND** 长输出不会持续增加卡片高度，复制 ID 不误打开详情，卡片点击和键盘激活仍进入对应详情

#### Scenario: Scan empty or constrained columns
- **WHEN** 某一列没有任务，或左侧 Chat 占用空间后任务区不足以同时容纳三列
- **THEN** 空列展示简短真实提示，三列仍保持相同宽度规则，必要时只在看板内部横向滚动
- **AND** 任务工具、Chat 与页面本身不会因列宽或日志长度而横向溢出

## ADDED Requirements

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

筛选时 SHALL 展示结果数量与总量，各列数量按可见任务计算，原全部／执行中／已完成统计保留项目总量含义。零结果 SHALL 明确说明没有符合条件的任务并允许清除条件，不误用“尚未创建任务”的引导。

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
- **AND** 项目总量统计不被误标为零，也不要求新建 Task 来退出空结果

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
