# Proposal

## Why

4313 的「项目文件应该放在哪？」预览中，Firefox 加载两个交互方案时都出现了白屏。沙箱 iframe 的入口 HTML 已加载，但样式和脚本请求携带 `Origin: null`，被 HTTPS 入口及应用的来源校验拒绝，工作台也没有提示渲染失败。

## What Changes

- 在 HTTPS 入口和 PiDone 服务放行符合现有归属和文件校验的原型只读子资源请求，让 Firefox 和 Chromium 均可加载样式、脚本和本地素材。沙箱、CSP、Host 校验和其他路由的来源约束继续生效。
- 在 Chat、独立窗口和 Task 附件中用实际渲染结果确认目录原型是否就绪。初始化失败时显示可刷新的提示，目录仍可读时继续提供只读源码和 ZIP。
- 用包含本地样式、脚本和图片的目录覆盖 Firefox 与 Chromium 的 HTTPS 回归。部署到 4313 后，在原对话卡恢复两个可操作方案并验证文件浏览交互。

## Capabilities

### New Capabilities

### Modified Capabilities

- `task-workbench` — 隔离 iframe 可加载已获准的目录子资源，目录预览显示明确的加载、失败与恢复反馈。

## Impact

涉及原型文件路由、应用 Host/Origin 校验、4313 的现有 HTTPS 入口和共用的目录预览交互。使用现有原型目录、会话修订、附件归属与导出机制，补充受控浏览器验收及使用说明。
