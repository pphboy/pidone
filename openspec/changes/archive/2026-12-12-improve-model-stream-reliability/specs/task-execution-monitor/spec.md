# Spec Delta

## ADDED Requirements

### Requirement: Model attempt diagnostics are attributable without token reports

任务监视查询和任务导出的监视文件 SHALL 按实际 TaskLead、Worker 执行提供新采集的模型尝试记录。每次尝试可核对身份、用途、开始、首个有效进展、最后有效进展及类别、结束、经过时长、结束原因和可确认的重试关系。HTTP 503 等待与压缩应有可区分的时间边界。缺失信息 MUST 保持未知，失败或未回传用量不丢弃时间记录，诊断不改变 Token 统计及 Task 累计执行时长。

#### Scenario: A failed attempt reports no usable usage
- **WHEN** 一个 Worker 收到部分工具参数后断连，未回传可用 Token，随后在同一执行中成功重试
- **THEN** 监视查询能区分两次尝试与中间的等待，失败尝试保留最后进展类别和断连原因，用量只统计有依据的数值
- **AND** 导出与查询的已结束记录可按相同标识对齐，重复读取不新增记录

#### Scenario: Concurrent workers and compaction
- **WHEN** TaskLead 正在压缩上下文，一个 Worker 在接收模型响应，另一个 Worker 在等待 HTTP 503 恢复
- **THEN** 三类活动按各自执行和实际时段区分，不将压缩内的请求或重叠执行再次累加为任务时长
- **AND** 只有压缩结束且成功的记录计入既有成功压缩次数

### Requirement: Stream timing preserves history and disclosure boundaries

模型耗时诊断 SHALL 仅提供必要的标识、计数、时间和受控分类。MUST NOT 保存到诊断或通过诊断输出提示词、正文、工具参数、推理内容、请求头、凭据或上游原始错误。仅允许读取当前项目目标任务的数据，沿用其历史及彻底删除边界。

#### Scenario: Inspect history after a restart
- **WHEN** 用户重新打开一个有已完成尝试和异常中断尝试的任务
- **THEN** 已结束记录保留，无法确认结束的尝试标明不完整，不将停服时长计入也不声称仍在执行
- **AND** 未采集此信息的旧执行标为无记录，不推算首个进展或失败次数

#### Scenario: Inspect or remove sensitive diagnostics
- **WHEN** 上游错误含请求正文和私有数据，用户读取监视结果并导出任务
- **THEN** 新增诊断仅提供受控分类与数值，其他项目、Main 及连接测试记录均不可见
- **AND** 普通删除保留记录，彻底删除任务后不能再查询或从迟到通知恢复记录
