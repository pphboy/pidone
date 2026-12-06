## MODIFIED Requirements

### Requirement: The Messages bell indicates current Main actions

设置旁 SHALL 提供纯铃铛图标的「消息」入口，支持中英文提示、可访问名称和非视觉未读状态。当前项目任一 Main 会话有尚未标为已读、仍可操作的已保存结构化问题、任务提案或目标变更时，且仅在此时，铃铛 SHALL 显示单个无数字红点。消息面板标题栏关闭按钮旁 SHALL 提供纯双勾图标「全部标为已读」，无常驻文字；支持中英文悬停、键盘聚焦提示与可访问名称，无未读时不可执行。已读 SHALL 与原卡可操作状态独立。

#### Scenario: Miss an alert or disable notifications
- **WHEN** 普通提醒、交付与尚未标为已读且仍待答的 Main 问题已保存，但用户错过 Notify、拒绝权限或关闭提醒
- **THEN** 铃铛仍有红点，用户可主动打开面板回查；新到达的消息不切换当前会话或工作视图，也不自行打开面板、全局 Alert、Toast、横幅或弹窗
- **AND** 纯提醒与交付可回查但不参与未读，不触发红点；刷新后可回查真实待处理与历史，不补发 Notify 或提示音

#### Scenario: Reading does not resolve an action
- **WHEN** 多个 Main 会话有待处理卡片，用户打开、查看、关闭面板，从消息行或 Notify 跳转，或随后在原卡处理一项
- **THEN** 浏览、关闭和跳转不标记已读；原卡处理只移出相应待处理项，红点取决于剩余未读且仍可操作的事项
- **AND** 替换、撤回或失效的旧卡片不再计入待处理；只有依既有流程重新可操作的原卡才重新计入待处理，原卡已读状态不因刷新、重连或重取列表而丢失

#### Scenario: Acknowledge pending actions across Main sessions
- **WHEN** 用户点击或用键盘触发「全部标为已读」
- **THEN** 一次将当前工作台已知的该项目全部待处理事项标为已读，不弹二次确认；没有未读事项时红点熄灭，面板与待处理卡片保留，不回答、不接受、不拒绝任何原卡
- **AND** 此后到达的不同待处理事项仍是未读并重新亮点，不受前次操作影响

#### Scenario: Restore a saved acknowledgement
- **WHEN** 用户在同一浏览器和访问地址刷新工作台，或事件流重新连接并刷新数据
- **THEN** 有效的已读状态继续适用，未确认且仍可操作的事项仍显示红点；没有有效记录时，现有可操作事项视为未读
- **AND** 浏览器无法写入已读记录时，仅在当前页面生效，并在消息面板说明未能保存；不改变原卡状态
