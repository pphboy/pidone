# task-workbench Spec Delta

## ADDED Requirements

### Requirement: Chat keyboard submission respects multiline and composed input

Main 和 Task Chat SHALL 使用 Enter 发送、Shift + Enter 换行，并继续支持 Ctrl/Cmd + Enter 发送。中文等输入法正在组合或确认候选词时，Enter MUST NOT 触发发送。没有有效文字和附件时 MUST NOT 提交；一次有效发送动作 SHALL 只提交一次消息。

#### Scenario: Send or continue a multiline draft
- **WHEN** 用户在有可发送内容的输入框中按 Enter，或使用 Ctrl/Cmd + Enter
- **THEN** 当前会话提交一条消息
- **AND** 用户按 Shift + Enter 时只插入换行，消息不会提交

#### Scenario: Confirm an input method candidate
- **WHEN** 用户正在使用中文输入法组合文字，并按 Enter 确认候选词
- **THEN** 文字保留在输入框中，不产生消息请求

#### Scenario: Submit an empty composer
- **WHEN** 输入框只有空白字符且没有附件
- **THEN** 发送按钮不可用，键盘发送也不产生请求

### Requirement: Chat accepts reviewable local attachments

Main 和 Task Chat SHALL 在现有输入区提供本地文件选择入口，支持多选图片、文本和代码文件，并支持粘贴剪贴板文件及拖入文件。图片 SHALL 显示缩略图，文本和代码文件 SHALL 显示名称、类型和大小；用户 SHALL 能在发送前逐项移除附件。只有附件而没有文字时 SHALL 允许发送。文件类型、数量或大小不符合支持范围时 MUST 给出具体反馈，不能将未接收的附件显示为已发送。

#### Scenario: Add reference materials through different entry points
- **WHEN** 用户选择多个支持的文件、粘贴截图，或把文件拖入 Chat
- **THEN** 文件进入当前会话同一附件区，并展示相应的预览或文件信息
- **AND** 普通文字粘贴继续作为文字输入

#### Scenario: Remove an attachment before sending
- **WHEN** 用户从待发送附件中移除一个文件
- **THEN** 该文件不再包含在发送内容中，其他附件和文字保留

#### Scenario: Send an attachment without a caption
- **WHEN** 输入框没有文字，但至少有一个有效附件，用户点击发送或使用发送快捷键
- **THEN** 当前会话提交包含该附件的消息

#### Scenario: Reject an unsupported or oversized file
- **WHEN** 用户添加不支持的文件，或超出已告知的附件数量及大小限制
- **THEN** Chat 指明不符合限制的文件及原因，保留已有效添加的内容

### Requirement: Chat attachment drafts and history preserve conversation ownership

待发送文字和附件 SHALL 按会话保留，切换 Main 或 Task 会话不能混用或清空其他会话的草稿。服务端明确拒绝消息时，原会话 SHALL 保留待发送内容并显示原因。已接受消息的附件 SHALL 作为该消息的一部分出现在历史中，刷新后仍能查看图片或打开文件；发送后的模型错误 SHALL 反馈到所属会话，不把已接受消息伪装为尚未发送。

#### Scenario: Switch conversations with an unfinished draft
- **WHEN** 用户在会话 A 添加文字和附件，切到 B，再返回 A
- **THEN** A 的文字和附件仍在，B 不显示或发送 A 的草稿

#### Scenario: A message is explicitly rejected
- **WHEN** 服务端因附件无效、超限或目标模型不支持图片而拒绝发送
- **THEN** 原会话的文字和有效附件仍可编辑，界面显示具体原因

#### Scenario: Return to accepted attachment history
- **WHEN** 用户发送附件获得接受响应，随后刷新或重新打开所属会话
- **THEN** 该消息仍展示已发送附件，图片可查看，文本和代码文件可打开或下载
- **AND** 其他会话不会自动出现该消息

### Requirement: Floating Chat keeps reading and composition usable

Chat SHALL 在现有悬浮窗口中清晰区分会话身份、消息正文、待发送附件、文字输入与操作工具栏。输入框 SHALL 随文字增长至有限高度后在内部滚动；附件区和长消息 MUST NOT 将发送、停止生成或暂停任务控件挤出可操作区域。桌面和窄屏布局 SHALL 保持可读的文字、可见的键盘焦点以及具有可访问名称的附件和设置控件。

#### Scenario: Compose a long message with several attachments
- **WHEN** 用户输入多行文字并添加多个附件
- **THEN** 用户能滚动编辑文字及查看附件，同时仍能访问发送和当前会话的停止控件

#### Scenario: Use Chat in a narrow viewport
- **WHEN** 用户在 360px 宽的视口中打开 Chat、选择文件并操作工具栏
- **THEN** 关键控件可见且能通过键盘操作，长文件名及代码不会撑宽整个页面

### Requirement: Main exposes the shared thinking preference in context

Main Chat SHALL 在输入区提供 ThinkingLevel 控件，并明确说明该设置由所有 Main 会话共用。控件 SHALL 展示当前模型可用的档位和服务端确认的当前配置；Task Chat 不提供此 Main 设置。保存失败时 MUST 如实提示，不能把未保存的值显示为已保存。当前 Main 正在回复时，界面 SHALL 明确修改对后续新调用生效，不宣称已改变进行中的回复。

#### Scenario: Change the preference and switch Main conversations
- **WHEN** 用户在 Main A 保存一个有效档位，再切换到 Main B
- **THEN** 两个会话的控件展示同一个服务端当前配置，并能识别其共享作用范围

#### Scenario: Save while a Main response is running
- **WHEN** 当前 Main 仍在生成回复，用户保存新的 ThinkingLevel
- **THEN** 界面说明设置已保存且后续新调用生效，不把当前回复显示为已切换档位

#### Scenario: The model cannot adjust thinking or saving fails
- **WHEN** 当前模型不支持可调思考档位，或保存请求失败
- **THEN** 界面分别给出能力说明或保存错误，不提供虚假的有效选项或成功反馈
