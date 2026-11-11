# Spec Delta

## MODIFIED Requirements

### Requirement: Local browser access protects server-owned execution

模型凭据的持久化、模型请求和工具执行 MUST 留在本地 Server。模型配置表单 SHALL 仅在内存中临时承接用户主动输入的 Key 并提交给本地设置或测试接口；前端 MUST NOT 读取已保存 Key 明文、将 Key 写入浏览器持久存储、直接调用模型服务或执行工程命令。API SHALL 验证输入和目标归属，仅允许配置的本地访问来源；用户级模型记录 SHALL 受同一 Host/Origin 限制，不通过项目目录或客户端文件路径选择其归属。连接失败或操作失败 SHALL 提供真实且脱敏的反馈，不伪造执行成功。

#### Scenario: A request targets an invalid scope or origin
- **WHEN** 写请求的目标不属于配置项目，或来自不许可的浏览器来源
- **THEN** Server 拒绝执行并返回可理解的错误，不修改 Task 或启动工具

#### Scenario: Submit a model key without exposing the saved credential
- **WHEN** 用户在设置表单输入并保存 Key，随后重新打开该模型
- **THEN** Key 仅通过本地接口提交，重新读取只返回已保存状态，浏览器持久存储、消息、事件和公共日志没有该 Key 明文

### Requirement: Workbench uses the selected compact header

工作台 SHALL 采用 H2 上下分区：项目顶栏显示品牌、当前项目、本地工作台上下文及统一设置入口，不再保留独立提醒入口；紧贴看板的任务工具栏显示任务标题、真实总数/执行中/已完成统计、任务搜索及文字标注的“任务演进”入口。顶栏 SHALL 直接打开同一设置弹窗，包含模型与通知分类；桌面和窄屏入口均使用纯齿轮图标，悬停说明和可访问名称为“设置”，不常驻设置文字。当前项目 SHALL 作为上下文展示，不伪装为尚不存在的项目切换入口；页面 MUST NOT 再常驻独立的大宣传标题与说明区。任务搜索 SHALL 继续按任务标题或 ID 筛选当前看板，并可通过 Ctrl/Cmd+K 聚焦；窄屏可用明确命名的搜索图标展开同一搜索框，Escape 收起并返回入口。任务演进 SHALL 打开既有演进视图和共用任务详情，不新增页面或简化详情。

#### Scenario: Open the compact Index
- **WHEN** 用户打开有真实任务的 Index
- **THEN** 项目上下文与任务工具按 H2 分区，统计来自实际任务，工具栏后直接进入看板
- **AND** 统一设置入口和任务演进入口均可识别并可通过键盘操作，模型与通知从同一设置入口到达

#### Scenario: Find a task from the collection toolbar
- **WHEN** 用户使用 Ctrl/Cmd+K 或任务搜索入口，输入已有任务的标题片段或 ID
- **THEN** 同一个搜索框获得焦点，当前看板只显示匹配任务，清空后恢复
- **AND** 该操作不创建任务或发送消息；窄屏搜索与清空/收起操作不撑宽页面

#### Scenario: Open model settings from any conversation
- **WHEN** 用户从 Main 或 Task 会话所在工作台点击顶栏设置入口
- **THEN** 打开同一份用户级模型设置，当前会话、草稿、附件和后台执行保持原归属

### Requirement: Browser alert controls reflect notification and sound capability

工作台 SHALL 将提醒控制放在统一设置的通知分类内，以一个“任务提醒”开关控制系统通知和提示音，分别显示两种只读能力，不增加逐方式开关。展开、切换分类、收起或查看设置 MUST NOT 改变提醒开关、申请系统权限或播放声音，也不保存或测试模型。页面初次打开或刷新后 SHALL 默认关闭提醒，仅由用户明确开启时申请所需通知权限并启用声音、播放一次短试听；浏览器授权与页面开关 SHALL 分别表达。准备期间 SHALL 显示等待反馈并防止重复启用，关闭再打开设置不得重复申请。

关闭状态 SHALL 说明开启的后果，不把尚未启用显示为失败。开启后整体状态 SHALL 依据实际能力显示“已开启”“仅系统通知”“仅提示音”或“暂不可用”，各方式分别说明授权/可用性。任一能力被拒绝、不支持或执行失败时，另一项可用能力 SHALL 继续按规则工作，聊天和 Task 执行 MUST 正常继续。失败说明 SHALL 放在对应方式旁，拒绝通知时指引浏览器网站权限；可重试的失败 SHALL 提供明确用户触发的重新尝试，复用启用动作，不自动重试或绕过拒绝权限，也不为不支持的方式提供无效重试。关闭提醒 SHALL 停止此后消息的通知与提示音，不撤销历史消息或暂停任务。范围 SHALL 说明仅当前页面生效、刷新需重新开启；通知即时生效，无模型保存依赖。

#### Scenario: The user enables alerts for the first time
- **WHEN** 用户从设置进入通知并开启任务提醒，允许通知且浏览器允许声音播放
- **THEN** 界面等待后显示两种方式可用并播放一次试听，此前页面加载和查看设置未弹出权限请求

#### Scenario: Notification permission is denied
- **WHEN** 用户拒绝系统通知权限，但声音已成功启用
- **THEN** 整体显示“仅提示音”，系统通知说明未授权并指引网站权限，新符合类型消息仍播放提示音，正文保留在会话

#### Scenario: Sound is unavailable while notifications are allowed
- **WHEN** 通知已授权但声音被阻止、不受支持或无法播放
- **THEN** 整体显示“仅系统通知”，声音状态及原因如实显示，新符合类型消息仍显示系统通知

#### Scenario: The user disables alerts and later refreshes
- **WHEN** 用户关闭提醒，继续接收消息并刷新页面
- **THEN** 消息和任务继续更新，不播放提示音或显示新通知；刷新后仍需用户主动开启，不因已有通知授权自动启用

#### Scenario: Inspect reminder details without enabling them
- **WHEN** 用户只打开设置、切换模型与通知并关闭，没有开启任务提醒
- **THEN** 提醒仍关闭，无权限请求、试听、模型写入或测试，关闭后焦点返回设置入口

#### Scenario: Retry unavailable channels explicitly
- **WHEN** 开启后存在可重试的能力失败，用户点击“重新尝试”
- **THEN** 显示等待并防止并行重试，按当前浏览器权限重新准备能力及试听，反馈真实可用方式；失败或拒绝不显示为已完全开启

#### Scenario: Model settings cannot be read
- **WHEN** 模型配置查询失败，用户切换通知分类
- **THEN** 用户仍可查看、开启和关闭当前页面提醒，通知不依赖模型查询或保存成功

## ADDED Requirements

### Requirement: Model settings use the selected refined B1 dialog

统一设置 SHALL 采用已确认的 T2 居中弹窗：桌面约 876px 宽、500px 稳定高度且受可用视口限制，左侧为约 114px 的模型/通知分类，右侧模型页保留 B1 内容，约 300px 模型库及添加/编辑区域旁统一呈现默认、Main、TaskLead、Worker 四行分配。分类 SHALL 仅显示图标、名称与选中高亮，MUST NOT 显示“编辑中”“未配置”等状态标签。模型共享范围 SHALL 在模型页说明，MUST NOT 把当前页面通知描述为全局配置。

连接详情 SHALL 集中在模型库，分配区不重复地址和模型编辑入口；显式覆盖角色 SHALL 显示“单独指定”，恢复继承后移除此标记。添加/编辑 SHALL 只提供接口类型、API 地址、API Key、模型 ID 及测试、保存、适用的取消操作，不显示高级选项或能力开关；编辑期间保存模型 SHALL 是唯一主操作，右侧完成操作隐藏。切换分类 SHALL 保留未保存模型表单及临时 Key，通知页提供返回表单入口；关闭设置丢弃未保存模型草稿。保存任何模型成功后 SHALL 返回模型库并留在设置，允许继续配置通知；不自动发送消息。非编辑状态 SHALL 支持完成并关闭，角色选择提交后以服务端确认结果为准。

窄屏 SHALL 将分类改为横向、模型内容改为可滚动单列，长名称和地址不侵入相邻区域或撑宽页面；分类方向键与 Home/End、表单标签、测试反馈及 Escape 关闭 SHALL 可访问，关闭后焦点返回可用入口。原型的方案切换工具、示例数据及模拟测试 MUST NOT 成为正式界面内容。

#### Scenario: Configure one default model first
- **WHEN** 用户首次打开设置并保存默认模型
- **THEN** 只需填写一份四字段模型信息，三个角色自动继承，无需逐角色操作
- **AND** 保存前右侧没有与保存竞争的完成主按钮
- **AND** 保存后仍在设置中，用户可继续配置通知或主动关闭

#### Scenario: Identify and remove a Worker override
- **WHEN** 用户为 Worker 单独选择模型，随后恢复使用默认模型
- **THEN** Worker 行先显示所选模型及单独指定标记，恢复后显示使用默认模型并移除标记
- **AND** Main 和 TaskLead 的设置不因该操作改变

#### Scenario: Keep add and edit actions distinct
- **WHEN** 用户打开添加或编辑表单，进行测试后选择取消或保存
- **THEN** 测试不自动保存，取消不保存草稿，保存成功后模型库才更新；未保存值不能显示为已保存配置

#### Scenario: Use long connection details on narrow and desktop screens
- **WHEN** 用户在 1280×720 桌面或 360×720 窄屏使用包含长名称、长地址的设置
- **THEN** 模型库、四行分配、测试和保存均可访问，内容在所属区域换行或截断，页面不横向溢出

#### Scenario: Keep a model draft while checking notifications
- **WHEN** 用户已输入未保存的模型信息，切换通知、操作提醒，再返回模型
- **THEN** 原四字段、临时 Key 和模型测试状态保留，未保存草稿未进入模型库；导航始终只有图标、模型/通知名称及选中高亮

### Requirement: Connection testing and saving provide separate truthful feedback

模型表单 SHALL 提供独立“测试连接”操作，并呈现测试中、成功或具体失败。测试中 SHALL 防止重复测试和并行保存；测试结束后输入保留，失败后用户可修改并重试，也可独立保存有效配置。用户修改测试相关字段后 SHALL 清除旧结果，旧输入对应的迟到结果 MUST NOT 覆盖当前表单。保存失败、配置冲突及角色选择失败 SHALL 保留用户输入和此前服务端确认值，并说明原因；MUST NOT 将测试成功或未完成的写入显示为配置已保存。

#### Scenario: Show a real connection test result without saving
- **WHEN** 用户对尚未保存的模型执行测试并收到服务端成功响应
- **THEN** 表单显示测试成功，输入仍在，模型库和分配保持此前确认状态

#### Scenario: Ignore a result for changed input
- **WHEN** 一个测试尚未结束，用户修改 API 地址、Key、接口类型或模型 ID
- **THEN** 旧结果不再显示为当前输入已通过测试，用户可测试更新后的输入

#### Scenario: Preserve input after test or save failure
- **WHEN** 测试失败，或保存遭遇写入失败、过期配置冲突
- **THEN** 输入保留并展示对应反馈；此前已保存模型和已确认角色选择不被未保存值替代

### Requirement: Missing model setup has a direct nonblocking path

没有有效模型配置时，工作台 SHALL 显示明确提示及“配置模型”入口，直接打开同一模型设置弹窗，仅要求建立默认模型。用户 SHALL 仍能查看历史任务和会话、编辑并保留草稿；尝试发送或执行被配置校验拒绝时 SHALL 提供对应入口，不显示消息已发送或工作已启动。配置完成后 SHALL 保留原会话、文字和附件，用户自行发送，MUST NOT 自动补发。已有受支持配置可用时 SHALL 如实显示来源，不因没有新增全局记录而错误阻断。

#### Scenario: Set up a model from an unsent draft
- **WHEN** 用户已有文字和附件草稿，在未配置状态尝试发送并进入模型设置
- **THEN** 草稿保留，消息未提交；保存默认模型后留在设置，关闭设置返回原会话，由用户自行发送

#### Scenario: Read history before setup
- **WHEN** 尚无有效模型配置，用户只查看已保存任务、消息或成果
- **THEN** 历史和真实状态可访问，不要求先完成模型配置，也不自动弹出阻断历史阅读的设置窗口
