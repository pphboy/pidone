# Tasks

## 1. 判定事实与契约

- [x] 1.1 在 `src/shared/contracts.ts` 的 `ActivityData` 增加可选字段 `messageSettled?: "narration" | "public"`、`textLength?: number`、`oversized?: boolean`，只新增字段，不改既有字段语义。
- [x] 1.2 在 `src/server/agents.ts` 的 assistant `message_end` 分支，仅当该消息含正文时，依据该消息是否含 `toolCall` 分片得出 `narration | public`，并依 `text.length` 与 `stopReason === "length"` 得出 `oversized`；用一条 `kind: "message"`、`data.phase: "settled"`、`hideFromLog: true` 的事件携带 `activityId` 与上述事实，不复制正文。
- [x] 1.3 定义可导出的异常长阈值常量（20,000 字）并在服务端使用；同一 `activityId` 只写一条落定事实，重复回调不追加重复事件。

## 2. 日志记录合并与分类

- [x] 2.1 在 `src/web/logs.ts` 实现单一选择器 `buildLogRecords(task, locale)`：按 `activityId` 合并正文片段（保留最新文本）、收敛工具 `start/update/end`，并用落定事实更新记录状态；无事实的旧记录按现状作为公开消息。
- [x] 2.2 在同一选择器内把 `narration` 正文挂到其后最近一条同执行者的工具记录作为「说明」，其后没有工具时保留为独立的「说明」记录；筛选、执行者归属与顺序沿用现有规则。
- [x] 2.3 让 `taskLogPreview` 与 `src/web/main.tsx` 的卡片取值改用同一选择器，卡片仍取最新一条记录并保留单行高度。
- [x] 2.4 合并结果保持 O(事件数) 且不新增请求；记录键稳定（`activityId` 优先），供虚拟列表复用。

## 3. 日志呈现

- [x] 3.1 `src/web/components/task-log.tsx` 改为按合并后的记录渲染：步骤行沿用现有两行预览与「执行详情」，「说明」默认两行可展开，不再一行一片段。
- [x] 3.2 「公开消息」「说明」「模型输出异常长」使用 `src/web/i18n/workspace.messages.ts` 新增的简中／英文键；异常长记录显示字符数并可展开（沿用既有 16k 尾部截断）。
- [x] 3.3 保留既有空态、错误行、503 等待恢复、未知执行者、筛选、回看旧窗口、键盘焦点与日志条数提示；条数按记录数展示。
- [x] 3.4 说明记录提供可访问名称与可见焦点，展开/收起不打断底部跟随与回看位置。

## 4. 验证

- [x] 4.1 `tests/task-events.test.ts` 补充单元用例：多片段合并为一条、工具轮正文成为说明、收尾轮正文为公开消息、无事实旧记录保持现状、异常长标记与阈值边界、卡片取值与详情同口径。
- [x] 4.2 `pnpm typecheck`、`pnpm exec vitest run tests/task-events.test.ts tests/i18n.test.ts`、`pnpm build` 通过。
- [x] 4.3 定向 Playwright：团队页与任务页日志显示合并后的记录（用 T-76f556893e08 形态的真实片段夹具，198 行碎片 → 约 10 条记录）、说明展开、异常长标记、双语、360px 与看板卡片单行口径。
- [x] 4.4 复测团队页 500 条含长输出的暖缓存首开中位数 ≤100ms；记录本机测量口径与数值。

## 5. 文档

- [x] 5.1 更新 `docs/usage.md`：执行日志如何合并正文、如何区分说明与公开消息、异常长正文的标记与折叠。
- [x] 5.2 核对 `AGENTS.md` 与相关规格引用是否需要同步；无需改动时说明理由。

## Workflow follow-up

- 归档本 change 的 delta 规格到 `openspec/specs/task-workbench/spec.md`。
