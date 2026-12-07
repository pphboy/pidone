# Design

## Context

`src/server/agents.ts` 将自定义工具标为 `executionMode: "sequential"`。TaskLead 的 `delegate_worker` 只接收一个分工，`Runtime.delegate` 把 `runWorker` 的 Promise 加入 `scope.workerJobs` 并原样返回。工具从计划准入一直等到 Worker 返回和清理，因此在正常 SDK 路径上，下一次委派还没机会提交。现有受控测试可以直接并发调用两次工具，证明了底层可以容纳多个 Actor，尚未覆盖正常委派入口的调度行为。

`runWorker` 已有计划门禁、角色资源租约、模型解析、独立会话、共享 Worktree、结果和中止清理。`read_scope` 及 `worker_assignment` 提供共享资料。OpenSpec TODO 只记录 ID、文字和完成情况；正式交付读取真实 TODO、验证记录和整合版本。

## Goals / Non-Goals

一次工具调用提交 TaskLead 判断好的工作关系。并发只发生在这个工具管理的 Worker 执行中，其他交付工具保持原来的调用顺序。调度所需字段属于委派参数；无需修改 OpenSpec、PDD、SDD 或原型格式。共享工作区采用协作所有权，保留现有原生工具和界面。

## Decisions

### 1. 在原工具上增加分组输入

保留单项 `{ name, assignment, thinkingLevel }` 和原来的 `{ workerId, result }` 返回。新增互斥的 `{ workItems: [...] }` 形式，每项重用 `name`、`assignment`（实施目标）和 `thinkingLevel`，增加 `id`、`dependencies`、`acceptanceCriteria`、`ownedPaths`、`expectedArtifacts`。返回逐项 ID、状态、可用的执行 ID、结果或具体原因。每个 Worker 只接收自己的分工及共享 scope。作为前置项的产物用明确路径或结果引用传递，避免依赖近期共享结果列表的固定窗口。

现有 TaskLead Harness 负责先读计划、辨认前置产物、界定写入范围、合并提交。不会因只提供了部分参考材料而多设准入条件。SDK 工具保持顺序执行；仅放开多次工具调用的并行属性无法表达依赖，且无法保证下一轮分工及时提交。

### 2. 在同一 Task Scope 内认领、占位和补位

组内依赖使用同次提交的 ID，已在更早委派中取得的成果作为现成输入引用。整组先检查字段、ID、依赖存在性和环，错误定位到项；无效提交不消费 ID。保留当前计划与目标版本门禁。为当前 Task 维护待执行项、活跃项及其写入范围，所有调用共用 3 个槽位。旧单项调用走相同准入和槽位逻辑，保留原有返回和异常语义。

调度时扫描待执行项，跳过前置未完成或路径临时冲突的项。先同步认领 ID、槽位和路径，再异步初始化 Worker，防止两个回调重复派发。每项复用原有 `runWorker`。结构化分工的最终回复使用 `{ status, summary }` JSON 对象，Runtime 读取完整回复并验证 `completed`、`failed` 或 `blocked` 状态及非空摘要。只有执行和结果收集成功且回报 `completed` 才可解锁。无效回复按失败记录原因。旧单项调用沿用原有文本结果。

在清理后释放槽位和路径，并立即重扫所有等待项。组调用直到本组全部结算才返回；整组等待只影响 TaskLead 何时收到汇总，不影响组内补位。没有运行项和可开工项时，给剩余项返回具体阻塞原因并结束。无需批次栅栏或新的调度依赖。

### 3. 按实际写入范围互斥

`ownedPaths` 使用 Worktree 内的相对文件或目录。按路径分段比较同一项或祖先关系，`src/a` 与 `src/ab` 可以并行。规范化等价写法并考虑平台大小写、已存在父目录及符号链接的解析。越出 Worktree 的声明拒绝；空范围、通配模式或无法确定别名等冲突的范围按整棵树独占。包含共同配置或测试命令会生成的共享文件时，也要列入范围。TaskLead 优先为共享文件指定单一修改者，Worker 需要扩大范围时先交回 TaskLead。

候选并行分工取得声明范围后、开工前，有限检查所声明的已有目录，并在符号链接处停止遍历。发现符号链接、多硬链接文件、不可核对的条目或超出检查预算时，释放原槽位并按现有独占规则重新排队。可确认的普通目录仍按路径互斥规则调度。

### 4. 复用执行记录、事件和停止边界

Worker 真正开始运行时，沿用现有 execution 的 running、completed、failed、paused 状态以及活跃人数统计。等待项与正在初始化的项占用的资源有别，在 Worker 真正开工前不虚报活跃人数。用现有 SQLite Task 事件关联目标版本、WorkItem ID、认领及终态、执行 ID 和可公开的结果引用或错误；初始化失败、未启动的失败下游也能查到原因。失败传播给其全部下游，独立分支持续补位。验收失败后的修复由 TaskLead 创建新的修复分工。

组内及同时提交的重复 ID 在 Scope 中拦截；对同目标版本的已认领 ID，认领记录落盘后才启动 Worker。续接时读取对应版本的持久记录，不能仅靠有条数上限的公开日志、截断的 assignment 或内存集合去重。进程中断沿用现有暂停语义，已认领但结果不明的项交 TaskLead 核对现场，不自动重放。旧式单项调用缺少稳定 ID，维持原先“每次显式调用是一次分工”的语义。

TaskLead 通过现有 `read_scope` 按 Task 和目标版本读取每个 WorkItem 的最新事件状态、可用执行 ID 及原因。只有认领时保留 `claimed`，由 TaskLead 核对现场后决定后续分工。

用现有 `workerJobs` 跟踪整组收尾，覆盖等待、初始化和执行期间。复用 Scope 和工具的 AbortSignal，每次补位和初始化返回时校验停止状态与目标版本。停止后取消等待项，等待在途清理，未开始的项不创建虚假 Worker。整组返回逐项结果后，由 TaskLead 继续 `run_check`、`integrate`、整合后验证及 `finish_task`。沿用原有的进展判定时应检查逐项结果，不能因为工具成功返回汇总就把全组失败记作进展。

## Risks / Trade-offs

- **声明遗漏或 shell 越界写入** → 路径互斥保护已声明的写入，角色约束要求 Worker 遇到额外写入先交回。保留完整 shell 和共享 Worktree 时无法提供操作系统级写入隔离。
- **测试绕过串行工具入口** → 通过 TaskLead 的一次真实工具入口调用驱动受控 Worker，用可释放的 Promise 保持慢项运行。记录开始、结束、活跃峰值和每项启动次数，核对执行区间重叠。
- **并行修改同一追踪文件** → 将该文件交给一个修改者，其他 Worker 回报各自证据，TaskLead 再核对 TODO，避免所有 Worker 同时勾选 tasks.md。

## Migration Plan

同次发布更新委派入口和默认 Harness。旧单项参数、返回形式和已有历史记录继续可读；缺少路径的单项委派在同一 Task 中独占执行。无需回填旧 WorkItem ID。回退时按现有停止流程收尾在途委派，再切回单项委派版本。
