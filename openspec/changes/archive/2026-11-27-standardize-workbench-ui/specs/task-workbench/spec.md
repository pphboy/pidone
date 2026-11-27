# Spec Delta

## ADDED Requirements

### Requirement: Existing workbench surfaces share presentation conventions

看板、聊天、任务详情、任务演进、运行数据和设置 SHALL 共用同一灰蓝主题，使用一致的表面、边框、文字层级和焦点反馈。主按钮 SHALL 使用深灰，执行状态 SHALL 保留绿色和可读状态文字。操作图标和头像 SHALL 保持源图形比例。设置、任务演进和运行数据窗口 SHALL 在视口内居中，窄屏侧边留白一致。任务详情 SHALL 继续从右侧打开。

#### Scenario: Compare normal and narrow workbench surfaces
- **WHEN** 用户在桌面和 360px 窄屏打开看板、聊天、详情和设置
- **THEN** 相同用途的控件呈现一致的颜色、边框和焦点反馈，标题与所属内容左边缘对齐
- **AND** 看板、聊天和文件树中的图标以及 Agent 头像保持原始比例

#### Scenario: Open centered dialogs from their existing entries
- **WHEN** 用户依次打开设置、任务演进或任务详情里的运行数据窗口
- **THEN** 窗口居中，标题与关闭入口紧凑且可见，窄屏两侧留白一致
- **AND** 长内容可在窗体内滚动，关闭后返回原操作上下文和可用焦点入口

#### Scenario: Inspect titles across dialogs and the task drawer
- **WHEN** 用户在桌面或窄屏打开设置、演进、运行数据、任务详情、资源弹窗或图片预览
- **THEN** 顶栏统一为 36px 单行，使用纯白背景，底部没有分隔线，标题和关闭入口分别在左右两端
- **AND** 长标题在单行省略并保留可访问全名，副标题或任务上下文在正文呈现，原有关闭方式和焦点契约继续适用

### Requirement: Workbench select fields align and remain keyboard accessible

模型分配、接口类型、语言选择和日志成员筛选 SHALL 使用有可访问名称的原生 Select。相邻字段 SHALL 保持一致的控件高度和文本起点，同组模型分配 SHALL 对齐左右边缘。支持应用自定义菜单时，列表 SHALL 与触发器对齐，当前选项可辨，长值可在列表中完整阅读。浏览器提供系统列表时 SHALL 仍可完成选择。

#### Scenario: Read a long model name in the same field group
- **WHEN** 用户在桌面或窄屏查看包含长模型名称的分配区
- **THEN** 长值不增加单个控件高度，四个分配下拉框的左右边缘对齐
- **AND** 打开下拉列表可读取完整选项名称

#### Scenario: Dismiss an open select inside a dialog
- **WHEN** 用户在弹窗中打开 Select 并按 Escape
- **THEN** 只收起列表，焦点回到 Select
- **AND** 再次按 Escape 沿用外层弹窗关闭行为

#### Scenario: Change language with a single visible heading
- **WHEN** 用户从齿轮设置打开语言页并用键盘或指针选择语言
- **THEN** 内容区只显示一次语言标题，该标题同时为 Select 提供可访问名称
- **AND** 用户可在收起的语言 Select 上用方向键立即切换，现有语言偏好、页面位置和草稿契约继续适用

## MODIFIED Requirements

### Requirement: Model settings use the selected refined B1 dialog

统一设置 SHALL 使用紧凑的居中弹窗并受可用视口限制。模型、Skills、Agent、通知、回收站和语言 SHALL 共享同一标题栏与关闭入口，切换分类时标题、关闭按钮、导航位置及窗体边界保持稳定。桌面为左侧分类、右侧内容区，模型页的模型库及添加或编辑区域旁统一呈现默认、Main、TaskLead、Worker 四行分配。分类 SHALL 仅显示图标、名称与选中高亮，MUST NOT 显示“编辑中”“未配置”等状态标签。模型共享范围 SHALL 在模型页说明，MUST NOT 把当前页面通知描述为全局配置。回收站 SHALL 明确只属于当前项目。

连接详情 SHALL 集中在模型库，分配区不重复地址和模型编辑入口。显式覆盖角色 SHALL 显示“单独指定”，恢复继承后移除此标记。添加和编辑 SHALL 只提供接口类型、API 地址、API Key、模型 ID 及测试、保存、适用的取消操作，不显示高级选项或能力开关。编辑期间保存模型 SHALL 是唯一主操作，右侧完成操作隐藏。切换包括 Skills 和 Agent 在内的分类 SHALL 保留未保存模型表单、临时 Key 和测试状态。通知页 SHALL 仅呈现通知相关内容，用户通过“模型”分类返回原表单。关闭设置丢弃未保存模型草稿。保存任何模型成功后 SHALL 返回模型库并留在设置，允许继续配置通知，并由用户自行发送后续消息。非编辑状态 SHALL 支持完成并关闭，角色选择提交后以服务端确认结果为准。

窄屏 SHALL 将六个分类改为可访问的横向导航、模型内容改为可滚动单列，长名称和地址不侵入相邻区域或撑宽页面。分类方向键与 Home/End SHALL 能访问全部六个分类，表单标签、测试反馈及 Escape 关闭 SHALL 可访问，关闭后焦点返回可用入口。原型的方案切换工具、示例数据及模拟测试 MUST NOT 成为正式界面内容。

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
- **AND** 未保存草稿未进入模型库，导航始终只有图标、当前六个分类名称及选中高亮

#### Scenario: Visit the recycle bin without losing a model draft
- **WHEN** 用户编辑模型时切换回收站，查看任务后返回模型
- **THEN** 原模型表单、临时 Key 和测试状态保留，回收站不要求先配置或保存模型
