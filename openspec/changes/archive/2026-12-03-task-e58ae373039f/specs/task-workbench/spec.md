## MODIFIED Requirements

### Requirement: Workbench switches between four primary views

项目顶栏 SHALL 保留项目身份和设置。固定左栏 SHALL 仅按 Chat、任务看板、任务演进、项目文件、记忆库顺序显示可用键盘与指针操作的纯图标，支持悬停、聚焦名称提示及视觉与可访问选中标记。普通进入无有效并排偏好时 SHALL 默认看板；导航 MUST NOT 重置状态或发送消息。Chat SHALL 保留会话历史、回复、选择与新建会话、草稿和附件、目标与交付卡、停止及暂停语义。

#### Scenario: Switch views and open explicit conversations
- **WHEN** 用户重复激活当前导航或在各视图往返
- **THEN** 保留会话、草稿及附件、看板筛选、文件和阅读位置；任务详情、通知和待确认目标仍可打开正确的 Chat

#### Scenario: Enter Evolution through the workbench rail
- **WHEN** 用户在桌面或窄屏进入工作台并使用指针或键盘激活左栏任务演进
- **THEN** 默认看板切换为主区域的演进图，不打开窗口或改变会话；入口提供双语名称及当前视图标记

#### Scenario: Enter Memory through the workbench rail
- **WHEN** 用户激活左栏记忆库
- **THEN** 工作区显示记忆库并标记当前入口，不发送消息或改变当前会话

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
- **AND** 明确退出并排或通过 Chat 导航转独立 Chat 后，刷新默认进入看板；缺失或无效布局记录不影响其他偏好，本地存储不可用不妨碍当前页切换

#### Scenario: Temporarily hide split Chat when space is insufficient
- **WHEN** 缩窄窗口或在窄屏刷新已记住的并排布局
- **THEN** 单栏显示原工作视图且页面不横向溢出，不清除并排偏好；空间恢复且未主动退出时重新并排

#### Scenario: Goal confirmation arrives without moving visible Chat
- **WHEN** 当前会话收到新的待确认目标
- **THEN** 可见 Chat 在原位置展示确认卡，出现、确认及拒绝均不改变并排、右侧视图或分隔线；Chat 不可见时仍打开对应会话

#### Scenario: Task details leave split layout intact
- **WHEN** 在并排工作区打开并关闭任务详情
- **THEN** 原并排、宽度及右侧视图保持，关闭保留入口焦点返回；用户主动从详情打开会话仍沿用原行为
