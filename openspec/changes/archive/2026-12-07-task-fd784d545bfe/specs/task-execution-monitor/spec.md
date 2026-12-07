# Task Execution Monitor Delta

## MODIFIED Requirements

### Requirement: Task run details are accessed through a single dialog

TaskDetails SHALL 在「团队」页的执行日志标题旁仅提供一个纯文字「运行详情」入口；打开前不显示或预取用量及资料分区。点击 SHALL 打开既有 Dialog，不替换日志。弹窗保持既有布局，默认打开「Token 用量」，另提供「执行与交付」和「使用的资料」。沿用既有 Token 统计口径、覆盖与精确值、Agent 上下文、步骤耗时、公开执行记录及交付证据，不改验收判定。固定文案 SHALL 提供简中与英文。

#### Scenario: Switch panels and return focus
- **WHEN** 用户在团队页打开运行详情、通过键盘切页、再关闭或按 Escape
- **THEN** 弹窗宽度在切页和空态间不变，最大 1000 CSS px 且两侧各留至少 16px，在 360px 下无横向溢出
- **AND** 关闭仅退出此窗口，焦点回到入口，原成员条位置、日志筛选、展开和阅读位置保留

#### Scenario: Distinguish unavailable and absent data
- **WHEN** 分区加载、查询失败、或成功但没有记录
- **THEN** 分别显示对应状态；记忆与 Skills 的读取失败互不影响，不以零或通过代替缺失的执行证据
