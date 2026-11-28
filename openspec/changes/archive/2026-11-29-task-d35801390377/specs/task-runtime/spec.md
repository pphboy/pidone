## ADDED Requirements

### Requirement: Main uses all thinking levels on PiDone-managed compatible connections

PiDone 托管的 OpenAI 和 Anthropic 兼容连接 SHALL 向 Main 的现有菜单及保存接口提供按序排列的 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`，不受目录思考档位声明限制；SHALL 沿用共享设置的持久化及空闲调用生效规则。既有 Pi 配置解析和 TaskLead/Worker 的档位行为保持不变。

#### Scenario: Select and persist each level
- **WHEN** 用户通过任一类托管连接在 Main 选择档位
- **THEN** 七档均可选择并保存，刷新或重启保留所选档位，且只在从空闲开始的新调用采用该设置

#### Scenario: Send reasoning parameters without switching protocols
- **WHEN** Main 通过托管连接发起调用
- **THEN** OpenAI 按所用接口发送所选推理档位，不将 `xhigh` 或 `max` 降为 `high`；Anthropic 保留当前模式，在 adaptive 模式发送对应 effort，在预算模式发送受模型及上下文额度限制的思考预算，`high`、`xhigh`、`max` 在额度允许时使用不同预算
- **AND** 预算适配不代表上游采用原生 effort

#### Scenario: Upstream rejects the selected level
- **WHEN** 上游拒绝该思考请求
- **THEN** Main 向用户报告失败，不自动换档重发、换协议或换模型，凭据处理不变
