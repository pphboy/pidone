# Spec Delta

## MODIFIED Requirements

### Requirement: Home task cards use compact equal-column presentation

看板 SHALL 保留待开始、进行中、已完成三个等宽列，按正式交付完成与首次实施开工事实归列，采用 A 的紧凑列与卡片间距。卡片 SHALL 保留完整可换行的任务标题、可复制 ID、明确状态、阶段、独立单行执行日志、最多三个真实 Worker 头像及额外人数、真实检查项数量和有依据的进度；有标签时 SHALL 按用户选定的标签布局 A，在标题下方、执行元信息上方增加独立标签行。ID、状态及阶段 SHALL 合并为紧凑元信息，日志下面的成员与检查项区域 SHALL 避免重复占行。空列 SHALL 用简短真实提示说明后续内容，不通过大块强制留白占据首屏；窄任务区域可在看板内部横向滚动，MUST NOT 让长内容撑宽整个页面。卡片及其键盘入口 SHALL 继续打开同一任务详情；压缩布局 MUST NOT 删除日志、成员身份/模型/Thinking 提示或检查项数据，也不得通过全局缩小文字制造密度。

#### Scenario: Inspect long titles and real execution metadata
- **WHEN** 看板同时存在长标题、暂停/失败任务、多个 Worker 及长公开输出
- **THEN** 标题可换行，状态明确，日志保持单行，成员与检查项仍来自各自真实任务
- **AND** 长输出不会持续增加卡片高度，复制 ID 不误打开详情，卡片点击和键盘激活仍进入对应详情

#### Scenario: Scan empty or constrained columns
- **WHEN** 某一列没有任务，或左侧 Chat 占用空间后任务区不足以同时容纳三列
- **THEN** 空列展示简短真实提示，三列仍保持相同宽度规则，必要时只在看板内部横向滚动
- **AND** 任务工具、Chat 与页面本身不会因列宽或日志长度而横向溢出

#### Scenario: Planning is visible before implementation
- **WHEN** Main 已确认新 Task，TaskLead 正在规划或已经写好清单，首个实施 Worker 尚未实际开工
- **THEN** Card 位于「待开始」，规划期间显示「制定计划中」或等义的真实阶段，待办清单形成后可见真实的 0/N
- **AND** 用户可以查看日志并暂停活动任务；委派被拒或首次初始化失败时仍归「待开始」并显示实际原因

#### Scenario: Starting implementation moves the same card
- **WHEN** 首个实施 Worker 完成初始化并真正开始执行所属分工
- **THEN** 同一 Card 进入「进行中」，看板列计数随之更新，刷新及正常重启后能恢复该归列
- **AND** 后续 Worker 结束或任务暂停、失败时保留已开工事实并显示真实状态

#### Scenario: Revising the goal of a started task
- **WHEN** 已开工的同一 Task 因已确认的新目标暂停旧执行，TaskLead 在同一 change 修订计划
- **THEN** Card 留在「进行中」，显示「正在更新计划」或更具体的故障、停止原因；新目标校验成功后按新计划继续

#### Scenario: Completed checklist awaits verified delivery
- **WHEN** 所有 TODO 已勾选但正式交付仍在验证
- **THEN** Card 留在「进行中」并显示实际进度；正式交付完成后进入「已完成」并关联已验证成果
