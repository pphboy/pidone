## MODIFIED Requirements

### Requirement: Evolution remains usable with absent or changing history

看板 MUST NOT 在任务演进打开前主动请求演进历史。演进视图 SHALL 读取真实任务和版本记录；打开视图以及已有实时通道收到相关任务状态、版本或交付变化后，视图 SHALL 更新相应内容，不依赖用户刷新页面。尚未取得起点或没有实际更新的 Task SHALL 保持可发现、可打开详情，不虚构更新或连线。任务工作区缺失、版本引用不可读取或读取失败时，系统 MUST 如实提示受影响的历史不可用，不把缺失数据显示为正常空记录或捏造来源；仍可读取的任务详情与其他历史 SHALL 保持可访问。

首次读取且尚无可用历史结果时，弹窗 SHALL 保留标题、关闭按钮和 Escape 退出；正文只显示居中的轻量加载指示及本地化状态文字，状态须可被辅助技术感知并尊重减少动态效果偏好。系统 MUST NOT 将等待当作空历史或绘制临时任务卡片、骨架、画布及缩放控件。响应可用后 SHALL 直接呈现真实布局，不加人为延时；已有可用结果时，后台刷新 SHALL 保留演进视图。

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
- **THEN** 该任务出现在未接入历史的任务区域，状态与看板一致，且可以直接打开现有详情
- **AND** 不为其安排假的起点、更新或交付结果

#### Scenario: A relevant task changes while the graph is open
- **WHEN** 既有实时通道报告新任务、任务状态、实际版本引用或交付结果发生变化
- **THEN** 演进视图更新真实卡片和可确认的开发路径，任务身份和画布查看位置保持稳定

#### Scenario: One task history cannot be reconstructed
- **WHEN** 某 Task 的工作区或版本引用无法读取，不能确认部分历史
- **THEN** 视图指出该任务相关历史暂不可用，保留任务真实状态与详情入口，不绘制未经确认的连线
- **AND** 其他仍可读取的任务与历史继续显示
