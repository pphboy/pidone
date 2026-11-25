## ADDED Requirements

### Requirement: Board header shows the current project active Worker total
看板 Header SHALL 在任务统计组内单独显示当前项目实际执行的 Worker 头像与总数，按执行身份去重，不受筛选影响，不添加独立状态条或常驻说明句。数字 SHALL 有提示与可访问名称；确认空闲显示 0，无法确认显示「—」，不展示过期头像。

#### Scenario: Project Worker execution changes
- **WHEN** 当前项目多个 Worker 并行，包含同名的不同执行身份，且任务被搜索或标签筛选隐藏
- **THEN** 总数实时包含全部实际执行的 Worker，不包含排队、空闲、等待用户、暂停、结束、Main 或 TaskLead

#### Scenario: Activity available and unavailable
- **WHEN** 最后一位 Worker 结束、连接随后中断并重新同步
- **THEN** 分别显示 0、「—」以及重新确认的项目实际总数

### Requirement: Board header fits and reacts with real Worker avatars
看板 Header SHALL 按可用宽度尽量展示完整的真实 Worker 头像，优先保留搜索、任务演进和真实总数。头像变化 MUST 由实际活动或尺寸变化触发，不轮播；真实公开输出的反馈 SHALL 尊重减少动态效果偏好。

#### Scenario: Header width changes
- **WHEN** 在桌面使用侧栏压缩看板，或在 360px 窄屏打开看板
- **THEN** 头像按实际可用宽度增减，不显示半张头像，不挤走控件或撑出屏幕，总数仍包含隐藏 Worker

#### Scenario: Worker emits public output
- **WHEN** 已可见 Worker 产生新公开输出
- **THEN** 该头像原位轻弹，不调序
- **WHEN** 未可见 Worker 产生新公开输出且有头像位
- **THEN** 它滑到首位再轻弹，末位让出，而总数不变；减少动态效果时直接换位
