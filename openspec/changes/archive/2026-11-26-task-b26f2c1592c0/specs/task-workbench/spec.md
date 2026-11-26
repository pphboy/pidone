## ADDED Requirements

### Requirement: Completed column prioritizes recent formal deliveries

看板的已完成列 SHALL 按正式交付时间从新到旧排列。无搜索与标签筛选时，默认 SHALL 展示最近 5 条；超过 5 条时 SHALL 在同一列底部提供标明剩余条数的展开按钮，展开后在同一列显示其余任务并在列底提供收起按钮。按钮 SHALL 支持鼠标及键盘，窄屏仍可操作；展开的任务 SHALL 打开原任务详情，刷新 SHALL 恢复默认折叠。文字搜索、标签或两者组合 SHALL 覆盖所有未删除任务，并直接显示匹配项，不应用 5 条限制。展示规则 MUST NOT 改变归列、项目统计、任务数据或交付流程，也不得引入归档或设置入口。

#### Scenario: Show the five latest formal deliveries by default
- **WHEN** 无筛选时看板有不超过 5 条正式交付任务
- **THEN** 所有已完成任务均按正式交付时间倒序显示，没有展开按钮
- **WHEN** 另一个任务正式交付，使已完成任务超过 5 条
- **THEN** 新交付排在最前，只显示最新 5 条，列底显示准确的剩余条数；仅合入未正式交付的任务仍按既有规则归列

#### Scenario: Expand and collapse older tasks in place
- **WHEN** 用户用鼠标或键盘操作已完成列底按钮
- **THEN** 在同一列展开或收起其余任务，展开后能打开原详情，窄屏亦可操作
- **AND** 页面刷新后恢复默认折叠

#### Scenario: Find older tasks without expanding the column
- **WHEN** 用户输入文字、选择标签或同时使用两者，匹配默认折叠的旧任务
- **THEN** 匹配的旧任务直接出现，无需展开，项目完成统计不变
