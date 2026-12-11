# openspec-delivery Specification

## Purpose

将每个 Task 的需求、设计、实现计划、代码变更和运行成果连成可核对的交付路径。通过真实工件、测试、受控整合和应用运行验证，保证系统报告完成时，用户能够打开符合已确认目标的成果，而非只得到模型的完成自述。

## Requirements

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

### Requirement: PiDone provides the OpenSpec CLI used by its workflow

PiDone SHALL 提供锁定版本的 OpenSpec CLI，供源码启动、构建后启动和原生发行包使用。服务端发起的 OpenSpec 工程操作及 Agent 在 PiDone 命令环境中调用的 `openspec` SHALL 使用同一发行版本，依据工作目录解析项目的 OpenSpec 配置、schema 和工件。需要 CLI 时，随包入口缺失或不可用 MUST 明确报告。

#### Scenario: Use the released application without a global OpenSpec install
- **WHEN** 用户在没有全局 `openspec` 的受支持系统上，启动解包后的 PiDone 并打开已配置 OpenSpec 的 Git 项目
- **THEN** 默认 Main 可读取项目 OpenSpec 上下文，在范围确认后写完和校验提案，服务端可将已审 change 交接给新 Task
- **AND** Agent 与服务端使用同一随包 CLI

#### Scenario: Prefer the shipped OpenSpec version in the PiDone workflow
- **WHEN** 宿主机的 `PATH` 中另有不同版本的 `openspec`
- **THEN** PiDone 的工程命令和 Agent 的 `openspec` 调用仍采用随包版本

#### Scenario: Report an unavailable bundled CLI
- **WHEN** 一项 OpenSpec 操作所需的随包 CLI 遗失或无法执行
- **THEN** PiDone 报告随包 CLI 的具体故障，尚未校验完成的提案或 Task 不会被发布为成功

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

### Requirement: OpenSpec tracking is the Todo authority

Task Todos 的完成状态 MUST 来自 OpenSpec 实际追踪的检查项；当前默认 schema 使用 tasks.md。系统 SHALL 以当前分工补充执行中状态，不再维护另一份可独立勾选的权威清单。归档后 SHALL 继续能追溯这些检查项和交付依据。

#### Scenario: Plans update the displayed Todos
- **WHEN** 已授权的任务计划修改或检查项完成状态发生变化
- **THEN** Task 查询和 Web UI 展示实际工件中的内容与进度

#### Scenario: Archived tasks remain inspectable
- **WHEN** change 已归档并移动到实际归档位置
- **THEN** 已完成 Task 仍能通过正确工件引用展示其检查项和验收依据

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

### Requirement: Delivery merge commits describe the verified task changes

PiDone 正式交付在目标分支新建的双父合并提交 MUST 使用 `type(scope): subject` 或省略 scope 的 Conventional Commits 消息。Subject MUST 非空、最多 50 字符且末尾无句号。消息 SHALL 支持用空行分隔的可选正文和 footer，以及通过 `!` 或 `BREAKING CHANGE:` 标明破坏性变更。默认 TaskLead SHALL 根据当前目标的实际已验证改动选择 type，使用动词原形开头的祈使句概括成果，并在调用 `integrate` 时传入完整的 `message`。

#### Scenario: Inspect the merge commit after local integration

- **WHEN** 已验证的 Task 使用含有效标题及可选正文或 footer 的消息完成正式整合，且 Git hooks 未改写消息
- **THEN** 目标分支上的新提交有两个父提交，实际消息包含该标题及传入的正文和 footer

#### Scenario: Correct malformed input before integration

- **WHEN** TaskLead 调用 `integrate` 时缺少消息，或消息不满足可校验的格式
- **THEN** 工具在停止预览或执行整合写入前返回可修正的输入错误
- **AND** TaskLead 提交修正后的消息即可按既有验证和整合条件继续

#### Scenario: A repository hook leaves an invalid merge message

- **WHEN** Git 在临时工作区创建合并提交后，实际消息不满足可校验的格式
- **THEN** 工具报告具体格式错误，目标分支保持在原提交

#### Scenario: Resume the synchronization of a published merge

- **WHEN** 合并提交已应用到目标分支，Task 工作区同步中断，随后使用有效工具参数续接
- **THEN** 系统核对并复用同一合并提交及其消息，完成剩余同步和验证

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

### Requirement: Formal checks and previews expose actionable Worker blockers

TaskLead 使用 `run_check` 或 `start_preview` 时，若分工占用阻止正式操作，工具 SHALL 返回 `WORKERS_ACTIVE`、机器可读的 `blockedBy` 和等待事件的动作。阻塞信息 SHALL 反映当前 Task 和目标版本下正在受理或尚未释放的分工，在已有 ID 时包含 ID 与实际状态。后台 TaskLead SHALL 在工具结果可读后结束当前自动调用，等待阻塞解除或有效复核事实。预览仅缺少本地整合时，工具 SHALL 返回 `INTEGRATION_REQUIRED` 和整合动作。

#### Scenario: A check or preview is requested while the worktree is reserved by Workers

- **WHEN** 受调度的 TaskLead 请求正式检查或预览，当前有排队、启动、执行或撤销收尾中的分工，或有尚在受理的委派
- **THEN** 工具返回 `WORKERS_ACTIVE`、实际阻塞清单和 `action: wait_for_events`。尚未产生分工 ID 的受理过程按其已知阶段表示
- **AND** 这次请求不产生 Git 快照、检查命令、检查记录或预览进程。在相同阻塞下，等待本身不触发新的模型请求或重复工程操作

#### Scenario: Review while a gate is still blocked

- **WHEN** 等待期间产生有效的 Worker 写入复核或分工结算事实
- **THEN** 原 TaskLead 可在既有调度规则下消费事实。再次请求门禁时以当时的分工占用为准，复核不会放宽工作区互斥或正式交付条件

#### Scenario: Integration is the next available action

- **WHEN** 当前工作区可用于正式操作，TaskLead 调用 `start_preview`，该任务尚缺本地整合版本
- **THEN** 工具返回 `INTEGRATION_REQUIRED` 和 `action: integrate`，TaskLead 可在当前交付流程中处理整合前置及整合，随后按实际版本重新请求预览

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
