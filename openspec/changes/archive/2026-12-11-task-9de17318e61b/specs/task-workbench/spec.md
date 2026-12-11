# Spec Delta

## MODIFIED Requirements

### Requirement: Proposal preview starts with the change's task checklist

Main Chat 的「查看提案」SHALL 在同会话打开只读提案快照。目录 SHALL 按相对路径展示该快照允许读取的完整文件范围，包括 `.openspec.yaml`、嵌套和附加文件；默认选择实际任务追踪文件（默认 schema 为 `tasks.md`）。空间足够时目录与正文并排，空间不足时只显示当前内容并可按需打开目录。原型入口仅显示已引用版本。目录、正文和原型 MUST 对应本提案版本。旧提案缺少完整快照时仅展示已保存且允许读取的文件，并说明范围。

Markdown SHALL 保留标题、段落、列表、表格、代码、链接和只读待办语义；文本和源码按原文展示，支持的图片只读显示。不支持、过大或读取失败的文件 SHALL 说明限制。长路径和宽内容不得撑宽阅读区；不得执行 Change 文件或解压归档。

提案及 Task Change 的文件选中 SHALL 以柔和灰蓝圆角底色和文字强调区分当前项，不使用硬左侧描边；悬停与焦点仍可辨，保留追踪文件标记。

#### Scenario: Read the exact checklist and navigate current change files
- **WHEN** 用户打开具有完整快照的提案或打开本任务的 Change
- **THEN** 默认读取实际任务追踪文件（不可用时明示），目录可切换规格、元数据、嵌套文件和附加文件；文件类型有对应只读显示或限制提示
- **AND** 不从项目文件浏览器或其他来源查文件，不以另写的改动或验收摘要替代工件正文

#### Scenario: Read the Markdown hierarchy and task states
- **WHEN** 工件包含多层标题、`- [ ]` / `- [x]` 任务项和宽表格或长代码
- **THEN** 标题与正文层次清楚，两种状态不是裸 Markdown 标记，不可勾改且可由辅助技术辨识
- **AND** 长路径在阅读区内折行，宽表格和代码可在阅读区内横向滚动，正文可纵向读完

#### Scenario: Try the referenced prototype without issuing confirmation
- **WHEN** 提案明确引用某版原型，用户在同一弹窗试用其交互
- **THEN** 所选版本可操作，演示操作不产生评审回答、创建请求或工程执行
- **AND** 使用既有原型隔离与取件规则

#### Scenario: Return to the conversation on desktop or narrow screens
- **WHEN** 用户用键盘选取目录条目、打开工件，或在 360px 窄屏退出提案
- **THEN** 目录、预览和适用确认动作可达且不撑宽页面；目录浮层可先关闭并回焦
- **AND** 待确认时可点「返回聊天」，两态均可点关闭或按 Esc；回到发起会话并保留聊天草稿和待发附件，焦点回到对应入口或输入框

#### Scenario: Selection follows the current proposal reading object
- **WHEN** 用户在已读到某个工件位置的提案中打开或切换原型
- **THEN** 只有当前原型行标为选中，原文件选择及滚读位置仍被保留；文件和原型行均具备可辨认的悬停、选中及键盘焦点
- **AND** 返回或按 Escape 恢复原文件及滚读位置，焦点回到触发原型行或窄屏可见目录入口；主动选择其他文件直接打开该文件

### Requirement: Task attachments are the primary entry for adopted prototypes

工作台 SHALL 在引用原型的新 Task 提案详情或目标变更确认卡中展示选定方案、版本及试用入口。确认后以任务页「资料」为主入口，保留标题、版本、目录路径、更新时间及适用的预览和导出。打开后默认在同一任务阅读区试用效果，可切换只读源码；刷新和导出作为次操作，沿用既有规则。讨论 Card SHALL 保留同一目录的轻量预览及前往已关联 Task 的入口。没有原型时 MUST NOT 增加原型占位区、必填项或跳过操作。

提案详情和 Task 资料中的原型行 SHALL 作为一个原生按钮，标题、版本、末端预览图标均属于同一点击区域，支持键盘激活、完整名称及可辨的 hover、selected、focus；同一阅读区只标记当前原型。

#### Scenario: Confirm a different alternative from the default
- **WHEN** 用户比较 A/B 后指定 B，Main 提出含 B 的新 Task 或目标变更
- **THEN** 用户能在相应详情或确认卡打开 B 并一次确认执行；随后从 Task 的资料区或原 Card 的 B 入口可操作同一份文件，从 Card 可打开该 Task
- **AND** 只讨论或拒绝目标时仍可使用原 Card，且没有指向虚构 Task 的入口

#### Scenario: Ordinary task has no prototype controls
- **WHEN** 用户打开未引用原型的提案详情、目标变更确认卡或 Task 详情
- **THEN** 工件及普通附件按对应入口显示，没有空原型区、附加问题或执行前置动作
- **AND** 同一会话已展开时，视口外的历史原型卡只显示名称；进入可视区或主动预览才请求其资源

#### Scenario: Open or switch the prototype from anywhere on its row
- **WHEN** 用户在提案原型列表或任务资料中点击原型名称、版本或图标，或用键盘激活该行
- **THEN** 同一阅读区打开该引用的渲染效果，长名称在行内保持可读；宽屏可直接切换另一原型，窄屏可返回来源再选择
- **AND** 不另开窗口、触发任务管理或改变已确认材料；退出恢复来源滚动及焦点

### Requirement: Task detail actions belong to the selected task

Task 详情 SHALL 在标题右侧提供进入现有 TaskLead Chat 的入口；仅在有已确认原型时在任务页提供其名称、版本以及原有预览和导出。两页签及运行详情入口使用纯文字；详情操作采用纯文字或纯图标，不在同一按钮混搭（原型资料整行入口及原型阅读工具栏的模式切换除外），保留中英双语、可访问名称、图标悬停和焦点提示、可见焦点及足够热区。原运行详情 Dialog 的控件和内容不变。

#### Scenario: Inspect or act on the selected task
- **WHEN** 用户检查 Task、预览其附件、进入对话、打开运行详情或关闭详情
- **THEN** 入口始终使用当前 Task，不复制会话消息；没有原型时不显示空原型区
- **AND** 保留已删除任务限制、任务管理行为以及关闭回到发起控件的行为

## ADDED Requirements

### Requirement: Referenced prototype readers fill the available reading area

待确认与历史提案详情、Task Details 的原型阅读区 SHALL 采用 A 的紧凑布局：同层标题不重复，版本及更新时间紧凑可读，完整引用路径可查；渲染效果和只读源码使用图标加文字的模式切换，刷新及导出为右侧次操作。宽屏保留来源左栏，窄屏逐层阅读。正常画布及源码 SHALL 填满扣除必要头部、状态及操作区后的剩余空间，不限制在固定 220px；内容独立滚动，不缩放或修改原型。保留既有预览校验、失败反馈与确认边界。

#### Scenario: Try a prototype in the available desktop reading area
- **WHEN** 用户在空间充足的待确认提案、历史提案或任务详情中打开可用原型
- **THEN** 文件或资料左栏仍可用，右侧实际交互画布占据剩余空间，标题不重复，版本、可用更新时间和完整路径可查，预览/源码模式与刷新、导出均可辨认和操作
- **AND** 历史提案保留顶部只读状态且无操作底栏；当前提案继续显示创建说明、返回聊天和唯一创建主操作；原型内试用不会提交确认

#### Scenario: Reflow and inspect actual source without losing the reader
- **WHEN** 用户调整窗口或并排 Chat 的可用宽度，或在窄屏使用渲染/只读源码切换、选择源文件
- **THEN** 布局仍按实际空间逐层或并排阅读，画布随阅读区尺寸改变，源码可以独立横纵滚动，长标题/路径及工具栏不撑宽页面、不遮挡核心操作
- **AND** 尺寸变化不切换引用；退出遵循目录、原型阅读区、父详情的既有逐层返回与焦点恢复规则

#### Scenario: Preserve visible feedback and the referenced version
- **WHEN** 原型加载中、文件不可用、提案版本不匹配、渲染失败或导出失败
- **THEN** 就近显示对应既有反馈及适用的手动刷新/恢复入口，不能读或导出的引用仍不可操作；不把错误状态显示为可用原型
- **AND** 真实只读源码、ZIP 导出、刷新所引用目录及隔离规则保持不变；没有原型时不挂载额外画布或发起原型读取
