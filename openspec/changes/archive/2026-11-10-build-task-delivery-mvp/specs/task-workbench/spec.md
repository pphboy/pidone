# Spec Delta

## Purpose

以现有 HTML 原型的视觉和交互为参考，提供能够操作真实 Main 会话和 Task 的 Web 工作台。使用户在熟悉的 Chat、看板、详情和任务演进中看到实际工作进展，明确每个动作的操作对象，并从原会话获得可运行的交付成果。

## ADDED Requirements

### Requirement: Reference-based workbench reflects real objects

Web UI SHALL 参考 v31 原型实现悬浮 Chat、Session 列表、三列 Task 看板、详情及独立任务演进入口。Layer 和 Scope SHALL 作为内部组织结构，不为其增加管理页面。界面 MUST 使用真实服务端记录，不将原型演示任务、假进度或假日志作为真实执行数据。

#### Scenario: Open an unused workbench
- **WHEN** Server 尚未创建任何 Task
- **THEN** 看板展示真实空状态，用户通过 Main Chat 开始讨论和确认目标，而不是看到原型预置的运行任务

### Requirement: Main conversations remain independent and correctly routed

用户 SHALL 能创建和切换多路独立 Main 讨论，切换不停止后台讨论或 Task。Task 的进展、暂停原因和交付消息 MUST 回到创建该 Task 的 Main 会话；其他 Main 会话可查询相同 Task，但不自动混入这些对话消息。

#### Scenario: Delivery returns to the initiating conversation
- **WHEN** 会话 A 创建 Task，用户切到会话 B，而该 Task 完成交付
- **THEN** 交付消息属于会话 A；会话 B 仍保留独立讨论上下文，并可主动查询该 Task

### Requirement: Task conversations address their responsible lead

选择 Task 会话 SHALL 将执行问题投递给其 TaskLead；全局会话连接 Main。目标变更 MUST 交给 Main 明确，不能仅因用户在 Worker 或 Task 会话中随口讨论而替换已确认目标。

#### Scenario: Inspect and direct a running task
- **WHEN** 用户从 Task 进入聊天并询问进展或调整范围内执行顺序
- **THEN** 回复来自该 TaskLead，Task 的身份和负责人不因界面入口变化而改变

### Requirement: Task conversation pause has scope-wide meaning

Task 会话中的停止控件 MUST 通过可访问名称和提示文案明确为“暂停任务”，操作整个 Task 和 Workers。全局 Main 会话的“停止生成” SHALL 只结束当前 Main 回复，不取消已委派的 Task。Task 确实暂停后，卡片 MUST 显示“已暂停”，Main SHALL 在发起会话讨论原因及处理方式。

#### Scenario: Pause a task from its conversation
- **WHEN** 用户点击 Task 会话的暂停控件
- **THEN** 界面提交 Task 暂停请求，展示实际暂停进度，确认停止后显示已暂停；主对话中可继续讨论如何处理

#### Scenario: Stop a Main response without stopping delivery
- **WHEN** Main 已委派 Task，用户停止该 Main 会话当前回复
- **THEN** 当前回复停止，Task 仍按后台实际状态运行

### Requirement: Task details expose authoritative progress and execution

Task 详情 SHALL 展示任务头、默认展开的 Todos、默认折叠的 Worker Team 和默认展开的执行日志。Worker 数量与角色 MUST 来自实际执行记录；卡片最多展示三个头像及其余数量，不限制后台团队规模。进度 MUST 有真实检查项或执行状态依据，日志 MUST 带正确 Task、Worker 和模型归属，且不展示私有推理。

#### Scenario: A new worker or result becomes visible
- **WHEN** Runtime 创建 Worker、产生工具结果或更新实际检查项
- **THEN** SSE 使相应 Task 的 Team、日志和进度刷新，不依赖浏览器定时器制造事件

### Requirement: Evolution represents actual related deliveries

独立任务演进视图 SHALL 展示 Task 关系及真实交付版本/整合记录。用户完成后的反馈形成关联新 Task 时，原 Task 的交付记录 MUST 保留，视图 MUST NOT 将普通日志绘制成代码版本或将 Agent 层级当作任务演进。

#### Scenario: A completed delivery receives an iteration
- **WHEN** Main 基于已完成 Task 明确并创建后续 Task
- **THEN** 视图展示二者的关联和真实状态，用户可进入相应 Task 详情，原交付仍可查询

### Requirement: Local browser access protects server-owned execution

模型凭据、工具执行和持久化 MUST 留在本地 Server。API SHALL 验证输入和目标归属，仅允许配置的本地访问来源；前端 MUST NOT 直接持有模型凭据或执行工程命令。连接失败或操作失败 SHALL 提供真实反馈，不伪造执行成功。

#### Scenario: A request targets an invalid scope or origin
- **WHEN** 写请求的目标不属于配置项目，或来自不许可的浏览器来源
- **THEN** Server 拒绝执行并返回可理解的错误，不修改 Task 或启动工具
