## ADDED Requirements

### Requirement: Chat initially shows the latest messages after page refresh

页面刷新后，会话历史首次可见时，消息区 SHALL 已定位到底部，MUST NOT 先显示顶部旧消息或播放由顶部向下的滚动动画。定位只作用于消息区初次显示，不改变会话列表、后续手动滚动或既有实时回复跟随；不持久化滚动位置。

#### Scenario: First visible history is already at the bottom
- **WHEN** 刷新时恢复独立 Main 或 Task Chat、恢复可见并排 Chat，或刷新工作视图后首次进入 Chat
- **THEN** 有滚动溢出的会话在历史首次可见的画面已显示最新消息，即使历史异步返回

#### Scenario: Keep history loading and reading behavior
- **WHEN** 初次显示遇到加载中、加载失败、空历史或短历史，或用户在完成首次定位后手动上翻
- **THEN** 保留加载反馈和失败重试，空及短会话正常显示，用户可查看旧消息而不被初次定位持续拉回底部

## MODIFIED Requirements

### Requirement: Chat can share the work area on demand

空间足够时，Chat SHALL 明示与最近查看的看板、任务演进、项目文件或记忆库并排的动作，默认目标是看板。进入和退出 SHALL 使用不同的图标和操作提示，进入提示指明实际并排目标。并排 SHALL 使用同一个 Chat 在左，工作视图在右；四种工作视图切换不关闭 Chat，选 Chat 图标转独立 Chat；从独立 Chat 切到工作视图不自动并排，退出并排留在工作视图。桌面分隔线 SHALL 可调并使用既有宽度偏好限幅；窄屏 MUST NOT 提供并排，不因缩窄丢失工作视图或会话内容，也不引起整页横向滚动。

#### Scenario: Start, resize and leave split layout
- **WHEN** 用户从文件返回 Chat 并明确开启并排、调宽，再切看板或缩窄窗口
- **THEN** 文件先在右侧打开，切看板可保留 Chat，窄屏保留工作视图及会话内容

#### Scenario: Chat alongside Evolution
- **WHEN** 用户从独立 Chat 查看任务演进，返回 Chat 后明确开启并排
- **THEN** 首次跳转不自动并排，明确开启后右侧显示演进；切换看板、演进或文件仅替换右侧，退出并排留在当前工作视图；360px 时保留工作视图且整页不横向溢出

#### Scenario: Restore split and its work view
- **WHEN** 在看板、任务演进、项目文件或记忆库旁并排 Chat 后普通刷新
- **THEN** 同一浏览器恢复并排及原右侧视图，使用现有宽度偏好并限幅
- **AND** 明确退出并排并停留在工作视图后，刷新默认进入看板；缺失或无效布局记录不影响其他偏好，本地存储不可用不妨碍当前页切换

#### Scenario: Restore standalone Chat and its session
- **WHEN** 用户在独立 Chat 普通刷新，包括从并排通过 Chat 导航转入独立 Chat 后
- **THEN** 桌面和窄屏均直接选中独立 Chat，无看板闪现，不恢复并排；恢复原有效 Main 或 Task 会话及该会话文字草稿
- **AND** 会话失效时沿用既有会话回退且不离开 Chat；主动离开独立 Chat 或没有有效布局记录时，刷新不自动进入 Chat

#### Scenario: Temporarily hide split Chat when space is insufficient
- **WHEN** 缩窄窗口或在窄屏刷新已记住的并排布局
- **THEN** 单栏显示原工作视图且页面不横向溢出，不清除并排偏好；空间恢复且未主动退出时重新并排

#### Scenario: Goal confirmation arrives without moving visible Chat
- **WHEN** 当前会话收到新的待确认目标
- **THEN** 可见 Chat 在原位置展示确认卡，出现、确认及拒绝均不改变并排、右侧视图或分隔线；Chat 不可见时仍打开对应会话

#### Scenario: Task details leave split layout intact
- **WHEN** 在并排工作区打开并关闭任务详情
- **THEN** 原并排、宽度及右侧视图保持，关闭保留入口焦点返回；用户主动从详情打开会话仍沿用原行为

