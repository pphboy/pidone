# Proposal

## Why

OpenCode Go 的 Anthropic 接入间歇性在约 0.5 秒内报 `UND_ERR_CONNECT_TIMEOUT`，未收到 HTTP 响应，界面却只显示 SDK 包装后的 `Request timed out.`。同一连接在调整地址族选择的隔离探测中连续 3 次成功；这为修正建连策略提供方向，但没有证明 IPv6 本身故障。

## What Changes

- 修正 PiDone 托管 OpenCode Go 连接的建连路径，让「测试连接」及实际选用该连接的 Agent 一致使用经过验证的服务端传输策略；保留明确配置的代理和 `NO_PROXY`，不在代理失败后绕过它。
- 在原连接测试反馈中以简中和英文区分已确认的建连失败与测试用尽 30 秒预算，不把真实 HTTP 响应或 SSE 错误误报为建连失败；反馈仍然脱敏。
- 测试仍是一次可取消的最小模型请求，不保存草稿；不新增设置、模型请求重试或供应商切换。既有 HTTP 503 行为、非 OpenCode Go 模型路径（含 CLIProxyAPI）和在线实例部署不变。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `model-configuration`：约束 OpenCode Go 测试与正式调用共享建连行为，并将可确认的建连失败与测试期限及上游响应区分。

## Impact

涉及本地模型 Runtime 的 SDK fetch 接线、连接测试错误映射及现有双语反馈；复用现有表单、模型数据与角色选择。验证使用真实 SDK 的受控网络用例及隔离实例的少量真实 OpenCode Go 请求，不改日常模型配置、不重启在线实例。
