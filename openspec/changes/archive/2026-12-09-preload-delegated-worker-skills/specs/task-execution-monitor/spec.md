# Spec Delta

## MODIFIED Requirements

### Requirement: Used Skills show durable task-scoped evidence
运行详情 SHALL 仅记录归属于当前任务和具体 TaskLead／Worker 的三类证据：用户显式引用且正文实际传入、TaskLead 委派的正文实际传入 Worker、Agent 成功读取主说明。仅配置或可用、仅在工具参数中点名、未传入引用、失败读取及 Main 记录 SHALL 不计。证据表明资料已传入或被读取。运行详情 SHALL 按实际接收的 Worker 标明“TaskLead 委派传入”。公开分工摘要与系统生成的委派日志 SHALL 仅披露分工及所指定 Skill 的标识信息，主说明正文属于模型输入。

#### Scenario: Inspect persisted evidence
- **WHEN** 用户刷新后查看有证据的任务资料页签
- **THEN** Skill 按组默认折叠，摘要显示名称、来源、涉及人数和最近时间；展开显示按时间排列的成员、来源和时间

#### Scenario: No recorded usage
- **WHEN** 查看旧任务未采集数据或支持采集的新任务没有记录
- **THEN** 区分两个状态，不从设置或旧记录推断、不回填

#### Scenario: Attribute accepted materials to the receiving Worker
- **WHEN** TaskLead 为两个 Worker 分别发起委派，仅第一个 Worker 的 SDK 会话接受了带 A 正文的分工输入，随后该 Worker 的模型调用报错
- **THEN** 资料记录仍显示该 Worker、A 和“TaskLead 委派传入”，第二个 Worker 没有这一记录，用户引用和主动读取的历史来源仍按原意展示
- **AND** 同一输入的重复 ID 或重复事件只产生一条该 Skill 的委派传入记录

#### Scenario: Cancel before the SDK accepts the input
- **WHEN** Runtime 已读取指定的 Skill，但 Worker 会话在接受该输入前中止
- **THEN** 该 Worker 没有对应的委派传入记录，公开分工摘要与系统生成的委派日志中也没有附入该主说明正文
