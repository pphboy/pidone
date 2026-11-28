## Why

PiDone 托管连接目前受目录思考能力约束，且 Anthropic 预算请求默认合并三个高档；菜单可选不等于实际请求采用所选档位。

## What Changes

- Main 现有菜单对两类托管连接开放七档，保留既有持久化和空闲生效时机。
- 各协议传递所选档位对应的请求参数，保留 Anthropic 的 adaptive 或预算模式；拒绝如实反馈。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-runtime`: Main 对托管兼容连接的有效档位和实际请求行为。

## Impact

影响 Main 的模型执行配置、现有菜单数据、验证和使用说明。无新增设置；不改变 Pi 配置解析或其他角色行为。
