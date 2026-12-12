# Spec Delta

## ADDED Requirements

### Requirement: Background generation distinguishes a stalled stream from long work

系统 SHALL 在后台 TaskLead 及受委派 Worker 的单次模型响应流中，识别已开始却连续 90 秒没有有效生成进展的停滞，以及达到明确重复判据的公开正文或工具参数。仅连接保活、空片段和无内容的状态通知不算进展。可观察到的推理增量、正文或参数实质增长均算进展。MUST NOT 因任务总时长、轮数、正常命令耗时、Token 总数或缺少公开正文单独停止操作。

#### Scenario: A partial tool call never finishes
- **WHEN** 工具参数已经开始返回，随后只有连接保活和空片段，连续 90 秒没有有效进展
- **THEN** 系统将本次响应标为流停滞并请求结束该尝试，残缺参数不进入工具执行
- **AND** 同任务其他执行与其他任务的响应继续独立推进

#### Scenario: A reasoning stream or large edit keeps moving
- **WHEN** 生成持续超过两分钟，每隔 30 秒仍有新的推理增量或有效的参数片段
- **THEN** 系统继续接收响应，合法结束后按原规则处理，公开日志不出现私有推理

#### Scenario: A response repeats without new material
- **WHEN** 同一回复的同一正文或参数块在连续至少 32 KiB 的窗口中逐字节重复同一长度不超过 8 KiB 的非空片段至少四轮，且没有新增差异内容
- **THEN** 系统按重复生成终止该次尝试，保留已发布的真实进展及终止原因，不执行该次工具调用
- **AND** 多条回复间相似的片段、含不同数据的模板和工具执行输出不合并计为重复

#### Scenario: Waiting happens outside generation
- **WHEN** 正在等待响应头、按确认的 HTTP 503 退避、等待用户、执行长命令或进行独立上下文压缩
- **THEN** 这些时段不占用当前响应的停滞窗口，原有等待和取消规则继续生效
- **AND** Main、前台对话、目标更新控制与设置连接测试保持原有行为

### Requirement: Stream failures recover within the original execution

系统 SHALL 在异常尝试已结束且无未确认工具副作用时，按原会话的有限模型错误恢复策略串行处理流停滞和可重试断连。明确重复生成、重试耗尽或不能确认安全恢复时 MUST 如实报告失败，不得把局部文本当作成功、无限追加尝试、切换连接或自动降低思考档位。仅确认的 HTTP 503 继续适用既有持续重试规则。

#### Scenario: A stream stalls after a completed edit
- **WHEN** 上一轮已完成一次编辑，下一次响应在生成参数时停滞，有限重试成功
- **THEN** 原会话继续使用已完成编辑的结果，用户输入及已完成编辑均只出现一次，只有成功响应中的完整新调用可执行
- **AND** 原尝试与恢复尝试能分别核对，不新增一次任务或分工

#### Scenario: No safe continuation exists
- **WHEN** 重复输出达到判据、恢复次数用尽或旧尝试尚不能确认已停止
- **THEN** 系统不再启动重叠生成，沿用受影响执行的失败和清理流程，停止确认前保留写入占用
- **AND** Worker 失败不解锁依赖，TaskLead 失败不产生交付成功记录

#### Scenario: User cancellation takes precedence over recovery
- **WHEN** 停滞检测或重试等待与撤销、暂停、删除、目标失效或服务关闭相遇
- **THEN** 用户及生命周期取消优先，停止该执行的计时和恢复，旧响应不得再派发工具或发布成功结果
- **AND** 重新启动服务不会重放旧尝试
