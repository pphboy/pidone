# Proposal

## Why

上游模型暂时返回 HTTP 503 会中断正在运行的回复或任务；手动重新执行不能保留原请求的进度。

## What Changes

- Main、TaskLead、Worker 在既有三种模型协议上仅对真实 HTTP 503 等待并串行重试当前请求；恢复时保留当前执行。
- 按原型 A v1 复用回复动态和任务执行日志，展示等待与恢复。
- 保留停止、暂停和退出的取消边界；不扩展到工具、PiDone API 或测试连接，不增加设置或重启恢复机制。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-runtime`: 上游 503 时原执行内的模型请求重试及取消。
- `task-workbench`: 原型 A 的等待与恢复状态。

## Impact

服务端模型请求接线、执行事件、工作台既有活动及日志、双语文案与使用指南。
