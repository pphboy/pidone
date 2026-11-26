## Why

设置中 Skills 和 Agent 的范围说明及迁移警告目前紧贴内容区边缘，难以区分日常说明和异常信息。

## What Changes

- 两页共用页头：标题左侧，现有数量或入口右侧；范围说明左对齐，整块页头下方分隔。
- 明确 Skills 的全局共享与文件修改影响，以及 Agent 配置的项目和角色范围；迁移警告单独显示并允许长路径换行。
- 不改变设置外壳、导航、既有布局及资源操作逻辑。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：明确 Skills 与 Agent 设置的范围说明及迁移警告的呈现。

## Impact

Agent/Skills 设置 UI、双语文案及浏览器回归验证；无 API、存储或依赖变更。
