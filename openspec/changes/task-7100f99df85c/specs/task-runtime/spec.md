## ADDED Requirements

### Requirement: Semantic task identity comes from the reviewed change

对新规划草稿，系统 MUST 在范围确认后、创建 OpenSpec change 前校验 Main 提供的简短英文动作短语，以小写字母开头、按单连字符连接字母数字词段。系统 SHALL 生成 8 位小写十六进制尾码，使用 `<动作短语>-<尾码>` 作为真实 Change Name。仅在当前提案获准创建时，系统 SHALL 用 `T-` 加完整已审 Change Name 作为真实 Task ID。提案版本身份独立，不以标题或会话名推算标识。

#### Scenario: Carry a name through creation and delivery
- **WHEN** 范围获确认，Main 以 `fix-chat-sidebar-focus` 准备草稿，系统分配尾码 `ce581404`
- **THEN** 草稿和相应评审均绑定 `fix-chat-sidebar-focus-ce581404`，提案确认前没有正式 Task 或任务工作区
- **AND** 确认成功后任务记录、任务链接、工作区及导出根目录使用 `T-fix-chat-sidebar-focus-ce581404`，工作区 Change 与带日期前缀的归档使用同一完整变更名

#### Scenario: Refuse invalid names before creating a directory
- **WHEN** 新草稿缺少短语，或短语含路径分隔符、空白、连续连字符、超长内容或不符合单一路径段格式
- **THEN** 系统给出可纠正的输入错误，不创建该草稿、工作区或任务，不静默退回随机命名
- **AND** 发布其他会话、范围或未准备的名称不能取得有效提案

### Requirement: Preserve task identity without conflating proposals

系统 MUST 按所属项目和实际评审绑定区分候选、正式任务及其材料。相同短语的新任务 SHALL 使用不同尾码；完整名称或工作区有归属冲突时不得覆盖、串用或向错误任务交接。已有任务使用各自保存的 ID 和变更名；旧提案、链接和归档 SHALL 沿用原绑定和原有确认资格。重试、重启或已确认的目标修订不得重命名同一任务或迁移其目录。

#### Scenario: Reuse a phrase but not another task
- **WHEN** 两个独立候选使用同一动作短语，或受控条件下发生完整名称碰撞
- **THEN** 正常创建的两项任务可以分别定位；冲突在使用已有资源前被避开或明确拒绝，不覆盖任一任务、草稿、工作区或归档

#### Scenario: Retry the current review after editing a draft
- **WHEN** 同一草稿的提案重新发布，当前版本首次交接失败后重试成功，随后更新目标或重启
- **THEN** 旧版本不能创建，当前版本重试只产生一个任务且使用原定的一对标识，后续沿用同一份工作区与变更
- **AND** 原型交接及恢复、导出的提案和确认消息仅按实际归属关联，不把相同短语或被替换的提案当作已确认版本

#### Scenario: Read older records and confirm an eligible legacy proposal
- **WHEN** 用户打开旧链接、读取旧归档，或确认升级前仍有效的旧格式提案
- **THEN** 旧任务的两项独立标识维持原值，旧提案沿用原有 ID 派生及已审变更名，材料、任务详情和导出仍可按原身份定位
