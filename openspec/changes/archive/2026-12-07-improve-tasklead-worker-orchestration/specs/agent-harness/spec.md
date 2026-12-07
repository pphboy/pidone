# Spec Delta

## ADDED Requirements

### Requirement: Default TaskLead selects Worker assignments from outstanding acceptance criteria

默认 TaskLead SHALL 从当前目标、实际 TODO 和已核实的证据中优先选择会影响后续交付的缺口。对可并行的就绪分工，TaskLead SHALL 组织同批执行，在每项说明中引用对应 TODO 的编号或原文、具体缺口和完成证据。分工 SHOULD 让同一 Worker 在既定写入范围内完成必要的实现、修复和定向复测。

#### Scenario: Review a candidate while collecting independent baseline evidence
- **WHEN** 已知一次生产控件审查会决定当前候选是否需要修改，另有固定基线的核对可独立执行，两项的写入范围互不冲突且具备并发容量
- **THEN** TaskLead 将审查和基线核对并行委派，两项分别给出可核对的产物
- **AND** 将依赖审查结论的最终全量验收留到候选确定后安排

#### Scenario: Keep a repair and its targeted verification together
- **WHEN** 某条 TODO 只缺一个可复现行为，定位、修复和定向复测都在同一分工的授权及写入范围内
- **THEN** TaskLead 为该 Worker 一并交代预期行为、适用的修复范围和复测证据
- **AND** 若已知修复必须修改另一分工拥有的文件，TaskLead 协调写入归属后再安排修改

### Requirement: Default TaskLead reconciles Worker results before commissioning more work

默认 TaskLead SHALL 按原 TODO 和适用版本复核分工结果，证据足够时勾选该项，部分完成时只委派尚缺的工作。TaskLead SHALL 在会改变候选的已知事项得到判定后，针对确定的候选版本组织独立的最终验证。正式整合和整合后的验证沿用既有交付条件。

#### Scenario: A partial result narrows the next assignment
- **WHEN** Worker 已给出某条 TODO 的部分有效证据，另有一个行为尚未覆盖
- **THEN** TaskLead 保持该项未勾选，沿用已核实部分，仅为剩余行为安排工作
- **AND** 补回的证据与原有证据共同满足该 TODO 时，TaskLead 在权威清单上勾选它

#### Scenario: Choose final checks for the actual candidate
- **WHEN** 审查确认需要改代码，或确认当前候选已满足本次审查条件
- **THEN** 需要改代码时，TaskLead 先组织修复与定向复测，再对修复后的候选安排最终验证
- **AND** 可以沿用当前候选时，TaskLead 复用该目标和版本上仍适用的成功证据，并行安排缺失且可独立执行的检查
