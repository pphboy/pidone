# Spec Delta

## MODIFIED Requirements

### Requirement: Evolution represents actual related deliveries

独立任务演进视图 SHALL 以共享的树形图展示项目成果、Task 的起点、各自的实际更新以及成果加入项目的关系。共享起点与更新 MUST 在同一张图中连接，连线 MUST 依据真实版本的父节点关系，不能按任务创建时间、任务关联或 Agent 层级推断。用户完成后的反馈形成关联新 Task 时，原 Task 的交付记录 MUST 保留；开发路径 SHALL 根据实际版本来源展示，任务关联 MUST NOT 被冒充为版本来源。视图 MUST NOT 将普通日志绘制成版本更新。交付标识 MUST 依据既有 Task 完成状态和交付结果，不能仅凭存在整合记录宣称已交付。

#### Scenario: A completed delivery receives an iteration
- **WHEN** Main 基于已完成 Task 明确并创建后续 Task
- **THEN** 视图展示两个任务及各自真实的开发路径与状态，用户可进入相应 Task 详情，原交付仍可查询
- **AND** 后续任务的起点根据实际版本来源连接，任务关联自身不生成版本连线

#### Scenario: Parallel tasks share a starting outcome
- **WHEN** 两个 Task 从同一个实际成果开始，在各自的工作区产生更新
- **THEN** 演进图展示同一个起点及两个任务各自的推进路径，更新次序符合真实父节点关系
- **AND** 不将两者画成互不相连的独立记录或误画成前后相继的任务

#### Scenario: A task result joins the project
- **WHEN** 某 Task 的实际修改已整合到项目，任务工作区随后跟随到整合后的版本
- **THEN** 演进图保留任务原有的更新路径，并正确展示其成果加入项目的位置
- **AND** 同时加入项目的其他任务更新不被错误归属为该 Task 自己的更新

#### Scenario: Integration is not yet a verified delivery
- **WHEN** Task 已有真实整合记录，但既有交付验证尚未完成
- **THEN** 视图可以展示实际发生的项目更新，但 Task 保持真实执行状态，不显示为已交付

#### Scenario: Public activity is not a saved update
- **WHEN** Task 产生公开文字、工具输出或 Worker 成员变化，但没有对应的实际版本更新
- **THEN** 任务详情继续显示这些活动，演进图不为它们伪造更新节点或增加更新次数

## ADDED Requirements

### Requirement: Evolution speaks in tasks updates and outcomes

任务演进 SHALL 以“任务、更新、项目成果”等产品语言呈现图形、图例、状态说明、系统生成的节点名称、提示和可访问名称。独立工作区 SHALL 隐含在 Task 的推进路径中，不成为用户必须理解或管理的独立对象。系统生成的演进界面 MUST NOT 暴露 Git、Worktree、branch、commit、main、HEAD、SHA 等工程概念、原始提交编号、分支名或工程路径。隐藏工程概念 MUST NOT 改写用户提供的任务标题、真实执行日志或既有交付证据。

#### Scenario: Inspect the graph without version control knowledge
- **WHEN** 用户打开包含并行执行、暂停及已交付任务的演进图
- **THEN** 用户能识别任务的开发路径及各任务真实状态，任务标题与状态清楚可读
- **AND** 版本数据仅用于准确连接路径，主路径可显示简洁时间刻度；工程标识、记录类别和记录数量不出现在画布中

#### Scenario: A task title mentions a technical topic
- **WHEN** 用户的任务标题本身包含技术名词，或查看已有任务的真实执行日志
- **THEN** 其原始内容继续如实显示，不因演进图隐藏工程概念而被替换或删改

### Requirement: Evolution opens the existing board task details directly

演进图上的任务卡片 SHALL 单击直接打开该卡片对应的现有看板任务详情。两个入口 MUST 使用相同 Task 身份、数据和详情界面，保留既有进度、Worker Team、执行日志与可用操作，不增加简化详情、预览弹窗或中间确认步骤。关闭由演进图打开的任务详情 SHALL 回到原演进图，保留画布查看位置及缩放，并将焦点恢复到原任务入口；从看板打开的详情 SHALL 保持原有返回行为。

#### Scenario: Both entries show the same task
- **WHEN** 用户分别从演进图任务卡片和看板同一 Task 的卡片打开详情
- **THEN** 两处直接显示同一任务的现有详情，其进度、成员和执行日志来自相同记录
- **AND** 演进图入口不要求再次点击“查看任务”或经过独立任务摘要

#### Scenario: Return to the graph after inspecting a task
- **WHEN** 用户移动、缩放演进图，打开任务详情后关闭
- **THEN** 原演进图仍处于刚才的查看位置和缩放，键盘焦点回到触发该详情的任务卡片

#### Scenario: Use the same details with the keyboard
- **WHEN** 用户通过键盘聚焦演进图任务卡片并激活
- **THEN** 同一任务详情打开，原有的团队展开、日志筛选及关闭操作仍可通过键盘使用

### Requirement: Evolution provides a canvas without update detail surfaces

演进图 SHALL 使用完整的演进内容区展示树形关系，不预留右侧详情栏。画布 SHALL 仅呈现任务卡片及连续的开发路径，MUST NOT 增加版本记录圆点、类别说明或记录数量；主路径可显示简洁时间刻度，时间刻度 MUST NOT 打开侧栏、独立弹窗或另一份任务详情。任务详情的入口 SHALL 保留在任务卡片上。

#### Scenario: Open the full canvas
- **WHEN** 用户打开任务演进
- **THEN** 画布占满演进内容区的可用宽度，没有“更新详情”或其他右侧详情栏

#### Scenario: Inspect the development path
- **WHEN** 用户浏览开发路径
- **THEN** 路径连续可见，没有额外的记录圆点、“界面改动/进度记录/资料归档”等文字或记录数量
- **AND** 主路径仅显示必要的时间刻度，点击时间不打开其他界面

### Requirement: Evolution remains usable with absent or changing history

演进视图 SHALL 读取真实任务和版本记录；打开视图以及已有实时通道收到相关任务状态、版本或交付变化后，视图 SHALL 更新相应内容，不依赖用户刷新页面。尚未取得起点或没有实际更新的 Task SHALL 保持可发现、可打开详情，不虚构更新或连线。任务工作区缺失、版本引用不可读取或读取失败时，系统 MUST 如实提示受影响的历史不可用，不把缺失数据显示为正常空记录或捏造来源；仍可读取的任务详情与其他历史 SHALL 保持可访问。

#### Scenario: No task has been created
- **WHEN** 项目没有正式 Task
- **THEN** 演进视图展示真实空态并引导从 Main 开始，不载入原型示例任务

#### Scenario: A task has no recorded starting point
- **WHEN** 已创建的 Task 尚未获得实际起点
- **THEN** 该任务出现在未接入历史的任务区域，状态与看板一致，且可以直接打开现有详情
- **AND** 不为其安排假的起点、更新或交付结果

#### Scenario: A relevant task changes while the graph is open
- **WHEN** 既有实时通道报告新任务、任务状态、实际版本引用或交付结果发生变化
- **THEN** 演进视图更新真实卡片和可确认的开发路径，任务身份和画布查看位置保持稳定

#### Scenario: One task history cannot be reconstructed
- **WHEN** 某 Task 的工作区或版本引用无法读取，不能确认部分历史
- **THEN** 视图指出该任务相关历史暂不可用，保留任务真实状态与详情入口，不绘制未经确认的连线
- **AND** 其他仍可读取的任务与历史继续显示

### Requirement: Evolution canvas navigation works across supported viewports

演进画布 SHALL 支持平移、缩放和适应画布，初次打开自动适应，鼠标滚轮围绕指针位置缩放，使用户能够查看超出当前视口的任务。桌面和 360px 窄屏下，图形溢出 SHALL 限制在画布内，不撑宽整页；任务卡片和画布操作 SHALL 保持可访问名称及可见键盘焦点，任务状态 MUST NOT 仅由颜色表达。

#### Scenario: Navigate a graph larger than the viewport
- **WHEN** 用户在桌面或 360px 窄屏查看超出当前画布范围的任务
- **THEN** 用户能平移或滚动到目标任务，使用缩放与适应画布，并打开对应的现有任务详情
- **AND** 整页没有被图形撑宽，执行中、暂停及已交付等状态有可读文字

#### Scenario: Zoom around the pointer
- **WHEN** 用户在画布内滚动鼠标滚轮
- **THEN** 画布围绕鼠标所指的位置放大或缩小，任务和更新的相对关系保持不变

#### Scenario: Compact evolution header
- **WHEN** 用户打开任务演进
- **THEN** 标题和关闭入口位于紧凑单行中，关闭按钮旁不附加文字，标题行高度不超过 32px，正常无错误时画布距弹层顶部不超过 56px

#### Scenario: Zoom controls float inside the canvas
- **WHEN** 用户打开、平移或缩放开发路径
- **THEN** 缩放控件位于画布左下角并保持可操作的位置，不随路径平移缩放
- **AND** 画布下方没有 Footer 或常驻操作说明
