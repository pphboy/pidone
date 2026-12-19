# Proposal

## Why

截图中的 Task ID 长达 51 个字符，复制或引用时仍须带上全部内容。应从生成环节缩短真实标识，而不是截断界面文字。

## What Changes

- **BREAKING**：仅对新草稿，`prepare_task_plan` 的 `actionSlug` 上限从 48 降至 32 个 ASCII 字符（含连字符），超限须由 Main 缩短。32 是上限，不是目标长度。
- 新生成的随机尾码从 8 位改为 6 位小写十六进制。Change Name 仍为 `<动作短语>-<尾码>`，最长 39 字符；Task ID 仍在前面加 `T-`，最长 41 字符。例如 `hide-change-name-align-icons-398e9a` 对应 `T-hide-change-name-align-icons-398e9a`。
- 保留同名冲突和归属校验。旧草稿、提案、任务及其链接和归档沿用原标识，不引入自增编号，不改界面。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-runtime`: 调整新草稿短语上限与随机尾码长度，明确新旧标识的适用范围。

## Impact

涉及共享标识校验、Runtime 草稿生成与输入提示、Main 拟提案指引、相关测试、验收脚本及中英文说明。沿用现有数据结构和工作台完整复制行为，无数据迁移或新增依赖。
