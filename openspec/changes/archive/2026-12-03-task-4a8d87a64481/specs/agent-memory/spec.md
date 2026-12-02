## MODIFIED Requirements

### Requirement: Task details show immutable read snapshots
Task 运行详情的「使用的资料」页签 SHALL 提供默认折叠的只读「已用记忆」，仅为成功把正文送入该 Task 的 TaskLead 或 Worker 会话的每次读取保存当时内容，不记录 Main、搜索、读取失败或是否采纳，不为旧任务回填。

#### Scenario: Inspect recorded reads
- **WHEN** 用户打开资料页签且存在读取记录
- **THEN** 按时间倒序显示标题、读取者或角色、范围、类型、时间；展开显示当时正文

#### Scenario: Source changes after a read
- **WHEN** 原条目在读取后被编辑或删除
- **THEN** Task 快照保持原文；原条目仍存在时可打开当前库条目

#### Scenario: Read the source command
- **WHEN** 中英文桌面或窄屏显示可用来源
- **THEN** 打开当前条目为完整可见的文字按钮，不造成横向溢出
