## ADDED Requirements

### Requirement: Workbench switches between three primary views

项目顶栏 SHALL 保留项目身份和设置。固定左栏 SHALL 仅按 Chat、任务看板、项目文件顺序显示可用键盘与指针操作的纯图标，支持悬停、聚焦名称提示及视觉与可访问选中标记。普通进入 SHALL 默认看板；导航 MUST NOT 重置状态或发送消息。Chat SHALL 保留会话历史、回复、选择与新建会话、草稿和附件、目标与交付卡、停止及暂停语义。

#### Scenario: Switch views and open explicit conversations
- **WHEN** 用户重复激活当前导航或在三视图往返
- **THEN** 保留会话、筛选、文件和阅读位置；任务详情、通知和待确认目标仍可打开正确的 Chat

### Requirement: Chat can share the work area on demand

空间足够时，Chat SHALL 明示与最近看板或项目文件并排的动作，默认目标是看板。并排 SHALL 使用同一个 Chat 在左，工作视图在右；两种工作视图切换不关闭 Chat，选 Chat 图标转独立 Chat，退出并排留在工作视图。桌面分隔线 SHALL 可调并使用既有宽度偏好限幅；窄屏 MUST NOT 提供并排，不因缩窄丢失工作视图或会话内容，也不引起整页横向滚动。

#### Scenario: Start, resize and leave split layout
- **WHEN** 用户从文件返回 Chat 并明确开启并排、调宽，再切看板或缩窄窗口
- **THEN** 文件先在右侧打开，切看板可保留 Chat，窄屏保留工作视图及会话内容

### Requirement: Project files expose bounded read-only text

项目文件 SHALL 按需浏览服务端绑定的项目仓库，不随会话或 Task 切换。服务端 SHALL 使用 Node 内建 `fs` 按需、有界列目录和读取普通文件，无原生读取组件。接口 SHALL 沿用本机 Host/Origin 校验与项目忽略规则，拒绝绝对路径、越界、链接逃逸和非普通文件，排除 Git 元数据、PiDone 数据目录、凭据存储及 Task worktree，不新增项目外入口。常规路径校验不保证其他本机进程在校验与打开之间替换目录时的隔离。预览 SHALL 使用只读 CodeMirror 6 显示有界 UTF-8 原文，支持选择、复制、键盘阅读，不解释或执行内容，不写回、不发送、不附加。加载、空、无权限、消失、超限和不支持格式 SHALL 就地反馈，不得错配前一次响应。

#### Scenario: Browse on desktop and narrow screens
- **WHEN** 首入文件视图，选目录和文件，或在窄屏从阅读返回
- **THEN** 不自动打开文件；宽屏目录和预览并排，窄屏可返回目录；不改变聊天收件人或草稿

#### Scenario: Deny file paths outside the safe project scope
- **WHEN** 请求越界、受保护数据、被忽略路径或非普通文件
- **THEN** 接口不返回内容，也不改变会话引用或附件权限

## MODIFIED Requirements

### Requirement: Reference-based workbench reflects real objects

Web UI SHALL 采用用户确认的 A 紧凑看板/Card、H2 Header 与最终 D1 一体输入框，提供独立或按需并排的 Chat 与项目文件、Session 列表、三列 Task 看板、详情及独立任务演进入口。Layer 和 Scope SHALL 作为内部组织结构，不为其增加管理页面。界面 MUST 使用真实服务端记录，不将原型演示任务、假进度或假日志作为真实执行数据。

#### Scenario: Open an unused workbench
- **WHEN** Server 尚未创建任何 Task
- **THEN** 看板展示真实空状态，用户通过 Main Chat 开始讨论和确认目标，而不是看到原型预置的运行任务

### Requirement: Chat presents a compact integrated composer

Main 和 Task Chat SHALL 保留 D1 一体输入框，包含附件、独立多行展开、发送及适用的停止或暂停；Main 保留思考设置。会话身份与布局动作在 Chat 头部，不重复在输入框。正文与输入 SHALL 保持 14px 阅读基线、完整圆角、清晰焦点与错误反馈；思考菜单焦点不冒充编辑焦点。

#### Scenario: Open an empty compact composer
- **WHEN** 用户在 1280×720 或 360×720 视口、100% 缩放和默认字体下，打开模型设置已加载且可调整、无附件、无错误、无执行中回复且输入区未展开的空 Chat
- **THEN** 输入区以紧凑的输入行和工具行呈现，高度不超过既有 84px 上限，文字保持可读，四角完整圆润
- **AND** 附件、输入区展开及发送入口可见，当前会话在头部可见

#### Scenario: Keep actions usable with long content and running work
- **WHEN** 用户在长文字和多个附件存在时展开输入区，Main 正在回复或所选 Task 正在运行
- **THEN** 发送、多行展开/收起以及对应的停止生成或暂停任务操作仍可访问
- **AND** 长文件名、Thinking 档位和文字不会撑宽整个页面

#### Scenario: Distinguish editor focus from tool focus
- **WHEN** 文字输入框没有焦点，用户通过鼠标或键盘操作思考菜单
- **THEN** 整个输入组件不出现或闪现文字编辑焦点边框，思考控件的键盘焦点仍可识别
- **AND** 用户进入文字输入框后，输入组件提供持续、清楚的编辑焦点指示

#### Scenario: Toolbar order follows the selected D1 grouping
- **WHEN** 用户查看Chat并从输入框开始依次用 Tab 访问工具栏
- **THEN** 编辑发送操作依次可达，与视觉顺序一致
- **AND** 发送保持在编辑发送组最右侧

#### Scenario: A narrow running conversation retains its stop action
- **WHEN** 在 360px 宽视口中，Main 正在回复，当前工具栏同时存在思考、停止生成和发送操作
- **THEN** 必要时编辑发送组换行，停止生成与发送仍在输入组件和可用视口内
- **AND** 不为保持空闲态高度而隐藏动作、缩小输入文字或撑宽页面

### Requirement: Chat multiline expansion preserves the draft

Main 和 Task Chat SHALL 在发送按钮旁提供独立的多行展开/收起按钮，并通过名称和展开状态明确当前动作。紧凑模式的空白或单行 SHALL 保持紧凑，输入区 SHALL 按实际显示行数向上增高，并在内容缩短、发送清空或宽度改变后重新适配。手动展开 SHALL 在可用空间允许时提供至少四行的编辑空间。独立与并排 Chat SHALL 根据可用视口限制文字区高度，超出后仅文字区内部滚动；窄屏下附件、发送和适用的停止或暂停控件 SHALL 保持可操作。自动增高 MUST NOT 切换主视图或并排。切换 MUST 保留完整文字、换行、附件及当前 Thinking 设置，并将焦点交回输入框；该操作只改变编辑视图，MUST NOT 发送消息、修改模型设置或改变主视图与并排状态。现有 Enter、Shift + Enter、Ctrl/Cmd + Enter 及输入法组合保护 SHALL 继续有效。

#### Scenario: Expand and collapse a multiline draft
- **WHEN** 用户输入至少四行文字并添加附件，点击展开后再收起输入区
- **THEN** 展开时能同时查看至少四行，收起后仍保留全部文字与附件且能继续编辑
- **AND** 操作过程中没有消息或设置写请求，输入焦点返回文字区域

#### Scenario: Switch conversations after expanding an input area
- **WHEN** 用户展开会话 A 的输入区后切到会话 B，再返回 A
- **THEN** 各会话的文字和附件草稿分别保留，切换会话以紧凑编辑视图开始
- **AND** 输入区展开状态不作为持久设置保存，不改变共享 Thinking 配置

#### Scenario: Use the existing keyboard rules in either input mode
- **WHEN** 用户在紧凑或多行展开模式使用发送、换行快捷键，或使用 Enter 确认输入法候选词
- **THEN** 发送和换行分别遵循既有规则，输入法确认不会发送，单次发送动作不会因视图切换而重复提交

#### Scenario: Resize with rendered lines in the sidebar and floating chat
- **WHEN** 用户自然折行、手动换行或粘贴长文，然后改变面板宽度、删短文字或发送清空
- **THEN** 输入区随实际显示行数增减，达到视口上限后文字区内部滚动，不遮挡工具栏，也不改变主视图与并排状态

### Requirement: Agent questions use one inline chat interaction

Main 与 Task Chat SHALL 在发起 Agent 的消息内使用同一种内嵌交互框承载提问，显示明确的问题和必要说明。文字回答 SHALL 使用同一种支持短文本与多行编辑的文字区域；单选 SHALL 使用单选控件，多选 SHALL 使用复选控件，两者 SHALL 允许补充或直接输入文字回答。单选、多选选项 MUST NOT 因为被推荐而默认提交或默认选中。确认/拒绝及操作按钮 SHALL 使用明确动作名称。

控件 SHALL 位于原聊天上下文，支持独立和并排布局；用户无需打开新页面或弹窗填写答案。界面 SHALL 沿用已确认原型中的清楚文字层级、连续选项列表和选中反馈，正式视图 MUST NOT 包含原型场景切换、演示数据及演示状态控制。

#### Scenario: Read and answer a question in either Agent conversation
- **WHEN** Main 或 TaskLead 在自己的会话中提出单选问题
- **THEN** 用户在该 Agent 消息内读到问题、可选项及文字回答入口
- **AND** 推荐项有明确提示，但用户没有操作时保持未选中

#### Scenario: Enter short or multiline text
- **WHEN** 用户回答文字问题，输入短句或多行描述
- **THEN** 同一个文字区域保留完整输入和换行，用户无需切换控件类型

#### Scenario: Operate without leaving the conversation
- **WHEN** 用户在独立或并排 Chat 回答问题
- **THEN** 问题和控件均留在聊天消息中，既有会话切换和底部聊天输入保持可用

### Requirement: Chat offers inline candidates for commands, files and Skills

Main 和 Task 的可编辑 Chat SHALL 共用输入框候选菜单。`/` 在草稿开头匹配工作台命令，`@`、`$` 在光标处的独立标记分别搜索文件和 Skills。候选 SHALL 随当前会话和查询更新，展示文件名及相对路径或 Skill 名称及描述。菜单 SHALL 支持方向键、点击、Tab 和 Enter，并提供可读的高亮项和无匹配反馈。Esc SHALL 关闭菜单并保留草稿。

`$` 菜单 SHALL 仅展示候选列表及必要的搜索反馈，不显示标题、范围切换或底栏。候选 SHALL 按当前会话角色的有效项目 Skill 清单过滤（Main 或 TaskLead），每项第一行显示名称、第二行显示简介；长文本不得撑宽列表。选中 Skill SHALL 仅插入草稿，不发送消息。

#### Scenario: Filter candidates while editing the middle of a draft
- **WHEN** 用户在任意已有正文之间键入独立的 `@cha` 或 `$rev`，继续输入并用方向键移动高亮
- **THEN** 候选按当前标记、输入和会话更新，用户能够区分同名文件
- **AND** 按 Enter 或 Tab 只替换光标处的未完成标记为相应行内标签，保留周围正文和现有标签

#### Scenario: Dismiss candidates without changing the draft
- **WHEN** 用户在候选打开或查无匹配时按 Esc
- **THEN** 菜单关闭，焦点与草稿保留，原查询未编辑时菜单不立即重开

#### Scenario: Use suggestions in the existing layouts
- **WHEN** 用户在独立或并排 Chat 中打开候选，包括 360px 宽视口
- **THEN** 菜单就近于输入框显示，可用键盘和指针操作，视口内保留输入和发送入口

#### Scenario: Open the compact Skill list in either chat
- **WHEN** 用户在 Main 或 Task Chat 输入 `$` 或继续输入查询
- **THEN** 只展示对应角色有效清单中匹配的候选，当前候选高亮，名称和简介分占两行；无结果或失败时只显示相应反馈

### Requirement: Chat previews can be tried before answering

Main Chat SHALL 在普通消息宽度内展示可看的图片或可操作的 HTML 原型，并提供「新窗口打开」。有多个方案时，预览内 SHALL 提供悬浮切换入口；单份说明图可直接阅读。下方的关联问题 SHALL 复用已有内嵌提问交互，允许单选附文字或纯文字、显式确认后提交。回答后同一预览只出现一次，修订在原位置显示。

#### Scenario: Move from a real user request to trying a prototype
- **WHEN** 用户发送需求，Main 发布带两个方案的原型并发出关联问题
- **THEN** 用户可在独立或并排 Chat 中直接操作原型，例如打开日志、返回列表和切换 A/B
- **AND** 切换或试用不会预选问题答案、发送消息或代替下方的确认发送

#### Scenario: Select something other than the visible variant
- **WHEN** 用户正在试 B，在问题卡中却选 A，并补充“默认展示日志”后确认发送
- **THEN** Chat 显示一次用户提交的 A 与补充意见，原问题收为已回答，Main 的文字反馈可读
- **AND** 若 Main 修订，原卡显示采用 A 的新内容；若只需确认选择，也不会在回复下复制一份原型

### Requirement: Chat displays actual per-reply execution activity

Main 与 TaskLead Chat SHALL 在回复署名之后、正文之前用一行展示本轮已确认的实际 Thinking 档位及最新公开执行动态，不重复显示处理占位。动态 MUST 按会话和回复归属，由实际公开事件推进；没有事件 MUST NOT 轮播，未知档位或进度 MUST NOT 猜测。服务端 MUST NOT 向 Chat 发送私有推理、凭据或未经批准的原始参数和输出。

#### Scenario: An event arrives during a reply
- **WHEN** 当前回复收到新的公开执行动态
- **THEN** 该回复的单行动动态向上切换到新内容，其他回复不受影响，流式正文继续显示
- **AND** 无新动态时内容保持不变，减少动态效果偏好下不使用滚动过渡

#### Scenario: Read the activity log and revisit it after the reply
- **WHEN** 用户用键盘或指针激活状态行
- **THEN** 同一回复内展开或收起可滚动的本轮日志，键盘焦点可见，上翻时新日志不强拉到底
- **AND** 回复结束自动收成一行且可重新展开，停止或失败如实标识且无进行中动画

#### Scenario: Use either existing Chat layout
- **WHEN** 用户在桌面或窄屏使用独立或并排 Chat
- **THEN** 状态行及原有输入、正文、历史和停止或暂停操作仍可用，既有无动态数据的历史保持可读

## REMOVED Requirements

### Requirement: Chat supports left-embedded placement without replacing its conversation

**Reason**: 由主视图导航和显式并排取代。

**Migration**: 使用固定导航进入 Chat，按需从 Chat 开启并排；只有桌面分隔宽度偏好继续使用。

### Requirement: Collapsed Chat supports direct editing and explicit history access

**Reason**: 由主视图导航和显式并排取代。

**Migration**: 使用固定导航进入 Chat，按需从 Chat 开启并排；只有桌面分隔宽度偏好继续使用。

### Requirement: Floating Chat exposes separate move and resize surfaces

**Reason**: 由主视图导航和显式并排取代。

**Migration**: 使用固定导航进入 Chat，按需从 Chat 开启并排；只有桌面分隔宽度偏好继续使用。

### Requirement: Floating Chat keeps reading and composition usable

**Reason**: 由主视图导航和显式并排取代。

**Migration**: 使用固定导航进入 Chat，按需从 Chat 开启并排；只有桌面分隔宽度偏好继续使用。

