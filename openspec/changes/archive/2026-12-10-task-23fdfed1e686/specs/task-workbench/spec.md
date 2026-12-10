# Spec Delta

## MODIFIED Requirements

### Requirement: Live execution logs preserve public content boundaries

实时日志 MUST 使用所属 Task 中实际执行产生的公开内容，保留正确归属；MUST NOT 展示私有推理、原始私有会话历史或服务端凭据，也不把任务其他成员的私有上下文复制为日志。同一条正文的流式片段 SHALL 合并为一条记录，不再按片段逐行展示。正文 SHALL 按其在本轮的位置呈现：其后仍有工具调用的正文归为该工具步骤的「说明」，本轮收尾的正文为「公开消息」。单条异常长正文 SHALL 明确标记并默认折叠。历史记录 SHALL 继续可读，名称来源不足时 MUST 明确保留未知归属，不编造 Agent Name。

#### Scenario: An agent emits text and private reasoning
- **WHEN** 同一执行过程同时包含公开文字和私有推理事件
- **THEN** 只有公开文字及允许展示的执行事件进入 Task 日志

#### Scenario: One body of text streams in many fragments
- **WHEN** 同一条正文先后到达多个流式片段，或用户重新打开该 Task
- **THEN** 这些片段显示为一条记录，内容随输出增长就地更新，记录的时间与执行者不随片段数增加
- **AND** 团队页与任务页的日志看到同一份合并结果，筛选与回看行为保持不变

#### Scenario: Text precedes a tool call in the same turn
- **WHEN** 一次正文之后本轮还有工具调用
- **THEN** 该正文作为那个工具步骤的「说明」显示，默认两行并可展开全文，不标为「公开消息」
- **AND** 该步骤的命令或结果仍按原样显示，说明不替代动作本身

#### Scenario: Text closes the turn
- **WHEN** 一次正文之后本轮没有工具调用
- **THEN** 该正文标为「公开消息」，与该执行者的其它公开消息同层级
- **AND** 用户在流式过程中先看到中性的正文记录，判定到达后就地落定，不产生第二条重复记录

#### Scenario: A single body of text is abnormally long
- **WHEN** 同一条正文超过约定长度，或上游以长度截断结束
- **THEN** 该记录标为「模型输出异常长」并默认折叠，可展开查看原文与字符数
- **AND** 正常长度的长报告不被标记，私有推理仍不因长度而进入日志

#### Scenario: Read existing history after the update
- **WHEN** 用户打开更新前已有的 Task 记录
- **THEN** 原记录仍可展示，可从实际执行关联得到的名称正常显示；缺少依据的归属不被猜测为某个 Agent
- **AND** 缺少分类事实的旧正文按现有方式显示，不推断成「说明」

### Requirement: Home task cards display execution logs at their actual arrival rate

首页 Task 卡片 SHALL 在紧凑卡片的元信息与成员/检查项区域之间保留独立的单行执行日志，包含实际执行者的头像、名称、可读动作或最新公开输出摘要及事件发生时间。卡片 SHALL 随所属 Task 的真实公开事件到达而更新，无需打开详情或手动刷新，并在对应调用结束前显示已经产生的内容。同一动作的输出增量 SHALL 更新当前内容，新动作 SHALL 按实际发生顺序向上滚入；展示 MUST NOT 等待固定播放间隔、排队播放过时内容或循环播放旧日志。日志数量或内容长度 MUST NOT 使卡片持续增高；用户 SHALL 能从该卡片进入对应 Task 详情查看可用的完整公开记录。卡片 SHALL 沿用详情日志的正文合并与分类口径，正文归为步骤「说明」时不以「公开消息」呈现。

#### Scenario: Tool output reaches the home card before the command exits
- **WHEN** 用户只停留首页，一条仍在运行的命令先输出第一段内容，随后输出第二段内容
- **THEN** 所属 Task 卡片在命令退出前随两次公开输出到达而更新摘要，并保留正确的执行者和时间
- **AND** 不把内容等到调用完成后才一次性显示，也不增加固定的轮播等待时间

#### Scenario: A different agent starts the next action
- **WHEN** TaskLead 的公开动作之后出现另一个 Worker 的新动作
- **THEN** 新动作在该 Task 卡片的单行位置向上滚入，头像和名称随实际执行者切换
- **AND** 其他 Task 的日志和团队信息不受影响

#### Scenario: A narration streams before the next tool call
- **WHEN** 只停留在首页时某位执行者的正文片段陆续到达，随后本轮出现工具调用
- **THEN** 卡片单行日志随片段到达更新同一条内容，并在判定到达后以步骤「说明」呈现，不声称是公开消息
- **AND** 卡片高度、归列与其他 Task 的日志不受影响

#### Scenario: No new public output exists
- **WHEN** 执行暂时没有新公开内容，或 Task 已暂停、完成或失败
- **THEN** 卡片停留在最后可用的真实记录，不自行滚动或循环旧记录
- **AND** 尚无执行记录时显示真实空状态；之后实际到达的结束、失败或停止结果仍可如实显示

#### Scenario: Long or rapidly arriving output remains a compact preview
- **WHEN** 运行中的 Task 产生长输出或连续快速更新
- **THEN** 卡片保持单行可读摘要并跟随最新实际内容，不因等待旧动画或播放队列而落后于当前事实
- **AND** 用户进入同一 Task 详情后能读取对应的可用公开记录，不将单行截断视为删除记录
