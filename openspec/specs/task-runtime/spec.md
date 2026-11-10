# task-runtime Specification

## Purpose

让用户通过 Main 确认目标后，将一个交付任务交由系统持续执行。明确 Main 与 Task 两个协作域、Task 和 Scope 的身份、角色分工、共享结果、暂停及变更的边界，使运行状态独立于浏览器连接和某一次模型对话。

## Requirements

### Requirement: Fixed layers and role execution

系统 MUST 具有固定的 Main Layer 和 Task Layer。Main、TaskLead、Worker SHALL 使用统一的 Agent 运行单位，通过角色配置选择模型、工具和方法；Main 位于全局域，每个 Task Scope 由一个 TaskLead 统一负责，Workers 归属该 Scope。

#### Scenario: Create a scope without creating another layer
- **WHEN** 一个新 Task 获准创建
- **THEN** 系统在既有 Task Layer 中建立唯一对应的 Scope，创建该 TaskLead 的执行上下文，并按需组织 Workers
- **AND** 不为每个 Task 或 Worker 新增 Layer 或独立流程所有者

#### Scenario: Direct task conversations share the responsible lead
- **WHEN** 用户从不同界面入口打开同一个 Task 的对话
- **THEN** 指令均路由到该 Task 的同一个 TaskLead，而不是按聊天入口再创建交付负责人

### Requirement: Confirmed goals create stable tasks

系统 MUST 在用户通过 Main 明确确认交付目标后才创建正式 Task。Task SHALL 具有稳定身份并唯一对应一个 Scope；切换会话、替换模型或重建执行上下文 MUST NOT 改变 Task 身份。确认范围内的普通实现、测试和修复 SHALL 自动推进，无需逐阶段人工操作。

#### Scenario: Discussion alone does not start work
- **WHEN** 用户仍在与 Main 讨论需求、文档或原型，尚未明确确认交付目标
- **THEN** 系统可以保存讨论和候选目标，但不创建正式 Task 或启动 Workers

#### Scenario: Confirmed work continues after the browser disconnects
- **WHEN** 用户确认目标后关闭 Web UI，而 Server 仍在运行
- **THEN** Task 继续执行并记录真实状态；重新连接后用户能读取同一 Task 的进展

### Requirement: Shared scope results preserve role responsibility

同一 Scope 内的 Workers SHALL 能按需读取其他成员提交的结果摘要和产物引用，无需由 TaskLead 逐条转发。各 Agent SHALL 保留独立模型对话上下文；TaskLead 统一决定分工及验收，Worker 的结果自述 MUST NOT 直接将 Task 标为完成。

#### Scenario: A worker consumes another worker's output
- **WHEN** Worker A 已向 Scope 提交结果，Worker B 需要它进行测试或 Review
- **THEN** B 可以读取带有来源与产物引用的共享结果，TaskLead 仍掌握工作决策
- **AND** 系统不会把 A 的完整模型对话自动复制给 B

### Requirement: Pause and execution limits stop the scope

系统 MUST 支持暂停整个 Task 的执行，停止新增工作并中止该 Scope 下正在执行的 TaskLead、Workers 和受管理工具。只有确认旧执行不再写入后，系统 SHALL 报告“已暂停”。达到约定的执行上限 SHALL 同样暂停并保留进度，由 Main 说明原因和讨论后续处理。

#### Scenario: Pause is acknowledged only after work stops
- **WHEN** 用户在 Task 会话请求“暂停任务”，但工具尚未停止
- **THEN** 系统显示暂停处理中并等待停止结果，不提前宣称已暂停
- **AND** 确认停止后保存暂停状态和原因，并通知发起该 Task 的 Main 会话

#### Scenario: The execution allowance is exhausted
- **WHEN** Task 达到已配置的执行上限
- **THEN** Runtime 停止继续调度，保留已有工作，并交由 Main 与用户讨论是否继续投入

### Requirement: Main applies in-flight goal changes

执行中 Task 的目标变更 MUST 由 Main 明确，并基于最新目标版本提交。系统 SHALL 先暂停 Scope，再一致更新受影响的需求与计划工件，由 TaskLead 重读后恢复同一 Task；Worker MUST NOT 自行改变交付目标。并行讨论的兼容变更由 Main 合并，实质冲突由 Main 向用户确认。

#### Scenario: An accepted change preserves task identity
- **WHEN** Main 明确新的目标，Task 已确认停止，且相关工件更新成功
- **THEN** 系统推进目标版本，TaskLead 按新要求重新安排工作，并保留原 Task、Scope 和工作区

#### Scenario: A stale change cannot overwrite another confirmed change
- **WHEN** 一个 Main 会话基于旧目标版本提交修改，而另一会话已使目标版本推进
- **THEN** 系统拒绝覆盖并返回当前版本，交由 Main 重新判断合并或征询用户

#### Scenario: Artifact updates do not finish
- **WHEN** 暂停后的工件更新失败或尚未完成
- **THEN** Task 保持暂停，不按混合的新旧要求恢复执行

### Requirement: Current role configuration remains simple

系统 SHALL 为角色保留当前模型与 package 配置，更新直接覆盖；新建或暂停后重新装载的执行上下文使用最新配置，不为每个 Task 建立 Harness 配置快照或安装隔离。首版 MUST 仅装载用户选择并信任的 packages，且不承诺隔离不可信代码。

#### Scenario: A paused task resumes with updated configuration
- **WHEN** 用户覆盖角色配置，再恢复已暂停的 Task
- **THEN** 重建或重新装载的 Agent 使用该角色的当前配置，同时保持 Task 和 Scope 不变
- **AND** 当前调用尚未结束或中止时，不虚报配置已切换生效

### Requirement: Task history survives execution and delivery boundaries

系统 MUST 保存 Task 状态、执行归属、事件和结果引用。Server 中断后历史 SHALL 仍可查询，失去执行实例的任务 MUST 如实表示中断。已完成 Task 的后续修改 SHALL 在 Main 明确目标后创建关联的新 Task、Scope 和 change，保留原交付记录。

#### Scenario: Restart preserves history without claiming resumed execution
- **WHEN** Server 曾在 Task 执行期间退出并重新启动
- **THEN** 原 Task 的记录和工作区引用仍存在，界面不会把不存在的 Agent 显示为仍在运行
- **AND** 本次 MVP 不以完整的自动崩溃续跑作为验收前提

#### Scenario: Feedback creates a related iteration
- **WHEN** 用户在交付完成后通过 Main 明确修复或迭代目标
- **THEN** 系统创建关联原 Task 的新 Task、Scope 和 change，原 Task 的交付版本及证据继续保留

### Requirement: Worker assignments select their own thinking level

TaskLead SHALL 在每次委派 Worker 时，根据该次任务的复杂度和判断需求自动选择并明确提供一个 ThinkingLevel，无需用户逐次配置或批准。同一 Task 内不同 Worker 的档位 SHALL 可以独立选择。委派接受的档位 SHALL 为 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`；缺失或非法的档位 MUST 在创建该次 Worker 前被拒绝。每次委派 SHALL 完成一次选档。

#### Scenario: Different assignments within one task use different levels
- **WHEN** TaskLead 为同一 Task 中的局部文字修改选择 `low`，为复杂故障分析选择 `high`，且所选模型支持相应档位
- **THEN** 两次 Worker 委派分别携带各自的档位并用于相应执行，不被统一替换为固定 `low`
- **AND** 用户无需另行设置或确认这两次选档

#### Scenario: Reusing a worker profile does not reuse another assignment's level
- **WHEN** 两次委派使用同一 Worker profile 和模型，但 TaskLead 为其选择不同档位
- **THEN** 两次委派分别把本次任务选定的档位交给相应执行，并按各自模型能力采用可用值，不修改该 profile 或其他执行的档位

#### Scenario: A delegation does not specify a valid level
- **WHEN** 一次 Worker 委派没有提供档位，或提供接受范围之外的值
- **THEN** 系统返回可理解的参数错误，不为该次委派创建 Worker，也不悄悄使用固定默认档位

### Requirement: Worker execution records retain the adopted thinking level

系统 SHALL 在 Worker 开始任务前取得模型执行层完成能力适配后采用的 ThinkingLevel，并随该 Worker 执行记录持久保存，使执行查询和公开执行事件提供相同值。记录 MUST 使用采用的档位，不将请求但未采用的档位报告为生效。对于历史记录中没有保存的档位，系统 MUST 保留其未知状态，不依据当前配置或旧默认值补造。

#### Scenario: A supported request remains the adopted level
- **WHEN** TaskLead 选择 `high`，所选模型支持并采用 `high`
- **THEN** Worker 执行记录及其公开执行事件的档位均为 `high`

#### Scenario: The model cannot use the requested level
- **WHEN** 请求的档位不被所选模型支持，模型执行层将其调整为可用档位
- **THEN** Worker 使用并记录调整后的档位，而不是仅记录请求值
- **AND** 所选模型不支持推理时，采用并记录的档位为 `off`

#### Scenario: Worker history is read after execution or server restart
- **WHEN** Worker 已完成、暂停或失败，或者 Server 重启后再次查询该执行
- **THEN** 已保存的档位仍属于原 Worker 执行，不受之后的委派或当前配置影响
- **AND** 未保存档位的历史记录仍可读取，档位保持未知
