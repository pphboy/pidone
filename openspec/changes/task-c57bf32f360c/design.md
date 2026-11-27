# Design

## Context
现有 Header 品牌盒与相邻布局已匹配目标；附件为带伪透明棋盘的 2048×2048 JPEG。

## Goals / Non-Goals
不调整品牌盒、项目上下文或设置入口；不重画图形，不更改 Vite 或服务端静态路径。

## Decisions
- 从附件离线生成小图：仅将白色底片外部设为透明，再等比缩小和压缩；不分别提取图案。Header 仅在图片轮廓加 CSS 投影，favicon 不加投影。可共享一个足够清晰且满足预算的图。
- 用现有 Vite HTML/React 资源管线引用小图；README 用普通 Markdown 引用本地 2048×2048 原图，放在运行时资源入口之外。不新增生成脚本、依赖或静态路由。

## Risks / Trade-offs
- 白边误删或棋盘残留 → 用原图和合成预览对比，验证透明外缘及内部区域。
- 有链接但未由浏览器加载 → 检查首次导航的真实 favicon 请求及 Chromium 标签图标状态，而非只断言 DOM link。

## Migration Plan
随现有构建发布；无数据迁移。
