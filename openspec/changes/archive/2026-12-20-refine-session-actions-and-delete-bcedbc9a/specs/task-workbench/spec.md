# Spec Delta

## MODIFIED Requirements

### Requirement: Chat session picker filters Main and Task conversations

普通 Main 与 Task Chat SHALL 共用一个会话选择器。打开 SHALL 显示当前会话所属分类并使当前行可见。无查询时 SHALL 以“Main 讨论”和“Task 会话”两类浏览，分类内按更新时间倒序。非空查询 SHALL 对两个分类的会话名称和任务 ID 做不区分大小写的部分匹配，按分类分组、组内按更新时间倒序；清空恢复分类浏览。无会话和无匹配 SHALL 分别说明。

会话行 SHALL 展示对应的 Agent 头像、会话名称、可用的回复状态，并通过选中样式与标记识别当前会话。保持侧栏宽度和桌面 40px 单行，长名称单行省略。默认名称和更新时间同行；行尾操作显示时以图标替代时间，收起后恢复。完整可访问名称、查看全名和时间的途径 SHALL 始终保留。列表 SHALL 独立滚动，搜索、分类和新建 Main 保持可达。浏览、搜索和返回 MUST NOT 改变会话归属或发送消息。

#### Scenario: Open the picker in the current category
- **WHEN** 用户从较旧的 Task 会话打开列表
- **THEN** “Task 会话”被选中，当前行标记明确且在视野内，其他行保持时间顺序
- **AND** 切至“Main 讨论”仅改变列表，当前聊天仍是原 Task 会话

#### Scenario: Find a conversation within the selected category
- **WHEN** 用户清空搜索并选中某个分类
- **THEN** 退出跨分类结果，恢复所选分类的完整列表，当前会话不变

#### Scenario: Find a conversation across categories
- **WHEN** 用户从 Main 分类搜索命中两个分类的部分名称，或输入 Task 的完整或部分任务 ID
- **THEN** 无需先切分类即可看到匹配的分组结果；清空回到浏览，未命中时提示调整或清空查询
- **AND** 搜索框只有一个匹配项时可用 Enter 选择；输入法组字期间不得误触发

#### Scenario: Select or dismiss without disturbing work in progress
- **WHEN** 用户的原会话有草稿、引用、待发送附件或在途回复，并选择另一会话或关闭列表
- **THEN** 只有点选会话才改变当前收件人；切回仍可继续原草稿和待发材料，后台回复与任务继续
- **AND** 列表的留置、关闭及回焦由 “Chat session picker adapts to the available layout” 规定

#### Scenario: Browse a long session list on a narrow screen
- **WHEN** 用户在 360px 宽的视口打开含多个长标题的列表
- **THEN** 列表独立滚动，搜索、分类、新建和每行操作保持可用，所有会话可用键盘选择；页面无横向溢出，触屏可长按标题查看全名和时间

### Requirement: Chat session picker copies the session ID from each row

Chat 会话列表的 Main 和 Task 每行 SHALL 提供独立的纯图标复制按钮，支持鼠标、触屏和键盘，提供本地化可访问名称和可见键盘焦点。所有设备上，普通会话行（含当前行）的操作 SHALL 默认隐藏且不占位，鼠标悬停、键盘聚焦行内控件或触屏点行尾时间才显示相应行的操作。列表同时最多展开一行，MUST NOT 因设备支持触屏或会话处于选中状态而常显。点标题仍直接进入会话。复制 SHALL 仅写入该行完整 `S-…`，不切换会话、不关闭列表，不改变分类、搜索、滚动位置或草稿。列表上方 MUST NOT 显示复制相关提示；成功 SHALL 仅在对应行短暂显示勾并非视觉播报；失败 SHALL 在列表下方提供本地化提示，并允许用同一按钮重试。

#### Scenario: Reveal only the hovered or keyboard-focused action
- **GIVEN** 桌面普通浏览，当前行和其他行均未悬停或键盘聚焦
- **WHEN** 用户悬停当前或其他会话行，或用键盘聚焦该行及其操作
- **THEN** 仅正在操作的行显示纯图标，键盘焦点可见且能逐个进入操作；行内移动不收起，转到另一行不保留上行图标
- **AND** 悬停和键盘焦点都离开后操作收起，时间恢复，隐藏按钮不占标题宽度，选中本身不保持操作可见

#### Scenario: Keep the action directly available on touch
- **WHEN** 在触屏设备点按一条 Main 或 Task 会话的行尾时间
- **THEN** 只有这行显示适用图标，可点复制等操作，不用先切换会话或打开菜单，点时间本身不触发任何图标操作
- **AND** 点另一行时间只展开新行；点空白或触屏滚动恢复时间并收起图标；点标题直接进入聊天

#### Scenario: Switch between mouse, touch and keyboard
- **WHEN** 在带触屏的电脑打开列表，并交替使用鼠标、触摸和键盘操作不同行
- **THEN** 初始没有任何行显示操作，后续始终至多一行显示，触摸后的模拟悬停不会留下旧行操作；焦点保持可见，不会误切换或误删

#### Scenario: Copy the exact ID of a Main or Task conversation
- **WHEN** 用户对当前或未选中的 Main 或 Task 行使用复制按钮，且剪贴板写入成功
- **THEN** 剪贴板内容恰为该行完整的会话 ID，不含任务 ID、名称或链接
- **AND** 对应行短暂显示勾并播报成功，原对话、草稿、分类、搜索和滚动位置不变，列表保持打开

#### Scenario: Retry when clipboard writing fails
- **WHEN** 用户激活复制按钮，但剪贴板不可用或写入被拒绝
- **THEN** 列表下方提示复制失败并可重试，不显示成功勾，也不切换会话或关闭列表
- **AND** 用户可用同一按钮再次尝试复制

#### Scenario: Keep the compact row usable
- **WHEN** 用户在桌面或窄栏浏览含长标题的会话列表，行尾操作显示或收起
- **THEN** 展开时复制、铅笔及 Main 的自动命名、删除在行尾对齐，图标、热区和基线一致，不设更多菜单；当前勾和回复标记不挤动操作，标题仍单行省略且全名和时间可查
- **AND** 列表上方不显示复制提示，无横向溢出，行的打开区域沿用既有行为，隐藏按钮不拦截选择

## ADDED Requirements

### Requirement: Confirm permanent Main conversation deletion inline

普通会话列表 SHALL 仅在 Main 行提供垃圾桶纯图标。原行确认 SHALL 可识别目标及无法恢复的后果，仅 ✓ 提交一次，× 或 Escape 取消。控件 SHALL 有中英文名称、悬停和键盘提示、可见焦点及独立热区。保护或删除失败时 SHALL 说明原因，不误报成功。不提供会话回收站或撤销。

#### Scenario: Cancel without switching
- **WHEN** 对一条未选中的 Main 点垃圾桶，再按 × 或 Esc
- **THEN** 原行恢复，焦点回到发起操作或搜索；不请求删除，不切换聊天、不清空查询或退出列表

#### Scenario: Delete the selected Main
- **WHEN** 用户确认删除当前会话且服务端成功
- **THEN** 列表和搜索不再出现该行，按删除前未筛选的 Main 排序选下一条，没有下一条时选上一条；顶栏、正文、输入及刷新恢复指向同一幸存会话
- **AND** 仅移除被删会话的草稿、引用、待发附件和本地聊天状态，不转交给其他会话

#### Scenario: Delete another Main or encounter a restriction
- **WHEN** 正在其他 Main 或 Task 聊天时从搜索结果删除一条 Main，或目标已受保护而被拒绝
- **THEN** 保持当前聊天、草稿、附件、回复、布局及查询；成功只移除目标，拒绝则保留会话并说明具体原因，Task 行没有删除入口
