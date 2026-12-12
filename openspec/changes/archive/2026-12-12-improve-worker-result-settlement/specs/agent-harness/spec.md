# Spec Delta

## ADDED Requirements

### Requirement: Default Workers report the outcome through the assignment tool

收到结构化 WorkItem 且结果提交工具可用时，默认 Worker SHALL 根据本项实际验收和产物，清理本项临时进程后单独使用 `submit_work_item_result` 交回状态和简短摘要。提交被拒绝时应根据反馈修正报告，受理后结束工作。MUST NOT 用完成自述代替缺失的必需证据或在受理后继续生成另一份报告。没有该工具的旧运行环境仍遵循既有结果契约。

#### Scenario: Submit the verified result
- **WHEN** Worker 完成分工修改及定向复测，已有必要证据
- **THEN** 单独提交 completed，摘要含可核对的改动、检查结果、产物引用和需要后续关注的事实，不附带大段源码或私有推理
- **AND** 受理后无需再次调用模型复述报告

#### Scenario: Correct a report without repeating the implementation
- **WHEN** 工具指出提交参数包含未支持的字段，原有成果和验证仍有效
- **THEN** Worker 在当前会话只修正报告并重新提交，既有工程操作不因格式问题重做

#### Scenario: A missing prerequisite or failing check
- **WHEN** 缺少决定、写入归属或前置产物，或范围内验收失败且无法修复
- **THEN** Worker 分别按 blocked 或 failed 提交实际原因及现有产物，不将未验证的目标报告为完成

#### Scenario: The runtime only supports text results
- **WHEN** Worker 收到带 resultSchema 的分工但运行环境没有结果提交工具
- **THEN** 按既有契约输出单个合法 JSON 对象，非结构化单项分工仍交回文本摘要
