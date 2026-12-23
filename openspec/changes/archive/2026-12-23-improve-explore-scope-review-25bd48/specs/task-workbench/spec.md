# Spec Delta

## MODIFIED Requirements

### Requirement: Main Chat presents scope review before a task proposal

Main Chat SHALL 通过现有输入框接收新变更需求，在同一会话以范围卡显示 Explore 结论、范围边界及适用的任务拆分。待确认范围卡 SHALL 在聊天内完整呈现正文，不折叠细节；区分主题、小节、段落、列表和强调。底栏 SHALL 提供「按此范围拟提案」并说明确认只让 Main 拟提案，不创建任务。用户可继续用同一输入框反馈和调整范围。已确认范围及对应提案 SHALL 在原会话中可定位。

已确认和被替代的范围卡 SHALL 默认收起，显示真实状态和原文已有的主题，支持在原卡展开完整内容再收起，MUST NOT 再次提交。范围确认回复 SHALL 只呈现本地化的「按此范围拟提案」，不再重复引用范围全文。拟提案、展开和收起 SHALL 用纯图标，提供中英文可访问名称、悬停及键盘焦点提示、可见焦点和足够的点击热区。

#### Scenario: Review a change request from the composer
- **WHEN** 用户发出一个项目变更需求，而 Main 已整理出范围结论
- **THEN** 原 Main Chat 出现可审阅的范围卡
- **AND** 点击「按此范围拟提案」后，会话记录首次确认并展示 Main 的拟提案进展，Task 看板不增加新任务

#### Scenario: Continue a conversation before authorizing creation
- **WHEN** 用户补充范围意见，或在等待评审时说「直接做吧」
- **THEN** 用户可在同一 Chat 继续讨论，并能定位到当前有效的评审入口

#### Scenario: Read all sections before deciding
- **WHEN** 用户在独立聊天、并排聊天或窄屏阅读多节长范围
- **THEN** 无需点击展开即可随聊天滚读全部内容，标题层级、列表符号或序号、条目间距和强调清楚可辨，不撑宽页面，底部动作可达
- **AND** 悬停或用键盘聚焦图标均可辨认动作，键盘可以执行该动作

#### Scenario: Revisit a decision without submitting again
- **WHEN** 用户确认范围后回看会话，或刷新后查看已经被新范围替代的未确认卡
- **THEN** 两者分别标明已确认或已更新，展开和收起只改变本卡可见内容，不发送消息或改变授权
- **AND** 确认只产生一条简短用户回复；普通问题的回复引用不受影响

#### Scenario: Read an older scope without a heading
- **WHEN** 旧范围只有段落或列表，没有明确的主题标题
- **THEN** 仍能通过范围评审标识及状态识别原卡，阅读全文时不遗漏开头、不推断主题或重写原文
