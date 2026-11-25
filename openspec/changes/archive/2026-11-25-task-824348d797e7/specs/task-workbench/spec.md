## ADDED Requirements

### Requirement: Sent chat image attachments open in a workbench modal
Main 和 Task 聊天历史中已发送图片的缩略图 SHALL 通过点击或键盘激活，在当前页面打开仅显示所选图片的弹窗，不另开窗口或标签页。弹窗 SHALL 显示文件名和完整、等比适应可用视口的图片，加载失败时就地提示。焦点 SHALL 留在弹窗内，关闭后回到触发入口，不改变聊天滚动位置、草稿或当前会话。该行为 MUST NOT 改变附件接口或权限。

#### Scenario: Preview from Main or Task history
- **WHEN** 用户点击或通过键盘激活 Main 或 Task 历史消息中的已发送图片缩略图
- **THEN** 当前工作台显示以文件名标识的弹窗，完整图片在桌面和窄屏视口内等比显示，不新开窗口或标签页

#### Scenario: Dismiss without losing chat context
- **WHEN** 用户操作弹窗内的关闭按钮、按 Esc 或点击遮罩
- **THEN** 弹窗关闭，焦点回到原缩略图，聊天滚动位置、草稿和当前会话保持不变

#### Scenario: Image fails to load
- **WHEN** 所选图片无法加载
- **THEN** 弹窗内显示加载失败提示，仍可正常关闭

#### Scenario: Other attachment and preview entry points are unchanged
- **WHEN** 用户操作待发送附件、目标卡参考材料、已发送文本或代码文件，或 Main 发布的图片和 HTML 原型
- **THEN** 入口维持原有行为，不使用聊天附件图片弹窗
