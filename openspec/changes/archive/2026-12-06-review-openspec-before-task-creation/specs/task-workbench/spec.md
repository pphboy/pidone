# Spec Delta

## ADDED Requirements

### Requirement: Main Chat presents scope review before a task proposal

Main Chat SHALL 通过现有输入框接收新变更需求，在同一会话以范围卡显示 Explore 结论、范围边界及适用的任务拆分。范围卡 SHALL 提供「按此范围拟提案」。用户可继续用同一输入框反馈和调整范围。已确认范围及对应提案 SHALL 在原会话中可定位。

#### Scenario: Review a change request from the composer
- **WHEN** 用户发出一个项目变更需求，而 Main 已整理出范围结论
- **THEN** 原 Main Chat 出现可审阅的范围卡
- **AND** 点击「按此范围拟提案」后，会话记录首次确认并展示 Main 的拟提案进展，Task 看板不增加新任务

#### Scenario: Continue a conversation before authorizing creation
- **WHEN** 用户补充范围意见，或在等待评审时说「直接做吧」
- **THEN** 用户可在同一 Chat 继续讨论，并能定位到当前有效的评审入口

### Requirement: Proposal preview starts with the change's task checklist

Main Chat 的「查看提案」SHALL 打开同会话的居中弹窗。宽屏左侧 SHALL 列出当前 change 的适用规划工件目录，右侧显示所选工件的只读正文，默认选中任务追踪文件（默认 schema 为 `tasks.md`）。窄屏 SHALL 将目录置于正文上方。提案引用的原型 SHALL 在同一个弹窗提供带版本的试用入口；无引用时不显示该入口。目录、正文和原型 MUST 对应该提案的评审版本。

#### Scenario: Read the exact checklist and navigate current change files
- **WHEN** 用户打开一个可以评审的提案
- **THEN** 可直接阅读实际任务追踪文件，可从目录切换到同一 change 的规格或其他实际存在的适用工件
- **AND** 不从项目文件浏览器查文件，不以另写的改动或验收摘要替代工件正文

#### Scenario: Try the referenced prototype without issuing confirmation
- **WHEN** 一个提案明确引用某版原型，用户在同一弹窗试用其交互
- **THEN** 所选的版本可操作，演示操作不产生评审回答、创建请求或工程执行
- **AND** 使用既有原型隔离与取件规则

#### Scenario: Return to the conversation on desktop or narrow screens
- **WHEN** 用户用键盘选取目录条目、打开工件，或在 360px 窄屏关闭提案
- **THEN** 目录、预览和适用确认动作可达且不横向撑宽页面
- **AND** 「返回聊天」、关闭按钮或 Esc 回到发起会话并保留聊天草稿，焦点回到对应入口或输入框

## MODIFIED Requirements

### Requirement: Home task cards use compact equal-column presentation

看板 SHALL 保留待开始、进行中、已完成三个等宽列，按正式交付完成与首次实施开工事实归列，采用 A 的紧凑列与卡片间距。卡片 SHALL 保留完整可换行的任务标题、可复制 ID、明确状态、阶段、独立单行执行日志、最多三个真实 Worker 头像及额外人数、真实检查项数量和有依据的进度；有标签时 SHALL 按用户选定的标签布局 A，在标题下方、执行元信息上方增加独立标签行。ID、状态及阶段 SHALL 合并为紧凑元信息，日志下面的成员与检查项区域 SHALL 避免重复占行。卡片及其键盘入口 SHALL 继续打开同一任务详情；压缩布局 MUST NOT 删除日志、成员身份/模型/Thinking 提示或检查项数据，也不得通过全局缩小文字制造密度。

#### Scenario: Inspect long titles and real execution metadata
- **WHEN** 看板同时存在长标题、暂停/失败任务、多个 Worker 及长公开输出
- **THEN** 标题可换行，状态明确，日志保持单行，成员与检查项仍来自各自真实任务
- **AND** 长输出不会持续增加卡片高度，复制 ID 不误打开详情，卡片点击和键盘激活仍进入对应详情

#### Scenario: Scan empty or constrained columns
- **WHEN** 某一列没有任务，或左侧 Chat 占用空间后任务区不足以同时容纳三列
- **THEN** 空列展示简短真实提示，三列仍保持相同宽度规则，必要时只在看板内部横向滚动
- **AND** 任务工具、Chat 与页面本身不会因列宽或日志长度而横向溢出

#### Scenario: Planning is visible before implementation
- **WHEN** 用户从有效提案创建 Task，首个实施 Worker 尚未实际开工
- **THEN** Card 位于「待开始」，创建后即显示实际的 TODO 数量，阶段反映已就绪计划及真实启动进度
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

### Requirement: Goal confirmation shares the question surface and preserves execution semantics

新 Task SHALL 以 Chat 内嵌提案卡进入提案详情，卡片显示目标标题及已选普通参考材料。当前有效详情 SHALL 提供「返回聊天」和「创建任务」，并提示创建后自动开始执行。目标变更的候选确认 SHALL 使用与通用提问一致的内嵌框，保留目标标题、目标描述、验收条件、参考材料及对应确认和拒绝动作。确认或明确拒绝后，原会话 SHALL 展示相应结果。旧卡不能确认不同版本。

#### Scenario: Create a task from the unified confirmation surface
- **WHEN** 用户在当前有效提案详情点击「创建任务」
- **THEN** 会话记录执行确认，准备成功后显示所创建的 Task，原卡成为已处理记录
- **AND** 该 Task 使用所审计划及选定材料并自动调度，创建失败时在当前确认入口显示具体原因

#### Scenario: Decline a proposal or inspect an old card
- **WHEN** 用户在原会话明确暂不创建、拒绝目标变更，或回看已处理及被替换的提案
- **THEN** 用户能辨认已处理或失效状态，能回看旧工件，旧卡无法再次发起确认
- **AND** 返回聊天、普通方案确认和任务执行确认有明确区别

### Requirement: Task attachments are the primary entry for adopted prototypes

工作台 SHALL 在有原型引用的新 Task 提案详情或目标变更确认卡中展示选定方案、版本及可试用入口。确认后以 Task 详情的附件区作为主入口，列出标题、目录路径、更新时间、预览及导出。讨论 Card SHALL 提供同一目录的轻量预览和前往已关联 Task 的入口。没有原型时，工作台 MUST NOT 增加原型占位区、必填项或跳过操作。

#### Scenario: Confirm a different alternative from the default

- **WHEN** 用户比较 A/B 后指定 B，Main 提出含 B 的新 Task 或目标变更
- **THEN** 用户能在相应详情或确认卡打开 B 并一次确认执行；随后从 Task 详情或原 Card 的 B 入口可操作同一份文件，从 Card 可打开该 Task
- **AND** 只讨论或拒绝目标时仍可使用原 Card，且没有指向虚构 Task 的入口

#### Scenario: Ordinary task has no prototype controls

- **WHEN** 用户打开未引用原型的提案详情、目标变更确认卡或 Task 详情
- **THEN** 工件及已有普通附件按对应入口显示，页面没有空原型区、附加问题或执行前置动作
- **AND** 同一会话已展开时，视口外的历史原型卡只显示名称；进入可视区或主动预览才请求其资源
