# Spec Delta

## ADDED Requirements

### Requirement: Default team inputs carry current facts and evidence references

默认 TaskLead 的任务启动及后台续接、默认 Worker 的分工输入 SHALL 包含执行所需的任务身份、当前目标版本、验收约束、工作区与材料引用、适用的控制和阻塞事实，并以带归属的索引提供既有结果与检查。MUST NOT 在每次输入中自动展开无关历史结果和检查输出。保留明确选定的 Skill 正文、分工内容、必要前置结果和可用的实际 TODO。

#### Scenario: Start and resume a task with evidence
- **WHEN** 默认 TaskLead 开始一个有真实计划的任务，随后在 Worker 写入复核、分工结算或中断恢复后续接
- **THEN** 首次任务输入保留实际计划与 TODO，续接可识别当前目标、已变分工、待复核写入和相关版本的证据状态
- **AND** 来源不确定时明确提示需要重新核对，不把未知版本或已过期的结果显示为当前通过

#### Scenario: Keep a Worker assignment self-contained
- **WHEN** Worker 依赖一项合法结果，另有独立分工产生了很长的输出
- **THEN** 输入提供本次分工、实际依赖结果、写入范围、交回约定及指定的材料，其他结果只给出可定位的索引
- **AND** 不复制其他成员私有对话、不删除显式委派的 Skill 正文、不改变模型和工具能力

### Requirement: Scoped evidence reads preserve existing consumers

TaskLead 和 Worker SHALL 能按本角色原有可见范围取得紧凑概览，并按本 Task 的结果或检查身份读取公开详情。结果应清楚区分当前、过期、未知、截断与不可用。查询 MUST 校验项目、Task、角色及目标归属，不改变任务、验证或分工状态。无参数 `read_scope` 及现有自定义角色包的原始输入契约 SHALL 继续可用。

#### Scenario: Open the exact failed check
- **WHEN** TaskLead 从索引选择一次失败检查，其后相同名称检查已在其他版本通过
- **THEN** 定向读取返回原检查的身份、目标版本、实际代码版本、结果和可公开输出，按实标明历史边界
- **AND** 选读一条不自动展开其他结果和日志，原有 TaskLead 读取仍能取得实际 TODO、分工状态与 Worker Skill 候选

#### Scenario: Reject foreign or unavailable evidence
- **WHEN** 调用方选取其他任务、项目或本角色不可用的资料，或索引对应记录已失效
- **THEN** 返回不可取得的明确结果，不暴露其他任务内容，不自动改读同名记录，不触发工程操作

#### Scenario: Keep legacy and mixed configurations usable
- **WHEN** 自定义 TaskLead 向默认 Worker 分派工作，或默认 TaskLead 使用自定义 Worker
- **THEN** 各角色按各自实际选定的包接收输入，自定义包仍收到既有字段和内容，空闲切换保持原有生效边界
- **AND** 两种角色的无参数读取都保持原角色的既有返回语义，包括已有的可见范围和截断边界
