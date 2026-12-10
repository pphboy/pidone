# Spec Delta

## ADDED Requirements

### Requirement: Task execution time follows the authoritative running state

系统 SHALL 按同一 Task 记录处于 `running` 的累计时长。从后台开始准备、进入 `running` 时计起，离开 `running` 时停止；创建确认、排队及暂停不计。再次进入 `running` SHALL 接续累计而非重置。计时 MUST NOT 改变任务状态、调度、交付判定或执行额度。

#### Scenario: Background preparation starts before implementation
- **WHEN** 正式 Task 进入 `running` 并开始后台准备，而第一个 Worker 尚未开工
- **THEN** 时长已开始累计，不因界面仍把它列在「待开始」而延后
- **AND** 创建确认过程及此前的排队不计入

#### Scenario: A running task waits or uses multiple Workers
- **WHEN** Task 保持 `running`，其中包含等待答复或多个 Worker 并行的时段
- **THEN** 该时段按 Task 自身经过时间只计一次，不因等待暂停或因并行叠加

#### Scenario: Pause and resume preserve the previous total
- **WHEN** 正在执行的 Task 进入「正在暂停」，之后完成暂停、收到继续执行授权并重新排队
- **THEN** 从进入「正在暂停」起停表，停止清理、暂停及恢复排队的时间不计
- **AND** 只有重新进入 `running` 时才接着累加，即使该次执行采用了更新后的目标

#### Scenario: Failure and completion settle the active interval
- **WHEN** Task 从 `running` 转入失败或正式完成
- **THEN** 保留截至该状态转换的累计值，之后保持不变，除非既有流程明确授权该 Task 再次执行

### Requirement: Task execution time preserves only known running intervals

服务端 SHALL 持久保存 Task 计时。刷新、重连或服务重启 MUST NOT 重置或重复计入已记录时段。正常关闭 SHALL 结算到停止本次执行的边界；异常退出只保留最近已确认的执行时长，停机及重启后的暂停不计。旧任务无记录时 MUST NOT 用通用时间戳、日志或其他代理指标推算旧时长。

#### Scenario: Normal shutdown settles and preserves recorded time
- **WHEN** 服务正常关闭并停止仍在 `running` 的 Task，之后重新启动
- **THEN** 累计值截至停服时的执行停止边界，已结算的部分只保存一次
- **AND** 既有中断恢复规则仍适用，不自动恢复 Task，不计停机期间

#### Scenario: Interrupted execution recovers the most recent confirmed record
- **WHEN** Task 正在 `running` 而服务异常退出，之后打开同一数据目录
- **THEN** 只保留上次已确认并保存的累计值，未确认的运行尾段不按重启时间补算
- **AND** 明确恢复后仅从新一段 `running` 起继续累计

#### Scenario: Existing records lack timing evidence
- **WHEN** 旧 Task 没有计时记录，或新 Task 尚未进入过 `running`
- **THEN** 提供足够的事实区分「未记录」和「尚未开始」，不把任一种当作实际记录的零时长
- **AND** 旧 Task 后续执行时只累计新记录的时段
