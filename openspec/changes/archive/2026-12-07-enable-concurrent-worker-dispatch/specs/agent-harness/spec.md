# Spec Delta

## ADDED Requirements

### Requirement: TaskLead determines dependencies and ownership before delegation

默认 TaskLead SHALL 亲自基于已确认目标、OpenSpec TODO 和已提供的共享材料拆分 WorkItem。每项 SHALL 指明稳定 ID、目标、所依赖的 WorkItem ID、验收条件、拥有的文件或目录、预期产物，并选择本项 Worker 的名称和 ThinkingLevel。已有材料足以开工的分工 SHALL 一并委派；实际需要其他项产物的分工 SHALL 声明其前置项。Worker SHALL 在自己的会话中接收本项分工，按需读取共享上下文，只在分配范围内实施，并在结束组委派分工时报告明确的完成状态和摘要。

#### Scenario: Decompose a task with shared reference material
- **WHEN** TaskLead 读回 OpenSpec TODO，已提供的 PDD、SDD 和原型足以分别实现表单 A 与接口 B，使用 Mock 的表单测试 C 需要 A 的组件
- **THEN** TaskLead 在 Worker 启动前自行确定 A、B 可独立执行，C 仅依赖 A，并一次提交三个带有各自写入范围和交付证据要求的分工
- **AND** 三项工作均引用同一 Task 的材料，Worker 无需为 TaskLead 判断依赖或批准分工

#### Scenario: Coordinate a shared write
- **WHEN** 两项实施都需要修改同一依赖清单、锁文件或统一导出文件
- **THEN** TaskLead 指定单一修改者，或在两个分工中如实列出重叠路径供 Runtime 串行安排
- **AND** Worker 执行中发现必须写入分配范围外的文件时，将本项报告为受阻，把所需路径和原因交回 TaskLead 调整后续分工
