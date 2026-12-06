# Spec Delta

## MODIFIED Requirements

### Requirement: Each task owns one change and workspace

每个 Task MUST 唯一关联一个 OpenSpec change 和一个独立 Git Worktree，TaskLead 与 Workers 在该工作区内协作。系统 SHALL 按当前项目的实际 OpenSpec schema、工件路径和依赖执行方法，不额外强制所有 Task 生成不适用的工件或走固定交付阶段。

新 Task 的 Worktree MUST 在确认创建时准备，实际路径为 `<目标项目根>/.pidone/worktrees/<TaskID>`，由当前项目绑定决定。系统 MUST 先核实 Worktree 可用、已评审版本的工件与所选材料交接成功，并核实当前 schema 的适用规划工件及至少一条有效 TODO 可读，再发布 Task Card、创建成功消息并调度。准备或交接失败时，系统 SHALL 在原确认入口提供具体原因并保留当前提案；无法继续使用原版本时，由 Main 提交新版评审。继续任务或更新目标时，系统 MUST 复用该 Task 已记录的工作区。

#### Scenario: Queued tasks have their own registered worktrees
- **WHEN** Task A 正在执行，用户从当前有效提案创建 Task B
- **THEN** B 的卡片出现时，B 在项目的 `.pidone/worktrees/<B 的 TaskID>` 下已有可通过 Git 查询的独立 Worktree，且与 A 的工作区不同
- **AND** A 仍在运行时，B 的 TaskLead 在 B 的工作区核对已就绪计划并组织实施。即使另行指定项目数据目录，B 的工作区仍在所绑定的项目下

#### Scenario: A failed confirmation can be retried from the same proposal
- **WHEN** 用户确认创建新 Task，Worktree 无法创建或验证，或所审工件与必要材料无法完成交接
- **THEN** 原确认入口显示实际阻塞，看板与 Main 仅在准备成功后发布新 Task
- **AND** 原评审版本仍有效且问题修正时可在同一入口重试。对同一确认重复提交最多生成一个 Task 及其工作区

#### Scenario: Existing tasks retain their saved worktrees
- **WHEN** 用户继续 Task 或更新其目标，且该 Task 已有记录的工作区
- **THEN** Task 沿用同一工作区，包括仍位于旧位置的有效目录

#### Scenario: A confirmed task obtains real engineering references
- **WHEN** Task 开始工程执行
- **THEN** 其 change 和 Worktree 已真实存在并可查询，所有执行和证据能追溯到该 Task
- **AND** 首次展示的 TODO 与用户审阅的任务追踪文件一致，工作区或 change 建立失败时不生成虚假的执行成功记录

#### Scenario: Conditional artifacts follow the active schema
- **WHEN** 当前 schema 或 change 明确允许跳过某个工件
- **THEN** 系统按实际条件处理，不为满足固定流程而制造无必要的需求或文档

### Requirement: Shared writes and verification preserve evidence integrity

默认 TaskLead SHALL 在同一 Worktree 核对 Main 交接的真实规划工件，按当前目标维护计划，并组织 Workers 在计划就绪后完成实现、测试和修复，协调修改以避免覆盖已有工作。TaskLead SHALL 复核真实成果并调用正式验证和交付控制工具。协作安排 MUST NOT 通过裁剪基础工具实现。验证 MUST 针对当前目标和实际代码执行，报告真实命令、结果及版本；普通失败 SHALL 由 TaskLead 安排 Worker 修复与复测，不因内置额度中断。失败或证据不足 MUST NOT 标为完成。

#### Scenario: Verification fails and work is corrected
- **WHEN** 测试或行为检查发现未满足已确认目标
- **THEN** 系统保留失败结果，TaskLead 安排 Worker 修复和复测并核对新证据，Task 保持未完成

#### Scenario: Worker self-report is insufficient
- **WHEN** Worker 仅声称实现或测试已通过，但缺少对应实际执行结果
- **THEN** 系统不得据此推进到已完成

#### Scenario: Work changes after an earlier successful check
- **WHEN** 已有成功验证记录之后，同一目标下的代码再次发生修改
- **THEN** 交付依据当前目标和实际代码重新核对证据，不将旧版本检查结果当作新代码已通过
