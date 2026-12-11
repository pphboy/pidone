## MODIFIED Requirements

### Requirement: Chat header prioritizes the current conversation

Main 与 Task 的 Chat 顶栏 SHALL 先显示会话名，次行显示收件人（TaskLead 保留任务短 ID）和适用的回复状态。顶栏 SHALL 为右侧操作保留独立空间并提供查看完整会话名的途径。顶栏的 Split、会话列表、新建 Main，以及列表的新建 Main、关闭、清空搜索按钮 SHALL 只常驻显示图标，并具备中英文提示、可访问名称、可见键盘焦点与键盘操作。顶栏新建 Main 图标 SHALL 紧邻会话列表，并在悬停或键盘聚焦时提示当前平台的快捷键。顶栏新建 Main 按钮 SHALL 与同组普通图标按钮使用一致的默认和悬停样式，不常驻选中背景或强调色。

#### Scenario: Identify current conversation with constrained width
- **WHEN** 用户在独立 Chat 或宽度可收窄到 320px 的并排侧栏打开长标题会话，或以 360px 窗口查看 Chat
- **THEN** 会话名位于身份区首行，收件人与适用回复状态位于次行，完整名称可查，按钮不与身份区重叠且整页无横向溢出

#### Scenario: Invoke a compact action
- **WHEN** 用户在任一支持语言下用键盘聚焦或鼠标悬停图标按钮
- **THEN** 按钮具有本地化的提示与可访问名称，聚焦样式可见并可用键盘触发既有操作

#### Scenario: New Main uses the normal header action appearance
- **WHEN** 用户在 Main 或 Task 的独立、并排或窄屏 Chat 中查看未交互且可用的新建 Main 按钮
- **THEN** 该按钮与同组普通图标按钮具有一致的图标颜色、透明背景和容器样式，保留原图形、尺寸和位置
- **AND** 悬停时显示同组按钮的反馈，移开且未聚焦时恢复默认样式，键盘焦点和请求期间的禁用状态仍有效
