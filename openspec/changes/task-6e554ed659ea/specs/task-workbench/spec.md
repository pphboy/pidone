## MODIFIED Requirements

### Requirement: Workbench switches between four primary views

项目顶栏 SHALL 保留项目身份和设置。固定左栏 SHALL 仅按 Chat、任务看板、任务演进、项目文件顺序显示可用键盘与指针操作的纯图标，支持悬停、聚焦名称提示及视觉与可访问选中标记。普通进入 SHALL 默认看板；导航 MUST NOT 重置状态或发送消息。Chat SHALL 保留会话历史、回复、选择与新建会话、草稿和附件、目标与交付卡、停止及暂停语义。

#### Scenario: Switch views and open explicit conversations
- **WHEN** 用户重复激活当前导航或在四视图往返
- **THEN** 保留会话、草稿及附件、看板筛选、文件和阅读位置；任务详情、通知和待确认目标仍可打开正确的 Chat

#### Scenario: Enter Evolution through the workbench rail
- **WHEN** 用户在桌面或窄屏进入工作台并使用指针或键盘激活左栏任务演进
- **THEN** 默认看板切换为主区域的演进图，不打开窗口或改变会话；入口提供双语名称及当前视图标记

### Requirement: Chat can share the work area on demand

空间足够时，Chat SHALL 明示与最近查看的看板、任务演进或项目文件并排的动作，默认目标是看板。并排 SHALL 使用同一个 Chat 在左，工作视图在右；三种工作视图切换不关闭 Chat，选 Chat 图标转独立 Chat；从独立 Chat 切到工作视图不自动并排，退出并排留在工作视图。桌面分隔线 SHALL 可调并使用既有宽度偏好限幅；窄屏 MUST NOT 提供并排，不因缩窄丢失工作视图或会话内容，也不引起整页横向滚动。

#### Scenario: Start, resize and leave split layout
- **WHEN** 用户从文件返回 Chat 并明确开启并排、调宽，再切看板或缩窄窗口
- **THEN** 文件先在右侧打开，切看板可保留 Chat，窄屏保留工作视图及会话内容

#### Scenario: Chat alongside Evolution
- **WHEN** 用户从独立 Chat 查看任务演进，返回 Chat 后明确开启并排
- **THEN** 首次跳转不自动并排，明确开启后右侧显示演进；切换看板、演进或文件仅替换右侧，退出并排留在当前工作视图；360px 时保留工作视图且整页不横向溢出

### Requirement: Workbench uses the selected compact header

工作台 SHALL 采用 H2 上下分区：项目顶栏显示品牌、当前项目、本地工作台上下文及统一设置入口，不再保留独立提醒入口；紧贴看板的任务工具栏显示任务标题、真实总数/执行中/已完成统计、及任务搜索。顶栏 SHALL 直接打开同一设置弹窗，包含模型与通知分类；桌面和窄屏入口均使用纯齿轮图标，悬停说明和可访问名称为“设置”，不常驻设置文字。当前项目 SHALL 作为上下文展示，不伪装为尚不存在的项目切换入口；页面 MUST NOT 再常驻独立的大宣传标题与说明区。任务搜索 SHALL 在同一个搜索框按标题、ID 或任意标签文字做不区分大小写的部分匹配，并可通过 Ctrl/Cmd+K 聚焦；折叠未展示的标签仍 SHALL 参与搜索。窄屏可用明确命名的搜索图标展开同一搜索框，Escape 清空文字、收起搜索并返回入口，保留独立的标签筛选。

#### Scenario: Open the compact Index
- **WHEN** 用户打开有真实任务的 Index
- **THEN** 项目上下文与任务工具按 H2 分区，统计来自实际任务，工具栏后直接进入看板
- **AND** 统一设置入口可识别并可通过键盘操作，模型与通知从同一设置入口到达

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

### Requirement: Evolution remains usable with absent or changing history

看板 MUST NOT 在任务演进打开前主动请求演进历史。演进视图 SHALL 读取真实任务和版本记录；打开视图以及已有实时通道收到相关任务状态、版本或交付变化后，视图 SHALL 更新相应内容，不依赖用户刷新页面。尚未取得起点或没有实际更新的 Task SHALL 保持可发现、可打开详情，不虚构更新或连线。任务工作区缺失、版本引用不可读取或读取失败时，系统 MUST 如实提示受影响的历史不可用，不把缺失数据显示为正常空记录或捏造来源；仍可读取的任务详情与其他历史 SHALL 保持可访问。

首次读取且尚无可用历史结果时，主区域 SHALL 保留演进标题，左栏仍可切换视图；正文只显示居中的轻量加载指示及本地化状态文字，状态须可被辅助技术感知并尊重减少动态效果偏好。系统 MUST NOT 将等待当作空历史或绘制临时任务卡片、骨架、画布及缩放控件。响应可用后 SHALL 直接呈现真实布局，不加人为延时；已有可用结果时，后台刷新 SHALL 保留演进视图。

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

### Requirement: Existing workbench surfaces share presentation conventions

看板、聊天、任务详情、任务演进、运行数据和设置 SHALL 共用同一灰蓝主题，使用一致的表面、边框、文字层级和焦点反馈。主按钮 SHALL 使用深灰，执行状态 SHALL 保留绿色和可读状态文字。操作图标和头像 SHALL 保持源图形比例。设置和运行数据窗口 SHALL 在视口内居中，窄屏侧边留白一致。任务详情 SHALL 继续从右侧打开。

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
- **THEN** 顶栏统一为 36px 单行，使用纯白背景，底部没有分隔线，标题和关闭入口分别在左右两端
- **AND** 长标题在单行省略并保留可访问全名，副标题或任务上下文在正文呈现，原有关闭方式和焦点契约继续适用

## RENAMED Requirements

- FROM: `### Requirement: Workbench switches between three primary views`
- TO: `### Requirement: Workbench switches between four primary views`

## REMOVED Requirements

### Requirement: 任务演进窗口可放大和应用内全屏
**Reason**: 演进是工作台主视图，不再有独立窗口模式。
**Migration**: 使用左栏访问演进；画布平移、缩放、适应画布及从任务详情返回的行为由现有演进要求覆盖。

### Requirement: 演进窗口切换保留画布上下文
**Reason**: 演进是工作台主视图，不再有独立窗口模式。
**Migration**: 使用左栏访问演进；画布平移、缩放、适应画布及从任务详情返回的行为由现有演进要求覆盖。
