## Context

`agents.ts` 建立 SDK 会话，`runtime.ts` 在空闲调用解析变更时替换 Agent。单任务 `monitor.ts` 从正式会话条目在 baseline 后采样，在项目 Store 保存按执行的绝对快照；Main 现不参与。SDK assistant 条目有 provider/model，独立 usage 条目亦有；compaction/branch summary 与 toolResult 附带的用量不一定有独立身份。历史快照无来源逐笔模型和连接版本，执行标签仅为 provider/model。

## Goals / Non-Goals

建立项目独立的耐久只读投影，不更改单任务监视统计或用旧聊天补账。

## Decisions

- 复用监视器正式来源提取、baseline、采样事件和结算边界，给 Main 接同一用量边界但不产生 Task 监视快照。以 SDK 会话 ID＋正式条目 ID 去重，绑定当时执行与任务或 Main；明确来源模型优先于执行标签。无独立身份的记录只在其实际模型可由 SDK 路径确认时纳入；不把嵌套未知调用冒充当前模型。用量记录不保存内容、成本或推理。
- 托管 provider 是 `pidone-${record.id}`，配置允许编辑同一 ID。按 provider、实际模型/API 及调用时 endpoint 区分，使用不含凭据的内部身份并发出不暴露地址/凭据的区分标签；Key 轮换不必拆分相同连接。配置可读时对照当前连接标记仅历史；读取失败时不猜测当前配置状态。当前历史快照没有足以确证来源模型和连接的字段：即使是托管执行标签，快照也可能混入嵌套调用，且同一个托管 ID 可换地址。旧快照继续供任务监视器使用，不作为项目用量数据源；因此也不会和新记录重复相加。永久删除在现有清理事务移除。
- `pi-ai` 的 `api/openai-completions.js` 和 `openai-responses-shared.js` 已从输入拆缓存，`anthropic-messages.js` 直接使用分列输入、读取、创建。不重新解释供应商 raw usage。沿用 monitor 的 input/output/cacheRead/cacheWrite；SDK 未回传的全零占位不是正式零用量。聚合四计数后计算命中率，输出已含推理。
- 使用项目存储和现有 Fastify 本地路由约束。独立读取用量、配置；不添加 SSE、后台迁移或跨项目依赖。设置继承现有配置组件生命周期，模型子页保存于本次弹窗，保留滚动容器和展开状态；用量首次进入请求，手动重读用于刷新与恢复。用原生 disclosure 按钮实现 v5 行内展开，继续复用主题令牌和 Token 格式。

## Risks / Trade-offs

- 旧监视快照的实际连接版本不能复原 → 按可证明的粒度保留并标历史；不混入新连接或把缺口说成零。
- 异常中断尚未提交的消耗不可保证 → 保留已提交记录，不做重放或账单承诺。受控验证数据不代表真实供应商账单。

## Migration Plan

项目数据库启动时创建新增记录结构；读取已经可靠归属的持久记录，不改写旧表或会话。回滚代码保留已保存数据，旧版忽略新结构。
