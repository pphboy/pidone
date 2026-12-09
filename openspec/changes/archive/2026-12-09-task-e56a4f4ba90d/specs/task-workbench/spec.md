## MODIFIED Requirements

### Requirement: Evolution represents actual related deliveries

独立任务演进视图 SHALL 以共享树形图展示项目成果、Task 的起点、实际更新和成果加入项目的关系。共享起点与更新 MUST 在同一图中连接。版本关系连线 MUST 依据真实版本的父节点，不按任务创建时间、任务关联或 Agent 层级推断；状态虚线 MUST NOT 被视为版本关系。已完成 Task 的关联后续任务不覆盖原交付记录，任务关联 MUST NOT 充当版本来源。普通日志 MUST NOT 被画为更新。交付标识 MUST 依据既有 Task 完成状态及交付结果，不能仅凭整合记录宣称已交付。

#### Scenario: A completed delivery receives an iteration
- **WHEN** Main 基于已完成 Task 明确并创建后续 Task
- **THEN** 视图展示两个任务及各自真实的开发路径与状态，用户可进入相应 Task 详情，原交付仍可查询
- **AND** 后续任务的起点根据实际版本来源连接，任务关联自身不生成版本连线

#### Scenario: Parallel tasks share a starting outcome
- **WHEN** 两个 Task 从同一个实际成果开始，在各自的工作区产生更新
- **THEN** 演进图展示同一个起点及两个任务各自的推进路径，更新次序符合真实父节点关系
- **AND** 不将两者画成互不相连的独立记录或误画成前后相继的任务

#### Scenario: A task result joins the project
- **WHEN** 某 Task 的实际修改已整合到项目，任务工作区随后跟随到整合后的版本
- **THEN** 演进图保留任务原有的更新路径，并正确展示其成果加入项目的位置
- **AND** 同时加入项目的其他任务更新不被错误归属为该 Task 自己的更新

#### Scenario: Integration is not yet a verified delivery
- **WHEN** Task 已有真实整合记录，但既有交付验证尚未完成
- **THEN** 视图可以展示实际发生的项目更新，但 Task 保持真实执行状态，不显示为已交付

#### Scenario: Public activity is not a saved update
- **WHEN** Task 产生公开文字、工具输出或 Worker 成员变化，但没有对应的实际版本更新
- **THEN** 任务详情继续显示这些活动，演进图不为它们伪造更新节点或增加更新次数

### Requirement: Evolution provides a canvas without update detail surfaces

演进图 SHALL 使用完整演进内容区展示树形关系，不预留右侧详情栏。画布 SHALL 用深色「项目成果」横线、平滑的真实分出与汇回轨道和贴轨的紧凑任务标牌呈现关系；路径与标牌 MUST NOT 相互遮挡。画布 MUST NOT 新增版本记录圆点、更新类别说明或记录数量；接卡的小接点不是版本节点。主路径 MAY 有简洁时间刻度，点击时间 MUST NOT 打开更新详情。任务标牌 SHALL 直接打开既有 Task 详情。

#### Scenario: Open the full canvas
- **WHEN** 用户打开任务演进
- **THEN** 画布占满演进内容区的可用宽度，没有“更新详情”或其他右侧详情栏

#### Scenario: Inspect the development path
- **WHEN** 用户浏览开发路径
- **THEN** 真实路径连续可见，没有额外的版本记录圆点、“界面改动/进度记录/资料归档”等文字或记录数量
- **AND** 主路径仅显示必要的时间刻度，点击时间不打开其他界面

#### Scenario: Read a single task at first glance
- **WHEN** 画布只有一条任务轨道
- **THEN** 主线、轨道和标牌组成紧凑画面，不为未占用的任务轨道预留空间

#### Scenario: Read parallel and sequential tasks together
- **WHEN** 多个任务有相同的实际起点、相互重叠的推进区间或前后相继的推进区间
- **THEN** 真实同源任务共用分岔位置，重叠路径分轨，不重叠路径在不遮挡标牌时复用轨道
- **AND** 后续任务从实际来源分出，状态及任务关联不构成分岔或汇回依据

#### Scenario: Read parallel paths without tracing through cards
- **WHEN** 画布有并行、汇回及尚未接入的任务
- **THEN** 深色主线与较轻分轨易于辨认，路径不穿过卡片；执行虚线与真实轨道可区分，未接入任务不伪造轨道

### Requirement: Evolution remains usable with absent or changing history

看板 MUST NOT 在打开演进前主动请求历史。演进 SHALL 读取真实任务和版本记录，打开时及既有通道报告相关任务状态、版本或交付变化后更新。无可信起点或实际更新的 Task SHALL 在同一可平移缩放的画布提供详情入口，不补造版本关系；执行虚线仅表示状态。无法读取工作区或版本引用时 SHALL 指明历史不可用，仍可打开任务详情并浏览可核实的历史。

首次读取且无可用结果时，正文 SHALL 仅显示轻量加载指示及本地化、可访问的状态文字，尊重减少动态效果，左栏仍可切换。MUST NOT 用等待冒充空历史或绘制临时任务卡、骨架、画布或缩放控件。结果可用后 SHALL 直接显示已取景的布局，不加人为延时；后台刷新 SHALL 保留已有视图。

#### Scenario: Load history only when opening Evolution
- **WHEN** 用户停留在看板且未打开任务演进
- **THEN** 不请求演进历史
- **AND** 打开任务演进时读取真实历史

#### Scenario: The initial history response is pending
- **WHEN** 项目已有任务且首次历史结果未返回
- **THEN** 正文仅显示「正在读取演进记录…」或对应翻译及轻量加载指示
- **AND** 结果返回后直接显示已正确取景的真实布局，不先绘制旧历史或临时卡片

#### Scenario: No task has been created
- **WHEN** 项目没有正式 Task
- **THEN** 演进视图展示真实空态并引导从 Main 开始，不载入原型示例任务

#### Scenario: A task has no recorded starting point
- **WHEN** 已创建的 Task 尚未获得实际起点
- **THEN** 同一画布显示其真实状态与详情入口，不为其安排假的起点、更新或交付结果
- **AND** 已开始实施且仍在执行时可用独立于版本关系的虚线接入卡片；其余状态没有执行虚线

#### Scenario: A relevant task changes while the graph is open
- **WHEN** 既有实时通道报告新任务、任务状态、实际版本引用或交付结果发生变化
- **THEN** 演进视图更新真实卡片和可确认的开发路径，任务身份和画布查看位置保持稳定

#### Scenario: One task history cannot be reconstructed
- **WHEN** 某 Task 的工作区或版本引用无法读取，不能确认部分历史
- **THEN** 视图指出该任务相关历史暂不可用，保留真实状态与详情入口，不把执行提示画成未经确认的版本连线
- **AND** 其他仍可读取的任务与历史继续显示

#### Scenario: Only standalone cards are available
- **WHEN** 有正式任务而没有可画轨道，包括历史读取失败
- **THEN** 同一画布仍可取景、平移、缩放、适应画布并打开任务详情，读取失败仍有提示
- **AND** 不显示单独列表，不伪造项目主线或起点；如有执行虚线，只使用接卡的局部提示线

### Requirement: Evolution canvas navigation works across supported viewports

桌面、360px 及 Chat 并排的演进画布 SHALL 支持平移、指针处缩放、适应画布及本地化的「回到最新」。每次进入的首个可见画布 SHALL 按末端工作或真实成果取景；「回到最新」SHALL 按当前数据复用该规则。浏览中，后台刷新、并排调宽及详情往返 MUST NOT 重置取景。图形溢出 SHALL 限制在画布内，卡片和控件 SHALL 有可访问名称及可见键盘焦点，状态 MUST NOT 只由颜色表达。

#### Scenario: Navigate a graph larger than the viewport
- **WHEN** 用户在桌面或 360px 窄屏查看超出当前画布范围的任务
- **THEN** 用户能平移或滚动到目标任务，使用缩放与适应画布，并打开对应的现有任务详情
- **AND** 整页没有被图形撑宽，执行中、暂停及已交付等状态有可读文字

#### Scenario: Zoom around the pointer
- **WHEN** 用户在画布内滚动鼠标滚轮
- **THEN** 画布围绕鼠标所指的位置放大或缩小，任务和更新的相对关系保持不变

#### Scenario: Compact evolution header
- **WHEN** 用户在桌面、360px 窄屏或与 Chat 并排时查看任务演进
- **THEN** 演进主区域保留本地化可访问名称，但画布上方不显示独立标题，也不预留标题行
- **AND** 全局项目顶栏、左栏入口及其选中标记、画布内「项目成果」标签保持不变

#### Scenario: Zoom controls float inside the canvas
- **WHEN** 用户打开、平移或缩放开发路径
- **THEN** 缩放控件位于画布左下角并保持可操作的位置，不随路径平移缩放
- **AND** 画布下方没有 Footer 或常驻操作说明

#### Scenario: Recent execution in long history
- **WHEN** 用户在桌面、360px 或 Chat 并排首次进入或从其他工作视图重开长历史的演进图，且有实施中任务
- **THEN** 首个可见画布已展示至少一张完整可读的末端工作卡及其接卡线，不需先平移或缩放，不先闪现旧历史
- **AND** 桌面在可读尺度下尽量同屏展示并行工作卡和附近真实轨道，其余从同一画布平移查看

#### Scenario: Browse history and return to latest
- **WHEN** 用户平移或缩放查看历史，之后收到后台更新、调整 Chat 并排宽度或开关任务详情
- **THEN** 不跳回末端，关闭详情保留位置、缩放和原卡片焦点
- **AND** 用户点击「回到最新」才显式复位到当前末端工作或真实成果

### Requirement: 演进图区分执行状态和公开输出

已开始实施且仍在执行的任务 SHALL 用共享主题的浅绿卡面和文字状态牌区分。实时连接且演进可见时，微光 SHALL 沿接卡线低亮度、缓慢移动，并行时错峰；光流是执行状态唯一的持续动效，不再使用边框呼吸。非执行状态 SHALL 无持续动效。断线、离开演进或启用减少动态效果时 SHALL 停光，状态保持可读，恢复不补播。

真实新公开 Worker 输出 SHALL 只更新对应卡片的像素头像轻跳与固定高度的最新单行日志，长文省略，无合格输出不虚构头像或日志，未知来源不当作 Worker。首次打开、重开及恢复连接 SHALL 静态呈现已有合格输出，不补播。高频输出 SHALL 合并为最新行，不改变卡位、排队、拉取历史或重算拓扑。隐藏时不执行演进专属动画或渲染；沿用既有实时通道，不新增轮询、每卡请求或全量日志加载。

#### Scenario: 实施任务具有真实分轨
- **WHEN** 用户查看实时连接的演进图，已开始实施且仍在执行的任务存在真实分轨
- **THEN** 微光沿抵达卡片左缘的线走向卡片，边框和卡片尺寸保持稳定，分出与汇回真实可见

#### Scenario: 执行任务没有轨道或连接断开
- **WHEN** 实施任务暂时没有真实可画轨道
- **THEN** 微光只沿该卡的执行虚线移动，不增加任何版本轨道或节点
- **AND** 断线、关闭、离开演进或开启减少动态效果时光流停止，适用的状态与日志静态可读，恢复不补播旧输出

#### Scenario: 多个 Worker 实时产生输出
- **WHEN** 一个任务中的已知 Worker 连续产生公开输出
- **THEN** 仅相应任务卡片合并更新一行日志和头像反馈，不移动卡片、不重启沿线光流、不刷新历史，仍可进入原有详情查看完整日志

#### Scenario: Show existing output without replay
- **WHEN** 用户打开或重开已有合格公开 Worker 输出的演进图
- **THEN** 最新行与真实 Worker 头像静态可见，只有正常实时通道收到的新合格输出才触发相应卡片反馈

### Requirement: Evolution lays out relationships at readable local scale

任务演进 SHALL 在同一画布按真实拓扑和标牌空间排布。可聚合无关系变化的连续更新，但 MUST 保留真实分出、汇回、跨轨关系和汇回后新增未汇更新。工作卡 SHALL 随画布位于对应轨道末端；无可画更新的执行卡 SHALL 位于演进末端，以状态虚线接卡，不占用真实分轨、不补造边。无真实轨道时 SHALL 保留任务入口，并如实提示历史缺失。

#### Scenario: Overlapping and repeated paths
- **WHEN** 多个任务同源或轨道范围发生重叠
- **THEN** 同源在真实接点分出，各轨可分别追至真实汇回或末端，重叠避让，非重叠且不碰撞可复用轨道
- **AND** 连接平滑且保留水平段，不为每次内部更新拉开间距

#### Scenario: Task badges sit against their track
- **WHEN** 显示已汇和未汇任务
- **THEN** 已汇轨优先在主线上方，历史标牌贴水平段上方；未汇轨优先在下方，水平端点优先抵标牌左缘且不穿卡，真实连接及避让优先
- **AND** 无合格静态输出的卡只显示标题与状态，有合格输出保留；执行卡保留固定高度日志位，仅真实内容显示头像与文本，不影响排布

#### Scenario: A running badge is an endpoint, not a floating list
- **WHEN** 用户查看或平移缩放有执行任务的图
- **THEN** 执行卡随画布移动，接卡线平滑抵达卡片左缘接点，不悬空、不穿卡；有轨卡接在本任务真实轨道末端
- **AND** 无可画更新的执行卡从可见演进末端用虚线接卡，清楚标为执行提示而不是版本关系，不暗示分出、汇回或交付；没有可信末端时只保留局部状态提示，不制造起点

#### Scenario: Cold open with recent same-source deliveries
- **WHEN** 无实施任务且最近成果区段含最新同源双分轨
- **THEN** 1280×800 普通窗口默认可读完整双牌、共同分岔、两处汇回与更早真实上下文
- **AND** 360×800 默认可读双牌和主线局部，不需先拖或缩且不撑宽页面

#### Scenario: Cold open with parallel execution
- **WHEN** 有多个正在实施的任务（同源真实分轨、有轨和无轨混合，或全无轨）
- **THEN** 桌面在保证可读时展示多张完整工作卡以及对应末端连线，同源真实轨道共同起点在可读范围内尽量保留
- **AND** 360px 至少完整显示一张工作卡及接卡处线段，其他工作卡可平移查看

#### Scenario: Focus by real results rather than activity
- **WHEN** 进入、重开或点击「回到最新」且没有实施任务
- **THEN** 取景优先最近真实汇回，否则优先最近真实轨道，否则优先真实任务入口；消息或状态更新时间不构成汇回
- **AND** 定位后后台刷新、窗口模式切换、详情往返不重置视野，详情关闭恢复入口焦点；已有按需加载、错误、离线与活动契约保持

#### Scenario: First drawable update and confirmed integration
- **WHEN** 实时连接的画布在已有基线后确认任务首次出现可画更新或实际汇入
- **THEN** 分轨从确认的起点生长，暂停保留分轨；确认汇入时只展示真实汇回与相应主线变化，不能据此提前显示已交付
- **AND** 初次打开、重开、恢复连接、减少动态效果或刷新未变关系不补播；后台变化不重置视口、缩放或焦点
