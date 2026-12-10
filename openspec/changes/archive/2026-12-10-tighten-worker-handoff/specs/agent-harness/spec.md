# Spec Delta

## MODIFIED Requirements

### Requirement: Default TaskLead selects Worker assignments from outstanding acceptance criteria

默认 TaskLead SHALL 从当前目标、实际 TODO 和已核实的证据中优先选择会影响后续交付的缺口。对可并行的就绪分工，TaskLead SHALL 组织同批执行，在每项说明中引用对应 TODO 的编号或原文、具体缺口和完成证据。分工 SHOULD 让同一 Worker 在既定写入范围内完成必要的实现、修复和定向复测。

对于有直接后继的分工，默认 TaskLead SHALL 在既有验收条件和预期产物中写清后继开工所需的产物及可核对的验证。TaskLead SHALL 为其余必需验证指明负责人和适用时点。若某项较广的验证确为后继开工的前提，委派 SHALL 说明该依赖。

#### Scenario: Review a candidate while collecting independent baseline evidence
- **WHEN** 已知一次生产控件审查会决定当前候选是否需要修改，另有固定基线的核对可独立执行，两项的写入范围互不冲突且具备并发容量
- **THEN** TaskLead 将审查和基线核对并行委派，两项分别给出可核对的产物
- **AND** 将依赖审查结论的最终全量验收留到候选确定后安排

#### Scenario: Keep a repair and its targeted verification together
- **WHEN** 某条 TODO 只缺一个可复现行为，定位、修复和定向复测都在同一分工的授权及写入范围内
- **THEN** TaskLead 为该 Worker 一并交代预期行为、适用的修复范围和复测证据
- **AND** 若已知修复必须修改另一分工拥有的文件，TaskLead 协调写入归属后再安排修改

#### Scenario: Bound the upstream assignment by its downstream needs
- **WHEN** 浏览器验收分工需要一处功能修复及其定向复测结果才能开工，任务交付还需要更广的最终回归
- **THEN** 上游委派列明具体修复产物和定向通过条件。整项最终回归由已明确的验证负责人对确定的候选版本执行

## ADDED Requirements

### Requirement: Default Worker hands off when assigned evidence is ready

有直接后继的 WorkItem 达成本项验收条件并取得对应证据时，默认 Worker SHALL 提交现有结构化完成结果并结束分工，交代产物、实际验证结果及其他待核对线索。若本项证据不足或实际结果受阻，Worker SHALL 继续处理范围内必需的缺口，或按既有失败或受阻语义交回。超出本项的检查由 TaskLead 根据已确认目标安排。

#### Scenario: Hand off a focused repair after its assigned checks pass
- **WHEN** 修复产物已就绪且当前版本通过约定的定向复测，另有完整回归由后继或 TaskLead 负责
- **THEN** Worker 交回完成摘要和可核对的证据并结束本项。该分工完成结算、后继其他依赖及写入条件满足后，后继正常开工
- **AND** 无关回归线索可随摘要交给 TaskLead，后续验证由原定负责人核对

#### Scenario: Preserve a genuine prerequisite failure
- **WHEN** 本项必需验证失败、证据已因相关改动失效，或收到会影响本项验收的失败证据
- **THEN** Worker 核对并处理范围内的缺口，或提交明确的失败或受阻原因。下游继续服从合法结算和写入占用

### Requirement: Default TaskLead reviews handoff blockers on a Worker review event

运行中的分工因既有写入复核事件续接 TaskLead 时，默认 TaskLead SHALL 核对该分工的交回条件、已有证据和实际等待者，决定继续等待哪项必要证据、推进哪些独立工作，或使用既有改派方式收束分工。TaskLead SHALL 按真实状态交代下一步，保持既有写入占用、依赖结算和正式交付门槛。

#### Scenario: Review a write before the upstream result settles
- **WHEN** TaskLead 收到一项运行中上游的首次写入复核，后继仍在等待
- **THEN** TaskLead 获取当前分工和验收事实。证据仍缺时，说明实际缺项。若后继等待的必要证据已具备且当前范围已偏离，核对是否应收束或改派，并按实际状态办理
- **AND** 只有实际结算和适用的写入条件解除等待。确认仍需等待时，TaskLead 结束本轮，沿用现有续接机制
