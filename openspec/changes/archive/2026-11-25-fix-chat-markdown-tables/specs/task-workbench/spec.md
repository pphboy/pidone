# Spec Delta

## ADDED Requirements

### Requirement: Chat message bodies render Markdown pipe tables

Main 和 Task Chat 的普通消息正文 SHALL 将符合 GFM 竖线表格语法的内容呈现为带表头和单元格的表格。流式回复与已保存的消息 SHALL 对相同正文使用一致的表格语义。

#### Scenario: Read a pipe table in conversation history

- **WHEN** 用户打开包含两列表格的聊天消息，表头为“项目”和“状态”，数据行为“构建”和“通过”
- **THEN** 用户能读到一张两列的表格，“构建”位于“项目”列，“通过”位于“状态”列，分隔行不显示为数据

#### Scenario: Read a table across streamed fragments and reload

- **WHEN** 表头、匹配的分隔行和数据行分多次到达，流式回复仍在生成
- **THEN** 已构成合法表格的内容在当前回复中显示为表格，后续数据行按顺序出现在对应列中
- **AND** 回复结束后刷新会话，表头及各单元格内容与流式回复完成时一致

#### Scenario: Read literal pipes in prose and code

- **WHEN** 消息含有普通段落“输入 A | B”以及围栏代码块中的竖线表格示例
- **THEN** 段落保留字面竖线，代码块保留示例原文，两处均不生成表格
