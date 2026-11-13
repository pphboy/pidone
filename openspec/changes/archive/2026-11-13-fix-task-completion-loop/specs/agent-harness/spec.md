# Spec Delta

## ADDED Requirements

### Requirement: Default TaskLead closes verified goals

默认 TaskLead Harness SHALL 指导 Agent 在接收任务、继续执行及复核成果时，根据当前已确认目标、实际检查项和正式交付证据判断是否仍有待完成工作。全部完成条件满足时，TaskLead SHALL 调用既有完成工具提交真实摘要并结束该 Task 的工作，不再为填充流程而委派 Worker、重复检查或重复汇报。完成判断 MUST NOT 将无新动作、空的检查项列表或模型的完成自述当作目标已满足的证明。

#### Scenario: Finish instead of inventing more work
- **WHEN** 当前目标的实际检查项和正式交付证据全部满足，且没有仍在执行的团队工作
- **THEN** 默认 TaskLead 使用既有完成入口收尾，不再安排无实际目标的分工或重复已通过的工作
- **AND** 用户不需要再次确认完成或手动停止该 Task

#### Scenario: An empty plan does not prove completion
- **WHEN** Task 尚未形成实际检查项或缺少当前目标的交付证据，TaskLead 暂时没有新动作
- **THEN** 默认 TaskLead 仍按实际未满足的目标组织工作，不把“没有动作”或“没有 Todo”报告为任务已完成

#### Scenario: Stop task work after completion is accepted
- **WHEN** 完成入口已接受当前目标并返回真实交付结果
- **THEN** 默认 TaskLead 结束该 Task 的工程工作，不继续委派、修改或重做验收
- **AND** 发起 Main 沿用既有流程汇报该交付
