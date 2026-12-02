# Proposal

## Why
记忆库命令分散在标题和编辑区，窄屏切换时位置不一致；提案和快照的文字命令也会被压进图标按钮尺寸。

## What Changes
- 采用已确认的 B v3，在记忆库标题右侧统一新建、保存、删除，窄屏使用左侧返回图标。
- 项目文件仅换用同约定的返回图标；Chat 提案及 Task 快照保留可完整阅读的文字命令。

## Capabilities
### New Capabilities
无。

### Modified Capabilities
- `agent-memory`: 记忆库命令布局、草稿交互和相关文字命令。
- `task-workbench`: 窄屏项目文件返回目录的图标与焦点。

## Impact
工作台 React 界面、双语文案、浏览器回归和使用说明。无 API、数据、权限、模型或依赖变更。
