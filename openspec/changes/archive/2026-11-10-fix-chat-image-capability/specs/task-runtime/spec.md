# Spec Delta

## MODIFIED Requirements

### Requirement: Chat materials reach the actual conversation agent

系统 SHALL 将文字和图片共同交给消息实际目标的 Main 或 TaskLead，图片 MUST 作为真实图片内容进入支持视觉的模型上下文，不能只传文件名。用户已确认支持图片的接入模型 MUST 被正确识别为支持图片，不得因应用内错误的纯文本能力声明而拒绝有效图片消息。文本和代码文件 SHALL 通过可读取的原文件引用供该 Agent 按需读取。消息在生成期间进入已有续接或指令通道时 MUST 保留同样的附件内容和归属。目标模型不支持图片时 SHALL 在接受该图片消息前明确拒绝；消息已接受后的模型调用失败 SHALL 按现有规则在原会话公开反馈。图片接入的验收 MUST 包含实际模型协议中的图片内容及成功响应，不能仅依据界面预览或替换模型调用的测试。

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

#### Scenario: Use images with the confirmed configured model
- **WHEN** 工作台使用用户已确认支持图片的接入模型启动，用户向使用该模型的 Main 或 Task Chat 发送符合既有限制的图片及说明
- **THEN** 消息通过图片能力校验，不因应用内错误声明而报告模型不支持图片
- **AND** 实际发往模型的请求包含可供模型读取的图片内容，成功回复回到该消息所属会话
