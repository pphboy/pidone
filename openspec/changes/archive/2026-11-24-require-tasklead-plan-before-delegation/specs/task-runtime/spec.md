# Spec Delta

## MODIFIED Requirements

### Requirement: Shared scope results preserve role responsibility

同一 Scope 内的 Workers SHALL 按需读取其他成员提交的结果摘要及产物引用，各 Agent SHALL 保留独立上下文。默认 TaskLead SHALL 负责拆解、组织 AgentTeam、委派、协调、复核与交付控制，亲自制定并维护当前目标的规划工件，按可读回的计划将实现、测试执行和修复工作分配给 Workers；发现不满足目标的结果后 SHALL 继续委派修复。任务规模 SHALL 决定实际人数与分工，简单任务也由 Worker 完成具体工作。TaskLead SHALL 能读取成果、核对证据及调用正式检查和交付工具，其管理复核不替代 Worker 产出。职责 MUST NOT 转化为基础工具权限等级。Worker 自述 MUST NOT 直接将 Task 标为完成。

#### Scenario: A worker consumes another worker's output
- **WHEN** Worker A 已向 Scope 提交结果，Worker B 需要它进行测试或 Review
- **THEN** B 可以读取带有来源与产物引用的共享结果，TaskLead 仍组织工作决策
- **AND** 系统不会把 A 的完整模型对话自动复制给 B

#### Scenario: The lead handles implementation directly
- **WHEN** 一个已确认 Task 的实现工作较小
- **THEN** TaskLead 委派适合的 Worker 完成实际修改和验证，随后复核结果
- **AND** 不为满足团队形式固定增加无实际分工的成员

#### Scenario: A Worker result needs correction
- **WHEN** TaskLead 核对成果发现实现或验证不满足已确认目标
- **THEN** TaskLead 明确问题并委派 Worker 修复和复测，保持实际执行与结果归属

### Requirement: Main applies in-flight goal changes

执行中 Task 的目标变更 MUST 由 Main 明确并获用户执行确认，基于最新目标版本提交。系统 SHALL 先停止旧 Scope 执行，再由使用当前 Harness 的 TaskLead 亲自一致更新受影响的需求和计划工件，验证后推进目标版本并恢复同一 Task。TaskLead 的工件写入及其工具 SHALL 属于该 Task 的受管理控制工作，控制期间 MUST 拒绝实施委派，停止和失败不得遗留继续写入的执行；旧后台交付在更新完成前 MUST 保持停止。Worker MUST NOT 自行改变交付目标。并行兼容变更由 Main 合并，实质冲突由 Main 向用户确认。

#### Scenario: An accepted change preserves task identity
- **WHEN** Main 明确新的目标，Task 已确认停止，且相关工件更新成功
- **THEN** 系统推进目标版本，TaskLead 按新要求重新安排工作，并保留原 Task、Scope 和工作区

#### Scenario: A stale change cannot overwrite another confirmed change
- **WHEN** 一个 Main 会话基于旧目标版本提交修改，而另一会话已使目标版本推进
- **THEN** 系统拒绝覆盖并返回当前版本，交由 Main 重新判断合并或征询用户

#### Scenario: Artifact updates do not finish
- **WHEN** 暂停后的工件更新失败或尚未完成
- **THEN** Task 保持暂停，不按混合的新旧要求恢复执行

#### Scenario: A paused goal update uses a Worker and can be stopped
- **WHEN** 旧执行已停止，TaskLead 正在整理已确认的新目标工件（包括尝试沿用旧 Worker 委派入口的情况），用户再次停止
- **THEN** 该控制工作及活动工具停止，期间的 Worker 委派被拒绝，Task 保持暂停，不推进未完成的新目标版本或启动旧后台交付

#### Scenario: Goal artifacts are produced by the team
- **WHEN** 已确认目标变更需要修改 proposal、specs、design 或 tasks
- **THEN** TaskLead 亲自产生实际工件修改，核对结果并提交校验，随后按一致性规则恢复同一 Task

#### Scenario: Resume does not interrupt a pending goal update
- **WHEN** 目标变更已进入准备、TaskLead 初始化或工件编写、校验或收尾阶段，用户同时请求恢复该 Task
- **THEN** 系统明确拒绝恢复请求，保持本次更新和旧目标停止状态，不中止正在更新工件的 TaskLead 或启动旧目标执行
- **AND** 更新成功后按新目标自动继续，更新失败或旧版本请求被拒绝后不遗留永久恢复锁定

### Requirement: Pending questions wait only for the asking agent

Agent 发布通用问题后 SHALL 结束当前提问回合并等待用户回答。存在待回答问题时，系统 MUST 阻止该 Agent 的自动续跑；TaskLead 的自动继续及 Worker 结果到达不能越过此等待。已委派的 Workers、其他会话和其他 Task SHALL 按原规则继续工作，提问 MUST NOT 自动暂停、完成或恢复 Task。

有效答案 SHALL 作为同一 Agent 的后续输入，解除对应问题的等待；早于当前提问回合结束到达的答案也 MUST 被处理，不能遗漏或重复调用 Agent。普通聊天仍 SHALL 可用，但没有问题关联的消息不自动把该问题标记为已回答。用户主动暂停和服务关闭 SHALL 继续能停止对应执行，不能因等待用户导致停止操作悬挂；暂停或失败 Task 中的回答 SHALL 遵循既有对话规则，不自动恢复后台交付。

#### Scenario: Wait while Workers continue
- **WHEN** TaskLead 发布问题时已有 Worker 正在执行，并且 Worker 随后提交结果
- **THEN** Worker 正常完成并保存结果，Task 保留原执行状态
- **AND** 用户回答前 TaskLead 不因自动继续或 Worker 结果启动下一轮工作

#### Scenario: Main waits while an earlier Task progresses
- **WHEN** Main 有待回答问题，而其此前创建的 Task 产生新进展或完成事实
- **THEN** Task 的状态、结果和相关事实继续可查询
- **AND** 后台事实不自动唤醒等待中的 Main，用户回答后 Main 能取得最新事实

#### Scenario: An answer arrives before the question turn finishes
- **WHEN** 问题已显示，用户在提问 Agent 的本轮调用结束前确认回答
- **THEN** 回答被保存并交给同一 Agent 恰好一次
- **AND** Agent 不因等待建立与回答到达的先后顺序永久等待，也不并发执行两轮回答处理

#### Scenario: Pause a task while its lead awaits an answer
- **WHEN** TaskLead 正在等待回答，用户主动暂停整个 Task
- **THEN** TaskLead 和 Workers 按原暂停规则停止，暂停无需等待用户回答该问题
- **AND** 暂停后提交回答可以进入 Task 对话，但不会自行恢复 Task

#### Scenario: Ask during an authorized goal update
- **WHEN** TaskLead 在已确认目标变更的工件整理阶段向用户提问
- **THEN** 该控制阶段保留当前 TaskLead 的规划上下文，等待答案后由它继续整理
- **AND** 提问本身不被当作工件整理失败；用户回答后仍由原控制阶段完成校验，未完成前保持旧目标停止

## ADDED Requirements

### Requirement: Implementation delegation requires a readable current plan

Runtime MUST 在接受实施委派前按当前 Task、目标版本和实际 schema 检查实施所依赖的适用工件就绪，且 Task 的权威追踪工件至少包含一条有内容的 TODO。合法跳过的工件按当前 schema 处理。缺项、无法读取、目标版本过期或委派已取消时 MUST 给出具体原因并阻止该次实施。失败后 TaskLead 可在原 Task 补齐并再次委派。

#### Scenario: A placeholder cannot start a Worker
- **WHEN** TaskLead 在只有 change 骨架、缺少必需规格、或追踪文件没有有效检查项时请求实施
- **THEN** 调用返回具体缺项，尚未创建该次 Worker 执行、启动模型调用或记录实施开始
- **AND** TaskLead 可继续制定计划，用户仍可暂停 Task

#### Scenario: A complete plan admits work on the confirmed goal
- **WHEN** TaskLead 已亲自准备计划，适用工件已就绪，当前目标的 TODO 已可从 Task 详情读回
- **THEN** Runtime 接受已授权的实施委派，包括 schema 合法跳过条件工件的情况

#### Scenario: A stop or newer goal supersedes an in-flight admission
- **WHEN** 检查计划或初始化首个 Worker 期间，Task 被暂停或旧目标被新目标取代
- **THEN** 旧分工不会开始执行或留下虚假的首次开工事实，后续委派使用有效的目标和计划
