## MODIFIED Requirements

### Requirement: Proposal preview starts with the change's task checklist

Main Chat 的「查看提案」SHALL 打开同会话的居中弹窗。宽屏左侧 SHALL 列出当前 change 的适用规划工件目录，右侧显示所选工件的只读正文，默认选中任务追踪文件（默认 schema 为 `tasks.md`）。窄屏 SHALL 将目录置于正文上方。提案引用的原型 SHALL 在同一个弹窗提供带版本的试用入口；无引用时不显示该入口。目录、正文和原型 MUST 对应该提案的评审版本。

Markdown 工件 SHALL 保留标题、段落、列表、表格、代码和链接语义。任务列表项 SHALL 呈现为可辨识完成状态的只读清单；查看或操作该标记 MUST NOT 改写工件。长路径和宽内容 SHALL 限于阅读区，不撑宽弹窗。

#### Scenario: Read the exact checklist and navigate current change files
- **WHEN** 用户打开一个可以评审的提案
- **THEN** 可直接阅读实际任务追踪文件，可从目录切换到同一 change 的规格或其他实际存在的适用工件
- **AND** 不从项目文件浏览器查文件，不以另写的改动或验收摘要替代工件正文

#### Scenario: Read the Markdown hierarchy and task states
- **WHEN** 工件包含多层标题、`- [ ]` / `- [x]` 任务项和宽表格或长代码
- **THEN** 标题与正文层次清楚，两种状态不是裸 Markdown 标记，不可勾改且可由辅助技术辨识
- **AND** 长路径在阅读区内折行，超宽表格和代码可在阅读区内横向滚动，正文可纵向读完

#### Scenario: Try the referenced prototype without issuing confirmation
- **WHEN** 一个提案明确引用某版原型，用户在同一弹窗试用其交互
- **THEN** 所选的版本可操作，演示操作不产生评审回答、创建请求或工程执行
- **AND** 使用既有原型隔离与取件规则

#### Scenario: Return to the conversation on desktop or narrow screens
- **WHEN** 用户用键盘选取目录条目、打开工件，或在 360px 窄屏退出提案
- **THEN** 目录、预览和适用确认动作可达且不横向撑宽页面
- **AND** 待确认时可点「返回聊天」，两态均可点关闭或按 Esc；回到发起会话并保留聊天草稿，焦点回到对应入口或输入框

### Requirement: Goal confirmation shares the question surface and preserves execution semantics

新 Task SHALL 以 Chat 内嵌提案卡进入提案详情，卡片显示目标标题及已选普通参考材料。当前有效详情 SHALL 提供实底主按钮「创建并执行」与次操作「返回聊天」，就近说明按该提案创建并自动安排执行。历史详情 SHALL 收起操作底栏，在阅读区顶部标明「历史提案 · 仅供回看」。目标变更的候选确认 SHALL 使用与通用提问一致的内嵌框，保留目标标题、目标描述、验收条件、参考材料及对应确认和拒绝动作。确认或明确拒绝后，原会话 SHALL 展示相应结果。旧卡不能确认不同版本。

#### Scenario: Create a task from the unified confirmation surface
- **WHEN** 用户在当前有效提案详情点击「创建并执行」
- **THEN** 提交中显示「正在准备任务…」且不可重复提交；会话记录执行确认，准备成功后显示所创建的 Task，原卡成为已处理记录
- **AND** 该 Task 使用所审计划及选定材料并自动调度，创建失败时在当前入口显示具体原因，提案仍有效时保留既有恢复路径

#### Scenario: Decline a proposal or inspect an old card
- **WHEN** 用户在原会话明确暂不创建、拒绝目标变更，或回看已处理及被替换的提案
- **THEN** 用户能辨认已处理或失效状态，能回看旧工件，旧卡无法再次发起确认
- **AND** 在历史提案内切换文件和原型时，阅读区顶部仍有文字状态标识，不出现执行按钮或操作底栏
- **AND** 返回聊天、普通方案确认和任务执行确认有明确区别

#### Scenario: Distinguish the primary action and dismissal
- **WHEN** 用户在桌面或 360px 窄屏用简中或英文打开当前有效提案
- **THEN** 「创建并执行」是底栏唯一的实底主按钮，与「返回聊天」可辨，两个按钮均可达、文案不被截断且键盘焦点可见
- **AND** 「返回聊天」只关闭弹窗并保留提案，不确认也不拒绝；明确拒绝沿用原会话入口
