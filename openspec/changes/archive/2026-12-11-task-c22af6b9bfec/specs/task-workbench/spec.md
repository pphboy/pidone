# Spec Delta

## MODIFIED Requirements

### Requirement: Worker Team keeps member information readable

团队页 SHALL 直接显示同一任务的真实 TaskLead、Worker 执行记录及人数，保留历史成员。成员条 SHALL 依次显示 TaskLead、状态为 `running` 的 Worker、其他 Worker（`completed`、`paused`、`failed`），同组内沿用原执行记录顺序。成员卡单行排列，常显像素头像、状态标记、简称和已记录档位，不常显模型、时间或逐卡复制按钮。完整名称、状态和有记录的最近活动 SHALL 可通过悬停或聚焦辨认。只有成员条可以横向滚动；查看成员 MUST NOT 新开页面或扩大详情宽度。

#### Scenario: A long model name is displayed with the worker's level
- **WHEN** 历史执行记录包含长模型标识或长成员名，用户查看团队成员卡
- **THEN** 模型标识不占卡片空间，名称缩略不挡住状态及真实档位，悬停或聚焦可读完整名称；模型信息仍可从已有执行明细读取

#### Scenario: Select a member by execution identity
- **WHEN** 用户选择某位成员（包括同名成员）
- **THEN** 选中以执行 ID 为准，只筛选同一条日志，再次选择可恢复全部
- **AND** 选择成员后可从日志工具复制该成员 ID，不在每张卡常驻复制控件

#### Scenario: A large team is inspected alongside the running log
- **WHEN** 成员超出一行可见宽度，或用户在日志筛选器选择条外的成员
- **THEN** 可以在成员条横滚、翻页并查看可见范围及总人数；显式选择会定位对应卡片，已完成或暂停的执行仍可查
- **AND** 成员换组和更新不挤出日志区；不溢出时不显示多余翻页控件，无成员时不影响 Runtime 日志与运行详情访问

#### Scenario: A member receives a live update while the team is displayed
- **WHEN** 当前团队页收到能确认归属的真实新公开活动或执行状态更新
- **THEN** 只有对应的可见成员卡提供轻跳反馈；普通公开活动或不改变排序分组的更新不重排、不移动成员条或日志阅读位置；减少动态模式不播放反馈动画
- **AND** 首次打开、重开及切回团队不重播历史；未知身份或 Runtime 不使成员卡跳动

#### Scenario: Inspect active and historical members
- **WHEN** 用户打开含 TaskLead、执行和非活跃 Worker 的团队页，包括执行中 Worker 晚于历史 Worker 创建的情况
- **THEN** 按规定的三组顺序显示全部成员，无论最近一次输出时间如何；尚未结束的模型等待仍按真实 `running` 状态显示，不能因长时间无输出判定为不活跃
- **AND** 各组内部沿用原顺序；没有活跃 Worker 时直接显示负责人和历史成员，不增加空组占位

#### Scenario: Membership or execution status changes during review
- **WHEN** 团队通过现有实时更新接收新成员或 Worker 在执行与非活跃状态间变化
- **THEN** 成员条立即采用最新分组次序，不需要刷新；留在首组的用户看到新的首组排列，正横翻历史的用户不被自动拉回首组，翻页范围及总人数正确
- **AND** 成员选中、可用焦点仍对应同一执行 ID；日志筛选、列表与当前正文阅读上下文不因重排而改变，显式选择条外成员仍可定位
- **AND** 此排序仅作用于成员条，不改变筛选下拉顺序、看板成员、其他执行列表或日志顺序
