# Proposal

## Why

六个任务中有 21 个 Worker 正常结束，其中 6 个因回复格式不合格被判分工失败。原型阅读区任务的实现分工已经留下修改，报告前的说明文字却导致后继回归被阻塞，TaskLead 被迫再次核对并改派。

## What Changes

- 为结构化 WorkItem 的 Worker 提供 `submit_work_item_result`，在当前会话校验状态与摘要。格式错误时提供具体反馈，允许当场修正。
- 合法提交后结束本次分工的模型生成。候选报告只在当前目标仍有效、Worker 正常收尾并解除写入占用后用于结算。
- 统一执行记录、共享结果和分工结果的来源，防止重复提交、模型错误、取消或中断导致误报完成或重复启动后继。
- 默认 Worker 优先使用新工具。保留未调用新工具时的现有严格文本解析和独占单项分工的文本返回。一般说明、额外字段及重复正文仍不能当作合法报告。

## Capabilities

### New Capabilities

### Modified Capabilities

- `task-runtime` — 结构化结果提交、兼容路径、结算优先级与后继调度。
- `agent-harness` — 默认 Worker 按已有验收条件正确提交报告及纠正参数。

## Impact

涉及 `src/server/runtime.ts`、`worker-dispatch.ts`、`agents.ts`、默认 Worker 包和协作验证。增加角色工具，保留既有 Task 和 WorkItem 身份、工具能力、历史及正式交付门槛。可独立使用受控 SDK 和真实模型验收。响应流失效时沿用运行时错误处理，本提案负责保证没有错误结算。
