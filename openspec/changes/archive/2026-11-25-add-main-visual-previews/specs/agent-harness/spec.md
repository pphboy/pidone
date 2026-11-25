# Spec Delta

## ADDED Requirements

### Requirement: Main illustrates requirements and tests design choices in conversation

默认 Main Harness SHALL 引导 Main 在需求讨论中按实际内容生成图解或可试用的 HTML 原型。需要用户看过或操作后才能决定时，Main SHALL 围绕当前一个决定提供有实际差异的方案，通过既有结构化提问接收选择或文字意见，再结合回答继续。需要修订时由 Main 修改会话中的原预览。此能力属于 Main 的基础沟通方法，实施授权继续遵循已有候选目标确认契约。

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
