# Proposal

## Why

用户已经决定不再需要的暂停任务，目前只能留在“进行中”，没有可逆的清理出口。需要在保留任务身份和 Main 管理能力的前提下，让用户删除、找回或明确彻底删除任务，而不是再增加归档、取消等执行状态。

## What Changes

- 删除入口仅位于原 TaskDetails 的任务标题右侧，与关闭详情分开；任务卡片不显示删除按钮。
- 删除由系统先停止该 Task 的调度、TaskLead、Workers、工具及目标更新，确认停止并保存删除标记后才移走卡片、关闭详情并反馈成功。停止未确认时保留任务及真实反馈。
- 采用已选定的 A：在原设置弹窗的“模型”“通知”之后增加“回收站”，范围为当前项目。列表支持打开同一个 TaskDetails、复制完整任务 ID、恢复和经确认的彻底删除。
- 保留现有执行状态，用独立删除标记表示是否在回收站。普通删除保留目标、对话、检查、用量及工程引用；恢复保留停止后的状态，不自动执行，刷新和正常重启后仍可恢复。
- UI 接口与 Main 工具共用 Runtime 操作。Main/Harness 支持查询回收站、按 ID 读取和管理已删除任务、删除、恢复及明确确认后的彻底删除；查看和管理不要求先恢复。明确继续执行时先移出回收站，沿用既有执行授权与目标校验。
- 彻底删除仅适用于回收站任务，永久移除应用任务管理记录；保留既有对话、附件、工程工作区及已合入项目代码，不承诺工程磁盘清理。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-runtime`：增加可持久化的任务删除与恢复、停止后才删除的边界、Main/Harness 管理入口及明确永久删除对任务历史保留规则的例外。
- `task-workbench`：增加详情内删除反馈、设置 A 的回收站及共用详情/复制 ID/恢复/彻底删除交互，调整常规任务集合和统计对已删除任务的处理。

## Impact

- 存储与契约：`src/shared/contracts.ts`、`src/server/store.ts`；在已有 SQLite 迁移方式中增加可空删除时间，旧任务默认未删除，不新增执行状态或第二份任务存储。
- 后台与 Harness：`src/server/runtime.ts`、`src/server/routes.ts`、Main/TaskLead Harness 指令；复用现有停止、会话调用跟踪、目标更新和 SSE，增加受相同项目与来源校验保护的查询及操作入口。
- 前端：`src/web/components/model-settings.tsx` 及样式、`src/web/main.tsx` 的 TaskDetails、查询缓存与任务会话选择；保留三列看板及原有模型、通知功能。
- 验证与说明：针对存储持久性、真实执行中断和竞态、UI/API/Main 等价行为及浏览器流程补充回归，更新 README 的操作与清理边界。
- 原型依据：`prototype/task-trash-settings` 分支提交 `320ead8`，文件 `src/web/components/task-trash.prototype.html`。沿用最终 A 和仅详情删除的决定；原型、假数据及演示控制不进入正式功能。
- 范围收紧：不增加归档/取消状态、独立管理页、批量清空、自动过期、后台清理队列或 Git/附件回收系统。
