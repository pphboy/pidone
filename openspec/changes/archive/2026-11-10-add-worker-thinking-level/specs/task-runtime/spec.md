# Spec Delta

## ADDED Requirements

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
