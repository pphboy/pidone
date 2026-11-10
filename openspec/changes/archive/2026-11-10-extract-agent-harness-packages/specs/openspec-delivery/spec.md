# Spec Delta

## MODIFIED Requirements

### Requirement: Shared writes and verification preserve evidence integrity

默认 TaskLead SHALL 组织 Workers 在同一 Worktree 完成实现、工件编写、测试和修复，协调修改以避免覆盖已有工作；TaskLead SHALL 复核真实成果并调用正式验证和交付控制工具。协作安排 MUST NOT 通过裁剪基础工具实现。验证 MUST 针对当前目标和实际代码执行，报告真实命令、结果及版本；普通失败 SHALL 由 TaskLead 安排 Worker 修复与复测，不因内置额度中断。失败或证据不足 MUST NOT 标为完成。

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

交付 MUST 包含必要的 Spec 同步/归档、提交、本地受控整合和合并后验证证据。系统 SHALL 核对实际 Git/OpenSpec 状态，保护已有变更；超时或中断 MUST NOT 被当作操作未发生的证明。TaskLead SHALL 组织整合与复核，需修改项目或工件的普通冲突由 Worker 在确认范围内处理。

#### Scenario: Local integration completes
- **WHEN** 任务修改通过验证并完成本地整合
- **THEN** 记录中包含实际代码提交、整合版本、工件处理结果和合并后验证结果

#### Scenario: Integration or post-integration checks are unresolved
- **WHEN** 工作区存在未处理变更、整合失败或合并后检查未通过
- **THEN** 系统保留真实原因，不覆盖用户工作、不标为完成，由 TaskLead 委派 Worker 处理范围内问题或向 Main 汇报需决策的阻塞

### Requirement: Delivery includes a running verified application

本次 Web 应用交付 MUST 启动成果、确认入口可访问并验证已确认用户行为。测试通过、产物存在或单次 HTTP 成功 MUST NOT 单独构成完成条件。TaskLead SHALL 组织 Worker 完成实际工作，并核对正式测试、预览及浏览器验证结果；Runtime SHALL 管理受管理的成果进程并如实表示入口可用性。

#### Scenario: The example app is actually usable
- **WHEN** 待办应用进入最终交付检查
- **THEN** 系统已在实际运行的应用中验证新增、完成、删除待办，并记录行为验证结果和运行地址

#### Scenario: Preview cannot run or fails behavior checks
- **WHEN** 成果无法启动、入口不可访问或任一验收行为未通过
- **THEN** Task 保持未完成，TaskLead 安排 Worker 修复或向 Main 说明阻塞，不返回虚假入口
