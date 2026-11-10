# Spec Delta

## MODIFIED Requirements

### Requirement: Main conversations remain independent and correctly routed

用户 SHALL 能创建和切换多路独立 Main 对话，每路对话均连接完整功能的 Agent，可讨论目标、直接执行明确的普通操作或组织正式 Task。切换 SHALL 不停止后台对话或 Task。Task 的进展、暂停原因和交付消息 MUST 回到创建该 Task 的 Main 会话；其他 Main 会话可查询相同 Task 的当前事实，但不自动混入这些对话消息。涉及任务进展、成果是否运行及当前入口的回复 SHALL 依据本次实际查询或执行结果，不以旧对话中的状态代替当前事实。

#### Scenario: Delivery returns to the initiating conversation
- **WHEN** 会话 A 创建 Task，用户切到会话 B，而该 Task 完成交付
- **THEN** 交付消息属于会话 A；会话 B 仍保留独立上下文，并可主动查询该 Task

#### Scenario: Another conversation asks for the current result
- **WHEN** 会话 B 曾讨论某 Task，之后该 Task 已在会话 A 完成交付，用户又在 B 请求查看或运行成果
- **THEN** B 能查询最新状态并检查实际入口，不继续把旧进度当作当前事实，也不要求先切回 A

### Requirement: Task conversations address their responsible lead

选择 Task 会话 SHALL 将输入投递给其同一个完整功能的 TaskLead，Task 的运行、暂停、失败或完成状态 MUST NOT 将该 Agent 降级为只读；全局会话连接完整功能的 Main。用户明确要求的普通操作 SHALL 能在当前对话执行。正式 Task 的目标变更 SHALL 继续经 Main 明确并按既有版本规则处理，普通对话和工具操作不自动替换已确认目标。

#### Scenario: Inspect and direct a running task
- **WHEN** 用户从 Task 进入聊天并询问进展或调整范围内执行顺序
- **THEN** 回复来自该 TaskLead，Task 的身份和负责人不因界面入口变化而改变

#### Scenario: Use a completed or paused task conversation
- **WHEN** 用户在已完成或已暂停 Task 的对话中明确要求运行诊断或修改一个文件
- **THEN** 对应 TaskLead 能实际使用完整工具处理请求，不要求切换权限模式或新建对话
- **AND** 不因这条普通请求自动恢复后台交付或覆盖原交付记录

### Requirement: Task conversation pause has scope-wide meaning

运行中 Task 会话的“暂停任务”控件 MUST 明确操作整个 Task 和 Workers，并如实反映暂停进度。全局 Main 会话的“停止生成” SHALL 中止当前 Main 调用及仍在执行的工具，不取消已委派的 Task。暂停、失败或已完成 Task 中用户新发起的对话正在执行时，现有操作位置 SHALL 提供“停止生成”，中止当前对话调用及工具，保留原 Task 状态，不通过暂停接口重开或修改该 Task。Task 确实暂停后，卡片 MUST 显示“已暂停”，Main SHALL 在发起会话讨论原因及处理方式。

#### Scenario: Pause a task from its conversation
- **WHEN** 用户在运行中的 Task 会话点击“暂停任务”
- **THEN** 界面提交整个 Task 的暂停请求，展示实际暂停进度，确认停止后显示已暂停；主对话中可继续讨论如何处理

#### Scenario: Stop a Main response without stopping delivery
- **WHEN** Main 已委派 Task，用户停止该 Main 会话当前执行，且该调用正在运行命令
- **THEN** 当前调用及其在执行的工具被中止，Task 仍按后台实际状态运行

#### Scenario: Stop while the initial Main agent is being created
- **WHEN** Main 已接收用户请求，Agent 尚在初始化，用户点击“停止生成”
- **THEN** 初始化完成后不再执行这条已取消请求，不生成其命令副作用或成功回复

#### Scenario: A later request follows an initialization-time stop
- **WHEN** 用户停止初始化中的请求后再次提交明确的新请求
- **THEN** 新请求仍由完整 Agent 正常处理，旧请求的取消不影响新请求，也不造成会话永久忙碌

#### Scenario: Stop a new conversation on a completed task
- **WHEN** 用户在已完成 Task 的对话中运行一个持续命令，再点击“停止生成”
- **THEN** 当前命令和回复停止，界面不报“完成任务不能暂停”，Task 仍为已完成

#### Scenario: Stop a new conversation on a paused task
- **WHEN** 用户在已暂停 Task 中发起普通操作并点击“停止生成”
- **THEN** 本次操作停止，Task 保持暂停，后台交付不被恢复

## ADDED Requirements

### Requirement: Chat completes ordinary requests with actual results

Main 与 Task Chat SHALL 沿用现有输入区承接用户明确提出的普通项目请求，提供实际操作后的结果或具体失败原因；基础操作 MUST NOT 以新增 Task、权限开关或重复审批作为前置步骤。服务运行请求 SHALL 根据当前项目、明确指定的成果及本次实际检查确定对象，已正常运行的目标 SHALL 复用现有入口，需要启动时 SHALL 实际启动并检查入口后反馈。结果 SHALL 区分普通操作与正式交付，不把一次普通命令成功标为一个 Task 已验证完成。

#### Scenario: Start an existing service from Main
- **WHEN** 用户在 Main 明确要求把已有项目服务跑起来，且启动入口可从实际项目确定
- **THEN** Main 检查实际状态，必要时执行启动，并提供经检查可访问的地址；过程不创建正式 Task 或要求再次确认同一启动指令

#### Scenario: Reuse an application that is already running
- **WHEN** 用户请求查看的目标服务已运行且入口可访问
- **THEN** Agent 返回当前有效入口，不因重复启动请求重启该进程或丢失其当前运行状态

#### Scenario: Report an actual ordinary-operation failure
- **WHEN** 用户请求的命令或服务启动实际失败
- **THEN** 原会话能读取失败原因和已产生的公开结果，Agent 不编造成功、可用链接或已完成交付
