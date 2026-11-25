## MODIFIED Requirements

### Requirement: Chat offers inline candidates for commands, files and Skills

Main 和 Task 的可编辑 Chat SHALL 共用输入框候选菜单。`/` 在草稿开头匹配工作台命令，`@`、`$` 在光标处的独立标记分别搜索文件和 Skills。候选 SHALL 随当前会话和查询更新，展示文件名及相对路径或 Skill 名称及描述。菜单 SHALL 支持方向键、点击、Tab 和 Enter，并提供可读的高亮项和无匹配反馈。Esc SHALL 关闭菜单并保留草稿。

`$` 菜单 SHALL 仅展示候选列表及必要的搜索反馈，不显示标题、范围切换或底栏。候选 SHALL 按当前会话角色的有效项目 Skill 清单过滤（Main 或 TaskLead），每项第一行显示名称、第二行显示简介；长文本不得撑宽列表。选中 Skill SHALL 仅插入草稿，不发送消息。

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

#### Scenario: Open the compact Skill list in either chat
- **WHEN** 用户在 Main 或 Task Chat 输入 `$` 或继续输入查询
- **THEN** 只展示对应角色有效清单中匹配的候选，当前候选高亮，名称和简介分占两行；无结果或失败时只显示相应反馈
