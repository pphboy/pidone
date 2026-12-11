# Spec Delta

## MODIFIED Requirements

### Requirement: Each task owns one change and workspace

每个 Task MUST 唯一关联一个 OpenSpec change 和一个独立 Git Worktree，TaskLead 与 Workers 在该工作区内协作。系统 SHALL 按当前项目的实际 OpenSpec schema、工件路径和依赖执行方法，不额外强制所有 Task 生成不适用的工件或走固定交付阶段。

新 Task 的 Worktree MUST 在确认创建时准备，实际路径为 `<目标项目根>/.pidone/worktrees/<TaskID>`，由所属项目登记的实际仓库根目录决定。系统 MUST 先核实 Worktree 可用、已评审版本的工件与所选材料交接成功，并核实当前 schema 的适用规划工件及至少一条有效 TODO 可读，再发布 Task Card、创建成功消息并调度。准备或交接失败时，系统 SHALL 在原确认入口提供具体原因并保留当前提案；无法继续使用原版本时，由 Main 提交新版评审。继续任务或更新目标时，系统 MUST 复用该 Task 已记录的工作区。

#### Scenario: Queued tasks have their own registered worktrees
- **WHEN** Task A 正在执行，用户从当前有效提案创建 Task B
- **THEN** B 的卡片出现时，B 在项目的 `.pidone/worktrees/<B 的 TaskID>` 下已有可通过 Git 查询的独立 Worktree，且与 A 的工作区不同
- **AND** A 仍在运行时，B 的 TaskLead 在 B 的工作区核对已就绪计划并组织实施。项目运行数据位于 PiDone 受管的数据目录，B 的工作区仍在其登记的 Git 仓库下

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

#### Scenario: Tasks in different registered projects use their own repositories
- **WHEN** 项目 A、B 在同一 PiDone 服务分别确认 Task
- **THEN** 各 Task 在所属仓库下准备可验证的独立 Worktree 和 OpenSpec change；确认与整合均不作用于另一项目的仓库，已记录的 Worktree 路径继续保留
