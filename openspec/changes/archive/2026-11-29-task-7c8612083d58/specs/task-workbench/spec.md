## MODIFIED Requirements

### Requirement: Home task cards keep worker information current

首页任务卡片中的 Workers SHALL 随所属 Task 的实际成员创建或成员信息变化自动更新，无需手动刷新页面、切换页面或先打开 Task 详情。已有头像、额外人数 `+N`、名称 / 模型提示 MUST 与详情 Worker Team 使用相同的实际成员记录；继续最多显示三个头像，其余成员以 `+N` 表示。此更新 MUST 保留既有团队历史口径，不因成员完成或暂停就把已有执行记录从团队中移除，也不得混入其他 Task 的成员。

#### Scenario: A new worker appears while only the home page is open
- **WHEN** 用户停留首页且尚未打开 Task 详情，TaskLead 创建了新的 Worker
- **THEN** 对应任务卡片自动显示实际成员头像及名称 / 模型提示，原来的等待团队就绪提示随实际情况更新
- **AND** 当成员数超过三个时，额外人数 `+N` 自动更新，其他 Task 的卡片不受影响

#### Scenario: Worker information changes and execution ends
- **WHEN** 已有 Worker 的实际信息更新，或执行进入完成、暂停等状态
- **THEN** 首页已有的成员信息自动与实际记录同步，随后打开详情可看到一致的成员身份和真实状态
- **AND** 完成或暂停的成员记录仍保留在团队历史中，首页人数口径与详情保持一致，不重复增加同一个成员

### Requirement: Chat supports left-embedded placement without replacing its conversation

Chat SHALL 在既有浮动模式之外支持左侧嵌入模式，用户通过 Chat 内的明确图标动作切换；没有已保存摆放选择时默认使用浮动模式。左侧嵌入 SHALL 占据项目顶栏下方的左侧布局，任务工具与看板向右让出空间，而非被浮层覆盖；对话历史与任务内容 SHALL 独立滚动，输入与会话头部保持可用。进入左侧及切回浮动 SHALL 展示当前完整对话，保留当前会话、草稿、待发送附件、历史、流式内容、错误及真实停止/暂停语义；切换、调宽或收起 MUST NOT 发送消息、保存思考设置、停止任务或重建会话。桌面并排时，左侧展开宽度 SHALL 通过原分隔线接受鼠标、触屏及键盘调整，最小 320px，最大为视口宽度的 60%（四舍五入到整数 CSS 像素）。用户 SHALL 能将左侧对话收起为仅含图标的窄栏，并从窄栏重新展开或切回浮动；展开/关闭时焦点 SHALL 跟随可用入口。左侧会话列表 SHALL 在同一侧栏内临时展开，选择后返回对应对话，不再占据一列挤压消息。

在浏览器本地存储可用时，Chat 的摆放选择及用户调整的侧栏宽度 SHALL 自动保存，刷新或关闭后重新打开同源工作台 SHALL 恢复最后保存的选择。保存范围 SHALL 为同一浏览器配置和同一源（协议、主机名、端口），各会话共用该布局偏好。没有保存记录或旧记录缺少相应布局字段时，摆放 SHALL 默认浮动、侧栏宽度 SHALL 默认 380px，已有会话、文字草稿、展开状态及浮动位置和高度 SHALL 继续按原有规则恢复。清除网站数据后 SHALL 使用默认布局。实际展示的侧栏宽度 SHALL 继续受到当前视口约束，单纯视口变化 MUST NOT 覆盖用户已保存的宽度偏好。

展开／收起及浮动位置和高度 SHALL 沿用既有行为；恢复收起态 MUST NOT 阻止待确认目标或既有会话入口按原规则展开当前摆放模式下的 Chat。布局保存与恢复 SHALL 独立于任务提醒偏好，摆放或调宽 MUST NOT 改变提醒开关，提醒开关变化 MUST NOT 重置布局。

#### Scenario: Dock a conversation with a draft and attachments
- **WHEN** 用户在浮动 Chat 中有多行草稿及待发送附件，点击嵌入左侧
- **THEN** 左侧显示同一完整对话，草稿、附件、当前会话与流式内容保留，看板向右让出空间
- **AND** 对话与看板分别可滚动，切换自身没有消息、设置或执行写请求

#### Scenario: Return to floating and continue editing
- **WHEN** 用户在左侧继续编辑后切回浮动，再次收起和打开完整对话
- **THEN** 同一会话及完整草稿/附件仍可继续使用，浮动窗口沿用其位置与尺寸并受到视口约束
- **AND** Main 停止生成与 Task 暂停任务仍分别作用于原有对象

#### Scenario: Collapse and reopen the left pane
- **WHEN** 用户收起左侧对话，再从窄栏打开
- **THEN** 任务区得到释放空间，窄栏保持可访问图标，重新展开同一对话且不丢失草稿
- **AND** 键盘收起后可从窄栏继续操作，重新展开后可直接回到编辑

#### Scenario: Existing conversation entry points open a collapsed left pane
- **WHEN** 左侧对话已收起，用户通过任务详情进入会话、点击通知定位或触发既有的目标/附件展开路径
- **THEN** 当前左侧摆放模式下打开目标对话，保留正确会话归属与既有展开后的操作
- **AND** 无需先切回浮动，不额外新建无关会话或任务；首次打开某 Task 会话仍沿用已有的会话创建规则

#### Scenario: Resize the pane without squeezing out actions
- **WHEN** 用户通过分隔线拖动或方向键调整左侧宽度
- **THEN** 宽度在 320px 与视口限制之间改变（1440px 视口下最大 864px），头部、编辑、发送和适用的停止控件仍可访问
- **AND** 空间不足时看板内部滚动，调整和滚动不改变会话、草稿及待发送附件

#### Scenario: Use left Chat on a narrow screen
- **WHEN** 视口不足以同时提供可用的对话与任务区域
- **THEN** 打开的左侧模式在项目顶栏下单独呈现对话，收起后返回可访问的任务工具和看板
- **AND** 页面不横向溢出，长文字与多个附件不会使会话头部、发送或适用的停止控件移出可用区域

#### Scenario: Switch sessions inside the left pane
- **WHEN** 用户在侧栏内打开会话列表，选择另一 Main 或 Task 会话，再返回原会话
- **THEN** 列表选择后返回消息与输入，每个会话的草稿和附件仍各自保留，身份与路由遵循既有规则
- **AND** 列表独立滚动，不新增页面或通过另一个常驻列挤压消息

#### Scenario: Restore the docked mode and its width after reload or reopen
- **WHEN** 用户在空间足够的桌面将 Chat 嵌入左侧、调宽到 440px，随后刷新或关闭后重新打开同源工作台
- **THEN** Chat 仍处于左侧嵌入模式，空间足够时侧栏仍为 440px，而不是回到浮动或默认宽度
- **AND** 文字草稿与消息历史按既有规则恢复，未发送附件仍仅保留在原页面

#### Scenario: Remember an explicit return to floating
- **WHEN** 用户已保存左侧 440px 布局，随后切回浮动并刷新
- **THEN** Chat 使用浮动模式，位置、尺寸和展开状态沿用既有恢复及视口约束规则
- **AND** 再次嵌入左侧时仍采用已保存的 440px 宽度偏好，并按当前视口约束展示

#### Scenario: Restore a collapsed left pane
- **WHEN** 用户收起左侧 Chat 后刷新，且当前没有触发既有自动展开行为
- **THEN** Chat 仍位于左侧窄栏，用户可重新展开同一会话

#### Scenario: Keep an existing pending goal visible after restoration
- **WHEN** 已保存的左侧 Chat 为收起态，重新打开工作台时当前会话仍有待确认目标
- **THEN** Chat 按既有目标确认规则在左侧展开，用户能够处理该目标
- **AND** 不因恢复布局而切回浮动，也不自动确认目标或启动任务

#### Scenario: Retain the preferred width while the viewport limits the rendered pane
- **WHEN** 已保存的侧栏宽度大于当前视口允许的宽度，用户刷新页面后再扩大视口，期间没有主动调宽
- **THEN** 受限时按现有响应式规则展示，关键操作保持可达
- **AND** 空间重新足够时恢复用户保存的宽度，而不是把临时受限宽度作为新偏好

#### Scenario: Read browser state created before layout persistence
- **WHEN** 工作台读取包含原有会话、文字草稿、展开状态和浮动几何，但缺少摆放与侧栏宽度字段的旧记录
- **THEN** Chat 默认浮动，首次嵌入左侧时采用 380px 默认宽度并受当前视口约束
- **AND** 原有字段仍按既有规则恢复，无需用户清除网站数据

#### Scenario: Keep layout and reminder choices independent
- **WHEN** 用户已有任务提醒开关选择，切换 Chat 摆放或调整侧栏宽度后刷新，再操作任务提醒开关
- **THEN** 布局操作及其恢复不改变原提醒选择，提醒操作也不重置 Chat 摆放与宽度
- **AND** 通知点击仍可在当前摆放模式下打开对应会话
