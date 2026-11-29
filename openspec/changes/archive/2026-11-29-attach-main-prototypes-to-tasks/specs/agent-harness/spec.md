# Spec Delta

## MODIFIED Requirements

### Requirement: Main illustrates requirements and tests design choices in conversation

默认 Main Harness SHALL 引导 Main 在需求讨论中按实际内容按需生成图解或可试用的目录原型。需要用户看过或操作后才能决定时，Main SHALL 围绕当前一个决定提供有实际差异的方案，通过既有结构化提问接收选择或文字意见，再结合回答继续。需要修订时由 Main 修改会话中的原预览。用户决定按某个原型实施时，Main SHALL 在目标确认中引用选中的方案和版本。常规需求直接进入原有目标流程，无需询问是否做原型。实施授权继续遵循已有候选目标确认契约。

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
- **THEN** 前者的候选目标引用 B 的具体版本；后者直接整理修复目标，不询问是否跳过原型，也不带入 B

## ADDED Requirements

### Requirement: Agents express prototype intent in its source files

制作原型的角色 SHALL 使用小写 kebab-case 的 slug 和递增整数版本，按 index.html、style.css、可选 app.js 和按需 assets/ 组织文件。index.html 顶部最多 15 行注释说明版本、所属 Task、变更点与范围。核心区块、动作、适用状态和业务约束 SHALL 用有意义的标准 data-* 属性表达；具名函数及必要的行内注释说明校验、提示和状态流转。

#### Scenario: Read the design from the relevant file

- **WHEN** 设计包含登录失败和锁定态，实施者仅从 Task 进入已挂载的原型
- **THEN** index.html 的契约注释和 data-role、data-action、data-state、data-rule 可定位核心行为和支持的状态；app.js 的具名逻辑可核对锁定条件
- **AND** 可以通过 URL 状态参数或极简可折叠调试条切换设计覆盖的状态；样式调整可只读取 style.css

#### Scenario: Use only the files the prototype needs

- **WHEN** Main 在 Task 创建前制作只有布局的静态稿
- **THEN** 顶部契约可以注明“待关联”；挂载时更新为实际所属 Task。目录中只需入口和样式，无需空脚本、占位资源或额外描述文件
