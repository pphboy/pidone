## ADDED Requirements

### Requirement: TaskLead thinking level is shared project configuration

系统 SHALL 为当前项目的所有 TaskLead 会话持久保存一份独立的 ThinkingLevel 偏好，刷新或正常重启后保留，未设置时默认 `high`。保存 SHALL 按 TaskLead 当前模型能力校验，失败或不支持的写入 MUST 保留此前偏好。切换模型时 SHALL 按实际模型能力采用有效档位或报告模型不可用，不覆盖保存值。偏好 MUST NOT 影响其他项目、Main 或 Worker，也不提供每 Task 覆盖。

#### Scenario: Save once and reuse across tasks and restart
- **WHEN** 未设置的现有项目打开设置，随后用户保存该模型支持的档位，切换任务、刷新或重启服务
- **THEN** 初始偏好为 `high`，之后同一项目的各 TaskLead 新调用使用同一份已保存的偏好，其他项目不变

#### Scenario: Change to a limited model and back
- **WHEN** 当前 TaskLead 模型不支持已保存档位，随后移回支持该档位的模型
- **THEN** 受限期间新调用按模型能力采用档位（非推理模型采用 `off`），设置保留原偏好并说明有效档位；模型不可用时说明不可用，不伪报正在用 `off`
- **AND** 恢复可用能力后，新调用无需再次保存即可采用原偏好

#### Scenario: Reject an invalid or failed update without affecting other roles
- **WHEN** 用户提交非法或当前模型不支持的值，或持久化失败
- **THEN** 返回真实失败并保留上次确认的偏好；Main 设置与 Worker 的逐次委派选档保持独立

### Requirement: TaskLead adopts the current thinking preference at an idle call boundary

任务执行、Task Chat 和已确认目标变更中的 TaskLead SHALL 在从空闲开始的新调用采用最新已确认偏好，并以实际模型适配后的档位作为公开执行元数据。已进行中的调用及其已排队续接 MUST 保留原档位。保存设置 MUST NOT 启停任务、触发模型调用、重建会话或修改历史。

#### Scenario: Save during a running call and send another message
- **WHEN** TaskLead 以 `high` 处理调用，期间用户保存 `max`，并向同一个忙碌 TaskLead 发送属于该调用的续接消息
- **THEN** 活动调用及该续接仍使用 `high`；该会话真正回到空闲后新开始的调用使用 `max`，不需要重建 actor 或会话

#### Scenario: Use the preference for task execution and authorized goal updates
- **WHEN** 有效档位已保存，TaskLead 分别从空闲启动任务执行、处理 Task Chat 和整理已确认目标变更
- **THEN** 三条路径各自采用启动时的有效档位；任务授权、目标校验、停止及 Worker 委派边界不变

## MODIFIED Requirements

### Requirement: Reasoning-capable model configuration reaches the selected protocol

用户已确认支持 Thinking 的接入模型 SHALL 正确声明思考能力，使 Main 和 TaskLead 可选择有效档位。系统 MUST 通过所选协议实际传递档位对应的思考参数；Anthropic Messages、OpenAI Chat Completions 和 OpenAI Responses SHALL 复用已有 SDK 的协议映射。验收 MUST 包含实际请求参数与成功响应，不能仅依赖控件出现或替换 SDK 调用的测试。

#### Scenario: Use thinking with the configured example model
- **WHEN** 用户启动使用已确认支持 Thinking 的示例模型的工作台
- **THEN** Main 设置返回有效的可选档位，已保存的低或高思考档位不会因启动器错误声明而变成 off

#### Scenario: Switch levels across supported protocols
- **WHEN** Main 或 TaskLead 通过 Anthropic Messages、OpenAI Chat Completions 或 Responses，从空闲状态依次以不同有效档位启动调用
- **THEN** 实际请求包含各协议对应的 Thinking 参数，参数随档位变化，成功响应仍返回所属会话
- **AND** 凭据和私有推理不进入公开验证输出

### Requirement: Main uses all thinking levels on PiDone-managed compatible connections

PiDone 托管的 OpenAI 和 Anthropic 兼容连接 SHALL 向 Main 的现有菜单、TaskLead 的 Agent 设置及各自的保存接口提供按序排列的 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`，不受目录思考档位声明限制。两个角色 SHALL 各自沿用共享设置的持久化及空闲调用生效规则。既有 Pi 连接按模型能力提供档位；Worker 的档位行为不变。

#### Scenario: Select and persist each level
- **WHEN** 用户通过任一类托管连接在 Main 或 TaskLead 的对应入口选择档位
- **THEN** 七档均可选择并保存，刷新或重启保留各自所选档位，且只在对应角色从空闲开始的新调用采用该设置

#### Scenario: Send reasoning parameters without switching protocols
- **WHEN** Main 或 TaskLead 通过托管连接发起调用
- **THEN** OpenAI 按所用接口发送所选推理档位，不将 `xhigh` 或 `max` 降为 `high`；Anthropic 保留当前模式，在 adaptive 模式发送对应 effort，在预算模式发送受模型及上下文额度限制的思考预算，`high`、`xhigh`、`max` 在额度允许时使用不同预算
- **AND** 预算适配不代表上游采用原生 effort

#### Scenario: Upstream rejects the selected level
- **WHEN** 上游拒绝该思考请求
- **THEN** 所属调用按现有流程报告失败，不自动换档重发、换协议或换模型，凭据处理和既有 503 处理边界不变
