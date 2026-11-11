# Spec Delta

## ADDED Requirements

### Requirement: Chat session picker filters Main and Task conversations

Chat SHALL 在现有会话入口打开分类列表，提供“Main 讨论”和“Task 会话”两个明确的选择。每次打开 SHALL 默认显示当前会话所属分类，列表只展示当前分类的会话，并按最近更新时间从新到旧排列。搜索 SHALL 在所选分类内按会话名称或任务 ID 做不区分大小写的部分匹配，切换分类时保留当前查询，清空查询后恢复该分类的全部会话。无会话和无匹配结果 SHALL 有各自的提示。

会话行 SHALL 展示对应的 Agent 头像、会话名称、可用的回复状态，并通过选中样式与标记识别当前会话。其他行 SHALL 展示其最近更新时间。长会话名称 SHALL 保留完整可访问名称，列表内容 SHALL 独立滚动，使分类、搜索和新建 Main 入口可继续使用。

切换分类和搜索 SHALL 只改变列表视图。选择会话后 SHALL 关闭列表并回到所选对话。关闭按钮或 Escape SHALL 回到当前对话。会话选择与关闭 SHALL 将焦点交回输入区，保留既有消息路由、草稿、附件和后台执行。

#### Scenario: Open the picker in the current category
- **WHEN** 用户从已有 Task 会话打开列表
- **THEN** “Task 会话”被选中，只显示 Task 会话，当前会话有明确标记，其他会话按最近更新时间从新到旧排列并展示更新时间
- **AND** 切换到“Main 讨论”后仅显示 Main 会话，当前打开的对话仍是原 Task 会话

#### Scenario: Find a conversation within the selected category
- **WHEN** 用户输入部分会话名称或任务 ID，然后切换分类或清空搜索
- **THEN** 匹配按当前分类和输入内容更新，切换分类保留查询，清空搜索恢复完整分类列表
- **AND** 没有匹配时可通过提示、清空搜索或切换分类继续查找

#### Scenario: Select or dismiss without disturbing work in progress
- **WHEN** 用户的原会话有草稿、待发送附件或进行中的回复，且用户从列表选择另一会话，或通过关闭按钮、Escape 退出
- **THEN** 列表关闭，焦点回到所选或原会话的输入区，各会话的数据归属和后台执行保持正确

#### Scenario: Browse a long session list on a narrow screen
- **WHEN** 用户在 360px 宽的视口中打开包含许多长标题会话的列表
- **THEN** 用户可独立滚动列表并访问搜索、分类和新建 Main，所有会话可用键盘选择，页面无横向溢出

## MODIFIED Requirements

### Requirement: Main thinking choices use a compact menu

Main Chat SHALL 在附件旁显示紧凑的 ThinkingLevel 按钮，以灰色刻度图标、服务端确认的有效档位及下拉箭头呈现。按钮 SHALL 与附件按钮同高，默认使用透明背景，悬停和展开时使用浅灰反馈，键盘聚焦时有清楚的焦点指示。输入栏 MUST NOT 在档位前显示“思考”文字。按钮 SHALL 有可访问名称，打开后以单列展示当前模型支持的档位，用高亮和勾选标识确认值。

用户 SHALL 可通过指针或键盘打开菜单，使用方向键浏览并确认档位。确认、Escape 或点击菜单外部 SHALL 关闭菜单。确认或 Escape 后焦点 SHALL 返回按钮。选中状态 MUST 与服务端确认的有效值一致，选择当前有效值不重复写入。保存中 MUST 防止重复写入，失败时 MUST 保留此前确认值并说明原因。选项 SHALL 根据真实模型能力生成，菜单 SHALL 保持在可用视口内，较多选项在窄屏下仍需可访问。菜单及可访问描述 SHALL 说明所有 Main 共用及后续新调用生效的边界。Task Chat 不提供此 Main 设置。

#### Scenario: Choose and revisit a shared thinking level
- **WHEN** 用户在 Main A 打开菜单并选择一个有效档位，保存成功后切换到 Main B 或刷新页面
- **THEN** 菜单入口显示同一个服务端确认的有效档位，两个 Main 使用同一份已保存设置

#### Scenario: Preserve the confirmed selection when saving fails
- **WHEN** Thinking 设置保存请求尚未完成或最终失败
- **THEN** 保存中不能重复提交档位，失败后仍展示此前确认值与具体失败反馈
- **AND** 模型不可调整或能力读取失败时，不呈现虚假的可用档位

#### Scenario: Access thinking choices and their scope in a narrow viewport
- **WHEN** 模型提供七个 Thinking 档位，用户在 360px 宽的视口打开思考菜单或需要了解设置作用范围
- **THEN** 用户能通过菜单及键盘访问各个有效档位，页面不因选项数量变宽
- **AND** 能按需得知所有 Main 共用设置及后续新调用生效的边界

#### Scenario: Inspect or dismiss the thinking menu without saving
- **WHEN** 用户打开菜单后只浏览、按 Escape、点击外部或确认当前有效档位
- **THEN** 按钮和菜单保持此前确认值，不发出设置写入请求
- **AND** 按 Escape 或确认后焦点回到按钮，输入区仍区分按钮焦点与文字编辑焦点

### Requirement: Model settings use the selected refined B1 dialog

统一设置 SHALL 采用已确认的 T2 居中弹窗：桌面约 876px 宽、500px 稳定高度且受可用视口限制，左侧为约 114px 的模型/通知分类，右侧模型页保留 B1 内容，约 300px 模型库及添加/编辑区域旁统一呈现默认、Main、TaskLead、Worker 四行分配。分类 SHALL 仅显示图标、名称与选中高亮，MUST NOT 显示“编辑中”“未配置”等状态标签。模型共享范围 SHALL 在模型页说明，MUST NOT 把当前页面通知描述为全局配置。

连接详情 SHALL 集中在模型库，分配区不重复地址和模型编辑入口；显式覆盖角色 SHALL 显示“单独指定”，恢复继承后移除此标记。添加/编辑 SHALL 只提供接口类型、API 地址、API Key、模型 ID 及测试、保存、适用的取消操作，不显示高级选项或能力开关；编辑期间保存模型 SHALL 是唯一主操作，右侧完成操作隐藏。切换分类 SHALL 保留未保存模型表单、临时 Key 和测试状态。通知页 SHALL 仅呈现通知相关内容，用户通过“模型”分类返回原表单。关闭设置丢弃未保存模型草稿。保存任何模型成功后 SHALL 返回模型库并留在设置，允许继续配置通知；不自动发送消息。非编辑状态 SHALL 支持完成并关闭，角色选择提交后以服务端确认结果为准。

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
- **WHEN** 用户已输入未保存的模型信息，切换通知、操作提醒，再通过“模型”分类返回
- **THEN** 通知页没有模型草稿状态或返回表单按钮，原四字段、临时 Key 和模型测试状态在返回后保留
- **AND** 未保存草稿未进入模型库，导航始终只有图标、模型/通知名称及选中高亮
