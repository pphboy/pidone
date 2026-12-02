# agent-memory Specification

## Purpose
Provide a durable, user-maintained memory library shared by agents in the same role, with explicit user control over proposed changes and read-time evidence in Task details.

## Requirements

### Requirement: People maintain all memory groups directly
记忆库 SHALL 以 Main、TaskLead、Worker 表示使用角色；人可直接维护所有组。条目 SHALL 包含标题、正文和 Fact、Preference、Decision、Procedure 中一种类型；角色和 Project / Global 作用域 SHALL 仅在创建时确定。

#### Scenario: Edit directly in the A v5 layout
- **WHEN** 用户点击条目
- **THEN** 直接打开编辑区但不写入；现行布局为 B v3，桌面左侧查找、右侧编辑，窄屏通过标题左侧的返回图标切换；正文使用现有 CodeMirror，返回不重置搜索、筛选、选中项或草稿，保存不重置搜索和筛选

#### Scenario: Protect drafts and destructive operations
- **WHEN** 用户执行会丢弃修改的动作或删除条目
- **THEN** 明确确认放弃或删除，取消时不丢失草稿或条目；提交已有条目的迁组或作用域更改被拒绝

#### Scenario: Keep fixed commands and truthful state
- **WHEN** 桌面或窄屏滚动、切换列表和编辑，或保存失败
- **THEN** 新建、保存、删除以带本地化名称与悬停、焦点提示的图标固定在标题行右侧，不重复、不折行；不可用动作保留并置灰，失败保留草稿并提示而不显示已保存

### Requirement: Search durable project and global memory
记忆 SHALL 在刷新和重启后保留。Project 使用当前项目数据边界而非 worktree；同一系统用户的各项目 SHALL 按角色共享 Global。搜索 SHALL 匹配标题和正文，支持作用域与类型筛选，并提供短词字面匹配。

#### Scenario: Locate short terms after restart
- **WHEN** 在重启后分别搜索标题或正文中的「预览」「原型」或 ZIP
- **THEN** 返回对应角色且符合筛选的结果，不跨项目返回 Project 条目

### Requirement: Agent reads are scoped to trusted roles
工具 SHALL 使用 Runtime 提供的角色和项目。搜索只返回定位条目所需的元数据，正文按 ID 读取。Main 默认只查本组，维护时可显式定向其他组；TaskLead 及共享 Worker 组只读本组，无 Memory 写工具。原生工具不变，此边界不是操作系统沙箱。

#### Scenario: Reject out-of-group reads
- **WHEN** TaskLead 或 Worker 尝试搜索其他角色或按 ID 读取别组条目
- **THEN** 请求被拒，不返回正文

### Requirement: Main proposals require a bound explicit decision
Main 提案 SHALL 展示目标角色、作用域、条目及实际变更。仅当前 Main 会话中该提案的显式确认 SHALL 触发服务端写入，无需模型再下指令；确认绑定提案目标与原版本。

#### Scenario: Confirm, decline, expire or race
- **WHEN** 用户确认有效提案，或拒绝、提交已过期或已处理提案、从其他会话提交，或原条目已被修改
- **THEN** 仅有效确认写入一次，其余情况不写入，也不覆盖较新的编辑

#### Scenario: Read proposal commands
- **WHEN** 中英文桌面或窄屏显示待处理提案
- **THEN** 确认修改和拒绝均为完整可见的文字按钮，不造成横向溢出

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
