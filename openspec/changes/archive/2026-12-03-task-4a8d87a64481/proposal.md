# Proposal

## Why

任务运行用量和读取资料目前分散在右侧详情底部，且没有可核验的 Skill 使用记录。按确认的 A v4 汇总到一个入口，让用户分别查用量、执行与交付、资料证据。

## What Changes

- 复用 Token 弹窗，在任务详情底部提供唯一「运行详情」入口与三个页签，按需读取，保持原有统计和验收语义。
- 将已用记忆移入资料页签，保留只读快照和打开原条目的流程；增加持久化的真实 TaskLead／Worker Skill 正文传入和成功读取证据。
- 不复刻原型自动打开、预展开或默认显示精确数值，不改看板、全局设置和项目级用量。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-execution-monitor`：统一入口、三页签及任务 Skill 使用证据。
- `agent-memory`：快照入口移至运行详情，摘要显示读取元数据。

## Impact

影响任务详情、现有任务运行查询、记忆快照展示、SDK 实际执行接线及任务持久化；不引入外部服务。
