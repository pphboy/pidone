# Spec Delta

## MODIFIED Requirements

### Requirement: Shared writes and verification preserve evidence integrity

默认 TaskLead SHALL 在同一 Worktree 亲自整理和修订规划工件，并组织 Workers 在计划就绪后完成实现、测试和修复，协调修改以避免覆盖已有工作；TaskLead SHALL 复核真实成果并调用正式验证和交付控制工具。协作安排 MUST NOT 通过裁剪基础工具实现。验证 MUST 针对当前目标和实际代码执行，报告真实命令、结果及版本；普通失败 SHALL 由 TaskLead 安排 Worker 修复与复测，不因内置额度中断。失败或证据不足 MUST NOT 标为完成。

#### Scenario: Verification fails and work is corrected
- **WHEN** 测试或行为检查发现未满足已确认目标
- **THEN** 系统保留失败结果，TaskLead 安排 Worker 修复和复测并核对新证据，Task 保持未完成

#### Scenario: Worker self-report is insufficient
- **WHEN** Worker 仅声称实现或测试已通过，但缺少对应实际执行结果
- **THEN** 系统不得据此推进到已完成

#### Scenario: Work changes after an earlier successful check
- **WHEN** 已有成功验证记录之后，同一目标下的代码再次发生修改
- **THEN** 交付依据当前目标和实际代码重新核对证据，不将旧版本检查结果当作新代码已通过

### Requirement: Integration uses actual repository state

交付 MUST 包含必要的 Spec 同步/归档、提交、本地受控整合和合并后验证证据。系统 SHALL 核对实际 Git/OpenSpec 状态，保护已有变更；超时或中断 MUST NOT 被当作操作未发生的证明。TaskLead SHALL 组织整合与复核，项目实现冲突由 Worker 处理，涉及当前规划内容的冲突由 TaskLead 在确认范围内亲自处理。

#### Scenario: Local integration completes
- **WHEN** 任务修改通过验证并完成本地整合
- **THEN** 记录中包含实际代码提交、整合版本、工件处理结果和合并后验证结果

#### Scenario: Integration or post-integration checks are unresolved
- **WHEN** 工作区存在未处理变更、整合失败或合并后检查未通过
- **THEN** 系统保留真实原因，不覆盖用户工作、不标为完成，由 TaskLead 依上述归属组织范围内的修复，或向 Main 汇报需决策的阻塞
