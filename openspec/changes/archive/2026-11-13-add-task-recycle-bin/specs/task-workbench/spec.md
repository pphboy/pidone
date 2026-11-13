# Spec Delta

## MODIFIED Requirements

### Requirement: Model settings use the selected refined B1 dialog

统一设置 SHALL 采用已确认的 T2 居中弹窗：桌面约 876px 宽、500px 稳定高度且受可用视口限制，左侧为约 114px 的模型/通知/回收站三个分类，依次排列，右侧模型页保留 B1 内容，约 300px 模型库及添加/编辑区域旁统一呈现默认、Main、TaskLead、Worker 四行分配。分类 SHALL 仅显示图标、名称与选中高亮，MUST NOT 显示“编辑中”“未配置”等状态标签。模型共享范围 SHALL 在模型页说明，MUST NOT 把当前页面通知描述为全局配置；回收站 SHALL 明确只属于当前项目。

连接详情 SHALL 集中在模型库，分配区不重复地址和模型编辑入口；显式覆盖角色 SHALL 显示“单独指定”，恢复继承后移除此标记。添加/编辑 SHALL 只提供接口类型、API 地址、API Key、模型 ID 及测试、保存、适用的取消操作，不显示高级选项或能力开关；编辑期间保存模型 SHALL 是唯一主操作，右侧完成操作隐藏。切换分类 SHALL 保留未保存模型表单、临时 Key 和测试状态。通知页 SHALL 仅呈现通知相关内容，用户通过“模型”分类返回原表单。关闭设置丢弃未保存模型草稿。保存任何模型成功后 SHALL 返回模型库并留在设置，允许继续配置通知；不自动发送消息。非编辑状态 SHALL 支持完成并关闭，角色选择提交后以服务端确认结果为准。

窄屏 SHALL 将三个分类改为横向、模型内容改为可滚动单列，长名称和地址不侵入相邻区域或撑宽页面；分类方向键与 Home/End SHALL 能访问全部三个分类，表单标签、测试反馈及 Escape 关闭 SHALL 可访问，关闭后焦点返回可用入口。原型的方案切换工具、示例数据及模拟测试 MUST NOT 成为正式界面内容。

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
- **AND** 未保存草稿未进入模型库，导航始终只有图标、模型/通知/回收站名称及选中高亮

#### Scenario: Visit the recycle bin without losing a model draft
- **WHEN** 用户编辑模型时切换回收站，查看任务后返回模型
- **THEN** 原模型表单、临时 Key 和测试状态保留，回收站不要求先配置或保存模型

### Requirement: Exact tag filters compose with ordinary task search

用户 SHALL 能通过点击卡片标签对当前看板应用一个完整名称匹配、不区分大小写的标签筛选。点击不同标签 SHALL 替换当前精确标签，点击同一已选标签 SHALL 取消该条件；标签操作 MUST NOT 触发卡片详情。当前精确标签 SHALL 在搜索附近可见，并提供单独移除入口。文字搜索在标题、ID、全部标签之间取任一匹配，文字条件与精确标签条件 SHALL 取交集。清空文字 SHALL 保留精确标签，移除标签 SHALL 保留文字；清除全部 SHALL 重置两者。筛选 SHALL 仅影响当前看板，不发送消息、修改任务或筛选其他会话／演进图，并在页面刷新后重置。

筛选时 SHALL 展示结果数量与总量，各列数量按可见任务计算，原全部／执行中／已完成统计保留当前项目未删除任务总量的含义，不把回收站任务计入正常统计。零结果 SHALL 明确说明没有符合条件的任务并允许清除条件，不误用“尚未创建任务”的引导。

#### Scenario: Filter one exact tag without matching a longer name
- **WHEN** 项目有标签 `修复` 和 `修复计划`，用户点击 `修复`
- **THEN** 只展示包含完整标签 `修复` 的 Task，`修复计划` 不因前缀相同而命中，任务详情未打开

#### Scenario: Combine and independently clear conditions
- **WHEN** 用户选择精确标签 `修复` 并输入文字 `聊天`，随后只移除标签条件
- **THEN** 先展示同时满足两项条件的任务，移除标签后继续按 `聊天` 搜索
- **AND** 再次选择标签后只清空文字，仍按该精确标签筛选；清除全部恢复全部任务

#### Scenario: Recover from a zero-result query
- **WHEN** 输入文字与精确标签的交集为空
- **THEN** 界面显示零结果及当前条件，各列数量为零，清除条件后能返回相应任务
- **AND** 未删除任务的项目总量统计不被误标为零，也不要求新建 Task 来退出空结果

#### Scenario: Use labels with a keyboard on narrow screens
- **WHEN** 用户在 360px 窄屏通过搜索入口、标签按钮、展开入口或筛选移除入口操作
- **THEN** 操作均有明确可访问名称和可见焦点，Enter／Space 操作标签不会误开任务详情
- **AND** 清除导致当前控件消失时，焦点回到就近可用的搜索或筛选入口

## ADDED Requirements

### Requirement: Task deletion is available only in task details

未删除 Task 的“删除”入口 SHALL 位于原 TaskDetails 的任务标题右侧，与顶部关闭详情入口分开；卡片 MUST NOT 显示删除按钮。入口 SHALL 默认采用次要操作样式，指针悬停及键盘焦点可辨认，名称和就近提示 SHALL 明确移入回收站的含义。普通删除可逆，不增加永久删除确认弹窗。

用户触发后，界面 SHALL 提供“正在删除…”或“正在停止任务…”反馈并防止重复提交，后台尚未确认前保留卡片。成功后 SHALL 移走卡片，若仍打开同一 TaskDetails 则关闭它并回到原任务集合，提示“已移入回收站，可在设置中恢复”；MUST NOT 自动跳转回收站或关闭用户后来打开的另一个任务。若当前聊天仍属于被删除 Task，SHALL 切回发起 Main 并保留各会话原草稿；用户已切到其他会话时 MUST NOT 抢占其选择或混用草稿。停止失败 SHALL 保留任务并展示原因；响应结果不确定时 SHALL 核对当前事实，不能把接收请求当作成功或自动重复删除。关闭详情不取消已接受的删除操作。

#### Scenario: Delete from task details and return to the board
- **WHEN** 用户从卡片打开详情并删除该任务
- **THEN** 删除按钮提供处理反馈，成功后同一详情关闭、卡片移除，用户仍在看板并看到回收站提示
- **AND** 查看卡片和复制 ID 不会误触删除，任务卡片本身始终没有删除入口

#### Scenario: Keep another task open while deletion finishes
- **WHEN** 删除尚在处理，用户关闭原详情并打开另一个任务，随后删除成功
- **THEN** 对应卡片和统计更新，另一个任务的详情仍保持打开，原任务不会因关闭面板而重新执行

#### Scenario: Leave a deleted task conversation without losing drafts
- **WHEN** 用户当前正在被删除 Task 的聊天中，删除成功
- **THEN** 当前聊天回到发起 Main，原 Task 和 Main 的未发送草稿仍各自保留，不把原 Task 草稿发到 Main

#### Scenario: Report an unconfirmed stop honestly
- **WHEN** 后台无法确认停止或删除请求的结果暂时未知
- **THEN** 界面保留任务卡片和已打开的同一详情，显示实际失败原因，不显示“已移入回收站”提示
- **AND** 结果未知时重新读取当前任务、快照和回收列表以核对事实，MUST NOT 自动重发删除请求

### Requirement: Settings recycle bin supports inspection and recovery in place

设置的“回收站”分类 SHALL 展示当前项目已删除任务的标题、原执行状态、删除时间及任务 ID，并提供打开详情、复制完整 ID、恢复与彻底删除。标题 SHALL 直接打开看板复用的同一个 TaskDetails；MUST NOT 另建简化详情。回收站任务的详情 SHALL 明确其归属，继续展示原 Todos、团队、日志、材料及监视入口，支持复制完整任务 ID、恢复和彻底删除。关闭详情 SHALL 返回原设置分类及列表位置，并将焦点交回对应入口；恢复或彻底删除导致入口消失时 SHALL 回到就近可用位置。

恢复成功 SHALL 移除回收行并反馈原任务已恢复，原执行状态保持，不自动执行。查看、复制、浏览回收站 SHALL 不触发模型调用或任务恢复。读取及操作失败 SHALL 就近提供实际原因；空列表 SHALL 显示真实空态。桌面和 360px 窄屏 SHALL 保持标题、按钮、键盘焦点及滚动可用，列表操作彼此独立。

#### Scenario: Inspect and copy an ID without restoring
- **WHEN** 用户在回收站复制一个任务 ID，再点击它的标题
- **THEN** 完整 ID 已复制，原任务仍在回收站，同一个 TaskDetails 展示该任务的实际内容
- **AND** 关闭详情回到原回收列表与入口焦点，不丢失设置内尚未保存的模型草稿

#### Scenario: Restore from the list or shared details
- **WHEN** 用户从回收站列表或该任务详情恢复一个暂停任务
- **THEN** 对应回收行移除，任务回到正常看板且仍暂停，用户得到恢复反馈，没有后台执行自动开始

### Requirement: Permanent deletion has an explicit irreversible confirmation

回收站列表及其中任务的详情 SHALL 提供文字明确的“彻底删除”。触发后 SHALL 展示指定任务身份、不可恢复后果和保留对话、附件及工程文件的边界，要求一次明确确认；用户取消时 SHALL 保持原任务和当前查看上下文。确认后 SHALL 依据后台最终结果移除对应回收行并反馈成功，失败时 SHALL 保留行及真实反馈，不谎报完成。彻底删除详情中的任务后 SHALL 返回回收列表，不遗留找不到任务的空详情。界面 MUST NOT 提供自动到期清理或把普通删除当作彻底删除。

#### Scenario: Cancel or confirm permanent deletion
- **WHEN** 用户在回收站任务详情触发彻底删除，先取消，之后重新触发并确认
- **THEN** 第一次操作保留任务和详情；第二次在后台确认后移除该任务、返回回收列表，并如实显示空列表或剩余任务
