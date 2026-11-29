## MODIFIED Requirements

### Requirement: Evolution provides a canvas without update detail surfaces

演进图 SHALL 使用完整的演进内容区展示树形关系，不预留右侧详情栏。画布 SHALL 以横向深色「项目成果」主线、清晰的任务分出与汇回轨道、贴近各自轨道可读水平段或末端的紧凑任务标牌，真实分出和汇回 SHALL 平滑转向呈现关系。任务路径和标牌 MUST NOT 互相遮挡。画布 MUST NOT 增加版本记录圆点、类别说明或记录数量；主路径可显示简洁时间刻度，时间刻度 MUST NOT 打开侧栏、独立弹窗或另一份任务详情。任务详情的入口 SHALL 保留在任务标牌上。

#### Scenario: Open the full canvas
- **WHEN** 用户打开任务演进
- **THEN** 画布占满演进内容区的可用宽度，没有“更新详情”或其他右侧详情栏

#### Scenario: Inspect the development path
- **WHEN** 用户浏览开发路径
- **THEN** 路径连续可见，没有额外的记录圆点、“界面改动/进度记录/资料归档”等文字或记录数量
- **AND** 主路径仅显示必要的时间刻度，点击时间不打开其他界面

#### Scenario: Read a single task at first glance
- **WHEN** 画布只有一条任务轨道
- **THEN** 主线、轨道和标牌组成紧凑画面，不为未占用的任务轨道预留空间

#### Scenario: Read parallel and sequential tasks together
- **WHEN** 多个任务有相同的实际起点、相互重叠的推进区间或前后相继的推进区间
- **THEN** 真实同源任务共用分岔位置，重叠路径分轨，不重叠路径在不遮挡标牌时复用轨道
- **AND** 后续任务从实际来源分出，状态及任务关联不构成分岔或汇回依据

#### Scenario: Read parallel paths without tracing through cards
- **WHEN** 画布有并行、汇回及尚未接入的任务
- **THEN** 深色主线与较轻分轨易于辨认，标牌不遮挡路径，未接入任务不伪造轨道

### Requirement: Evolution canvas navigation works across supported viewports

演进画布 SHALL 支持平移、缩放和适应画布，首次打开 SHALL 在桌面及 360px 窄屏把至少一张实施中的任务卡完整置于可读视野内；桌面 SHALL 同时尽量呈现项目主线与附近轨道；没有实施中的任务时 SHALL 优先展示近期真实成果；后台刷新 MUST NOT 重置用户取景，鼠标滚轮围绕指针位置缩放，使用户能够查看超出当前视口的任务。桌面和 360px 窄屏下，图形溢出 SHALL 限制在画布内，不撑宽整页；任务卡片和画布操作 SHALL 保持可访问名称及可见键盘焦点，任务状态 MUST NOT 仅由颜色表达。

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

#### Scenario: Recent execution in long history
- **WHEN** 桌面或 360px 用户首次打开有较长历史与实施中任务的演进图
- **THEN** 至少一个实施任务的标牌无需先平移或缩放即可阅读

### Requirement: 演进图区分执行状态和公开输出

任务演进 SHALL 使用共享主题区分清晰的项目主线与较轻的任务分轨，保持真实分出、并行与汇回。已开始实施且仍在执行的任务 SHALL 使用浅绿强调卡面、与标题同排的文字状态牌及轻呼吸点，仅在真实轨道末端显示短光流；同时执行的真实轨道光流 SHOULD 错峰。光流 MUST NOT 表示提交或进度。待开始、暂停中、已暂停和终态 SHALL 保持静止。断线、关闭演进或启用减少动态效果 SHALL 停止演进动效；恢复时 MUST NOT 补播历史输出。

真实新公开 Worker 输出 SHALL 只向对应卡片提供复用看板 Header 像素头像的轻跳反馈和最新可见日志。头像与日志 SHALL 并排位于标题下方，且无真实公开输出时不虚构头像或日志。单行日志 MUST 固定高度、超长省略，不改变画布位置或卡片布局；完整日志仍由该卡片打开原有任务详情。未知来源 MUST NOT 被当成 Worker。首次打开与重开 SHALL 静态显示已有的最新合格公开 Worker 输出（如有），不播放历史反馈。高频输出 SHALL 合并为最新行，不排队播放、触发演进请求、Git 读取或拓扑重算；视图关闭时不执行演进专属动画或渲染。实现 SHALL 复用既有实时通道且不新增轮询、每卡请求或全量日志加载。

#### Scenario: 实施任务具有真实分轨
- **WHEN** 用户查看实时连接中的任务演进，任务已开始实施且仍在执行
- **THEN** 卡片状态点轻呼吸且只有真实任务轨道末端出现短光流，其他非执行任务保持静止

#### Scenario: 执行任务没有轨道或连接断开
- **WHEN** 实施任务没有真实可画轨道，或视图断线、关闭、开启减少动态效果
- **THEN** 不虚构轨道；适用的状态和日志保持静态可读，恢复实时显示不补播旧输出

#### Scenario: 多个 Worker 实时产生输出
- **WHEN** 一个任务中的已知 Worker 连续产生公开输出
- **THEN** 仅相应任务卡片合并更新一行日志和头像反馈，不移动卡片、不刷新历史，仍可进入完整详情

#### Scenario: Show existing output without replay
- **WHEN** 用户打开或重开已有合格公开 Worker 输出的演进图
- **THEN** 最新行与真实 Worker 头像静态可见，只有正常实时通道收到的新合格输出才触发相应卡片反馈
