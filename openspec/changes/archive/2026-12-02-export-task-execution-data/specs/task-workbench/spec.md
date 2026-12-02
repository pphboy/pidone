# Spec Delta

## MODIFIED Requirements

### Requirement: Model settings use the selected refined B1 dialog

统一设置 SHALL 使用紧凑的居中弹窗并受可用视口限制。模型、Skills、Agent、通知、回收站、日志、语言和可观测数据 SHALL 共享同一标题栏与关闭入口，切换分类时标题、关闭按钮、导航位置及窗体边界保持稳定。桌面为左侧分类、右侧内容区，模型页的模型库及添加或编辑区域旁统一呈现默认、Main、TaskLead、Worker 四行分配。分类 SHALL 仅显示图标、名称与选中高亮，MUST NOT 显示“编辑中”“未配置”等状态标签。模型共享范围 SHALL 在模型页说明，MUST NOT 把当前页面通知描述为全局配置。回收站 SHALL 明确只属于当前项目。

连接详情 SHALL 集中在模型库，分配区不重复地址和模型编辑入口。显式覆盖角色 SHALL 显示“单独指定”，恢复继承后移除此标记。添加和编辑 SHALL 只提供接口类型、API 地址、API Key、模型 ID 及测试、保存、适用的取消操作，不显示高级选项或能力开关。编辑期间保存模型 SHALL 是唯一主操作，右侧完成操作隐藏。切换包括 Skills 和 Agent 在内的分类 SHALL 保留未保存模型表单、临时 Key 和测试状态。通知页 SHALL 仅呈现通知相关内容，用户通过“模型”分类返回原表单。关闭设置丢弃未保存模型草稿。保存任何模型成功后 SHALL 返回模型库并留在设置，允许继续配置通知，并由用户自行发送后续消息。非编辑状态 SHALL 支持完成并关闭，角色选择提交后以服务端确认结果为准。

窄屏 SHALL 将八个分类改为可访问的横向导航、模型内容改为可滚动单列，长名称和地址不侵入相邻区域或撑宽页面。分类方向键与 Home/End SHALL 能访问全部八个分类，表单标签、测试反馈及 Escape 关闭 SHALL 可访问，关闭后焦点返回可用入口。原型的方案切换工具、示例数据及模拟测试 MUST NOT 成为正式界面内容。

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
- **AND** 未保存草稿未进入模型库，导航始终只有图标、当前八个分类名称及选中高亮

#### Scenario: Visit the recycle bin without losing a model draft
- **WHEN** 用户编辑模型时切换回收站，查看任务后返回模型
- **THEN** 原模型表单、临时 Key 和测试状态保留，回收站不要求先配置或保存模型

### Requirement: Gear settings use responsive category navigation
齿轮设置 SHALL 保留模型、Skills、Agent、通知、回收站、日志、语言和可观测数据八个分类及现有入口；切换分类时标题、关闭按钮及导航位置保持稳定，长内容可滚动。导航与正文 SHALL 共用弹窗白底，以留白分隔，不用整块灰底或贯穿竖线；只有当前分类常驻浅灰蓝高亮，悬停和键盘焦点可辨。

#### Scenario: Desktop settings
- **WHEN** 用户在桌面以中文或英文打开或切换设置分类
- **THEN** 左侧导航图标等宽且不被挤压，完整标签单行显示，模型列表与分配区双栏对齐，模型配置作用范围可见

#### Scenario: Narrow settings
- **WHEN** 用户在 360px 窄屏打开设置并浏览分类
- **THEN** 分类维持单行横向滚动，键盘聚焦屏外分类时自动使其可见，模型列表与分配区上下排列，弹窗不超出视口且关闭与内容控件可达

#### Scenario: Switch categories while editing
- **WHEN** 用户带着未保存的表单或聊天草稿切换分类，或在语言页更改语言
- **THEN** 未保存内容不丢失；关闭设置后焦点返回原入口

## ADDED Requirements

### Requirement: Select tasks for local export in settings
工作台 SHALL 在「设置 → 可观测数据」（英文 `Observability`）说明可导出当前项目的 Task 执行记录，用于分析和优化 Harness。页面 SHALL 默认选中当前项目正常看板的全部任务。单个搜索框 SHALL 按与看板一致的规则，对标题、Task ID 或任意标签进行不区分大小写的部分匹配。页面 SHALL 显示匹配数和实际选中数，支持仅选当前结果、逐项勾选和恢复全选。主操作 SHALL 显示为「导出 ZIP」（英文 `Export ZIP`）。

#### Scenario: Search across task fields in one input
- **WHEN** 用户在搜索框输入只出现在某项标题、Task ID 或标签中的关键词片段
- **THEN** 列表显示对应的任务并更新匹配数，原有勾选状态保留
- **AND** 清空时恢复项目任务列表，已选数量继续反映实际选择

#### Scenario: Refine a selection across searches
- **WHEN** 进入导出页时有 12 个可导出任务，用关键词搜出 3 个匹配项
- **THEN** 页面显示匹配 3 个、已选 12 个。仅选当前结果并取消其中一个后，已选数变为 2 个
- **AND** 更换搜索词保留这两个选择，用户可以继续补选；零选中时下载不可用

#### Scenario: Align the export panel with workbench controls
- **WHEN** 用户在桌面或 360px 窄屏打开可观测数据页
- **THEN** 搜索框沿用看板搜索的图标、清空和焦点样式，左右与任务列表对齐
- **AND** 勾选框固定成列，标题与标签左对齐，状态右对齐，底部已选数与导出按钮可达

#### Scenario: Download only the selected project tasks
- **WHEN** 用户下载当前勾选的任务
- **THEN** 一个 ZIP 包含与选择集合一致的 Task ID 根目录，运行中任务可直接导出
- **AND** 若选择中有已移入回收站或无法在当前项目找到的 ID，系统明确反馈失败，避免静默少导

### Requirement: Export each task as a standalone public record
每个目录 SHALL 包含 UTF-8 的 `task.json`（TaskView）、`messages.json`（Message 数组）及 `monitor.json`（TaskMonitorView）。任务详情 SHALL 按 seq 升序包含读取时已保存的全部公开事件，保留现有执行 ID、actorId、分工、结果、检查与历史空值。系统 SHALL 只读导出，沿用本地访问限制、任务归属及已有凭据保护。

#### Scenario: Inspect two workers in a long task
- **WHEN** 导出拥有两名 Worker 和 800 条已保存公开事件的 Task
- **THEN** 独立目录内可找到两次执行的分工与结果、全部 800 条事件以及已有检查，带 actorId 的动作按执行 ID 对应，交错事件保持 seq 顺序
- **AND** 未记录的执行者、用量和已经截断的输出保持原有证据边界

#### Scenario: Separate tasks created in the same Main session
- **WHEN** A 与 B 共用发起 Main 会话，用户只导出 A
- **THEN** A 的消息数组收录 A 自己的会话、明确关联 A 的提案、确认和交付等消息，排除仅与 B 相关及无法判定归属的 Main 对话
- **AND** 单独取出 A 目录即可读取 A 的证据，私有 SDK 会话与模型连接凭据不得进入导出

#### Scenario: Protect saved model credentials on the first export
- **WHEN** 服务启动后首次导出，历史记录、材料正文或文件名含有当前已保存的模型 Key
- **THEN** ZIP 中的 JSON、材料正文和条目名均不包含该 Key
- **AND** 导出以只读方式获取已保存配置，配置无法读取时明确报告失败

### Requirement: Include available referenced task materials
每个 Task SHALL 按其已有引用附带可取得的材料，使用目录内可定位的相对路径。附件使用 `attachments/<attachment-id>/<filename>`，规划工件使用 `artifacts/<relative-path>`，浏览器检查截图使用 `reports/<check-id>.png`，归属预览使用 `previews/<message-id>.json` 并保留现有 VisualPreview 内容。按需创建目录。已有引用的原件不可读取时 SHALL 在同目录 `missing-files.txt` 逐行注明引用与原因。

#### Scenario: Open files offline
- **WHEN** 用户单独复制一个包含同名附件、规划工件和成功浏览器检查截图的 Task 目录
- **THEN** 两份附件按各自 ID 区分，工件保持相对层级，截图通过检查 ID 定位，全部可在离线环境中读取
- **AND** 附件记录中的文件名与 ZIP 条目一致，原名需要转换时也可按记录定位原件
- **AND** 任务详情、检查事件和监视数据中已有的截图引用指向该 Task 目录内的 `reports/<check-id>.png`

#### Scenario: Distinguish missing material from a task without files
- **WHEN** 两个任务中一个引用的截图已丢失，另一个从未产生截图
- **THEN** 前者的缺项文件列出检查 ID 和原因，后者无需创建报告目录或缺项文件；其余可读材料正常提供

#### Scenario: Include directory prototypes registered on a task
- **WHEN** 所选 Task 已登记目录原型
- **THEN** 从该 Task 的导出目录沿 `task.json` 的 `prototypes[].path` 能定位已通过校验的原型入口、样式和关联资源
- **AND** 原型不可读取时，`missing-files.txt` 列出相应引用和原因，其余材料正常导出
