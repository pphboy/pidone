# Spec Delta

## ADDED Requirements

### Requirement: Structured WorkItem reports accept the observed presentation wrappers

系统 SHALL 对结构化 WorkItem 的最终回复接受裸 JSON，或带一行受支持前缀、单个完整 JSON Markdown 围栏、或两者组合的同一 JSON 对象。受支持前缀为 `JSON final report:` 和 `Done. Final structured result.`。去除包装后的整个正文 MUST 满足既有状态和摘要契约。执行成功收尾且报告状态为 `completed` 时，调度器才能按已满足的依赖和可用写入范围启动后继。

#### Scenario: Settle a wrapped result and release an eligible dependent

- **WHEN** 上游会话成功收尾，最终报告使用一种受支持的包装，正文仅含合法的 `status: completed` 和非空 `summary`
- **THEN** 上游按原 ID 和目标版本结算为 `completed`，保留摘要，其他前置及写入条件已满足的后继自动开工一次

#### Scenario: Preserve the actual outcome

- **WHEN** 合法正文报告 `failed` 或 `blocked`，或回复为空、存在多个对象、含未识别的附文或额外字段
- **THEN** 合法的失败或受阻状态及原因可查询，格式无效时可查询无效原因，两者均释放执行占用并阻止依赖项开工
- **AND** 模型执行出错或分工已撤销时，已产生的报告片段不能覆盖实际终态

### Requirement: Observable Worker writes can trigger a dependent-work review

对当前目标中有直接后继仍在等待其完成的运行中 WorkItem，若写入范围可确认，Runtime SHALL 就该 Worker 首次在声明范围内、首次在声明范围外的成功 `edit` 或 `write`，分别向原 TaskLead 提供一次复核机会。复核事实 SHALL 包含来源分工、路径、与声明范围的关系及等待的后继。复核资格由写入事件产生，与经过时长无关。写入本身仅作为复核事实。

#### Scenario: Review the first eligible write of each kind

- **WHEN** 两项等待 A 完成，A 先后成功编辑数个声明范围内的文件，之后又成功写入声明范围外的文件
- **THEN** 按 Task、目标版本、A 的 ID 及范围类别各产生至多一次复核请求。Lead 可处理时得到对应事实，A 可继续执行，依赖继续按真实完成报告解锁

#### Scenario: Filter activity with no attributable review fact

- **WHEN** 工具调用失败、只有读取或 shell 活动、归属或范围无法确认，或该分工已没有正在等待的后继
- **THEN** 这些活动不触发写入复核。其他 Worker 同时修改共享工作区也不会给该分工产生复核事件

#### Scenario: Deliver a current review once at a safe turn boundary

- **WHEN** 写入发生在等待建立之前，或发生时原 TaskLead 正忙、等待用户回答或等待 Main 决定
- **THEN** 合并仍有效的待复核事实，在原会话可以继续且相应等待已解除时消费一次，同一 Task 同时至多有一轮后台 Lead 执行
- **AND** 若消费前已撤销或结算该分工、后继已退出等待、Task 已暂停删除或目标版本已变化，则舍弃失效的写入复核。正常结算或用户回答仍可按自身条件续跑
