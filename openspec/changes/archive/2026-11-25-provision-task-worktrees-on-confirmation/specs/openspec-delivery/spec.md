# Spec Delta

## ADDED Requirements

### Requirement: Project Git operations recover a verified working directory

创建任务工作区及本地整合遇到 Git 工作目录异常时，系统 MUST 先核对当前绑定项目与 Git 元数据的归属。若工作目录配置已失效且能验证原绑定目录，系统 SHALL 在本次应用管理的 Git 操作中校正工作目录并继续。若无法核实归属或需要用户决定，系统 SHALL 在发起 Main 会话说明阻塞原因和待确认或修正的事项。路径恢复 MUST 保留 Git 配置、已有文件、已记录的工作区及交付证据。

#### Scenario: A stale Git path can be recovered within the bound project
- **WHEN** Git 的工作目录配置指向不存在的路径，原绑定项目和对应 Git 元数据仍可验证
- **THEN** PiDone 在原绑定项目准备工作区，并能通过同样的路径核验对该项目执行受控整合，无需用户介入或修改 Git 配置
- **AND** 整合仍须通过既有的分支、未提交改动和交付证据校验

#### Scenario: An ambiguous project path needs the user's decision
- **WHEN** 绑定项目目录不可用，或系统无法验证目录与 Git 元数据的归属
- **THEN** PiDone 停止有风险的 Git 写入，在发起 Main 会话说明实际阻塞，并请用户确认或修正项目路径
- **AND** 如尚在首次创建阶段，原目标仍可重试。如 Task 已存在，其身份、工作区和交付历史保留

## MODIFIED Requirements

### Requirement: Each task owns one change and workspace

每个 Task MUST 唯一关联一个 OpenSpec change 和一个独立 Git Worktree，TaskLead 与 Workers 在该工作区内协作。系统 SHALL 按当前项目的实际 OpenSpec schema、工件路径和依赖执行方法，不额外强制所有 Task 生成不适用的工件或走固定交付阶段。

新 Task 的 Worktree MUST 在确认创建时准备，实际路径为 `<目标项目根>/.pidone/worktrees/<TaskID>`，由当前项目绑定决定。系统 MUST 先确认 Worktree 真实可用，再发布该 Task Card 和创建成功消息。Worktree 准备失败时，系统 SHALL 在原确认入口提供具体原因并保留当前目标供修正后重试。继续任务或更新目标时，系统 MUST 复用该 Task 已记录的工作区。

#### Scenario: Queued tasks have their own registered worktrees
- **WHEN** Task A 正在执行，用户确认创建 Task B
- **THEN** B 的卡片出现时，B 在项目的 `.pidone/worktrees/<B 的 TaskID>` 下已有可通过 Git 查询的独立 Worktree，且与 A 的工作区不同
- **AND** B 按现有队列等待 TaskLead 启动。即使另行指定项目数据目录，B 的工作区仍在所绑定的项目下

#### Scenario: A failed confirmation can be retried from the same proposal
- **WHEN** 用户确认创建新 Task，Worktree 无法创建或验证
- **THEN** 原确认入口仍可操作并显示实际阻塞。看板与 Main 仅在准备成功后发布新 Task
- **AND** 问题修正后可用同一目标重试。对同一确认的重复提交最多生成一个 Task 及其工作区

#### Scenario: Existing tasks retain their saved worktrees
- **WHEN** 用户继续 Task 或更新其目标，且该 Task 已有记录的工作区
- **THEN** Task 沿用同一工作区，包括仍位于旧位置的有效目录

#### Scenario: A confirmed task obtains real engineering references
- **WHEN** Task 开始工程执行
- **THEN** 其 change 和 Worktree 已真实存在并可查询，所有执行和证据能追溯到该 Task
- **AND** 工作区或 change 建立失败时，不生成虚假的执行成功记录

#### Scenario: Conditional artifacts follow the active schema
- **WHEN** 当前 schema 或 change 明确允许跳过某个工件
- **THEN** 系统按实际条件处理，不为满足固定流程而制造无必要的需求或文档
