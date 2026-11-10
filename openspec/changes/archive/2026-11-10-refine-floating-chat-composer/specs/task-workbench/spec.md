# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Main thinking choices remain visible as segments`
- TO: `### Requirement: Main thinking choices use a compact menu`

## MODIFIED Requirements

### Requirement: Chat presents a compact integrated composer

Main 和 Task Chat SHALL 采用本次用户选定的 A 一体输入框结构，将文字输入与附件、独立多行展开、发送及当前作用范围的停止操作组织为内聚组件。收起态 SHALL 只显示紧凑输入行和工具行，不显示独立标题行或最新回复预览；工具行 SHALL 保留可辨识的当前会话入口、拖动和明确的“查看对话”入口。输入组件四角 SHALL 统一为完整圆角，展开完整对话后仍保持输入区的完整轮廓。正文及输入文字 MUST 保持现有 14px 阅读基线。正常可用时，共享范围和快捷键 SHALL 通过就近的按需说明与可访问描述提供，不再各自常驻占行；错误和能力限制 MUST 继续提供真实、可访问的反馈。展开态 SHALL 保留会话身份及既有窗口操作。输入区没有文字编辑焦点时，操作思考菜单等工具 MUST NOT 点亮整个输入区的编辑焦点边框；各控件仍 MUST 提供可见的键盘焦点。

#### Scenario: Open an empty compact composer
- **WHEN** 用户在 1280×720 或 360×720 视口、100% 缩放和默认字体下，打开模型设置已加载且可调整、无附件、无错误、输入区未展开的空 Chat
- **THEN** 输入区以紧凑的输入行和工具行呈现，高度不超过既有 84px 上限，文字保持可读，四角完整圆润
- **AND** 附件、输入区展开、发送、当前会话、拖动及查看对话入口可见，收起态没有标题行和回复预览

#### Scenario: Keep actions usable with long content and running work
- **WHEN** 用户在长文字和多个附件存在时展开输入区，Main 正在回复或所选 Task 正在运行
- **THEN** 发送、多行展开/收起以及对应的停止生成或暂停任务操作仍可访问
- **AND** 长文件名、Thinking 档位和文字不会撑宽整个页面

#### Scenario: Distinguish editor focus from tool focus
- **WHEN** 文字输入框没有焦点，用户通过鼠标或键盘操作思考菜单
- **THEN** 整个输入组件不出现或闪现文字编辑焦点边框，思考控件的键盘焦点仍可识别
- **AND** 用户进入文字输入框后，输入组件提供持续、清楚的编辑焦点指示

### Requirement: Main thinking choices use a compact menu

Main Chat SHALL 将 ThinkingLevel 呈现为显示服务端确认有效值的紧凑菜单，例如“思考：中”，用户打开后可通过鼠标或键盘选择当前模型支持的档位，不再常驻铺开所有选项。选中状态 MUST 与服务端确认的有效值一致，保存中 MUST 防止重复写入，失败时 MUST 保留此前确认值并说明原因。选项 SHALL 根据真实模型能力生成；较多选项在窄屏下仍需可访问，当前选中项可识别。共享范围及后续新调用生效边界 SHALL 可按需查看；Task Chat 不提供此 Main 设置。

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

### Requirement: Floating Chat keeps reading and composition usable

Chat SHALL 在现有悬浮窗口中清晰区分会话身份、消息正文、待发送附件、文字输入与操作工具栏，并保留完整区域的既有功能。收起和展开状态 SHALL 均提供拖动入口及展开/收起对话的入口；展开态 SHALL 保留顶部调高、最大化/还原、会话列表及新建 Main。完整历史 SHALL 保留角色、时间、消息类型、Markdown、已发送附件、目标/目标变更确认卡和交付卡及其既有操作，并继续提供流式回复、消息读取/失败重试及真实操作错误反馈。输入框 SHALL 随文字增长至有限高度后在内部滚动；附件区和长消息 MUST NOT 将窗口头部、发送、停止生成或暂停任务控件挤出可操作区域。桌面和窄屏布局 SHALL 保持可读的文字、可见的键盘焦点以及具有可访问名称的附件和设置控件。窗口移动和尺寸调整 SHALL 受可用视口约束；多行编辑展开 MUST 与整个对话窗口的展开保持独立。

#### Scenario: Compose a long message with several attachments
- **WHEN** 用户输入多行文字并添加多个附件
- **THEN** 用户能滚动编辑文字及查看附件，同时仍能访问窗口头部、发送和当前会话的停止控件

#### Scenario: Use Chat in a narrow viewport
- **WHEN** 用户在 360px 宽的视口中打开 Chat、选择文件并操作工具栏
- **THEN** 关键控件可见且能通过键盘操作，长文件名及代码不会撑宽整个页面

#### Scenario: Move and reopen a collapsed conversation
- **WHEN** 用户收起对话，使用拖动入口移动窗口，再点击查看对话
- **THEN** 拖动不展开对话或发送消息，完整对话可在用户打开后继续读取，当前会话和未发送草稿保留

#### Scenario: Resize and maximize the expanded conversation
- **WHEN** 用户展开对话、拖动顶部边缘调高，并使用最大化及还原
- **THEN** 相应窗口操作生效，窗口头部和关键操作仍在可用视口内，历史和草稿不被重置
- **AND** 这些动作不发送消息、不修改思考设置，也不替代独立的多行输入展开操作

#### Scenario: Read and act on the complete conversation
- **WHEN** 用户打开包含已发送附件、待确认目标、交付成果和类型标签的会话，并切换或新建 Main
- **THEN** 对应内容及其原有查看、确认和交付入口仍可使用，各会话的文字、附件、流式内容和错误继续遵循原会话归属规则
- **AND** Main 的停止生成仍只结束当前回复；Task 的暂停任务仍作用于整个 Task，并按既有流程回到发起 Main

#### Scenario: Keep the full window usable with a large draft
- **WHEN** 用户在 1280×720 或 360×720 视口中展开对话及多行输入，输入三十行文字，并添加五个长文件名附件
- **THEN** 窗口头部、输入区操作和对应的停止/暂停控件均保持可操作，消息与附件使用各自的滚动区域
- **AND** 整个窗口不因内容增长移出可用视口，页面不出现横向溢出

## ADDED Requirements

### Requirement: Collapsed Chat supports direct editing and explicit history access

收起态的文字区及输入组件内非交互留白 SHALL 接受直接点击并聚焦文字输入框，无需先展开完整对话或再点击一次。聚焦、输入文字和选择思考档位 MUST NOT 自动展开对话。附件、思考、会话、窗口和发送等交互控件 MUST 继续执行各自操作，不被留白聚焦行为替代。用户 SHALL 能通过明确标注的“查看对话”入口打开完整历史；窄屏可显示简写“对话”，但可访问名称 MUST 保持明确。有效发送动作 SHALL 按既有流程展开对话；发送校验、失败反馈和草稿保留规则 MUST 继续生效。已有目标确认、附件及通知定位等展开路径 SHALL 保持原有行为。

#### Scenario: Click the apparent input surface once
- **WHEN** 用户在 Chat 收起且输入框未聚焦时，点击文字区、输入区顶部/侧面留白或输入行与工具行之间的非交互间隙并输入文字
- **THEN** 第一次点击后即可编辑，输入出现在当前会话草稿中，完整对话仍保持收起

#### Scenario: Use controls without accidentally opening history
- **WHEN** 用户在收起态选择思考档位，或只切换多行编辑视图
- **THEN** 对应动作正常执行，对话保持收起，不产生非预期消息请求

#### Scenario: Open history or send from the compact surface
- **WHEN** 用户点击查看对话，或提交一条通过既有前端校验的消息
- **THEN** 当前会话的完整对话展开，用户可查看消息、附件和已有消息卡片
- **AND** 再次收起不会清空未发送文字或附件，发送拒绝或状态未确认时仍按既有规则保留草稿并反馈

### Requirement: Chat sessions display consistent corresponding Agent avatars

会话列表中的每个会话及当前会话身份入口 SHALL 显示一致来源的 Agent 头像。Main SHALL 沿用稳定的 Main 会话头像；Task 会话 SHALL 使用与该会话及任务匹配的真实 TaskLead 执行头像，与同一执行在其他工作台位置的头像一致。存在当前运行的匹配 TaskLead 时 SHALL 使用该身份，否则 SHALL 使用最近的匹配历史 TaskLead 身份。缺少可确认身份的 Task 会话 SHALL 使用明确的中性占位，不借用 Worker、其他任务或不匹配会话的头像。真实身份记录出现或更新后，列表及当前身份 SHALL 随已有数据更新保持一致，切换会话 MUST NOT 改变消息路由和草稿归属。

#### Scenario: Switch between Main conversations
- **WHEN** 用户打开会话列表，在两个 Main 会话间切换并返回
- **THEN** 各行与当前身份入口展示各自稳定的 Main 会话头像，所选会话及草稿归属保持正确

#### Scenario: Show a TaskLead rather than another execution
- **WHEN** 某 Task 会话有可确认的 TaskLead 记录，且同一任务还存在多个 Worker 或另一个任务也有 TaskLead
- **THEN** 该会话行与当前身份入口均展示属于本会话、本任务的 TaskLead 头像，不使用其他执行的头像

#### Scenario: Prefer the current TaskLead and retain historical identity
- **WHEN** 同一 Task 会话存在运行中的 TaskLead 和较早的历史 TaskLead，随后运行结束
- **THEN** 运行时展示当前 TaskLead 的头像，结束后按最近的匹配记录保留可确认的身份，列表及当前入口保持一致

#### Scenario: Resolve a previously missing identity
- **WHEN** Task 会话尚无可确认的 TaskLead 身份，随后已有实时数据提供该会话的真实 TaskLead 记录
- **THEN** 初始使用可识别的中性占位，记录到达后头像按真实身份更新，无需用户刷新页面
