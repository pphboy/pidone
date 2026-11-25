# Proposal

## Why
聊天历史里的图片目前另开窗口，打断阅读。采用用户确认的「只改聊天附件图片」方案（msg-634c3349d533），让用户留在当前对话查看图片。

## What Changes
- Main 与 Task 历史消息的图片缩略图打开当前页面的图片弹窗，支持桌面、窄屏及键盘操作。
- 发送前附件、目标参考材料、文本和代码下载，以及 Main 发布的图片和 HTML 预览维持现状。

## Capabilities
### New Capabilities
无。

### Modified Capabilities
- `task-workbench`：规范历史消息图片的页内查看、关闭与返回。

## Impact
仅影响聊天历史的图片入口、样式、使用说明与浏览器验收，不改变附件 API、权限和存储。
