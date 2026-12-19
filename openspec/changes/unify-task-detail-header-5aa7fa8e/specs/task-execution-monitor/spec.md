# Spec Delta

## MODIFIED Requirements

### Requirement: Task run details are accessed through a single dialog

TaskDetails SHALL 在任务顶部累计运行时长旁仅提供一个纯波形图标的「运行详情」任务级入口，任务、团队、验收及正文阅读时均可用；打开前除可见团队轻量摘要外不显示或预取用量及资料分区。激活 SHALL 打开既有 Dialog，不替换任务内容、日志或验收。弹窗保持既有布局，顶部入口默认打开「Token 用量」，另提供「执行与交付」和「使用的资料」。Worker 主体 SHALL 在同一弹窗的「执行与交付」定位所选执行，按需读取完整公开分工和该执行明细。沿用既有 Token 统计口径、覆盖与精确值、Agent 上下文、步骤耗时、公开执行记录及交付证据，不改验收判定。固定文案 SHALL 提供简中与英文。

#### Scenario: Identify the single task-level action
- **WHEN** 用户在任一页签查看时长，包括「尚未开始」或「未记录」，悬停或聚焦旁边的波形按钮
- **THEN** 入口具有对应语言的「运行详情」可访问名称和提示、可见键盘焦点及足够的点按热区，不并排显示按钮文字；可用键盘、鼠标或触屏单独打开，不与计时说明混淆

#### Scenario: Switch panels and return focus
- **WHEN** 用户在任务、团队或验收页，包括已打开目标、资料或日志正文时，打开运行详情、通过键盘切页、再关闭或按 Escape
- **THEN** 弹窗宽度在切页和空态间不变，最大 1000 CSS px 且两侧各留至少 16px，在 360px 下无横向溢出
- **AND** 关闭仅退出此窗口，焦点回到实际触发入口；原页签、所选资料或记录、成员列表位置、日志筛选、展开和阅读位置保留，验收版本及对话状态不被重置

#### Scenario: Distinguish unavailable and absent data
- **WHEN** 分区加载、查询失败、或成功但没有记录
- **THEN** 分别显示对应状态；记忆与 Skills 的读取失败互不影响，不以零或通过代替缺失的执行证据
