# Design

## Context

`src/web/components/chat.tsx` 分别将流式文本和已保存消息的正文传给 `react-markdown`。两处都使用默认解析器，并自定义链接打开方式。结构化提问通过 `message.question` 进入专用组件，目标确认与交付也由各自字段驱动。

## Goals / Non-Goals

改动限于聊天正文的输入解析。消息存储、流式事件、AGUI-lite 控件和资源文件预览均沿用现有路径。

## Decisions

- 在现有 remark 解析管线中注册表格专用的 `gfmTable()` 和 `gfmTableFromMarkdown()`，分别负责识别语法和构造表格节点。仓库已有的 `mdast-util-to-hast` 能将这些节点转换为原生表格。完整的 `remark-gfm` 还会改变任务列表等语法的行为，逐行手写拆分则需要自行处理转义和代码围栏。[上游表格解析示例](https://github.com/syntax-tree/mdast-util-gfm-table#use)
- 两处正文渲染共用一份模块级插件配置，保留现有链接处理。表格随同一轮 Markdown 解析产生，避免额外扫描每条消息或为每个流式片段启动第二次解析。

## Risks / Trade-offs

- 长回复的累积文本会随流式更新再次解析。实施时用同一长会话、相同文本与分片节奏做修复前后对照，观察渲染耗时与输入响应；据实处理本次引入的回归。
- 宽表可能撑开聊天窗口。沿用工作台既有窄屏要求检查实际效果，必要时只在正文表格容器内处理横向溢出。
