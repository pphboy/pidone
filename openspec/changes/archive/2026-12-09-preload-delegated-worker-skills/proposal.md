# Proposal

## Why

Worker 的首轮系统提示已包含项目勾选的 Skill 索引，但正文通常要等 Worker 主动读取。TaskLead 知道某项分工需要哪份说明时，应能随这次委派直接交付正文，让 Worker 从第一轮就能使用。

## What Changes

- TaskLead 调用现有 `read_scope` 可看到当前项目为 Worker 启用的 Skill ID、名称和描述。
- `delegate_worker` 接受可选 `skillIds`。Runtime 按本次 Worker 资源清单校验全部 ID，将指定主说明及目录随首轮分工输入传入。省略或传空数组沿用现有按需读取方式。
- 无效或不可读取的指定项使整次委派在创建 Worker 前返回错误。其他已启用 Skill 仍可按需使用，支持文件保留按需读取。
- 运行详情按实际接收的 Worker 记录“TaskLead 委派传入”，与用户显式引用、Agent 主动读取分别展示。公开分工摘要只承载分工和所指定 Skill 的标识信息。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-runtime` — 补充 TaskLead 查询 Worker 候选、按次指定资源及校验失败的委派契约。
- `agent-harness` — 定义 TaskLead 显式指定时 Worker 首轮输入的内容和默认 Harness 的选择职责。
- `task-execution-monitor` — 扩展已用 Skills 的证据来源，区分委派传入、用户引用与主动读取。

## Impact

涉及 TaskLead Harness、Server 委派与资源读取、SDK 会话记录、共享使用记录类型、运行详情现有来源文案及对应双语资源。验证覆盖真实 SDK 首次请求、旧委派兼容和隔离项目中的真实模型分工。
