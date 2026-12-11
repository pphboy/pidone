## MODIFIED Requirements

### Requirement: Execution log entries identify their actual agent

「团队」中的每条日志 SHALL 常显实际执行者的像素头像和名称、发生时间、可读的公开摘要，并随公开输出更新，不等调用结束。已确认执行者的头像与成员条和首页使用同一执行身份；Runtime 使用系统图标，未知身份使用中性占位。分类、完整公开命令、长输出、模型和执行 ID SHALL 在同一详情的阅读区按需显示。新输出不会自行打开或切换所读记录。日志行的悬停反馈 SHALL 不遮挡其他记录、不改变行尺寸或阅读选择；阅读器 SHALL 区分事件标题与原始命令。

#### Scenario: Multiple agents perform different actions
- **WHEN** TaskLead 委派工作，命名为 Frontend Developer 的 Worker 读取文件，另一个 Worker 执行测试
- **THEN** 各条日志分别显示实际执行者的头像、名称、时间和相应动作的公开摘要；打开正文后可辨认消息类型

#### Scenario: Runtime performs a system action
- **WHEN** Runtime 自身建立工作区或记录 Task 状态变化
- **THEN** 该日志显示 `Runtime` 及系统图标，不伪装成某个 Worker

#### Scenario: Existing history cannot identify its actor
- **WHEN** 一条历史执行日志缺少可确认的 Agent 身份
- **THEN** 界面显示中性占位和未知执行者说明，不关联猜测的成员头像或名称

#### Scenario: Execution details remain collapsed while output arrives
- **WHEN** 用户进入团队页，运行中的调用持续产生公开输出
- **THEN** 日志列表保持摘要，头像、名称、时间、动作和最新公开摘要仍可见并更新，不自动铺满长输出

#### Scenario: The user expands a log entry
- **WHEN** 用户主动打开某条日志的执行详情
- **THEN** 可读取该条可用的完整公开命令、输出、模型及执行 ID；更新其他日志不改变当前条目，私有推理和凭据仍不可见

#### Scenario: Hover or focus on an execution log row
- **WHEN** 用户指针悬停在长或短日志行，或用键盘聚焦该行
- **THEN** 行仍可辨认、可激活并保留可访问名称，聚焦时显示清晰焦点；悬停以柔和的圆角底色提示操作，选中行保持更明确的底色和左侧标记
- **AND** 不出现重复长文本浮层，不改变行尺寸、位置或阅读选择；启用减少动态效果时无需等待悬停过渡

#### Scenario: A long public command opens in the shared reader
- **WHEN** 用户打开含长公开命令的记录，或用上一条／下一条切换到该记录
- **THEN** 事件标题简短并本地化，不用完整命令作标题；原始命令在阅读器仅出现于独立等宽命令区，输出与说明、消息正文按区块区分
- **AND** 身份、时间、状态及适用的模型和执行 ID 仍可读取；长文本在桌面及窄屏不横向撑宽，可用原始内容及现有异常长提示不因排版改变而丢失
