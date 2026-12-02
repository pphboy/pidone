## ADDED Requirements

### Requirement: Task run details are accessed through a single dialog
任务卡右侧详情底部 SHALL 仅提供一个「运行详情」入口；打开前不显示或预取用量及资料分区。弹窗默认打开「Token 用量」，另提供「执行与交付」和「使用的资料」，沿用既有 Token 统计口径、覆盖与精确值、Agent 上下文、步骤耗时、公开执行记录及交付证据，不改验收判定。固定文案 SHALL 提供简中与英文。

#### Scenario: Switch panels and return focus
- **WHEN** 用户打开运行详情、通过键盘切页、再关闭或按 Escape
- **THEN** 弹窗宽度在切页和空态间不变，最大 1000 CSS px 且两侧各留至少 16px，在 360px 下无横向溢出；关闭返回任务详情并恢复入口焦点

#### Scenario: Distinguish unavailable and absent data
- **WHEN** 分区加载、查询失败、或成功但没有记录
- **THEN** 分别显示对应状态；记忆与 Skills 的读取失败互不影响，不以零或通过代替缺失的执行证据

### Requirement: Used Skills show durable task-scoped evidence
运行详情 SHALL 仅记录归属于当前任务和具体 TaskLead／Worker 的用户显式引用 Skill 正文实际传入，或成功读取该 Skill 主说明的证据。仅配置或可用、未传入引用、失败读取及 Main 记录 SHALL 不计；证据不代表采纳。

#### Scenario: Inspect persisted evidence
- **WHEN** 用户刷新后查看有证据的任务资料页签
- **THEN** Skill 按组默认折叠，摘要显示名称、来源、涉及人数和最近时间；展开显示按时间排列的成员、来源和时间

#### Scenario: No recorded usage
- **WHEN** 查看旧任务未采集数据或支持采集的新任务没有记录
- **THEN** 区分两个状态，不从设置或旧记录推断、不回填
