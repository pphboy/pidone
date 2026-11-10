# openspec-delivery Specification

## Purpose

将每个 Task 的需求、设计、实现计划、代码变更和运行成果连成可核对的交付路径。通过真实工件、测试、受控整合和应用运行验证，保证系统报告完成时，用户能够打开符合已确认目标的成果，而非只得到模型的完成自述。

## Requirements

### Requirement: Each task owns one change and workspace

每个 Task MUST 唯一关联一个 OpenSpec change 和一个独立 Git Worktree，TaskLead 与 Workers 在该工作区内协作。系统 SHALL 按当前项目的实际 OpenSpec schema、工件路径和依赖执行方法，不额外强制所有 Task 生成不适用的工件或走固定交付阶段。

#### Scenario: A confirmed task obtains real engineering references
- **WHEN** Task 开始工程执行
- **THEN** 其 change 和 Worktree 已真实存在并可查询，所有执行和证据能追溯到该 Task
- **AND** 工作区或 change 建立失败时，不生成虚假的执行成功记录

#### Scenario: Conditional artifacts follow the active schema
- **WHEN** 当前 schema 或 change 明确允许跳过某个工件
- **THEN** 系统按实际条件处理，不为满足固定流程而制造无必要的需求或文档

### Requirement: OpenSpec tracking is the Todo authority

Task Todos 的完成状态 MUST 来自 OpenSpec 实际追踪的检查项；当前默认 schema 使用 tasks.md。系统 SHALL 以当前分工补充执行中状态，不再维护另一份可独立勾选的权威清单。归档后 SHALL 继续能追溯这些检查项和交付依据。

#### Scenario: Plans update the displayed Todos
- **WHEN** 已授权的任务计划修改或检查项完成状态发生变化
- **THEN** Task 查询和 Web UI 展示实际工件中的内容与进度

#### Scenario: Archived tasks remain inspectable
- **WHEN** change 已归档并移动到实际归档位置
- **THEN** 已完成 Task 仍能通过正确工件引用展示其检查项和验收依据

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

### Requirement: Verified delivery completes automatically

当当前目标对应的工程验证、整合和运行行为检查全部通过，系统 SHALL 自动将 Task 标为已完成，并由发起该 Task 的 Main 会话汇报应用链接、成果版本和验证证据。用户 MUST NOT 被要求再完成一次人工审批才能获得完成状态。

#### Scenario: Main reports a real completed delivery
- **WHEN** 所有交付条件成立
- **THEN** Task 自动进入已完成，Main 的交付消息包含可直接打开的运行入口、版本和验证结果
- **AND** 待办应用验收样例必须由真实 Agent 与工程工具产出，不以预制模板或模拟事件冒充自动交付
