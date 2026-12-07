# Spec Delta

## ADDED Requirements

### Requirement: One delegation can run multiple ready Workers in the same Task

TaskLead SHALL 能通过现有委派入口一次提交一组 WorkItem，并得到逐项结果。Runtime MUST 在现有计划和目标版本校验通过后执行，仅调度所有前置项均已成功且写入范围可用的项。同一 Task 默认最多 3 个 Worker 同时占用执行槽位，初始化也占用槽位。任一项收尾并释放资源后 SHALL 立即调度可执行项。每个开工项使用独立会话、同一 Task 工作区及本项的 ThinkingLevel。

#### Scenario: Three independent Workers overlap
- **WHEN** 一次委派提交三个无依赖、路径互不冲突的 WorkItem，三个 Worker 均持续执行
- **THEN** 三个独立会话在首个 Worker 完成前均已开始执行，各自收到正确分工

#### Scenario: A dependent starts while an unrelated Worker is still running
- **WHEN** C 仅依赖 A，A、B 已同时运行且三个分工路径互不冲突
- **THEN** A 成功前 C 尚未启动；A 成功并释放槽位后，仍在运行的 B 不延迟 C 开工

#### Scenario: Refill a pool of three
- **WHEN** 同一 Task 有五个独立且路径互不冲突的分工，前三个都在运行
- **THEN** 后两项等待；任一项完成即可补入一个新 Worker，全程最多 3 个占位，各项只运行一次

### Requirement: Workers with conflicting or indeterminate write paths run exclusively where needed

Runtime MUST 在同一 Task 的所有委派间协调写入。两项声明同一文件、声明同一目录，或一项声明目录而另一项声明其后代路径时，构成冲突。仅拥有同一目录中不同文件的两项可以并行。无法可靠确定写入范围的项独占工作区。明确不冲突的 Ready 项 SHALL 可以越过暂时被路径阻塞的项。现有单项委派的输入和结果 SHALL 继续可用，其未声明的写入范围按独占处理。

#### Scenario: Conflicting writers do not stall independent paths
- **WHEN** A 拥有目录 src/form，B 要写 src/form/view.ts，C 只写 docs/usage.md
- **THEN** A 与 B 的执行区间不重叠，C 可以与其中一项同时运行
- **AND** 两项对同一文件使用等价路径声明时也互斥

#### Scenario: An assignment with unknown paths shares the Task limit
- **WHEN** 一个未声明路径的旧式单项委派与一组结构化委派进入同一 Task
- **THEN** 前者与任何其他 Worker 的执行区间不重叠，独占项结束后可执行项恢复调度

#### Scenario: A declared directory contains a write alias
- **WHEN** 开工前复检发现声明目录下有符号链接、多个硬链接指向的文件，或目录范围无法可靠核对
- **THEN** Runtime 让该分工独占工作区，范围明确且互不冲突的普通目录仍可并发

### Requirement: WorkItem outcomes preserve dependencies and Task lifecycle boundaries

Runtime MUST 在同一 Task 和目标版本内防止重复执行同一已认领 WorkItem ID，记录实际执行结果、错误或受阻原因。无效的依赖图 MUST 给出具体错误。失败项的传递下游 MUST 保持未启动，其他可执行项继续。暂停、目标更新和服务停止 SHALL 停止旧委派并清理在途执行。Worker 结果交给 TaskLead 复核，Task 完成仍须通过既有正式验证、整合与交付检查。

#### Scenario: Reject an invalid graph before starting work
- **WHEN** 一次提交含重复 ID、指向不存在项的依赖、自依赖或依赖环
- **THEN** Runtime 在启动这组 Worker 前报告相关 ID 和原因，TaskLead 可以修正后再提交

#### Scenario: A failed prerequisite does not stop an independent branch
- **WHEN** A 失败，C 依赖 A，D 依赖 C，还有其他独立项正在运行或等待槽位
- **THEN** A 的错误被保存，C、D 返回受阻原因且从未开工；独立项继续运行并可以使用释放的槽位
- **AND** 所有项得到结果后委派结束，TaskLead 能分别查到实际成功、失败及未启动项

#### Scenario: A normal Worker reply can report unfinished work
- **WHEN** Worker 会话正常结束，但最终报告失败或受阻，或者缺少有效的结构化状态和摘要
- **THEN** Runtime 保存该状态或结果无效的原因，释放槽位并阻止其下游开工
- **AND** 只有会话成功收尾且 Worker 提交合法的完成报告，才解锁该 WorkItem 的下游

#### Scenario: Repeated submission cannot start a second execution
- **WHEN** TaskLead 在同一目标版本再次提交已经认领过的 WorkItem ID，包括原执行刚完成的情况
- **THEN** Runtime 明确指出对应项已被认领或处理，不启动第二个 Worker

#### Scenario: Stop during a rolling dispatch
- **WHEN** 仍有项排队、初始化或执行时，Task 暂停、被停止以更新目标或服务关闭
- **THEN** 旧委派停止开工，中止在途执行且完成清理；等待项不会在停止后或新目标版本内自行启动

#### Scenario: A TaskLead reads saved outcomes after stopping
- **WHEN** 组调用被中止，TaskLead 在续接时读取当前目标的共享信息
- **THEN** TaskLead 能按 WorkItem ID 查到该 Task 当前目标版本的最新持久状态、可用执行 ID 及失败或受阻原因
- **AND** 仅有认领记录的项保留待核对的事实

#### Scenario: The last Worker completes
- **WHEN** 全部 WorkItem 返回成功但尚缺少当前整合版本的正式验收证据
- **THEN** TaskLead 获得逐项结果，Task 保持未交付并继续原有验证与交付流程
