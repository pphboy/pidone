# Spec Delta

## ADDED Requirements

### Requirement: Suggest a name for one Main conversation on demand

系统 SHALL 仅在用户主动请求时，为当前项目内可访问的指定 Main 会话生成候选（含历史及已手动命名的会话）。仅用限长的首条普通公开用户正文；由服务端按请求时有效的 Main 模型配置独立生成一次与正文语言一致的简短主题名，计入可归属用量。MUST NOT 展开附件、Skill 正文或传送后续消息、回复、工具内容与私有数据；不得开启对话轮次、自动重试或改写名称。候选经既有改名动作确认后按手动名保存。

#### Scenario: Read just the selected Main conversation's first public request
- **WHEN** 用户为历史 Main 请求候选，该会话已手动命名，首问有正文，且有附件、后续消息或结构化确认卡
- **THEN** 服务端只用该会话首条普通用户消息的有界正文发起一次模型请求，忽略结构化确认；仅在有已确认的前缀资料时跳过对应 Skill 引用，不误删未确认文字
- **AND** 响应只返回通过校验的候选，不插入消息，不改变名称、会话活动时间、回复状态或任务；已确认改名沿用既有持久化规则

#### Scenario: Reject unavailable input or unusable output without a write
- **WHEN** 请求指定不可访问、其他项目或 Task 会话，首问没有可用正文，或者模型配置不可用、请求失败、超时或输出不合格
- **THEN** 不可访问、Task 或无正文时不调用模型；失败时返回可辨认的反馈，不自动重试，不写入名称

#### Scenario: Keep first-send automatic naming separate
- **WHEN** 新 Main 首问按既有规则自动命名，或者手动名已保存后还有后台结果返回
- **THEN** 首问命名的触发时点、取消、只尝试一次及手动名保护保持原样；不因浏览、刷新或后续消息补生成候选
