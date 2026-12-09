# Task Runtime 规格增量

## ADDED Requirements

### Requirement: Task change reading is bound to its registered source

任务 Change 只读查询 MUST 以当前项目内该 Task 记录的工作区与实际 Change 根为来源。已归档时 SHALL 使用该 Task 的实际归档位置。客户端只传归属标识和 Change 相对路径，不选择任意磁盘根。系统 MUST 限制在该根内的允许内容，拒绝越界、符号链接、非普通文件及受保护内容，保留本机访问限制。预览 MUST NOT 修改文件、执行任务或回退到其他来源。

#### Scenario: Read during execution and after archival
- **WHEN** 用户查看正在执行的 Task，随后从同一 Task 查看已交付的 Change
- **THEN** 系统分别读取已登记的工作区 Change 和实际归档 Change，包含各来源中可用的隐藏、嵌套及附加文件，不读取同名的其他 Task 或提案快照

#### Scenario: Do not cross ownership or protected file boundaries
- **WHEN** Task 或其 Change 不可用，或读取请求不属于该项目、越过 Change 根或涉及被保护内容
- **THEN** 返回不可用或拒绝结果，不公开受保护的路径或正文，不尝试其他根

## MODIFIED Requirements

### Requirement: Proposal review reads the exact associated change version

新 Task 提案 MUST 绑定发起会话、实际 Change 和选定原型的评审版本。读取和确认 SHALL 使用同一绑定。新提案快照 SHALL 包含 Change 根内允许列出的完整文件目录，包括 `.openspec.yaml`、嵌套及附加文件，并固定可预览内容；不支持、过大或读取失败时如实报告。审批校验、安装交接及待办来源 MUST 仍由实际 schema 与已审工件决定，不使用仅供预览的附加文件。旧快照 SHALL 仅显示已保存且允许读取的内容，不补读活目录。

#### Scenario: Reopen a historical proposal
- **WHEN** Main 发布修订版，或 Task 执行中更新待办和添加证据，用户刷新或回看已替换的提案
- **THEN** 历史提案仍读到原发布版本，不能用于创建；新提案显示其自身版本，Task 后续变动不改写任何历史评审正文
- **AND** 旧格式缺少完整目录时如实说明其保存范围，不从工作区或归档回填

#### Scenario: A wrong session or mismatched material cannot be reviewed
- **WHEN** 从无归属会话请求提案正文，或请求快照之外、不可读取或受保护的文件
- **THEN** 系统拒绝请求，不返回该文件或其他会话的原型内容

#### Scenario: Extra preview files do not change the approved plan
- **WHEN** 用户确认一个含非规划文件的当前提案
- **THEN** 只按既有规则验证并安装绑定的 schema 工件与元数据，额外文件的预览状态不改变待办、创建授权或执行调度
