# Proposal

## Why

目前角色资源主要依赖配置文件和 Pi 自动发现，界面无法管理完整 Skill 目录、按角色选择 Skills 或编辑角色的补充指令。需要把已确认的 C 原型落实为项目级资源管理，让 Main、TaskLead、Worker 各有清楚的可用资源范围，并沿用 Pi 原生按需读取能力。

## What Changes

- 在现有设置中增加独立的 Skills 与 Agent 分类。Skills 属于当前项目；Agent 页采用 C 三列布局，仅提供 Skills 选择和角色指令（AGENTS.md）。
- 支持新建 Skill、通过系统文件夹选择器导入一个完整 Skill 目录，保留 SKILL.md、references 及其他文件的相对路径和内容；新建、导入均不自动分配给 Agent。
- 支持目录树浏览、逐文件编辑，以及在所属 Skill／子目录旁就地新增文件。主说明与参考资料有清楚的层级，来源和使用者按需查看。
- 支持确认后删除项目 Skill、参考文件和子目录。删除整项时列出受影响的角色并清除引用，保留外部导入来源；SKILL.md 随 Skill 整项删除。Agent 取消选择只解除引用。
- Main、TaskLead、Worker 分别保存所选项目 Skills 与补充 AGENTS.md；项目通用指令和各角色现有 Harness 继续作为基础。空闲后新调用使用已保存的配置，资源管理操作不在调用正在使用时改删 Skill 目录。
- **BREAKING**：以角色所选项目 Skills 为发现范围，停止自动混入未选择的用户／项目／包内 Skills。所选 Skill 仍按原生名称、描述、路径清单暴露，正文与参考资料由 Agent 按任务自行读取。
- **BREAKING**：所有 Worker 共用 Worker 配置，移除自定义 Worker profile 的委派选择；分工由 assignment、名称和当次 ThinkingLevel 表达。

## Capabilities

### New Capabilities

- `project-skills`: 完整项目 Skill 目录的持久化、新建、选择目录导入、文件管理、受控删除、相对路径和内容边界。

### Modified Capabilities

- `agent-harness`: 固定三角色的 Harness 归属、所选 Skills 与角色 AGENTS.md 的组合，保留基础能力并采用原生按需读取。
- `task-runtime`: 统一 Worker 配置与委派接口，资源变更的空闲生效边界，以及资源使用期间的文件修改保护。
- `task-workbench`: 独立 Skills／Agent 设置入口、C 三列角色配置、目录内操作和明确的删除交互。
- `model-configuration`: 清除“自定义 Worker profile 保留独立资源”的旧承诺，保持所有 Worker 共用 Worker 有效模型的既有行为。

## Impact

- 服务端：增加项目资源模块及共享契约，接入既有 Fastify 本地访问校验、routes、Actor 创建和空闲重建；原生目录资源与角色绑定保存在项目数据目录。
- 前端：扩展现有设置分类，复用原有 React、Dialog、查询与错误反馈；正式界面参考 `prototype/agent-resources` 的 `34697df`，不依赖原型演示代码或内存 API。
- 更新资源、Harness、Worker 委派相关的 SDK／Runtime 测试和设置浏览器验收，以及 README、docs/harness.md 中受影响的配置说明。
- 保留模型、Thinking、基础工具、会话／Task 归属和默认 Harness 的已有职责；Package 管理、Worker 预设、自动任务分类、Skill 回收站及版本历史不属于本次范围。
