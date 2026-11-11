# Spec Delta

## ADDED Requirements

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
