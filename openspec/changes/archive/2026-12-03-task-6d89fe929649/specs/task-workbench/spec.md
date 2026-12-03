## MODIFIED Requirements

### Requirement: Model settings use the selected refined B1 dialog

统一设置 SHALL 使用紧凑的居中弹窗并受可用视口限制。模型、Skills、Agent、通知、回收站、语言和诊断与导出 SHALL 共享同一标题栏与关闭入口，切换分类时标题、关闭按钮、导航位置及窗体边界保持稳定。桌面为左侧分类、右侧内容区，模型页的模型库及添加或编辑区域旁统一呈现默认、Main、TaskLead、Worker 四行分配。分类 SHALL 仅显示图标、名称与选中高亮，MUST NOT 显示“编辑中”“未配置”等状态标签。模型共享范围 SHALL 在模型页说明，MUST NOT 把当前页面通知描述为全局配置。回收站 SHALL 明确只属于当前项目。

连接详情 SHALL 集中在模型库，分配区不重复地址和模型编辑入口。显式覆盖角色 SHALL 显示“单独指定”，恢复继承后移除此标记。添加和编辑 SHALL 只提供接口类型、API 地址、API Key、模型 ID 及测试、保存、适用的取消操作，不显示高级选项或能力开关。编辑期间保存模型 SHALL 是唯一主操作，右侧完成操作隐藏。切换包括 Skills 和 Agent 在内的分类 SHALL 保留未保存模型表单、临时 Key 和测试状态。通知页 SHALL 仅呈现通知相关内容，用户通过“模型”分类返回原表单。关闭设置丢弃未保存模型草稿。保存任何模型成功后 SHALL 返回模型库并留在设置，允许继续配置通知，并由用户自行发送后续消息。非编辑状态 SHALL 支持完成并关闭，角色选择提交后以服务端确认结果为准。

窄屏 SHALL 将七个分类改为可访问的横向导航、模型内容改为可滚动单列，长名称和地址不侵入相邻区域或撑宽页面。分类方向键与 Home/End SHALL 能访问全部七个分类，表单标签、测试反馈及 Escape 关闭 SHALL 可访问，关闭后焦点返回可用入口。原型的方案切换工具、示例数据及模拟测试 MUST NOT 成为正式界面内容。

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
- **THEN** 测试不自动保存，取消不保存草稿，保存成功后模型库才更新，未保存值不能显示为已保存配置

#### Scenario: Use long connection details on narrow and desktop screens
- **WHEN** 用户在 1280×720 桌面或 360×720 窄屏使用包含长名称、长地址的设置
- **THEN** 模型库、四行分配、测试和保存均可访问，内容在所属区域换行或截断，页面不横向溢出

#### Scenario: Keep a model draft while checking notifications
- **WHEN** 用户已输入未保存的模型信息，切换通知、操作提醒，再通过“模型”分类返回
- **THEN** 通知页没有模型草稿状态或返回表单按钮，原四字段、临时 Key 和模型测试状态在返回后保留
- **AND** 未保存草稿未进入模型库，导航始终只有图标、当前七个分类名称及选中高亮

#### Scenario: Visit the recycle bin without losing a model draft
- **WHEN** 用户编辑模型时切换回收站，查看任务后返回模型
- **THEN** 原模型表单、临时 Key 和测试状态保留，回收站不要求先配置或保存模型

### Requirement: Gear settings use responsive category navigation
齿轮设置 SHALL 保留模型、Skills、Agent、通知、回收站、语言和诊断与导出七个分类；切换分类时标题、关闭按钮及导航位置保持稳定，长内容可滚动。导航与正文 SHALL 共用弹窗白底，以留白分隔，不用整块灰底或贯穿竖线；只有当前分类常驻浅灰蓝高亮，悬停和键盘焦点可辨。

#### Scenario: Desktop settings
- **WHEN** 用户在桌面以中文或英文打开或切换设置分类
- **THEN** 左侧导航图标等宽且不被挤压，完整标签单行显示，模型列表与分配区双栏对齐，模型配置作用范围可见

#### Scenario: Narrow settings
- **WHEN** 用户在 360px 窄屏打开设置并浏览分类
- **THEN** 分类维持单行横向滚动，键盘聚焦屏外分类时自动使其可见，模型列表与分配区上下排列，弹窗不超出视口且关闭与内容控件可达

#### Scenario: Switch categories while editing
- **WHEN** 用户带着未保存的表单或聊天草稿切换分类，或在语言页更改语言
- **THEN** 未保存内容不丢失；关闭设置后焦点返回原入口

### Requirement: Settings display a bounded service log tail
「诊断与导出」的「服务日志」页签 SHALL 仅在进入或手动刷新时读取有上限的尾部，必要时跨轮转文件，用单个可滚动、可选择的纯文本区域按原顺序保留换行与缩进。界面 SHALL 用中英文固定文案区分尾部查看与完整导出。

#### Scenario: Inspect recent output
- **WHEN** 用户打开日志或手动刷新
- **THEN** 视图定位底部，用户可向上翻阅已加载内容；离开该分类后不发起查询，不轮询或订阅

### Requirement: Select tasks for local export in settings
工作台 SHALL 在「设置 → 诊断与导出 → 任务执行记录」说明可导出当前项目的 Task 执行记录，用于分析和优化 Harness。页面 SHALL 默认选中当前项目正常看板的全部任务。单个搜索框 SHALL 按与看板一致的规则，对标题、Task ID 或任意标签进行不区分大小写的部分匹配。页面 SHALL 显示匹配数和实际选中数，支持仅选当前结果、逐项勾选和恢复全选。页签之间往返 SHALL 保留搜索与勾选；加载、空态和错误 SHALL 在本页反馈。主操作 SHALL 显示为「导出 ZIP」（英文 `Export ZIP`）。

#### Scenario: Search across task fields in one input
- **WHEN** 用户在搜索框输入只出现在某项标题、Task ID 或标签中的关键词片段
- **THEN** 列表显示对应的任务并更新匹配数，原有勾选状态保留
- **AND** 清空时恢复项目任务列表，已选数量继续反映实际选择

#### Scenario: Refine a selection across searches
- **WHEN** 进入导出页时有 12 个可导出任务，用关键词搜出 3 个匹配项
- **THEN** 页面显示匹配 3 个、已选 12 个。仅选当前结果并取消其中一个后，已选数变为 2 个
- **AND** 更换搜索词保留这两个选择，用户可以继续补选；零选中时下载不可用

#### Scenario: Align the export panel with workbench controls
- **WHEN** 用户在桌面或 360px 窄屏打开任务执行记录页签
- **THEN** 搜索框沿用看板搜索的图标、清空和焦点样式，左右与任务列表对齐
- **AND** 勾选框固定成列，标题与标签左对齐，状态右对齐，底部已选数与导出按钮可达

#### Scenario: Download only the selected project tasks
- **WHEN** 用户下载当前勾选的任务
- **THEN** 一个 ZIP 包含与选择集合一致的 Task ID 根目录，运行中任务可直接导出
- **AND** 若选择中有已移入回收站或无法在当前项目找到的 ID，系统明确反馈失败，避免静默少导

## ADDED Requirements

### Requirement: Settings consolidate diagnostics under two accessible tabs
「诊断与导出」（`Diagnostics & export`）SHALL 是唯一诊断分类，默认显示「任务执行记录」（`Task execution records`），另设「服务日志」（`Service logs`）。两个页签 SHALL 支持指针、方向键和 Home/End 切换，选中和焦点状态可辨。两个页签 SHALL 分别保留各自的下载操作和状态反馈，桌面及 360px 窄屏可阅读和滚动内容并访问主操作。

#### Scenario: Switch diagnostics tabs and return
- **WHEN** 用户首次进入诊断分类，搜索并调整任务勾选，随后通过键盘或指针切到服务日志，再返回任务执行记录
- **THEN** 初始显示任务执行记录；服务日志仅在进入其页签后读取；返回后搜索及勾选保持
- **AND** 日志下载仍为独立完整 `.log`，不受任务选择影响；关闭设置沿用既有焦点恢复
