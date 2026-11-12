# Spec Delta

## ADDED Requirements

### Requirement: Agent questions use one inline chat interaction

Main 与 Task Chat SHALL 在发起 Agent 的消息内使用同一种内嵌交互框承载提问，显示明确的问题和必要说明。文字回答 SHALL 使用同一种支持短文本与多行编辑的文字区域；单选 SHALL 使用单选控件，多选 SHALL 使用复选控件，两者 SHALL 允许补充或直接输入文字回答。单选、多选选项 MUST NOT 因为被推荐而默认提交或默认选中。确认/拒绝及操作按钮 SHALL 使用明确动作名称。

控件 SHALL 位于原聊天上下文，支持浮动和左侧嵌入布局；用户无需打开新页面或弹窗填写答案。界面 SHALL 沿用已确认原型中的清楚文字层级、连续选项列表和选中反馈，正式视图 MUST NOT 包含原型场景切换、演示数据及演示状态控制。

#### Scenario: Read and answer a question in either Agent conversation
- **WHEN** Main 或 TaskLead 在自己的会话中提出单选问题
- **THEN** 用户在该 Agent 消息内读到问题、可选项及文字回答入口
- **AND** 推荐项有明确提示，但用户没有操作时保持未选中

#### Scenario: Enter short or multiline text
- **WHEN** 用户回答文字问题，输入短句或多行描述
- **THEN** 同一个文字区域保留完整输入和换行，用户无需切换控件类型

#### Scenario: Operate without leaving the conversation
- **WHEN** 用户在浮动或左侧嵌入 Chat 回答问题
- **THEN** 问题和控件均留在聊天消息中，既有会话切换和底部聊天输入保持可用

### Requirement: Explicit submission creates one visible answer

输入文字、选择或取消选择 SHALL 只编辑当前答案，MUST NOT 自动发送。文字、单选、多选问题 SHALL 提供一个“确认发送”动作；确认/拒绝及操作按钮本身 SHALL 完成一次明确提交，不再要求第二次确认。成功后 SHALL 在原会话追加一条可读的用户消息，并将原问题展示为紧凑的已回答记录；旧问题的可提交性 SHALL 以服务端当前事实为准。

提交期间 SHALL 防止重复操作；明确失败时 SHALL 保留用户输入并显示就近错误，尚未确认发送状态时 SHALL 先核对会话记录，不能自动重发。切换会话 SHALL 保留当前页面中各问题的未提交输入；刷新后 SHALL 从已保存历史还原问题与已接受答案，不承诺保存未提交草稿。控件 SHALL 支持键盘、可读名称和可见焦点，并在 360px 宽视口保持文字及操作可达；长内容在聊天区域内滚动。

#### Scenario: Choose before submitting
- **WHEN** 用户选择一个单选项，或勾选和取消多个复选项
- **THEN** 界面显示当前选择，聊天历史没有新增用户消息
- **AND** 仅在明确提交后发送该答案

#### Scenario: Confirm once and retain the answer
- **WHEN** 用户提交一个有效答案
- **THEN** 原会话出现恰好一条对应问题的用户消息，原问题显示已回答且不能再次提交
- **AND** 用户无需到聊天输入框再次点击发送

#### Scenario: Use a confirm or action button
- **WHEN** 用户点击问题中的确认、拒绝、重试、取消或继续按钮
- **THEN** 对应选择作为一条回答发送给提问 Agent，按钮不会直接执行任意客户端动作
- **AND** 不再出现重复确认步骤

#### Scenario: Switch sessions with an unfinished answer
- **WHEN** 用户在会话 A 的问题中选择或输入后，切换到 B 再返回 A
- **THEN** A 的当前页面草稿仍可编辑，B 的内容不受影响
- **AND** 如果问题已经在服务端回答或被新问题替换，旧草稿不能覆盖当前事实

#### Scenario: Handle a failed or ambiguous submission
- **WHEN** 提交被明确拒绝，或网络中断导致发送结果尚未确认
- **THEN** 界面保留输入并显示真实反馈；不确定的结果通过读取会话核对
- **AND** 不通过自动重发产生重复用户消息

#### Scenario: Use keyboard and narrow layouts
- **WHEN** 用户用键盘选择选项、编辑文字并提交，或在 360px 宽视口操作
- **THEN** 控件具有可读名称和可见焦点，问题及提交按钮可在聊天区域内到达，页面不横向溢出
- **AND** 换行、输入法确认与消息发送有明确区分，不因确认输入法候选词而发送答案

### Requirement: Goal confirmation shares the question surface and preserves execution semantics

创建任务及目标变更的候选确认 SHALL 使用与通用提问一致的聊天内嵌框结构，保留目标标题、目标描述、验收条件及参考材料。创建任务 SHALL 提供“确认并创建”和“暂不创建”，目标变更 SHALL 使用对应明确的确认及拒绝动作。确认和拒绝后 SHALL 在原会话显示相应用户消息及已处理状态；点击旧卡片不能提交不同版本的目标。

#### Scenario: Create a task from the unified confirmation surface
- **WHEN** 用户阅读 Main 的目标确认框并点击“确认并创建”
- **THEN** 会话记录该目标的执行确认，Task 通过既有确认流程创建，原卡片成为已处理记录
- **AND** 目标描述、验收条件及选定材料仍属于此次被确认的目标

#### Scenario: Decline a proposal or inspect an old card
- **WHEN** 用户拒绝当前候选目标，或回看已经处理及被替换的目标卡片
- **THEN** 用户能辨认拒绝或失效状态，旧卡片无法再次发起确认
- **AND** 普通方案确认和任务执行确认保持明确区别
