## ADDED Requirements

### Requirement: Concurrent deliveries integrate sequentially into the same target branch

同一项目内向同一目标分支交付的 Task MUST 依次整合。每个 Task SHALL 在轮到自己时读取最新目标提交，基于该提交准备或核对候选版本，并在写入前重核目标分支、目标提交和已验证的来源提交。等待合入仅影响本次整合请求。各 Task SHALL 针对自己实际合入的版本分别完成后续验证。

#### Scenario: Compatible concurrent deliveries preserve both changes

- **WHEN** 两个 Task 从同一目标提交出发，各自验证了互不冲突的修改，并同时请求合入同一目标分支
- **THEN** 两项整合均可在这次请求中完成，后一项基于前一项合入后的目标提交整合，最终分支包含两项修改
- **AND** 每个 Task 的合入记录、工作区同步和随后产生的验证证据均对应其自己的整合版本

#### Scenario: A stopped task abandons its pending integration

- **WHEN** A 正在整合，B 等待整合同一分支，用户暂停 B
- **THEN** B 的等待可随暂停结束，无需等待 A 完成。即使随后轮到 B，这次已停止的请求也不会写入目标分支
- **AND** A 的整合和其他有效的整合请求可以继续

## MODIFIED Requirements

### Requirement: Each task owns one change and workspace

每个 Task MUST 唯一关联一个 OpenSpec change 和一个独立 Git Worktree，TaskLead 与 Workers 在该工作区内协作。系统 SHALL 按当前项目的实际 OpenSpec schema、工件路径和依赖执行方法，不额外强制所有 Task 生成不适用的工件或走固定交付阶段。

新 Task 的 Worktree MUST 在确认创建时准备，实际路径为 `<目标项目根>/.pidone/worktrees/<TaskID>`，由当前项目绑定决定。系统 MUST 先确认 Worktree 真实可用，再发布该 Task Card 和创建成功消息。Worktree 准备失败时，系统 SHALL 在原确认入口提供具体原因并保留当前目标供修正后重试。继续任务或更新目标时，系统 MUST 复用该 Task 已记录的工作区。

#### Scenario: Queued tasks have their own registered worktrees
- **WHEN** Task A 正在执行，用户确认创建 Task B
- **THEN** B 的卡片出现时，B 在项目的 `.pidone/worktrees/<B 的 TaskID>` 下已有可通过 Git 查询的独立 Worktree，且与 A 的工作区不同
- **AND** A 仍在运行时，B 的 TaskLead 在 B 的工作区开始规划。即使另行指定项目数据目录，B 的工作区仍在所绑定的项目下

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

### Requirement: Integration blockers stop automatic delivery retries

正式整合工具 SHALL 记录每次未确认成功的交付尝试，包括预览停止失败、未知工程异常及单次工具中断。系统 SHALL 保留已确认的应用状态和诊断。Task 的暂停、删除和服务关闭遵循各自的生命周期。TaskLead SHALL 说明原因、拟采取的做法及预期结果，并在确认范围内处理。需要用户取舍时，AI SHALL 用产品语言给出选项和推荐，接手用户选定后的工程操作。对状态未变的整合阻塞，系统 MUST 停止重复自动调用及同一整合尝试。既有用户回答、Worker 修复和交付验证规则 SHALL 继续生效。

#### Scenario: A confirmed blocker remains at the end of a lead turn

- **WHEN** 整合工具确认无法安全应用，当前 TaskLead 回合结束，且没有正在处理该问题的分工或待处理的用户回答
- **THEN** 同一阻塞下重复调用返回已有结果，系统保留原因、下一步及交付记录，通知发起该 Task 的 Main 一次并停止该 Task 的自动续跑。其他 Task 仍可执行和交付
- **AND** 普通输出和重复汇报不会启动同一阻塞的下一次尝试

#### Scenario: A product decision is needed to continue delivery

- **WHEN** 两个有效方案会产生不同的产品行为，当前目标无法确定取舍
- **THEN** AI 提出一个说明具体影响、推荐做法及后续操作的产品问题
- **AND** 等待期间该 TaskLead 停止自动续跑，有效回答交给同一任务处理一次，由 AI 继续完成适用的工程操作和验证

#### Scenario: A Task waits for a decision from Main before integration

- **WHEN** 受调度的 TaskLead 在调用 `integrate` 前通过 `ask_main` 将阻碍当前工作的决定交给发起 Main
- **THEN** Runtime SHALL 允许已派 Worker 收尾，在回合结束时记录等待事项，只通知 Main 一次，停止该 Task 的自动续跑。其他 Task 可以同时推进
- **AND** 用户作出对应决定或明确要求继续后，Main 可续接同一 Task 一次。仅重读状态或汇报相同等待时，该 Task 再次进入等待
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

### Requirement: Verified delivery completes automatically

当当前目标对应的工程验证、整合和运行行为检查全部通过，系统 SHALL 自动将 Task 标为已完成，并由发起该 Task 的 Main 会话汇报应用链接、成果版本和验证证据。用户 MUST NOT 被要求再完成一次人工审批才能获得完成状态。

当 TaskLead 的整次调用已结束、Task 仍在执行中，且没有尚在初始化或执行的团队工作、没有待处理的用户问题及其回答时，系统 SHALL 在自动续跑前核对同一套正式交付条件。条件已满足时，即使 TaskLead 没有显式提交完成动作，系统也 MUST 完成该 Task，不再启动下一轮自动执行。完成判断 MUST 使用当前目标、实际整合版本、非空且已完成的检查项、有效验证和运行成果；空转、空计划、旧版本证据或模型自述均 MUST NOT 单独导致完成。条件尚未满足时，系统 SHALL 保留已有的工作推进和用户回答处理规则。

测试和浏览器两类必需检查 SHALL 分别采用当前目标及实际整合版本的最新结果，只有两者均成功才允许完成。系统 MUST NOT 在选择有效结果前过滤失败记录；较新的失败 MUST 覆盖旧成功，后续复测成功 SHALL 允许继续完成。其他目标或版本的记录 SHALL 不参与本次判断，历史记录 MUST 保留。

Task 完成后 SHALL 保持既有 `completed` 终态、成果引用与历史记录，退出该 Task 的自动执行。其他 Task 继续各自的执行。既有“已完成”卡片和 Main 交付消息 SHALL 反映同一结果，不新增待用户处理的状态或完成确认步骤，也不因本次收尾停止已交付的运行入口。

#### Scenario: Main reports a real completed delivery
- **WHEN** 所有交付条件成立
- **THEN** Task 自动进入已完成，Main 的交付消息包含可直接打开的运行入口、版本和验证结果
- **AND** 待办应用验收样例必须由真实 Agent 与工程工具产出，不以预制模板或模拟事件冒充自动交付

#### Scenario: Finish a verified goal before another automatic invocation
- **WHEN** TaskLead 的整次调用结束，尚未显式完成 Task，但当前目标的正式交付条件全部成立且没有团队工作或用户问题及回答待处理
- **THEN** 系统在下一轮自动调用前将该 Task 标为已完成并保留真实交付结果
- **AND** 不为补一次完成动作而继续调用模型或要求用户介入

#### Scenario: Missing or outdated evidence keeps the goal unfinished
- **WHEN** 当前目标仍有未完成检查项、实际检查项为空，或正式交付所需的版本、成功验证及运行成果不齐或不匹配
- **THEN** 系统不自动完成该 Task，保留原有未完成目标的执行规则
- **AND** 重复回复、没有新动作或一次普通命令成功不能代替正式完成条件

#### Scenario: A newer failed check prevents completion
- **WHEN** 当前目标和整合版本的一类必需检查曾成功，但该类最新检查失败，其他完成条件已满足
- **THEN** 显式完成及自动收尾均不将 Task 标为已完成，保留正常修复和复测路径
- **AND** 旧成功不能掩盖较新的失败，也不生成交付结果

#### Scenario: A successful recheck permits completion
- **WHEN** 上述失败之后，该类检查在当前目标和整合版本复测成功，另一类必需检查的最新结果及其他完成条件也满足
- **THEN** Task 可以正常完成，交付引用当前生效的检查，完整验证历史仍然可查
- **AND** 其他目标或版本的失败不阻止本次完成

#### Scenario: Active team work and user answers retain their ownership
- **WHEN** TaskLead 调用结束时仍有 Worker 初始化或执行，或该 TaskLead 有待处理的用户问题及回答
- **THEN** 自动完成判断不提前结束这些工作，也不越过用户回答处理
- **AND** 用户问题继续按既有规则阻止自动续跑，Worker 的完成不会代替用户回答

#### Scenario: An early answer is consumed before completion
- **WHEN** 用户在提问的 TaskLead 本轮调用结束前已提交有效回答，而当前目标的其他完成条件均已满足
- **THEN** 界面保存已回答状态，执行方在结束当前调用后收到该答案恰好一次
- **AND** 显式完成及自动收尾均不得越过尚未交接的回答；答案处理后才按当前目标判断完成

#### Scenario: A completed task releases its execution slot
- **WHEN** 两个 Task 并行执行，其中一个完成了收尾
- **THEN** 已完成 Task 释放自身的后台执行，另一个 Task 持续推进，用户无需清理或再次确认
- **AND** 已完成 Task 保留真实进度、交付历史与有效运行入口

#### Scenario: Explicit and automatic completion publish one delivery
- **WHEN** 同一目标已通过显式完成动作或自动完成判断进入已完成，完成事实随后再次被查询或处理
- **THEN** 系统保持原完成状态和成果，不重新执行该 Task 或制造第二份交付
- **AND** 发起 Main 的既有完成消息去重规则继续生效
