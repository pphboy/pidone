# Spec Delta

## ADDED Requirements

### Requirement: Visible Chat provides a shortcut to create a Main conversation

可见的 Chat SHALL 支持 `Ctrl + Alt + N`（Windows / Linux）和 `⌘ + ⌥ + N`（macOS）直接新建 Main。Chat 隐藏或被模态弹窗阻挡时 MUST NOT 拦截该按键；输入法组字、AltGraph 或长按产生的重复事件 MUST NOT 创建会话。会话列表「＋」和 Main 的 `/new` SHALL 继续可用。

#### Scenario: Create from a visible Main or Task Chat
- **WHEN** 用户在独立或并排的 Main 或 Task Chat 激活顶栏新建图标，或按下该平台的快捷键
- **THEN** 打开一个新的空白 Main 会话并聚焦输入框，保留独立或并排布局、并排宽度和右侧工作视图
- **AND** 原会话的草稿、引用、待发附件、后台回复和任务不变，不发送消息、不调用模型或创建 Task

#### Scenario: Leave unrelated keyboard input alone
- **WHEN** Chat 隐藏、模态弹窗打开，或用户正在输入法组字或使用 AltGraph 输入字符
- **THEN** 不创建 Main，不改变焦点或工作视图，不拦截按键
- **AND** 在 Chat 可见时也不替换看板搜索和消息发送的原有快捷键

#### Scenario: Prevent duplicate creation and allow a manual retry
- **WHEN** 用户在一次创建尚未完成时再次使用任一新建入口，或长按快捷键产生重复事件
- **THEN** 不发起额外创建
- **AND** 创建请求失败时保留原会话及待发内容，显示错误并恢复手动重试，不自动重发

## MODIFIED Requirements

### Requirement: Chat header prioritizes the current conversation

Main 与 Task 的 Chat 顶栏 SHALL 先显示会话名，次行显示收件人（TaskLead 保留任务短 ID）和适用的回复状态。顶栏 SHALL 为右侧操作保留独立空间并提供查看完整会话名的途径。顶栏的 Split、会话列表、新建 Main，以及列表的新建 Main、关闭、清空搜索按钮 SHALL 只常驻显示图标，并具备中英文提示、可访问名称、可见键盘焦点与键盘操作。顶栏新建 Main 图标 SHALL 紧邻会话列表，并在悬停或键盘聚焦时提示当前平台的快捷键。

#### Scenario: Identify current conversation with constrained width
- **WHEN** 用户在独立 Chat 或宽度可收窄到 320px 的并排侧栏打开长标题会话，或以 360px 窗口查看 Chat
- **THEN** 会话名位于身份区首行，收件人与适用回复状态位于次行，完整名称可查，按钮不与身份区重叠且整页无横向溢出

#### Scenario: Invoke a compact action
- **WHEN** 用户在任一支持语言下用键盘聚焦或鼠标悬停图标按钮
- **THEN** 按钮具有本地化的提示与可访问名称，聚焦样式可见并可用键盘触发既有操作
