# Spec Delta

## MODIFIED Requirements

### Requirement: Worker Team keeps member information readable
团队页 SHALL 直接显示同一任务的真实 TaskLead、Worker 执行记录及人数，保留历史成员。成员条 SHALL 依次显示 TaskLead、状态为 `running` 的 Worker、其他 Worker（`completed`、`paused`、`failed`），同组内沿用原执行记录顺序。每条执行 SHALL 在限高列表中只占一行，显示像素头像、名称、已记录档位、状态图标和文字、详情箭头，宽度允许且有记录时显示执行时长。行内 MUST NOT 常驻大块卡片底色、目标、活动、模型、资源指标、进度条、缺失字段占位或复制按钮。完整名称、状态和有记录的最近活动 SHALL 可通过悬停或聚焦辨认。成员主体、漏斗及翻页按钮在悬停或键盘聚焦时 SHALL 只显示各自对应的单一提示，提示显隐和切换 MUST NOT 改变成员列表布局、滚动范围、翻页状态或日志阅读位置。成员主体用于查看详情，独立漏斗仅切换日志筛选。成员列表与日志独立纵向滚动；查看成员 MUST NOT 新开页面或扩大详情宽度。

#### Scenario: A long model name is displayed with the worker's level
- **WHEN** 历史执行记录包含长模型标识或长成员名，用户查看团队成员行
- **THEN** 模型标识不占行内空间，名称缩略不挡住状态及真实档位，悬停或聚焦可读完整名称；模型信息仍可从已有执行明细读取
- **AND** `off` 如实显示，没有档位不占位；窄屏先让出时长空间，身份、图文状态和操作仍可辨认和使用

#### Scenario: Select a member by execution identity
- **WHEN** 用户通过独立漏斗或原下拉选择某位成员（包括同名成员）
- **THEN** 选中以执行 ID 为准，仅显示该执行日志，再点漏斗或选全部可取消，不打开详情
- **AND** 选择成员后可从日志工具复制该成员 ID，不在每行常驻复制控件

#### Scenario: Discover the independent filter without shifting the row
- **WHEN** 桌面用户悬停成员行、用键盘移入该行或移到其漏斗按钮
- **THEN** 漏斗从默认收起变为可见，不挤动名称和状态；已筛选行的漏斗以及触屏环境下各行的漏斗始终可见
- **AND** 漏斗与翻页等工具按钮只用图标，有可访问名称、悬停和聚焦提示、可见焦点和独立可操作的热区，漏斗可辨认是否选中

#### Scenario: Preview a member without making a short roster scrollable
- **GIVEN** 三名成员全部可见，列表无需滚动，第二名成员名称较长且有档位和最近活动记录
- **WHEN** 用户移入第二行、停留、跨到末行、移到漏斗再移出，或用 Tab 聚焦这些可见控件
- **THEN** 成员预览显示完整名称、档位、状态和最近活动，漏斗显示对应操作提示，均不叠加第二条提示
- **AND** 预览出现前后和切换期间不新增滚动条或翻页按钮，行内各列、相邻行与日志区位置保持不变

#### Scenario: Preview controls in an already scrolled roster
- **GIVEN** 成员列表已有滚动和翻页，用户正在回看日志
- **WHEN** 用户悬停或用键盘聚焦可见成员、漏斗及可用翻页按钮而不激活它们
- **THEN** 每个目标只显示对应提示，成员列和相邻行不位移，列表滚动范围、当前位置、翻页状态、日志筛选及阅读位置不因提示变化

#### Scenario: A large team is inspected alongside the running log
- **WHEN** 成员超出列表可见高度，或用户在日志筛选器选择条外的成员
- **THEN** 可以纵向滚动、翻页并查看总人数；显式选择会定位对应行，已完成或暂停的执行仍可查
- **AND** 成员换组和更新不挤出日志区；不溢出时不显示多余翻页控件，无成员时不影响 Runtime 日志与运行详情访问
- **AND** 对于 42 条执行记录，桌面抽屉及 360px 窄屏都能同时扫读多行并看到日志，成员行不折行，容器无横向溢出

#### Scenario: A member receives a live update while the team is displayed
- **WHEN** 当前团队页收到能确认归属的真实新公开活动或执行状态更新
- **THEN** 只有对应的可见成员行提供轻跳反馈；普通公开活动或不改变排序分组的更新不重排、不移动成员条或日志阅读位置；减少动态模式不播放反馈动画
- **AND** 首次打开、重开及切回团队不重播历史；未知身份或 Runtime 不使成员行跳动

#### Scenario: Inspect active and historical members
- **WHEN** 用户打开含 TaskLead、执行和非活跃 Worker 的团队页，包括执行中 Worker 晚于历史 Worker 创建的情况
- **THEN** 按规定的三组顺序显示全部成员，无论最近一次输出时间如何；尚未结束的模型等待仍按真实 `running` 状态显示，不能因长时间无输出判定为不活跃
- **AND** 各组内部沿用原顺序；没有活跃 Worker 时直接显示负责人和历史成员，不增加空组占位

#### Scenario: Membership or execution status changes during review
- **WHEN** 团队通过现有实时更新接收新成员或 Worker 在执行与非活跃状态间变化
- **THEN** 成员条立即采用最新分组次序，不需要刷新；留在首组的用户看到新的首组排列，正查看历史的用户不被自动拉回首组，阅读锚点及总人数正确
- **AND** 成员选中、可用焦点仍对应同一执行 ID；日志筛选、列表与当前正文阅读上下文不因重排而改变，显式选择条外成员仍可定位
- **AND** 此排序仅作用于成员条，不改变筛选下拉顺序、看板成员、其他执行列表或日志顺序
