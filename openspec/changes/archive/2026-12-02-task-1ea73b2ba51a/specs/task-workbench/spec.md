## ADDED Requirements

### Requirement: Chat header prioritizes the current conversation

Main 与 Task 的 Chat 顶栏 SHALL 先显示会话名，次行显示收件人（TaskLead 保留任务短 ID）和适用的回复状态。顶栏 SHALL 为右侧操作保留独立空间并提供查看完整会话名的途径。顶栏的 Split、会话列表以及列表的新建 Main、关闭、清空搜索按钮 SHALL 只常驻显示图标，并具备中英文提示、可访问名称、可见键盘焦点与键盘操作。

#### Scenario: Identify current conversation with constrained width
- **WHEN** 用户在独立 Chat 或宽度可收窄到 320px 的并排侧栏打开长标题会话，或以 360px 窗口查看 Chat
- **THEN** 会话名位于身份区首行，收件人与适用回复状态位于次行，完整名称可查，按钮不与身份区重叠且整页无横向溢出

#### Scenario: Invoke a compact action
- **WHEN** 用户在任一支持语言下用键盘聚焦或鼠标悬停图标按钮
- **THEN** 按钮具有本地化的提示与可访问名称，聚焦样式可见并可用键盘触发既有操作

## MODIFIED Requirements

### Requirement: Chat session picker filters Main and Task conversations

Chat SHALL 在现有会话入口打开分类列表，提供“Main 讨论”和“Task 会话”两个明确的选择。每次打开 SHALL 默认显示当前会话所属分类，列表只展示当前分类的会话，并按最近更新时间从新到旧排列。搜索 SHALL 在所选分类内按会话名称或任务 ID 做不区分大小写的部分匹配，切换分类时保留当前查询，清空查询后恢复该分类的全部会话。无会话和无匹配结果 SHALL 有各自的提示。

会话行 SHALL 展示对应的 Agent 头像、会话名称、可用的回复状态，并通过选中样式与标记识别当前会话。各行 SHALL 将最近更新时间与名称同行显示。长会话名称 SHALL 单行省略并保留完整可访问名称与查看全名的途径，列表内容 SHALL 独立滚动，使分类、搜索和新建 Main 入口可继续使用。

切换分类和搜索 SHALL 只改变列表视图。选择会话后 SHALL 关闭列表并回到所选对话。关闭按钮或 Escape SHALL 回到当前对话。会话选择与关闭 SHALL 将焦点交回输入区，保留既有消息路由、草稿、附件和后台执行。

#### Scenario: Open the picker in the current category
- **WHEN** 用户从已有 Task 会话打开列表
- **THEN** “Task 会话”被选中，只显示 Task 会话，当前会话有明确标记，其他会话按最近更新时间从新到旧排列并展示更新时间
- **AND** 切换到“Main 讨论”后仅显示 Main 会话，当前打开的对话仍是原 Task 会话

#### Scenario: Find a conversation within the selected category
- **WHEN** 用户输入部分会话名称或任务 ID，然后切换分类或清空搜索
- **THEN** 匹配按当前分类和输入内容更新，切换分类保留查询，清空搜索恢复完整分类列表
- **AND** 没有匹配时可通过提示、清空搜索或切换分类继续查找

#### Scenario: Select or dismiss without disturbing work in progress
- **WHEN** 用户的原会话有草稿、待发送附件或进行中的回复，且用户从列表选择另一会话，或通过关闭按钮、Escape 退出
- **THEN** 列表关闭，焦点回到所选或原会话的输入区，各会话的数据归属和后台执行保持正确

#### Scenario: Browse a long session list on a narrow screen
- **WHEN** 用户在 360px 宽的视口中打开包含许多长标题会话的列表
- **THEN** 用户可独立滚动列表并访问搜索、分类和新建 Main，所有会话可用键盘选择，页面无横向溢出，标题仅占一行而时间仍可读

### Requirement: Chat can share the work area on demand

空间足够时，Chat SHALL 明示与最近查看的看板、任务演进或项目文件并排的动作，默认目标是看板。进入和退出 SHALL 使用不同的图标和操作提示，进入提示指明实际并排目标。并排 SHALL 使用同一个 Chat 在左，工作视图在右；三种工作视图切换不关闭 Chat，选 Chat 图标转独立 Chat；从独立 Chat 切到工作视图不自动并排，退出并排留在工作视图。桌面分隔线 SHALL 可调并使用既有宽度偏好限幅；窄屏 MUST NOT 提供并排，不因缩窄丢失工作视图或会话内容，也不引起整页横向滚动。

#### Scenario: Start, resize and leave split layout
- **WHEN** 用户从文件返回 Chat 并明确开启并排、调宽，再切看板或缩窄窗口
- **THEN** 文件先在右侧打开，切看板可保留 Chat，窄屏保留工作视图及会话内容

#### Scenario: Chat alongside Evolution
- **WHEN** 用户从独立 Chat 查看任务演进，返回 Chat 后明确开启并排
- **THEN** 首次跳转不自动并排，明确开启后右侧显示演进；切换看板、演进或文件仅替换右侧，退出并排留在当前工作视图；360px 时保留工作视图且整页不横向溢出
