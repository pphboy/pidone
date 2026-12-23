# Spec Delta

## ADDED Requirements

### Requirement: Skills settings keep search and filters directly accessible

全局设置的 Skills 清单与管理全局加载 SHALL 沿用设置表单的 32px 高度、7px 圆角、左右 10px 内边距以及一致的输入字体、边框、占位文字样式和焦点反馈。搜索框带搜索图标，与常驻的来源及适用时的范围下拉框等高。两页的标题区、说明、工具栏和列表内容 SHALL 左缘对齐，列表独立滚动。两页操作按钮 SHALL 使用纯图标，提供简中及英文可访问名称、悬停与键盘聚焦提示、可见焦点及足够热区。

#### Scenario: Keep controls visible when scrolling
- **WHEN** 在桌面或窄屏滚动任一页的长列表
- **THEN** 工具栏、相应表头或全选栏保持可见，加载页底部操作仍可达；窄屏工具栏分行，不隐藏筛选、不横溢
- **AND** 项目清单可筛选范围，首页清单和管理全局加载不增加项目范围或角色控件

#### Scenario: Clear just the search term
- **WHEN** 在任一页选择筛选条件并输入文字后，点击或用键盘激活框内出现的清空图标
- **THEN** 只清空搜索词，焦点回到该输入框，保留其他筛选、角色分配及加载草稿，列表按保留条件更新

#### Scenario: Reset an empty search result
- **WHEN** 任一页因搜索或筛选无匹配而触发重置
- **THEN** 本页搜索词与筛选均恢复默认，显示未筛选列表，不修改已选项或另一页的筛选状态

## MODIFIED Requirements

### Requirement: Manage which discovered global Skills are loaded

「全局设置 → Skills → 管理全局加载」 SHALL 可打开与首次引导共用的全局候选选择界面，不要求项目或模型。界面 SHALL 显示已加载状态，支持重扫、按名称或路径搜索、按来源筛选、展开路径、逐项及当前筛选结果批量勾选；切换筛选不丢弃草稿。设置中的候选描述 SHALL 默认单行，展开可看完整描述与路径；匹配数、全部已选数、待加载和待取消加载数量须可区分。保存前 SHALL 清楚提示取消加载会影响所有引用它的项目、不会删除源文件或移除原角色分配。保存之后 SHALL 按服务端现状更新并反馈，取消或 Escape 不写，返回 Skills；失败保留待核对的选择，不误报成功或自动重发。返回清单 SHALL 恢复搜索、筛选、滚动位置和管理入口焦点。该界面 MUST NOT 显示项目私有选择、设置全局角色默认值或提供外部文件写操作。

#### Scenario: Adjust the same selection from Settings
- **WHEN** 用户在首页或项目内打开管理全局加载，在筛选后取消某项并选另一项
- **THEN** 原加载选择在保存前不变；保存后全局库按实际成功结果更新，其他项目只失去对取消加载项的新使用能力，旧分配仍可查看、解除或恢复
- **AND** 从另一入口或重启后重新打开可看到同样的已加载状态；未加载候选仍可搜索和重新勾选

#### Scenario: Inspect a candidate and change selections across filters
- **WHEN** 用户展开候选，收起后全选当前筛选结果，再切换来源取消一个已加载项
- **THEN** 展开可读完整描述及路径而不改变勾选；全选仅修改当时匹配且可批选的候选，其余选择保留
- **AND** 匹配数随当前结果变化，已选数包含筛选隐藏的草稿项，待增减数分别反映完整草稿相比已保存选择的差异

#### Scenario: Return to the filtered Skills list
- **WHEN** 在筛选并滚动过的清单打开管理页，更改候选选择后取消、返回、按 Escape（无打开的下拉）或成功保存
- **THEN** 原清单恢复搜索、筛选、可用滚动位置并聚焦管理入口；仅成功保存应用变更，取消、返回和 Escape 均不提交
