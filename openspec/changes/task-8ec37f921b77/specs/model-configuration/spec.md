## ADDED Requirements

### Requirement: Managed OpenCode Go requests share a connection policy

PiDone 托管的 OpenCode Go 连接在测试与 Agent 调用中 SHALL 使用一致的建连策略，给可用但响应较慢的网络地址留出完成建连的机会。该策略 SHALL 遵守服务进程显式配置的 HTTP(S) 代理和 `NO_PROXY`，代理失败 MUST NOT 改为直连。其他模型连接的传输策略保持不变。

#### Scenario: Connect on a slower but usable address
- **WHEN** 测试或 Agent 调用同一 OpenCode Go 连接，第一个可用地址在原短窗口之后、改进后的建连窗口内完成连接
- **THEN** 修正后的路径允许该地址建立连接，无需重发模型请求，也不改变进程内其他连接的地址族策略

#### Scenario: Follow proxy configuration without bypass
- **WHEN** 支持的代理环境变量为 OpenCode Go 指定代理，且目标未被 `NO_PROXY` 排除
- **THEN** 测试与 Agent 调用均使用代理，代理失败时不直连
- **AND** 同一目标命中 `NO_PROXY` 排除规则时按直连策略处理

## MODIFIED Requirements

### Requirement: Connection tests use the current draft without saving it

用户 SHALL 能独立测试添加或编辑表单中的当前接口、地址、Key 和模型 ID。测试 SHALL 由本地服务端发起一次最小模型请求；只有实际获得有效模型响应才报告成功。测试 MUST NOT 保存草稿、改变默认或角色分配、创建 Agent/会话/Task，或执行工程工具。输入无效时 SHALL 在发起上游请求前拒绝。认证失败、模型不可用、连接失败及超时 SHALL 给出真实且脱敏的反馈；测试期限为 30 秒，关闭或取消测试时释放相应请求。失败后的再次测试 SHALL 由用户明确触发，不自动重试或切换接口。测试成功 SHALL 只表示该次输入能完成最小请求，不表示所有多模态、Thinking 或工具行为已经验证。

#### Scenario: Test an unsaved new model
- **WHEN** 用户填写有效新模型信息并点击测试连接，上游成功响应
- **THEN** 界面得到该草稿的真实测试成功结果，已保存模型库和分配完全不变

#### Scenario: Test with an existing stored key
- **WHEN** 用户编辑已有记录、未填写新 Key，使用当前草稿执行测试
- **THEN** 服务端从对应已保存记录取得 Key，并向草稿指定的受支持接口和地址请求，不把 Key 返回浏览器

#### Scenario: Fail or time out without automatic replay
- **WHEN** 上游拒绝认证、无法使用所选模型、连接失败或在测试期限内没有完成
- **THEN** 界面得到相应失败反馈，配置不改变，不自动再发送模型请求

#### Scenario: Distinguish connection failure from responses and deadline
- **WHEN** OpenCode Go 测试在期限内明确未能建立连接
- **THEN** 现有反馈以当前界面语言提示建连失败，而不是测试期限用尽
- **AND** 测试期限用尽仍报告超时；已收到的 HTTP 错误及响应流中的错误不因含有超时字样而被归类为建连失败

#### Scenario: Stop a test when leaving the form
- **WHEN** 用户关闭或取消正在测试的表单
- **THEN** 对应请求被取消或有界结束，结果不再作用到后来打开的表单
