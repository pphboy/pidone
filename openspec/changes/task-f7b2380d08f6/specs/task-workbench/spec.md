# Spec Delta

## MODIFIED Requirements

### Requirement: Latest execution logs remain visible automatically

日志 SHALL 按发生顺序排列，旧记录在上、新记录在下。首次进入团队页、更改筛选或显式跳到最新时 SHALL 定位最新匹配记录。后续匹配更新 SHALL 只在读者已在实时底部时跟随，只移动日志区；主动上翻 SHALL 优先于待执行的自动跟随。阅读旧记录时，新事件 MUST NOT 改变所读记录、视口相对位置或焦点。若正在读的记录将退出实时窗口，团队页 SHALL 临时保留一份有界的旧窗口并明确标示正在回看旧记录，后台继续实时接收。旧窗口底部 MUST NOT 被当作实时底部。

#### Scenario: Logs keep arriving in an open task
- **WHEN** 用户进入已有大量记录的团队页后继续收到公开活动
- **THEN** 首次最新记录可见；停在底部时跟随匹配更新，上翻后保持阅读位置，可主动跳到最新继续跟随
- **AND** 不匹配筛选的事件不移动日志区；不循环播放旧记录制造更新效果

#### Scenario: Scroll away while new matching entries arrive
- **WHEN** 在实时底部持续接收匹配日志时，用户用滚轮、触控或键盘主动上翻
- **THEN** 待执行的自动跟随不覆盖主动滚动；用户停止滚动后，后续更新保留同一可见记录及其相对位置，不切换正在看的正文或移动焦点
- **AND** 实时窗口仍可连续回看时，用户自行滚回实时底部即可恢复跟随

#### Scenario: An inspected record leaves the live window
- **WHEN** 用户在当前筛选中阅读较早的条目或其正文，新事件将该记录挤出实时窗口
- **THEN** 所读条目或正文继续可读，保持阅读位置与焦点；当前列表明确提示为有界的旧窗口，不把滚至该窗口末尾当成回到最新
- **AND** 用户点击「跳到最新记录」后回到同一筛选的真实最新并恢复跟随；切换筛选也退出旧窗口并定位新筛选的最新匹配记录

#### Scenario: Switch tasks or reopen the log
- **WHEN** 用户切换到另一个 Task 或关闭详情再打开
- **THEN** 新的一轮查看从任务页开始，首次进入团队页显示所选任务的最新全队日志，与上一轮筛选、阅读位置及旧窗口隔离
