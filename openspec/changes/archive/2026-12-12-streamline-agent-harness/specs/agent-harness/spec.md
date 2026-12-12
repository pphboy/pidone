# Spec Delta

## MODIFIED Requirements

### Requirement: Default TaskLead selects Worker assignments from outstanding acceptance criteria

默认 TaskLead SHALL 从当前目标、实际 TODO 和已核实的证据中优先选择会影响后续交付的缺口。对可并行的就绪分工，TaskLead SHALL 组织同批执行，在每项说明中引用对应 TODO 的编号或原文、具体缺口和完成证据。局部修改在同一写入范围内可完成时，默认 TaskLead SHALL 优先由同一 Worker 负责实现、必要修复和定向复测。拆出串行分工时须指出真实依赖、写入冲突或独立验收需要。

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

#### Scenario: A local fix needs only one engineering handoff
- **WHEN** 悬停提示定位及相关的定向浏览器断言可以由一个 Worker 在同一授权范围完成，项目无独立复核要求
- **THEN** 默认 TaskLead 组织一个包含实现、定向回归和必要修复的分工，保持计划读回、最终复核、正式整合与验收
- **AND** 单纯运行既定构建命令无需另起一名串行 Worker

#### Scenario: Distinct work really needs coordination
- **WHEN** 旧版截图尚未取得就会因修改界面而失效，文档可独立编写，最终验收依赖修正版
- **THEN** TaskLead 说明基线与实现的先后要求，安排独立文档与基线并行，最终验收在修正版就绪后执行

## ADDED Requirements

### Requirement: Thinking assignments reflect the decision each Worker must make

默认 TaskLead SHALL 依据本次分工需要的判断选择有效 Thinking 档位。机械性文档同步或既定命令通常选 low，局部实现和已有测试扩展通常选 medium，复杂根因和跨模块决策可以选 high 或更高。偏离通常选档时在分工中简述额外判断或简化依据。系统 MUST 保留逐次委派选择与实际档位记录。

#### Scenario: Testing does not imply high effort
- **WHEN** 一项分工按已知步骤更新现有断言，另一项需定位无法稳定复现的跨模块回归
- **THEN** TaskLead 分别按实际判断难度选档，不因两项都涉及浏览器就统一选高档
- **AND** 用户不需要逐个批准，Runtime 不按关键词替换模型或覆盖选档

### Requirement: Default agents read missing evidence on demand

默认 TaskLead 和 Worker SHALL 使用本轮已经提供的事实，只为必要读回、缺失信息、状态变化或证据复核读取共享资料。首次委派前仍须核对实际 OpenSpec 工件和可追踪 TODO。不得仅凭摘要认定不可见的检查内容已经通过。

#### Scenario: A Worker has sufficient starting information
- **WHEN** 分工输入已有当前目标、工作区、写入范围、验收条件和所需前置结果
- **THEN** Worker 可直接检查相关文件，无需重复获取整份共享信息
- **AND** 遇到版本变化或缺失依据时，先读取相关最新事实再继续

#### Scenario: The lead resumes with a new failure
- **WHEN** TaskLead 收到一项失败结果或待复核写入，其余已核实工作仍适用
- **THEN** 核对变化、等待的后继与相关证据，按需取得具体结果或日志，仅处理剩余缺口

### Requirement: Verification work follows the actual candidate

默认团队 SHALL 区分上游交回所需的定向验证、候选检查和整合后验证，明确各自负责人、范围与时点。对同一目标、版本、环境与覆盖范围已经满足且仍有效的验证，应复用相应阶段的证据。普通工程结果 MUST NOT 替代正式检查、整合后复验或实际运行验收。

#### Scenario: A new candidate invalidates prior evidence
- **WHEN** 一个 Worker 通过定向验证后，兼容修复改变了候选版本
- **THEN** TaskLead 安排新候选所需检查，并保留整合版本独立复验，旧结果只能作为历史参考
- **AND** 同一版本较新的失败优先于旧成功，修正后按实际缺口复测

#### Scenario: Two teams verify concurrently
- **WHEN** 两个 Task 在同一主机并发运行支持自选端口的浏览器验收
- **THEN** 各自使用独立可核对的测试服务和输出位置，端口冲突时重新分配本项资源并重试受影响检查，不停止或复用另一任务的服务
