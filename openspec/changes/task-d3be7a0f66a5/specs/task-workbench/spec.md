## MODIFIED Requirements

### Requirement: Evolution provides a canvas without update detail surfaces

演进图 SHALL 使用完整的演进内容区展示树形关系，不预留右侧详情栏。画布 SHALL 以横向深色「项目成果」主线、清晰的任务分出与汇回轨道、贴近各自轨道的任务标牌呈现关系。任务路径和标牌 MUST NOT 互相遮挡。画布 MUST NOT 增加版本记录圆点、类别说明或记录数量；主路径可显示简洁时间刻度，时间刻度 MUST NOT 打开侧栏、独立弹窗或另一份任务详情。任务详情的入口 SHALL 保留在任务标牌上。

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

### Requirement: Evolution canvas navigation works across supported viewports

演进画布 SHALL 支持平移、缩放和适应画布，初次打开在标牌可读的范围内尽量适应，窄屏可优先展示可读的起始区域，鼠标滚轮围绕指针位置缩放，使用户能够查看超出当前视口的任务。桌面和 360px 窄屏下，图形溢出 SHALL 限制在画布内，不撑宽整页；任务卡片和画布操作 SHALL 保持可访问名称及可见键盘焦点，任务状态 MUST NOT 仅由颜色表达。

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
