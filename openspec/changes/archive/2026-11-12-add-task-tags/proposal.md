# Proposal

## Why

现有任务卡片展示状态、阶段和执行信息，但缺少工作类型、模块和需求主题，用户难以快速识别同类任务，搜索也只能匹配标题或 ID。增加由 Main Harness 自动维护的自定义标签，并采用用户选定的 A 布局，使标签可以直接用于扫读、搜索和精确筛选。

## What Changes

- 每个 Task 支持多个可选标签，随任务持久保存；Main 可以在候选目标中提供标签，并通过独立元数据操作响应用户的增删要求。
- 默认 Main Harness 在整理新目标时按工作类型及模块／主题自动选择通常 2–3 个简短标签，优先复用项目已有名称；普通执行进展保持标签稳定，实质目标变更时结合当前标签重新判断，尊重用户明确指定的标签。自定义 Harness 可以调整分类习惯。
- 采用原型 A：标签位于看板卡片标题下方，默认展示两个，多余标签通过 `+N` 展开；详情显示同一任务的完整标签，无标签时不预留空行。同名标签自动保持同色。
- 原搜索框同时匹配标题、ID 和全部标签，支持不区分大小写的部分匹配；点击标签进行单个标签的精确筛选，与文字搜索取交集，各条件可分别清除。
- 标签通过现有任务查询、快照和 SSE 同步。单独改标签不创建工程 Task、不改变执行状态或目标版本，也不改变暂停／继续的判断。
- 旧任务默认为无标签，不自动批量补标；可由用户通过 Main 指定调整。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-runtime`：新增持久化多标签、Main 元数据维护入口、候选目标及目标变更的标签语义，并明确默认 Harness 的自动打标规则。
- `task-workbench`：扩展既有紧凑卡片与搜索要求，增加 A 标签展示、自动配色、精确筛选及实时同步要求。

## Impact

- 契约与存储：`src/shared/contracts.ts`、`src/server/store.ts`，扩展 Task、候选目标和 SQLite 旧库兼容读取。
- Runtime 与 Harness：`src/server/runtime.ts`、`src/harness/main/instructions.md`，扩展 Main 工具及目标创建／变更的数据传递；继续遵守 `agent-harness` 的 package 单一行为来源，不另增能力或分类服务。
- Web：`src/web/main.tsx`、`src/web/components/workspace-header.tsx`、`src/web/components/chat.tsx`、`src/web/api.ts`，以及局部标签组件、检索辅助逻辑和样式；候选目标就近展示所提议标签，保留现有看板、详情、聊天及演进图结构。
- 验证及说明：Store、Runtime、Harness、任务事件与浏览器测试、现有 fixture、README 和 Harness 维护说明。不新增运行依赖、标签管理页面、规则配置页面或独立搜索接口。
- 原型参考保留在独立分支 `prototype/task-tags`，提交 `9afc73a`；正式实现仅采用选定的 A 行为，原型切换栏、示例数据和 fixture server 不进入正式代码。
