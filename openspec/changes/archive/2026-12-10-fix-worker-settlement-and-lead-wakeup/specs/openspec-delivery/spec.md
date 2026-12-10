# Spec Delta

## ADDED Requirements

### Requirement: Formal checks and previews expose actionable Worker blockers

TaskLead 使用 `run_check` 或 `start_preview` 时，若分工占用阻止正式操作，工具 SHALL 返回 `WORKERS_ACTIVE`、机器可读的 `blockedBy` 和等待事件的动作。阻塞信息 SHALL 反映当前 Task 和目标版本下正在受理或尚未释放的分工，在已有 ID 时包含 ID 与实际状态。后台 TaskLead SHALL 在工具结果可读后结束当前自动调用，等待阻塞解除或有效复核事实。预览仅缺少本地整合时，工具 SHALL 返回 `INTEGRATION_REQUIRED` 和整合动作。

#### Scenario: A check or preview is requested while the worktree is reserved by Workers

- **WHEN** 受调度的 TaskLead 请求正式检查或预览，当前有排队、启动、执行或撤销收尾中的分工，或有尚在受理的委派
- **THEN** 工具返回 `WORKERS_ACTIVE`、实际阻塞清单和 `action: wait_for_events`。尚未产生分工 ID 的受理过程按其已知阶段表示
- **AND** 这次请求不产生 Git 快照、检查命令、检查记录或预览进程。在相同阻塞下，等待本身不触发新的模型请求或重复工程操作

#### Scenario: Review while a gate is still blocked

- **WHEN** 等待期间产生有效的 Worker 写入复核或分工结算事实
- **THEN** 原 TaskLead 可在既有调度规则下消费事实。再次请求门禁时以当时的分工占用为准，复核不会放宽工作区互斥或正式交付条件

#### Scenario: Integration is the next available action

- **WHEN** 当前工作区可用于正式操作，TaskLead 调用 `start_preview`，该任务尚缺本地整合版本
- **THEN** 工具返回 `INTEGRATION_REQUIRED` 和 `action: integrate`，TaskLead 可在当前交付流程中处理整合前置及整合，随后按实际版本重新请求预览
