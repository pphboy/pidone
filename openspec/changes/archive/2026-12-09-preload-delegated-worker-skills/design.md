# Design

## Context

`leadTools` 中的 `read_scope` 经 `scopeWithTodos` 返回任务资料。`runWorker` 已在创建 Actor 前取得 Worker 角色资源租约，并把 `worker_assignment` JSON 交给独立的 SDK 会话。Chat 显式引用已有按角色 ID 查找主说明和传入正文的实现。运行详情按任务、成员和来源读取 `skill_usage`。

## Goals / Non-Goals

项目保存的 Worker 选择决定候选范围，TaskLead 决定本次需要的材料，Runtime 对实际交付负责。采用现有工具、消息、资源租约和证据表。项目配置、角色常驻指令与支持文件各自保留现有加载时机。

## Decisions

1. **在 TaskLead 的 `read_scope` 返回 `workerSkills`。** 从当前 Worker 资源快照取得有效的 `{ id, name, description }` 列表，空选择返回空数组。复用原生 Skill 元数据解析。Chat 搜索结果有 100 项展示上限，此处枚举全部有效候选。只在 TaskLead 工具结果中增加此字段，共用的同步 `readScope` 仍提供原有任务事实。这样无需把全局资源库或 TaskLead 自己的清单带进每次调度消息。

2. **以安装 ID 指定一次委派。** 给 `delegate_worker` 的现有严格参数 schema 增加可选 `skillIds: string[]`。名称、分工及 ThinkingLevel 继续按原契约校验。默认 TaskLead Harness 指导模型从返回清单按分工取 ID，需要时显式传入。用名称匹配可能把已删除的同名安装指向新内容，在自然语言分工里点名则依赖 Worker 主动读取；稳定 ID 可以在本次创建边界验证。

3. **用当前租约一次性准备全部主说明。** 在 `runWorker` 取得 `resources.acquire("worker")` 后、创建会话和 Actor 前，以该租约的 ID 与目录解析每项，按首次出现顺序去重。从 `chat-candidates.ts` 的 `referencePrompt` 提取共用的主说明解析与读取步骤。Chat 自己保留引用位置、名称与 ID 检查，委派直接传 ID。所有材料齐备并通过现有取消及目标版本检查后继续。校验或读取失败沿既有工具失败路径返回具体 ID 和原因，`finally` 释放租约。查询候选与委派之间的选择变化以本次租约为准。

4. **把正文装进分工消息，把摘要单独交给执行记录。** 有指定项时给 `worker_assignment` JSON 附加有序的材料，每项携带 ID、名称、原生目录与完整主说明。省略或空数组走原有请求格式，SDK loader 仍负责可用索引。当前 `Actor.run` 从模型输入截取前 3000 字符写入公开的 `Execution.assignment`；有材料的委派应显式提供由分工和 Skill 标识生成的公开摘要，沿用原有长度边界。组装完整 JSON 与摘要时共用已校验的元数据，正文不经由系统生成的工具日志或任务概览转发。

5. **沿用 SDK 接受消息的证据边界。** 扩展 `trackSkillPrompt` 的待确认元数据，用 `delegation` 表示委派传入。沿用现有对 SDK 已追加消息条目的检查，确认携带完整材料的那条输入后才记账。记录归属该 Worker，事件键包含 Worker 执行 ID 和 SDK 消息条目 ID；由现有唯一约束按事件和 Skill 去重。准备委派、读取文件、创建 Actor 都不单独产生这类证据。共享类型和监视器显式处理 `prompt`、`read`、`delegation`，中英文文案说明各自来源。

## Risks / Trade-offs

- 角色选择在查候选后变化，或只有部分文件可读 → 创建 Worker 前校验完整集合，以现有取消和资源释放机制收尾。
- 主说明可能较长 → 只为 TaskLead 明确指定的项目传入完整正文，支持文件按需读取；正文与公开摘要分别生成。
- 上游模型错误可能回显输入 → 带 Skill 正文的委派模型调用失败时，向 TaskLead 返回原失败码和带 Worker ID 的摘要。
- 模型可能收到说明后仍未采纳 → SDK 请求与会话证据验证内容交付，真实模型分工另行验证 TaskLead 选择和 Worker 使用的实际行为。

## Migration Plan

工具参数向后兼容；原调用可直接省略 `skillIds`。`skill_usage.source` 现为 SQLite 文本，旧记录继续使用原有来源，无需改表或回填。Server、随包分发的 TaskLead Harness 与 Web 文案同版构建发布。
