# Spec Delta

## ADDED Requirements

### Requirement: Cached task details open promptly with large logs

用户激活 Card 后，Task 详情 SHALL 及时显示可操作的任务头、关闭入口及默认展开的最新执行日志，不因已有大量日志而先冻结页面。任务数据已取得时，详情 MUST NOT 等待新的查询完成才显示，也 MUST NOT 仅显示空面板、占位内容或要求再次操作才呈现已有最新记录。性能验收 SHALL 使用同机生产构建、1440×1000 视口、正常 CPU、预先取得的 500 条含长输出的公开日志；从激活卡片到任务头、关闭入口和最新日志共同可见的绘制机会，连续五次打开的中位数 SHALL 不超过 100ms。此预算不包含尚未取得数据时的网络等待。

#### Scenario: Open a cached task with a large log
- **WHEN** 看板已取得含 500 条公开日志及长输出的任务，用户按约定性能基准连续打开五次
- **THEN** 任务头、可操作的关闭入口和最新日志共同可见的延迟中位数不超过 100ms
- **AND** Todos 默认展开、Worker Team 默认折叠、执行日志默认展开，不能以折叠日志或隐藏最新内容达成预算

#### Scenario: A background refresh is slower than the cached view
- **WHEN** 用户打开已有缓存的任务，后台刷新尚未返回
- **THEN** 详情直接展示缓存中该任务的真实内容，不等待刷新才响应
- **AND** 刷新后的内容继续通过原有更新路径呈现，不切换到其他任务或清空已知日志

#### Scenario: The requested task has no cached data
- **WHEN** 用户打开尚未取得数据的任务
- **THEN** 详情展示原有读取反馈，取得数据后显示所选任务的最新记录；读取失败时保留真实错误反馈
- **AND** 不用其他任务内容填充，也不将网络等待计为缓存打开指标

### Requirement: Deferred log rendering preserves available content and interaction

执行日志按需呈现时，用户 SHALL 仍能在同一详情中滚动读取当前数据窗口内的全部可用公开记录、按执行成员筛选并展开单条完整内容。记录的身份、时间、顺序、公开内容边界和数量含义 MUST 保持原有规则。一次详情查看中，记录仅因移出视口而暂不呈现 MUST NOT 清除其展开选择；更新其他记录 MUST NOT 重置已有展开选择或撑开折叠项。打开、重新展开、切换成员筛选或收到新日志时 SHALL 继续定位最新匹配记录，不能通过取消原有实时跟随来换取性能。已有键盘操作、分区可见空间及共用详情的上下文 SHALL 保留。

#### Scenario: Read earlier records from the current window
- **WHEN** 用户打开大日志任务后向上滚动到当前窗口中的较早记录，并展开该条执行详情
- **THEN** 能读取该条可用的完整公开命令、消息、输出及执行归属，无需新的分页操作或另开页面
- **AND** 日志仍按旧在上、新在下排列，显示的记录总数不因当前可见范围而减少

#### Scenario: An expanded record leaves and returns to the viewport
- **WHEN** 用户展开一条记录，滚动到该条记录不再可见，再滚回该条记录，且它仍在当前数据窗口内
- **THEN** 该条记录保持展开，内容与原记录一致，其他折叠记录保持折叠
- **AND** 记录高度变化后相邻记录不重叠，正文仍能在原有区域内阅读

#### Scenario: New public output follows the latest record
- **WHEN** 已打开的任务在调用结束前收到公开日志或输出，或用户重新展开日志、切换执行成员筛选
- **THEN** 日志区自动显示最新匹配记录，折叠的日志区不会因新内容自行展开
- **AND** 已有展开选择保留，跟随只移动日志区域，不滚动整页或其他会话

#### Scenario: Filter and switch tasks without mixing content
- **WHEN** 用户按成员筛选日志、关闭详情并打开另一个任务
- **THEN** 筛选结果与数量依据完整的当前数据窗口；新任务使用自身的成员、记录和默认筛选
- **AND** 新任务及重开详情不继承上一轮查看的单条展开状态，执行者未知时仍使用原有未知归属提示

#### Scenario: Read and operate the log with the keyboard
- **WHEN** 用户聚焦日志区域，通过键盘滚动到较早记录并聚焦、展开或收起其执行详情
- **THEN** 可访问当前窗口内的记录和相应控件，已聚焦控件不会仅因按需呈现而消失并把焦点丢到页面其他位置
- **AND** Escape、详情关闭及关闭后的入口焦点恢复遵循原有行为

#### Scenario: Preserve the shared detail context on constrained viewports
- **WHEN** 用户在桌面或 360px 窄屏展开 Worker Team、调整视口，或打开再关闭“Token 与运行数据”
- **THEN** 日志区域保持可访问，记录不重叠、不撑宽页面，监视器关闭后保留原日志阅读位置与展开选择
- **AND** 从演进图进入同一详情并关闭时，仍返回原画布位置、缩放及任务入口焦点
