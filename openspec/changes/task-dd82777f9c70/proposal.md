## Why

已确认的 v4 以稳定的主视图导航取代浮动和收起 Chat，让用户查看任务或当前仓库文件时能按需保留会话。

## What Changes

- 固定三个纯图标入口，默认打开任务看板；根据上次工作视图主动开启桌面 Chat 并排。
- 增加通过 Node 内建 `fs` 绑定项目根的按需目录浏览和 CodeMirror 6 只读文本预览，保留会话、看板、设置和现有文件引用权限。
- 移除旧浮动、独立收起与布局偏好选择；沿用已有分隔宽度。不包含原型加载问题。不引入原生读取组件；普通路径校验不保证对其他本机进程并发替换目录的隔离。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: 主视图、Chat 并排和只读项目文件浏览。

## Impact

React 工作台、浏览器偏好、服务端只读项目文件 API、CodeMirror 依赖、双语资源、使用指南及验证。
