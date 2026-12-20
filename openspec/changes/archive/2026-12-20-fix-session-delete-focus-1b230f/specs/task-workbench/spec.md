# Spec Delta

## MODIFIED Requirements

### Requirement: Confirm permanent Main conversation deletion inline

普通会话列表 SHALL 仅在 Main 行提供垃圾桶纯图标。原行确认 SHALL 可识别目标及无法恢复的后果，仅 ✓ 提交一次，× 或 Escape 取消。控件 SHALL 有中英文名称、悬停和键盘提示、可见焦点及独立热区。保护或删除失败时 SHALL 说明原因，不误报成功。不提供会话回收站或撤销。

本次确认删除成功后，若列表仍打开且用户未主动移焦，列表 SHALL 按删除前的展示顺序，优先聚焦当前结果中下一条仍可见的会话标题，没有下一条时聚焦上一条；结果为空则聚焦列表本身。保留查询和列表浏览位置。恢复焦点 MUST NOT 激活标题、触发删除、自动聚焦搜索框或覆盖用户后续选择的焦点。

#### Scenario: Cancel without switching
- **WHEN** 对一条未选中的 Main 点垃圾桶，再按 × 或 Esc
- **THEN** 原行恢复，焦点回到发起操作的垃圾桶，发起操作已不在结果时才回到搜索；不请求删除，不切换聊天、不清空查询或退出列表

#### Scenario: Delete the selected Main
- **WHEN** 用户确认删除当前会话且服务端成功
- **THEN** 列表和搜索不再出现该行，按删除前未筛选的 Main 排序选下一条，没有下一条时选上一条；顶栏、正文、输入及刷新恢复指向同一幸存会话
- **AND** 仅移除被删会话的草稿、引用、待发附件和本地聊天状态，不转交给其他会话
- **AND** 即使接续的 Main 不匹配查询，列表焦点仍按当前结果恢复，不改变接续选择

#### Scenario: Delete another Main or encounter a restriction
- **WHEN** 正在其他 Main 或 Task 聊天时从搜索结果删除一条 Main，或目标已受保护而被拒绝
- **THEN** 保持当前聊天、草稿、附件、回复、布局及查询；成功只移除目标，拒绝则保留会话并说明具体原因，Task 行没有删除入口

#### Scenario: Continue from the next visible title
- **WHEN** 用户在普通列表或筛选结果中确认删除一条 Main，删除成功且下方还有会话，用户未移焦
- **THEN** 焦点在下一条仍可见的标题，不在其删除按钮或搜索框；直接打字不改变查询，按 Tab 进入该行复制按钮且键盘焦点可见

#### Scenario: Continue from the preceding title at the end
- **WHEN** 用户成功删除结果中最后一条 Main，其后没有会话且前面还有会话，用户未移焦
- **THEN** 焦点在上一条仍可见的标题，回焦本身不切换对话、不跳到列表开头；Tab 进入该行复制按钮

#### Scenario: Leave an empty search result navigable
- **WHEN** 用户成功删除唯一匹配的会话并且未移焦
- **THEN** 查询原样保留，焦点在空结果列表，直接打字不改变查询；按 Tab 到达空结果中的「清空搜索」

#### Scenario: Respect focus moved during deletion
- **WHEN** 用户确认删除后，在结果返回前主动把焦点移至其他控件或关闭列表
- **THEN** 删除完成时不抢回焦点、不重新打开列表；迟到的同一次删除反馈也不再移动焦点
