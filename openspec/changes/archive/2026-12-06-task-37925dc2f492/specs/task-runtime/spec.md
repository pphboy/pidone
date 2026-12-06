## ADDED Requirements

### Requirement: Upstream HTTP 503 retries preserve active execution

Main、TaskLead 与 Worker 对既有 OpenAI Completions、OpenAI Responses 和 Anthropic Messages 模型请求 SHALL 仅在确认 HTTP 503 后持续等待并串行重试失败请求，使用有上限的退避并遵守有效 Retry-After。不得重放已完成的工具、更换模型连接或会话。此行为不适用于工具请求、PiDone API 或测试连接。

#### Scenario: Recover after repeated upstream unavailability
- **WHEN** 模型请求连续返回 HTTP 503，超过 SDK 默认重试次数，随后成功
- **THEN** 原回复或任务保持运行并在同一执行和上下文继续，不重复写入用户消息或重跑已完成的工具

#### Scenario: Respect retry timing and error boundaries
- **WHEN** 上游 HTTP 503 附带有效 Retry-After，随后返回非 503 错误
- **THEN** 下一次请求不早于指定时间，不发生并发或叠加的 503 重试，非 503 沿用原处理；错误文本包含 503 不触发持续重试

#### Scenario: Cancel owned work
- **WHEN** 用户停止回复、暂停任务，或执行失效、服务关闭
- **THEN** 相应执行的等待和在途请求取消，不再重试、继续或写入旧执行；重启不恢复等待
- **AND** 停止回复只影响当前回复，暂停任务取消该任务相关执行
