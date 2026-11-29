## ADDED Requirements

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
