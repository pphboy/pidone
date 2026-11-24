# Tasks

## 1. 由 TaskLead 制定计划

- [x] 1.1 更新 src/harness/main、task-lead、worker 的指令及 docs/harness.md、docs/usage.md。以一项包含多条验收条件的目标核对职责：Main 交接目标和材料，TaskLead 亲自读写适用工件并读回 TODO，Worker 接收实施分工。用现有 Harness 加载测试确认三个包在新建和恢复会话中生效。
- [x] 1.2 在 src/server/engineering.ts 复用 Worktree、实际 schema 与 OpenSpec 工件路径解析，提供委派前的就绪检查，并让 TaskView 可读回刚写入的清单。在 tests/engineering.test.ts 覆盖仅有骨架、预期路径存在于元数据但文件缺失、空白检查项、必需前置缺失、合法跳过以及有效清单。
- [x] 1.3 在正常 Worker 委派入口接入检查。同步调整现有成功路径夹具，由 TaskLead 先准备适用工件。通过 Runtime 测试验证缺项时返回原因且不创建 Worker 会话或调用，补齐后可委派，暂停或目标版本变化能取消旧委派。

## 2. 开工事实与三列看板

- [x] 2.1 在首次真实 worker_assignment 开始时记录 Task 的首次开工事实，同步到 Task 查询、快照与现有实时更新。为旧数据定义兼容归列。用 Store/Runtime 测试验证初始化失败、取消、两个 Worker 接近同时开工、暂停后恢复及数据库重开时的记录与归属。
- [x] 2.2 在 src/web/main.tsx 及现有卡片状态展示中使用同一归列规则和真实阶段。补充现有 Playwright 看板用例：先看到「待开始 / 制定计划中」，计划就绪后同列显示 0/N，首次实际开工才移列，列计数与刷新后一致，规划时仍可查看日志和暂停。
- [x] 2.3 核对「进行中」到「已完成」的边界并更新 docs/usage.md 的任务生命周期说明。用浏览器夹具验证 N/N 等待交付及开工后故障均留在「进行中」，完成事件只移动同一张 Card 一次。

## 3. 目标变更与继续执行

- [x] 3.1 调整目标更新控制调用的工具边界，由 TaskLead 亲自更新同一 change 并提交 complete_plan_update。改写 tests/harness-runtime.test.ts 等依赖工件 Worker 的夹具，验证实际工件发生修改并校验成功后才推进版本，失败保持暂停，旧结果及证据不被冒用。
- [x] 3.2 在既有暂停、并发目标更新、提问和恢复用例覆盖 TaskLead 自行写工件的路径，核对停止后无继续写入、早到答案只消费一次、旧版本无法覆盖新目标。用看板用例确认已开工任务更新计划时仍在「进行中」，带真实的更新阶段或故障原因。

## 4. 联合验收

- [x] 4.1 调整 scripts/verify-harness.ts 与 docs/validation.md 中相应的验收说明。在隔离项目用真实模型跑多项验收条件的 Task，保留 TaskLead 写入适用规格和 TODO 的角色、路径、清单内容，委派前 TaskView 中可见的待办，以及随后 Worker 开工、实现、验证、目标修订和正式交付的有序证据。以实际产物与公开事件核对作者，保留 Main 与 Worker 原有职责检查。
- [x] 4.2 运行 pnpm typecheck、pnpm test、pnpm build、相应的 Playwright 场景和本 change 的 OpenSpec 严格校验。区分受控拒绝路径与真实模型验收结果，记录实际命令、结果及未覆盖条件。

## 5. Verify 回归修复

- [x] 5.1 对齐 OpenSpec 的任务标记、描述与进度，验证混合标记的未完成项阻止归档和整合。
- [x] 5.2 在目标版本提交处绑定通过校验的最终工件，验证校验后的修改保留旧版本并保持暂停。
- [x] 5.3 按实际 schema 区分条件设计工件与必需前置，验证简单变更可省略设计且缺少必需工件仍会被拒绝。

## 6. 委派与清单的边界复核

- [x] 6.1 在创建 Worker 前用 OpenSpec 核验需要交付的 delta，复测「有 TODO、只有规格标题」的拒绝与补齐后的放行。
- [x] 6.2 按实际 schema 的条件设计指令识别同义写法，并复测强制设计和直接 apply 依赖。
- [x] 6.3 按实际 apply.tracks 取完整追踪文件集合，使用两个文件分别包含已完成项和无描述未完成项的夹具，对照 Card、CLI 和整合结果。

## 7. 目标更新与计划读回

- [x] 7.1 按实际 schema 规划输出与 apply.tracks 的路径和内容比较目标变更，用无关备注与非 Markdown 追踪工件分别验证拒绝与成功路径。
- [x] 7.2 Card 与 TaskLead 每次读取 TODO 都发现当前匹配文件，验证首次读取之后新增、删除文件时，委派前两个读取入口与 CLI 一致。

## 8. 目标更新的停止边界

- [x] 8.1 从准备到重新排队均接受停止，分别复核提交前后版本、停止后的写入、等待回答以及正常排队。

## 9. 工作台确认与清单别名

- [x] 9.1 已有 Task 的确认预检接入目标更新取消控制，通过确认与暂停 HTTP 入口核对版本、工件和调度。
- [x] 9.2 在 change 内按实际文件路径去重，验证只加清单符号链接时 TODO 与 CLI 一致且目标版本保持原值。

## 本次验证记录

- `pnpm typecheck`、`pnpm build`、`pnpm test` 通过，31 个 Vitest 文件共 244 项。测试包括提前委派拒绝、TaskLead 补齐真实工件后委派、暂停与目标版本竞争、开工事实持久化和目标更新控制。
- `env -u NO_COLOR PIDONE_E2E_PORT=4478 pnpm exec playwright test tests/browser/workbench.spec.ts` 通过，26 项。两个尺寸的日志用例曾因 NO_COLOR 与 Playwright 子进程的 FORCE_COLOR 同时设置，捕获到额外的 Node 警告；去掉冲突变量后整份套件通过。受控页面验证了待开始列的日志与暂停操作、0/N、首次开工移列、重载、改目标、N/N 等待交付及完成移列。
- `openspec validate require-tasklead-plan-before-delegation --strict` 和 `git diff --check` 通过。
- 原 ccProfile 验收在 Main 阶段遇到订阅授权 403。随后按用户选择，在隔离项目使用 PiDone 中的 ChatGPT 连接重跑，Main、TaskLead、Worker 均使用 `gpt-6.2-sol`。
- 真实任务 `T-394516b8b256` 首次委派时 TaskView 为 0/2，委派事件 #102 之后首次实施开工事件 #109。TaskLead 亲自编写初始规格与 TODO 并修订第 2 版目标。合并版本 `a06ea4a90bf3` 的测试和浏览器检查通过，发起 Main 会话发布交付成果，恢复会话探针通过。报告与截图位于本机 `.pidone/harness-acceptance/2026-11-24T04-36-58-696Z/`。

### Verify 修复复验

- 使用本机 OpenSpec CLI 对照 Card 的标记、跨行描述与进度；混合清单中仍有待办时，整合返回 TODOS_UNFINISHED，活动 change 保留。
- 隔离目标更新中，TaskLead 调用 complete_plan_update 成功后再次改坏 spec。最终严格校验拒绝推进，旧目标版本保留并保持暂停。
- 简单计划省略 schema 明示按条件创建的设计工件后可以委派；删除必需的 proposal 或改用强制设计的 schema 时，委派报告具体缺项。
- 本轮通过 pnpm typecheck、pnpm build、31 个 Vitest 文件的 247 项测试、2 项工作台 Playwright 回归、OpenSpec 严格校验和 git diff --check。上述负例由受控测试验证，上一轮真实模型交付证据保留在上节。

### 委派与多文件追踪复验

- 有有效 TODO 而必需 delta 仅有标题时，实际 OpenSpec 严格校验拒绝委派；补上有效需求和场景后同一任务通过。
- 派生 schema 采用同义的条件创建指令时可省略 design，原有强制设计与必需 proposal 的拒绝用例通过。条件是否适用于当前目标由 TaskLead 判断，服务端对无法识别的设计指令保留必需前置检查。
- 改名的 checklist 工件追踪 plans/*.md。两个文件分别含有一条已完成的具名 TODO 和一条未完成的无描述复选框，Card 使用的真实 TODO 为 1/2，与 OpenSpec 一致，整合拒绝未完成计划。
- 本轮 pnpm typecheck、pnpm build、31 个文件的 249 项 Vitest、两项受影响的工作台 Playwright 回归、OpenSpec 严格校验及 git diff --check 均通过。三种边界使用隔离夹具复核。

### 目标修订和清单读取复验

- 受控 TaskLead 只写入 meeting-notes.md 时，目标更新返回 PLAN_UNCHANGED，任务保持暂停且版本仍为 1。只新增符合 apply.tracks 的 plans/b.txt 时，严格校验通过，版本升至 2 并排队一次。同内容的追踪文件改名也能被识别。
- 首次读取清单后，在委派前新增及删除 plans/b.txt，卡片与 TaskLead 的 read_scope 均在下一次读取返回相同的新路径与检查项。新增文件时进度由 1/1 变为 1/2，与本机 OpenSpec CLI 一致。
- 最终代码通过 pnpm typecheck、pnpm build、OPENSPEC_TELEMETRY=0 pnpm test（31 个文件共 250 项）、两项工作台 Playwright 回归、OpenSpec 严格校验及 git diff --check。使用受控 Agent 和真实 CLI 核对文件行为。

### 目标更新暂停复验

- 在真实 OpenSpec 隔离项目中阻塞模型解析，等待任务暂停返回后才放行模型。目标更新返回 AbortError，任务保持 paused、版本为 1，工件写入和重新排队均为 0 次。
- 受控回归覆盖工件准备、模型解析、写入、等待回答、校验及版本提交后的收尾。版本提交前停止保留旧目标和已有文件，提交后停止保留新目标且待用户恢复。任务暂停、Task 会话停止和服务关闭均能取消停止时已排队的目标更新；既有正例仍验证正常修订只排队一次。
- pnpm typecheck、OPENSPEC_TELEMETRY=0 pnpm test（31 个文件、258 项）、pnpm build、整份工作台 Playwright（26 项）、OpenSpec 严格校验及 git diff --check 通过。本轮复现使用受控模型解析与 TaskLead，真实模型记录见上节。

### 确认入口与符号链接复验

- 从工作台确认和暂停 HTTP 路由复现模型预检竞态。暂停使尚在预检的确认返回 409，保留提案与原工件，版本仍为 1，调度次数为 0。用户重新确认后才写入新计划、升至版本 2 并排队一次。
- 在当前 change 内只增加指向原清单的符号链接，目标更新返回 PLAN_UNCHANGED。卡片、TaskLead 与 OpenSpec CLI 均读取一条已完成项，版本保持为 1。
- 本轮 pnpm typecheck、pnpm build、259 项 Vitest、26 项工作台 Playwright、OpenSpec 严格校验及 git diff --check 通过。最终路径处理调整后再次通过全量 Vitest 及两项相关工作台浏览器回归。
