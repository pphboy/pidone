# Spec Delta

## MODIFIED Requirements

### Requirement: Home task cards use compact equal-column presentation

看板 SHALL 从左到右展示待开始、进行中、待审核、已完成四个等宽列，正式完成、待审优先，其余依首次实际开工归列，沿用 A 的紧凑间距。卡片 SHALL 保留完整可换行的任务标题、右上角复制完整 Task ID 的纯图标按钮、明确状态和阶段。待审以摘要、证据数及送审时间代替动态日志和成员进度区，其他卡片保留独立单行执行日志、最多三个真实 Worker 头像及额外人数、真实检查项数量和有依据的进度；有标签时 SHALL 按用户选定的标签布局 A，在标题下方、执行元信息上方增加独立标签行。标题 SHALL 保持主视觉。四列新旧任务卡片 MUST NOT 展示 Task ID 字段的完整值、缩写或尾码，也不得为其保留占位。状态行 SHALL 紧接标签行，无标签时紧接标题，保留原有耗时展示。日志下面的成员与检查项区域 SHALL 避免重复占行。卡片及其键盘入口 SHALL 继续打开同一任务详情；除上述待审卡摘要替代外，压缩布局 MUST NOT 删除日志、成员身份/模型/Thinking 提示或检查项数据，也不得通过全局缩小文字制造密度。

#### Scenario: Inspect long titles and real execution metadata
- **WHEN** 看板同时存在长标题、暂停/失败任务、多个 Worker 及长公开输出
- **THEN** 标题可换行，状态明确，日志保持单行，成员与检查项仍来自各自真实任务
- **AND** 长输出不会持续增加卡片高度，复制 ID 不误打开详情，卡片点击和键盘激活仍进入对应详情

#### Scenario: Scan empty or constrained columns
- **WHEN** 某一列没有任务，或左侧 Chat 占用空间后任务区不足以同时容纳四列
- **THEN** 空列展示简短真实提示，四列仍保持相同宽度规则，必要时只在看板内部横向滚动
- **AND** 任务工具、Chat 与页面本身不会因列宽或日志长度而横向溢出

#### Scenario: Planning is visible before implementation
- **WHEN** 用户从有效提案创建 Task，仍在准备、读取计划、判断策略或等待实际开工
- **THEN** Card 位于「待开始」，创建后即显示实际的 TODO 数量，阶段反映已就绪计划及真实启动进度
- **AND** 用户可以查看日志并暂停活动任务；首次实施准入被拒或首次初始化失败时仍归「待开始」并显示实际原因

#### Scenario: Starting implementation moves the same card
- **WHEN** Single 的 TaskLead 开始获准的首个实施动作，或 Multi 的首个实施 Worker 完成初始化并真正开始执行所属分工
- **THEN** 同一 Card 进入「进行中」，看板列计数随之更新，刷新及正常重启后能恢复该归列
- **AND** 后续执行者结束或任务暂停、失败时保留已开工事实并显示真实状态

#### Scenario: Revising the goal of a started task
- **WHEN** 已开工的同一 Task 因已确认的新目标暂停旧执行，TaskLead 在同一 change 修订计划
- **THEN** Card 留在「进行中」，显示「正在更新计划」或更具体的故障、停止原因；新目标校验成功后按新计划继续

#### Scenario: Route a submitted candidate
- **WHEN** 人工模式提交、补证、退改、再次送审及获批
- **THEN** 同一任务在待审核期间以静态送审摘要呈现，补证同版更新数量，退改和批准回到进行中，新提交重新待审核；自动路径跳过待审核
- **AND** 搜索、标签、已完成最近五条及展开规则保持，等待不算活跃执行，时长停止增长，点击待审核卡默认打开对应验收页

#### Scenario: Completed checklist awaits verified delivery
- **WHEN** 所有 TODO 已勾选但正式交付仍在验证
- **THEN** Card 留在「进行中」并显示实际进度；正式交付完成后进入「已完成」并关联已验证成果

#### Scenario: Follow a TaskLead implementing alone
- **WHEN** 用户在看板、任务详情及演进图查看正在实施的 Single 任务
- **THEN** 三处沿用同一已开工事实、任务状态和累计运行时长，成员列表保留真实 TaskLead，不出现虚构的 Worker、头像、工作量或并发数
- **AND** 仅存在真实版本关系时才按原规则绘制轨道，用户可在原入口查看执行证据或暂停任务

#### Scenario: Read a semantic ID in a narrow column
- **WHEN** 用户在桌面或窄列查看带长标题、多个标签和语义化 ID 的任务，以及无标签的历史任务
- **THEN** 两张卡都不显示任务标识值或空行，状态分别紧接标签和标题，复制操作、状态和既有执行信息不被挤出或遮挡
- **AND** 需要核对标识时，用户打开详情即可读到完整 Task ID，长值可换行

#### Scenario: Find and copy a task by its ID without displaying it on the card
- **WHEN** 用户在看板搜索框输入仅匹配某任务 ID 的片段，再点击结果卡片右上角的复制图标
- **THEN** 搜索命中正确任务，卡片仍不显示 ID 字段，复制的内容是该任务完整原值，且没有打开详情
- **AND** 用户主动打开该任务详情后，仍能查看和复制同一完整 Task ID
