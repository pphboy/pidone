# Task Workbench 规格增量

## ADDED Requirements

### Requirement: Task materials include the task's own OpenSpec change

「资料」SHALL 提供当前 Task 自身 Change 的只读入口，标明「任务工作区」或「交付归档」；不得用 Main 提案快照替代。目录和正文遵循提案 Change 的只读阅读规则。各 Task、工作区／归档和各提案 MUST 隔离文件选择与读滚状态。记录缺失或来源不可读时 SHALL 明示不可用，保留任务其他内容和返回入口。

#### Scenario: Inspect the task after creation and after delivery
- **WHEN** 用户在看板或演进打开 Task 的 Change，且执行中增加了一个允许查看的证据文件
- **THEN** 只有该 Task 的对应 Change 显示该证据，Main 提案仍为发布版本
- **AND** 交付后再次打开该入口时读取实际归档，并显示归档来源；切换另一 Task 不串读

#### Scenario: Worktree, archive or selected file is unavailable
- **WHEN** 对应目录不可用，或列出后所选文件消失、受保护、过大或不支持预览
- **THEN** 受影响部分显示实际限制并允许返回该来源的已有目录或任务页，不把缺失显示成正常空目录，也不寻找其他来源的同名文件

## MODIFIED Requirements

### Requirement: Task details expose authoritative progress and execution

Task 详情 SHALL 展示任务头。「任务」页依次展示目标、资料、待办；「团队」页直接显示成员和执行日志。待办进度 MUST 依据该任务的真实待办，不把未完成标为正在执行。成员身份和数量 MUST 来源于实际执行记录；首页卡片仍最多显示三个 Worker 头像及其余数量，不限制后台团队规模。日志 MUST 保留正确的 Task、执行者和模型归属，不展示私有推理。

#### Scenario: A new worker or result becomes visible
- **WHEN** Runtime 创建 Worker、产生工具结果或更新实际检查项
- **THEN** SSE 使相应 Task 的团队、日志和进度刷新，不依赖浏览器定时器制造事件

#### Scenario: Read a task with a long goal and plan
- **WHEN** 用户打开包含长目标、多条待办和已确认原型的任务
- **THEN** 任务页显示目标摘要，可在阅读区打开完整目标；资料区聚合本任务的 Change 与已确认原型
- **AND** 待办始终完整按实际工件顺序只读显示，混合完成和全部完成都保留每一条的真实状态与完成数，不提供展开、收起或勾选操作
- **AND** 没有待办时按已有事实显示空态，没有已确认原型时不留空原型区

### Requirement: Execution log entries identify their actual agent

「团队」中的每条日志 SHALL 常显实际执行者的像素头像和名称、发生时间、可读的公开摘要，并随公开输出更新，不等调用结束。已确认执行者的头像与成员条和首页使用同一执行身份；Runtime 使用系统图标，未知身份使用中性占位。分类、完整公开命令、长输出、模型和执行 ID SHALL 在同一详情的阅读区按需显示。新输出不会自行打开或切换所读记录。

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
- **THEN** 可读取该条可用的完整公开命令、输出、模型及执行 ID；更新其他日志不改变当前条目，私有推理和凭据仍不可见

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
- **THEN** 记录不重叠、不撑宽，保留筛选、阅读选择和滚动位置；从演进图关闭详情仍返回原画布位置、缩放及入口焦点

### Requirement: Proposal preview starts with the change's task checklist

Main Chat 的「查看提案」SHALL 在同会话打开只读提案快照。目录 SHALL 按相对路径展示该快照允许读取的完整文件范围，包括 `.openspec.yaml`、嵌套和附加文件；默认选择实际任务追踪文件（默认 schema 为 `tasks.md`）。空间足够时目录与正文并排，空间不足时只显示当前内容并可按需打开目录。原型入口仅显示已引用版本。目录、正文和原型 MUST 对应本提案版本。旧提案缺少完整快照时仅展示已保存且允许读取的文件，并说明范围。

Markdown SHALL 保留标题、段落、列表、表格、代码、链接和只读待办语义；文本和源码按原文展示，支持的图片只读显示。不支持、过大或读取失败的文件 SHALL 说明限制。长路径和宽内容不得撑宽阅读区；不得执行 Change 文件或解压归档。

#### Scenario: Read the exact checklist and navigate current change files
- **WHEN** 用户打开具有完整快照的提案或打开本任务的 Change
- **THEN** 默认读取实际任务追踪文件（不可用时明示），目录可切换规格、元数据、嵌套文件和附加文件；文件类型有对应只读显示或限制提示
- **AND** 不从项目文件浏览器或其他来源查文件，不以另写的改动或验收摘要替代工件正文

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

### Requirement: Task attachments are the primary entry for adopted prototypes

工作台 SHALL 在引用原型的新 Task 提案详情或目标变更确认卡中展示选定方案、版本及试用入口。确认后以任务页「资料」为主入口，保留标题、版本、目录路径、更新时间及适用的预览和导出。打开后默认在同一任务阅读区试用效果，可切换只读源码；刷新和导出作为次操作，沿用既有规则。讨论 Card SHALL 保留同一目录的轻量预览及前往已关联 Task 的入口。没有原型时 MUST NOT 增加原型占位区、必填项或跳过操作。

#### Scenario: Confirm a different alternative from the default
- **WHEN** 用户比较 A/B 后指定 B，Main 提出含 B 的新 Task 或目标变更
- **THEN** 用户能在相应详情或确认卡打开 B 并一次确认执行；随后从 Task 的资料区或原 Card 的 B 入口可操作同一份文件，从 Card 可打开该 Task
- **AND** 只讨论或拒绝目标时仍可使用原 Card，且没有指向虚构 Task 的入口

#### Scenario: Ordinary task has no prototype controls
- **WHEN** 用户打开未引用原型的提案详情、目标变更确认卡或 Task 详情
- **THEN** 工件及普通附件按对应入口显示，没有空原型区、附加问题或执行前置动作
- **AND** 同一会话已展开时，视口外的历史原型卡只显示名称；进入可视区或主动预览才请求其资源

### Requirement: Task details reflow to available space

看板和演进 SHALL 使用同一 Task 详情。「任务 / 团队」页签在通常详情布局中常驻，支持指针、方向键、Home 和 End。打开目标、Change、原型或日志后，空间足够时来源与阅读区并排；空间不足时显示当前内容且能返回来源，文件目录按需打开。布局按实际可用空间适配，不按设备或缩放标签判断、不靠缩小字号。

#### Scenario: Open a task or change available space
- **WHEN** 用户新打开或切换 Task，或通过浏览器放大、调整窗口、并排 Chat 改变空间
- **THEN** 新打开或切换默认进入任务页；仅尺寸变化不切换 Task、当前页签或所读内容，标题及退出入口仍可操作

#### Scenario: Return to the execution log tab
- **WHEN** 用户从团队切到任务再返回，或反向切换后回任务页
- **THEN** 不重新打开详情；保留任务阅读选择和位置、团队成员条位置、筛选、单条阅读选择及阅读位置；首次进入团队仍一键显示最近日志

#### Scenario: Return one step from a reader
- **WHEN** 用户退出任务中的目标、Change、原型或日志正文
- **THEN** 返回来源时保留原页签、相关文件选择及阅读位置，恢复触发入口焦点；目录打开时先返回正文
- **AND** 不关闭整个任务或切换对话
