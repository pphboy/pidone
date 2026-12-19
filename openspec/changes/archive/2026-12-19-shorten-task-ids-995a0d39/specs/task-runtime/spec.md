# Spec Delta

## MODIFIED Requirements

### Requirement: Semantic task identity comes from the reviewed change

对新规划草稿，系统 MUST 在范围确认后、创建 OpenSpec change 前校验 Main 提供的简短英文动作短语。短语首段为小写英文字母，后接至少一个小写字母或数字组成的词段，单连字符分隔，总长含连字符最多 32 个 ASCII 字符。系统 SHALL 生成 6 位小写十六进制随机尾码，使用 `<动作短语>-<尾码>` 作为真实 Change Name。仅在当前提案获准创建时，系统 SHALL 用 `T-` 加完整已审 Change Name 作为真实 Task ID。提案版本身份独立，不以标题或会话名推算标识。新限制 MUST NOT 改变已准备的合法旧名称及其绑定。

#### Scenario: Carry a name through creation and delivery
- **WHEN** 范围获确认，Main 以 `fix-chat-sidebar-focus` 准备草稿，系统分配尾码 `ce5814`
- **THEN** 草稿和相应评审均绑定 `fix-chat-sidebar-focus-ce5814`，提案确认前没有正式 Task 或任务工作区
- **AND** 确认成功后任务记录、任务链接、工作区及导出根目录使用 `T-fix-chat-sidebar-focus-ce5814`，工作区 Change 与带日期前缀的归档使用同一完整变更名

#### Scenario: Accept a phrase at the limit
- **WHEN** 已确认范围的新草稿使用 32 字符的 `restore-project-sidebar-on-login`
- **THEN** 短语完整保留，Change Name 共 39 字符，提案确认后 Task ID 共 41 字符

#### Scenario: Refuse invalid names before creating a directory
- **WHEN** 新草稿缺少短语，或短语含路径分隔符、空白、连续连字符、超过 32 字符（如 33 字符的 `restore-project-sidebar-on-switch`）或不符合单一路径段格式
- **THEN** 系统给出可纠正的输入错误，不创建该草稿、工作区或任务，不截断输入或静默退回随机命名
- **AND** 发布其他会话、范围或未准备的名称不能取得有效提案

#### Scenario: Keep a reviewed eight-digit name
- **WHEN** 用户确认升级前仍有效的提案，其已审名称为 `hide-change-name-align-task-header-icons-398e9a4f`
- **THEN** 仍使用该名称和 `T-hide-change-name-align-task-header-icons-398e9a4f`，不因原短语超过 32 字符或尾码有 8 位而拒绝、换名或改按提案编号派生
