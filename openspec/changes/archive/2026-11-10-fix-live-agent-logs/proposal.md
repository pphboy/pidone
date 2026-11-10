# Proposal

## Why

Task 执行时，已有事件并未形成持续可见的 Agent 行为记录：日志被 Todos 挤到屏幕下方、停在旧记录，Agent Name 隐藏且部分输出只在执行结束后出现。需要让用户无需刷新或翻找，就能持续看到执行日志，以及首页任务卡片上自动同步的 Workers 信息。

## What Changes

- 在现有 Task 详情中保持日志默认展开且可见，限制上方 Todos / Worker Team 对日志空间的挤占。
- 每条日志第一行按 **Agent Name → MSG TYPE → 时间** 排列，下面直接展示具体动作或结果；名称与实际执行记录、Worker Team 一致，系统动作标为 `Runtime`。
- 将 TaskLead / Worker 的公开文字、工具开始与结束、工具及命令执行中的可用输出接入现有 Task 事件和 SSE；执行期间自动更新，保留真实归属和顺序。
- 日志旧在上、新在下；打开时定位最新记录，新增日志或输出到达后自动向下跟随，无需手动刷新或翻找。
- 首页任务卡片的 Workers 随实际成员创建或信息变化自动同步已有头像、额外人数 `+N` 和名称 / 模型提示，与详情 Worker Team 保持一致；无需先打开详情，沿用最多三个头像和保留已完成成员记录的口径。
- 补充运行中验收：命令尚未结束时即可看到输出，多个 Agent 的名称正确，长 Todos 不遮住日志，连续到达的日志始终自动可见；停留首页也能看到 Workers 自动变化。

## Capabilities

### New Capabilities

- `task-workbench`: 补充 Task 执行日志的实时内容、名称格式、可见布局、自动跟随及首页 Workers 自动同步契约。沿用 `build-task-delivery-mvp` 的同名 capability 路径；当前 `openspec/specs/` 尚无已同步主规格，本次只补充上述实时展示要求，不重复定义整个工作台。

### Modified Capabilities

无已同步主规格需要修改；保留原 MVP change 的既有要求和工件。

## Impact

- Server：`src/server/agents.ts` 的 Pi SDK 事件映射、`engineering.ts` 的命令输出、`runtime.ts` 的命令发起者关联，以及必要的共享事件元数据。
- Web：`src/web/api.ts` 的 SSE 驱动更新、`main.tsx` 的首页任务卡片 Workers 与 Task 详情日志展示、`styles.css` 的抽屉空间分配。
- 验证：现有 Agent / 命令测试及工作台 Playwright，另做真实 Agent 执行中的日志观察；不以任务最终完成代替日志实时性验收。
- 复用现有 SQLite 事件存储、HTTP 查询和 SSE，不新增依赖、数据库表、日志服务或页面；不修改 Task 调度、交付门槛或角色 Harness。继续遵守公开内容与私有推理的边界。
