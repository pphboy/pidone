# Spec Delta

## ADDED Requirements

### Requirement: Main authors initial changes after scope review

默认 Main SHALL 对新实施需求开展 Explore，根据项目现状整理本轮变更、边界与必要的任务拆分，仅澄清会影响结果的决策。在当前范围获明确确认后，Main SHALL 为每个候选 Task 按项目 schema 亲自编写或修订实际 OpenSpec 规划工件，核对规格与可验证 TODO，再发布对应提案。Main SHALL 在会话所属的候选规划区内完成这些工作。角色职责 SHALL 由 Harness package 维护。

#### Scenario: Start discovery from a project change request
- **WHEN** 用户在 Main Chat 提出修改项目的需求或明确要求探索该需求
- **THEN** Main 调查项目、按需澄清并给出范围供用户审阅
- **AND** 范围清楚的小需求可直接总结，普通事实查询及现有服务操作按各自契约处理

#### Scenario: Author the proposal before creating a task
- **WHEN** 用户通过范围卡授权拟提案
- **THEN** Main 编写当前 schema 所需的工件和有内容的可验证 TODO，并发布该 change 的提案
- **AND** 仅采用与该提案相关且已选定的原型版本，工程实施由确认后的 Task 团队负责

#### Scenario: Keep or reconsider a reviewed scope
- **WHEN** 用户在第二轮修改提案中已确认范围内的细节
- **THEN** Main 修订并发布新的提案版本，供用户重新审阅
- **AND** 需求超出已确认范围时，Main 重新提交范围供用户审阅，再为新范围拟提案

## RENAMED Requirements

- FROM: `### Requirement: TaskLead authors the plan before delegating implementation`
- TO: `### Requirement: TaskLead verifies the plan before delegating implementation`

## MODIFIED Requirements

### Requirement: TaskLead verifies the plan before delegating implementation

默认 TaskLead SHALL 接收 Main 交接的已确认目标、验收条件、材料和已评审的 OpenSpec 计划。首次实施委派前，TaskLead MUST 在 Task Worktree 读回真实工件与可追踪 TODO，核对其覆盖已确认目标且有验证方式，据此组织 Workers 实现、测试和修复。计划粒度随实际工作调整，已确认范围内的正常委派自动继续。已有 Task 的计划补齐、续接修订和经确认的目标更新由 TaskLead 处理。

#### Scenario: Plan a multi-part change
- **WHEN** 用户从有效提案创建一个涉及多个可独立验收行为的 Task
- **THEN** TaskLead 读取由 Main 写好的计划及 TODO，并按实际清单委派实施
- **AND** Worker 的分工有可追溯的计划依据，Worker 发现范围或计划缺口时将事实交回 TaskLead

#### Scenario: Continue from an existing plan
- **WHEN** 同一 Task 续接时已有计划和部分验证结果
- **THEN** TaskLead 读取计划并按当前目标与证据复核，亲自修订有差异的部分，沿用仍然适用的任务项和成果

#### Scenario: Revise a confirmed goal
- **WHEN** Main 将用户已确认的目标变更交给同一 TaskLead
- **THEN** TaskLead 亲自更新受影响的规划工件并提交校验，Worker 依照生效的新计划继续实施

### Requirement: Main illustrates requirements and tests design choices in conversation

默认 Main Harness SHALL 引导 Main 在需求讨论中按实际内容按需生成图解或可试用的目录原型。需要用户看过或操作后才能决定时，Main SHALL 围绕当前一个决定提供有实际差异的方案，通过既有结构化提问接收选择或文字意见，再结合回答继续。需要修订时由 Main 修改会话中的原预览。用户决定按某个原型实施时，Main SHALL 在提案或目标变更确认中引用选中的方案和版本。常规需求无需询问是否做原型。实施授权遵循当前新 Task 或目标变更的确认契约。

#### Scenario: Explain with a single diagram
- **WHEN** 用户请 Main 画出当前项目从确认目标到交付的流程
- **THEN** Main 根据已查明的项目事实生成可看的图，并在当前对话说明相关内容
- **AND** 单纯看图无需选择方案、编辑图形、安装额外 Skill 或创建 Task

#### Scenario: Ask a question whose answer benefits from trying alternatives
- **WHEN** 用户想比较两种任务详情布局，希望亲自试过查看日志和返回列表的操作再决定
- **THEN** Main 提供体现两种行为差异的可操作原型，用一个与这些方案对应的问题询问用户
- **AND** 用户可以选一个方案并补充理由，也可以完全用自己的话回答

#### Scenario: Continue from the answer at the right level
- **WHEN** 用户选 B，或提出“保留 A 的抽屉，但默认展示日志”
- **THEN** Main 对单纯选择作简短确认，对具体改动修订原预览并说明变化，有新的决定需要用户参与时再提问
- **AND** 这些沟通本身不修改项目源码、启动实施团队或发布正式交付

#### Scenario: Use a discussion prototype only when it informs this goal
- **WHEN** 用户明确要求“按刚才的 B 做”，或在同一会话提出与 B 无关的修复
- **THEN** 前者的提案引用 B 的具体版本；后者按通常范围评审流程处理，无需询问是否跳过原型，也不带入 B
