## MODIFIED Requirements

### Requirement: Task details reserve visible space for logs

空间充足时，Task 详情 SHALL 保留默认展开的 Todos、默认折叠的 Worker Team 和默认展开的日志。Todos 或 Worker Team 内容增长时 MUST NOT 将已展开的日志区整体挤出可视区域；各部分内容 SHALL 仍可访问，用户无需先滚过完整 Todo 清单才能观察执行日志。空间不足时 SHALL 使用紧凑页签。

#### Scenario: A task has a long plan and an expanded team
- **WHEN** 详情空间充足且 Task 包含长 Todo 清单，用户打开详情并展开 Worker Team
- **THEN** 日志标题和最新记录仍可见，用户同时能够滚动查看 Todos 和 Team 内容
- **AND** 默认展开层级、关闭详情和键盘操作保持可用

## ADDED Requirements

### Requirement: Task details reflow to available space

看板和演进 SHALL 使用同一 Task 详情。实际空间不足时 MUST 提供「任务 / 执行日志 / 团队」页签，不依据浏览器缩放百分比切换或依赖缩小字号。桌面大日志性能基准继续适用。

#### Scenario: Open a task or change available space
- **WHEN** 用户在紧凑布局打开或切换 Task，或通过放大、调整窗口、并排 Chat 改变空间
- **THEN** 新打开或切换默认显示任务页及真实目标和待办进度；尺寸调整不丢失 Task，标题及关闭入口仍可操作

#### Scenario: Return to the execution log tab
- **WHEN** 用户在紧凑布局打开执行日志并切换到其他页签后返回
- **THEN** 首次进入一键显示最新匹配记录；返回保留筛选、单条展开及阅读位置，已有新记录跟随和修改筛选后定位最新匹配的规则仍适用

### Requirement: Task detail actions belong to the selected task

Task 详情 SHALL 在标题右侧提供进入现有 TaskLead Chat 的操作，且仅在有已确认原型时在任务附件区展示其名称、版本和现有预览入口。详情涉及的操作按钮 SHALL 采用纯图标，保留双语可访问名称、悬停和焦点提示、可见焦点及足够热区。

#### Scenario: Inspect or act on the selected task
- **WHEN** 用户检查 Task、预览其附件、进入对话、打开运行详情或关闭详情
- **THEN** 入口始终使用当前 Task，不复制会话消息；没有原型时不显示空原型区
- **AND** 保留已删除任务限制、任务管理行为、运行详情入口以及关闭回到发起控件的行为
