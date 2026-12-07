# Spec Delta

## ADDED Requirements

### Requirement: TaskLead conversations progress during Worker execution

合法的 Worker 委派 SHALL 在完成既有准入校验和分工登记后返回受理结果与分工 ID。分工执行及结算 SHALL 由所属 Task 管理，TaskLead SHALL 能查询当前分工状态、结果和失败原因。TaskLead 可以进入下一次模型调用时，系统 SHALL 将已受理的用户消息及其材料交给原 TaskLead 会话，分工是否结算 MUST NOT 成为该次交付的前提。首次开工 SHALL 以 Worker 实际开始执行为准。

#### Scenario: A user message reaches the original lead while the batch runs

- **WHEN** 用户在 TaskLead 即将委派或一批 Workers 正在运行时向原 Task 会话发送普通消息
- **THEN** 委派的受理结果先于 Worker 结算返回，已保存的用户消息在 TaskLead 下一次可处理对话时进入原会话
- **AND** 同一批仍有 Worker 正在执行时，TaskLead 可以使用原会话输出回复

#### Scenario: An accepted assignment fails before a Worker starts

- **WHEN** 已受理的分工在 Worker 开工前初始化失败
- **THEN** 该分工的失败及实际原因在所属 Task 可读，首次开工状态仍依据实际执行记录

#### Scenario: An answer and a Worker outcome arrive during ongoing work

- **WHEN** TaskLead 在 Worker 执行期间于原会话发布问题，有效答案和 Worker 结算结果先后到达或重叠到达
- **THEN** 同一 TaskLead 按原问题归属规则处理答案恰好一次，答案可以在仍有 Worker 执行时交付
- **AND** 后台续接遵循既有问题等待规则，结算结果可查询，当前会话同时至多有一轮模型调用

### Requirement: TaskLead can revoke and replace individual Worker assignments

TaskLead SHALL 能按同一个运行中 Task 的分工 ID 撤销当前已确认目标内已受理且未结算的分工。排队项 SHALL 从调度中移除。运行项及其受管理操作确认停止前，系统 MUST 保留其写入占用。已结算的结果和已写下的改动 SHALL 保留，替代分工按当前目标重新委派。独立分工 SHALL 可继续运行。整项任务的暂停、删除和目标更新仍适用既有停止与目标版本规则。

#### Scenario: Revoke a queued assignment and settle its dependants

- **WHEN** TaskLead 撤销一个尚在等待前置结果或执行资源的分工 A
- **THEN** A 结算为已撤销且无需等待前置分工结束
- **AND** 依赖 A 成功的旧分工按前置未成功处理，独立分工继续执行

#### Scenario: Replace one running assignment while another continues

- **WHEN** 用户在原会话要求调整正在执行的 A，TaskLead 撤销 A，独立分工 B 仍在执行
- **THEN** 系统先记录撤销请求，确认 A 及其受管理操作停止后才释放其写入占用
- **AND** A 的结算已可供同一 TaskLead 接续，替代分工可以在 B 完成前开工，交接保留 A 已写下的改动

#### Scenario: Stop the Task before a replacement starts

- **WHEN** 一个分工正在撤销或替代分工尚未开工，Task 被暂停、删除或进入目标更新
- **THEN** 系统按 Task 停止规则收尾所属活动，阻止旧分工和旧替代分工开工，并保留实际执行历史
- **AND** 迟到的旧目标结算不会启动后台续接或影响其他 Task 的分工

#### Scenario: Reject a cancellation outside the calling Task or current goal

- **WHEN** 撤销请求指向其他 Task 或旧目标版本的分工，或指向已结算的分工
- **THEN** 系统返回明确的归属错误、目标版本错误或已有终态，现有记录与其他分工按实际状态继续
