# task-execution-monitor Specification

## Purpose

让用户在单个 Task 内核对任务合计与每个 Agent 的真实 Token、缓存用量，并按需读取有来源的上下文、执行与交付信息。统计保留执行归属和历史边界，使回传更新、暂停、重建和正常重启不会把同一消耗重复计算，也不会把未记录的数据显示成零。

## Requirements

### Requirement: Reported usage belongs to its actual task execution

系统 SHALL 保存能够确认归属的模型回传数值，包括未缓存输入、输出、缓存读取、缓存写入及可用的 Reasoning，并关联实际 Task、执行身份、来源身份和回传时间。统计 SHALL 覆盖当前执行的普通回复及会话正式记录中附带用量的压缩、摘要、缓存预热和嵌套模型消耗，同一份汇总与其内部重复表示 MUST NOT 重复入账。失败或中止调用已回传的有效用量 SHALL 保留。只有经过采集且可确认归属的数值才能成为统计，MUST NOT 以文字长度、Thinking 档位、当前模型设置或模型完成自述补造。

#### Scenario: Different agents report usage
- **WHEN** 同一 Task 的 TaskLead 和两个 Worker 分别回传模型用量
- **THEN** 每份数值归属实际执行者和该 Task，可以逐行查询
- **AND** 同名执行或使用相同模型的执行仍保持独立身份，不按显示名称合并

#### Scenario: Auxiliary model work consumes tokens
- **WHEN** 执行期间的压缩、摘要、缓存预热或嵌套模型结果形成带用量的正式会话记录
- **THEN** 已回传数值计入对应执行，而不是只统计最终回复
- **AND** 记录不因上下文被压缩或历史分支不再参与当前提示而从累计消耗中扣除

#### Scenario: A call fails after reporting consumption
- **WHEN** 一次失败或中止的调用保留了有效的回传用量
- **THEN** 这些数值仍计入对应执行
- **AND** 不把只有占位零值或没有回传依据的失败调用宣称为零消耗

### Requirement: Recorded usage is durable and idempotent across execution boundaries

已保存的用量 SHALL 在正常重启、Task 暂停、继续、完成及 Agent 替换后继续可读。同一来源记录重复被观察、查询或回放时 MUST 只计一次。重建 Agent SHALL 保留此前执行的记录，并只为新执行计入归属明确的新用量；MUST NOT 把已载入会话的历史总量重新归给新执行。升级前没有保存归属和用量的历史 SHALL 保持未知，本次不提供历史扫描补账或模型调用重放。异常中断后 SHALL 保留已提交事实并沿用原有中断语义，不宣称已恢复未知消耗或自动续跑。

#### Scenario: A source record is observed twice
- **WHEN** 同一用量来源先后在正常回传、调用收尾或重复通知中被观察
- **THEN** 执行累计与 Task 合计都只增加一次

#### Scenario: A task resumes using the saved conversation
- **WHEN** 已记录用量的 Task 正常重启后恢复，并在原会话基础上创建新的执行身份
- **THEN** 旧执行数值保持原归属，新执行只累计新的回传
- **AND** Task 合计等于两部分已记录值之和，不重复加入会话历史

#### Scenario: Existing history predates collection
- **WHEN** 升级后打开一个没有用量记录的旧 Task，或继续其会话产生新回传
- **THEN** 不根据旧消息或当前配置补造旧执行数字
- **AND** 新回传可从采集开始累积，其历史覆盖范围保持明确

### Requirement: Task totals reconcile with all participating executions

Task 统计 SHALL 包含归属本 Task 的全部 TaskLead 与 Worker 执行，包括运行中、已完成、已暂停、失败及已被替换的执行；MUST NOT 混入 Main 或其他 Task。全部输入 SHALL 等于未缓存输入加缓存读写，总 Token SHALL 等于全部输入加输出；Reasoning 已包含在输出中，不再加入总量。Task 数值 SHALL 由相同覆盖范围的逐执行数值求和。缓存命中率 SHALL 为总缓存读取除以总全部输入，MUST NOT 平均各执行的百分比。没有可计算输入时 SHALL 保留不可计算状态。

#### Scenario: Completed members remain in the task total
- **WHEN** 一个 Worker 完成，另一个执行被替换，Task 仍继续运行
- **THEN** 这些执行的已记录消耗仍可逐行查看并计入任务合计
- **AND** 另一个 Task 或全局 Main 的用量不改变该合计

#### Scenario: Aggregate the agreed example
- **WHEN** 四个执行的总 Token 分别为 500000、1240000、500000、242000，全部输入合计为 2112000，缓存读取为 1740000，输出为 370000
- **THEN** 任务总量为 2482000，缓存命中率按 1740000 / 2112000 计算，显示一位小数时为 82.4%
- **AND** 额外回传的 Reasoning 分项不使总量再次增加

### Requirement: Availability distinguishes unknown partial pending and zero usage

监视查询 SHALL 区分尚未产生用量、正在等待首次回传、执行过但未记录、已记录数值以及记录不完整的情况。缺失字段 SHALL 保留未知；实际已回传的零分项 SHALL 保留 0。Reasoning 未提供或覆盖不完整时 SHALL 明确不可完整提供。Task 或单个执行仅有部分可确认回传时 SHALL 提供已记录数值及其不完整范围，MUST NOT 用零补齐缺失执行，也不得将已记录小计宣称为完整任务总量。

#### Scenario: A new call has not returned yet
- **WHEN** 新执行正在调用模型，但还没有正式回传用量
- **THEN** 查询表明正在等待回传，不制造 Token 增长或缓存命中率

#### Scenario: Cache reads are actually zero
- **WHEN** 有效回传包含正数输入和零缓存读取
- **THEN** 缓存读取为 0，命中率为 0%，不表示未记录

#### Scenario: Some executions lack history
- **WHEN** Task 同时包含有用量的执行与没有可确认用量的历史执行
- **THEN** 全部执行身份仍可见，能够确认的数值可核对
- **AND** 合计及缓存命中率明确对应已记录部分，缺失执行不按零处理

### Requirement: Context and execution detail retain their source and time boundary

系统 SHALL 为执行保存可用的上下文快照和采样时间，分别提供当前模型配置的窗口容量、占用估算及成功完成的压缩次数。缺少容量或占用、以及压缩后尚无新快照时 MUST 保留未知，不使用旧占用或零值冒充当前情况。各执行的上下文比例 MUST NOT 相加为 Task 比例。执行状态、模型及当前步骤 SHALL 使用实际执行和已有公开活动；经过时间 SHALL 明确基于该执行的生命周期、包含等待或暂停，不作为净活跃时长或并行执行时间之和。监视采样 MUST NOT 改写原生命周期时间或 Task 状态。

#### Scenario: Compaction invalidates the previous context measurement
- **WHEN** 某执行成功压缩，当前占用暂时未知，稍后新回传形成新快照
- **THEN** 成功压缩计数只增加一次，占用先保持未知再采用新快照
- **AND** 累计 Token 不因窗口缩短而减少，失败或取消的压缩不计为成功

#### Scenario: Inspect a finished execution
- **WHEN** 执行已经完成、暂停或被替换，用户之后打开监视信息
- **THEN** 展示其实际状态和最后保存的可用快照，时间边界可确认
- **AND** 不根据当前模型配置重写旧快照，不持续增加已结束执行的经过时间

### Requirement: Delivery detail is a read-only projection of task evidence

监视器 SHALL 按需提供能够确认属于该 Task 的变更文件相对路径、实际检查结果和验收状态。文件范围 SHALL 依据该 Task 的可信工作区差异与正式整合引用，并保留对应代码或工作区来源；MUST NOT 将目标分支并入的其他 Task 文件当作本 Task 修改。检查 SHALL 保留其代码版本和目标版本归属，有记录时区分交付版本及来源、候选、合并后阶段；待审、已授权、已应用和已完成分别按事实呈现。旧检查不能宣称当前代码已通过。缺少或无法确认某部分证据时 SHALL 单独标记不可提供，不影响已保存用量的读取。查询 MUST NOT 提交、批准、整合、归档、运行或改变验收结果。

#### Scenario: Inspect files after another task advanced the target branch
- **WHEN** 本 Task 已整合，而目标分支同时包含另一个 Task 的独立文件修改
- **THEN** 只列出能由本 Task 的差异与整合记录确认的路径
- **AND** 不直接将旧任务起点到合并后仓库状态的全部差异作为本 Task 修改

#### Scenario: Existing check evidence is older than current changes
- **WHEN** 已有成功检查绑定较早代码版本，随后 Task 又产生修改
- **THEN** 监视器保留检查的真实结果与版本，不宣称新代码已经通过
- **AND** Task 的验收状态继续由正式交付规则决定

#### Scenario: A workspace is unavailable
- **WHEN** 无法读取工作区或确认文件边界，但用量和部分检查已保存
- **THEN** 用量和可确认检查仍可读，文件清单明确不可提供
- **AND** 不虚构文件清单或因查看而重建工作区

#### Scenario: Distinguish phases even on the same commit
- **WHEN** 同一提交的候选行为检查通过，实际合入后验证未执行或失败
- **THEN** 工程详情准确分别呈现候选结果、已知整合状态和缺失或失败的复验，不把候选通过解释为完成
- **AND** 旧记录无阶段时不补造，既有用量、执行归属、资料及唯一运行详情入口保持不变

### Requirement: Monitor queries and live updates preserve public task boundaries

系统 SHALL 提供按 Task 读取监视结果的只读查询 `GET /api/tasks/:id/monitor`，沿用已有本地访问约束和目标校验。数字保存后 SHALL 通过现有实时通道使已打开的对应监视器刷新，不要求手动刷新，也不等待整个 Task 结束。未发生回传时 MUST NOT 制造用量事件。查询和通知 SHALL 仅包含允许公开的数值、身份、时间和证据元数据，MUST NOT 输出原始私有会话、压缩摘要、私有推理正文或凭据。存储、网络或目标错误 MUST 如实反馈，不作为成功的零值或“未记录”返回。

#### Scenario: Receive usage while the task is still running
- **WHEN** 某 Agent 的一次模型调用已正式回传用量，Task 仍在执行
- **THEN** 对应监视查询与已打开视图可获得更新后的任务和 Agent 数值
- **AND** 其他 Task 的数字不变，旧日志和消息不会新增监视噪声或触发提醒

#### Scenario: A read request has an invalid target or storage fails
- **WHEN** 请求目标不存在、来源不被允许，或监视数据实际读取失败
- **THEN** 返回相应真实错误，不返回伪造的成功统计
- **AND** 不创建 Task、不调用模型、不执行工程写操作

#### Scenario: Report counts alongside private model activity
- **WHEN** 模型同时产生 Token 计数与私有推理或内部会话记录
- **THEN** 只公开允许的数字与元数据，正文和凭据不进入监视查询、通知或公开日志

### Requirement: Task run details are accessed through a single dialog

TaskDetails SHALL 在任务顶部累计运行时长旁仅提供一个纯波形图标的「运行详情」任务级入口，任务、团队、验收及正文阅读时均可用；打开前除可见团队轻量摘要外不显示或预取用量及资料分区。激活 SHALL 打开既有 Dialog，不替换任务内容、日志或验收。弹窗保持既有布局，顶部入口默认打开「Token 用量」，另提供「执行与交付」和「使用的资料」。Worker 主体 SHALL 在同一弹窗的「执行与交付」定位所选执行，按需读取完整公开分工和该执行明细。沿用既有 Token 统计口径、覆盖与精确值、Agent 上下文、步骤耗时、公开执行记录及交付证据，不改验收判定。固定文案 SHALL 提供简中与英文。

#### Scenario: Identify the single task-level action
- **WHEN** 用户在任一页签查看时长，包括「尚未开始」或「未记录」，悬停或聚焦旁边的波形按钮
- **THEN** 入口具有对应语言的「运行详情」可访问名称和提示、可见键盘焦点及足够的点按热区，不并排显示按钮文字；可用键盘、鼠标或触屏单独打开，不与计时说明混淆

#### Scenario: Switch panels and return focus
- **WHEN** 用户在任务、团队或验收页，包括已打开目标、资料或日志正文时，打开运行详情、通过键盘切页、再关闭或按 Escape
- **THEN** 弹窗宽度在切页和空态间不变，最大 1000 CSS px 且两侧各留至少 16px，在 360px 下无横向溢出
- **AND** 关闭仅退出此窗口，焦点回到实际触发入口；原页签、所选资料或记录、成员列表位置、日志筛选、展开和阅读位置保留，验收版本及对话状态不被重置

#### Scenario: Distinguish unavailable and absent data
- **WHEN** 分区加载、查询失败、或成功但没有记录
- **THEN** 分别显示对应状态；记忆与 Skills 的读取失败互不影响，不以零或通过代替缺失的执行证据

### Requirement: Used Skills show durable task-scoped evidence
运行详情 SHALL 仅记录归属于当前任务和具体 TaskLead／Worker 的三类证据：用户显式引用且正文实际传入、TaskLead 委派的正文实际传入 Worker、Agent 成功读取主说明。仅配置或可用、仅在工具参数中点名、未传入引用、失败读取及 Main 记录 SHALL 不计。证据表明资料已传入或被读取。运行详情 SHALL 按实际接收的 Worker 标明“TaskLead 委派传入”。公开分工摘要与系统生成的委派日志 SHALL 仅披露分工及所指定 Skill 的标识信息，主说明正文属于模型输入。

#### Scenario: Inspect persisted evidence
- **WHEN** 用户刷新后查看有证据的任务资料页签
- **THEN** Skill 按组默认折叠，摘要显示名称、来源、涉及人数和最近时间；展开显示按时间排列的成员、来源和时间

#### Scenario: No recorded usage
- **WHEN** 查看旧任务未采集数据或支持采集的新任务没有记录
- **THEN** 区分两个状态，不从设置或旧记录推断、不回填

#### Scenario: Attribute accepted materials to the receiving Worker
- **WHEN** TaskLead 为两个 Worker 分别发起委派，仅第一个 Worker 的 SDK 会话接受了带 A 正文的分工输入，随后该 Worker 的模型调用报错
- **THEN** 资料记录仍显示该 Worker、A 和“TaskLead 委派传入”，第二个 Worker 没有这一记录，用户引用和主动读取的历史来源仍按原意展示
- **AND** 同一输入的重复 ID 或重复事件只产生一条该 Skill 的委派传入记录

#### Scenario: Cancel before the SDK accepts the input
- **WHEN** Runtime 已读取指定的 Skill，但 Worker 会话在接受该输入前中止
- **THEN** 该 Worker 没有对应的委派传入记录，公开分工摘要与系统生成的委派日志中也没有附入该主说明正文

### Requirement: Model attempt diagnostics are attributable without token reports

任务监视查询和任务导出的监视文件 SHALL 按实际 TaskLead、Worker 执行提供新采集的模型尝试记录。每次尝试可核对身份、用途、开始、首个有效进展、最后有效进展及类别、结束、经过时长、结束原因和可确认的重试关系。HTTP 503 等待与压缩应有可区分的时间边界。缺失信息 MUST 保持未知，失败或未回传用量不丢弃时间记录，诊断不改变 Token 统计及 Task 累计执行时长。

#### Scenario: A failed attempt reports no usable usage
- **WHEN** 一个 Worker 收到部分工具参数后断连，未回传可用 Token，随后在同一执行中成功重试
- **THEN** 监视查询能区分两次尝试与中间的等待，失败尝试保留最后进展类别和断连原因，用量只统计有依据的数值
- **AND** 导出与查询的已结束记录可按相同标识对齐，重复读取不新增记录

#### Scenario: Concurrent workers and compaction
- **WHEN** TaskLead 正在压缩上下文，一个 Worker 在接收模型响应，另一个 Worker 在等待 HTTP 503 恢复
- **THEN** 三类活动按各自执行和实际时段区分，不将压缩内的请求或重叠执行再次累加为任务时长
- **AND** 只有压缩结束且成功的记录计入既有成功压缩次数

### Requirement: Stream timing preserves history and disclosure boundaries

模型耗时诊断 SHALL 仅提供必要的标识、计数、时间和受控分类。MUST NOT 保存到诊断或通过诊断输出提示词、正文、工具参数、推理内容、请求头、凭据或上游原始错误。仅允许读取当前项目目标任务的数据，沿用其历史及彻底删除边界。

#### Scenario: Inspect history after a restart
- **WHEN** 用户重新打开一个有已完成尝试和异常中断尝试的任务
- **THEN** 已结束记录保留，无法确认结束的尝试标明不完整，不将停服时长计入也不声称仍在执行
- **AND** 未采集此信息的旧执行标为无记录，不推算首个进展或失败次数

#### Scenario: Inspect or remove sensitive diagnostics
- **WHEN** 上游错误含请求正文和私有数据，用户读取监视结果并导出任务
- **THEN** 新增诊断仅提供受控分类与数值，其他项目、Main 及连接测试记录均不可见
- **AND** 普通删除保留记录，彻底删除任务后不能再查询或从迟到通知恢复记录

### Requirement: Current activity follows the lifetime of real operations

每次执行 SHALL 根据可确认的工具起止、模型请求与有效生成进展、重试等待、压缩、提交与生命周期事件独立展示当前动作及最近真实活动时间。动作只公开安全分类和可确认的安全目标，不显示原始参数、私有推理、内部指令、凭据或未知工具原文。长时间无进展只作轻提示，不从静默、网络连接或界面计时推断失败。终态结束进行时，经过时间冻结在真实结束边界。

#### Scenario: Finish concurrent actions in reverse order
- **WHEN** 两个工具同时运行，后启动的先结束，随后重复收到该结束事件
- **THEN** 仍显示未结束的工具；全部结束后不再将其显示为正在执行，迟到通知不能复活已结束的执行

#### Scenario: Distinguish waiting from inactivity
- **WHEN** 模型尚未首个有效进展、正在生成、503 或 SDK 退避、压缩、长工具运行、无已知动作或前端断线
- **THEN** 分别按已知事实标记，不用心跳、查询、刷新或重连时间替代最近事实；仅有提交或结算证据时不虚构仍在运行的步骤

### Requirement: Execution cache hit rates require trustworthy coverage

执行级命中率 SHALL 以该执行生命周期内去重后的 Σ缓存读 / Σ(未缓存输入 + 缓存读 + 缓存写) × 100% 计算，不平均单次百分比、不混入输出或其他执行。仅在输入覆盖完整可靠且分母为正时展示数值。此规则不改变项目用量账本和任务已有覆盖说明。

#### Scenario: Reconcile different requests
- **WHEN** 同一执行两次可确认的输入三元组分别为 (10,90,0) 和 (800,0,100)，第一份被重放
- **THEN** 命中率为 9%，并行同名执行不参与计算

#### Scenario: Zero is not a substitute for absent data
- **WHEN** 全部输入为正且可靠确认无缓存读，或只有适配器缺省的零、覆盖不全、无有效输入
- **THEN** 仅前者显示 0%，其余显示 —，缓存写入的子项不重复计入

### Requirement: Visible teams use a lightweight task projection

仅可见团队 SHALL 按当前 Task 获取只读轻量摘要，通过已有实时通道局部更新，合并高频进展。摘要不反复读取完整监视历史、资料或 Git 交付证据。不得逐成员高频轮询、逐 Token 重绘整页或为此新增遥测系统和模型请求。读取与通知 SHALL 受既有任务、执行、项目和公开范围约束。

#### Scenario: Recover beyond the visible event window
- **WHEN** 刷新、切换 Task 或断线重连，随后旧请求迟到
- **THEN** 仅恢复对应 Task 最新成员、动作和指标，不依赖最近日志全部在场；终态不倒退、用量不重复，读取失败不显示为无记录

### Requirement: Exported work events distinguish scheduling waits

当前 Task 的导出 SHALL 为新增采集的分工提供可按目标版本和分工 ID 对齐的调度事实，能够区分受理、等待依赖、写入范围阻塞、等待执行槽位、取得占用、实际开工与最终结算。有执行后 SHALL 能关联其执行身份。仅记录可确认的时间边界、身份和受控原因，MUST NOT 从历史缺口补造耗时或通过诊断输出私有输入、工具参数、凭据和推理内容。

#### Scenario: A dependent waits for both a path and a slot
- **WHEN** 同一分工先等前置，随后写入路径被占用，路径可用时仍无空槽，取得槽位后再初始化
- **THEN** 导出能够按发生顺序还原各段，依赖已满足后的等待不包含初始化，同一段时间只归入一个主要等待原因
- **AND** 在前置已完成后才登记的分工从本项受理起算，本项登记前的时间不计作排队

#### Scenario: An assignment never starts
- **WHEN** 排队分工被撤销或受阻，或执行槽位已预约但初始化失败
- **THEN** 分工保留可确认的调度边界和终止原因，不能把获得预约报告成 Worker 实际开工，也不虚构执行身份或用量

#### Scenario: History lacks a timing boundary
- **WHEN** 导出旧版分工、异常中断或采集不完整的记录
- **THEN** 缺失时段可识别为未知，不能按零补齐、把停服时长算成等待或改变原任务累计时长

### Requirement: Task run details show the declared strategy and actual implementation team

系统 SHALL 通过现有任务监视查询和实时刷新，在「运行详情」的「执行与交付」展示当前目标版本的 `executionStrategy` 及 `strategyReason`。仅展示可公开的简短业务依据，保留 Agent 原文，固定文案使用中英文资源。Multi 的人数 SHALL 按本版已实际开工的实施 Worker 执行身份去重累计，不包含排队、初始化未开工、临时验收检查或其他版本。策略、实施人数和并发峰值各依自身记录，MUST NOT 相互推断。

#### Scenario: See why a lead is implementing alone
- **WHEN** TaskLead 选择 Single，用户正在查看执行与交付
- **THEN** 同一窗口刷新并显示 SINGLE 和本次公开理由，即使尚无 Token 用量或 Worker，也不要求打开成员明细
- **AND** 在窄屏或切换语言时理由可换行，原页签、键盘操作与关闭后的焦点返回保持不变

#### Scenario: Count only real starts
- **WHEN** Multi 已登记三个分工，先后有两个不同的实施 Worker 实际开工，其中一个已结束，第三个仍在等待
- **THEN** 用户看到 MULTI、两名已参与的 Worker 和本次理由，即使两人执行时间没有重叠也不将人数描述为并发峰值
- **AND** 决策已记录但尚无实际开工时，仍可见策略，不预报计划人数

#### Scenario: Reopen a task without a decision
- **WHEN** 历史任务缺少策略证据，或新目标尚未决定策略，用户刷新、重连或重新打开详情
- **THEN** 当前版本不显示臆测的策略或理由，不沿用旧版本决定，原有执行记录与交付证据仍可查看
- **AND** 查询失败沿用既有错误反馈，私有推理、内部提示、原始工具参数及凭据不进入公开依据
