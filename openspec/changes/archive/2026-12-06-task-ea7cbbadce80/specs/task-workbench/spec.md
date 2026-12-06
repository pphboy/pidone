# Spec Delta

## MODIFIED Requirements

### Requirement: The Messages panel prioritizes actionable cards above bounded history

「消息」面板 SHALL 由用户主动打开，按选定原型第 5 版先展示全部「待处理」，再展示同项目 Main 已保存的其余 `attention` 与 `completion` 消息（包括已处理的相应卡片）。各组时间倒序，按消息 ID 在两组间去重；历史首批有界，可继续加载较早消息。每行 SHALL 有语义图标、公开摘要、来源会话、状态文字和时间，整行可打开原消息；不设页签或代替原卡片的操作。读取中、空、失败和重试 SHALL 在面板内表达。待处理行 SHALL 按现有已读状态区分视觉与非视觉呈现，不以已读代替已处理。

#### Scenario: Recover older pending work alongside newer deliveries
- **WHEN** 未处理的老问题早于多批提醒或交付，且混有普通聊天、TaskLead / Worker、系统或日志记录
- **THEN** 老问题仍在首组，历史仅显示符合条件的 Main 记录；加载较早记录不会挤掉待处理、混入无关消息或重复展示同一消息
- **AND** 失效或已处理且符合历史条件的卡片可在最近消息中回查，不恢复操作

#### Scenario: Operate the panel with a keyboard or a narrow viewport
- **WHEN** 用户在桌面或 360px 视口用键盘打开面板、移动到条目或关闭
- **THEN** 开关、列表及适用的加载与重试动作均可达，焦点可见，Escape 或关闭按钮将焦点还给铃铛，页面不横向溢出
- **AND** 成功打开原消息时焦点进入原消息；读取失败时可就地重试，不将失败冒充空列表

#### Scenario: Distinguish unread actions from acknowledged pending actions
- **WHEN** 面板同时展示尚未标为已读与已标为已读的可操作待处理项，以及历史消息
- **THEN** 仅未读待处理行使用浅蓝整行底色和左侧短线；已读待处理行保持普通底色和正常文字对比度，两者均保留待处理状态和打开原卡的操作
- **AND** 简中与英文均提供非视觉未读状态，历史消息（含交付与纯重要提醒）保持原样，不标为已读或未读

#### Scenario: Update the unread row treatment without handling the source
- **WHEN** 用户在面板触发「全部标为已读」
- **THEN** 已读行立即取消未读高亮且不移位、不移除；原卡仍待处理，打开面板、关闭或跳转不自动改变已读状态
- **AND** 同一浏览器和访问地址刷新或重连后维持已读行样式；后到且仍可操作的未读消息显示高亮并点亮铃铛