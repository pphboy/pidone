# Spec Delta

## MODIFIED Requirements

### Requirement: Shared writes and verification preserve evidence integrity

TaskLead SHALL 根据实际工作组织同一 Worktree 内的修改，协调直接执行和 Workers 分工，避免覆盖已有工作；协作安排 MUST NOT 通过裁剪 Agent 的基础工具实现。验证 MUST 针对当前目标和实际代码执行，报告真实命令、结果及关联版本；普通失败 SHALL 由 Agent 继续安排修复和复测，不因应用内置的执行额度自动中断。失败或证据不足时 MUST NOT 标为完成，拥有完整执行能力不改变交付证据的真实性要求。

#### Scenario: Verification fails and work is corrected
- **WHEN** 测试或行为检查发现未满足已确认目标
- **THEN** 系统保留失败结果，TaskLead 直接处理或安排 Worker 修复和复测，Task 保持未完成

#### Scenario: Worker self-report is insufficient
- **WHEN** Worker 仅声称实现或测试已通过，但缺少对应实际执行结果
- **THEN** 系统不得据此推进到已完成

#### Scenario: Work changes after an earlier successful check
- **WHEN** 已有成功验证记录之后，同一目标下的代码再次发生修改
- **THEN** 交付依据当前目标和实际代码重新核对证据，不将旧版本检查结果当作新代码已通过
