# task-runtime Spec Delta

## ADDED Requirements

### Requirement: Accepted chat attachments are bounded and durable

系统 SHALL 接受带可选文字及本地图片、文本和代码文件的消息，且至少包含非空文字或一个有效附件。Server MUST 验证附件的类型、编码、数量和字节上限，并在完整保存消息与附件后才报告接受。已接受附件 SHALL 随消息历史保留，Server 正常重启后仍能读取；旧文字消息及旧数据 SHALL 继续可读。附件读取接口 MUST 验证实际消息归属，并沿用既有本地访问来源约束。

#### Scenario: Accept attachments and reopen history after restart
- **WHEN** 一个有效附件消息已获接受，随后 Server 正常关闭并重启
- **THEN** 原消息仍可查询，其附件元数据和原文件仍可读取
- **AND** 没有附件的旧消息继续作为普通文字消息展示

#### Scenario: Reject invalid attachment input before acceptance
- **WHEN** 请求包含无效编码、不支持的类型、超限内容，或既无文字也无附件
- **THEN** Server 返回具体拒绝原因，不保存部分消息，也不启动该消息的 Agent 调用

#### Scenario: Read an attachment through the wrong conversation or origin
- **WHEN** 请求使用与附件所属消息不匹配的会话，或来自既有规则不允许的访问来源
- **THEN** Server 拒绝读取，不返回附件原文件

### Requirement: Chat materials reach the actual conversation agent

系统 SHALL 将文字和图片共同交给消息实际目标的 Main 或 TaskLead，图片 MUST 作为真实图片内容进入支持视觉的模型上下文，不能只传文件名。文本和代码文件 SHALL 通过可读取的原文件引用供该 Agent 按需读取。消息在生成期间进入已有续接或指令通道时 MUST 保留同样的附件内容和归属。目标模型不支持图片时 SHALL 在接受该图片消息前明确拒绝；消息已接受后的模型调用失败 SHALL 按现有规则在原会话公开反馈。

#### Scenario: Main receives a screenshot and a source file
- **WHEN** 用户向 Main 发送截图、代码文件和说明
- **THEN** 该 Main 获得说明和真实图片内容，并能读取代码文件的原始文本
- **AND** 另一个独立 Main 不自动收到这条消息

#### Scenario: Materials enter an active conversation
- **WHEN** Main 已在回复时收到带附件的后续消息，或 Task 会话向正在运行的 TaskLead 发送带附件的指令
- **THEN** 已有 Agent 的续接或指令输入保留文字、图片及文件引用，不另建负责人，也不静默丢弃附件

#### Scenario: Confirmation text includes new reference materials
- **WHEN** Main 有待确认目标，用户发送“确认”等文字并附上新材料
- **THEN** 消息与材料作为新的完整输入交给 Main，不能被纯文字确认快捷逻辑丢弃附件
- **AND** 新材料的任务关联通过包含材料的目标摘要确认流程处理

#### Scenario: Reject an image for a text-only target
- **WHEN** 当前实际目标模型不支持图片，用户提交图片消息
- **THEN** Server 明确报告该能力限制，不把图片降为文件名后声称模型已看到图片

### Requirement: Confirmed task goals retain their selected reference materials

Main SHALL 能为候选目标选择相关的已发送附件引用，并在确认摘要中显示材料名称。用户确认后，该 Task SHALL 保留这些引用，其 TaskLead 和 Workers SHALL 能通过任务共享信息按需读取材料，而无需复制 Main 的完整对话。Server MUST 验证引用来自当前 Main 已发送材料，或来自目标 Task / 关联 Task 已有的材料。后续确认的目标变更 SHALL 保留未被明确替换的已有材料，并按既有暂停及更新边界加入或替换引用。

#### Scenario: Confirm a goal based on uploaded reference materials
- **WHEN** Main 根据已发送截图和文档提议目标，用户确认包含这些材料的摘要
- **THEN** 创建的 Task 关联相应材料，TaskLead 和被委派的 Worker 能按需读取
- **AND** 切换 Main 会话或重建任务执行上下文不会使这些已确认引用丢失

#### Scenario: Reject an unrelated or fabricated material reference
- **WHEN** 候选目标包含不存在的附件，或包含来自另一个未关联会话的附件引用
- **THEN** Server 拒绝该引用，不将其静默关联到 Task

#### Scenario: Update a goal without replacing its materials
- **WHEN** 用户确认执行中任务的新目标，且新摘要未明确替换已有材料
- **THEN** 原材料引用继续可用，新材料仅在所属目标变更完成既有更新流程后对后续执行生效

### Requirement: Main thinking level is shared current configuration

系统 SHALL 为所有 Main 会话保留一份当前 ThinkingLevel 配置，修改后持久化，并在刷新或 Server 重启后继续使用。配置 SHALL 根据当前 Main 模型的有效档位进行校验，且仅影响 Main。每个 Main 后续从空闲状态新启动的调用 SHALL 读取最新配置；进行中调用及其已排队续接 SHALL 完成或停止后才采用更新值，不能热切换并宣称当前调用已生效。保存失败或不支持的设置 MUST 明确拒绝，并保留此前有效配置。旧配置未指定该值时 SHALL 延续原有 low 默认意图；当前模型不支持时 MUST 如实呈现实际有效档位或不可调整状态。

#### Scenario: Save once and use across Main conversations and restart
- **WHEN** 用户保存一个当前模型支持的档位，在另一个 Main 启动新调用，随后正常重启 Server 再次调用
- **THEN** 后续新调用均采用同一份已保存配置，无需逐会话设置
- **AND** 保存配置本身不产生模型请求或新 Task

#### Scenario: Update the preference during a response
- **WHEN** Main A 正在执行，用户修改共享档位，并在空闲的 Main B 发起新调用
- **THEN** A 当前调用及其已排队续接保持原档位，B 新调用采用更新值
- **AND** A 完成或停止后下一次新启动的调用采用当时最新值

#### Scenario: Reject an invalid choice without changing other roles
- **WHEN** 用户提交当前 Main 模型不支持的档位，或配置持久化失败
- **THEN** 系统报告失败，原配置继续有效
- **AND** TaskLead 与 Worker 的思考设置不因 Main 配置操作而改变

### Requirement: Reasoning-capable model configuration reaches the selected protocol

用户已确认支持 Thinking 的接入模型 SHALL 正确声明思考能力，使 Main 可选择有效档位。系统 MUST 通过所选协议实际传递档位对应的思考参数；Anthropic Messages、OpenAI Chat Completions 和 OpenAI Responses SHALL 复用已有 SDK 的协议映射。验收 MUST 包含实际请求参数与成功响应，不能仅依赖控件出现或替换 SDK 调用的测试。

#### Scenario: Use thinking with the configured example model
- **WHEN** 用户启动使用已确认支持 Thinking 的示例模型的工作台
- **THEN** Main 设置返回有效的可选档位，已保存的低或高思考档位不会因启动器错误声明而变成 off

#### Scenario: Switch levels across supported protocols
- **WHEN** Main 通过 Anthropic Messages、OpenAI Chat Completions 或 Responses，从空闲状态依次以不同有效档位启动调用
- **THEN** 实际请求包含各协议对应的 Thinking 参数，参数随档位变化，成功响应仍返回所属会话
- **AND** 凭据和私有推理不进入公开验证输出
