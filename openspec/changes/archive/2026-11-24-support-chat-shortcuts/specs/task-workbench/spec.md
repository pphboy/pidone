# Spec Delta

## MODIFIED Requirements

### Requirement: Chat keyboard submission respects multiline and composed input

Main 和 Task Chat SHALL 使用 Enter 发送、Shift + Enter 换行，并继续支持 Ctrl/Cmd + Enter 发送。候选菜单中有高亮项时，无修饰键的 Enter SHALL 优先接受该项。完整的工作台命令 SHALL 按命令规则执行。中文等输入法正在组合或确认候选词时，Enter MUST NOT 触发候选选择、命令或发送。没有有效文字、已选引用和附件时 MUST NOT 提交。一次有效发送动作 SHALL 只提交一次消息。

#### Scenario: Send or continue a multiline draft
- **WHEN** 用户在有可发送内容、没有高亮候选且草稿为普通消息的输入框中按 Enter，或对普通消息使用 Ctrl/Cmd + Enter
- **THEN** 当前会话提交一条消息
- **AND** 用户按 Shift + Enter 时只插入换行，消息不会提交

#### Scenario: Confirm an input method candidate
- **WHEN** 用户正在使用中文输入法组合文字，并按 Enter 确认候选词
- **THEN** 文字保留在输入框中，不接受 Chat 候选，不执行命令，也不产生消息请求

#### Scenario: Submit an empty composer
- **WHEN** 输入框只有空白字符且没有已选引用和附件
- **THEN** 发送按钮不可用，键盘发送也不产生请求

## ADDED Requirements

### Requirement: Chat offers inline candidates for commands, files and Skills

Main 和 Task 的可编辑 Chat SHALL 共用输入框候选菜单。`/` 在草稿开头匹配工作台命令，`@`、`$` 在光标处的独立标记分别搜索文件和 Skills。候选 SHALL 随当前会话和查询更新，展示文件名及相对路径或 Skill 名称及描述。菜单 SHALL 支持方向键、点击、Tab 和 Enter，并提供可读的高亮项和无匹配反馈。Esc SHALL 关闭菜单并保留草稿。

#### Scenario: Filter candidates while editing the middle of a draft
- **WHEN** 用户在任意已有正文之间键入独立的 `@cha` 或 `$rev`，继续输入并用方向键移动高亮
- **THEN** 候选按当前标记、输入和会话更新，用户能够区分同名文件
- **AND** 按 Enter 或 Tab 只替换光标处的未完成标记为相应行内标签，保留周围正文和现有标签

#### Scenario: Dismiss candidates without changing the draft
- **WHEN** 用户在候选打开或查无匹配时按 Esc
- **THEN** 菜单关闭，焦点与草稿保留，原查询未编辑时菜单不立即重开

#### Scenario: Use suggestions in the existing layouts
- **WHEN** 用户在可编辑的浮动收起、浮动展开或左侧 Chat 中打开候选，包括 360px 宽视口
- **THEN** 菜单就近于输入框显示，可用键盘和指针操作，视口内保留输入和发送入口

### Requirement: Chat slash commands reuse existing workbench actions

菜单 SHALL 在 Main 提供 `/new`、`/resume`、`/model`、`/thinking`，在 Task 提供 `/resume`、`/model`。`Tab` SHALL 补全当前高亮命令，`Enter` 或点击 SHALL 执行选中的可用命令。手输完整命令也可执行。工作台命令 SHALL 复用现有入口及能力判断，执行时不发送聊天消息。没有已选引用且未命中工作台命令的手输内容 SHALL 沿用既有消息和 SDK 处理路径。

#### Scenario: Invoke session actions from the composer
- **WHEN** 用户在 Main 输入 `/ne` 后按 Tab 再按 Enter，或在任一会话选择 `/resume`
- **THEN** 前者新建并打开 Main，后者打开现有会话选择器，各会话草稿和执行归属沿用原操作的规则

#### Scenario: Invoke model and thinking settings
- **WHEN** 用户执行 `/model`，或在 Main 执行 `/thinking`
- **THEN** 前者打开已有模型设置，后者打开已有 Main 思考强度菜单或给出已有能力限制说明
- **AND** 打开入口本身不发送消息或提交设置，`/model` 在模型尚未配置时也可打开

#### Scenario: Protect material already in the composer
- **WHEN** 用户尝试执行可识别的工作台命令，同时草稿还带着参数、其他正文、引用或附件
- **THEN** 系统说明该命令需要单独执行，保留全部待发送内容，不执行命令或提交消息

### Requirement: Selected references are atomic inline draft items

选中的文件或 Skill SHALL 在正文光标处显示为原型 B 的行内标签，文件标签可辨认完整相对路径，标签可整块删除。正文允许引用多项资源。引用 SHALL 与对应会话的文字草稿一起切换、恢复和提交。提交被拒绝时 SHALL 保留草稿及附件并说明原因。已接受的消息 SHALL 在原会话历史中保留可读的文件路径和 Skill 名称。

#### Scenario: Use a file and a Skill in one message
- **WHEN** 用户选择 `$code-review` 和工作区文件，再继续写正文或添加附件
- **THEN** 两个标签和正文组成同一草稿，选择动作不发送，真正发送时只提交一条消息
- **AND** 用户删除其中一个标签时，其他内容保留，已删除引用不随消息发送

#### Scenario: Restore a draft and keep edits made during sending
- **WHEN** 用户切换会话或刷新后返回含行内引用的草稿，随后提交并在响应返回前继续编辑
- **THEN** 每个会话恢复自己的文字和引用，接受响应用于清理已提交版本，之后的编辑保留
- **AND** 发送被拒绝时，用户能在原会话继续编辑原草稿
