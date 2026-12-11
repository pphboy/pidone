# Spec Delta

## MODIFIED Requirements

### Requirement: Model configuration is durable and shared across projects

系统 SHALL 为同一台机器、同一用户维护一份 PiDone 模型配置，包含模型库、默认模型及 Main、TaskLead、Worker 的可选覆盖。配置 SHALL 独立于项目及其任务数据目录，刷新、正常重启和打开另一项目后继续有效。一次修改 SHALL 完整生效或明确失败；同一服务不同项目 Runtime 或 Tab 并发修改时 MUST NOT 静默覆盖其他已提交修改。无效引用、过期修改和写入失败 SHALL 保留此前配置，不通过自动重试覆盖较新内容。

#### Scenario: Configure once and use another project
- **WHEN** 用户在项目 A 保存默认模型，随后打开同一用户的项目 B，或正常重启 PiDone 服务后重新打开这两个项目
- **THEN** 两个项目读取同一份模型库、默认模型和角色覆盖，无需重新填写连接信息

#### Scenario: Reject an invalid or failed save
- **WHEN** 保存包含不存在的模型引用，或配置无法完整写入
- **THEN** 修改被明确拒绝，此前模型、角色分配和凭据保持有效

#### Scenario: Reject a stale concurrent edit
- **WHEN** 两个项目基于同一份配置编辑，项目 A 已先提交，项目 B 随后提交过期内容
- **THEN** B 得到配置已更新的明确反馈，其输入保留，A 的提交不被覆盖

#### Scenario: A project stops while another uses shared configuration
- **WHEN** A、B 在同一服务使用全局模型配置，用户停止 A 后在 B 读取配置或发起新调用
- **THEN** 全局模型配置与 B 的有效连接继续可用；停止 A 不关闭或重置 B 的资源，重新打开 A 后仍使用同一份当前用户级设置
