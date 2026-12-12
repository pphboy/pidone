# Spec Delta

## ADDED Requirements

### Requirement: Only the assigned Worker can submit a structured result

系统 SHALL 为每个结构化 WorkItem 提供仅当前 Worker 能调用的 `submit_work_item_result`，按实际 Task、目标版本、分工和本次执行绑定报告。仅接受字段 `status` 和 `summary`，状态限 `completed`、`failed`、`blocked`，摘要去除首尾空白后必须非空。该提交必须是本轮唯一工具调用。无效提交 MUST 说明错误且不接受候选结果，调用者可以在同一会话修正。

#### Scenario: Correct an invalid report
- **WHEN** Worker 使用额外字段、空摘要或错误状态提交
- **THEN** 工具说明具体的无效字段或缺项，不产生成功结果，后继继续等待
- **AND** 同一 Worker 再独立提交合法报告后获得受理回执，无需重新委派或重复此前的工程操作

#### Scenario: A worker cannot select another job
- **WHEN** Worker 指定其他工作项、已失效目标或试图在撤销后提交
- **THEN** 报告被拒绝，不修改任何其他执行或历史终态
- **AND** Main、TaskLead 和未使用结构化 WorkItem 的单项 Worker 不获得此工具

#### Scenario: Submission and editing appear in one response
- **WHEN** 同一回复中包含两次结果提交，或提交和其他工具调用同时出现
- **THEN** 本轮的报告均不予受理，反馈要求单独提交，普通工具继续遵循既有权限、执行与停止规则
- **AND** 没有一项结果可提前解锁后继

### Requirement: Accepted reports settle once after execution stops

受理报告 SHALL 正常结束本项模型工作，不要求生成第二份文本。仅在该执行成功收尾、目标仍有效且已停止写入后，系统才能按受理报告结算一次并发布对应状态和摘要。实际失败、中断、撤销和失效 MUST 优先于受理回执。仅最终结算为 completed 的分工才满足该项依赖，完整 Task 仍须正式交付验证。

#### Scenario: A dependent waits for cleanup
- **WHEN** Worker 提交 completed 后清理仍在进行，其他前置已经就绪
- **THEN** 期间保持占用且后继不启动，不再要求模型写总结
- **AND** 收尾成功后公开结果与分工摘要一致，符合其余依赖和写入条件的后继只启动一次，重复回调不重复记录或唤醒

#### Scenario: A valid unfinished report stays unfinished
- **WHEN** Worker 正常结束并提交 failed 或 blocked
- **THEN** TaskLead 可读到实际状态与原因，传递依赖被阻塞，独立的就绪工作继续

#### Scenario: Cancellation or failure wins
- **WHEN** 报告已获受理但正式结算前出现模型错误、执行撤销、暂停、目标替换、删除或进程中断
- **THEN** 不发布该报告为已完成结果，按实际状态报告失败、取消或中断，迟到回执和重启不恢复成功
- **AND** 已写下的修改保留给 TaskLead 核对，旧结果不触发新目标的后继

## MODIFIED Requirements

### Requirement: Structured WorkItem reports accept the observed presentation wrappers

未尝试使用结果提交工具时，系统 SHALL 对结构化 WorkItem 的最终回复接受裸 JSON，或带一行受支持前缀、单个完整 JSON Markdown 围栏、或两者组合的同一 JSON 对象。受支持前缀为 `JSON final report:` 和 `Done. Final structured result.`。去除包装后的整个正文 MUST 满足既有状态和摘要契约。已尝试工具提交时仅采用合法受理结果，没有合法结果则报告失败，MUST NOT 从伴随正文中提取成功。执行成功收尾且报告状态为 `completed` 时，调度器才能按已满足的依赖和可用写入范围启动后继。

#### Scenario: Settle a wrapped result and release an eligible dependent

- **WHEN** 上游会话成功收尾，最终报告使用一种受支持的包装，正文仅含合法的 `status: completed` 和非空 `summary`
- **THEN** 上游按原 ID 和目标版本结算为 `completed`，保留摘要，其他前置及写入条件已满足的后继自动开工一次

#### Scenario: Preserve the actual outcome

- **WHEN** 合法正文报告 `failed` 或 `blocked`，或回复为空、存在多个对象、含未识别的附文或额外字段
- **THEN** 合法的失败或受阻状态及原因可查询，格式无效时可查询无效原因，两者均释放执行占用并阻止依赖项开工
- **AND** 模型执行出错或分工已撤销时，已产生的报告片段不能覆盖实际终态

#### Scenario: Compatibility and single source of truth
- **WHEN** 旧 Harness 只按已有规则返回单份合法 JSON，另一个 Worker 使用工具提交并附带说明
- **THEN** 前者按旧规则结算，后者仅采用受理报告，伴随正文不覆盖状态和摘要
- **AND** 只有无效提交且未修正时，即使后续正文看似成功也不解锁依赖，原有非结构化单项分工继续返回文本
