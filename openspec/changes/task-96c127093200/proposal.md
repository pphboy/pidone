# Proposal

## Why
本机 Bug 排查需要在工作台就地检查当前项目服务输出，并能导出超出视图范围的旧日志。

## What Changes
- 设置增加日志分类：手动读取跨文件的有界尾部，以及将导出开始时仍保留的已保存日志按时间顺序流式下载为单个文件。
- 采集服务进程 stdout/stderr，保留终端输出。每份 10 MiB，最多保留当前及 4 份历史，超限自动淘汰最旧份；不新增设置项、结构化事件或其他日志来源。

## Capabilities
### New Capabilities
无。

### Modified Capabilities
- `task-workbench`：拓展设置导航并提供项目服务日志查看与导出。

## Impact
本机服务启动、HTTP 路由、数据目录、设置弹窗、中英文资源和使用指南。
