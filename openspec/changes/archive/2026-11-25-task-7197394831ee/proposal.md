## Why

同一系统用户在多个 PiDone 项目重复安装同一 Skill，维护成本高且副本易分叉。

## What Changes

- 现有 Skills 入口改为维护同用户 PiDone 共享目录库；Agent 仍独立保存当前项目的各角色选择与指令。
- 打开旧项目时迁移其已安装目录与选择；相同内容复用，冲突保留旧文件并明示，不隐式替换选择。
- 在改删前说明全局影响；任一 PiDone 项目的活动调用使用该 Skill 时拒绝改删。
- 不改模型、角色布局、Chat `$` 的角色过滤或原生资源发现边界。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `project-skills`: 全局目录、按项目引用、升级和跨项目活动保护。
- `task-workbench`: 两个现有入口的范围及影响提示。
- `agent-harness`: 项目选择引用全局安装。
- `task-runtime`: 保持每个角色有效清单，来源改为全局库。

## Impact

服务端资源存储与生命周期、资源视图的项目选择与迁移提示、设置文案、使用/维护文档及两数据目录验收。
