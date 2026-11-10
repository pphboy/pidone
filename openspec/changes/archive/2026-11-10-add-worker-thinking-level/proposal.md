# Proposal

## Why

不同 Worker 分工需要适合各自任务的思考深度，用户也需要从团队信息和实时执行动作中判断系统正在做什么。本变更在委派流程中自动选档并展示采用值，同时让首页任务卡片呈现真实生成中的日志，改善执行者识别、团队排版和详细内容的阅读层级。

## What Changes

- TaskLead 每次委派 Worker 时，依据该次任务的复杂度和判断需求选择 `thinkingLevel`；同一 Task 内的不同 Worker 可以使用不同档位，无需用户逐次设置或确认。
- 将选定档位传入 Pi SDK，按模型能力采用 SDK 处理后的档位，并随 Worker 执行记录保存；一次委派完成一次选档。
- Worker Team 的模型信息旁直接显示 `Thinking: <level>`，首页 Worker 头像提示显示相同档位，并沿用现有实时更新。
- 模型不支持推理时如实显示 `off`；已有执行记录缺少档位时显示“未记录”，不猜测历史值。
- 首页任务卡片在团队头像与进度之间增加单行实时日志，展示执行者头像、名称、动作摘要和时间。文字或工具输出随真实公开事件到达而更新，新动作向上滚入；无新输出时停住，不使用固定间隔或循环播放旧日志。
- TaskDetails 的执行日志增加与实际成员一致的头像。日志列表默认展开，每条日志的“执行详情”默认折叠；动作及简短的最新公开输出直接可见，完整命令、长输出和执行元数据由用户展开查看，新输出不自动撑开详情。
- 调整 Worker Team 的成员行：左侧头像，中间名称、模型与 ThinkingLevel，右侧状态和复制 ID；长内容可换行，团队独立滚动，并为日志保留可见空间。
- **BREAKING（内部 Agent 工具）**：`delegate_worker` 增加必填 `thinkingLevel` 参数，相关提示词和受控测试调用同步更新；HTTP 操作入口保持现有形式。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-runtime`：新增按 Worker 分工选择 ThinkingLevel，以及将 SDK 最终采用的档位持久化到执行记录的要求。
- `task-workbench`：增加档位展示、首页实时日志和执行者头像要求，明确每条执行详情默认折叠，并完善 Worker Team 可读性与滚动边界。

## Impact

- 运行时：`src/server/runtime.ts`、`src/server/agents.ts`、`src/server/prompts.ts`，扩展现有委派参数和 SDK 会话创建链路。
- 数据契约：`src/shared/contracts.ts`、`src/server/store.ts`，为执行记录增加可空档位字段，并兼容现有 SQLite 数据；现有查询及执行事件携带该字段。
- 界面：`src/web/main.tsx`、`src/web/styles.css` 及必要的前端展示转换，涉及首页卡片、日志身份与 Worker Team；日志复用既有 Task 查询和 SSE，不增加服务端日志副本或新的持久化字段。
- 验证与说明：相关 Runtime、SDK、Store、前端展示和浏览器测试及受控执行 fixture，补充 README 使用说明。新增 UI 行为的验证任务单独列为未完成；已完成的 ThinkingLevel 实现和验收记录保留。不增加依赖。
- 范围包含 Worker 每次委派的选档及执行信息展示，不扩展 Main / TaskLead 的自动选档、执行中自动升降档、手动设置页面或独立分类服务。卡片不增加历史轮播、定时滚动或日志播放队列；详情继续按实际事件顺序追加并跟随最新内容。
