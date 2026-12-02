## MODIFIED Requirements

### Requirement: Evolution remains usable with absent or changing history

看板 MUST NOT 在任务演进打开前主动请求演进历史。演进视图 SHALL 读取真实任务和版本记录；打开视图以及已有实时通道收到相关任务状态、版本或交付变化后，视图 SHALL 更新相应内容，不依赖用户刷新页面。尚未取得起点或没有实际更新的 Task SHALL 在同一可平移、缩放、适应的画布中以独立任务卡显示并打开详情，不虚构更新、占位轨道或连线。任务工作区缺失、版本引用不可读取或读取失败时，系统 MUST 如实提示受影响的历史不可用，不把缺失数据显示为正常空记录或捏造来源；仍可读取的任务详情与其他历史 SHALL 保持可访问。

首次读取且尚无可用历史结果时，左栏仍可切换视图；演进主区域只显示居中的轻量加载指示及本地化状态文字，状态须可被辅助技术感知并尊重减少动态效果偏好。系统 MUST NOT 将等待当作空历史或绘制临时任务卡片、骨架、画布及缩放控件。响应可用后 SHALL 直接呈现真实布局，不加人为延时；已有可用结果时，后台刷新 SHALL 保留演进视图。

#### Scenario: Load history only when opening Evolution
- **WHEN** 用户停留在看板且未打开任务演进
- **THEN** 不请求演进历史
- **AND** 打开任务演进时读取真实历史

#### Scenario: The initial history response is pending
- **WHEN** 项目已有任务且首次历史结果未返回
- **THEN** 正文仅显示「正在读取演进记录…」或对应翻译及轻量加载指示
- **AND** 结果返回后直接显示真实轨道与未接入任务

#### Scenario: No task has been created
- **WHEN** 项目没有正式 Task
- **THEN** 演进视图展示真实空态并引导从 Main 开始，不载入原型示例任务

#### Scenario: A task has no recorded starting point
- **WHEN** 已创建的 Task 尚未获得实际起点
- **THEN** 该任务以独立卡出现在同一画布，状态与看板一致，且可以直接打开现有详情
- **AND** 不为其安排假的起点、更新或交付结果

#### Scenario: A relevant task changes while the graph is open
- **WHEN** 既有实时通道报告新任务、任务状态、实际版本引用或交付结果发生变化
- **THEN** 演进视图更新真实卡片和可确认的开发路径，任务身份和画布查看位置保持稳定

#### Scenario: One task history cannot be reconstructed
- **WHEN** 某 Task 的工作区或版本引用无法读取，不能确认部分历史
- **THEN** 视图指出该任务相关历史暂不可用，保留任务真实状态与详情入口，不绘制未经确认的连线
- **AND** 其他仍可读取的任务与历史继续显示

#### Scenario: Only standalone cards are available
- **WHEN** 有正式任务而没有可画轨道，包括历史读取失败
- **THEN** 画布可取景、平移、缩放、适应并直接打开任务详情，读取失败仍有提示，不显示独立任务列表。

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
- **WHEN** 用户在桌面、360px 窄屏或与 Chat 并排时查看任务演进
- **THEN** 演进主区域保留本地化可访问名称，但画布上方不显示独立标题，也不预留标题行
- **AND** 全局项目顶栏、左栏入口及其选中标记、画布内「项目成果」标签保持不变

#### Scenario: Zoom controls float inside the canvas
- **WHEN** 用户打开、平移或缩放开发路径
- **THEN** 缩放控件位于画布左下角并保持可操作的位置，不随路径平移缩放
- **AND** 画布下方没有 Footer 或常驻操作说明

#### Scenario: Recent execution in long history
- **WHEN** 桌面或 360px 用户首次打开有较长历史与实施中任务的演进图
- **THEN** 至少一个实施任务的标牌无需先平移或缩放即可阅读
