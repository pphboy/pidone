# Spec Delta

## Purpose

让用户在 Task 工作台中直接观察实际 Agent 的执行过程，通过首页自动同步的 Workers 和持续可见、名称明确、按时间更新的日志理解团队组成、当前动作及结果。用户无需刷新页面、等待任务结束或手动翻到末尾，就能看到最新执行记录。

## ADDED Requirements

### Requirement: Execution log entries identify their actual agent

每条 Task 执行日志 MUST 在第一行依次展示 **Agent Name、MSG TYPE、时间**，下一行直接展示可读的动作、公开消息或结果。Agent Name SHALL 来自实际执行者名称，与 Worker Team 的对应成员一致；TaskLead 动作显示其实际名称，Runtime 自身的动作显示 `Runtime`。用户 MUST NOT 为识别执行者或阅读基本动作而逐条展开日志。模型和执行 ID 的既有可追溯信息 SHALL 保留为补充详情。

#### Scenario: Multiple agents perform different actions
- **WHEN** TaskLead 委派工作，命名为 Frontend Developer 的 Worker 读取文件，另一个 Worker 执行测试
- **THEN** 各条日志分别显示实际执行者的 Name，后接消息类型和发生时间
- **AND** 每条日志下面直接可见对应动作，不把所有动作归为同一个 Agent

#### Scenario: Runtime performs a system action
- **WHEN** Runtime 自身建立工作区或记录 Task 状态变化
- **THEN** 该日志显示 `Runtime`，不伪装成某个 Worker

### Requirement: Home task cards keep worker information current

首页任务卡片中的 Workers SHALL 随所属 Task 的实际成员创建或成员信息变化自动更新，无需手动刷新页面、切换页面或先打开 Task 详情。已有头像、额外人数 `+N`、名称 / 模型提示 MUST 与详情 Worker Team 使用相同的实际成员记录；继续最多显示三个头像，其余成员以 `+N` 表示。此更新 MUST 保留既有团队历史口径，不因成员完成或暂停就把已有执行记录从团队中移除，也不得混入其他 Task 的成员。

#### Scenario: A new worker appears while only the home page is open
- **WHEN** 用户停留首页且尚未打开 Task 详情，TaskLead 创建了新的 Worker
- **THEN** 对应任务卡片自动显示实际成员头像及名称 / 模型提示，原来的等待团队就绪提示随实际情况更新
- **AND** 当成员数超过三个时，额外人数 `+N` 自动更新，其他 Task 的卡片不受影响

#### Scenario: Worker information changes and execution ends
- **WHEN** 已有 Worker 的实际信息更新，或执行进入完成、暂停等状态
- **THEN** 首页已有的成员信息自动与实际记录同步，随后打开详情可看到一致的成员身份和真实状态
- **AND** 完成或暂停的成员记录仍保留在团队历史中，首页人数口径与详情保持一致，不重复增加同一个成员

### Requirement: Execution activity appears while the task is running

系统 SHALL 在实际活动发生时自动更新 Task 日志，包括 TaskLead / Worker 的公开文字、工具开始、工具执行中产生的可用输出，以及成功或失败结果。已有内容或输出 MUST 在对应调用结束前可见，不等到整个调用或 Task 结束后才集中展示。用户 MUST NOT 需要手动刷新页面、切换会话或重开详情才能看到更新；执行未产生新公开内容时 MUST NOT 制造虚假动作。

#### Scenario: A long command produces output before exiting
- **WHEN** 一条仍在运行的命令先产生第一段输出，稍后产生第二段输出，最后才退出
- **THEN** 用户在命令退出前即可自动看到两次输出更新，退出后看到真实结果
- **AND** 日志区持续显示相应执行者和时间，不只显示开始和最终完成

#### Scenario: A worker emits public progress before finishing
- **WHEN** Worker 在提交最终结果前产生公开进展文字并调用工具
- **THEN** Task 日志自动显示其公开文字和工具动作，无需等待 Worker 结束
- **AND** 这些日志不混入其他 Task 的记录，也不替代 Main 或 TaskLead 的聊天内容

#### Scenario: A tool fails or is stopped
- **WHEN** 工具失败或因任务暂停而停止
- **THEN** 已产生的输出和真实失败或停止结果可见，不把它显示为成功

### Requirement: Latest execution logs remain visible automatically

Task 日志 SHALL 按发生顺序从上到下排列，旧记录在上，新记录追加到底部。打开 Task 日志时 MUST 自动显示最新记录；有新日志或输出到达时 MUST 自动向下跟随最新内容，使用户无需手动翻找。此跟随 SHALL 只移动日志阅读区域，不移动其他会话或整页；日志折叠时不强行展开，重新展开后定位最新记录。

#### Scenario: Logs keep arriving in an open task
- **WHEN** 用户打开已有大量记录的 Task，随后继续产生多条新动作和输出
- **THEN** 打开时最新记录已可见，后续每次更新后最新内容仍在日志可视区域内
- **AND** 记录顺序保持旧在上、新在下，不用循环播放旧记录制造更新效果

#### Scenario: Switch tasks or reopen the log
- **WHEN** 用户切换到另一个 Task，或重新展开执行期间折叠的日志
- **THEN** 展示所选 Task 的最新日志并继续自动跟随，不沿用另一个 Task 的阅读位置或内容

### Requirement: Task details reserve visible space for logs

在当前支持的桌面视口中，Task 详情 SHALL 保留默认展开的 Todos、默认折叠的 Worker Team 和默认展开的日志。Todos 或 Worker Team 内容增长时 MUST NOT 将已展开的日志区整体挤出可视区域；各部分内容 SHALL 仍可访问，用户无需先滚过完整 Todo 清单才能观察执行日志。

#### Scenario: A task has a long plan and an expanded team
- **WHEN** Task 包含长 Todo 清单，用户打开详情并展开 Worker Team
- **THEN** 日志标题和最新记录仍可见，用户同时能够滚动查看 Todos 和 Team 内容
- **AND** 默认展开层级、关闭详情和键盘操作保持可用

### Requirement: Live execution logs preserve public content boundaries

实时日志 MUST 使用所属 Task 中实际执行产生的公开内容，保留正确归属；MUST NOT 展示私有推理、原始私有会话历史或服务端凭据，也不把任务其他成员的私有上下文复制为日志。历史记录 SHALL 继续可读，名称来源不足时 MUST 明确保留未知归属，不编造 Agent Name。

#### Scenario: An agent emits text and private reasoning
- **WHEN** 同一执行过程同时包含公开文字和私有推理事件
- **THEN** 只有公开文字及允许展示的执行事件进入 Task 日志

#### Scenario: Read existing history after the update
- **WHEN** 用户打开更新前已有的 Task 记录
- **THEN** 原记录仍可展示，可从实际执行关联得到的名称正常显示；缺少依据的归属不被猜测为某个 Agent
