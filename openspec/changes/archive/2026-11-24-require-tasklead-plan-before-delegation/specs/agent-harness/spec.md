# Spec Delta

## ADDED Requirements

### Requirement: TaskLead authors the plan before delegating implementation

默认 TaskLead SHALL 接收 Main 交接的已确认目标、验收条件和材料，亲自在当前 Task 工作区阅读现状并编写或修订当前 schema 适用的规划工件。首次实施委派前，TaskLead MUST 读回可追踪 TODO 并核对其覆盖已确认目标、每项有验证方式。规划由 TaskLead 负责，实施、测试和修复由 Worker 按具体分工执行。计划粒度随实际工作调整，已确认范围内的正常委派自动继续。

#### Scenario: Plan a multi-part change
- **WHEN** 用户确认涉及多个可独立验收行为的目标，工作区只有 change 骨架
- **THEN** 公开执行记录表明 TaskLead 先阅读材料、亲自写入所需规格与尚待完成的检查项，随后按实际清单委派实现
- **AND** Worker 的分工引用已计划的工作，Worker 发现范围或计划缺口时将事实交回 TaskLead

#### Scenario: Continue from an existing plan
- **WHEN** 同一 Task 续接时已有计划和部分验证结果
- **THEN** TaskLead 读取计划并按当前目标与证据复核，亲自修订有差异的部分，沿用仍然适用的任务项和成果

#### Scenario: Revise a confirmed goal
- **WHEN** Main 将用户已确认的目标变更交给同一 TaskLead
- **THEN** TaskLead 亲自更新受影响的规划工件并提交校验，Worker 依照生效的新计划继续实施
