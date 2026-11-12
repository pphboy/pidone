# Spec Delta

## ADDED Requirements

### Requirement: Task tags are durable project metadata

Task SHALL 支持有序的多个可选自定义标签，并在任务查询、项目快照、Main 的任务查询和公开任务更新中提供相同的已保存值。正常重启后标签 SHALL 保留，旧任务或未提供标签的新任务 SHALL 表示为空列表。系统 MUST NOT 为旧记录推断或批量补造分类。标签 SHALL 去除首尾空白、统一 Unicode 规范形式，并以不区分大小写的完整名称去重，保留首次出现的显示名称与顺序。输入 MUST 是至多 10 个字符串的列表，每个规范化名称为 1–40 个 Unicode 字符；空白名称、控制字符、非字符串和超限输入 MUST 在保存前整体拒绝，并保留原标签。

#### Scenario: Create and reopen a tagged task
- **WHEN** 用户确认 Main 提议的带多个标签的目标，随后刷新页面或正常重启 Server
- **THEN** 同一 Task 的已保存标签及其顺序仍可查询，各公开读取位置提供一致内容

#### Scenario: Open an existing task without tags
- **WHEN** 升级前已有 Task，或新目标没有提供标签
- **THEN** 查询返回空标签列表，原目标、执行状态、材料和交付记录继续可读
- **AND** 系统不因升级自动调用模型或修改旧任务分类

#### Scenario: Normalize repeated tag spellings
- **WHEN** Main 提供 ` 聊天 `、`UX`、`ux` 三个标签
- **THEN** 保存的有序标签为 `聊天`、`UX`，大小写变体不形成额外的标签身份

#### Scenario: Reject an invalid tag set atomically
- **WHEN** 标签集合包含空白名称、控制字符、非字符串或超限内容
- **THEN** 整次写入失败并返回具体原因，Task、候选目标及已保存标签均不被部分修改

### Requirement: Main maintains tags without changing task execution

Main SHALL 能在当前项目中创建带标签的候选目标，并响应用户明确要求，直接设置、增删或清空已有 Task 的标签。单独维护标签 SHALL 是任务元数据操作，无需创建工程 Task 或重新确认执行目标，且在任务待开始、运行、暂停、失败和完成时均可使用。该操作 MUST 保留 Task 身份、目标版本、执行状态、暂停原因、材料、工作区及交付证据，不暂停或恢复执行，不使既有暂停／继续授权失效。对象不存在或不属于当前项目时 MUST 拒绝；TaskLead 和 Worker 不因本变更获得 Main 的专用标签维护工具。

候选目标及目标变更 SHALL 允许省略标签；新 Task 省略时使用空列表，已有 Task 的目标更新省略时保留更新成功时的现有标签。显式空列表 SHALL 表示清空。目标变更中的显式标签替换 MUST 与既有目标更新一起成功后才生效；版本冲突、停止或工件更新失败时 SHALL 保留此前标签。

#### Scenario: Change tags on an active or completed task
- **WHEN** 用户通过 Main 要求把某个运行中或已完成 Task 的标签改为 `聊天`、`修复`
- **THEN** 该 Task 保存新标签，原执行、目标版本及已有交付证据保持原状，没有新的工程 Task 或执行确认步骤

#### Scenario: Maintain labels and resume in the same explicit request
- **WHEN** 用户明确要求给已暂停 Task 加标签并继续执行，Main 先完成标签维护再按原规则提交继续操作
- **THEN** 标签写入本身不使本次明确继续请求被误判为早于新的任务执行状态
- **AND** 单独要求改标签时，Task 仍保持暂停

#### Scenario: Preserve labels omitted by a goal update
- **WHEN** 已有 Task 的目标变更未提供标签，并按既有流程成功完成
- **THEN** 该 Task 保留当时已有的标签，不被旧摘要的缺省值清空

#### Scenario: Clear labels explicitly
- **WHEN** Main 按用户要求对某个 Task 显式提交空标签列表
- **THEN** Task 的标签清空，目标、状态及历史交付证据保持原状

#### Scenario: A goal update with replacement labels fails
- **WHEN** 包含新标签的目标变更遇到旧目标版本、工件更新失败或执行被停止
- **THEN** 原标签保留，不提前展示尚未生效的新分类

#### Scenario: Reject an unknown or foreign task
- **WHEN** Main 的标签维护操作引用当前项目中不存在的 Task
- **THEN** 系统拒绝该操作，不创建 Task，不修改其他项目或当前项目的记录

### Requirement: Main Harness automatically assigns reusable stable tags

默认 Main Harness SHALL 在整理新任务目标时，根据已理解的工作类型、模块或需求主题选择简短标签，通常提供 2–3 个，有明确依据才添加，信息不足时允许更少或不提供。Main SHALL 查询当前项目已有任务标签并优先复用同义的既有名称，避免为同类工作持续制造近义标签；运行状态和暂时进度 SHALL 继续由既有状态、阶段表达。分类方法 SHALL 归属所选 Main Harness，自定义 Harness SHALL 能改变分类习惯，应用 MUST NOT 用固定业务枚举或关键词分类器替代所选 Harness 的判断。

默认 Main Harness SHALL 在普通执行进展、暂停和完成时保留标签；实质目标变更时 SHALL 结合当前目标、标签及用户明确选择重新判断，并随目标摘要提供确有必要的调整。用户明确指定的名称及增删选择 SHALL 优先，后续普通处理 MUST NOT 自动改回此前分类。旧任务只在用户指定时补标，不进行后台重分类。

#### Scenario: Reuse known project categories for a new repair
- **WHEN** 项目已使用 `聊天` 和 `修复`，Main 整理“修复切换会话丢草稿”的新目标
- **THEN** 默认 Harness 复用适用的既有名称表达模块和工作类型，不另造同义的“Bug 修复”标签

#### Scenario: Respect an explicit user classification
- **WHEN** 用户明确要求保留某个自定义标签并移除另一个标签，随后任务继续产生普通执行进展
- **THEN** Main 遵循用户指定结果，后续进展、暂停或完成不自动还原被移除的标签

#### Scenario: A changed goal needs a different classification
- **WHEN** Main 整理实质变化后的目标，已有标签不再完整表达新的工作主题
- **THEN** Main 读取当前标签，结合用户已明确的选择提供必要调整，省略标签则表示继续保留
- **AND** 新分类随既有目标变更成功后生效

#### Scenario: Use a custom Main Harness classification method
- **WHEN** 用户选择有效的自定义 Main Harness，该 Harness 使用与默认示例不同的分类词汇
- **THEN** 合法自定义标签可以保存和查询，应用不强制追加默认的工作类型或模块名称
