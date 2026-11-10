# Spec Delta

## ADDED Requirements

### Requirement: Messages retain an explicit purpose type

聊天消息 SHALL 包含独立于发送者 `role` 的 `type`，取值为 `normal`、`completion`、`attention`。`normal` 表示普通沟通或进展说明，`completion` 表示已验证交付，`attention` 表示重要提示或需要用户处理。类型 MUST 随消息保存并通过消息查询与实时消息事件一致提供；未指定类型的普通文本和升级前已有消息 SHALL 按 `normal` 处理。系统 MUST NOT 根据正文关键词推断类型。

#### Scenario: Read a typed message after restarting the server
- **WHEN** Main 已发送一条 `attention` 消息，随后 Server 重启，用户重新打开该会话
- **THEN** 消息保留原有内容、类型和会话归属

#### Scenario: Read an existing message without a purpose type
- **WHEN** 用户读取升级前的消息，或客户端收到缺少类型的旧消息事件
- **THEN** 该消息按 `normal` 处理，既有内容和成果引用仍可读取

### Requirement: Main can explicitly publish ordinary and attention messages

Main SHALL 能通过结构化发送方式指定 `normal` 或 `attention` 类型及公开正文，消息 MUST 绑定执行该发送动作的 Main 会话。Main 的普通文本回复 SHALL 默认为 `normal`，现有候选目标或目标变更确认消息 SHALL 使用 `attention`。已验证交付 SHALL 通过既有交付发布动作产生 `completion` 消息并保留成果链接、版本与验证证据；指定消息类型 MUST NOT 绕过任务完成验证或原会话归属校验。发送入口 MUST 校验类型和非空正文，且 MUST NOT 赋予 TaskLead 或 Worker 向 Main 会话发布提醒消息的权限。

#### Scenario: Main sends an important prompt without a completed task
- **WHEN** Main 在会话 A 将需要用户补充信息的消息显式发送为 `attention`
- **THEN** 会话 A 收到该类型的完整消息，无需先创建或完成一个 Task，其他会话不混入该正文

#### Scenario: Main sends a normal response containing the word completed
- **WHEN** Main 发布未指定类型的普通回复，正文包含“完成”等词语
- **THEN** 消息仍为 `normal`，正文措辞不会使其变成完成或需关注类型

#### Scenario: Main asks the user to confirm a candidate goal
- **WHEN** Main 发布现有的候选目标或运行中目标变更确认卡片
- **THEN** 卡片所在消息为 `attention`，实际任务创建或目标变更仍等待既有的用户确认

#### Scenario: Main publishes a verified delivery
- **WHEN** 发起会话的 Main 发布已通过既有完成检查的 Task 成果
- **THEN** 交付消息为 `completion` 并保留真实成果引用，再次发布同一交付不生成第二条交付消息

#### Scenario: A typed send request is invalid or bypasses delivery checks
- **WHEN** 发送动作指定未知类型、空白正文，或尝试将尚未完成或不属于当前发起会话的 Task 发布为已验证交付
- **THEN** 系统拒绝该动作，不新增对应消息，也不更改任务完成状态

### Requirement: Main message types determine browser alerts

当前页面开启提醒后，新到达的完整 Main assistant 消息为 `completion` 或 `attention` 时，系统 SHALL 申请显示一次系统通知并播放一次短提示音，以各项浏览器能力可用为前提。规则 SHALL 同样适用于前台、后台和当前未选中的 Main 会话。`normal`、用户消息、TaskLead / Worker 消息、系统或执行日志以及单独的任务完成事件 MUST NOT 触发该提醒。流式片段 MUST NOT 提前触发提醒。

#### Scenario: Three Main message types arrive
- **WHEN** 提醒已开启且浏览器通知与声音可用，Main 依次发送一条 `normal`、一条 `completion` 和一条 `attention` 完整新消息
- **THEN** 三条消息均可读取，其中后两条各显示一次系统通知并播放一次短提示音，普通消息保持安静

#### Scenario: Main is still generating a message
- **WHEN** 用户收到 Main 的多个流式文字片段，随后收到完整的 `attention` 消息
- **THEN** 流式生成期间不触发提醒，完整消息到达后才按其类型提醒一次

#### Scenario: A task delivery event and its Main report both arrive
- **WHEN** 同一次交付先产生任务完成事件，随后产生 Main 的 `completion` 消息
- **THEN** 仅 Main 消息触发一次提醒，不因两个事件重复响铃

#### Scenario: Execution activity arrives while alerts are enabled
- **WHEN** 用户消息、TaskLead 回复、Worker 输出或工具失败日志到达
- **THEN** 既有界面按实际内容更新，这些记录不触发 Main 消息提醒

### Requirement: Browser alerts do not repeat stored or replayed messages

提醒 SHALL 以当前页面实例接收的完整消息身份去重，同一条消息在该页面最多触发一次提醒。初始加载、刷新、会话切换和历史消息查询 MUST NOT 补发提醒；实时连接重连后重放已处理的消息 MUST NOT 再次通知或响铃。提醒关闭期间收到的消息 MUST NOT 在后来开启提醒时集中补发。

#### Scenario: A connection replays the same complete message
- **WHEN** 当前页面已处理一条 `attention` 消息，连接重连后再次收到同一消息
- **THEN** 聊天内容仍可正常更新，不再显示第二次通知或播放第二次声音

#### Scenario: The user opens history or refreshes the page
- **WHEN** 用户切换会话读取已有的完成和需关注消息，或刷新后重新获取这些记录
- **THEN** 消息与类型标签可见，不触发历史提醒

#### Scenario: The user enables alerts after receiving messages
- **WHEN** 提醒关闭期间已收到完成或需关注消息，用户随后开启提醒
- **THEN** 已收到的消息不补发通知；此后新到达的符合类型消息才触发提醒

### Requirement: Browser alert controls reflect notification and sound capability

工作台顶栏 SHALL 提供可键盘操作的“开启提醒 / 关闭提醒”控件。页面初次打开或刷新后 SHALL 默认关闭提醒，仅由用户点击开启时申请系统通知权限并启用声音、播放一次短试听。界面 MUST 分别如实反馈系统通知授权与声音是否可用。任一能力被拒绝、不支持或执行失败时，另一项可用能力 SHALL 继续按规则工作，聊天和 Task 执行 MUST 正常继续。关闭提醒 SHALL 停止此后消息的通知与提示音，不撤销历史消息或暂停任务。

#### Scenario: The user enables alerts for the first time
- **WHEN** 用户点击“开启提醒”并允许通知，浏览器允许声音播放
- **THEN** 界面显示通知和声音已启用，播放一次试听；此前页面加载本身未弹出通知权限请求

#### Scenario: Notification permission is denied
- **WHEN** 用户拒绝系统通知权限，但声音已成功启用
- **THEN** 界面显示通知未授权并指引在浏览器网站权限中调整，符合类型的新消息仍播放短提示音，完整正文仍保留在会话

#### Scenario: Sound is unavailable while notifications are allowed
- **WHEN** 浏览器通知已获授权，但声音被阻止、不受支持或无法播放
- **THEN** 界面如实显示声音不可用，符合类型的新消息仍申请显示系统通知，不把播放失败显示为成功

#### Scenario: The user disables alerts and later refreshes
- **WHEN** 用户关闭提醒，随后继续接收消息并刷新页面
- **THEN** 消息和任务继续更新，不播放提示音或申请显示新通知；刷新后控件仍需用户主动开启声音与提醒

### Requirement: Typed messages and notifications preserve conversation context

聊天 SHALL 为 `completion` 和 `attention` 分别显示可读的“已完成”“需关注”标签，不仅以颜色区分。系统通知 SHALL 包含所属 Main 会话名称、消息类型和公开正文摘要。消息到达时 MUST 保留用户当前会话；用户点击通知时 SHALL 尝试使工作台回到前台，并切换、展开该消息所属的 Main 会话以便阅读，保留各会话未发送草稿。通知内容 MUST 使用该消息的公开内容边界，不含私有推理或服务端凭据。

#### Scenario: A message arrives in another Main conversation
- **WHEN** 用户正在会话 B，发起任务的会话 A 收到 `completion` 消息
- **THEN** 通知展示会话 A 的名称、完成类型和结果摘要，当前会话仍为 B；点击通知后展开会话 A，交付成果仍可打开，两个会话各自的草稿保留

#### Scenario: The user reads typed messages without system notification permission
- **WHEN** 用户未授权系统通知并打开包含完成及需关注消息的会话
- **THEN** 完整正文与对应文字标签可读，消息仍属于原 Main 会话
