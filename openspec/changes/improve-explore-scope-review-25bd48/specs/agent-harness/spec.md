# Spec Delta

## MODIFIED Requirements

### Requirement: Main authors initial changes after scope review

默认 Main SHALL 对新实施需求开展 Explore，根据项目现状整理本轮变更、边界与必要的任务拆分，仅澄清会影响结果的决策。发布范围卡时，默认 Main SHALL 先给出简短的 Markdown 主题标题和结论，再按实际需要用小节和短列表说明改动、排除项、验收方式及必要的任务拆分。简单需求不凑空章节。

在当前范围获明确确认后，Main SHALL 为每个候选 Task 按项目 schema 亲自编写或修订实际 OpenSpec 规划工件，核对规格与可验证 TODO，再发布对应提案。Main SHALL 在会话所属的候选规划区内完成这些工作。角色职责 SHALL 由 Harness package 维护。

默认 Main SHALL 把整合前能取得证据的实施、定向测试和准备工作列为非空 TODO。只有整合后才能验证的行为 MUST 保留在已确认验收条件及相应交付说明中，不能要求在允许整合前勾选这些行为。

#### Scenario: Start discovery from a project change request
- **WHEN** 用户在 Main Chat 提出修改项目的需求或明确要求探索该需求
- **THEN** Main 调查项目、按需澄清并给出范围供用户审阅
- **AND** 范围清楚的小需求可直接总结，普通事实查询及现有服务操作按各自契约处理

#### Scenario: Match the scope structure to the request
- **WHEN** 默认 Main 为包含多项规则、明确例外和验收要求的变更发布范围卡
- **THEN** 短标题和结论在前，相关规则用分节和列表组织，例外与验收要求可分别找到，不丢失已约定的限制
- **AND** 对只改一处的简单需求，短标题和简短结论即可说明范围时，不补无关事项或空的拆分清单

#### Scenario: Author the proposal before creating a task
- **WHEN** 用户通过范围卡授权拟提案
- **THEN** Main 编写当前 schema 所需的工件和有内容的可验证 TODO，并发布该 change 的提案
- **AND** 仅采用与该提案相关且已选定的原型版本，工程实施由确认后的 Task 团队负责

#### Scenario: Keep or reconsider a reviewed scope
- **WHEN** 用户在第二轮修改提案中已确认范围内的细节
- **THEN** Main 修订并发布新的提案版本，供用户重新审阅
- **AND** 需求超出已确认范围时，Main 重新提交范围供用户审阅，再为新范围拟提案

#### Scenario: A reviewed goal includes a live check after integration
- **WHEN** 用户要求修复按钮，并在整合后的服务上点击按钮确认结果
- **THEN** 可追踪 TODO 包含实现和整合前可做的定向验证，提案验收条件仍包含整合后在真实服务上的操作及预期结果
- **AND** 需要独立编写验收脚本时，可把脚本的编写和自测列为 TODO，脚本就绪不能证明整合后验收通过
