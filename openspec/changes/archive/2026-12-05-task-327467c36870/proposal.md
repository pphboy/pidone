# Proposal

## Why

因含有已跟踪文件而仍可浏览的 Git 忽略目录，目前与普通目录没有区别。按已选原型 A 降调显示，方便在目录树中辨认。

## What Changes

- 仅对已可见的 Git 忽略目录的文件夹图标与名称使用可读灰色，并提供中英文可访问状态提示。
- 保留原有展开交互和可见范围；不增加显示隐藏项的开关，不改变文件、搜索或只读预览。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：项目文件目录树的 Git 忽略状态呈现。

## Impact

项目文件列表响应、React 目录树、主题样式和中英文资源，以及真实 Git API 测试、Playwright 和使用说明。无需新依赖或数据迁移。
