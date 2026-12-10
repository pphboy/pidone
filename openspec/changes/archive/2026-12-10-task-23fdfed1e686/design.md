# Design

## Context

- `src/server/agents.ts` 的 `onEvent` 把 assistant 正文的 `text_delta` 追加到 `ActivityOutput`（`summary: "公开消息"`，每个 assistant 消息一个 `activityId`），每 150ms 或 16k 字 flush 一条 `kind: "message"`、`data.phase: "update"` 的事件；`message_end` 时若有正文且非 worker 角色，再写一条 `messages` 记录并把该事件标 `hideFromLog`。
- 执行日志的读取路径是 `store.eventList(taskId)` 的最后 500 条事件，前端 `filterTaskEvents` 只做过滤，`task-log.tsx` 一条事件一行渲染（虚拟列表）；首页卡片走 `src/web/logs.ts` 的 `taskLogPreview`，已经按 `activityId` 合并取最后一条。
- 事件是追加写入的审计记录，不能回改；`ActivityData` 已是可选字段容器，加字段不涉及迁移。
- SDK 在同一 assistant 消息内先给正文 `text_delta`，再给 `toolcall_start`，并在 `message_end` 时把工具调用作为消息的 `toolCall` 分片给出；因此「本轮是否有工具调用」在 `message_end` 已经可判定。

## Goals / Non-Goals

**Goals:**
- 一份判定事实 + 一份合并结果，同时驱动详情日志与首页卡片，避免两处口径漂移。
- 合并与分类只依赖事件流中的既有身份（`activityId`、`actorId`、`seq`），不新增请求、不改 500 条窗口。
- 流式期间不出现错误标签：未判定时中性显示，判定到达就地落定。

**Non-Goals:**
- 不判断正文的语义或措辞（不尝试识别「像推理」的文本）。
- 不改写、删除或补写已发出的聊天消息；不清理历史事件。
- 不引入新的服务端查询接口、缓存或数据迁移。

## Decisions

**1. 判定在服务端 `message_end`，只发一条「落定事实」事件。**
在 `agents.ts` 处理 `message_end`（assistant）时，依据该消息是否含 `toolCall` 分片得到 `narration | public`，并按 `text.length` 与 `stopReason === "length"` 得到 `oversized`。用同一条 `message` 事件携带 `{ activityId, phase: "settled", messageSettled, textLength, oversized }` 且 `hideFromLog: true`，只作为事实，不复制正文。
替代方案：在 `tool_execution_start` 判定（多一个判定点、两处逻辑）；或在浏览器按「后面是否紧跟工具事件」推断（窗口边界与实时阶段会误判，且 worker 正文没有对应的 `messages` 记录）。选择单点判定，是因为 `message_end` 时判据完整且已存在该分支。

**2. 合并与归属在前端做，作为单一选择器 `buildLogRecords`。**
沿 seq 遍历可见事件，按 `activityId` 归并为记录：正文记录累积最新文本，工具记录按 `start/update/end` 收敛（`end` 已 streamed 时保留流式输出）；遇到同 `activityId` 的落定事实即更新该记录状态。第二遍把 `narration` 正文挂到其后最近一条同执行者的工具记录上作为「说明」，该正文记录本身不再单独成行；其后没有工具时保留为独立的「说明」记录。
替代方案：服务端按动作重写事件（破坏追加式审计、影响所有消费者）。前端合并只影响读取路径，回退时删掉选择器即可。

**3. 渲染区分三种记录形态，并保留既有行结构。**
记录分为「步骤」（其余 `tool`/`task`/`delivery`/`error` 等沿用现有行）、「公开消息」、「说明」。「说明」默认两行，展开才显示全文；步骤行仍旧两行预览加「执行详情」。标签文案走 `src/web/i18n/workspace.messages.ts` 新增的简中／英文键，不把中文写进事件摘要。

**4. 异常长正文用阈值 + 上游截断共同判定，标记但不隐藏。**
`textLength > 20_000` 或 `stopReason === "length"` 时记录标为「模型输出异常长」，默认折叠显示字符数，展开看原文（沿用既有 16k 尾部截断）。阈值以可导出常量定义，便于测试。
替代方案：只靠长度，会漏掉被上游截断的中等长度退化输出；只靠 `stopReason`，会漏掉正常结束但超长的输出。

**5. 缺分类事实的旧记录保持现状。**
没有落定事实的正文记录按现有「公开消息」呈现，旧 Task 打开不额外请求、不重算。

## Risks / Trade-offs

- [合并后单条记录可能比原来长，虚拟列表测量变化] → 记录键用 `activityId` 保持稳定，沿用现有 `measureElement` 与底部跟随逻辑；在 500 条含长输出的夹具上复测团队页首开中位数 ≤100ms。
- [流式期间中性、结束后落定，会看到一次行内变化] → 落定与工具开始同刻发生，且原地更新同一记录，不新增第二行；浏览器回归覆盖「一条记录、无重复」。
- [「说明」合并后可能被误读为工具输出] → 说明使用独立前缀与弱化样式、默认两行、可展开，并在无障碍名称里点明是说明。
- [把真实进度更新也归为「说明」] → 这是方案 A 的取舍：更新仍完整可读（两行 + 展开），只是不再声称是公开消息；如后续要区分“面向用户的更新”，需另立范围。
- [阈值 20,000 字可能与正常长报告冲突] → 报告仍可展开查看；阈值只在单条正文，不影响多条记录总量。

## Migration Plan

无数据迁移。上线后新事件带落定事实；历史事件按现状显示。回退只需移除选择器与落定事件的消费（服务端多写一条 `hideFromLog` 事件对旧前端无可见影响）。
