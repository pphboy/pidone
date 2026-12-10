# Spec Delta

## MODIFIED Requirements

### Requirement: Settings consolidate diagnostics under two accessible tabs
「诊断」（`Diagnostics`）SHALL 是唯一诊断分类，导航名称与页内标题同名；默认显示「任务执行记录」（`Task execution records`），另设「服务日志」（`Service logs`）。两个页签 SHALL 支持指针、方向键和 Home/End 切换，选中和焦点状态可辨。两个页签 SHALL 分别保留各自的下载操作和状态反馈，桌面及 360px 窄屏可阅读和滚动内容并访问主操作。两个下载的响应与浏览器 SHALL 使用一致的建议文件名，保留原有名称前缀及扩展名，在扩展名前以连字符追加本次导出的 UTC 时间，固定格式为 `YYYYMMDDTHHmmssZ`、精确到秒。

#### Scenario: Switch diagnostics tabs and return
- **WHEN** 用户首次进入诊断分类，搜索并调整任务勾选，随后通过键盘或指针切到服务日志，再返回任务执行记录
- **THEN** 初始显示任务执行记录；服务日志仅在进入其页签后读取；返回后搜索及勾选保持
- **AND** 日志下载仍为独立完整 `.log`，不受任务选择影响；关闭设置沿用既有焦点恢复

#### Scenario: Distinguish diagnostic downloads by export time
- **WHEN** 服务端在 `2026-08-09 14:23:05 UTC` 开始导出任务执行记录或服务日志
- **THEN** 下载响应的建议文件名分别为 `pidone-tasks-20260809T142305Z.zip` 或 `pidone-20260809T142305Z.log`，浏览器使用对应名称
- **AND** 不同秒发起的同类导出会得到不同的建议文件名；同秒同类导出不附加编号，重名由浏览器处理
