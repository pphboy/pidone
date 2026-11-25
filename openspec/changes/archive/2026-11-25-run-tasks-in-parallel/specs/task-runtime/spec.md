## ADDED Requirements

### Requirement: Tasks execute independently in parallel

每个新 Task 确认创建成功或已有 Task 获准继续后，Runtime MUST 立即调度该 Task 的后台执行。每个 Task SHALL 在自身工作区准备就绪后启动其 TaskLead，无论已有多少其他 Task 正在运行。同一 Task 同一时间 MUST 至多有一轮后台执行。提问、等待 Main、暂停、删除、目标更新、失败和完成 SHALL 各自按所属 Task 处理，其他 Task 可继续执行。

#### Scenario: A third confirmed task starts while two leads are still working

- **WHEN** A、B 的 TaskLead 都在执行，用户确认创建 C
- **THEN** 在 A、B 仍在执行期间，C 的 TaskLead 已在 C 的 Worktree 开始工作
- **AND** 再次调度已在执行的 C 时，原有执行继续，C 仍只有一个后台执行负责人和一轮在途执行

#### Scenario: Answer one task and pause another while a third makes progress

- **WHEN** A、B、C 同时执行，A 的 TaskLead 提问等待，用户暂停 B，并通过 A 的会话回答 A 的问题
- **THEN** C 在 A 等待和 B 停止期间仍能产生新的执行进展
- **AND** A 的回答交给 A 的 TaskLead 恰好一次，B 在其所属活动停止后保持暂停

#### Scenario: Explicit continuation immediately resumes the original task

- **WHEN** 用户明确继续已暂停且满足续接条件的 B，此时 A、C 仍在执行
- **THEN** B 在同一 Scope 和已有 Worktree 恢复后台执行，A、C 可以持续推进
- **AND** 即使续接请求或调度触发重叠，B 同时也只有一轮后台执行
