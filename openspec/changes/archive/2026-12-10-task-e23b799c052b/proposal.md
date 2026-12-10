# Proposal

## Why

诊断里的任务执行记录和服务日志目前各自以固定文件名下载。多次导出后，仅看文件名无法判断导出时间或先后顺序。

## What Changes

- 在两个诊断下载的原文件扩展名前追加本次导出的 UTC 时间，精确到秒，格式为 `YYYYMMDDTHHmmssZ`。例如 `pidone-tasks-20260809T142305Z.zip` 和 `pidone-20260809T142305Z.log`。
- 浏览器使用下载接口建议的文件名。同秒同类导出沿用浏览器重名处理，不增加编号或设置，不添加项目名。
- 不改诊断界面、任务选择、文件格式及内容、日志流式下载、采集或轮转。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：规定两个诊断下载的默认建议文件名及导出时间后缀。

## Impact

涉及现有任务 ZIP、服务日志下载路由、诊断页下载处理和对应测试。接口路径、方法、内容类型及响应体不变；原固定建议文件名会变化。同步 `docs/usage.md`，不新增依赖。
