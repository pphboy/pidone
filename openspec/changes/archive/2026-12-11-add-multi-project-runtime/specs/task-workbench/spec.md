# Spec Delta

## ADDED Requirements

### Requirement: The project control panel uses the selected unified B layout

未选项目时 SHALL 展示全局项目控制面板；在项目工作台 SHALL 以左上角目录和项目名打开同一管理内容的居中 Dialog（用户确认的 B 方案）。列表展示实际登记项目、仓库路径、当前 Tab 标记、Runtime 状态、可用的执行中 Task 计数及必要准备／错误反馈；支持按名称或路径搜索、添加、打开、在新 Tab 打开和项目级启停／移除。关闭窗口保留底下工作台，不增加常驻项目侧栏或改动原任务导航。

#### Scenario: Control projects before entering a workbench
- **WHEN** 用户访问新服务根地址
- **THEN** 项目首页显示真实登记集合；无项目时提示添加本地 Git 仓库，不渲染无归属的看板、会话或项目设置，不启动项目 Runtime

#### Scenario: Manage another project from the existing project entry
- **WHEN** 用户在 A 的 Chat、看板或其他项目视图激活顶栏目录和项目名
- **THEN** 居中控制面板展示所有登记项目，标明 A 是本 Tab 的项目，可按完整路径区别同名项目
- **AND** 只浏览、搜索或关闭窗口不改变 A 的当前会话、草稿、原视图及后台执行；关闭恢复入口焦点

#### Scenario: Open, start, stop, and remove from the project list
- **WHEN** 用户在列表选择打开 B、在新 Tab 打开 B、单独启停 B 或从行内次级菜单移除 B
- **THEN** 打开当前 Tab 或新 Tab 的动作明确不同；仅启停和移除不隐式切换当前项目
- **AND** 活动执行停止和移除均有目标路径与实际影响确认，操作中保留真实状态，失败提供具体原因，不伪造成功或清空其他项目的状态

#### Scenario: Observe lifecycle changes from another tab
- **WHEN** 控制面板或项目首页可见，另一个 Tab 启停、添加或移除项目
- **THEN** 列表及状态随实际登记与运行结果更新，不把历史 Task 记录或未启动 Runtime 冒充活动执行，也不为读取列表而初始化所有项目

#### Scenario: Use the compact panel on narrow screens and with a keyboard
- **WHEN** 用户在桌面或 360px 宽的视口打开项目窗口，使用键盘查找项目、操作及退出
- **THEN** 列表、长路径、目录选择与操作可阅读和访问，控件具备本地化名称、焦点与状态文字；窗口及页面不产生整页横向溢出
- **AND** 沿用工作台的统一主题、按钮、Dialog 顶栏、焦点恢复与双语文案，不出现原型方案切换或演示状态

### Requirement: Adding a project selects only a local repository directory

添加入口 SHALL 提供本机目录浏览和绝对路径输入，显示所选 Git 仓库真实路径；目录列表来自运行 PiDone 的本机而非浏览器上传，仅列出选择目录所需信息。添加 SHALL 仅登记仓库，自行使用系统分配的数据目录，不要求选择数据目录、绑定旧数据或上传仓库。错误保留输入并就地反馈。

#### Scenario: Browse directories and add a project
- **WHEN** 用户从项目首页或控制面板添加项目，通过上级／子目录浏览或粘贴绝对路径选中 Git 仓库根目录
- **THEN** 明确的“添加并打开”操作登记该项目并在当前 Tab 打开，成功后显示其名称和工作台；不修改仓库或要求运行数据目录

#### Scenario: Reject an invalid or duplicate repository selection
- **WHEN** 用户选择非 Git 目录、重复仓库或无法访问的路径
- **THEN** 添加窗口保留输入和目录选择，显示拒绝原因，列表和已打开项目不受影响

### Requirement: Each tab owns its project navigation and links

工作台 URL SHALL 含稳定项目 ID，Tab 的项目身份由其自身地址确定，标题及顶栏明确所属项目。项目切换只改变选定 Tab；打开新 Tab 不改变原 Tab。刷新、返回及项目内的任务、会话、附件、原型和通知相关入口 MUST 继续携带所属项目身份，不使用共享的当前项目或跨项目回退。

#### Scenario: Keep two tabs on different projects
- **WHEN** 用户在 Tab 1 打开 A，通过新 Tab 入口打开 B，再刷新两者或把 Tab 1 切到 C
- **THEN** 每个 Tab 始终依据自身地址访问所选项目，Tab 2 保持 B 的会话和执行进展；更改一个 Tab 的选择不会改写另一个 Tab 的选择

#### Scenario: Open a project-specific link
- **WHEN** 用户通过 A 的任务、会话、已发送附件或独立原型相关入口阅读、刷新或返回
- **THEN** 入口解析 A 的相应对象并在 A 工作台返回；找不到对象或 A 已移除时显示明确不可用，不从 B 读取同名对象或自动打开其他项目

#### Scenario: An open project stops or fails
- **WHEN** 当前项目被显式停止、移除或初始化失败
- **THEN** Tab 仍识别原项目，展示实际状态和可用的启动／重试或项目管理入口；不继续发送消息或显示不存在的活动执行，不自动切换项目

### Requirement: Browser workbench state is scoped by project identity

项目级查询缓存、会话选择、草稿及引用、文件阅读、布局、消息中心已读记录与实时游标 SHALL 按项目隔离；旧无项目归属的浏览器记录不得隐式映射给新项目。文字草稿与既有持久布局在同一项目恢复；语言及任务提醒开关保留既有浏览器／同源偏好，不变为跨项目服务端配置。页内待发送文件仍按原有页面生命周期保存，切换项目离开页面前提示会丢失的待发送附件及既有未保存保护，不自动发送或持久化文件。

#### Scenario: Switch with independent drafts
- **WHEN** 用户在 A 保存文字草稿、引用和并排布局，切换到 B 或在新 Tab 打开 B，随后返回 A
- **THEN** B 不显示或发送 A 的草稿、引用、会话选择或布局；A 恢复其已保存的项目状态。A 页内待发送附件在打开新 Tab 时仍保留，若同 Tab 切换将离开原页面则明确提示并可取消

#### Scenario: Old responses cannot enter a different project
- **WHEN** A 的消息响应、实时输出或文件请求尚在途，用户切换当前 Tab 到 B
- **THEN** B 不显示 A 的文本、任务、执行状态、错误、候选项、通知或文件；B 的游标从 B 的实际快照／事件建立，A 的响应不写入 B 的缓存或草稿

#### Scenario: Shared and private settings remain clear
- **WHEN** A、B 在同一浏览器源下打开，用户保存 A 的 Main 或 TaskLead 思考配置、角色指令、Skill 选择、消息已读状态或布局，或修改用户级模型库
- **THEN** 前一组操作仅影响 A；用户级模型、全局 Skills 与 Global 记忆仍使用既有共享范围与生效规则，语言和提醒偏好仍属于该浏览器访问范围

## RENAMED Requirements

- FROM: `### Requirement: Service log export streams the saved project snapshot`
- TO: `### Requirement: Service log export streams the saved process snapshot`

## MODIFIED Requirements

### Requirement: Reference-based workbench reflects real objects

Web UI SHALL 采用用户确认的 A 紧凑看板/Card、H2 Header 与最终 D1 一体输入框，提供独立或按需并排的 Chat 与项目文件、Session 列表、三列 Task 看板、详情及独立任务演进入口。Layer 和 Scope SHALL 作为内部组织结构，不为其增加管理页面。界面 MUST 使用真实服务端记录，不将原型演示任务、假进度或假日志作为真实执行数据。

#### Scenario: Open an unused workbench
- **WHEN** 用户进入已打开且尚未创建任何 Task 的项目
- **THEN** 看板展示真实空状态，用户通过 Main Chat 开始讨论和确认目标，而不是看到原型预置的运行任务


### Requirement: Local browser access protects server-owned execution

模型凭据的持久化、模型请求和工具执行 MUST 留在本地 Server。模型配置表单 SHALL 仅在内存中临时承接用户主动输入的 Key 并提交给本地设置或测试接口；前端 MUST NOT 读取已保存 Key 明文、将 Key 写入浏览器持久存储、直接调用模型服务或执行工程命令。API SHALL 验证输入、登记的项目身份和项目内目标归属，仅允许配置的本地访问来源；用户级模型记录 SHALL 受同一 Host/Origin 限制，不通过项目目录或客户端文件路径选择其归属。连接失败或操作失败 SHALL 提供真实且脱敏的反馈，不伪造执行成功。

#### Scenario: A request targets an invalid scope or origin
- **WHEN** 项目级读取或写入请求缺少有效的项目身份、目标不属于指定项目，或来自不许可的浏览器来源
- **THEN** Server 拒绝访问并返回可理解的错误，不读取其他项目的数据、不修改 Task 或启动工具

#### Scenario: Submit a model key without exposing the saved credential
- **WHEN** 用户在设置表单输入并保存 Key，随后重新打开该模型
- **THEN** Key 仅通过本地接口提交，重新读取只返回已保存状态，浏览器持久存储、消息、事件和公共日志没有该 Key 明文


### Requirement: Typed messages and notifications preserve conversation context

聊天 SHALL 为 `completion` 和 `attention` 分别显示可读的“已完成”“需关注”标签，不仅以颜色区分。系统通知 SHALL 包含所属项目名称、Main 会话名称、消息类型和公开正文摘要。消息到达时 MUST 保留用户当前会话；用户点击通知时 SHALL 尝试使工作台回到前台，并在该消息所属项目的 Tab 按「Opening a message leads to its exact source in Main Chat」定位原消息，保留各会话未发送草稿。通知内容 MUST 使用该消息的公开内容边界，不含私有推理或服务端凭据。

#### Scenario: A message arrives in another Main conversation
- **WHEN** 用户正在会话 B，发起任务的会话 A 收到 `completion` 消息
- **THEN** 通知展示所属项目、会话 A 的名称、完成类型和结果摘要，当前会话仍为 B；点击通知后定位并聚焦会话 A 的原交付消息，交付成果仍可打开，两个会话各自的草稿保留

#### Scenario: The user reads typed messages without system notification permission
- **WHEN** 用户未授权系统通知并打开包含完成及需关注消息的会话
- **THEN** 完整正文与对应文字标签可读，消息仍属于原 Main 会话

#### Scenario: Project ownership is preserved across tabs
- **WHEN** A、B 项目分别打开在不同 Tab，A 收到符合提醒条件的 Main 消息
- **THEN** 提醒来自 A 的连接并明确展示 A 项目；点击通知尝试定位 A 的对应会话和原消息，不改变 B Tab 的项目、会话或草稿
- **AND** B 的事件、历史重放和游标不会触发或抑制 A 的提醒


### Requirement: Main exposes the shared thinking preference in context

Main Chat SHALL 在输入区提供 ThinkingLevel 控件，并明确说明该设置由当前项目的所有 Main 会话共用。控件 SHALL 展示当前模型可用的档位和服务端确认的当前配置；Task Chat 不提供此 Main 设置。保存失败时 MUST 如实提示，不能把未保存的值显示为已保存。当前 Main 正在回复时，界面 SHALL 明确修改对后续新调用生效，不宣称已改变进行中的回复。

#### Scenario: Change the preference and switch Main conversations
- **WHEN** 用户在当前项目的 Main A 保存一个有效档位，再切换到同项目 Main B
- **THEN** 两个会话的控件展示同一个服务端当前配置，并能识别其共享作用范围

#### Scenario: Save while a Main response is running
- **WHEN** 当前 Main 仍在生成回复，用户保存新的 ThinkingLevel
- **THEN** 界面说明设置已保存且后续新调用生效，不把当前回复显示为已切换档位

#### Scenario: The model cannot adjust thinking or saving fails
- **WHEN** 当前模型不支持可调思考档位，或保存请求失败
- **THEN** 界面分别给出能力说明或保存错误，不提供虚假的有效选项或成功反馈


### Requirement: Main thinking choices use a compact menu

Main Chat SHALL 在附件旁显示紧凑的 ThinkingLevel 按钮，以灰色刻度图标、服务端确认的有效档位及下拉箭头呈现。按钮 SHALL 与附件按钮同高，默认使用透明背景，悬停和展开时使用浅灰反馈，键盘聚焦时有清楚的焦点指示。输入栏 MUST NOT 在档位前显示“思考”文字。按钮 SHALL 有可访问名称，打开后以单列展示当前模型支持的档位，用高亮和勾选标识确认值。

用户 SHALL 可通过指针或键盘打开菜单，使用方向键浏览并确认档位。确认、Escape 或点击菜单外部 SHALL 关闭菜单。确认或 Escape 后焦点 SHALL 返回按钮。选中状态 MUST 与服务端确认的有效值一致，选择当前有效值不重复写入。保存中 MUST 防止重复写入，失败时 MUST 保留此前确认值并说明原因。选项 SHALL 根据真实模型能力生成，菜单 SHALL 保持在可用视口内，较多选项在窄屏下仍需可访问。菜单及可访问描述 SHALL 说明当前项目的所有 Main 共用及后续新调用生效的边界。Task Chat 不提供此 Main 设置。

#### Scenario: Choose and revisit a shared thinking level
- **WHEN** 用户在当前项目的 Main A 打开菜单并选择一个有效档位，保存成功后切换到同项目 Main B 或刷新页面
- **THEN** 菜单入口显示同一个服务端确认的有效档位，两个 Main 使用同一份已保存设置

#### Scenario: Preserve the confirmed selection when saving fails
- **WHEN** Thinking 设置保存请求尚未完成或最终失败
- **THEN** 保存中不能重复提交档位，失败后仍展示此前确认值与具体失败反馈
- **AND** 模型不可调整或能力读取失败时，不呈现虚假的可用档位

#### Scenario: Access thinking choices and their scope in a narrow viewport
- **WHEN** 模型提供七个 Thinking 档位，用户在 360px 宽的视口打开思考菜单或需要了解设置作用范围
- **THEN** 用户能通过菜单及键盘访问各个有效档位，页面不因选项数量变宽
- **AND** 能按需得知当前项目的所有 Main 共用设置及后续新调用生效的边界

#### Scenario: Inspect or dismiss the thinking menu without saving
- **WHEN** 用户打开菜单后只浏览、按 Escape、点击外部或确认当前有效档位
- **THEN** 按钮和菜单保持此前确认值，不发出设置写入请求
- **AND** 按 Escape 或确认后焦点回到按钮，输入区仍区分按钮焦点与文字编辑焦点


### Requirement: Workbench uses the selected compact header

工作台 SHALL 采用 H2 上下分区：项目顶栏显示品牌、当前项目、本地工作台上下文、「消息」铃铛及统一设置入口，不保留独立提醒设置入口；紧贴看板的任务工具栏显示任务标题、真实总数/执行中/已完成统计及任务搜索。顶栏 SHALL 直接打开同一设置弹窗，包含模型与通知分类；桌面和窄屏入口均使用纯齿轮图标，悬停说明和可访问名称为“设置”，不常驻设置文字。当前项目 SHALL 通过目录图标、项目名称和展开指示明确展示本 Tab 的项目身份，并作为统一项目控制面板的入口；页面 MUST NOT 再常驻独立的大宣传标题与说明区。任务搜索 SHALL 在同一个搜索框按标题、ID 或任意标签文字做不区分大小写的部分匹配，并可通过 Ctrl/Cmd+K 聚焦；折叠未展示的标签仍 SHALL 参与搜索。窄屏可用明确命名的搜索图标展开同一搜索框，Escape 清空文字、收起搜索并返回入口，保留独立的标签筛选。

#### Scenario: Open the compact Index
- **WHEN** 用户打开有真实任务的 Index
- **THEN** 项目上下文与任务工具按 H2 分区，统计来自实际任务，工具栏后直接进入看板
- **AND** 相邻的消息和设置入口可区分，均可通过键盘操作；模型与通知控制仍从同一设置入口到达

#### Scenario: Find a task from the collection toolbar
- **WHEN** 用户使用 Ctrl/Cmd+K 或任务搜索入口，输入已有任务的标题片段或 ID
- **THEN** 同一个搜索框获得焦点，当前看板只显示匹配任务；清空文字后恢复符合其余筛选条件的任务
- **AND** 该操作不创建任务或发送消息；窄屏搜索与清空/收起操作不撑宽页面

#### Scenario: Open model settings from any conversation
- **WHEN** 用户从 Main 或 Task 会话所在工作台点击顶栏设置入口
- **THEN** 打开同一份用户级模型设置，当前会话、草稿、附件和后台执行保持原归属

#### Scenario: Match a tag that is absent from the title and collapsed on the card
- **WHEN** 任务标题和 ID 均不含 `回归验证`，其折叠标签包含该名称，用户搜索 `回归验证`
- **THEN** 该 Task 仍出现在结果中，匹配标签在卡片上可见
- **AND** 搜索 `ux` 可以匹配标签 `UX`，无需专用查询语法


### Requirement: Settings display a bounded service log tail
「诊断」的「服务日志」页签 SHALL 仅在进入或手动刷新时读取有上限的尾部，必要时跨轮转文件，用单个可滚动、可选择的纯文本区域按原顺序保留换行与缩进。界面 SHALL 用中英文固定文案区分尾部查看与完整导出，并明确其为整个 PiDone 进程的服务诊断而非当前项目的 Task 执行日志。

#### Scenario: Inspect recent output
- **WHEN** 用户打开日志或手动刷新
- **THEN** 视图定位底部，用户可向上翻阅已加载内容；离开该分类后不发起查询，不轮询或订阅


### Requirement: Service log export streams the saved process snapshot
导出 SHALL 将导出开始时仍保留的全部已保存日志按从旧到新流式传输为单个 `.log` 文件，不在服务端或浏览器 JS 内存载入全文。读取、导出失败和空日志不得显示为成功。接口 SHALL 沿用 Host/Origin 校验，只访问 PiDone 用户数据根内应用拥有的固定进程日志文件，不接受客户端路径。

#### Scenario: Export a log larger than the tail
- **WHEN** 用户导出有更早内容的日志且导出期间产生新写入或轮转
- **THEN** 成功下载包含快照内尾部之前的旧记录，不漏段、不重复，不包含快照开始前已淘汰的历史或边界后的内容

#### Scenario: Inspect diagnostics from two projects
- **WHEN** 项目 A、B 在同一进程运行，用户分别从两个项目读取服务日志或导出
- **THEN** 两处读取同一进程所保留的诊断日志，并明确其进程范围；各项目的 Task 执行日志和 Task 记录导出仍只属于相应项目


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
- **THEN** 同一浏览器在相同项目恢复并排及原右侧视图，使用现有宽度偏好并限幅
- **AND** 明确退出并排并停留在工作视图后，刷新默认进入看板；每个项目独立恢复布局，缺失或无效布局记录不影响其他项目或偏好，本地存储不可用不妨碍当前页切换

#### Scenario: Restore standalone Chat and its session
- **WHEN** 用户在同一项目的独立 Chat 普通刷新，包括从并排通过 Chat 导航转入独立 Chat 后
- **THEN** 桌面和窄屏均直接选中独立 Chat，无看板闪现，不恢复并排；恢复原有效 Main 或 Task 会话及该会话文字草稿
- **AND** 会话失效时沿用既有会话回退且不离开 Chat；主动离开独立 Chat 或没有有效布局记录时，刷新不自动进入 Chat

#### Scenario: Temporarily hide split Chat when space is insufficient
- **WHEN** 缩窄窗口或在窄屏刷新已记住的并排布局
- **THEN** 单栏显示原工作视图且页面不横向溢出，不清除并排偏好；空间恢复且未主动退出时重新并排

#### Scenario: Goal confirmation arrives without moving visible Chat
- **WHEN** 当前会话收到新的待确认目标
- **THEN** 可见 Chat 在原位置展示确认卡，出现、确认及拒绝均不改变并排、右侧视图或分隔线
- **AND** Chat 不可见时仍保持隐藏，包括窄屏暂不显示的并排 Chat；用户可以通过铃铛或 Notify 主动打开原卡片

#### Scenario: Task details leave split layout intact
- **WHEN** 在并排工作区打开并关闭任务详情
- **THEN** 原并排、宽度及右侧视图保持，关闭保留入口焦点返回；用户主动从详情打开会话仍沿用原行为


### Requirement: Project files expose bounded read-only text

项目文件 SHALL 按需浏览当前项目登记的仓库，不随会话或 Task 切换。服务端 SHALL 使用 Node 内建 `fs` 按需、有界列目录和读取普通文件，无原生读取组件。接口 SHALL 沿用本机 Host/Origin 校验与项目忽略规则，拒绝绝对路径、越界、链接逃逸和非普通文件，排除 Git 元数据、整个 PiDone 受管数据根（含其他项目数据）、凭据存储及 Task worktree；该项目文件能力不提供项目外文件内容访问。常规路径校验不保证其他本机进程在校验与打开之间替换目录时的隔离。预览 SHALL 使用只读 CodeMirror 6 显示有界 UTF-8 原文，支持选择、复制、键盘阅读，不解释或执行内容，不写回、不发送、不附加。加载、空、无权限、消失、超限和不支持格式 SHALL 就地反馈，不得错配前一次响应。

#### Scenario: Browse on desktop and narrow screens
- **WHEN** 首入文件视图，选目录和文件，或在窄屏从阅读返回
- **THEN** 不自动打开文件；宽屏目录和预览并排，窄屏通过有本地化可访问名称及悬停与键盘焦点提示的返回图标回到目录，并将焦点还给所选文件；不改变聊天收件人或草稿

#### Scenario: Deny file paths outside the safe project scope
- **WHEN** 请求越界、受保护数据、被忽略路径或非普通文件
- **THEN** 接口不返回内容，也不改变会话引用或附件权限


### Requirement: 项目文件目录栏搜索

项目文件 SHALL 在目录栏顶部提供就地搜索，按文件名或项目相对路径做不区分大小写的片段匹配，覆盖当前项目登记仓库内尚未展开的目录。非空查询以结果替代目录树，显示文件名与所在目录，支持键盘选择和打开；空查询 SHALL 保留或恢复目录展开、滚动位置，且不得自动打开文件。结果 SHALL 使用现有只读预览。

#### Scenario: 在未展开目录中定位文件
- **WHEN** 输入匹配多个未展开目录内同名文件的搜索词
- **THEN** 结果以所在目录区分同名文件，支持指针或键盘打开，清空后恢复原目录状态

#### Scenario: 宽栏并排与窄栏返回
- **WHEN** 从搜索结果打开预览
- **THEN** 空间足够的独立或 Chat 并排视图同时呈现结果和预览；紧凑视图可回到原查询、结果位置和焦点，且不改变 Chat 会话、草稿或附件，也不退化原目录阅读返回行为
