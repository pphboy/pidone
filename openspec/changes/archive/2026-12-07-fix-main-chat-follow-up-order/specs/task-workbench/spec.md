# Main Chat 消息顺序

## ADDED Requirements

### Requirement: Main Chat presents replies at their actual input position

Main Chat SHALL 在发送得到接受后立即按接受顺序独立展示每条用户消息。每段公开助手文本 SHALL 位于其实际取入的最后一条用户消息之后、下一条普通用户消息之前。流式增量、完成事件和历史读取 SHALL 就地更新同一段回复；关联相同输入的多个文本段按生成顺序展示。刷新或切回时 SHALL 保留已保存消息的展示次序、真实时间、附件和归属。

#### Scenario: Keep the preceding reply in place while additions arrive

- **WHEN** Main 正在回答 A，用户连续发出 B、C，当前模型调用尚未取入它们
- **THEN** B、C 各显示一次，A 的回复继续在 A 与 B 之间更新
- **AND** Main 一起取入 B、C 后，综合回复出现在 C 下方；其完成时原气泡就地显示最终正文与对应动态

#### Scenario: Reopen the same history

- **WHEN** 用户在上述回复完成后刷新页面，或打开另一会话再返回
- **THEN** 原会话仍依次显示 A、针对 A 的回复、B、C、综合回复，每条仅出现一次；另一会话没有这些消息

#### Scenario: Reconnect while a reply contains a registered credential

- **WHEN** 一个已登记的服务端凭据跨多个文本增量出现在回复中，用户在生成期间重新连接，随后查看已保存的回复
- **THEN** 实时输出、重连快照与历史正文中的该值均显示为 `[REDACTED]`，其余正文保留在同一条回复中

#### Scenario: Execution completion and replay use the public reply text

- **WHEN** 助手回复包含已登记凭据，浏览器收到执行完成事件或重新连接后读取旧版执行事件
- **THEN** 公开执行结果中的凭据也显示为 `[REDACTED]`，保留正常结果文本、执行身份和事件顺序

#### Scenario: A later correction arrives after generation started

- **WHEN** Main 开始结合 A、B 生成后，用户发送 C「刚才说的头像先别加」
- **THEN** 已开始的回复留在 B 与 C 之间，读到 C 后产生的回复显示在 C 之后，用户可以分辨哪一段已纳入更正

### Requirement: Main chat history uses only verifiable legacy reply associations

对缺少显式归属的旧 Main 会话，工作台 SHALL 在同会话已有 SDK 记录能唯一对应输入和回复时恢复该段位置。记录缺失、候选重复或先后关系无法确定时，相关消息 SHALL 继续按原有历史顺序可读。恢复展示顺序 MUST 保留消息原文、身份、时间和附件。

#### Scenario: Recover an unambiguous historical reply

- **WHEN** 历史中一条旧回复排在较新的用户消息后，而 SDK 会话中能唯一确认该回复及其实际取入的较早输入
- **THEN** 打开和重新打开该会话时，这段回复都展示在实际输入之后、较新用户消息之前

#### Scenario: Preserve history with insufficient evidence

- **WHEN** 旧会话缺少对应的 SDK 记录，或两条相同内容的消息无法唯一对应到 SDK 输入
- **THEN** 有歧义的记录沿用原顺序并保留各自内容，不展示推测的回复关系

#### Scenario: Recover a legacy reply with identifiable attachments

- **WHEN** SDK 历史中的附件清单与同会话已保存消息及附件记录唯一对应，且助手回复也可唯一识别
- **THEN** 恢复该段回复位置；清单引用冲突或存在多个回复候选时继续沿用原序
