# Spec Delta

## MODIFIED Requirements

### Requirement: Integration uses actual repository state

交付 MUST 包含必要的 Spec 同步与归档、提交、本地受控整合和合入后验证证据。系统 SHALL 核对实际 Git 和 OpenSpec 状态，仅在能够保护已有内容时应用当前任务的成果。无关的已暂存、未暂存、未跟踪及被忽略内容 SHALL 保留原样，且 MUST NOT 被纳入交付提交。超时或中断 MUST NOT 被当作操作未发生的证明。TaskLead SHALL 组织整合与复核，项目实现冲突由 Worker 处理，涉及当前规划内容的冲突由 TaskLead 在确认范围内亲自处理。

#### Scenario: Local integration completes

- **WHEN** 任务修改通过验证并完成本地整合
- **THEN** 记录包含实际代码提交、整合版本、工件处理结果和合入后验证结果
- **AND** 正式检查与首次交付在创建检查点时核实并保护任务来源分支，发布前确认已验证的来源提交仍属于该分支
- **AND** Task 同步写入绑定创建时的 Task 分支和已验证来源提交，保护重叠的本地修改与删除。核实该工作区仍签出预期分支且分支已到达整合提交后，记录同步成功

#### Scenario: Integration or post-integration checks are unresolved

- **WHEN** 工作区存在可能被覆盖的用户改动、整合失败或合入后检查未通过
- **THEN** 系统保留真实原因和用户改动，Task 保持未完成
- **AND** TaskLead 组织确认范围内的修复，或向 Main 汇报需要决策的阻塞

#### Scenario: Unrelated local work coexists with delivery

- **WHEN** 目标工作区有与本次交付无关的本地改动，已确认的任务成果可安全应用
- **THEN** AI 说明保留用户改动并验证成果的计划，随后完成整合和验收
- **AND** 本地修改和暂存状态保持原样，交付提交只包含任务成果及必要的交付工件

#### Scenario: Applying the delivery would overwrite local work

- **WHEN** 应用任务成果将覆盖目标工作区中的用户文件，包括未跟踪或已被忽略的文件
- **THEN** 系统保护原文件和暂存状态，返回具体风险，并保留可供续接的任务成果
- **AND** TaskLead 在独立工作区准备确认范围内可兼容的方案。涉及用户未授权的内容时，AI 说明影响并获得对应授权再继续

#### Scenario: A delivery attempt is interrupted during application

- **WHEN** 应用整合版本期间收到停止或命令结果不明
- **THEN** 系统按实际目标版本及工作区状态确认已经发生的操作，保留可确认的结果
- **AND** 未确认的交付保持未完成，续接从实际状态重新核对
- **AND** 若快进写入了文件但目标分支仍在原提交，释放索引锁前恢复原暂存状态并撤回可安全还原的交付文件。期间出现的新编辑保留并报告
- **AND** 更新已有文件时，候选内容转换失败应保留旧文件以及期间发生的用户编辑或删除
- **AND** 用户暂停仍在准备转换或检出的 Task 时，系统中止 Git 及其过滤器子进程，等待退出后清理临时内容并释放索引锁。已有文件无法按有效的工作区编码转换时，应保留原内容并报告阻塞
- **AND** 回退绕过用户配置的 Git 过滤器，使用检出前的工作区字节恢复可安全撤回的文件。保留并报告并发编辑及来源无法确认的文件
- **AND** 确认项目已合入后，若仅 Task 同步工具中断，工具和卡片保留项目已更新的事实，Task 的同步结果待续接核对

## ADDED Requirements

### Requirement: Integration blockers stop automatic delivery retries

正式整合工具 SHALL 记录每次未确认成功的交付尝试，包括预览停止失败、未知工程异常及单次工具中断。系统 SHALL 保留已确认的应用状态和诊断。Task 的暂停、删除和服务关闭遵循各自的生命周期。TaskLead SHALL 说明原因、拟采取的做法及预期结果，并在确认范围内处理。需要用户取舍时，AI SHALL 用产品语言给出选项和推荐，接手用户选定后的工程操作。对状态未变的整合阻塞，系统 MUST 停止重复自动调用及同一整合尝试。既有用户回答、Worker 修复和交付验证规则 SHALL 继续生效。

#### Scenario: A confirmed blocker remains at the end of a lead turn

- **WHEN** 整合工具确认无法安全应用，当前 TaskLead 回合结束，且没有正在处理该问题的分工或待处理的用户回答
- **THEN** 同一阻塞下重复调用返回已有结果，系统保留原因、下一步及交付记录，通知 Main 一次并释放调度槽
- **AND** 普通输出和重复汇报不会启动同一阻塞的下一次尝试

#### Scenario: A product decision is needed to continue delivery

- **WHEN** 两个有效方案会产生不同的产品行为，当前目标无法确定取舍
- **THEN** AI 提出一个说明具体影响、推荐做法及后续操作的产品问题
- **AND** 等待期间没有 TaskLead 自动续跑，有效回答交给同一任务处理一次，由 AI 继续完成适用的工程操作和验证

#### Scenario: A Task waits for a decision from Main before integration

- **WHEN** 受调度的 TaskLead 在调用 `integrate` 前通过 `ask_main` 将阻碍当前工作的决定交给发起 Main
- **THEN** Runtime SHALL 允许已派 Worker 收尾，在回合结束时记录等待事项，只通知 Main 一次，停止自动续跑并让下一项排队任务取得调度槽
- **AND** 用户作出对应决定或明确要求继续后，Main 可续接同一 Task 一次。仅重读状态或汇报相同等待时，任务再次让出调度槽
- **AND** 同一目标和提交上重复已有的成功检查，不能凭新的记录编号或时间开启自动续跑。确实补齐验证后可以再推进一轮，若随后只汇报原等待则再次停下
- **AND** TaskLead 显式标记为仅转告时，当前已授权工作继续按既有规则推进

#### Scenario: Engineering work can resolve the problem within scope

- **WHEN** Worker 能在确认范围内修复问题，或当前代码的验证失败需要修复和复测
- **THEN** TaskLead 继续组织实际工作，并依据已修正的成果重新核对交付条件
- **AND** 缺少测试证据时，当前目标的同一提交补齐成功验证即可重新核对。兼容性修复以通过验证的新版本作为重试依据
- **AND** 实际整合和验证证据齐备后，按既有完成规则交付

#### Scenario: The project contains the candidate and the Task index is locked

- **WHEN** 项目已合入候选提交，外部 Git 操作持有 Task 工作区的索引锁，导致同步失败
- **THEN** TaskLead 说明项目已更新及同步受阻的原因，Runtime 停止自动续跑。无关的测试通过或进度汇报均不解除该阻塞
- **AND** 用户明确继续后，系统核对目标引用与已有候选，锁已解除时只续办该版本的同步和验证，仍受阻时再次记录原因并停止自动推进
- **AND** 明确继续后若只读取状态并汇报等待，全程没有再次整合，也应保留原阻塞原因并结束本轮
