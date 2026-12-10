# Spec Delta

## ADDED Requirements

### Requirement: Task surfaces share the task's cumulative execution time

工作台 SHALL 在看板任务卡、任务演进的任务标牌和共用任务详情展示同一 Task 的累计执行时长。任务卡与标牌 SHALL 使用紧凑时间；详情 SHALL 提供「累计执行时长」与「暂停不计」或对应翻译。有记录且仍在执行时 SHALL 随时间刷新；停止计时时 SHALL 显示服务端保存的值。计时更新 MUST NOT 改变任务归列、演进拓扑或当前取景。

#### Scenario: Inspect the same active Task from either work view
- **WHEN** 同一任务开始后台准备，用户从看板或任务演进打开共用详情
- **THEN** 三处指向同一 Task 的时长，统一到秒，不需要 Worker 开工才显示，并继续沿用当前状态文案与归列
- **AND** 切换入口、刷新或重连不重置时长或启动另一个累计过程

#### Scenario: Visible time follows the confirmed execution boundary
- **WHEN** Task 正在暂停、暂停、恢复后仍在排队、失败或已完成
- **THEN** 三处显示相同口径的已结算时长，不再增长；仅在 Task 实际恢复执行后接续增长
- **AND** 断线时不把推算持续当作已知执行，重连以最新服务端事实为准

#### Scenario: Timing data is absent
- **WHEN** Task 没有计时记录
- **THEN** 看板和任务演进不显示时长；详情对有明确尚未开始记录的新任务显示「尚未开始」，对无计时记录的旧任务显示「未记录」或相应翻译
- **AND** 不用零时长替代缺失数据，已开始但不足一秒的记录仍可显示为零秒

#### Scenario: Timing does not disturb reading and navigation
- **WHEN** 用户在桌面、窄屏或 Chat 并排下查看时长，或从演进标牌进入任务详情再关闭
- **THEN** 使用 A v2 的展示层次；状态及既有日志区域保留，详情入口、关闭回焦、视口位置和缩放不变
- **AND** 中英文均可读，无须只靠图标辨认含义，逐秒变化不抢占焦点或打断日志阅读
- **AND** 仅数字变化不触发新的历史读取或画布重排
