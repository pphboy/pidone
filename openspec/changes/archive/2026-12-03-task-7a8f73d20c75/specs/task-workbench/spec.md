## MODIFIED Requirements

### Requirement: Evolution remains usable with absent or changing history

看板 MUST NOT 在任务演进打开前主动请求演进历史。演进视图 SHALL 读取真实任务和版本记录；打开视图以及已有实时通道收到相关任务状态、版本或交付变化后，视图 SHALL 更新相应内容，不依赖用户刷新页面。尚未取得起点或没有实际更新的 Task SHALL 在同一可平移、缩放、适应的画布中以独立任务卡显示并打开详情，不虚构更新、占位轨道或连线。任务工作区缺失、版本引用不可读取或读取失败时，系统 MUST 如实提示受影响的历史不可用，不把缺失数据显示为正常空记录或捏造来源；仍可读取的任务详情与其他历史 SHALL 保持可访问。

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
- **THEN** 该任务以独立卡出现在同一画布，状态与看板一致，且可以直接打开现有详情
- **AND** 不为其安排假的起点、更新或交付结果

#### Scenario: A relevant task changes while the graph is open
- **WHEN** 既有实时通道报告新任务、任务状态、实际版本引用或交付结果发生变化
- **THEN** 演进视图更新真实卡片和可确认的开发路径，任务身份和画布查看位置保持稳定

#### Scenario: One task history cannot be reconstructed
- **WHEN** 某 Task 的工作区或版本引用无法读取，不能确认部分历史
- **THEN** 视图指出该任务相关历史暂不可用，保留任务真实状态与详情入口，不绘制未经确认的连线
- **AND** 其他仍可读取的任务与历史继续显示

#### Scenario: Only standalone cards are available
- **WHEN** 有正式任务而没有可画轨道，包括历史读取失败
- **THEN** 画布可取景、平移、缩放、适应并直接打开任务详情，读取失败仍有提示，不显示独立任务列表。

### Requirement: 演进图区分执行状态和公开输出

任务演进 SHALL 使用共享主题区分清晰的项目主线与较轻的任务分轨，保持真实分出、并行与汇回。已开始实施且仍在执行的任务 SHALL 使用浅绿强调卡面、与标题同排的文字状态牌及缓慢呼吸的细边框；边框呼吸 SHALL 是唯一持续动效，同时执行的卡片 SHOULD 错峰，位置、尺寸及状态文字保持稳定。待开始、暂停中、已暂停和终态 SHALL 保持静止。断线、关闭演进或启用减少动态效果 SHALL 停止演进动效；恢复时 MUST NOT 补播历史输出。

真实新公开 Worker 输出 SHALL 只向对应卡片提供复用看板 Header 像素头像的轻跳反馈和最新可见日志。头像与日志 SHALL 并排位于标题下方，且无真实公开输出时不虚构头像或日志。单行日志 MUST 固定高度、超长省略，不改变画布位置或卡片布局；完整日志仍由该卡片打开原有任务详情。未知来源 MUST NOT 被当成 Worker。首次打开与重开 SHALL 静态显示已有的最新合格公开 Worker 输出（如有），不播放历史反馈。高频输出 SHALL 合并为最新行，不排队播放、触发演进请求、Git 读取或拓扑重算；视图关闭时不执行演进专属动画或渲染。实现 SHALL 复用既有实时通道且不新增轮询、每卡请求或全量日志加载。

#### Scenario: 实施任务具有真实分轨
- **WHEN** 用户查看实时连接中的任务演进，任务已开始实施且仍在执行
- **THEN** 有轨和无轨卡片均只在边框轻呼吸，其他非执行任务保持静止

#### Scenario: 执行任务没有轨道或连接断开
- **WHEN** 实施任务没有真实可画轨道，或视图断线、关闭、开启减少动态效果
- **THEN** 不虚构轨道；适用的状态和日志保持静态可读，恢复实时显示不补播旧输出

#### Scenario: 多个 Worker 实时产生输出
- **WHEN** 一个任务中的已知 Worker 连续产生公开输出
- **THEN** 仅相应任务卡片合并更新一行日志和头像反馈，不移动卡片、不重置边框节奏、不刷新历史，仍可进入完整详情

#### Scenario: Show existing output without replay
- **WHEN** 用户打开或重开已有合格公开 Worker 输出的演进图
- **THEN** 最新行与真实 Worker 头像静态可见，只有正常实时通道收到的新合格输出才触发相应卡片反馈

### Requirement: Evolution lays out relationships at readable local scale

任务演进 SHALL 在一张图内按真实拓扑和标牌所需空间排布，使用连续深色项目成果主线及较轻分轨；连续无关系变化的更新 MAY 聚合为可读水平段，但 MUST 保留真实分出、汇回、跨轨关系及已汇与其后真实未汇更新的区别。缺失不得补成边；有可核实的部分保留且指明缺失，没有可画更新或可信起点的任务以独立卡进入既有详情，不分配空轨。

#### Scenario: Overlapping and repeated paths
- **WHEN** 多个任务同源或轨道范围发生重叠
- **THEN** 同源在真实接点分出，各轨可分别追至真实汇回或末端，重叠避让，非重叠且不碰撞可复用轨道
- **AND** 连接平滑且保留水平段，不为每次内部更新拉开间距

#### Scenario: Task badges sit against their track
- **WHEN** 显示已汇和未汇任务
- **THEN** 已汇轨优先在主线上方，标牌贴水平段上方；未汇轨优先在下方，水平端点优先抵标牌左缘且不穿卡，真实连接及避让优先
- **AND** 无合格静态输出的卡只显示标题与状态，有合格输出保留；执行卡保留固定高度日志位，仅真实内容显示头像与文本，不影响排布

#### Scenario: Cold open with recent same-source deliveries
- **WHEN** 无实施任务且最近成果区段含最新同源双分轨
- **THEN** 1280×800 普通窗口默认可读完整双牌、共同分岔、两处汇回与更早真实上下文
- **AND** 360×800 默认可读双牌和主线局部，不需先拖或缩且不撑宽页面

#### Scenario: Cold open with parallel execution
- **WHEN** 真实同源分轨中两项任务正在实施
- **THEN** 桌面普通窗口默认可读主线、共起点的两条执行轨和完整标牌；360px 默认至少可读一张完整执行牌与相贴末段
- **AND** 只有未接入实施任务时初始视野优先显示独立执行卡

#### Scenario: Focus by real results rather than activity
- **WHEN** 首次打开且没有实施任务
- **THEN** 取景优先最近真实汇回，否则优先最近真实轨道，否则优先真实任务入口；消息或状态更新时间不构成汇回
- **AND** 定位后后台刷新、窗口模式切换、详情往返不重置视野，详情关闭恢复入口焦点；已有按需加载、错误、离线与活动契约保持

#### Scenario: First drawable update and confirmed integration
- **WHEN** 实时连接的画布在已有基线后确认任务首次出现可画更新或实际汇入
- **THEN** 分轨从确认的起点生长，暂停保留分轨；确认汇入时只展示真实汇回与相应主线变化，不能据此提前显示已交付
- **AND** 初次打开、重开、恢复连接、减少动态效果或刷新未变关系不补播；后台变化不重置视口、缩放或焦点。
