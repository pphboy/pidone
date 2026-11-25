## MODIFIED Requirements

### Requirement: Chat multiline expansion preserves the draft

Main 和 Task Chat SHALL 在发送按钮旁提供独立的多行展开/收起按钮，并通过名称和展开状态明确当前动作。紧凑模式的空白或单行 SHALL 保持紧凑，输入区 SHALL 按实际显示行数向上增高，并在内容缩短、发送清空或宽度改变后重新适配。手动展开 SHALL 在可用空间允许时提供至少四行的编辑空间。侧栏和浮动聊天 SHALL 根据可用视口限制文字区高度，超出后仅文字区内部滚动；窄屏下附件、发送和适用的停止或暂停控件 SHALL 保持可操作。自动增高 MUST NOT 打开完整聊天窗口。切换 MUST 保留完整文字、换行、附件及当前 Thinking 设置，并将焦点交回输入框；该操作只改变编辑视图，MUST NOT 发送消息、修改模型设置或改变窗口整体展开状态。现有 Enter、Shift + Enter、Ctrl/Cmd + Enter 及输入法组合保护 SHALL 继续有效。

#### Scenario: Expand and collapse a multiline draft
- **WHEN** 用户输入至少四行文字并添加附件，点击展开后再收起输入区
- **THEN** 展开时能同时查看至少四行，收起后仍保留全部文字与附件且能继续编辑
- **AND** 操作过程中没有消息或设置写请求，输入焦点返回文字区域

#### Scenario: Switch conversations after expanding an input area
- **WHEN** 用户展开会话 A 的输入区后切到会话 B，再返回 A
- **THEN** 各会话的文字和附件草稿分别保留，切换会话以紧凑编辑视图开始
- **AND** 输入区展开状态不作为持久设置保存，不改变共享 Thinking 配置

#### Scenario: Use the existing keyboard rules in either input mode
- **WHEN** 用户在紧凑或多行展开模式使用发送、换行快捷键，或使用 Enter 确认输入法候选词
- **THEN** 发送和换行分别遵循既有规则，输入法确认不会发送，单次发送动作不会因视图切换而重复提交

#### Scenario: Resize with rendered lines in the sidebar and floating chat
- **WHEN** 用户自然折行、手动换行或粘贴长文，然后改变面板宽度、删短文字或发送清空
- **THEN** 输入区随实际显示行数增减，达到视口上限后文字区内部滚动，不遮挡工具栏，也不改变完整窗口展开状态
